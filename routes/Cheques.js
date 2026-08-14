const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

// ─── Listar cheques con filtros ────────────────────────────────
router.get('/', async (req, res) => {
  try {
    const {
      tipo,       // propio | tercero
      estado,     // cartera | depositado | endosado | cobrado | rechazado | anulado
      clienteId,
      vencenAntes, // ISO date string
      vencenDespues,
      page = 1,
      limit = 50,
      orden = 'fechaVencimiento', // fechaVencimiento | monto | createdAt
      dir = 'asc'
    } = req.query;

    const where = {};
    if (tipo) where.tipo = tipo;
    if (estado) where.estado = estado;
    if (clienteId) where.clienteId = parseInt(clienteId);

    if (vencenAntes || vencenDespues) {
      where.fechaVencimiento = {};
      if (vencenAntes) where.fechaVencimiento.lte = new Date(vencenAntes);
      if (vencenDespues) where.fechaVencimiento.gte = new Date(vencenDespues);
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [cheques, total] = await Promise.all([
      prisma.cheque.findMany({
        where,
        include: {
          cliente: { select: { id: true, nombre: true, apellido: true } },
          venta: { select: { id: true, total: true, fecha: true } }
        },
        orderBy: { [orden]: dir },
        skip,
        take: parseInt(limit)
      }),
      prisma.cheque.count({ where })
    ]);

    res.json({ cheques, total, page: parseInt(page), pages: Math.ceil(total / parseInt(limit)) });
  } catch (err) {
    console.error('Error listando cheques:', err);
    res.status(500).json({ error: 'Error al listar cheques' });
  }
});

// ─── Resumen / Dashboard de cheques ────────────────────────────
router.get('/resumen', async (req, res) => {
  try {
    const hoy = new Date();
    const en7dias = new Date();
    en7dias.setDate(en7dias.getDate() + 7);
    const en30dias = new Date();
    en30dias.setDate(en30dias.getDate() + 30);

    const [
      totalCartera,
      montoCartera,
      proximosVencer,
      vencidos,
      rechazados,
      totalDepositados,
      totalEndosados,
      totalCobrados,
      montoDepositados,
      montoEndosados,
      montoCobrados
    ] = await Promise.all([
      prisma.cheque.count({ where: { estado: 'cartera' } }),
      prisma.cheque.aggregate({ where: { estado: 'cartera' }, _sum: { monto: true } }),
      prisma.cheque.count({
        where: {
          estado: 'cartera',
          fechaVencimiento: { gte: hoy, lte: en7dias }
        }
      }),
      prisma.cheque.count({
        where: {
          estado: 'cartera',
          fechaVencimiento: { lt: hoy }
        }
      }),
      prisma.cheque.count({ where: { estado: 'rechazado' } }),
      prisma.cheque.count({ where: { estado: 'depositado' } }),
      prisma.cheque.count({ where: { estado: 'endosado' } }),
      prisma.cheque.count({ where: { estado: 'cobrado' } }),
      prisma.cheque.aggregate({ where: { estado: 'depositado' }, _sum: { monto: true } }),
      prisma.cheque.aggregate({ where: { estado: 'endosado' }, _sum: { monto: true } }),
      prisma.cheque.aggregate({ where: { estado: 'cobrado' }, _sum: { monto: true } })
    ]);

    res.json({
      enCartera: { cantidad: totalCartera, monto: montoCartera._sum.monto || 0 },
      proximosVencer,
      vencidos,
      rechazados,
      depositados: { cantidad: totalDepositados, monto: montoDepositados._sum.monto || 0 },
      endosados: { cantidad: totalEndosados, monto: montoEndosados._sum.monto || 0 },
      cobrados: { cantidad: totalCobrados, monto: montoCobrados._sum.monto || 0 }
    });
  } catch (err) {
    console.error('Error en resumen de cheques:', err);
    res.status(500).json({ error: 'Error al obtener resumen' });
  }
});

// ─── Obtener cheque por ID ─────────────────────────────────────
router.get('/:id', async (req, res) => {
  try {
    const cheque = await prisma.cheque.findUnique({
      where: { id: parseInt(req.params.id) },
      include: {
        cliente: { select: { id: true, nombre: true, apellido: true, telefono: true } },
        venta: { select: { id: true, total: true, fecha: true, tipoPago: true } }
      }
    });
    if (!cheque) return res.status(404).json({ error: 'Cheque no encontrado' });
    res.json(cheque);
  } catch (err) {
    console.error('Error obteniendo cheque:', err);
    res.status(500).json({ error: 'Error al obtener cheque' });
  }
});

// ─── Registrar nuevo cheque ────────────────────────────────────
router.post('/', async (req, res) => {
  try {
    const {
      tipo, numero, banco, sucursal, fechaEmision, fechaVencimiento,
      monto, emisor, cuit, clienteId, ventaId, observaciones
    } = req.body;

    if (!tipo || !numero || !banco || !fechaEmision || !fechaVencimiento || !monto) {
      return res.status(400).json({ error: 'Faltan campos obligatorios: tipo, numero, banco, fechaEmision, fechaVencimiento, monto' });
    }

    const cheque = await prisma.cheque.create({
      data: {
        tipo,
        numero,
        banco,
        sucursal: sucursal || null,
        fechaEmision: new Date(fechaEmision),
        fechaVencimiento: new Date(fechaVencimiento),
        monto: parseFloat(monto),
        emisor: emisor || null,
        cuit: cuit || null,
        estado: 'cartera',
        clienteId: clienteId ? parseInt(clienteId) : null,
        ventaId: ventaId ? parseInt(ventaId) : null,
        observaciones: observaciones || null
      },
      include: {
        cliente: { select: { id: true, nombre: true, apellido: true } },
        venta: { select: { id: true, total: true, fecha: true } }
      }
    });

    res.status(201).json(cheque);
  } catch (err) {
    console.error('Error creando cheque:', err);
    res.status(500).json({ error: 'Error al registrar cheque' });
  }
});

// ─── Editar cheque (solo si está en cartera) ───────────────────
router.put('/:id', async (req, res) => {
  try {
    const cheque = await prisma.cheque.findUnique({ where: { id: parseInt(req.params.id) } });
    if (!cheque) return res.status(404).json({ error: 'Cheque no encontrado' });
    if (cheque.estado !== 'cartera') {
      return res.status(400).json({ error: 'Solo se pueden editar cheques en cartera' });
    }

    const {
      numero, banco, sucursal, fechaEmision, fechaVencimiento,
      monto, emisor, cuit, clienteId, ventaId, observaciones
    } = req.body;

    const updated = await prisma.cheque.update({
      where: { id: parseInt(req.params.id) },
      data: {
        ...(numero && { numero }),
        ...(banco && { banco }),
        sucursal: sucursal !== undefined ? sucursal : cheque.sucursal,
        ...(fechaEmision && { fechaEmision: new Date(fechaEmision) }),
        ...(fechaVencimiento && { fechaVencimiento: new Date(fechaVencimiento) }),
        ...(monto && { monto: parseFloat(monto) }),
        emisor: emisor !== undefined ? emisor : cheque.emisor,
        cuit: cuit !== undefined ? cuit : cheque.cuit,
        clienteId: clienteId !== undefined ? (clienteId ? parseInt(clienteId) : null) : cheque.clienteId,
        ventaId: ventaId !== undefined ? (ventaId ? parseInt(ventaId) : null) : cheque.ventaId,
        observaciones: observaciones !== undefined ? observaciones : cheque.observaciones
      },
      include: {
        cliente: { select: { id: true, nombre: true, apellido: true } },
        venta: { select: { id: true, total: true, fecha: true } }
      }
    });

    res.json(updated);
  } catch (err) {
    console.error('Error editando cheque:', err);
    res.status(500).json({ error: 'Error al editar cheque' });
  }
});

// ─── Cambiar estado: Depositar ─────────────────────────────────
router.put('/:id/depositar', async (req, res) => {
  try {
    const cheque = await prisma.cheque.findUnique({ where: { id: parseInt(req.params.id) } });
    if (!cheque) return res.status(404).json({ error: 'Cheque no encontrado' });
    if (cheque.estado !== 'cartera') {
      return res.status(400).json({ error: 'Solo se pueden depositar cheques en cartera' });
    }

    const { depositadoEn } = req.body;
    const updated = await prisma.cheque.update({
      where: { id: parseInt(req.params.id) },
      data: {
        estado: 'depositado',
        depositadoEn: depositadoEn || null,
        fechaCambioEstado: new Date()
      }
    });
    res.json(updated);
  } catch (err) {
    console.error('Error depositando cheque:', err);
    res.status(500).json({ error: 'Error al depositar cheque' });
  }
});

// ─── Cambiar estado: Endosar ───────────────────────────────────
router.put('/:id/endosar', async (req, res) => {
  try {
    const cheque = await prisma.cheque.findUnique({ where: { id: parseInt(req.params.id) } });
    if (!cheque) return res.status(404).json({ error: 'Cheque no encontrado' });
    if (cheque.estado !== 'cartera') {
      return res.status(400).json({ error: 'Solo se pueden endosar cheques en cartera' });
    }

    const { endosadoA, motivo } = req.body;
    if (!endosadoA) {
      return res.status(400).json({ error: 'Debe indicar a quién se endosa el cheque' });
    }

    const updated = await prisma.cheque.update({
      where: { id: parseInt(req.params.id) },
      data: {
        estado: 'endosado',
        endosadoA,
        motivo: motivo || null,
        fechaCambioEstado: new Date()
      }
    });
    res.json(updated);
  } catch (err) {
    console.error('Error endosando cheque:', err);
    res.status(500).json({ error: 'Error al endosar cheque' });
  }
});

// ─── Cambiar estado: Cobrar ────────────────────────────────────
router.put('/:id/cobrar', async (req, res) => {
  try {
    const cheque = await prisma.cheque.findUnique({ where: { id: parseInt(req.params.id) } });
    if (!cheque) return res.status(404).json({ error: 'Cheque no encontrado' });
    if (!['cartera', 'depositado'].includes(cheque.estado)) {
      return res.status(400).json({ error: 'Solo se pueden cobrar cheques en cartera o depositados' });
    }

    const updated = await prisma.cheque.update({
      where: { id: parseInt(req.params.id) },
      data: {
        estado: 'cobrado',
        fechaCambioEstado: new Date()
      }
    });
    res.json(updated);
  } catch (err) {
    console.error('Error cobrando cheque:', err);
    res.status(500).json({ error: 'Error al cobrar cheque' });
  }
});

// ─── Cambiar estado: Rechazar ──────────────────────────────────
router.put('/:id/rechazar', async (req, res) => {
  try {
    const cheque = await prisma.cheque.findUnique({ where: { id: parseInt(req.params.id) } });
    if (!cheque) return res.status(404).json({ error: 'Cheque no encontrado' });
    if (!['cartera', 'depositado'].includes(cheque.estado)) {
      return res.status(400).json({ error: 'Solo se pueden rechazar cheques en cartera o depositados' });
    }

    const { motivo } = req.body;
    const updated = await prisma.cheque.update({
      where: { id: parseInt(req.params.id) },
      data: {
        estado: 'rechazado',
        motivo: motivo || 'Rechazado por el banco',
        fechaCambioEstado: new Date()
      }
    });
    res.json(updated);
  } catch (err) {
    console.error('Error rechazando cheque:', err);
    res.status(500).json({ error: 'Error al rechazar cheque' });
  }
});

// ─── Cambiar estado: Anular ────────────────────────────────────
router.put('/:id/anular', async (req, res) => {
  try {
    const cheque = await prisma.cheque.findUnique({ where: { id: parseInt(req.params.id) } });
    if (!cheque) return res.status(404).json({ error: 'Cheque no encontrado' });
    if (cheque.estado === 'cobrado') {
      return res.status(400).json({ error: 'No se puede anular un cheque ya cobrado' });
    }

    const { motivo } = req.body;
    const updated = await prisma.cheque.update({
      where: { id: parseInt(req.params.id) },
      data: {
        estado: 'anulado',
        motivo: motivo || 'Anulado',
        fechaCambioEstado: new Date()
      }
    });
    res.json(updated);
  } catch (err) {
    console.error('Error anulando cheque:', err);
    res.status(500).json({ error: 'Error al anular cheque' });
  }
});

// ─── Eliminar cheque (solo borradores en cartera) ──────────────
router.delete('/:id', async (req, res) => {
  try {
    const cheque = await prisma.cheque.findUnique({ where: { id: parseInt(req.params.id) } });
    if (!cheque) return res.status(404).json({ error: 'Cheque no encontrado' });
    if (cheque.estado !== 'cartera') {
      return res.status(400).json({ error: 'Solo se pueden eliminar cheques en cartera' });
    }

    await prisma.cheque.delete({ where: { id: parseInt(req.params.id) } });
    res.json({ message: 'Cheque eliminado' });
  } catch (err) {
    console.error('Error eliminando cheque:', err);
    res.status(500).json({ error: 'Error al eliminar cheque' });
  }
});

module.exports = router;
