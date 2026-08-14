const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

const addId = (obj) => ({ ...obj, _id: obj.id });

/**
 * GET /Devoluciones/preview/:ventaId
 * Devuelve los items de la venta original para mostrarlos en el wizard de devolución.
 * Solo incluye items que tengan varianteId (prendas con talle/color).
 */
router.get('/preview/:ventaId', async (req, res) => {
  const ventaId = parseInt(req.params.ventaId);
  if (!ventaId) return res.status(400).json({ error: 'ventaId inválido' });

  try {
    const venta = await prisma.venta.findUnique({
      where: { id: ventaId },
      include: {
        cliente: true,
        items: {
          include: {
            producto: { select: { id: true, nombre: true } },
            variante: { select: { id: true, talle: true, color: true, genero: true, stock: true } },
          },
        },
      },
    });

    if (!venta) return res.status(404).json({ error: 'Venta no encontrada' });

    res.json({
      ...addId(venta),
      cliente: venta.cliente ? addId(venta.cliente) : null,
      items: venta.items.map(i => ({
        ...addId(i),
        producto: addId(i.producto),
        variante: i.variante ? addId(i.variante) : null,
      })),
    });
  } catch (err) {
    console.error('Error en preview devolución:', err);
    res.status(500).json({ error: 'Error al obtener la venta' });
  }
});

/**
 * POST /Devoluciones
 * Procesa una devolución o cambio de prenda.
 *
 * Body:
 * {
 *   ventaOrigenId: Int,
 *   clienteId: Int?,
 *   tipoResolucion: "devolucion_dinero" | "cambio_mismo_precio" | "cambio_mas_caro" | "cambio_mas_barato",
 *   motivoNota: String?,
 *
 *   // Prendas que el cliente devuelve (ENTRAN al stock)
 *   itemsDevueltos: [{ productoId, varianteId?, cantidad, precioUnitario }],
 *
 *   // Prendas que el cliente se lleva en el cambio (SALEN del stock) — vacío si es devolución pura
 *   itemsNuevos: [{ productoId, varianteId?, cantidad, precioUnitario }],
 *
 *   // Calculados en el frontend, verificados aquí
 *   montoDevuelto: Float,  // plata que va al cliente
 *   montoCobrado: Float,   // plata extra que paga el cliente
 * }
 */
