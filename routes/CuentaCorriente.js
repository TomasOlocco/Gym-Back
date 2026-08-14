const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

const addId = (obj) => ({ ...obj, _id: obj.id });
const tenantFilter = (req) => (req.tenantId ? { tenantId: req.tenantId } : {});
const round2 = (n) => Math.round((n || 0) * 100) / 100;

// ═══════════════════════════════════════
// GET /CuentaCorriente/resumen
// Saldo total por proveedor (compras vs pagado)
// ═══════════════════════════════════════
router.get('/resumen', async (req, res) => {
  try {
    const proveedores = await prisma.proveedor.findMany({
      where: { ...tenantFilter(req) },
      orderBy: { nombre: 'asc' },
      include: {
        compras: {
          select: {
            id: true,
            total: true,
            saldo: true,
            estado: true,
          },
        },
      },
    });

    const resumen = proveedores
      .map((p) => {
        const totalComprado = p.compras.reduce((s, c) => s + c.total, 0);
        const totalDeuda = p.compras.reduce((s, c) => s + c.saldo, 0);
        const cantidadPendientes = p.compras.filter((c) => c.estado !== 'pagada').length;
        return {
          _id: p.id,
          nombre: p.nombre,
          telefono: p.telefono,
          email: p.email,
          totalComprado: round2(totalComprado),
          totalDeuda: round2(totalDeuda),
          cantidadPendientes,
          cantidadCompras: p.compras.length,
        };
      })
      .filter((p) => p.cantidadCompras > 0 || true); // mostrar todos aunque no tengan compras

    res.json(resumen);
  } catch (err) {
    console.error('Error al obtener resumen CC:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════
// GET /CuentaCorriente
// Listado de compras (con filtros opcionales)
// Query params: proveedorId, estado, page, limit
// ═══════════════════════════════════════
router.get('/', async (req, res) => {
  try {
    const { proveedorId, estado, page = 1, limit = 20 } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const where = { ...tenantFilter(req) };
    if (proveedorId) where.proveedorId = parseInt(proveedorId);
    if (estado) where.estado = estado;

    const [total, compras] = await Promise.all([
      prisma.compraProveedor.count({ where }),
      prisma.compraProveedor.findMany({
        where,
        skip,
        take: parseInt(limit),
        orderBy: { fecha: 'desc' },
        include: {
          proveedor: { select: { id: true, nombre: true, telefono: true } },
          items: true,
          pagos: { orderBy: { fecha: 'desc' } },
        },
      }),
    ]);

    res.json({
      total,
      page: parseInt(page),
      pages: Math.ceil(total / parseInt(limit)),
      compras: compras.map((c) => ({
        ...addId(c),
        proveedor: c.proveedor ? addId(c.proveedor) : null,
        items: c.items.map(addId),
        pagos: c.pagos.map(addId),
        totalPagado: round2(c.total - c.saldo),
      })),
    });
  } catch (err) {
    console.error('Error al obtener compras:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════
// GET /CuentaCorriente/proveedor/:id
// Historial completo de un proveedor
// ═══════════════════════════════════════
router.get('/proveedor/:id', async (req, res) => {
  try {
    const proveedorId = parseInt(req.params.id);

    const proveedor = await prisma.proveedor.findUnique({
      where: { id: proveedorId },
      include: {
        compras: {
          orderBy: { fecha: 'desc' },
          include: {
            items: true,
            pagos: { orderBy: { fecha: 'desc' } },
          },
        },
      },
    });

    if (!proveedor) return res.status(404).json({ error: 'Proveedor no encontrado' });

    const totalComprado = proveedor.compras.reduce((s, c) => s + c.total, 0);
    const totalPagado = proveedor.compras.reduce((s, c) => s + (c.total - c.saldo), 0);
    const totalDeuda = proveedor.compras.reduce((s, c) => s + c.saldo, 0);

    res.json({
      ...addId(proveedor),
      compras: proveedor.compras.map((c) => ({
        ...addId(c),
        items: c.items.map(addId),
        pagos: c.pagos.map(addId),
        totalPagado: round2(c.total - c.saldo),
      })),
      resumen: {
        totalComprado: round2(totalComprado),
        totalPagado: round2(totalPagado),
        totalDeuda: round2(totalDeuda),
        cantidadCompras: proveedor.compras.length,
      },
    });
  } catch (err) {
    console.error('Error al obtener proveedor CC:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════
// POST /CuentaCorriente/compra
// Registrar una nueva compra a un proveedor
// Body: {
//   proveedorId, nroRemito?, descripcion?,
//   items: [{ descripcion, cantidad, precioUnitario }]
// }
// ═══════════════════════════════════════
router.post('/compra', async (req, res) => {
  try {
    const { proveedorId, nroRemito, descripcion, items } = req.body;

    if (!proveedorId) return res.status(400).json({ error: 'proveedorId es requerido' });
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Se requiere al menos un item' });
    }

    const proveedor = await prisma.proveedor.findUnique({ where: { id: parseInt(proveedorId) } });
    if (!proveedor) return res.status(404).json({ error: 'Proveedor no encontrado' });

    // Calcular total
    const itemsPrep = items.map((i) => ({
      descripcion: i.descripcion || 'Item',
      cantidad: parseFloat(i.cantidad) || 1,
      precioUnitario: parseFloat(i.precioUnitario) || 0,
      subtotal: round2((parseFloat(i.cantidad) || 1) * (parseFloat(i.precioUnitario) || 0)),
    }));
    const total = round2(itemsPrep.reduce((s, i) => s + i.subtotal, 0));

    const compra = await prisma.compraProveedor.create({
      data: {
        proveedorId: parseInt(proveedorId),
        nroRemito: nroRemito || null,
        descripcion: descripcion || null,
        total,
        saldo: total, // sin pagos aún
        estado: 'pendiente',
        ...(req.tenantId ? { tenantId: req.tenantId } : {}),
        items: { create: itemsPrep },
      },
      include: {
        proveedor: { select: { id: true, nombre: true } },
        items: true,
        pagos: true,
      },
    });

    res.status(201).json({
      ...addId(compra),
      proveedor: compra.proveedor ? addId(compra.proveedor) : null,
      items: compra.items.map(addId),
      pagos: [],
      totalPagado: 0,
    });
  } catch (err) {
    console.error('Error al crear compra:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════
// POST /CuentaCorriente/compra/:id/pago
// Registrar un pago parcial o total a una compra
// Body: { monto, metodo?, referencia?, notas? }
// ═══════════════════════════════════════
router.post('/compra/:id/pago', async (req, res) => {
  try {
    const compraId = parseInt(req.params.id);
    const { monto, metodo = 'efectivo', referencia, notas } = req.body;

    if (!monto || parseFloat(monto) <= 0) {
      return res.status(400).json({ error: 'El monto debe ser mayor a 0' });
    }

    const compra = await prisma.compraProveedor.findUnique({ where: { id: compraId } });
    if (!compra) return res.status(404).json({ error: 'Compra no encontrada' });
    if (compra.estado === 'pagada') {
      return res.status(400).json({ error: 'Esta compra ya está completamente pagada' });
    }

    const montoNum = parseFloat(monto);
    if (montoNum > compra.saldo + 0.01) {
      return res.status(400).json({
        error: `El monto ($${montoNum}) supera el saldo pendiente ($${compra.saldo})`,
      });
    }

    const nuevoSaldo = round2(Math.max(compra.saldo - montoNum, 0));
    const nuevoEstado = nuevoSaldo <= 0 ? 'pagada' : montoNum < compra.saldo ? 'parcial' : 'pagada';

    const [pago, compraActualizada] = await prisma.$transaction([
      prisma.pagoProveedor.create({
        data: {
          compraId,
          monto: montoNum,
          metodo,
          referencia: referencia || null,
          notas: notas || null,
        },
      }),
      prisma.compraProveedor.update({
        where: { id: compraId },
        data: { saldo: nuevoSaldo, estado: nuevoEstado },
      }),
    ]);

    res.status(201).json({
      pago: addId(pago),
      compra: { ...addId(compraActualizada), totalPagado: round2(compraActualizada.total - nuevoSaldo) },
    });
  } catch (err) {
    console.error('Error al registrar pago:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════
// DELETE /CuentaCorriente/compra/:id
// Eliminar una compra (solo si no tiene pagos)
// ═══════════════════════════════════════
router.delete('/compra/:id', async (req, res) => {
  try {
    const compraId = parseInt(req.params.id);
    const compra = await prisma.compraProveedor.findUnique({
      where: { id: compraId },
      include: { pagos: true },
    });

    if (!compra) return res.status(404).json({ error: 'Compra no encontrada' });
    if (compra.pagos.length > 0) {
      return res.status(400).json({ error: 'No se puede eliminar una compra con pagos registrados' });
    }

    await prisma.compraProveedor.delete({ where: { id: compraId } });
    res.json({ mensaje: 'Compra eliminada' });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Compra no encontrada' });
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════
// DELETE /CuentaCorriente/pago/:id
// Revertir un pago (restaura el saldo)
// ═══════════════════════════════════════
router.delete('/pago/:id', async (req, res) => {
  try {
    const pagoId = parseInt(req.params.id);
    const pago = await prisma.pagoProveedor.findUnique({
      where: { id: pagoId },
      include: { compra: true },
    });

    if (!pago) return res.status(404).json({ error: 'Pago no encontrado' });

    const nuevoSaldo = round2(pago.compra.saldo + pago.monto);
    const nuevoEstado = nuevoSaldo >= pago.compra.total ? 'pendiente'
      : nuevoSaldo > 0 ? 'parcial'
      : 'pagada';

    await prisma.$transaction([
      prisma.pagoProveedor.delete({ where: { id: pagoId } }),
      prisma.compraProveedor.update({
        where: { id: pago.compraId },
        data: { saldo: nuevoSaldo, estado: nuevoEstado },
      }),
    ]);

    res.json({ mensaje: 'Pago revertido', nuevoSaldo });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'No encontrado' });
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
