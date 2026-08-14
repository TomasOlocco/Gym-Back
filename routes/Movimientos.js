const express = require('express');
const router  = express.Router();
const prisma  = require('../prisma/client');

const addId = (obj) => ({ ...obj, _id: obj.id });

// GET /Movimientos/movimientos?page=&limit=&dias=&tipo=
router.get('/movimientos', async (req, res) => {
  try {
    const { page = 1, limit = 10, dias, tipo } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const where = {};
    if (dias) where.date = { gte: new Date(Date.now() - parseInt(dias) * 86400 * 1000) };
    if (tipo) where.tipo = tipo;

    const [total, movimientos] = await Promise.all([
      prisma.stockMovement.count({ where }),
      prisma.stockMovement.findMany({
        where,
        skip,
        take: parseInt(limit),
        orderBy: { date: 'desc' },
        include: {
          producto: { select: { id: true, nombre: true, descripcion: true } },
        },
      }),
    ]);

    // Renombrar 'producto' -> 'productId' para que el frontend lo lea igual que antes
    const result = movimientos.map((m) => {
      const { producto, ...rest } = m;
      return addId({ ...rest, productId: producto ? { ...producto, _id: producto.id } : null });
    });

    res.json({
      total,
      page:  parseInt(page),
      pages: Math.ceil(total / parseInt(limit)),
      movimientos: result,
    });
  } catch (err) {
    console.error('Error al obtener movimientos:', err);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

// DELETE /Movimientos/movimientos - Eliminar todos los movimientos
router.delete('/movimientos', async (req, res) => {
  try {
    await prisma.stockMovement.deleteMany({});
    res.status(200).json({ message: 'Todos los movimientos han sido eliminados' });
  } catch (err) {
    console.error('Error al eliminar movimientos:', err);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
});

module.exports = router;