router.post('/', async (req, res) => {
  const {
    ventaOrigenId,
    clienteId,
    tipoResolucion,
    motivoNota,
    itemsDevueltos = [],
    itemsNuevos = [],
    montoDevuelto = 0,
    montoCobrado = 0,
  } = req.body;

  const tenantId = req.tenantId || 1; // fallback para modo single-tenant

  // Validaciones básicas
  if (!tipoResolucion) return res.status(400).json({ error: 'tipoResolucion es requerido' });
  if (!itemsDevueltos.length) return res.status(400).json({ error: 'Debe haber al menos una prenda devuelta' });

  const resolucionesValidas = ['devolucion_dinero', 'cambio_mismo_precio', 'cambio_mas_caro', 'cambio_mas_barato'];
  if (!resolucionesValidas.includes(tipoResolucion)) {
    return res.status(400).json({ error: 'tipoResolucion inválido' });
  }

  // En cambios, debe haber items nuevos
  if (tipoResolucion !== 'devolucion_dinero' && !itemsNuevos.length) {
    return res.status(400).json({ error: 'Para un cambio debe especificar las prendas nuevas' });
  }

  try {
    // Si se proveyó ventaOrigenId, verificar que la venta existe (opcional)
    if (ventaOrigenId) {
      const ventaOrigen = await prisma.venta.findUnique({ where: { id: parseInt(ventaOrigenId) } });
      if (!ventaOrigen) return res.status(404).json({ error: 'Venta de origen no encontrada' });
    }

    // Cargar variantes de items nuevos para validar stock
    const varianteNuevosIds = itemsNuevos.filter(i => i.varianteId).map(i => parseInt(i.varianteId));
    const variantesNuevas = varianteNuevosIds.length
      ? await prisma.varianteProducto.findMany({ where: { id: { in: varianteNuevosIds } } })
      : [];
    const varNuevaMap = {};
    variantesNuevas.forEach(v => { varNuevaMap[v.id] = v; });

    // Validar stock disponible de items nuevos
    for (const item of itemsNuevos) {
      if (item.varianteId) {
        const v = varNuevaMap[parseInt(item.varianteId)];
        if (!v) return res.status(404).json({ error: `Variante ${item.varianteId} no encontrada` });
        if (v.stock < parseInt(item.cantidad)) {
          return res.status(400).json({ error: `Stock insuficiente para variante ${v.talle}/${v.color} (disponible: ${v.stock})` });
        }
      }
    }

    // Ejecutar en transacción
    const devolucion = await prisma.$transaction(async (tx) => {
      // 1. Crear la Devolucion con todos sus items
      const allItems = [
        ...itemsDevueltos.map(i => ({
          productoId: parseInt(i.productoId),
          varianteId: i.varianteId ? parseInt(i.varianteId) : null,
          cantidad: parseInt(i.cantidad),
          precioUnitario: parseFloat(i.precioUnitario),
          rol: 'devuelto',
        })),
        ...itemsNuevos.map(i => ({
          productoId: parseInt(i.productoId),
          varianteId: i.varianteId ? parseInt(i.varianteId) : null,
          cantidad: parseInt(i.cantidad),
          precioUnitario: parseFloat(i.precioUnitario),
          rol: 'nuevo',
        })),
      ];

      const dev = await tx.devolucion.create({
        data: {
          tenantId,
          ventaOrigenId: ventaOrigenId ? parseInt(ventaOrigenId) : null,
          clienteId: clienteId ? parseInt(clienteId) : null,
          tipoResolucion,
          motivoNota: motivoNota || null,
          montoDevuelto: parseFloat(montoDevuelto),
          montoCobrado: parseFloat(montoCobrado),
          items: { create: allItems },
        },
        include: { items: true },
      });

      // 2. Devolver stock de prendas que entran (itemsDevueltos)
      for (const item of itemsDevueltos) {
        const cantidad = parseInt(item.cantidad);
        const productoId = parseInt(item.productoId);

        if (item.varianteId) {
          const varId = parseInt(item.varianteId);
          const variante = await tx.varianteProducto.findUnique({ where: { id: varId } });
          const nuevoStock = variante.stock + cantidad;
          await tx.varianteProducto.update({
            where: { id: varId },
            data: { stock: nuevoStock },
          });
          // HistorialSKU
          await tx.historialSKU.create({
            data: {
              tenantId,
              varianteId: varId,
              tipo: 'devolucion',
              cantidad,
              notas: `Devolución #${dev.id} — entra al stock`,
            },
          });
        }

        // StockMovement en el producto
        const producto = await tx.producto.findUnique({ where: { id: productoId } });
        const nuevoStockProd = producto.stock + cantidad;
        await tx.producto.update({ where: { id: productoId }, data: { stock: nuevoStockProd } });
        await tx.stockMovement.create({
          data: {
            productId: productoId,
            previousStock: producto.stock,
            newStock: nuevoStockProd,
            difference: cantidad,
            tipo: 'devolucion',
          },
        });
      }

      // 3. Descontar stock de prendas nuevas que salen (itemsNuevos — solo en cambios)
      for (const item of itemsNuevos) {
        const cantidad = parseInt(item.cantidad);
        const productoId = parseInt(item.productoId);

        if (item.varianteId) {
          const varId = parseInt(item.varianteId);
          const variante = await tx.varianteProducto.findUnique({ where: { id: varId } });
          const nuevoStock = variante.stock - cantidad;
          await tx.varianteProducto.update({
            where: { id: varId },
            data: { stock: nuevoStock },
          });
          // HistorialSKU
          await tx.historialSKU.create({
            data: {
              tenantId,
              varianteId: varId,
              tipo: 'venta',
              cantidad,
              notas: `Cambio #${dev.id} — sale del stock`,
            },
          });
        }

        const producto = await tx.producto.findUnique({ where: { id: productoId } });
        const nuevoStockProd = producto.stock - cantidad;
        await tx.producto.update({ where: { id: productoId }, data: { stock: nuevoStockProd } });
        await tx.stockMovement.create({
          data: {
            productId: productoId,
            previousStock: producto.stock,
            newStock: nuevoStockProd,
            difference: -cantidad,
            tipo: 'cambio',
          },
        });
      }

      return dev;
    });

    res.status(201).json({ ...addId(devolucion), _id: devolucion.id });
  } catch (err) {
    console.error('Error al procesar devolución:', err);
    res.status(500).json({ error: 'Error al procesar la devolución' });
  }
});

