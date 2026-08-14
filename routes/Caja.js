const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

const tenantFilter = (req) => (req.tenantId ? { tenantId: req.tenantId } : {});

// =============================================
// GET /Caja/activa - Obtener caja abierta actual
// =============================================
router.get('/activa', async (req, res) => {
  try {
    const where = { estado: 'abierta', ...tenantFilter(req) };
    if (req.sucursalId) where.sucursalId = req.sucursalId;
    const caja = await prisma.caja.findFirst({
      where,
      orderBy: { fechaApertura: 'desc' }
    });
    res.json({ caja });
  } catch (err) {
    console.error('Error al obtener caja activa:', err);
    res.status(500).json({ error: 'Error al obtener caja activa' });
  }
});

// =============================================
// GET /Caja/historial - Historial de cajas cerradas
// =============================================
router.get('/historial', async (req, res) => {
  try {
    const { page = 1, limit = 20 } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const where = { estado: 'cerrada', ...tenantFilter(req) };
    if (req.sucursalId) where.sucursalId = req.sucursalId;

    const [cajas, total] = await Promise.all([
      prisma.caja.findMany({
        where,
        orderBy: { fechaApertura: 'desc' },
        skip,
        take: parseInt(limit)
      }),
      prisma.caja.count({ where })
    ]);

    res.json({
      cajas,
      total,
      pages: Math.ceil(total / parseInt(limit)),
      page: parseInt(page)
    });
  } catch (err) {
    console.error('Error al obtener historial de cajas:', err);
    res.status(500).json({ error: 'Error al obtener historial' });
  }
});

// =============================================
// GET /Caja/:id - Detalle de una caja específica
// =============================================
router.get('/:id', async (req, res) => {
  try {
    const caja = await prisma.caja.findUnique({
      where: { id: parseInt(req.params.id) }
    });
    if (!caja) return res.status(404).json({ error: 'Caja no encontrada' });
    res.json(caja);
  } catch (err) {
    console.error('Error al obtener caja:', err);
    res.status(500).json({ error: 'Error al obtener caja' });
  }
});

// =============================================
// POST /Caja/abrir - Apertura de caja
// =============================================
router.post('/abrir', async (req, res) => {
  try {
    const { montoApertura, cajero, observaciones } = req.body;

    if (montoApertura === undefined || montoApertura === null) {
      return res.status(400).json({ error: 'El monto de apertura es requerido' });
    }

    // Verificar que no haya una caja abierta
    const cajaAbierta = await prisma.caja.findFirst({
      where: { estado: 'abierta', ...tenantFilter(req) }
    });

    if (cajaAbierta) {
      return res.status(400).json({
        error: 'Ya existe una caja abierta. Debe cerrarla antes de abrir una nueva.',
        cajaId: cajaAbierta.id
      });
    }

    const caja = await prisma.caja.create({
      data: {
        montoApertura: parseFloat(montoApertura),
        cajero: cajero || null,
        observacionesApertura: observaciones || null,
        estado: 'abierta',
        sucursalId: req.sucursalId || null,
        ...tenantFilter(req),
      }
    });

    res.status(201).json(caja);
  } catch (err) {
    console.error('Error al abrir caja:', err);
    res.status(500).json({ error: 'Error al abrir caja' });
  }
});

