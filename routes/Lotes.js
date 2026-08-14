const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

const addId = (obj) => ({ ...obj, _id: obj.id });

// GET /Lotes/producto/:productoId — lotes de un producto
router.get('/producto/:productoId', async (req, res) => {
  try {
    const productoId = parseInt(req.params.productoId);
    const lotes = await prisma.loteProducto.findMany({
      where: { productoId, ...(req.tenantId ? { tenantId: req.tenantId } : {}) },
      orderBy: { fechaVencimiento: 'asc' },
      include: {
        proveedor: { select: { id: true, nombre: true } },
      },
    });

    const hoy = new Date();
    const resultado = lotes.map((l) => {
      const diasRestantes = Math.ceil((new Date(l.fechaVencimiento) - hoy) / 86400000);
      return {
        ...addId(l),
        diasRestantes,
        estadoVencimiento: !l.activo ? 'inactivo' : diasRestantes <= 0 ? 'vencido' : diasRestantes <= 7 ? 'proximo' : 'ok',
        proveedor: l.proveedor ? { ...l.proveedor, _id: l.proveedor.id } : null,
      };
    });

    res.json(resultado);
  } catch (err) {
    console.error('Error al obtener lotes:', err);
    res.status(500).json({ error: err.message });
  }
});

// PUT /Lotes/:id/desactivar — dar de baja un lote vencido
router.put('/:id/desactivar', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const lote = await prisma.loteProducto.findUnique({
      where: { id },
      include: { producto: true },
    });

    if (!lote) return res.status(404).json({ error: 'Lote no encontrado' });
    if (!lote.activo) return res.status(400).json({ error: 'El lote ya está inactivo' });

    // Desactivar lote y recalcular stock del producto
    const lotesActivos = await prisma.loteProducto.findMany({
      where: { productoId: lote.productoId, activo: true, id: { not: id } },
    });
    const nuevoStock = lotesActivos.reduce((sum, l) => sum + l.cantidad, 0);
    const stockAnterior = lote.producto.stock;

    await prisma.$transaction([
      prisma.loteProducto.update({
        where: { id },
        data: { activo: false },
      }),
      prisma.producto.update({
        where: { id: lote.productoId },
        data: { stock: nuevoStock },
      }),
      prisma.stockMovement.create({
        data: {
          productId: lote.productoId,
          previousStock: stockAnterior,
          newStock: nuevoStock,
          difference: nuevoStock - stockAnterior,
          tipo: 'ajuste',
          sucursalId: req.sucursalId || null,
        },
      }),
    ]);

    res.json({ mensaje: 'Lote desactivado y stock actualizado', nuevoStock });
  } catch (err) {
    console.error('Error al desactivar lote:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
