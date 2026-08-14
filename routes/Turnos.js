const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

// GET /Turnos?fecha=YYYY-MM-DD — turnos del día
router.get('/', async (req, res) => {
  try {
    const { fecha } = req.query;
    const where = {};
    if (req.tenantId) where.tenantId = req.tenantId;

    if (fecha) {
      const dia = new Date(fecha);
      const siguiente = new Date(dia);
      siguiente.setDate(siguiente.getDate() + 1);
      where.fecha = { gte: dia, lt: siguiente };
    }

    const turnos = await prisma.turno.findMany({
      where,
      include: {
        vehiculo: { select: { id: true, patente: true, marca: true, modelo: true } },
      },
      orderBy: { fecha: 'asc' },
    });

    // Agregar nombre del cliente
    const clienteIds = [...new Set(turnos.map((t) => t.clienteId))];
    const clientes = await prisma.cliente.findMany({
      where: { id: { in: clienteIds } },
      select: { id: true, nombre: true, apellido: true },
    });
    const clienteMap = Object.fromEntries(clientes.map((c) => [c.id, c]));

    const result = turnos.map((t) => ({
      ...t,
      cliente: clienteMap[t.clienteId] || null,
    }));

    res.json(result);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener turnos' });
  }
});

// GET /Turnos/semana?desde=YYYY-MM-DD&hasta=YYYY-MM-DD
router.get('/semana', async (req, res) => {
  try {
    const { desde, hasta } = req.query;
    if (!desde || !hasta) return res.status(400).json({ error: 'desde y hasta son requeridos' });

    const where = {
      fecha: { gte: new Date(desde), lte: new Date(hasta) },
    };
    if (req.tenantId) where.tenantId = req.tenantId;

    const turnos = await prisma.turno.findMany({
      where,
      include: {
        vehiculo: { select: { id: true, patente: true, marca: true, modelo: true } },
      },
      orderBy: { fecha: 'asc' },
    });

    const clienteIds = [...new Set(turnos.map((t) => t.clienteId))];
    const clientes = await prisma.cliente.findMany({
      where: { id: { in: clienteIds } },
      select: { id: true, nombre: true, apellido: true },
    });
    const clienteMap = Object.fromEntries(clientes.map((c) => [c.id, c]));

    res.json(turnos.map((t) => ({ ...t, cliente: clienteMap[t.clienteId] || null })));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener semana' });
  }
});

// POST /Turnos — crear turno
router.post('/', async (req, res) => {
  try {
    const { clienteId, vehiculoId, empleadoId, fecha, duracionMin, descripcion, notas } = req.body;
    if (!clienteId || !fecha) return res.status(400).json({ error: 'clienteId y fecha son requeridos' });

    const turno = await prisma.turno.create({
      data: {
        clienteId: parseInt(clienteId),
        vehiculoId: vehiculoId ? parseInt(vehiculoId) : null,
        empleadoId: empleadoId ? parseInt(empleadoId) : null,
        fecha: new Date(fecha),
        duracionMin: duracionMin ? parseInt(duracionMin) : 30,
        descripcion: descripcion || null,
        notas: notas || null,
        ...(req.tenantId ? { tenantId: req.tenantId } : {}),
      },
    });
    res.status(201).json(turno);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al crear turno' });
  }
});

// PUT /Turnos/:id/estado — cambiar estado
router.put('/:id/estado', async (req, res) => {
  try {
    const { estado } = req.body;
    const validEstados = ['pendiente', 'en_curso', 'completado', 'cancelado'];
    if (!validEstados.includes(estado)) {
      return res.status(400).json({ error: `Estado inválido. Válidos: ${validEstados.join(', ')}` });
    }

    const turno = await prisma.turno.update({
      where: { id: parseInt(req.params.id) },
      data: { estado },
    });
    res.json(turno);
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Turno no encontrado' });
    console.error(err);
    res.status(500).json({ error: 'Error al cambiar estado' });
  }
});

// POST /Turnos/:id/orden — crear orden de trabajo desde turno
router.post('/:id/orden', async (req, res) => {
  try {
    const turnoId = parseInt(req.params.id);
    const turno = await prisma.turno.findUnique({ where: { id: turnoId } });
    if (!turno) return res.status(404).json({ error: 'Turno no encontrado' });

    // Verificar que no tenga ya una orden
    const existente = await prisma.ordenTrabajo.findUnique({ where: { turnoId } });
    if (existente) return res.status(409).json({ error: 'Este turno ya tiene una orden de trabajo', orden: existente });

    const orden = await prisma.ordenTrabajo.create({
      data: {
        turnoId,
        clienteId: turno.clienteId,
        vehiculoId: turno.vehiculoId,
        items: [],
        ...(req.tenantId ? { tenantId: req.tenantId } : {}),
      },
    });

    // Marcar turno como en_curso
    await prisma.turno.update({ where: { id: turnoId }, data: { estado: 'en_curso' } });

    res.status(201).json(orden);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al crear orden' });
  }
});

// GET /Turnos/:id — detalle
router.get('/:id', async (req, res) => {
  try {
    const turno = await prisma.turno.findUnique({
      where: { id: parseInt(req.params.id) },
      include: {
        vehiculo: true,
        orden: true,
      },
    });
    if (!turno) return res.status(404).json({ error: 'Turno no encontrado' });

    const cliente = await prisma.cliente.findUnique({
      where: { id: turno.clienteId },
      select: { id: true, nombre: true, apellido: true, telefono: true },
    });
    res.json({ ...turno, cliente });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener turno' });
  }
});

module.exports = router;
