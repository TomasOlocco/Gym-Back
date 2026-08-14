const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');
const arca = require('../services/arcaService');
const tenantConfig = require('../tenant.config');

const addId = (obj) => ({ ...obj, _id: obj.id });

// ═══════════════════════════════════════
// GET /Facturas - Listar facturas
// ═══════════════════════════════════════
router.get('/', async (req, res) => {
  try {
    const { page = 1, limit = 20, estado, tipo } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const where = {};
    if (estado) where.estado = estado;
    if (tipo) where.tipoComprobante = parseInt(tipo);

    const [total, facturas] = await Promise.all([
      prisma.factura.count({ where }),
      prisma.factura.findMany({
        where,
        skip,
        take: parseInt(limit),
        orderBy: { fecha: 'desc' },
        include: {
          items: true,
          venta: {
            select: { id: true, clienteId: true, total: true, fecha: true },
          },
        },
      }),
    ]);

    res.json({
      total,
      page: parseInt(page),
      pages: Math.ceil(total / parseInt(limit)),
      facturas: facturas.map(f => ({
        ...addId(f),
        items: f.items.map(addId),
        venta: f.venta ? addId(f.venta) : null,
        tipoNombre: arca.NOMBRE_COMPROBANTE[f.tipoComprobante] || `Tipo ${f.tipoComprobante}`,
        condicionIVANombre: arca.NOMBRE_CONDICION_IVA[f.condicionIVAReceptor] || '',
      })),
    });
  } catch (err) {
    console.error('Error al listar facturas:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════
// GET /Facturas/config - Info de configuración ARCA para el frontend
// ═══════════════════════════════════════
router.get('/config', (req, res) => {
  const { arca: arcaConfig } = tenantConfig;
  res.json({
    configurado: arca.isConfigured(),
    condicionIVA: arcaConfig.condicionIVA,
    razonSocial: arcaConfig.razonSocial,
    puntoVenta: arcaConfig.puntoVenta,
    cuit: arcaConfig.cuit ? arcaConfig.cuit.replace(/(\d{2})(\d{8})(\d{1})/, '$1-$2-$3') : '',
    production: arcaConfig.production,
    tiposComprobante: arca.NOMBRE_COMPROBANTE,
    condicionesIVA: arca.NOMBRE_CONDICION_IVA,
    tiposDocumento: {
      80: 'CUIT',
      86: 'CUIL',
      96: 'DNI',
      99: 'Sin identificar',
    },
  });
});

// ═══════════════════════════════════════
// GET /Facturas/:id - Detalle de una factura
// ═══════════════════════════════════════
router.get('/:id', async (req, res) => {
  try {
    const factura = await prisma.factura.findUnique({
      where: { id: parseInt(req.params.id) },
      include: {
        items: true,
        venta: {
          include: {
            cliente: { select: { id: true, nombre: true, apellido: true, telefono: true } },
            items: {
              include: {
                producto: { select: { id: true, nombre: true } },
              },
            },
          },
        },
      },
    });

    if (!factura) return res.status(404).json({ error: 'Factura no encontrada' });

    res.json({
      ...addId(factura),
      items: factura.items.map(addId),
      venta: factura.venta ? {
        ...addId(factura.venta),
        cliente: factura.venta.cliente ? addId(factura.venta.cliente) : null,
      } : null,
      tipoNombre: arca.NOMBRE_COMPROBANTE[factura.tipoComprobante] || `Tipo ${factura.tipoComprobante}`,
      condicionIVANombre: arca.NOMBRE_CONDICION_IVA[factura.condicionIVAReceptor] || '',
    });
  } catch (err) {
    console.error('Error al obtener factura:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════
// POST /Facturas - Crear factura (borrador o emitir directamente)
// ═══════════════════════════════════════
// Body: {
//   ventaId?,              // Vincular a una venta existente (opcional)
//   tipoDocReceptor,       // 80=CUIT, 96=DNI, 99=Sin ID
//   nroDocReceptor,        // Número de doc
//   razonSocialReceptor?,  // Razón social
//   condicionIVAReceptor,  // 1=RI, 5=CF, 6=Monotrib
//   concepto?,             // 1=Productos (default), 2=Servicios, 3=Ambos
//   items: [{ descripcion, cantidad, precioUnitario, alicuotaIVA? }],
//   emitir?                // true = emitir a ARCA inmediatamente
// }
router.post('/', async (req, res) => {
  try {
    const {
      ventaId,
      tipoDocReceptor = 99,
      nroDocReceptor = '0',
      razonSocialReceptor = '',
      condicionIVAReceptor = 5,
      concepto = 1,
      items,
      emitir = false,
      fechaServDesde,
      fechaServHasta,
      fechaVtoPago,
    } = req.body;

    // Validaciones
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Se requiere al menos un item' });
    }

    // Si es CF y total <= 30757.41 (monto actual ARCA), no requiere datos de receptor
    // Si es RI, se requiere CUIT
    if (condicionIVAReceptor === 1 && tipoDocReceptor !== 80) {
      return res.status(400).json({ error: 'Para Responsable Inscripto se requiere CUIT (tipo doc 80)' });
    }

    // Verificar que la venta no tenga ya factura
    if (ventaId) {
      const facturaExistente = await prisma.factura.findUnique({ where: { ventaId: parseInt(ventaId) } });
      if (facturaExistente) {
        return res.status(400).json({ error: 'Esta venta ya tiene una factura asociada' });
      }
    }

    // Determinar tipo de comprobante automáticamente
    const tipoComprobante = arca.determinarTipoComprobante(condicionIVAReceptor);
    const condicionEmisor = tenantConfig.arca?.condicionIVA || 'monotributista';
    const esFacturaC = [11, 12, 13].includes(tipoComprobante);

    // Calcular montos
    let importeNeto = 0;
    let importeIVA = 0;
    const itemsPreparados = [];

    for (const item of items) {
      const cantidad = parseFloat(item.cantidad) || 1;
      const precioUnitario = parseFloat(item.precioUnitario) || 0;
      const bonificacion = parseFloat(item.bonificacion) || 0;
      const alicuotaIVA = esFacturaC ? 0 : (parseFloat(item.alicuotaIVA) ?? 21);

      const subtotalBruto = cantidad * precioUnitario;
      const descuento = subtotalBruto * (bonificacion / 100);
      const subtotal = arca.round(subtotalBruto - descuento);
      const ivaItem = esFacturaC ? 0 : arca.round(subtotal * (alicuotaIVA / 100));

      importeNeto += subtotal;
      importeIVA += ivaItem;

      itemsPreparados.push({
        descripcion: item.descripcion || 'Producto',
        cantidad,
        precioUnitario: arca.round(precioUnitario),
        bonificacion,
        subtotal,
        alicuotaIVA,
        importeIVA: ivaItem,
      });
    }

    importeNeto = arca.round(importeNeto);
    importeIVA = arca.round(importeIVA);
    const importeTotal = arca.round(importeNeto + importeIVA);

    // Obtener próximo número de comprobante
    let numeroComprobante = 0;
    const puntoVenta = tenantConfig.arca?.puntoVenta || 1;

    if (emitir && arca.isConfigured()) {
      // Se asignará al emitir
    } else {
      // Para borradores, obtener último de la DB
      const ultimaFactura = await prisma.factura.findFirst({
        where: { tipoComprobante, puntoVenta },
        orderBy: { numeroComprobante: 'desc' },
        select: { numeroComprobante: true },
      });
      numeroComprobante = (ultimaFactura?.numeroComprobante || 0) + 1;
    }

    // Crear factura en DB
    let factura = await prisma.factura.create({
      data: {
        ventaId: ventaId ? parseInt(ventaId) : null,
        tipoComprobante,
        puntoVenta,
        numeroComprobante,
        tipoDocReceptor: parseInt(tipoDocReceptor),
        nroDocReceptor: String(nroDocReceptor),
        razonSocialReceptor,
        condicionIVAReceptor: parseInt(condicionIVAReceptor),
        concepto: parseInt(concepto),
        importeNeto,
        importeIVA,
        importeTotal,
        estado: 'borrador',
        fechaServDesde: fechaServDesde ? new Date(fechaServDesde) : null,
        fechaServHasta: fechaServHasta ? new Date(fechaServHasta) : null,
        fechaVtoPago: fechaVtoPago ? new Date(fechaVtoPago) : null,
        items: { create: itemsPreparados },
      },
      include: { items: true },
    });

    // Emitir a ARCA si se solicita
    if (emitir && arca.isConfigured()) {
      try {
        const itemsIVA = itemsPreparados
          .filter(i => i.alicuotaIVA > 0)
          .map(i => ({
            baseImponible: i.subtotal,
            alicuota: i.alicuotaIVA,
            importe: i.importeIVA,
          }));

        const resultado = await arca.crearComprobante({
          tipoComprobante,
          concepto: parseInt(concepto),
          tipoDocReceptor: parseInt(tipoDocReceptor),
          nroDocReceptor: String(nroDocReceptor),
          importeNeto,
          importeIVA,
          importeTotal,
          itemsIVA,
          fechaServDesde: fechaServDesde ? new Date(fechaServDesde) : null,
          fechaServHasta: fechaServHasta ? new Date(fechaServHasta) : null,
          fechaVtoPago: fechaVtoPago ? new Date(fechaVtoPago) : null,
        });

        factura = await prisma.factura.update({
          where: { id: factura.id },
          data: {
            cae: resultado.cae,
            caeFchVto: resultado.caeFchVto,
            numeroComprobante: resultado.cbteDesde,
            estado: 'autorizada',
          },
          include: { items: true },
        });
      } catch (arcaError) {
        // Guardar error pero no borrar la factura
        factura = await prisma.factura.update({
          where: { id: factura.id },
          data: {
            estado: 'rechazada',
            observaciones: arcaError.message,
          },
          include: { items: true },
        });
      }
    }

    res.status(201).json({
      ...addId(factura),
      items: factura.items.map(addId),
      tipoNombre: arca.NOMBRE_COMPROBANTE[factura.tipoComprobante],
    });
  } catch (err) {
    console.error('Error al crear factura:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════
// POST /Facturas/:id/emitir - Emitir un borrador a ARCA
// ═══════════════════════════════════════
router.post('/:id/emitir', async (req, res) => {
  try {
    if (!arca.isConfigured()) {
      return res.status(400).json({
        error: 'ARCA no está configurado. Configurá ARCA_CUIT, certificados y punto de venta en el .env',
      });
    }

    const factura = await prisma.factura.findUnique({
      where: { id: parseInt(req.params.id) },
      include: { items: true },
    });

    if (!factura) return res.status(404).json({ error: 'Factura no encontrada' });
    if (factura.estado === 'autorizada') {
      return res.status(400).json({ error: 'Esta factura ya fue autorizada' });
    }

    const esFacturaC = [11, 12, 13].includes(factura.tipoComprobante);

    const itemsIVA = factura.items
      .filter(i => i.alicuotaIVA > 0 && !esFacturaC)
      .map(i => ({
        baseImponible: i.subtotal,
        alicuota: i.alicuotaIVA,
        importe: i.importeIVA,
      }));

    const resultado = await arca.crearComprobante({
      tipoComprobante: factura.tipoComprobante,
      concepto: factura.concepto,
      tipoDocReceptor: factura.tipoDocReceptor,
      nroDocReceptor: factura.nroDocReceptor,
      importeNeto: factura.importeNeto,
      importeIVA: factura.importeIVA,
      importeTotal: factura.importeTotal,
      itemsIVA,
      fechaServDesde: factura.fechaServDesde,
      fechaServHasta: factura.fechaServHasta,
      fechaVtoPago: factura.fechaVtoPago,
    });

    const actualizada = await prisma.factura.update({
      where: { id: factura.id },
      data: {
        cae: resultado.cae,
        caeFchVto: resultado.caeFchVto,
        numeroComprobante: resultado.cbteDesde,
        estado: 'autorizada',
        observaciones: null,
      },
      include: { items: true },
    });

    res.json({
      ...addId(actualizada),
      items: actualizada.items.map(addId),
      tipoNombre: arca.NOMBRE_COMPROBANTE[actualizada.tipoComprobante],
    });
  } catch (err) {
    console.error('Error al emitir factura:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════
// POST /Facturas/desde-venta/:ventaId - Crear factura desde una venta existente
// ═══════════════════════════════════════
router.post('/desde-venta/:ventaId', async (req, res) => {
  try {
    const ventaId = parseInt(req.params.ventaId);
    const {
      tipoDocReceptor = 99,
      nroDocReceptor = '0',
      razonSocialReceptor = '',
      condicionIVAReceptor = 5,
      emitir = false,
    } = req.body;

    // Verificar venta
    const venta = await prisma.venta.findUnique({
      where: { id: ventaId },
      include: {
        items: { include: { producto: true } },
        cliente: true,
        factura: true,
      },
    });

    if (!venta) return res.status(404).json({ error: 'Venta no encontrada' });
    if (venta.factura) {
      return res.status(400).json({ error: 'Esta venta ya tiene factura asociada' });
    }

    // Convertir items de venta a items de factura
    const items = venta.items.map(item => ({
      descripcion: item.producto?.nombre || `Producto #${item.productoId}`,
      cantidad: item.cantidad,
      precioUnitario: item.precioUnitario,
    }));

    // Usar razón social del cliente si no se provee
    const razonSocial = razonSocialReceptor ||
      `${venta.cliente?.nombre || ''} ${venta.cliente?.apellido || ''}`.trim() ||
      'Consumidor Final';

    // Reenviar al body y dejar que el middleware de POST / lo procese
    req.body = {
      ventaId,
      tipoDocReceptor,
      nroDocReceptor,
      razonSocialReceptor: razonSocial,
      condicionIVAReceptor,
      concepto: 1,
      items,
      emitir,
    };

    // Llamar directamente al siguiente middleware (POST /)
    // Usamos _router_processed como flag para evitar recursión
    req.url = '/';
    req.method = 'POST';
    router.handle(req, res);
  } catch (err) {
    console.error('Error al crear factura desde venta:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════
// POST /Facturas/:id/nota-credito — Crear Nota de Crédito desde factura autorizada
// ═══════════════════════════════════════
// Body: { emitir?: boolean, motivo?: string }
router.post('/:id/nota-credito', async (req, res) => {
  try {
    const facturaOriginal = await prisma.factura.findUnique({
      where: { id: parseInt(req.params.id) },
      include: { items: true },
    });

    if (!facturaOriginal) return res.status(404).json({ error: 'Factura no encontrada' });
    if (facturaOriginal.estado !== 'autorizada') {
      return res.status(400).json({ error: 'Solo se puede emitir NC sobre facturas autorizadas' });
    }

    // Verificar que no exista NC ya creada para esta factura
    const ncExistente = await prisma.factura.findFirst({
      where: { facturaOrigenId: facturaOriginal.id },
    });
    if (ncExistente) {
      return res.status(400).json({ error: 'Ya existe una Nota de Crédito para esta factura' });
    }

    const { emitir = false, motivo = 'Anulación de comprobante' } = req.body;

    // Determinar tipo de NC según tipo de factura original
    // FA 1→NC 3 | FB 6→NC 8 | FC 11→NC 13
    const tipoNC = facturaOriginal.tipoComprobante === 1 ? 3
      : facturaOriginal.tipoComprobante === 6 ? 8
      : 13;

    const puntoVenta = facturaOriginal.puntoVenta;

    // Número de NC
    const ultimaNC = await prisma.factura.findFirst({
      where: { tipoComprobante: tipoNC, puntoVenta },
      orderBy: { numeroComprobante: 'desc' },
      select: { numeroComprobante: true },
    });
    const numeroNC = (ultimaNC?.numeroComprobante || 0) + 1;

    // Crear NC en DB
    let nc = await prisma.factura.create({
      data: {
        tipoComprobante: tipoNC,
        puntoVenta,
        numeroComprobante: numeroNC,
        tipoDocReceptor: facturaOriginal.tipoDocReceptor,
        nroDocReceptor: facturaOriginal.nroDocReceptor,
        razonSocialReceptor: facturaOriginal.razonSocialReceptor,
        condicionIVAReceptor: facturaOriginal.condicionIVAReceptor,
        concepto: facturaOriginal.concepto,
        importeNeto: facturaOriginal.importeNeto,
        importeIVA: facturaOriginal.importeIVA,
        importeTotal: facturaOriginal.importeTotal,
        estado: 'borrador',
        observaciones: motivo,
        facturaOrigenId: facturaOriginal.id,
        items: {
          create: facturaOriginal.items.map(i => ({
            descripcion: i.descripcion,
            cantidad: i.cantidad,
            precioUnitario: i.precioUnitario,
            bonificacion: i.bonificacion,
            subtotal: i.subtotal,
            alicuotaIVA: i.alicuotaIVA,
            importeIVA: i.importeIVA,
          })),
        },
      },
      include: { items: true },
    });

    // Emitir a ARCA si se solicita
    if (emitir && arca.isConfigured()) {
      try {
        const esNC_C = [13].includes(tipoNC);
        const itemsIVA = nc.items
          .filter(i => i.alicuotaIVA > 0 && !esNC_C)
          .map(i => ({
            baseImponible: i.subtotal,
            alicuota: i.alicuotaIVA,
            importe: i.importeIVA,
          }));

        const resultado = await arca.crearComprobante({
          tipoComprobante: tipoNC,
          concepto: nc.concepto,
          tipoDocReceptor: nc.tipoDocReceptor,
          nroDocReceptor: nc.nroDocReceptor,
          importeNeto: nc.importeNeto,
          importeIVA: nc.importeIVA,
          importeTotal: nc.importeTotal,
          itemsIVA,
        });

        nc = await prisma.factura.update({
          where: { id: nc.id },
          data: {
            cae: resultado.cae,
            caeFchVto: resultado.caeFchVto,
            numeroComprobante: resultado.cbteDesde,
            estado: 'autorizada',
          },
          include: { items: true },
        });
      } catch (arcaError) {
        nc = await prisma.factura.update({
          where: { id: nc.id },
          data: { estado: 'rechazada', observaciones: arcaError.message },
          include: { items: true },
        });
      }
    }

    res.status(201).json({
      ...addId(nc),
      items: nc.items.map(addId),
      tipoNombre: arca.NOMBRE_COMPROBANTE[nc.tipoComprobante],
      facturaOrigenId: facturaOriginal.id,
    });
  } catch (err) {
    console.error('Error al crear NC:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════
// POST /Facturas/emitir-lote — Emitir varios borradores a ARCA
// ═══════════════════════════════════════
// Body: { facturaIds: [1, 2, 3] }
router.post('/emitir-lote', async (req, res) => {
  try {
    if (!arca.isConfigured()) {
      return res.status(400).json({ error: 'ARCA no está configurado' });
    }

    const { facturaIds } = req.body;
    if (!Array.isArray(facturaIds) || facturaIds.length === 0) {
      return res.status(400).json({ error: 'Se requiere un array facturaIds' });
    }

    const resultados = [];

    for (const rawId of facturaIds) {
      const id = parseInt(rawId);
      if (isNaN(id)) continue;

      const factura = await prisma.factura.findUnique({
        where: { id },
        include: { items: true },
      });

      if (!factura) {
        resultados.push({ id, ok: false, error: 'No encontrada' });
        continue;
      }
      if (factura.estado === 'autorizada') {
        resultados.push({ id, ok: false, error: 'Ya autorizada' });
        continue;
      }

      try {
        const esFacturaC = [11, 12, 13].includes(factura.tipoComprobante);
        const itemsIVA = factura.items
          .filter(i => i.alicuotaIVA > 0 && !esFacturaC)
          .map(i => ({
            baseImponible: i.subtotal,
            alicuota: i.alicuotaIVA,
            importe: i.importeIVA,
          }));

        const resultado = await arca.crearComprobante({
          tipoComprobante: factura.tipoComprobante,
          concepto: factura.concepto,
          tipoDocReceptor: factura.tipoDocReceptor,
          nroDocReceptor: factura.nroDocReceptor,
          importeNeto: factura.importeNeto,
          importeIVA: factura.importeIVA,
          importeTotal: factura.importeTotal,
          itemsIVA,
          fechaServDesde: factura.fechaServDesde,
          fechaServHasta: factura.fechaServHasta,
          fechaVtoPago: factura.fechaVtoPago,
        });

        const actualizada = await prisma.factura.update({
          where: { id: factura.id },
          data: {
            cae: resultado.cae,
            caeFchVto: resultado.caeFchVto,
            numeroComprobante: resultado.cbteDesde,
            estado: 'autorizada',
            observaciones: null,
          },
        });

        resultados.push({ id, ok: true, cae: resultado.cae, total: factura.importeTotal });
      } catch (arcaErr) {
        await prisma.factura.update({
          where: { id: factura.id },
          data: { estado: 'rechazada', observaciones: arcaErr.message },
        });
        resultados.push({ id, ok: false, error: arcaErr.message });
      }
    }

    const exitosos = resultados.filter(r => r.ok).length;
    res.json({
      total: resultados.length,
      exitosos,
      fallidos: resultados.length - exitosos,
      resultados,
    });
  } catch (err) {
    console.error('Error al emitir lote:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════
// DELETE /Facturas/:id - Eliminar borrador (no se puede eliminar autorizada)
// ═══════════════════════════════════════
router.delete('/:id', async (req, res) => {
  try {
    const factura = await prisma.factura.findUnique({
      where: { id: parseInt(req.params.id) },
    });

    if (!factura) return res.status(404).json({ error: 'Factura no encontrada' });
    if (factura.estado === 'autorizada') {
      return res.status(400).json({
        error: 'No se puede eliminar una factura autorizada. Emití una Nota de Crédito instead.',
      });
    }

    await prisma.factura.delete({ where: { id: factura.id } });
    res.json({ mensaje: 'Factura eliminada' });
  } catch (err) {
    console.error('Error al eliminar factura:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
