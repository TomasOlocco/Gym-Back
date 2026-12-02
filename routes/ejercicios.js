const router = require('express').Router();
const prisma = require('../prisma/client');
const { requireRol } = require('../middleware/auth');
const { ah, id, optId, str, bool, pick } = require('../lib/http');

// GET /ejercicios — biblioteca de ejercicios activos
router.get('/', ah(async (req, res) => {
  res.json(await prisma.ejercicio.findMany({
    where: { activo: true },
    include: { equipo: { select: { id: true, nombre: true, estado: true } } },
    orderBy: [{ grupoMuscular: 'asc' }, { nombre: 'asc' }],
  }));
}));

const parsers = {
  nombre: (v) => str(v, 'Nombre', { required: true, max: 80 }),
  grupoMuscular: (v) => str(v, 'Grupo muscular', { required: true, max: 40 }),
  equipoId: (v) => optId(v, 'Equipo'),
  descripcion: (v) => str(v, 'Descripción', { max: 1000 }),
  videoUrl: (v) => {
    const url = str(v, 'Video', { max: 300 });
    return url && /^https?:\/\//.test(url) ? url : null;
  },
  activo: bool,
};

router.post('/', requireRol('instructor'), ah(async (req, res) => {
  const data = pick(req.body, parsers, { all: true });
  res.status(201).json(await prisma.ejercicio.create({ data: { ...data, activo: true } }));
}));

router.patch('/:id', requireRol('instructor'), ah(async (req, res) => {
  res.json(await prisma.ejercicio.update({ where: { id: id(req.params.id) }, data: pick(req.body, parsers) }));
}));

module.exports = router;
