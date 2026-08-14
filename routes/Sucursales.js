const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

const addId = (obj) => ({ ...obj, _id: obj.id });

// GET /Sucursales — listar sucursales del tenant
router.get('/', async (req, res) => {
  try {
    const where = req.tenantId ? { tenantId: req.tenantId } : {};
    const sucursales = await prisma.sucursal.findMany({
      where,
      orderBy: { nombre: 'asc' },
    });
    res.json(sucursales.map(addId));
  } catch (err) {
    console.error('Error al obtener sucursales:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /Sucursales/:id — detalle de sucursal
router.get('/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const sucursal = await prisma.sucursal.findUnique({ where: { id } });
    if (!sucursal) return res.status(404).json({ error: 'Sucursal no encontrada' });
    res.json(addId(sucursal));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /Sucursales — crear sucursal
router.post('/', async (req, res) => {
  try {
    const { nombre, direccion, telefono } = req.body;
    if (!nombre || !nombre.trim()) {
      return res.status(400).json({ error: 'El nombre es requerido' });
    }
    const sucursal = await prisma.sucursal.create({
      data: {
        nombre: nombre.trim(),
        direccion: direccion || null,
        telefono: telefono || null,
        tenantId: req.tenantId || 1,
      },
    });
    res.status(201).json(addId(sucursal));
  } catch (err) {
    console.error('Error al crear sucursal:', err);
    res.status(500).json({ error: err.message });
  }
});

// PUT /Sucursales/:id — actualizar sucursal
router.put('/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const data = {};
    if (req.body.nombre !== undefined) data.nombre = req.body.nombre.trim();
    if (req.body.direccion !== undefined) data.direccion = req.body.direccion || null;
    if (req.body.telefono !== undefined) data.telefono = req.body.telefono || null;
    if (req.body.activa !== undefined) data.activa = req.body.activa;

    const sucursal = await prisma.sucursal.update({ where: { id }, data });
    res.json(addId(sucursal));
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Sucursal no encontrada' });
    res.status(500).json({ error: err.message });
  }
});

// DELETE /Sucursales/:id — eliminar sucursal
router.delete('/:id', async (req, res) => {
  try {
    await prisma.sucursal.delete({ where: { id: parseInt(req.params.id) } });
    res.json({ mensaje: 'Sucursal eliminada' });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Sucursal no encontrada' });
    res.status(500).json({ error: err.message });
  }
});

// GET /Sucursales/estadisticas — comparativa de ventas entre sucursales
router.get('/estadisticas/comparativa', async (req, res) => {
  try {
    const where = req.tenantId ? { tenantId: req.tenantId } : {};
    const sucursales = await prisma.sucursal.findMany({ where, orderBy: { nombre: 'asc' } });

    const hace30Dias = new Date();
    hace30Dias.setDate(hace30Dias.getDate() - 30);

    const resultado = [];
    for (const suc of sucursales) {
      const ventas = await prisma.venta.aggregate({
        where: { sucursalId: suc.id, fecha: { gte: hace30Dias } },
        _sum: { total: true },
        _count: { id: true },
      });
      resultado.push({
        ...addId(suc),
        totalVentas: ventas._sum.total || 0,
        cantidadVentas: ventas._count.id || 0,
      });
    }

    // Ventas sin sucursal asignada
    const sinSucursal = await prisma.venta.aggregate({
      where: { sucursalId: null, fecha: { gte: hace30Dias }, ...(req.tenantId ? { tenantId: req.tenantId } : {}) },
      _sum: { total: true },
      _count: { id: true },
    });
    if (sinSucursal._count.id > 0) {
      resultado.push({
        _id: null, id: null, nombre: 'Sin sucursal',
        totalVentas: sinSucursal._sum.total || 0,
        cantidadVentas: sinSucursal._count.id || 0,
      });
    }

    res.json(resultado);
  } catch (err) {
    console.error('Error en estadísticas de sucursales:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
