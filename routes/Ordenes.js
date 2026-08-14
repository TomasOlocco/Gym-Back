const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

// GET /Ordenes/:id — detalle de la orden
router.get('/:id', async (req, res) => {
  try {
    const orden = await prisma.ordenTrabajo.findUnique({
      where: { id: parseInt(req.params.id) },
      include: {
        vehiculo: true,
        turno: true,
      },
    });
    if (!orden) return res.status(404).json({ error: 'Orden no encontrada' });

    const cliente = await prisma.cliente.findUnique({
      where: { id: orden.clienteId },
      select: { id: true, nombre: true, apellido: true, telefono: true },
    });

    res.json({ ...orden, cliente });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener orden' });
  }
});

// PUT /Ordenes/:id — actualizar ítems, mano de obra, total
router.put('/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const { items, totalManoObra, total, estado } = req.body;

    const data = {};
    if (items !== undefined) data.items = items;
    if (totalManoObra !== undefined) data.totalManoObra = parseFloat(totalManoObra);
    if (total !== undefined) data.total = parseFloat(total);
    if (estado !== undefined) data.estado = estado;

    const orden = await prisma.ordenTrabajo.update({ where: { id }, data });
    res.json(orden);
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Orden no encontrada' });
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar orden' });
  }
});

// POST /Ordenes/:id/finalizar — finalizar y descontar stock
router.post('/:id/finalizar', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const orden = await prisma.ordenTrabajo.findUnique({
      where: { id },
      include: { vehiculo: true },
    });
    if (!orden) return res.status(404).json({ error: 'Orden no encontrada' });
    if (orden.estado === 'completada') return res.status(400).json({ error: 'La orden ya está completada' });

    const items = orden.items || [];
    const ops = [];

    // Descontar stock de productos usados
    for (const item of items) {
      if (item.productoId && item.cantidad) {
        const producto = await prisma.producto.findUnique({ where: { id: item.productoId } });
        if (producto) {
          const nuevoStock = producto.esFraccionable
            ? { stockDecimal: (producto.stockDecimal || 0) - (item.cantidadDecimal || item.cantidad) }
            : { stock: producto.stock - parseInt(item.cantidad) };

          ops.push(
            prisma.producto.update({
              where: { id: item.productoId },
              data: nuevoStock,
            })
          );
          ops.push(
            prisma.stockMovement.create({
              data: {
                productId: item.productoId,
                previousStock: producto.esFraccionable ? (producto.stockDecimal || 0) : producto.stock,
                newStock: producto.esFraccionable
                  ? (producto.stockDecimal || 0) - (item.cantidadDecimal || item.cantidad)
                  : producto.stock - parseInt(item.cantidad),
                difference: -(item.cantidadDecimal || item.cantidad),
                tipo: 'venta',
                precioVenta: item.precio || 0,
              },
            })
          );
        }
      }
    }

    // Actualizar km del vehículo si se proporcionó
    if (req.body.km && orden.vehiculoId) {
      ops.push(
        prisma.vehiculo.update({
          where: { id: orden.vehiculoId },
          data: { km: parseInt(req.body.km) },
        })
      );
    }

    // Marcar orden como completada
    ops.push(
      prisma.ordenTrabajo.update({
        where: { id },
        data: { estado: 'completada' },
      })
    );

    // Marcar turno como completado si tiene
    if (orden.turnoId) {
      ops.push(
        prisma.turno.update({
          where: { id: orden.turnoId },
          data: { estado: 'completado' },
        })
      );
    }

    await prisma.$transaction(ops);

    res.json({ ok: true, mensaje: 'Orden finalizada y stock descontado' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al finalizar orden' });
  }
});

// POST /Ordenes — crear orden sin turno
router.post('/', async (req, res) => {
  try {
    const { clienteId, vehiculoId, items, totalManoObra, total } = req.body;
    if (!clienteId) return res.status(400).json({ error: 'clienteId es requerido' });

    const orden = await prisma.ordenTrabajo.create({
      data: {
        clienteId: parseInt(clienteId),
        vehiculoId: vehiculoId ? parseInt(vehiculoId) : null,
        items: items || [],
        totalManoObra: totalManoObra ? parseFloat(totalManoObra) : 0,
        total: total ? parseFloat(total) : 0,
        ...(req.tenantId ? { tenantId: req.tenantId } : {}),
      },
    });
    res.status(201).json(orden);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al crear orden' });
  }
});

module.exports = router;