/**
 * GET /Devoluciones
 * Historial de devoluciones con filtros opcionales.
 * Query: ?page=1&limit=20&desde=YYYY-MM-DD&hasta=YYYY-MM-DD&tipoResolucion=...
 */
router.get('/', async (req, res) => {
  const { page = 1, limit = 20, desde, hasta, tipoResolucion } = req.query;
  const tenantId = req.tenantId;
  const skip = (parseInt(page) - 1) * parseInt(limit);

  const where = {};
  if (tenantId) where.tenantId = tenantId;
  if (tipoResolucion) where.tipoResolucion = tipoResolucion;
  if (desde || hasta) {
    where.fecha = {};
    if (desde) where.fecha.gte = new Date(desde);
    if (hasta) {
      const h = new Date(hasta);
      h.setHours(23, 59, 59, 999);
      where.fecha.lte = h;
    }
  }

  try {
    const [total, devoluciones] = await Promise.all([
      prisma.devolucion.count({ where }),
      prisma.devolucion.findMany({
        where,
        skip,
        take: parseInt(limit),
        orderBy: { fecha: 'desc' },
        include: {
          items: {
            include: {
              // Enricher datos del producto/variante inline
            },
          },
        },
      }),
    ]);

    // Enriquecer con nombres de producto/variante
    const itemIds = devoluciones.flatMap(d => d.items.map(i => i.productoId));
    const varIds = devoluciones.flatMap(d => d.items.filter(i => i.varianteId).map(i => i.varianteId));
    const [productos, variantes] = await Promise.all([
      itemIds.length ? prisma.producto.findMany({ where: { id: { in: [...new Set(itemIds)] } }, select: { id: true, nombre: true } }) : [],
      varIds.length ? prisma.varianteProducto.findMany({ where: { id: { in: [...new Set(varIds)] } }, select: { id: true, talle: true, color: true } }) : [],
    ]);
    const prodMap = {}; productos.forEach(p => { prodMap[p.id] = p; });
    const varMap = {};  variantes.forEach(v => { varMap[v.id] = v; });

    const items_enriquecidos = (dev) => dev.items.map(i => ({
      ...addId(i),
      producto: prodMap[i.productoId] ? addId(prodMap[i.productoId]) : null,
      variante: i.varianteId && varMap[i.varianteId] ? addId(varMap[i.varianteId]) : null,
    }));

    res.json({
      total,
      page: parseInt(page),
      pages: Math.ceil(total / parseInt(limit)),
      items: devoluciones.map(d => ({
        ...addId(d),
        items: items_enriquecidos(d),
      })),
    });
  } catch (err) {
    console.error('Error listando devoluciones:', err);
    res.status(500).json({ error: 'Error al obtener el historial' });
  }
});

/**
 * GET /Devoluciones/:id
 * Detalle de una devolución específica.
 */
