const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

const addId = (obj) => ({ ...obj, _id: obj.id });
const tenantFilter = (req) => (req.tenantId ? { tenantId: req.tenantId } : {});

// GET /Busqueda?q=texto — Buscar productos y clientes
router.get('/', async (req, res) => {
  try {
    const { q = '' } = req.query;
    if (!q.trim()) {
      return res.json({ productos: [], clientes: [] });
    }

    const [productos, clientes] = await Promise.all([
      prisma.producto.findMany({
        where: {
          ...tenantFilter(req),
          OR: [
            { nombre:      { contains: q, mode: 'insensitive' } },
            { descripcion: { contains: q, mode: 'insensitive' } },
            { codigoBarras: { equals: q } },
            { categoria: { nombre: { contains: q, mode: 'insensitive' } } }
          ],
        },
        take: 20,
        orderBy: { nombre: 'asc' },
        include: {
          categoria: { select: { id: true, nombre: true } },
          variantes: {
            select: { id: true, talle: true, color: true, genero: true, stock: true, codigoBarras: true },
            orderBy: [{ talle: 'asc' }, { color: 'asc' }],
          },
        },
      }),
      prisma.cliente.findMany({
        where: {
          ...tenantFilter(req),
          OR: [
            { nombre:   { contains: q, mode: 'insensitive' } },
            { apellido: { contains: q, mode: 'insensitive' } },
            { telefono: { contains: q, mode: 'insensitive' } },
          ],
        },
        take: 10,
        orderBy: { nombre: 'asc' },
        include: {
          ventas: {
            include: { cuotas: true },
          },
        },
      }),
    ]);

    // Calcular deuda de cada cliente
    const clientesConDeuda = clientes.map((c) => {
      const totalDeuda = c.ventas.reduce((sum, v) => {
        const pendiente = (v.cuotas || [])
          .filter((cu) => !cu.pagada)
          .reduce((s, cu) => s + cu.monto, 0);
        return sum + pendiente;
      }, 0);
      const { ventas, ...rest } = c;
      return {
        ...addId(rest),
        totalDeuda: Math.round(totalDeuda * 100) / 100,
        ventasCount: ventas.length,
      };
    });

    res.json({
      productos: productos.map((p) => ({
        ...addId(p),
        categoria: p.categoria ? { ...p.categoria, _id: p.categoria.id } : null,
        variantes: (p.variantes || []).map(v => ({ ...v, _id: v.id })),
      })),
      clientes: clientesConDeuda,
    });
  } catch (err) {
    console.error('Error en busqueda:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /Busqueda/patente?q=ABC123 — Buscar vehículo por patente e incluir datos del cliente
router.get('/patente', async (req, res) => {
  try {
    const { q = '' } = req.query;
    if (!q.trim()) return res.json({ vehiculos: [] });

    const vehiculos = await prisma.vehiculo.findMany({
      where: {
        ...tenantFilter(req),
        patente: { contains: q.toUpperCase().replace(/\s/g, ''), mode: 'insensitive' },
      },
      take: 10,
      include: {
        cliente: { select: { id: true, nombre: true, apellido: true, telefono: true } },
      },
      orderBy: { patente: 'asc' },
    });

    res.json({
      vehiculos: vehiculos.map(v => ({
        ...v,
        _id: v.id,
        cliente: v.cliente ? { ...v.cliente, _id: v.cliente.id } : null,
      })),
    });
  } catch (err) {
    console.error('Error en búsqueda por patente:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
