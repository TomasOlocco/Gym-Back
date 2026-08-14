const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

const addId = (obj) => ({ ...obj, _id: obj.id });
const tenantFilter = (req) => (req.tenantId ? { tenantId: req.tenantId } : {});

// ═══ GET /Gastos — Listar todos los gastos fijos ═══
router.get('/', async (req, res) => {
  try {
    const { activo } = req.query;
    const where = { ...tenantFilter(req) };
    if (activo !== undefined) where.activo = activo === 'true';

    const gastos = await prisma.gastoFijo.findMany({
      where,
      orderBy: [{ activo: 'desc' }, { categoria: 'asc' }, { concepto: 'asc' }],
    });

    // Calcular resumen
    const activos = gastos.filter(g => g.activo);
    const totalMensual = activos.reduce((sum, g) => sum + g.monto, 0);

    const porCategoria = {};
    activos.forEach(g => {
      porCategoria[g.categoria] = (porCategoria[g.categoria] || 0) + g.monto;
    });

    res.json({
      gastos: gastos.map(addId),
      resumen: {
        totalMensual: Math.round(totalMensual * 100) / 100,
        cantidadActivos: activos.length,
        cantidadInactivos: gastos.length - activos.length,
        porCategoria,
      },
    });
  } catch (err) {
    console.error('Error al obtener gastos:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═══ POST /Gastos — Crear un gasto fijo ═══
router.post('/', async (req, res) => {
  const { concepto, monto, categoria, notas, tipo } = req.body;
  if (!concepto || !concepto.trim()) {
    return res.status(400).json({ error: 'El concepto es requerido' });
  }
  if (monto == null || monto <= 0) {
    return res.status(400).json({ error: 'El monto debe ser mayor a 0' });
  }

  try {
    const gasto = await prisma.gastoFijo.create({
      data: {
        concepto: concepto.trim(),
        monto: parseFloat(monto),
        categoria: categoria || 'general',
        tipo: tipo === 'variable' ? 'variable' : 'fijo',
        notas: notas ? notas.trim() : null,
        ...tenantFilter(req),
      },
    });
    res.status(201).json(addId(gasto));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ═══ PUT /Gastos/:id — Actualizar un gasto fijo ═══
router.put('/:id', async (req, res) => {
  const id = parseInt(req.params.id);
  try {
    const gastoActual = await prisma.gastoFijo.findUnique({ where: { id } });
    if (!gastoActual) return res.status(404).json({ error: 'Gasto no encontrado' });

    const data = {};
    if (req.body.concepto !== undefined) data.concepto = req.body.concepto.trim();
    if (req.body.monto !== undefined) data.monto = parseFloat(req.body.monto);
    if (req.body.categoria !== undefined) data.categoria = req.body.categoria;
    if (req.body.activo !== undefined) data.activo = req.body.activo;
    if (req.body.notas !== undefined) data.notas = req.body.notas ? req.body.notas.trim() : null;
    if (req.body.tipo !== undefined) data.tipo = req.body.tipo === 'variable' ? 'variable' : 'fijo';

    const tipoFinal = data.tipo || gastoActual.tipo;
    const montoNuevo = data.monto;
    const montoAnterior = gastoActual.monto;
    const montoChanged = montoNuevo !== undefined && montoNuevo !== montoAnterior;

    // Si el gasto es variable y el monto cambió, registrar en el historial
    const ops = [prisma.gastoFijo.update({ where: { id }, data })];
    if (tipoFinal === 'variable' && montoChanged) {
      ops.push(prisma.historialGastoFijo.create({
        data: { gastoFijoId: id, monto: montoNuevo },
      }));
    }

    const [actualizado] = await prisma.$transaction(ops);
    res.json(addId(actualizado));
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Gasto no encontrado' });
    res.status(400).json({ error: err.message });
  }
});

// ═══ GET /Gastos/:id/historial — Historial de montos de un gasto variable ═══
router.get('/:id/historial', async (req, res) => {
  const id = parseInt(req.params.id);
  try {
    const historial = await prisma.historialGastoFijo.findMany({
      where: { gastoFijoId: id },
      orderBy: { fecha: 'desc' },
    });
    res.json(historial);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ═══ PATCH /Gastos/:id/toggle — Activar/desactivar un gasto ═══
router.patch('/:id/toggle', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const gasto = await prisma.gastoFijo.findUnique({ where: { id } });
    if (!gasto) return res.status(404).json({ error: 'Gasto no encontrado' });

    const actualizado = await prisma.gastoFijo.update({
      where: { id },
      data: { activo: !gasto.activo },
    });
    res.json(addId(actualizado));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ═══ DELETE /Gastos/:id — Eliminar un gasto fijo ═══
router.delete('/:id', async (req, res) => {
  try {
    await prisma.gastoFijo.delete({ where: { id: parseInt(req.params.id) } });
    res.json({ mensaje: 'Gasto eliminado' });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Gasto no encontrado' });
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
