const router = require('express').Router();
const prisma = require('../prisma/client');
const { requireRol } = require('../middleware/auth');
const { ah, badRequest } = require('../lib/http');
const { parseISO, rangoLocal, fechaDB, mesDe, hoyISO, diasEntre } = require('../lib/fechas');

router.use(requireRol());

// GET /reportes?desde=&hasta= — por defecto, el mes en curso
router.get('/', ah(async (req, res) => {
  const mes = mesDe(hoyISO());
  const desde = parseISO(req.query.desde, 'Desde') || mes.desde;
  const hasta = parseISO(req.query.hasta, 'Hasta') || mes.hasta;
  if (hasta < desde) throw badRequest('El rango de fechas es inválido');
  if (diasEntre(fechaDB(desde), fechaDB(hasta)) > 366) throw badRequest('El rango máximo es de un año');

  const rango = rangoLocal(desde, hasta);
  const rangoDB = { gte: fechaDB(desde), lte: fechaDB(hasta) };

  const [pagos, gastos, asistencias, altas, membresias, renovables] = await Promise.all([
    prisma.pago.findMany({
      where: { fecha: rango },
      select: { monto: true, metodo: true, fecha: true, membresia: { select: { plan: { select: { nombre: true } } } } },
    }),
    prisma.gasto.groupBy({ by: ['categoria'], where: { fecha: rangoDB }, _sum: { monto: true } }),
    prisma.asistencia.findMany({ where: { fecha: rango }, select: { fecha: true, socioId: true } }),
    prisma.socio.count({ where: { createdAt: rango } }),
    prisma.membresia.groupBy({
      by: ['planId'],
      where: { estado: 'activa', createdAt: rango },
      _count: { _all: true },
    }),
    // Membresías que vencieron en el período (hasta hoy): ¿cuántas se renovaron?
    prisma.membresia.findMany({
      where: { estado: 'activa', fechaFin: { gte: fechaDB(desde), lte: fechaDB(hasta < hoyISO() ? hasta : hoyISO()) } },
      select: {
        socioId: true,
        fechaFin: true,
        socio: { select: { membresias: { where: { estado: 'activa' }, select: { fechaFin: true } } } },
      },
    }),
  ]);

  // Ingresos
  const porMetodo = {};
  const porPlan = {};
  const porDia = {};
  for (const p of pagos) {
    porMetodo[p.metodo] = (porMetodo[p.metodo] || 0) + p.monto;
    const plan = p.membresia?.plan?.nombre || 'Otros cobros';
    porPlan[plan] = (porPlan[plan] || 0) + p.monto;
    const dia = hoyISO(p.fecha);
    porDia[dia] = (porDia[dia] || 0) + p.monto;
  }
  const ingresos = pagos.reduce((a, p) => a + p.monto, 0);

  // Gastos
  const gastosPorCategoria = Object.fromEntries(gastos.map((g) => [g.categoria, g._sum.monto || 0]));
  const totalGastos = Object.values(gastosPorCategoria).reduce((a, b) => a + b, 0);

  // Asistencias: por día de la semana y por franja horaria
  const porDiaSemana = Array(7).fill(0);
  const porHora = Array(24).fill(0);
  for (const a of asistencias) {
    const d = a.fecha.getDay();
    porDiaSemana[d === 0 ? 6 : d - 1] += 1;
    porHora[a.fecha.getHours()] += 1;
  }

  // Renovación
  const vencieron = renovables.length;
  const renovaron = renovables.filter((m) => m.socio.membresias.some((o) => o.fechaFin > m.fechaFin)).length;

  const planes = await prisma.plan.findMany({ where: { id: { in: membresias.map((m) => m.planId) } }, select: { id: true, nombre: true } });
  const nombrePlan = new Map(planes.map((p) => [p.id, p.nombre]));

  res.json({
    desde,
    hasta,
    finanzas: {
      ingresos,
      gastos: totalGastos,
      resultado: ingresos - totalGastos,
      porMetodo,
      porPlan,
      gastosPorCategoria,
      ingresosPorDia: Object.entries(porDia).sort().map(([fecha, monto]) => ({ fecha, monto })),
    },
    socios: {
      altas,
      membresiasVendidas: membresias.map((m) => ({ plan: nombrePlan.get(m.planId), cantidad: m._count._all })),
      vencieron,
      renovaron,
      tasaRenovacion: vencieron ? Math.round((renovaron / vencieron) * 100) : null,
    },
    asistencias: {
      total: asistencias.length,
      sociosUnicos: new Set(asistencias.map((a) => a.socioId)).size,
      porDiaSemana,
      porHora,
    },
  });
}));

module.exports = router;
