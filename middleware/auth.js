const jwt = require('../lib/jwt');
const prisma = require('../prisma/client');

/** Verifica el token Bearer y carga el usuario en req.user. */
async function authenticate(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Sesión no iniciada' });
    }

    const payload = jwt.verify(header.slice(7));
    if (!payload) return res.status(401).json({ error: 'Sesión expirada, volvé a ingresar' });

    const usuario = await prisma.usuario.findUnique({ where: { id: payload.id } });
    if (!usuario || !usuario.activo) {
      return res.status(401).json({ error: 'Usuario inexistente o inactivo' });
    }

    req.user = usuario;
    next();
  } catch (err) {
    next(err);
  }
}

/** Restringe la ruta a ciertos roles. El admin siempre tiene acceso. */
const requireRol = (...roles) => (req, res, next) => {
  if (req.user.rol === 'admin' || roles.includes(req.user.rol)) return next();
  res.status(403).json({ error: 'No tenés permisos para esta acción' });
};

module.exports = { authenticate, requireRol };