router.get('/:id', async (req, res) => {
  const id = parseInt(req.params.id);
  if (!id) return res.status(400).json({ error: 'ID inválido' });

  try {
    const dev = await prisma.devolucion.findUnique({
      where: { id },
      include: { items: true },
    });
    if (!dev) return res.status(404).json({ error: 'Devolución no encontrada' });

    const itemIds = dev.items.map(i => i.productoId);
    const varIds = dev.items.filter(i => i.varianteId).map(i => i.varianteId);
    const [productos, variantes, ventaOrigen] = await Promise.all([
      prisma.producto.findMany({ where: { id: { in: itemIds } }, select: { id: true, nombre: true } }),
      varIds.length ? prisma.varianteProducto.findMany({ where: { id: { in: varIds } }, select: { id: true, talle: true, color: true, genero: true } }) : [],
      prisma.venta.findUnique({ where: { id: dev.ventaOrigenId }, select: { id: true, fecha: true, total: true } }),
    ]);
    const prodMap = {}; productos.forEach(p => { prodMap[p.id] = p; });
    const varMap = {};  variantes.forEach(v => { varMap[v.id] = v; });

    res.json({
      ...addId(dev),
      ventaOrigen: ventaOrigen ? addId(ventaOrigen) : null,
      items: dev.items.map(i => ({
        ...addId(i),
        producto: prodMap[i.productoId] ? addId(prodMap[i.productoId]) : null,
        variante: i.varianteId && varMap[i.varianteId] ? addId(varMap[i.varianteId]) : null,
      })),
    });
  } catch (err) {
    console.error('Error en detalle devolución:', err);
    res.status(500).json({ error: 'Error al obtener la devolución' });
  }
});

/**
 * GET /Devoluciones/stats/resumen
 * Resumen para el balance / estadísticas.
 * Query: ?desde=YYYY-MM-DD&hasta=YYYY-MM-DD
 * Retorna: { totalDevoluciones, montoTotalDevuelto, montoTotalCobrado, cantidadPorTipo: {...} }
 */
router.get('/stats/resumen', async (req, res) => {
  const { desde, hasta } = req.query;
  const tenantId = req.tenantId;

  const where = {};
  if (tenantId) where.tenantId = tenantId;
  if (desde || hasta) {
    where.fecha = {};
    if (desde) where.fecha.gte = new Date(desde);
    if (hasta) {
      const h = new Date(hasta);
      h.setHours(23, 59, 59, 999);
      where.fecha.lte = h;
    }
  }

  try {
    const [aggregate, porTipo] = await Promise.all([
      prisma.devolucion.aggregate({
        where,
        _count: { id: true },
        _sum: { montoDevuelto: true, montoCobrado: true },
      }),
      prisma.devolucion.groupBy({
        by: ['tipoResolucion'],
        where,
        _count: { id: true },
        _sum: { montoDevuelto: true, montoCobrado: true },
      }),
    ]);

    const cantidadPorTipo = {};
    porTipo.forEach(row => {
      cantidadPorTipo[row.tipoResolucion] = {
        cantidad: row._count.id,
        montoDevuelto: row._sum.montoDevuelto || 0,
        montoCobrado: row._sum.montoCobrado || 0,
      };
    });

    res.json({
      totalDevoluciones: aggregate._count.id,
      montoTotalDevuelto: aggregate._sum.montoDevuelto || 0,
      montoTotalCobrado: aggregate._sum.montoCobrado || 0,
      // impacto neto: negativo = la empresa pagó más de lo que cobró
      impactoNeto: (aggregate._sum.montoCobrado || 0) - (aggregate._sum.montoDevuelto || 0),
      cantidadPorTipo,
    });
  } catch (err) {
    console.error('Error en stats devoluciones:', err);
    res.status(500).json({ error: 'Error al obtener estadísticas' });
  }
});

module.exports = router;
