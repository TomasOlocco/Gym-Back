const router = require('express').Router();
const bcrypt = require('bcryptjs');
const prisma = require('../prisma/client');
const { requireRol } = require('../middleware/auth');
const { ah, id, str, oneOf, bool, pick, badRequest } = require('../lib/http');

const ROLES = ['admin', 'recepcion', 'instructor'];
const SELECT = { id: true, nombre: true, apellido: true, email: true, rol: true, telefono: true, activo: true, createdAt: true };

// GET /usuarios/instructores — lista liviana para selects (cualquier usuario logueado)
router.get('/instructores', ah(async (req, res) => {
  const lista = await prisma.usuario.findMany({
    where: { activo: true, rol: { in: ['instructor', 'admin'] } },
    select: { id: true, nombre: true, apellido: true, rol: true },
    orderBy: { nombre: 'asc' },
  });
  res.json(lista);
}));

router.use(requireRol()); // el resto es sólo admin

router.get('/', ah(async (req, res) => {
  res.json(await prisma.usuario.findMany({ select: SELECT, orderBy: [{ activo: 'desc' }, { nombre: 'asc' }] }));
}));

const parsers = {
  nombre: (v) => str(v, 'Nombre', { required: true, max: 80 }),
  apellido: (v) => str(v, 'Apellido', { max: 80 }),
  email: (v) => str(v, 'Email', { required: true, max: 120 }).toLowerCase(),
  rol: (v) => oneOf(v, 'Rol', ROLES, { required: true }),
  telefono: (v) => str(v, 'Teléfono', { max: 40 }),
  activo: bool,
};

function validarPassword(pw) {
  const p = str(pw, 'Contraseña', { max: 100 });
  if (p && p.length < 6) throw badRequest('La contraseña debe tener al menos 6 caracteres');
  return p;
}

router.post('/', ah(async (req, res) => {
  const data = pick(req.body, parsers, { all: true });
  const password = validarPassword(req.body.password);
  if (!password) throw badRequest('La contraseña es obligatoria');
  const usuario = await prisma.usuario.create({
    data: { ...data, activo: true, password: await bcrypt.hash(password, 10) },
    select: SELECT,
  });
  res.status(201).json(usuario);
}));

router.patch('/:id', ah(async (req, res) => {
  const usuarioId = id(req.params.id);
  const data = pick(req.body, parsers);
  if (usuarioId === req.user.id && (data.activo === false || (data.rol && data.rol !== 'admin'))) {
    throw badRequest('No podés desactivarte ni quitarte el rol de admin a vos mismo');
  }
  const password = validarPassword(req.body.password);
  if (password) data.password = await bcrypt.hash(password, 10);
  res.json(await prisma.usuario.update({ where: { id: usuarioId }, data, select: SELECT }));
}));

module.exports = router;
