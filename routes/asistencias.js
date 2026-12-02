const router = require('express').Router();
const prisma = require('../prisma/client');
const { requireRol } = require('../middleware/auth');
const { ah, id, bool, conflict, notFound, str } = require('../lib/http');
const { parseISO, rangoLocal, hoyISO, hoyDB } = require('../lib/fechas');
const { getConfig } = require('../lib/config');
const { evaluarAcceso } = require('../lib/socios');

// GET /asistencias?fecha=YYYY-MM-DD — ingresos del día (por defecto hoy)
router.get('/', ah(async (req, res) => {
  const fecha = parseISO(req.query.fecha, 'Fecha') || hoyISO();
  const asistencias = await prisma.asistencia.findMany({
    where: { fecha: rangoLocal(fecha) },
    orderBy: { fecha: 'desc' },
    include: {
      socio: { select: { id: true, nombre: true, apellido: true, dni: true } },
      usuario: { select: { nombre: true } },
    },
  });
  res.json({ fecha, asistencias });
}));

/**
 * POST /asistencias — registra el ingreso (check-in) de un socio.
 * body: { socioId } o { dni }, forzar?: boolean (permite el ingreso aunque haya motivos de bloqueo)
 */
router.post('/', ah(async (req, res) => {
  let socioId = req.body.socioId ? id(req.body.socioId, 'Socio') : null;
  if (!socioId) {
    const dni = str(req.body.dni, 'DNI', { required: true, max: 20 }).replace(/\D/g, '');
    const socio = await prisma.socio.findUnique({ where: { dni }, select: { id: true } });
    if (!socio) throw notFound(`No hay ningún socio con DNI ${dni}`);
    socioId = socio.id;
  }

  const evaluacion = await evaluarAcceso(socioId, await getConfig(), { verFinanzas: req.user.rol !== 'instructor' });
  if (!evaluacion) throw notFound('Socio no encontrado');

  if (evaluacion.ingresoHoy) {
    return res.json({ ...evaluacion, asistencia: evaluacion.ingresoHoy, duplicado: true });
  }
  if (!evaluacion.permitido && !bool(req.body.forzar)) {
    throw conflict('Ingreso no permitido', { evaluacion });
  }

  const asistencia = await prisma.$transaction(async (tx) => {
    const creada = await tx.asistencia.create({ data: { socioId, usuarioId: req.user.id } });
    // Las reservas de clases de hoy quedan marcadas como asistidas.
    await tx.reserva.updateMany({
      where: { socioId, fecha: hoyDB(), estado: 'reservada' },
      data: { estado: 'asistio' },
    });
    return creada;
  });

  res.status(201).json({ ...evaluacion, asistencia, duplicado: false, forzado: !evaluacion.permitido });
}));

// DELETE /asistencias/:id — deshacer un ingreso cargado por error
router.delete('/:id', requireRol('recepcion'), ah(async (req, res) => {
  await prisma.asistencia.delete({ where: { id: id(req.params.id) } });
  res.json({ ok: true });
}));

module.exports = router;