// =============================================
// POST /Caja/:id/cerrar - Cierre de caja
// =============================================
router.post('/:id/cerrar', async (req, res) => {
  try {
    const cajaId = parseInt(req.params.id);
    const {
      montoCierreEfectivo = 0,
      montoCierreTarjeta = 0,
      montoCierreMP = 0,
      montoCierreCheques = 0,
      montoCierreOtros = 0,
      observaciones
    } = req.body;

    // Buscar la caja
    const caja = await prisma.caja.findUnique({ where: { id: cajaId } });
    if (!caja) return res.status(404).json({ error: 'Caja no encontrada' });
    if (caja.estado === 'cerrada') return res.status(400).json({ error: 'Esta caja ya está cerrada' });

    // Calcular ventas del período desde apertura hasta ahora
    const fechaDesde = caja.fechaApertura;
    const fechaHasta = new Date();

    const ventaWhere = { fecha: { gte: fechaDesde, lte: fechaHasta }, ...tenantFilter(req) };
    if (caja.sucursalId) ventaWhere.sucursalId = caja.sucursalId;
    const ventas = await prisma.venta.findMany({ where: ventaWhere });

    let ventasEfectivo = 0;
    let ventasTarjeta = 0;
    let ventasMP = 0;
    let ventasTotal = 0;

    for (const v of ventas) {
      ventasTotal += v.total;
      if (v.tipoPago === 'efectivo') {
        ventasEfectivo += v.total;
      } else if (v.tipoPago === 'tarjeta') {
        ventasTarjeta += v.total;
      } else if (v.tipoPago === 'mercadopago' || v.tipoPago === 'transferencia') {
        ventasMP += v.total;
      } else {
        // cuenta_corriente u otros no se cuentan en caja física
      }
    }

    // El efectivo esperado = apertura + ventas en efectivo
    const efectivoEsperado = caja.montoApertura + ventasEfectivo;

    // Total contado
    const totalContado = parseFloat(montoCierreEfectivo)
      + parseFloat(montoCierreTarjeta)
      + parseFloat(montoCierreMP)
      + parseFloat(montoCierreCheques)
      + parseFloat(montoCierreOtros);

    // Total esperado (efectivo neto + tarjeta + MP del sistema)
    const totalEsperado = efectivoEsperado + ventasTarjeta + ventasMP;

    // Diferencia
    const diferencia = totalContado - totalEsperado;

    const cajaCerrada = await prisma.caja.update({
      where: { id: cajaId },
      data: {
        estado: 'cerrada',
        fechaCierre: fechaHasta,
        montoCierreEfectivo: parseFloat(montoCierreEfectivo),
        montoCierreTarjeta: parseFloat(montoCierreTarjeta),
        montoCierreMP: parseFloat(montoCierreMP),
        montoCierreCheques: parseFloat(montoCierreCheques),
        montoCierreOtros: parseFloat(montoCierreOtros),
        ventasEfectivo,
        ventasTarjeta,
        ventasMP,
        ventasTotal,
        cantidadVentas: ventas.length,
        diferencia,
        observacionesCierre: observaciones || null
      }
    });

    res.json({
      caja: cajaCerrada,
      resumen: {
        efectivoEsperado,
        totalEsperado,
        totalContado,
        diferencia,
        cuadra: Math.abs(diferencia) < 0.01,
        cantidadVentas: ventas.length
      }
    });
  } catch (err) {
    console.error('Error al cerrar caja:', err);
    res.status(500).json({ error: 'Error al cerrar caja' });
  }
});

// =============================================
// GET /Caja/:id/resumen-parcial - Resumen en vivo
// =============================================
router.get('/:id/resumen-parcial', async (req, res) => {
  try {
    const cajaId = parseInt(req.params.id);
    const caja = await prisma.caja.findUnique({ where: { id: cajaId } });
    if (!caja) return res.status(404).json({ error: 'Caja no encontrada' });

    const rpWhere = { fecha: { gte: caja.fechaApertura, lte: new Date() }, ...tenantFilter(req) };
    if (caja.sucursalId) rpWhere.sucursalId = caja.sucursalId;
    const ventas = await prisma.venta.findMany({
      where: rpWhere,
      include: { items: { include: { producto: true } } }
    });

    let ventasEfectivo = 0;
    let ventasTarjeta = 0;
    let ventasMP = 0;
    let ventasCuenta = 0;
    let ventasTotal = 0;

    for (const v of ventas) {
      ventasTotal += v.total;
      if (v.tipoPago === 'efectivo') ventasEfectivo += v.total;
      else if (v.tipoPago === 'tarjeta') ventasTarjeta += v.total;
      else if (v.tipoPago === 'mercadopago' || v.tipoPago === 'transferencia') ventasMP += v.total;
      else ventasCuenta += v.total;
    }

    const efectivoEsperado = caja.montoApertura + ventasEfectivo;

    res.json({
      montoApertura: caja.montoApertura,
      cantidadVentas: ventas.length,
      ventasEfectivo,
      ventasTarjeta,
      ventasMP,
      ventasCuenta,
      ventasTotal,
      efectivoEsperado,
      horasAbierta: ((new Date() - new Date(caja.fechaApertura)) / 3600000).toFixed(1)
    });
  } catch (err) {
    console.error('Error al obtener resumen parcial:', err);
    res.status(500).json({ error: 'Error al obtener resumen parcial' });
  }
});

// =============================================
// DELETE /Caja/:id - Eliminar caja (solo cerradas)
// =============================================
router.delete('/:id', async (req, res) => {
  try {
    const caja = await prisma.caja.findUnique({ where: { id: parseInt(req.params.id) } });
    if (!caja) return res.status(404).json({ error: 'Caja no encontrada' });
    if (caja.estado === 'abierta') return res.status(400).json({ error: 'No se puede eliminar una caja abierta' });

    await prisma.caja.delete({ where: { id: caja.id } });
    res.json({ ok: true });
  } catch (err) {
    console.error('Error al eliminar caja:', err);
    res.status(500).json({ error: 'Error al eliminar caja' });
  }
});

module.exports = router;
