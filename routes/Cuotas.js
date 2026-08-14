const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

const addId = (obj) => ({ ...obj, _id: obj.id });
const tenantFilter = (req) => (req.tenantId ? { tenantId: req.tenantId } : {});

// GET /Cuotas/cliente/:clienteId - Listar todas las cuotas de un cliente
// Query params: ?estado=pendiente|pagada|todas (default: todas)
router.get('/cliente/:clienteId', async (req, res) => {
  try {
    const clienteId = parseInt(req.params.clienteId);
    const { estado = 'todas' } = req.query;

    const where = { venta: { clienteId, ...tenantFilter(req) } };
    if (estado === 'pendiente') where.pagada = false;
    if (estado === 'pagada') where.pagada = true;

    const cuotas = await prisma.cuota.findMany({
      where,
      orderBy: [{ venta: { fecha: 'desc' } }, { numeroCuota: 'asc' }],
      include: {
        venta: {
          select: {
            id: true,
            fecha: true,
            total: true,
            cantidadCuotas: true,
            items: {
              include: {
                producto: { select: { id: true, nombre: true } },
              },
            },
          },
        },
      },
    });

    // Agrupar por venta para mejor visualizacion
    const ventasMap = {};
    cuotas.forEach((cuota) => {
      const ventaId = cuota.ventaId;
      if (!ventasMap[ventaId]) {
        ventasMap[ventaId] = {
          ...cuota.venta,
          _id: cuota.venta.id,
          items: cuota.venta.items.map((item) => ({
            ...addId(item),
            producto: item.producto ? { ...item.producto, _id: item.producto.id } : null,
          })),
          cuotas: [],
        };
      }
      const { venta, ...cuotaData } = cuota;
      ventasMap[ventaId].cuotas.push(addId(cuotaData));
    });

    const resultado = Object.values(ventasMap);

    // Calcular totales
    let totalPendiente = 0;
    let totalPagado = 0;
    cuotas.forEach((c) => {
      if (c.pagada) totalPagado += c.monto;
      else totalPendiente += c.monto;
    });

    res.json({
      clienteId,
      totalPendiente: Number(totalPendiente.toFixed(2)),
      totalPagado: Number(totalPagado.toFixed(2)),
      ventas: resultado,
    });
  } catch (err) {
    console.error('Error al obtener cuotas:', err);
    res.status(500).json({ error: err.message });
  }
});

// PUT /Cuotas/pagar - Marcar una o mas cuotas como pagadas
// Body: { cuotaIds: [1, 2, 3] }
router.put('/pagar', async (req, res) => {
  const { cuotaIds } = req.body;

  if (!cuotaIds || !Array.isArray(cuotaIds) || cuotaIds.length === 0) {
    return res.status(400).json({ error: 'Se requiere un array de cuotaIds' });
  }

  try {
    const ids = cuotaIds.map((id) => parseInt(id));

    // Verificar que todas existen y estan pendientes
    const cuotas = await prisma.cuota.findMany({
      where: { id: { in: ids } },
    });

    if (cuotas.length !== ids.length) {
      return res.status(400).json({ error: 'Una o mas cuotas no fueron encontradas' });
    }

    const yaPagedas = cuotas.filter((c) => c.pagada);
    if (yaPagedas.length > 0) {
      return res.status(400).json({
        error: `Las siguientes cuotas ya estan pagadas: ${yaPagedas.map((c) => c.id).join(', ')}`,
      });
    }

    // Marcar todas como pagadas
    const ahora = new Date();
    const resultado = await prisma.cuota.updateMany({
      where: { id: { in: ids } },
      data: {
        pagada: true,
        fechaPago: ahora,
      },
    });

    // Devolver las cuotas actualizadas
    const cuotasActualizadas = await prisma.cuota.findMany({
      where: { id: { in: ids } },
      include: {
        venta: {
          select: { id: true, clienteId: true, total: true },
        },
      },
    });

    const totalPagado = cuotasActualizadas.reduce((sum, c) => sum + c.monto, 0);

    res.json({
      mensaje: `${resultado.count} cuota/s marcada/s como pagada/s`,
      totalPagado: Number(totalPagado.toFixed(2)),
      cuotas: cuotasActualizadas.map(addId),
    });
  } catch (err) {
    console.error('Error al registrar pago:', err);
    res.status(500).json({ error: err.message });
  }
});

// PUT /Cuotas/pagar-todo/:clienteId - Marcar TODAS las cuotas pendientes de un cliente como pagadas
router.put('/pagar-todo/:clienteId', async (req, res) => {
  try {
    const clienteId = parseInt(req.params.clienteId);

    // Buscar cuotas pendientes del cliente
    const cuotasPendientes = await prisma.cuota.findMany({
      where: {
        pagada: false,
        venta: { clienteId },
      },
    });

    if (cuotasPendientes.length === 0) {
      return res.json({ mensaje: 'El cliente no tiene cuotas pendientes', totalPagado: 0 });
    }

    const ids = cuotasPendientes.map((c) => c.id);
    const ahora = new Date();

    await prisma.cuota.updateMany({
      where: { id: { in: ids } },
      data: {
        pagada: true,
        fechaPago: ahora,
      },
    });

    const totalPagado = cuotasPendientes.reduce((sum, c) => sum + c.monto, 0);

    res.json({
      mensaje: `${cuotasPendientes.length} cuota/s pagada/s para el cliente`,
      totalPagado: Number(totalPagado.toFixed(2)),
      cuotasPagadas: cuotasPendientes.length,
    });
  } catch (err) {
    console.error('Error al pagar todas las cuotas:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /Cuotas/resumen - Resumen general de cuotas pendientes de TODOS los clientes
router.get('/resumen', async (req, res) => {
  try {
    const cuotasPendientes = await prisma.cuota.findMany({
      where: { pagada: false },
      include: {
        venta: {
          select: {
            clienteId: true,
            cliente: { select: { id: true, nombre: true, apellido: true, telefono: true } },
          },
        },
      },
    });

    // Agrupar por cliente
    const clientesMap = {};
    cuotasPendientes.forEach((c) => {
      const cid = c.venta.clienteId;
      if (!clientesMap[cid]) {
        clientesMap[cid] = {
          ...c.venta.cliente,
          _id: c.venta.cliente.id,
          totalDeuda: 0,
          cuotasPendientes: 0,
        };
      }
      clientesMap[cid].totalDeuda += c.monto;
      clientesMap[cid].cuotasPendientes++;
    });

    // Redondear totales
    const resultado = Object.values(clientesMap).map((c) => ({
      ...c,
      totalDeuda: Number(c.totalDeuda.toFixed(2)),
    }));

    // Ordenar por deuda desc
    resultado.sort((a, b) => b.totalDeuda - a.totalDeuda);

    const totalGeneral = resultado.reduce((sum, c) => sum + c.totalDeuda, 0);

    res.json({
      totalGeneral: Number(totalGeneral.toFixed(2)),
      clientesConDeuda: resultado.length,
      clientes: resultado,
    });
  } catch (err) {
    console.error('Error al obtener resumen:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
