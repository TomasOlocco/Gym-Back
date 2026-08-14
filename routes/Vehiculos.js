const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

// GET /Vehiculos?clienteId= — vehículos de un cliente
router.get('/', async (req, res) => {
  try {
    const { clienteId } = req.query;
    const where = {};
    if (clienteId) where.clienteId = parseInt(clienteId);
    if (req.tenantId) where.tenantId = req.tenantId;

    const vehiculos = await prisma.vehiculo.findMany({
      where,
      include: {
        cliente: { select: { id: true, nombre: true, apellido: true } },
        _count: { select: { ordenes: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json(vehiculos);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener vehículos' });
  }
});

// POST /Vehiculos — crear vehículo
router.post('/', async (req, res) => {
  try {
    const { clienteId, patente, marca, modelo, anio, km, notas } = req.body;
    if (!clienteId || !patente) return res.status(400).json({ error: 'clienteId y patente son requeridos' });

    const vehiculo = await prisma.vehiculo.create({
      data: {
        clienteId: parseInt(clienteId),
        patente: patente.toUpperCase().trim(),
        marca: marca || null,
        modelo: modelo || null,
        anio: anio ? parseInt(anio) : null,
        km: km ? parseInt(km) : null,
        notas: notas || null,
        ...(req.tenantId ? { tenantId: req.tenantId } : {}),
      },
    });
    res.status(201).json(vehiculo);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al crear vehículo' });
  }
});

// PUT /Vehiculos/:id — actualizar datos (especialmente km)
router.put('/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const { patente, marca, modelo, anio, km, notas } = req.body;

    const data = {};
    if (patente !== undefined) data.patente = patente.toUpperCase().trim();
    if (marca !== undefined) data.marca = marca;
    if (modelo !== undefined) data.modelo = modelo;
    if (anio !== undefined) data.anio = anio ? parseInt(anio) : null;
    if (km !== undefined) data.km = parseInt(km);
    if (notas !== undefined) data.notas = notas;

    const vehiculo = await prisma.vehiculo.update({ where: { id }, data });
    res.json(vehiculo);
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Vehículo no encontrado' });
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar vehículo' });
  }
});

// GET /Vehiculos/:id/historial — todas las órdenes de trabajo del vehículo
router.get('/:id/historial', async (req, res) => {
  try {
    const vehiculoId = parseInt(req.params.id);
    const vehiculo = await prisma.vehiculo.findUnique({ where: { id: vehiculoId } });
    if (!vehiculo) return res.status(404).json({ error: 'Vehículo no encontrado' });

    const ordenes = await prisma.ordenTrabajo.findMany({
      where: { vehiculoId },
      orderBy: { creadaEn: 'desc' },
    });

    res.json({ vehiculo, ordenes });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener historial' });
  }
});

// DELETE /Vehiculos/:id
router.delete('/:id', async (req, res) => {
  try {
    await prisma.vehiculo.delete({ where: { id: parseInt(req.params.id) } });
    res.json({ ok: true });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Vehículo no encontrado' });
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar vehículo' });
  }
});

module.exports = router;
