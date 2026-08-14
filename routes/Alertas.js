const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

const addId = (obj) => ({ ...obj, _id: obj.id });

// GET /Alertas - Listar todas las alertas de pago
// Query params: ?leidas=false (default: solo no leidas) | ?leidas=true | ?leidas=todas
router.get('/', async (req, res) => {
  try {
    const { leidas = 'false' } = req.query;

    const where = {};
    if (leidas === 'false') where.leido = false;
    if (leidas === 'true') where.leido = true;
    // leidas=todas → sin filtro

    const alertas = await prisma.pagoRecibido.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        cliente: {
          select: { id: true, nombre: true, apellido: true, telefono: true },
        },
      },
    });

    const resultado = alertas.map((a) => ({
      ...addId(a),
      cliente: a.cliente ? { ...a.cliente, _id: a.cliente.id } : null,
    }));

    // Contar no leidas para badge
    const noLeidas = await prisma.pagoRecibido.count({ where: { leido: false } });

    res.json({
      noLeidas,
      total: resultado.length,
      alertas: resultado,
    });
  } catch (err) {
    console.error('Error al obtener alertas:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /Alertas/count - Solo el contador de alertas no leidas (para badge en navbar)
// Ahora incluye también cuotas vencidas y pedidos pendientes
router.get('/count', async (req, res) => {
  try {
    const noLeidas = await prisma.pagoRecibido.count({ where: { leido: false } });

    // Cuotas vencidas: cuotas no pagadas de ventas con más de 30 días
    const hace30Dias = new Date();
    hace30Dias.setDate(hace30Dias.getDate() - 30);
    const cuotasVencidas = await prisma.cuota.count({
      where: {
        pagada: false,
        venta: { fecha: { lt: hace30Dias }, tipoPago: 'cuenta_corriente' },
      },
    });

    // Pedidos pendientes con más de 7 días
    const hace7Dias = new Date();
    hace7Dias.setDate(hace7Dias.getDate() - 7);
    const pedidosAtrasados = await prisma.pedido.count({
      where: {
        estado: 'pendiente',
        fecha: { lt: hace7Dias },
      },
    });

    // Cheques próximos a vencer (7 días) o ya vencidos en cartera
    const hoy = new Date();
    const en7Dias = new Date();
    en7Dias.setDate(en7Dias.getDate() + 7);
    const chequesProximosVencer = await prisma.cheque.count({
      where: {
        estado: 'cartera',
        fechaVencimiento: { lte: en7Dias },
      },
    });

    const chequesRechazados = await prisma.cheque.count({
      where: { estado: 'rechazado' },
    });

    // Lotes próximos a vencer (7 días) y vencidos
    let lotesProximosVencer = 0;
    let lotesVencidos = 0;
    try {
      lotesVencidos = await prisma.loteProducto.count({
        where: { activo: true, fechaVencimiento: { lt: hoy } },
      });
      lotesProximosVencer = await prisma.loteProducto.count({
        where: { activo: true, fechaVencimiento: { gt: hoy, lte: en7Dias } },
      });
    } catch (e) { /* tabla puede no existir aún */ }

    let facturasBorrador = 0;
    try {
      facturasBorrador = await prisma.factura.count({ where: { estado: 'borrador' } });
    } catch (e) { /* tabla puede no existir */ }

    const totalNotificaciones = noLeidas + cuotasVencidas + pedidosAtrasados + chequesProximosVencer + chequesRechazados + lotesProximosVencer + lotesVencidos + (facturasBorrador >= 3 ? 1 : 0);

    res.json({ noLeidas, cuotasVencidas, pedidosAtrasados, chequesProximosVencer, chequesRechazados, lotesProximosVencer, lotesVencidos, facturasBorrador, totalNotificaciones });
  } catch (err) {
    console.error('Error al contar alertas:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /Alertas/dashboard - Alertas detalladas para el dashboard (toasts)
router.get('/dashboard', async (req, res) => {
  try {
    const alertas = [];
    const hoy = new Date();

    // 1. Pagos de MercadoPago no leídos (últimos)
    const pagosNoLeidos = await prisma.pagoRecibido.findMany({
      where: { leido: false },
      include: { cliente: { select: { nombre: true, apellido: true } } },
      orderBy: { createdAt: 'desc' },
      take: 5,
    });
    pagosNoLeidos.forEach((p) => {
      alertas.push({
        tipo: 'pago',
        prioridad: 1,
        icono: 'bi-cash-coin',
        color: 'success',
        titulo: 'Pago recibido',
        mensaje: `${p.cliente?.nombre || 'Cliente'} ${p.cliente?.apellido || ''} pagó $${p.monto.toLocaleString('es-AR')}`,
        detalle: p.detalle,
        ruta: '/alertas',
        fecha: p.createdAt,
      });
    });

    // 2. Cheques próximos a vencer (próximos 7 días)
    const en7Dias = new Date(hoy);
    en7Dias.setDate(en7Dias.getDate() + 7);
    const chequesProximos = await prisma.cheque.findMany({
      where: {
        estado: 'cartera',
        fechaVencimiento: { lte: en7Dias },
      },
      select: { id: true, numero: true, banco: true, monto: true, fechaVencimiento: true, emisor: true },
      orderBy: { fechaVencimiento: 'asc' },
      take: 5,
    });
    chequesProximos.forEach((ch) => {
      const vencido = ch.fechaVencimiento < hoy;
      const diasRestantes = Math.ceil((ch.fechaVencimiento - hoy) / (1000 * 60 * 60 * 24));
      alertas.push({
        tipo: 'cheque',
        prioridad: vencido ? 1 : 2,
        icono: 'bi-bank',
        color: vencido ? 'danger' : 'warning',
        titulo: vencido ? 'Cheque VENCIDO' : 'Cheque por vencer',
        mensaje: `Cheque N° ${ch.numero} (${ch.banco}) por $${ch.monto.toLocaleString('es-AR')}${vencido ? ' — ya venció' : ` — vence en ${diasRestantes} día${diasRestantes !== 1 ? 's' : ''}`}`,
        detalle: ch.emisor ? `De: ${ch.emisor}` : null,
        ruta: '/cheques',
        fecha: ch.fechaVencimiento,
      });
    });

    // 3. Cheques rechazados
    const chequesRechazados = await prisma.cheque.findMany({
      where: { estado: 'rechazado' },
      select: { id: true, numero: true, banco: true, monto: true, emisor: true, fechaCambioEstado: true },
      take: 3,
    });
    chequesRechazados.forEach((ch) => {
      alertas.push({
        tipo: 'cheque',
        prioridad: 1,
        icono: 'bi-x-circle',
        color: 'danger',
        titulo: 'Cheque rechazado',
        mensaje: `Cheque N° ${ch.numero} (${ch.banco}) por $${ch.monto.toLocaleString('es-AR')} fue rechazado`,
        detalle: ch.emisor ? `De: ${ch.emisor}` : null,
        ruta: '/cheques',
        fecha: ch.fechaCambioEstado || hoy,
      });
    });

    // 4. Deuda con proveedores (compras con saldo pendiente)
    const comprasPendientes = await prisma.compraProveedor.findMany({
      where: { saldo: { gt: 0 } },
      include: { proveedor: { select: { nombre: true } } },
      orderBy: { saldo: 'desc' },
      take: 5,
    });
    if (comprasPendientes.length > 0) {
      const totalDeudaProv = comprasPendientes.reduce((s, c) => s + c.saldo, 0);
      alertas.push({
        tipo: 'proveedor',
        prioridad: 2,
        icono: 'bi-building-exclamation',
        color: 'warning',
        titulo: 'Deuda con proveedores',
        mensaje: `Debés $${Math.round(totalDeudaProv).toLocaleString('es-AR')} a ${comprasPendientes.length} proveedor${comprasPendientes.length > 1 ? 'es' : ''}`,
        detalle: comprasPendientes.slice(0, 3).map((c) => `${c.proveedor?.nombre}: $${Math.round(c.saldo).toLocaleString('es-AR')}`).join(' · '),
        ruta: '/proveedores',
        fecha: hoy,
      });
    }

    // 5. Cuotas vencidas de clientes (> 30 días)
    const hace30Dias = new Date(hoy);
    hace30Dias.setDate(hace30Dias.getDate() - 30);
    const cuotasVencidas = await prisma.cuota.findMany({
      where: {
        pagada: false,
        venta: { fecha: { lt: hace30Dias }, tipoPago: 'cuenta_corriente' },
      },
      include: { venta: { select: { cliente: { select: { id: true, nombre: true, apellido: true } } } } },
    });
    if (cuotasVencidas.length > 0) {
      const clientesDeuda = {};
      cuotasVencidas.forEach((c) => {
        const cId = c.venta?.cliente?.id;
        if (!cId) return;
        if (!clientesDeuda[cId]) clientesDeuda[cId] = { nombre: `${c.venta.cliente.nombre} ${c.venta.cliente.apellido || ''}`.trim(), total: 0, cuotas: 0 };
        clientesDeuda[cId].total += c.monto;
        clientesDeuda[cId].cuotas++;
      });
      const topDeudores = Object.values(clientesDeuda).sort((a, b) => b.total - a.total).slice(0, 3);
      alertas.push({
        tipo: 'cuota',
        prioridad: 2,
        icono: 'bi-clock-history',
        color: 'danger',
        titulo: `${cuotasVencidas.length} cuota${cuotasVencidas.length > 1 ? 's' : ''} vencida${cuotasVencidas.length > 1 ? 's' : ''}`,
        mensaje: `$${Math.round(cuotasVencidas.reduce((s, c) => s + c.monto, 0)).toLocaleString('es-AR')} pendientes de cobro`,
        detalle: topDeudores.map((d) => `${d.nombre}: $${Math.round(d.total).toLocaleString('es-AR')}`).join(' · '),
        ruta: '/clientes',
        fecha: hoy,
      });
    }

    // 6. Pedidos pendientes con más de 7 días
    const hace7Dias = new Date(hoy);
    hace7Dias.setDate(hace7Dias.getDate() - 7);
    const pedidosAtrasados = await prisma.pedido.findMany({
      where: { estado: 'pendiente', fecha: { lt: hace7Dias } },
      select: { id: true, fecha: true },
    });
    if (pedidosAtrasados.length > 0) {
      alertas.push({
        tipo: 'pedido',
        prioridad: 3,
        icono: 'bi-clipboard2-x',
        color: 'info',
        titulo: `${pedidosAtrasados.length} pedido${pedidosAtrasados.length > 1 ? 's' : ''} atrasado${pedidosAtrasados.length > 1 ? 's' : ''}`,
        mensaje: `Pedidos pendientes de hace más de 7 días sin recepcionar`,
        ruta: '/pedidos',
        fecha: hoy,
      });
    }

    // 7. Productos sin stock (que tuvieron ventas recientes)
    const hace15Dias = new Date(hoy);
    hace15Dias.setDate(hace15Dias.getDate() - 15);
    const productosSinStock = await prisma.producto.count({
      where: {
        stock: { lte: 0 },
        ventaItems: { some: { venta: { fecha: { gte: hace15Dias } } } },
      },
    });
    if (productosSinStock > 0) {
      alertas.push({
        tipo: 'stock',
        prioridad: 2,
        icono: 'bi-box-seam',
        color: 'danger',
        titulo: `${productosSinStock} producto${productosSinStock > 1 ? 's' : ''} sin stock`,
        mensaje: 'Productos vendidos recientemente que necesitan reposición',
        ruta: '/stock-bajo',
        fecha: hoy,
      });
    }

    // 8. Lotes de productos vencidos o próximos a vencer
    try {
      const en7DiasLotes = new Date(hoy);
      en7DiasLotes.setDate(en7DiasLotes.getDate() + 7);

      const lotesAlerta = await prisma.loteProducto.findMany({
        where: {
          activo: true,
          fechaVencimiento: { lte: en7DiasLotes },
        },
        include: {
          producto: { select: { id: true, nombre: true } },
        },
        orderBy: { fechaVencimiento: 'asc' },
        take: 10,
      });

      const lotesVencidosArr = lotesAlerta.filter(l => new Date(l.fechaVencimiento) < hoy);
      const lotesProximosArr = lotesAlerta.filter(l => new Date(l.fechaVencimiento) >= hoy);

      if (lotesVencidosArr.length > 0) {
        alertas.push({
          tipo: 'vencido',
          prioridad: 1,
          icono: 'bi-calendar-x',
          color: 'danger',
          titulo: `${lotesVencidosArr.length} lote${lotesVencidosArr.length > 1 ? 's' : ''} vencido${lotesVencidosArr.length > 1 ? 's' : ''}`,
          mensaje: lotesVencidosArr.slice(0, 3).map(l => `${l.producto?.nombre}: ${l.cantidad} u.`).join(' · '),
          ruta: '/alertas',
          fecha: hoy,
        });
      }

      if (lotesProximosArr.length > 0) {
        alertas.push({
          tipo: 'vencimiento_proximo',
          prioridad: 2,
          icono: 'bi-calendar-event',
          color: 'warning',
          titulo: `${lotesProximosArr.length} lote${lotesProximosArr.length > 1 ? 's' : ''} próximo${lotesProximosArr.length > 1 ? 's' : ''} a vencer`,
          mensaje: lotesProximosArr.slice(0, 3).map(l => {
            const dias = Math.ceil((new Date(l.fechaVencimiento) - hoy) / 86400000);
            return `${l.producto?.nombre}: ${dias}d`;
          }).join(' · '),
          ruta: '/alertas',
          fecha: hoy,
        });
      }
    } catch (e) { /* lotes table may not exist */ }

    // 9. Facturas en borrador acumuladas (> 3)
    try {
      const facturasBorrador = await prisma.factura.count({
        where: { estado: 'borrador' },
      });
      if (facturasBorrador >= 3) {
        alertas.push({
          tipo: 'factura',
          prioridad: 3,
          icono: 'bi-receipt',
          color: 'warning',
          titulo: `${facturasBorrador} facturas sin emitir`,
          mensaje: `Tenés ${facturasBorrador} facturas en borrador pendientes de emisión fiscal`,
          detalle: 'Emisión en lote disponible desde Facturación',
          ruta: '/facturas',
          fecha: hoy,
        });
      }
    } catch (e) { /* factura table may not exist */ }

    // 10. Clientes inactivos con saldo pendiente (sin compras en 60+ días)
    try {
      const hace60Dias = new Date(hoy);
      hace60Dias.setDate(hace60Dias.getDate() - 60);
      const clientesInactivos = await prisma.$queryRaw`
        SELECT COUNT(DISTINCT c.id)::int AS total
        FROM "Cliente" c
        JOIN "Cuota" cu ON cu."ventaId" IN (
          SELECT id FROM "Venta" WHERE "clienteId" = c.id
        ) AND cu.pagada = false
        WHERE NOT EXISTS (
          SELECT 1 FROM "Venta" v2
          WHERE v2."clienteId" = c.id AND v2.fecha >= ${hace60Dias}
        )
      `;
      const totalInactivos = Number(clientesInactivos[0]?.total ?? 0);
      if (totalInactivos >= 3) {
        alertas.push({
          tipo: 'cliente_inactivo',
          prioridad: 3,
          icono: 'bi-person-dash',
          color: 'info',
          titulo: `${totalInactivos} clientes inactivos con deuda`,
          mensaje: `Clientes con cuotas pendientes que no compraron en más de 60 días`,
          detalle: 'Enviá recordatorios por WhatsApp desde la lista de clientes',
          ruta: '/clientes',
          fecha: hoy,
        });
      }
    } catch (e) { /* query may fail */ }

    // 11. Precios sin ajustar hace > 45 días
    try {
      const hace45Dias = new Date(hoy);
      hace45Dias.setDate(hace45Dias.getDate() - 45);
      const ultimoAjuste = await prisma.historialPrecio.findFirst({
        where: { motivo: { startsWith: 'ajuste_inflacion_' } },
        orderBy: { fecha: 'desc' },
        select: { fecha: true },
      });
      if (!ultimoAjuste || ultimoAjuste.fecha < hace45Dias) {
        const diasDesde = ultimoAjuste
          ? Math.floor((hoy - ultimoAjuste.fecha) / 86400000)
          : null;
        alertas.push({
          tipo: 'precios',
          prioridad: 3,
          icono: 'bi-tags',
          color: 'info',
          titulo: 'Precios sin ajustar',
          mensaje: diasDesde
            ? `Hace ${diasDesde} días que no ajustás los precios por inflación`
            : 'Aún no registrás ajustes de precios por inflación',
          detalle: 'Podés hacer un ajuste masivo desde Reportes → Dólar e Inflación',
          ruta: '/estadisticas',
          fecha: hoy,
        });
      }
    } catch (e) { /* historialPrecio may not exist */ }

    alertas.sort((a, b) => a.prioridad - b.prioridad);

    res.json({ alertas });
  } catch (err) {
    console.error('Error al obtener alertas dashboard:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /Alertas/vencimientos — lotes vencidos y próximos a vencer (para AlertasView)
router.get('/vencimientos', async (req, res) => {
  try {
    const hoy = new Date();
    const en7Dias = new Date(hoy);
    en7Dias.setDate(en7Dias.getDate() + 7);

    const lotes = await prisma.loteProducto.findMany({
      where: {
        activo: true,
        fechaVencimiento: { lte: en7Dias },
        ...(req.tenantId ? { tenantId: req.tenantId } : {}),
      },
      include: {
        producto: { select: { id: true, nombre: true, stock: true } },
        proveedor: { select: { id: true, nombre: true } },
      },
      orderBy: { fechaVencimiento: 'asc' },
    });

    const vencidos = [];
    const proximosVencer = [];

    for (const l of lotes) {
      const diasRestantes = Math.ceil((new Date(l.fechaVencimiento) - hoy) / 86400000);
      const item = {
        ...l,
        _id: l.id,
        diasRestantes,
        producto: l.producto ? { ...l.producto, _id: l.producto.id } : null,
        proveedor: l.proveedor ? { ...l.proveedor, _id: l.proveedor.id } : null,
      };
      if (diasRestantes <= 0) {
        vencidos.push(item);
      } else {
        proximosVencer.push(item);
      }
    }

    res.json({ vencidos, proximosVencer });
  } catch (err) {
    console.error('Error al obtener vencimientos:', err);
    res.status(500).json({ error: err.message });
  }
});

// PUT /Alertas/leer/:id - Marcar una alerta como leida
router.put('/leer/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const alerta = await prisma.pagoRecibido.update({
      where: { id },
      data: { leido: true },
    });
    res.json(addId(alerta));
  } catch (err) {
    console.error('Error al marcar alerta como leida:', err);
    res.status(500).json({ error: err.message });
  }
});

// PUT /Alertas/leer-todas - Marcar todas las alertas como leidas
router.put('/leer-todas', async (req, res) => {
  try {
    const resultado = await prisma.pagoRecibido.updateMany({
      where: { leido: false },
      data: { leido: true },
    });
    res.json({ mensaje: `${resultado.count} alerta/s marcada/s como leida/s` });
  } catch (err) {
    console.error('Error al marcar todas como leidas:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /Alertas/:id - Eliminar una alerta
router.delete('/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    await prisma.pagoRecibido.delete({ where: { id } });
    res.json({ mensaje: 'Alerta eliminada' });
  } catch (err) {
    console.error('Error al eliminar alerta:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
