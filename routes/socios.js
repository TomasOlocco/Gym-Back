const router = require('express').Router();
const prisma = require('../prisma/client');
const { requireRol } = require('../middleware/auth');
const { ah, id, str, bool, pick, notFound } = require('../lib/http');
const { parseFechaDB, hoyDB, inicioSemanaLocal, mesDe, rangoLocal, hoyISO } = require('../lib/fechas');
const { getConfig } = require('../lib/config');
const { INCLUDE_MEMBRESIAS, resumenMembresia, saldosPorSocio, evaluarAcceso, esCumpleanos } = require('../lib/socios');

const ESTADOS = ['activo', 'por_vencer', 'vencido', 'sin_plan', 'baja'];

// GET /socios?q=&estado=&deuda=1&limit=
router.get('/', ah(async (req, res) => {
  const q = str(req.query.q, 'Búsqueda', { max: 80 });
  const estado = ESTADOS.includes(req.query.estado) ? req.query.estado : null;
  const limit = Math.min(Number(req.query.limit) || 1000, 2000);

  const where = {};
  if (q) {
    const terminos = q.split(/\s+/).slice(0, 3);
    where.AND = terminos.map((t) => ({
      OR: [
        { nombre: { contains: t, mode: 'insensitive' } },
        { apellido: { contains: t, mode: 'insensitive' } },
        { dni: { startsWith: t } },
        { telefono: { contains: t } },
      ],
    }));
  }
  if (estado === 'baja') where.activo = false;
  else if (!q) where.activo = true;

  const [socios, cfg] = await Promise.all([
    prisma.socio.findMany({
      where,
      include: INCLUDE_MEMBRESIAS,
      orderBy: [{ apellido: 'asc' }, { nombre: 'asc' }],
      take: estado ? undefined : limit,
    }),
    getConfig(),
  ]);
  const saldos = await saldosPorSocio(socios.map((s) => s.id));
  const hoy = hoyDB();

  const verFinanzas = req.user.rol !== 'instructor';
  let lista = socios.map(({ membresias, ...s }) => ({
    ...s,
    ...resumenMembresia({ ...s, membresias }, cfg, hoy),
    saldo: verFinanzas ? saldos.get(s.id) || 0 : null,
  }));
  if (estado) lista = lista.filter((s) => s.estado === estado);
  if (req.query.deuda === '1') lista = lista.filter((s) => s.saldo > 0);

  res.json(lista.slice(0, limit));
}));

// GET /socios/:id — ficha completa
router.get('/:id', ah(async (req, res) => {
  const socioId = id(req.params.id);
  const [socio, cfg] = await Promise.all([
    prisma.socio.findUnique({ where: { id: socioId }, include: INCLUDE_MEMBRESIAS }),
    getConfig(),
  ]);
  if (!socio) throw notFound('Socio no encontrado');

  const { desde } = mesDe();
  const [membresias, pagos, asistencias, asistenciasMes, asistenciasSemana, totalAsistencias, rutina, reservas, saldos] = await Promise.all([
    prisma.membresia.findMany({
      where: { socioId },
      orderBy: { fechaInicio: 'desc' },
      include: { plan: { select: { nombre: true } }, pagos: { select: { monto: true } } },
    }),
    prisma.pago.findMany({ where: { socioId }, orderBy: { fecha: 'desc' }, take: 50 }),
    prisma.asistencia.findMany({ where: { socioId }, orderBy: { fecha: 'desc' }, take: 30 }),
    prisma.asistencia.count({ where: { socioId, fecha: rangoLocal(desde, hoyISO()) } }),
    prisma.asistencia.count({ where: { socioId, fecha: { gte: inicioSemanaLocal() } } }),
    prisma.asistencia.count({ where: { socioId } }),
    prisma.socioRutina.findFirst({
      where: { socioId, activa: true },
      orderBy: { createdAt: 'desc' },
      include: {
        rutina: {
          include: {
            ejercicios: {
              orderBy: [{ dia: 'asc' }, { orden: 'asc' }],
              include: { ejercicio: { select: { nombre: true, grupoMuscular: true } } },
            },
          },
        },
      },
    }),
    prisma.reserva.findMany({
      where: { socioId, fecha: { gte: hoyDB() }, estado: 'reservada' },
      orderBy: { fecha: 'asc' },
      include: { clase: { include: { actividad: { select: { nombre: true, color: true } } } } },
    }),
    saldosPorSocio([socioId]),
  ]);

  // Los instructores no ven información económica.
  const verFinanzas = req.user.rol !== 'instructor';
  const { membresias: _m, ...datos } = socio;
  res.json({
    ...datos,
    resumen: resumenMembresia(socio, cfg),
    saldo: verFinanzas ? saldos.get(socioId) || 0 : null,
    cumpleHoy: esCumpleanos(socio),
    membresias: verFinanzas
      ? membresias.map(({ pagos: ps, ...m }) => ({ ...m, pagado: ps.reduce((a, p) => a + p.monto, 0) }))
      : [],
    pagos: verFinanzas ? pagos : [],
    asistencias,
    stats: { asistenciasMes, asistenciasSemana, totalAsistencias },
    rutina,
    reservas,
  });
}));

// GET /socios/:id/acceso — evalúa si puede ingresar hoy (para recepción)
router.get('/:id/acceso', ah(async (req, res) => {
  const evaluacion = await evaluarAcceso(id(req.params.id), await getConfig(), { verFinanzas: req.user.rol !== 'instructor' });
  if (!evaluacion) throw notFound('Socio no encontrado');
  res.json(evaluacion);
}));

const parsers = {
  nombre: (v) => str(v, 'Nombre', { required: true, max: 80 }),
  apellido: (v) => str(v, 'Apellido', { required: true, max: 80 }),
  dni: (v) => str(v, 'DNI', { max: 20 })?.replace(/\D/g, '') || null,
  email: (v) => str(v, 'Email', { max: 120 })?.toLowerCase() || null,
  telefono: (v) => str(v, 'Teléfono', { max: 40 }),
  fechaNacimiento: (v) => parseFechaDB(v, 'Fecha de nacimiento'),
  genero: (v) => str(v, 'Género', { max: 20 }),
  direccion: (v) => str(v, 'Dirección', { max: 200 }),
  contactoEmergencia: (v) => str(v, 'Contacto de emergencia', { max: 120 }),
  telefonoEmergencia: (v) => str(v, 'Teléfono de emergencia', { max: 40 }),
  objetivo: (v) => str(v, 'Objetivo', { max: 200 }),
  observaciones: (v) => str(v, 'Observaciones', { max: 2000 }),
  aptoMedicoVence: (v) => parseFechaDB(v, 'Vencimiento del apto médico'),
};

// POST /socios
router.post('/', requireRol('recepcion'), ah(async (req, res) => {
  const socio = await prisma.socio.create({ data: pick(req.body, parsers, { all: true }) });
  res.status(201).json(socio);
}));

// PATCH /socios/:id — datos personales y baja/reactivación (activo)
router.patch('/:id', requireRol('recepcion'), ah(async (req, res) => {
  const data = pick(req.body, { ...parsers, activo: bool });
  res.json(await prisma.socio.update({ where: { id: id(req.params.id) }, data }));
}));

module.exports = router;
