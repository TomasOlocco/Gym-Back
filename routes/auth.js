const router = require('express').Router();
const bcrypt = require('bcryptjs');
const prisma = require('../prisma/client');
const jwt = require('../lib/jwt');
const { authenticate } = require('../middleware/auth');
const { ah, str, badRequest, HttpError } = require('../lib/http');

// Rate limit simple en memoria: 10 intentos fallidos por IP cada 15 minutos.
const intentos = new Map();
const VENTANA_MS = 15 * 60_000;
const MAX_INTENTOS = 10;

function verificarRateLimit(ip) {
  const ahora = Date.now();
  const e = intentos.get(ip);
  if (e && ahora < e.resetAt && e.count >= MAX_INTENTOS) {
    const min = Math.ceil((e.resetAt - ahora) / 60_000);
    throw new HttpError(429, `Demasiados intentos. Probá de nuevo en ${min} minuto(s).`);
  }
}

function registrarFallo(ip) {
  const ahora = Date.now();
  const e = intentos.get(ip);
  if (!e || ahora >= e.resetAt) intentos.set(ip, { count: 1, resetAt: ahora + VENTANA_MS });
  else e.count += 1;
}

const usuarioPublico = (u) => ({ id: u.id, nombre: u.nombre, apellido: u.apellido, email: u.email, rol: u.rol });

// POST /auth/login
router.post('/login', ah(async (req, res) => {
  const ip = req.ip || 'desconocida';
  verificarRateLimit(ip);

  const email = str(req.body.email, 'Email', { required: true })?.toLowerCase();
  const password = str(req.body.password, 'Contraseña', { required: true });

  const usuario = await prisma.usuario.findUnique({ where: { email } });
  const ok = usuario && usuario.activo && (await bcrypt.compare(password, usuario.password));
  if (!ok) {
    registrarFallo(ip);
    throw new HttpError(401, 'Email o contraseña incorrectos');
  }
  intentos.delete(ip);

  const token = jwt.sign({ id: usuario.id, rol: usuario.rol });
  res.json({ token, user: usuarioPublico(usuario) });
}));

// GET /auth/me
router.get('/me', authenticate, (req, res) => res.json({ user: usuarioPublico(req.user) }));

// PATCH /auth/password — cambio de contraseña propia
router.patch('/password', authenticate, ah(async (req, res) => {
  const actual = str(req.body.actual, 'Contraseña actual', { required: true });
  const nueva = str(req.body.nueva, 'Contraseña nueva', { required: true, max: 100 });
  if (nueva.length < 6) throw badRequest('La contraseña nueva debe tener al menos 6 caracteres');
  if (!(await bcrypt.compare(actual, req.user.password))) throw badRequest('La contraseña actual no es correcta');

  await prisma.usuario.update({ where: { id: req.user.id }, data: { password: await bcrypt.hash(nueva, 10) } });
  res.json({ ok: true });
}));

module.exports = router;
