const router = require('express').Router();
const prisma = require('../prisma/client');
const { requireRol } = require('../middleware/auth');
const { ah, id, str, num, bool, pick } = require('../lib/http');
const { hoyDB } = require('../lib/fechas');

// GET /planes — con la cantidad de socios con membresía vigente en cada plan
router.get('/', ah(async (req, res) => {
  const hoy = hoyDB();
  const [planes, vigentes] = await Promise.all([
    prisma.plan.findMany({ orderBy: [{ activo: 'desc' }, { precio: 'asc' }] }),
    prisma.membresia.groupBy({
      by: ['planId'],
      where: { estado: 'activa', fechaInicio: { lte: hoy }, fechaFin: { gte: hoy } },
      _count: { _all: true },
    }),
  ]);
  const porPlan = new Map(vigentes.map((v) => [v.planId, v._count._all]));
  res.json(planes.map((p) => ({ ...p, sociosVigentes: porPlan.get(p.id) || 0 })));
}));

const parsers = {
  nombre: (v) => str(v, 'Nombre', { required: true, max: 80 }),
  descripcion: (v) => str(v, 'Descripción', { max: 300 }),
  precio: (v) => num(v, 'Precio', { required: true }),
  duracionDias: (v) => num(v, 'Duración', { required: true, min: 1, int: true }),
  accesosSemana: (v) => num(v, 'Ingresos por semana', { min: 1, int: true }),
  activo: bool,
};

router.post('/', requireRol(), ah(async (req, res) => {
  const data = pick(req.body, parsers, { all: true });
  res.status(201).json(await prisma.plan.create({ data: { ...data, activo: true } }));
}));

router.patch('/:id', requireRol(), ah(async (req, res) => {
  res.json(await prisma.plan.update({ where: { id: id(req.params.id) }, data: pick(req.body, parsers) }));
}));

module.exports = router;
