const router = require('express').Router();
const prisma = require('../prisma/client');
const { requireRol } = require('../middleware/auth');
const { ah, id, str, num, oneOf, badRequest, notFound } = require('../lib/http');
const { parseFechaDB, hoyDB } = require('../lib/fechas');

const NIVELES = ['principiante', 'intermedio', 'avanzado'];
const INCLUDE_DETALLE = {
  autor: { select: { nombre: true, apellido: true } },
  ejercicios: {
    orderBy: [{ dia: 'asc' }, { orden: 'asc' }],
    include: { ejercicio: { select: { id: true, nombre: true, grupoMuscular: true, equipo: { select: { nombre: true } } } } },
  },
};

// GET /rutinas
router.get('/', ah(async (req, res) => {
  const rutinas = await prisma.rutina.findMany({
    where: { activo: true },
    orderBy: { nombre: 'asc' },
    include: {
      autor: { select: { nombre: true } },
      ejercicios: { select: { dia: true } },
      _count: { select: { asignaciones: { where: { activa: true } } } },
    },
  });
  res.json(rutinas.map(({ ejercicios, _count, ...r }) => ({
    ...r,
    cantidadEjercicios: ejercicios.length,
    dias: new Set(ejercicios.map((e) => e.dia)).size,
    sociosAsignados: _count.asignaciones,
  })));
}));

// GET /rutinas/:id — detalle con ejercicios y socios asignados
router.get('/:id', ah(async (req, res) => {
  const rutina = await prisma.rutina.findUnique({
    where: { id: id(req.params.id) },
    include: {
      ...INCLUDE_DETALLE,
      asignaciones: {
        where: { activa: true },
        include: { socio: { select: { id: true, nombre: true, apellido: true } } },
      },
    },
  });
  if (!rutina) throw notFound('Rutina no encontrada');
  res.json(rutina);
}));

function parseRutina(body) {
  const ejercicios = Array.isArray(body.ejercicios) ? body.ejercicios : [];
  if (ejercicios.length > 120) throw badRequest('Demasiados ejercicios en la rutina');
  return {
    datos: {
      nombre: str(body.nombre, 'Nombre', { required: true, max: 80 }),
      objetivo: str(body.objetivo, 'Objetivo', { max: 120 }),
      nivel: oneOf(body.nivel, 'Nivel', NIVELES),
      descripcion: str(body.descripcion, 'Descripción', { max: 1000 }),
    },
    ejercicios: ejercicios.map((e, i) => ({
      ejercicioId: id(e.ejercicioId, 'Ejercicio'),
      dia: num(e.dia, 'Día', { min: 1, int: true }) || 1,
      orden: i,
      series: num(e.series, 'Series', { min: 1, int: true }) || 3,
      repeticiones: str(e.repeticiones, 'Repeticiones', { max: 20 }) || '10',
      peso: str(e.peso, 'Peso', { max: 20 }),
      descansoSeg: num(e.descansoSeg, 'Descanso', { int: true }),
      notas: str(e.notas, 'Notas', { max: 200 }),
    })),
  };
}

router.post('/', requireRol('instructor'), ah(async (req, res) => {
  const { datos, ejercicios } = parseRutina(req.body);
  const rutina = await prisma.rutina.create({
    data: { ...datos, autorId: req.user.id, ejercicios: { create: ejercicios } },
    include: INCLUDE_DETALLE,
  });
  res.status(201).json(rutina);
}));

// PUT /rutinas/:id — reemplaza datos y ejercicios
router.put('/:id', requireRol('instructor'), ah(async (req, res) => {
  const rutinaId = id(req.params.id);
  const { datos, ejercicios } = parseRutina(req.body);
  const rutina = await prisma.$transaction(async (tx) => {
    await tx.rutinaEjercicio.deleteMany({ where: { rutinaId } });
    return tx.rutina.update({
      where: { id: rutinaId },
      data: { ...datos, ejercicios: { create: ejercicios } },
      include: INCLUDE_DETALLE,
    });
  });
  res.json(rutina);
}));

// DELETE /rutinas/:id — archiva la rutina y finaliza sus asignaciones
router.delete('/:id', requireRol('instructor'), ah(async (req, res) => {
  const rutinaId = id(req.params.id);
  await prisma.$transaction([
    prisma.rutina.update({ where: { id: rutinaId }, data: { activo: false } }),
    prisma.socioRutina.updateMany({ where: { rutinaId, activa: true }, data: { activa: false, fechaFin: hoyDB() } }),
  ]);
  res.json({ ok: true });
}));

// POST /rutinas/:id/duplicar
router.post('/:id/duplicar', requireRol('instructor'), ah(async (req, res) => {
  const original = await prisma.rutina.findUnique({ where: { id: id(req.params.id) }, include: { ejercicios: true } });
  if (!original) throw notFound('Rutina no encontrada');
  const copia = await prisma.rutina.create({
    data: {
      nombre: `${original.nombre} (copia)`.slice(0, 80),
      objetivo: original.objetivo,
      nivel: original.nivel,
      descripcion: original.descripcion,
      autorId: req.user.id,
      ejercicios: {
        create: original.ejercicios.map(({ id: _id, rutinaId: _r, ...e }) => e),
      },
    },
  });
  res.status(201).json(copia);
}));

// POST /rutinas/:id/asignar — body: { socioId, fechaInicio?, notas? }
// Reemplaza la rutina activa que tuviera el socio.
router.post('/:id/asignar', requireRol('instructor'), ah(async (req, res) => {
  const rutinaId = id(req.params.id);
  const socioId = id(req.body.socioId, 'Socio');
  const fechaInicio = parseFechaDB(req.body.fechaInicio, 'Fecha de inicio') || hoyDB();

  const asignacion = await prisma.$transaction(async (tx) => {
    await tx.socioRutina.updateMany({
      where: { socioId, activa: true },
      data: { activa: false, fechaFin: hoyDB() },
    });
    return tx.socioRutina.create({
      data: { socioId, rutinaId, fechaInicio, notas: str(req.body.notas, 'Notas', { max: 300 }) },
    });
  });
  res.status(201).json(asignacion);
}));

// POST /rutinas/asignaciones/:id/finalizar
router.post('/asignaciones/:id/finalizar', requireRol('instructor'), ah(async (req, res) => {
  res.json(await prisma.socioRutina.update({
    where: { id: id(req.params.id) },
    data: { activa: false, fechaFin: hoyDB() },
  }));
}));

module.exports = router;
