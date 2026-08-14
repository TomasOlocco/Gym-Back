const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');
const arca = require('../services/arcaService');
const tenantConfig = require('../tenant.config');

const addId = (obj) => ({ ...obj, _id: obj.id });
const tenantFilter = (req) => (req.tenantId ? { tenantId: req.tenantId } : {});

// POST /Ventas - Crear una venta completa
// Body: { clienteId, vehiculoId, cantidadCuotas, items: [{ productoId, cantidad }], servicios: [{ descripcion, precio, cantidad }] }
// - Calcula precios automaticamente desde el producto
// - Descuenta stock de cada producto
// - Registra movimientos de stock
// - Crea las cuotas mensuales
router.post('/', async (req, res) => {
  const { clienteId, vehiculoId, cantidadCuotas = 1, items, servicios = [], tipoPago = 'efectivo' } = req.body;
  const pagoInmediato = tipoPago !== 'cuenta_corriente';

  // Validaciones
  if ((!items || items.length === 0) && (!servicios || servicios.length === 0)) {
    return res.status(400).json({ error: 'Se requiere al menos un producto o servicio' });
  }
  if (cantidadCuotas < 1) {
    return res.status(400).json({ error: 'cantidadCuotas debe ser al menos 1' });
  }

  try {
    // Verificar que el cliente existe (si se proporcionó)
    let cliente = null;
    if (clienteId) {
      cliente = await prisma.cliente.findUnique({ where: { id: parseInt(clienteId) } });
      if (!cliente) return res.status(404).json({ error: 'Cliente no encontrado' });
    }
    // Si es cuenta corriente, cliente es obligatorio
    if (tipoPago === 'cuenta_corriente' && !clienteId) {
      return res.status(400).json({ error: 'Para cuenta corriente se requiere un cliente' });
    }

    // Obtener todos los productos de los items
    const productIds = (items || []).map((i) => parseInt(i.productoId));
    const productos = productIds.length > 0
      ? await prisma.producto.findMany({ where: { id: { in: productIds } } })
      : [];

    if (productos.length !== productIds.length) {
      return res.status(400).json({ error: 'Uno o mas productos no fueron encontrados' });
    }

    // Construir un mapa para acceso rapido
    const productoMap = {};
    productos.forEach((p) => { productoMap[p.id] = p; });

    // Cargar variantes si algún item las usa
    const varianteIds = (items || []).filter(i => i.varianteId).map(i => parseInt(i.varianteId));
    const varianteMap = {};
    if (varianteIds.length > 0) {
      const variantes = await prisma.varianteProducto.findMany({
        where: { id: { in: varianteIds } },
      });
      variantes.forEach(v => { varianteMap[v.id] = v; });
    }

    // Validar stock suficiente y preparar items
    const itemsPreparados = [];
    let total = 0;

    for (const item of (items || [])) {
      const productoId = parseInt(item.productoId);
      const producto = productoMap[productoId];

      // Determinar cantidad y precio según tipo de producto
      if (producto.esFraccionable) {
        const cantidadDecimal = parseFloat(item.cantidadDecimal || item.cantidad);
        if (!cantidadDecimal || cantidadDecimal <= 0) {
          return res.status(400).json({ error: `Cantidad invalida para producto ${productoId}` });
        }

        const stockDisponible = producto.stockDecimal ?? producto.stock;
        if (stockDisponible < cantidadDecimal) {
          return res.status(400).json({
            error: `Stock insuficiente para "${producto.nombre}". Disponible: ${stockDisponible} ${producto.unidadMedida || ''}, solicitado: ${cantidadDecimal}`,
          });
        }

        const precioUnit = producto.precioVentaUnitario || producto.precio;
        const subtotal = precioUnit * cantidadDecimal;
        total += subtotal;

        itemsPreparados.push({
          productoId,
          cantidad: Math.ceil(cantidadDecimal),
          cantidadDecimal,
          precioUnitario: precioUnit,
          subtotal,
        });
      } else if (item.varianteId) {
        const cantidad = parseInt(item.cantidad);
        const varianteId = parseInt(item.varianteId);
        const variante = varianteMap[varianteId];

        if (!variante || variante.productoId !== productoId) {
          return res.status(400).json({ error: `Variante ${varianteId} no pertenece al producto ${productoId}` });
        }
        if (!cantidad || cantidad <= 0) {
          return res.status(400).json({ error: `Cantidad invalida para producto ${productoId}` });
        }
        if (variante.stock < cantidad) {
          return res.status(400).json({
            error: `Stock insuficiente para variante de "${producto.nombre}". Disponible: ${variante.stock}, solicitado: ${cantidad}`,
          });
        }

        const subtotal = producto.precio * cantidad;
        total += subtotal;

        itemsPreparados.push({
          productoId,
          varianteId,
          cantidad,
          precioUnitario: producto.precio,
          subtotal,
        });
      } else {
        const cantidad = parseInt(item.cantidad);
        if (!cantidad || cantidad <= 0) {
          return res.status(400).json({ error: `Cantidad invalida para producto ${productoId}` });
        }
        if (producto.stock < cantidad) {
          return res.status(400).json({
            error: `Stock insuficiente para "${producto.nombre}". Disponible: ${producto.stock}, solicitado: ${cantidad}`,
          });
        }

        const subtotal = producto.precio * cantidad;
        total += subtotal;

        itemsPreparados.push({
          productoId,
          cantidad,
          precioUnitario: producto.precio,
          subtotal,
        });
      }
    }

    total = Number(total.toFixed(2));

    // Agregar items de servicio (sin producto en inventario)
    for (const srv of (servicios || [])) {
      if (!srv.descripcion || !srv.precio || srv.precio <= 0) continue;
      const cantidad = parseInt(srv.cantidad) || 1;
      const precioUnitario = parseFloat(srv.precio);
      const subtotal = Number((precioUnitario * cantidad).toFixed(2));
      total = Number((total + subtotal).toFixed(2));
      itemsPreparados.push({
        esServicio: true,
        descripcionServicio: srv.descripcion,
        cantidad,
        precioUnitario,
        subtotal,
      });
    }

    const montoPorCuota = Number((total / cantidadCuotas).toFixed(2));

    // Todo en una transaccion para garantizar consistencia
    const venta = await prisma.$transaction(async (tx) => {
      // 1) Crear la venta con sus items y cuotas
      const ahora = new Date();
      const nuevaVenta = await tx.venta.create({
        data: {
          clienteId: clienteId ? parseInt(clienteId) : null,
          vehiculoId: vehiculoId ? parseInt(vehiculoId) : null,
          sucursalId: req.sucursalId || null,
          ...(req.tenantId ? { tenantId: req.tenantId } : {}),
          total,
          cantidadCuotas: parseInt(cantidadCuotas),
          tipoPago,
          items: {
            create: itemsPreparados,
          },
          cuotas: {
            create: Array.from({ length: cantidadCuotas }, (_, i) => ({
              numeroCuota: i + 1,
              monto: i === cantidadCuotas - 1
                ? Number((total - montoPorCuota * (cantidadCuotas - 1)).toFixed(2))
                : montoPorCuota,
              // Si es pago inmediato (efectivo/tarjeta), marcar todas las cuotas como pagadas
              pagada: pagoInmediato,
              fechaPago: pagoInmediato ? ahora : null,
            })),
          },
        },
        include: {
          items: {
            include: {
              producto: { select: { id: true, nombre: true } },
            },
          },
          cuotas: { orderBy: { numeroCuota: 'asc' } },
          cliente: { select: { id: true, nombre: true, apellido: true } },
        },
      });

      // 2) Descontar stock y registrar movimientos
      for (const item of itemsPreparados) {
        // Los items de servicio no tienen producto en inventario
        if (item.esServicio) continue;

        const producto = productoMap[item.productoId];

        if (item.varianteId) {
          // Variante: descontar stock de la variante
          const variante = varianteMap[item.varianteId];
          const nuevoStockVariante = variante.stock - item.cantidad;

          await tx.varianteProducto.update({
            where: { id: item.varianteId },
            data: { stock: nuevoStockVariante },
          });

          await tx.historialSKU.create({
            data: {
              varianteId: item.varianteId,
              tipo: 'venta',
              cantidad: -item.cantidad,
              notas: `Venta #${nuevaVenta.id}`,
            },
          });

          // También descontar del stock general del producto
          await tx.producto.update({
            where: { id: item.productoId },
            data: { stock: producto.stock - item.cantidad },
          });

          await tx.stockMovement.create({
            data: {
              productId: item.productoId,
              previousStock: producto.stock,
              newStock: producto.stock - item.cantidad,
              difference: -item.cantidad,
              tipo: 'venta',
              precioVenta: item.precioUnitario,
            },
          });
        } else if (item.cantidadDecimal != null) {
          // Fraccionable: descontar de stockDecimal
          const prevDecimal = producto.stockDecimal ?? producto.stock;
          const nuevoDecimal = Number((prevDecimal - item.cantidadDecimal).toFixed(4));

          await tx.producto.update({
            where: { id: item.productoId },
            data: {
              stockDecimal: nuevoDecimal,
              stock: Math.floor(nuevoDecimal),
            },
          });

          await tx.stockMovement.create({
            data: {
              productId: item.productoId,
              previousStock: producto.stock,
              newStock: Math.floor(nuevoDecimal),
              difference: -item.cantidad,
              tipo: 'venta',
              precioVenta: item.precioUnitario,
            },
          });
        } else {
          // Normal
          const nuevoStock = producto.stock - item.cantidad;

          await tx.producto.update({
            where: { id: item.productoId },
            data: { stock: nuevoStock },
          });

          await tx.stockMovement.create({
            data: {
              productId: item.productoId,
              previousStock: producto.stock,
              newStock: nuevoStock,
              difference: -item.cantidad,
              tipo: 'venta',
              precioVenta: item.precioUnitario,
            },
          });
        }
      }

      return nuevaVenta;
    });

    // ── Auto-facturación ARCA ──────────────────────────────────────────
    // Si ARCA está configurado, creamos un borrador de factura vinculado a la venta.
    // El usuario puede emitirla luego desde FacturasView (o auto-emitir si configura arca.autoEmitir=true).
    let facturaGenerada = null;
    if (arca.isConfigured()) {
      try {
        // Determinar receptor: CF por defecto; si el cliente tiene CUIT, usar RI
        const condicionIVAReceptor = 5; // Consumidor Final por defecto
        const tipoDocReceptor = 99;     // Sin identificar
        const nroDocReceptor = '0';

        const tipoComprobante = arca.determinarTipoComprobante(condicionIVAReceptor);
        const esFacturaC = [11, 12, 13].includes(tipoComprobante);

        // Construir items de factura desde los items de la venta
        const itemsFactura = venta.items.map((item) => {
          const descripcion = item.esServicio
            ? (item.descripcionServicio || 'Servicio')
            : (item.producto?.nombre || 'Producto');
          return {
            descripcion,
            cantidad: item.cantidad,
            precioUnitario: arca.round(item.precioUnitario),
            alicuotaIVA: esFacturaC ? 0 : 21,
          };
        });

        // Calcular importes
        let importeNeto = 0;
        let importeIVA = 0;
        const itemsPreparadosFactura = itemsFactura.map((item) => {
          const subtotal = arca.round(item.cantidad * item.precioUnitario);
          const ivaItem  = esFacturaC ? 0 : arca.round(subtotal * (item.alicuotaIVA / 100));
          importeNeto += subtotal;
          importeIVA  += ivaItem;
          return { ...item, subtotal, importeIVA: ivaItem, bonificacion: 0 };
        });
        importeNeto = arca.round(importeNeto);
        importeIVA  = arca.round(importeIVA);
        const importeTotal = arca.round(importeNeto + importeIVA);

        const puntoVenta = tenantConfig.arca?.puntoVenta || 1;
        const ultimaFactura = await prisma.factura.findFirst({
          where: { tipoComprobante, puntoVenta },
          orderBy: { numeroComprobante: 'desc' },
          select: { numeroComprobante: true },
        });
        const numeroComprobante = (ultimaFactura?.numeroComprobante || 0) + 1;

        // Determinar concepto: 1=Productos, 2=Servicios, 3=Ambos
        const tieneProductos = venta.items.some(i => !i.esServicio);
        const tieneServicios = venta.items.some(i => i.esServicio);
        const concepto = tieneProductos && tieneServicios ? 3 : tieneServicios ? 2 : 1;

        facturaGenerada = await prisma.factura.create({
          data: {
            ventaId: venta.id,
            tipoComprobante,
            puntoVenta,
            numeroComprobante,
            tipoDocReceptor,
            nroDocReceptor,
            condicionIVAReceptor,
            concepto,
            importeNeto,
            importeIVA,
            importeTotal,
            estado: 'borrador',
            items: { create: itemsPreparadosFactura },
          },
          select: { id: true, tipoComprobante: true, numeroComprobante: true, estado: true },
        });
      } catch (arcaErr) {
        // No romper la venta si falla la creación del borrador
        console.warn('⚠️  No se pudo generar borrador de factura ARCA:', arcaErr.message);
      }
    }

    // Mapear IDs para compatibilidad
    const resultado = {
      ...addId(venta),
      cliente: venta.cliente ? { ...venta.cliente, _id: venta.cliente.id } : null,
      items: venta.items.map((item) => ({
        ...addId(item),
        producto: item.producto ? { ...item.producto, _id: item.producto.id } : null,
      })),
      cuotas: venta.cuotas.map(addId),
      factura: facturaGenerada ? { ...facturaGenerada, _id: facturaGenerada.id } : null,
    };

    res.status(201).json(resultado);
  } catch (err) {
    console.error('Error al crear venta:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /Ventas/vehiculo/:vehiculoId - Listar ventas/servicios asociados a un vehículo
router.get('/vehiculo/:vehiculoId', async (req, res) => {
  try {
    const vehiculoId = parseInt(req.params.vehiculoId);
    const { page = 1, limit = 20 } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [total, ventas] = await Promise.all([
      prisma.venta.count({ where: { vehiculoId } }),
      prisma.venta.findMany({
        where: { vehiculoId },
        skip,
        take: parseInt(limit),
        orderBy: { fecha: 'desc' },
        include: {
          items: {
            include: {
              producto: { select: { id: true, nombre: true } },
            },
          },
          cliente: { select: { id: true, nombre: true, apellido: true } },
        },
      }),
    ]);

    const ventasMapeadas = ventas.map((v) => ({
      ...addId(v),
      cliente: v.cliente ? addId(v.cliente) : null,
      items: v.items.map((item) => ({
        ...addId(item),
        producto: item.producto ? addId(item.producto) : null,
      })),
    }));

    res.json({ total, page: parseInt(page), pages: Math.ceil(total / parseInt(limit)), ventas: ventasMapeadas });
  } catch (err) {
    console.error('Error al obtener ventas del vehículo:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /Ventas/cliente/:clienteId - Listar ventas de un cliente
router.get('/cliente/:clienteId', async (req, res) => {
  try {
    const clienteId = parseInt(req.params.clienteId);
    const { page = 1, limit = 10 } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [total, ventas] = await Promise.all([
      prisma.venta.count({ where: { clienteId, ...tenantFilter(req) } }),
      prisma.venta.findMany({
        where: { clienteId, ...tenantFilter(req) },
        skip,
        take: parseInt(limit),
        orderBy: { fecha: 'desc' },
        include: {
          items: {
            include: {
              producto: { select: { id: true, nombre: true } },
            },
          },
          cuotas: { orderBy: { numeroCuota: 'asc' } },
        },
      }),
    ]);

    const ventasMapeadas = ventas.map((v) => ({
      ...addId(v),
      items: v.items.map((item) => ({
        ...addId(item),
        producto: item.producto ? { ...item.producto, _id: item.producto.id } : null,
      })),
      cuotas: v.cuotas.map(addId),
    }));

    res.json({
      total,
      page: parseInt(page),
      pages: Math.ceil(total / parseInt(limit)),
      ventas: ventasMapeadas,
    });
  } catch (err) {
    console.error('Error al obtener ventas:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /Ventas/:id - Detalle de una venta
router.get('/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const venta = await prisma.venta.findUnique({
      where: { id },
      include: {
        cliente: true,
        items: {
          include: {
            producto: { select: { id: true, nombre: true, descripcion: true, precio: true } },
          },
        },
        cuotas: { orderBy: { numeroCuota: 'asc' } },
      },
    });

    if (!venta) return res.status(404).json({ error: 'Venta no encontrada' });

    res.json({
      ...addId(venta),
      cliente: venta.cliente ? addId(venta.cliente) : null,
      items: venta.items.map((item) => ({
        ...addId(item),
        producto: item.producto ? { ...item.producto, _id: item.producto.id } : null,
      })),
      cuotas: venta.cuotas.map(addId),
    });
  } catch (err) {
    console.error('Error al obtener venta:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /Ventas/:id - Eliminar una venta (NO restaura stock, es solo para limpieza)
router.delete('/:id', async (req, res) => {
  try {
    await prisma.venta.delete({ where: { id: parseInt(req.params.id) } });
    res.json({ mensaje: 'Venta eliminada' });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Venta no encontrada' });
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
