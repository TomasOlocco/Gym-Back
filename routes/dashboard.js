const router = require('express').Router();
const prisma = require('../prisma/client');
const { ah } = require('../lib/http');
const { hoyISO, hoyDB, sumarDias, rangoLocal, mesDe, diaSemanaISO, isoDeDB } = require('../lib/fechas');
const { getConfig } = require('../lib/config');
const { INCLUDE_MEMBRESIAS, resumenMembresia, saldosPorSocio } = require('../lib/socios');

const DIAS_SERIE = 14;

// GET /dashboard — resumen operativo del día
router.get('/', ah(async (req, res) => {
  const cfg = await getConfig();
  const hoy = hoyDB();
  const hoyIso = hoyISO();
  const mes = mesDe(hoyIso);
  const verFinanzas = ['admin', 'recepcion'].includes(req.user.rol);
  const inicioSerie = isoDeDB(sumarDias(hoy, -(DIAS_SERIE - 1)));

  const [socios, asistenciasHoy, clasesHoy, reservasHoy, equipos, asistenciasSerie, cobrosHoy, cobrosMes] = await Promise.all([
    prisma.socio.findMany({
      where: { activo: true },
      include: INCLUDE_MEMBRESIAS,
    }),
    prisma.asistencia.count({ where: { fecha: rangoLocal(hoyIso) } }),
    prisma.clase.findMany({
      where: { activo: true, diaSemana: diaSemanaISO(hoyIso), actividad: { activo: true } },
      include: {
        actividad: { select: { nombre: true, color: true } },
        instructor: { select: { nombre: true } },
      },
      orderBy: { horaInicio: 'asc' },
    }),
    prisma.reserva.groupBy({
      by: ['claseId'],
      where: { fecha: hoy, estado: { not: 'cancelada' } },
      _count: { _all: true },
    }),
    prisma.equipo.findMany({
      where: {
        activo: true,
        OR: [
          { estado: { not: 'operativo' } },
          { proximoMantenimiento: { lte: sumarDias(hoy, 7) } },
        ],
      },
      orderBy: { proximoMantenimiento: 'asc' },
    }),
    prisma.asistencia.findMany({
      where: { fecha: rangoLocal(inicioSerie, hoyIso) },
      select: { fecha: true },
    }),
    verFinanzas ? prisma.pago.aggregate({ where: { fecha: rangoLocal(hoyIso) }, _sum: { monto: true } }) : null,
    verFinanzas ? prisma.pago.aggregate({ where: { fecha: rangoLocal(mes.desde, hoyIso) }, _sum: { monto: true } }) : null,
  ]);

  // Estado de cada socio
  const resumenes = socios.map((s) => ({
    id: s.id,
    nombre: s.nombre,
    apellido: s.apellido,
    telefono: s.telefono,
    fechaNacimiento: s.fechaNacimiento,
    ...resumenMembresia(s, cfg, hoy),
  }));
  const vigentes = resumenes.filter((s) => s.estado === 'activo' || s.estado === 'por_vencer');
  const porVencer = resumenes
    .filter((s) => s.estado === 'por_vencer')
    .sort((a, b) => a.diasRestantes - b.diasRestantes);
  const vencidosRecientes = resumenes
    .filter((s) => s.estado === 'vencido' && s.diasRestantes >= -30)
    .sort((a, b) => b.diasRestantes - a.diasRestantes);
  const cumpleanos = resumenes.filter((s) => s.fechaNacimiento && isoDeDB(s.fechaNacimiento).slice(5) === hoyIso.slice(5));

  // Serie de asistencias de los últimos días
  const porDia = new Map();
  for (const a of asistenciasSerie) {
    const k = hoyISO(a.fecha);
    porDia.set(k, (porDia.get(k) || 0) + 1);
  }
  const serie = [];
  for (let i = DIAS_SERIE - 1; i >= 0; i--) {
    const fecha = isoDeDB(sumarDias(hoy, -i));
    serie.push({ fecha, asistencias: porDia.get(fecha) || 0 });
  }

  const reservasPorClase = new Map(reservasHoy.map((r) => [r.claseId, r._count._all]));
  const saldos = verFinanzas ? await saldosPorSocio() : new Map();

  res.json({
    fecha: hoyIso,
    kpis: {
      sociosActivos: vigentes.length,
      asistenciasHoy,
      porVencer: porVencer.length,
      vencidos: vencidosRecientes.length,
      ingresosHoy: verFinanzas ? cobrosHoy._sum.monto || 0 : null,
      ingresosMes: verFinanzas ? cobrosMes._sum.monto || 0 : null,
      sociosConDeuda: verFinanzas ? saldos.size : null,
      deudaTotal: verFinanzas ? [...saldos.values()].reduce((a, b) => a + b, 0) : null,
    },
    porVencer: porVencer.slice(0, 15),
    vencidos: vencidosRecientes.slice(0, 15),
    cumpleanos,
    clasesHoy: clasesHoy.map((c) => ({ ...c, reservados: reservasPorClase.get(c.id) || 0 })),
    equipos,
    serie,
  });
}));

module.exports = router;
