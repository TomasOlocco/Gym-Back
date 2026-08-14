const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

const addId = (obj) => ({ ...obj, _id: obj.id });
const tenantFilter = (req) => (req.tenantId ? { tenantId: req.tenantId } : {});

// GET /Categorias - Obtener todas las categorias
router.get('/', async (req, res) => {
  try {
    const categorias = await prisma.categoria.findMany({
      where: { ...tenantFilter(req) },
      orderBy: { nombre: 'asc' },
    });
    res.json(categorias.map(addId));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /Categorias/:id - Obtener una categoria por ID
router.get('/:id', async (req, res) => {
  try {
    const categoria = await prisma.categoria.findFirst({
      where: { id: parseInt(req.params.id), ...tenantFilter(req) },
    });
    if (!categoria) return res.status(404).json({ error: 'Categoria no encontrada' });
    res.json(addId(categoria));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /Categorias - Crear una categoria
router.post('/', async (req, res) => {
  const { nombre } = req.body;
  if (!nombre) return res.status(400).json({ error: 'El nombre es requerido' });
  try {
    const nueva = await prisma.categoria.create({
      data: { nombre, ...tenantFilter(req) },
    });
    res.status(201).json(addId(nueva));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// PUT /Categorias/:id - Actualizar una categoria
router.put('/:id', async (req, res) => {
  try {
    const actualizada = await prisma.categoria.updateMany({
      where: { id: parseInt(req.params.id), ...tenantFilter(req) },
      data: req.body,
    });
    if (actualizada.count === 0) return res.status(404).json({ error: 'Categoria no encontrada' });
    const result = await prisma.categoria.findUnique({ where: { id: parseInt(req.params.id) } });
    res.json(addId(result));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// PATCH /Categorias/:id - Editar parcialmente una categoria (nombre)
router.patch('/:id', async (req, res) => {
  const id = parseInt(req.params.id);
  const { nombre } = req.body;
  if (!nombre || !nombre.trim()) return res.status(400).json({ error: 'El nombre es requerido' });
  try {
    const actualizada = await prisma.categoria.updateMany({
      where: { id, ...tenantFilter(req) },
      data: { nombre: nombre.trim() },
    });
    if (actualizada.count === 0) return res.status(404).json({ error: 'Categoria no encontrada' });
    const result = await prisma.categoria.findUnique({ where: { id } });
    res.json(addId(result));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// DELETE /Categorias/:id - Eliminar una categoria (cascade elimina sus productos)
router.delete('/:id', async (req, res) => {
  try {
    const deleted = await prisma.categoria.deleteMany({
      where: { id: parseInt(req.params.id), ...tenantFilter(req) },
    });
    if (deleted.count === 0) return res.status(404).json({ error: 'Categoria no encontrada' });
    res.json({ mensaje: 'Categoria eliminada' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
