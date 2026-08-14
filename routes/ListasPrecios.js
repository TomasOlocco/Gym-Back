const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

// GET /ListasPrecios — Todas las listas del tenant
router.get('/', async (req, res) => {
  try {
    const where = req.tenantId ? { tenantId: req.tenantId } : {};
    const listas = await prisma.listaPrecios.findMany({
      where,
      include: { _count: { select: { precios: true, clientes: true } } },
      orderBy: { nombre: 'asc' },
    });
    res.json(listas);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener listas de precios' });
  }
});

// GET /ListasPrecios/:id — Detalle con precios
router.get('/:id', async (req, res) => {
  try {
    const lista = await prisma.listaPrecios.findUnique({
      where: { id: parseInt(req.params.id) },
      include: {
        precios: { include: { producto: { select: { id: true, nombre: true, precio: true } } } },
        clientes: { select: { id: true, nombre: true, apellido: true } },
      },
    });
    if (!lista) return res.status(404).json({ error: 'Lista no encontrada' });
    res.json(lista);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener lista' });
  }
});

// POST /ListasPrecios — Crear lista
router.post('/', async (req, res) => {
  try {
    const { nombre, descripcion, esDefault } = req.body;
    if (!nombre) return res.status(400).json({ error: 'El nombre es requerido' });

    if (!req.tenantId) {
      return res.status(400).json({ error: 'Se requiere tenantId para crear listas de precios' });
    }

    // Si es default, quitar default de las demás
    if (esDefault) {
      await prisma.listaPrecios.updateMany({
        where: { tenantId: req.tenantId, esDefault: true },
        data: { esDefault: false },
      });
    }

    const lista = await prisma.listaPrecios.create({
      data: {
        nombre,
        descripcion: descripcion || null,
        esDefault: !!esDefault,
        tenantId: req.tenantId,
      },
    });
    res.status(201).json(lista);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al crear lista' });
  }
});

// PUT /ListasPrecios/:id — Actualizar lista
router.put('/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const { nombre, descripcion, esDefault } = req.body;

    if (esDefault && req.tenantId) {
      await prisma.listaPrecios.updateMany({
        where: { tenantId: req.tenantId, esDefault: true, id: { not: id } },
        data: { esDefault: false },
      });
    }

    const lista = await prisma.listaPrecios.update({
      where: { id },
      data: { nombre, descripcion, esDefault },
    });
    res.json(lista);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar lista' });
  }
});

// DELETE /ListasPrecios/:id — Eliminar lista
router.delete('/:id', async (req, res) => {
  try {
    await prisma.listaPrecios.delete({ where: { id: parseInt(req.params.id) } });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar lista' });
  }
});

// POST /ListasPrecios/:id/precios — Asignar precios a productos
router.post('/:id/precios', async (req, res) => {
  try {
    const listaPreciosId = parseInt(req.params.id);
    const { precios } = req.body; // [{ productoId, precio }]

    if (!Array.isArray(precios)) {
      return res.status(400).json({ error: 'precios debe ser un array' });
    }

    const ops = precios.map((p) =>
      prisma.productoPrecio.upsert({
        where: { productoId_listaPreciosId: { productoId: p.productoId, listaPreciosId } },
        update: { precio: p.precio },
        create: { productoId: p.productoId, listaPreciosId, precio: p.precio },
      })
    );

    await prisma.$transaction(ops);
    res.json({ ok: true, actualizados: precios.length });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al asignar precios' });
  }
});

// GET /ListasPrecios/precio/:productoId?clienteId= — Precio de un producto para un cliente
router.get('/precio/:productoId', async (req, res) => {
  try {
    const productoId = parseInt(req.params.productoId);
    const clienteId = req.query.clienteId ? parseInt(req.query.clienteId) : null;

    // Buscar producto base
    const producto = await prisma.producto.findUnique({ where: { id: productoId } });
    if (!producto) return res.status(404).json({ error: 'Producto no encontrado' });

    let precioFinal = producto.precio;

    if (clienteId) {
      const cliente = await prisma.cliente.findUnique({ where: { id: clienteId } });
      if (cliente?.listaPreciosId) {
        const pp = await prisma.productoPrecio.findUnique({
          where: { productoId_listaPreciosId: { productoId, listaPreciosId: cliente.listaPreciosId } },
        });
        if (pp) precioFinal = pp.precio;
      }
    }

    res.json({ productoId, precioBase: producto.precio, precioFinal });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al consultar precio' });
  }
});

module.exports = router;
