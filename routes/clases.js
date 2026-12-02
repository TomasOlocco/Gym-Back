/**
 * Clases grupales: actividades, horario semanal y reservas por fecha.
 */
const router = require('express').Router();
const prisma = require('../prisma/client');
const { requireRol } = require('../middleware/auth');
const { ah, id, optId, str, num, oneOf, bool, pick, badRequest, conflict, notFound } = require('../lib/http');
const { parseISO, hoyISO, fechaDB, diaSemanaISO } = require('../lib/fechas');
const { getConfig } = require('../lib/config');
const { evaluarAcceso } = require('../lib/socios');

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const INCLUDE_CLASE = {
  actividad: { select: { id: true, nombre: true, color: true } },
  instructor: { select: { id: true, nombre: true, apellido: true } },
};

// ── Actividades ─────────────────────────────────────

router.get('/actividades', ah(async (req, res) => {
  res.json(await prisma.actividad.findMany({ orderBy: [{ activo: 'desc' }, { nombre: 'asc' }] }));
}));

const parsersActividad = {
  nombre: (v) => str(v, 'Nombre', { required: true, max: 60 }),
  descripcion: (v) => str(v, 'Descripción', { max: 300 }),
  color: (v) => (/^#[0-9a-fA-F]{6}$/.test(v || '') ? v : '#FF6B00'),
  activo: bool,
};

router.post('/actividades', requireRol(), ah(async (req, res) => {
  const data = pick(req.body, parsersActividad, { all: true });
  res.status(201).json(await prisma.actividad.create({ data: { ...data, activo: true } }));
}));

router.patch('/actividades/:id', requireRol(), ah(async (req, res) => {
  res.json(await prisma.actividad.update({ where: { id: id(req.params.id) }, data: pick(req.body, parsersActividad) }));
}));

// ── Horario semanal ─────────────────────────────────

// GET /clases — grilla semanal (clases activas)
router.get('/', ah(async (req, res) => {
  res.json(await prisma.clase.findMany({
    where: { activo: true, actividad: { activo: true } },
    include: INCLUDE_CLASE,
    orderBy: [{ diaSemana: 'asc' }, { horaInicio: 'asc' }],
  }));
}));

const parsersClase = {
  actividadId: (v) => id(v, 'Actividad'),
  instructorId: (v) => optId(v, 'Instructor'),
  diaSemana: (v) => num(v, 'Día', { required: true, min: 1, int: true }),
  horaInicio: (v) => {
    if (!HORA.test(v || '')) throw badRequest('Hora inválida (HH:MM)');
    return v;
  },
  duracionMin: (v) => num(v, 'Duración', { required: true, min: 10, int: true }),
  cupo: (v) => num(v, 'Cupo', { required: true, min: 1, int: true }),
  sala: (v) => str(v, 'Sala', { max: 60 }),
};

function validarDia(data) {
  if (data.diaSemana !== undefined && data.diaSemana > 7) throw badRequest('Día inválido');
  return data;
}

router.post('/', requireRol(), ah(async (req, res) => {
  const data = validarDia(pick(req.body, parsersClase, { all: true }));
  res.status(201).json(await prisma.clase.create({ data, include: INCLUDE_CLASE }));
}));

router.patch('/:id', requireRol(), ah(async (req, res) => {
  const data = validarDia(pick(req.body, parsersClase));
  res.json(await prisma.clase.update({ where: { id: id(req.params.id) }, data, include: INCLUDE_CLASE }));
}));

// DELETE /clases/:id — se desactiva para conservar el historial de reservas
router.delete('/:id', requireRol(), ah(async (req, res) => {
  await prisma.clase.update({ where: { id: id(req.params.id) }, data: { activo: false } });
  res.json({ ok: true });
}));

// ── Agenda y reservas ───────────────────────────────

// GET /clases/agenda?fecha=YYYY-MM-DD — clases del día con ocupación
router.get('/agenda', ah(async (req, res) => {
  const fecha = parseISO(req.query.fecha, 'Fecha') || hoyISO();
  const clases = await prisma.clase.findMany({
    where: { activo: true, diaSemana: diaSemanaISO(fecha), actividad: { activo: true } },
    include: INCLUDE_CLASE,
    orderBy: { horaInicio: 'asc' },
  });
  const conteos = await prisma.reserva.groupBy({
    by: ['claseId'],
    where: { fecha: fechaDB(fecha), estado: { not: 'cancelada' }, claseId: { in: clases.map((c) => c.id) } },
    _count: { _all: true },
  });
  const porClase = new Map(conteos.map((c) => [c.claseId, c._count._all]));
  res.json({ fecha, clases: clases.map((c) => ({ ...c, reservados: porClase.get(c.id) || 0 })) });
}));

// GET /clases/:id/reservas?fecha=
router.get('/:id/reservas', ah(async (req, res) => {
  const fecha = parseISO(req.query.fecha, 'Fecha', { required: true });
  res.json(await prisma.reserva.findMany({
    where: { claseId: id(req.params.id), fecha: fechaDB(fecha) },
    include: { socio: { select: { id: true, nombre: true, apellido: true, telefono: true } } },
    orderBy: { createdAt: 'asc' },
  }));
}));

// POST /clases/:id/reservas — body: { socioId, fecha }
router.post('/:id/reservas', ah(async (req, res) => {
  const claseId = id(req.params.id);
  const socioId = id(req.body.socioId, 'Socio');
  const fecha = parseISO(req.body.fecha, 'Fecha', { required: true });
  if (fecha < hoyISO()) throw badRequest('No se puede reservar una fecha pasada');

  const clase = await prisma.clase.findUnique({ where: { id: claseId } });
  if (!clase || !clase.activo) throw notFound('Clase no encontrada');
  if (clase.diaSemana !== diaSemanaISO(fecha)) throw badRequest('La clase no se dicta ese día');

  const acceso = await evaluarAcceso(socioId, await getConfig());
  if (!acceso) throw notFound('Socio no encontrado');
  if (['baja', 'sin_plan'].includes(acceso.membresia.estado) || (acceso.membresia.vence && acceso.membresia.vence < fecha)) {
    throw conflict('El socio no tiene una membresía vigente para esa fecha');
  }

  const reserva = await prisma.$transaction(async (tx) => {
    const ocupados = await tx.reserva.count({
      where: { claseId, fecha: fechaDB(fecha), estado: { not: 'cancelada' } },
    });
    const existente = await tx.reserva.findUnique({
      where: { claseId_socioId_fecha: { claseId, socioId, fecha: fechaDB(fecha) } },
    });
    if (existente && existente.estado !== 'cancelada') throw conflict('El socio ya tiene reservada esta clase');
    if (ocupados >= clase.cupo) throw conflict('La clase no tiene cupo disponible');

    return existente
      ? tx.reserva.update({ where: { id: existente.id }, data: { estado: 'reservada' } })
      : tx.reserva.create({ data: { claseId, socioId, fecha: fechaDB(fecha) } });
  });
  res.status(201).json(reserva);
}));

// PATCH /clases/reservas/:id — body: { estado }
router.patch('/reservas/:id', ah(async (req, res) => {
  const estado = oneOf(req.body.estado, 'Estado', ['reservada', 'asistio', 'ausente', 'cancelada'], { required: true });
  res.json(await prisma.reserva.update({ where: { id: id(req.params.id) }, data: { estado } }));
}));

module.exports = router;
