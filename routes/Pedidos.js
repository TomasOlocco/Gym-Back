const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

const addId = (obj) => ({ ...obj, _id: obj.id });

// GET /Pedidos — Listar pedidos (pendientes primero)
router.get('/', async (req, res) => {
  try {
    const { estado } = req.query;
    const where = {};
    if (estado && estado !== 'todos') where.estado = estado;

    const pedidos = await prisma.pedido.findMany({
      where,
      orderBy: [{ estado: 'asc' }, { fecha: 'desc' }],
      include: {
        items: {
          include: {
            producto: {
              select: { id: true, nombre: true, precio: true, precioCompra: true, stock: true },
            },
          },
        },
      },
    });

    const resultado = pedidos.map((p) => ({
      ...addId(p),
      items: p.items.map((i) => ({
        ...addId(i),
        producto: i.producto ? { ...i.producto, _id: i.producto.id } : null,
      })),
    }));

    res.json(resultado);
  } catch (err) {
    console.error('Error al obtener pedidos:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /Pedidos — Crear un pedido nuevo
// Body: { items: [{ productoId, cantidad }] }
router.post('/', async (req, res) => {
  try {
    const { items } = req.body;
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Se requiere un array de items' });
    }

    const pedido = await prisma.pedido.create({
      data: {
        items: {
          create: items.map((i) => ({
            productoId: parseInt(i.productoId),
            cantidad: parseInt(i.cantidad),
          })),
        },
      },
      include: {
        items: {
          include: {
            producto: {
              select: { id: true, nombre: true, precio: true, stock: true },
            },
          },
        },
      },
    });

    const resultado = {
      ...addId(pedido),
      items: pedido.items.map((i) => ({
        ...addId(i),
        producto: i.producto ? { ...i.producto, _id: i.producto.id } : null,
      })),
    };

    res.status(201).json(resultado);
  } catch (err) {
    console.error('Error al crear pedido:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /Pedidos/:id — Detalle de un pedido
router.get('/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const pedido = await prisma.pedido.findUnique({
      where: { id },
      include: {
        items: {
          include: {
            producto: {
              select: { id: true, nombre: true, precio: true, precioCompra: true, stock: true },
            },
          },
        },
      },
    });

    if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado' });

    res.json({
      ...addId(pedido),
      items: pedido.items.map((i) => ({
        ...addId(i),
        producto: i.producto ? { ...i.producto, _id: i.producto.id } : null,
      })),
    });
  } catch (err) {
    console.error('Error al obtener pedido:', err);
    res.status(500).json({ error: err.message });
  }
});

// PUT /Pedidos/:id/item/:itemId — Marcar item como recibido
// Body: { recibido, cantidadRecibida?, precioCompra? }
router.put('/:id/item/:itemId', async (req, res) => {
  try {
    const itemId = parseInt(req.params.itemId);
    const { recibido, cantidadRecibida, precioCompra } = req.body;

    const data = {};
    if (recibido !== undefined) data.recibido = recibido;
    if (cantidadRecibida !== undefined) data.cantidadRecibida = parseInt(cantidadRecibida);
    if (precioCompra !== undefined) data.precioCompra = parseFloat(precioCompra);

    const item = await prisma.pedidoItem.update({
      where: { id: itemId },
      data,
      include: {
        producto: {
          select: { id: true, nombre: true, precio: true, stock: true },
        },
      },
    });

    res.json({
      ...addId(item),
      producto: item.producto ? { ...item.producto, _id: item.producto.id } : null,
    });
  } catch (err) {
    console.error('Error al actualizar item:', err);
    res.status(500).json({ error: err.message });
  }
});

// PUT /Pedidos/:id/finalizar — Marcar pedido como finalizado
router.put('/:id/finalizar', async (req, res) => {
  try {
    const id = parseInt(req.params.id);

    const pedido = await prisma.pedido.update({
      where: { id },
      data: { estado: 'finalizado' },
      include: {
        items: {
          include: {
            producto: {
              select: { id: true, nombre: true, precio: true, precioCompra: true, stock: true },
            },
          },
        },
      },
    });

    res.json({
      ...addId(pedido),
      items: pedido.items.map((i) => ({
        ...addId(i),
        producto: i.producto ? { ...i.producto, _id: i.producto.id } : null,
      })),
    });
  } catch (err) {
    console.error('Error al finalizar pedido:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /Pedidos/:id — Eliminar un pedido
router.delete('/:id', async (req, res) => {
  try {
    await prisma.pedido.delete({ where: { id: parseInt(req.params.id) } });
    res.json({ mensaje: 'Pedido eliminado' });
  } catch (err) {
    console.error('Error al eliminar pedido:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
