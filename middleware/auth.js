const jwt = require('../services/jwt');
const prisma = require('../prisma/client');

async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Token no proporcionado' });
    }

    const token = authHeader.split(' ')[1];
    const payload = jwt.verify(token);

    if (!payload) {
      return res.status(401).json({ error: 'Token inválido o expirado' });
    }

    const { id, tenantId } = payload;
    
    // Si la ruta espera tenantId, verificar que coincida
    if (req.tenantId && req.tenantId !== tenantId) {
      return res.status(403).json({ error: 'Token no pertenece a este tenant' });
    }

    const empleado = await prisma.empleado.findUnique({ where: { id } });
    if (!empleado || !empleado.activo) {
      return res.status(401).json({ error: 'Usuario no encontrado o inactivo' });
    }

    req.user = empleado;
    next();
  } catch (err) {
    res.status(500).json({ error: 'Error de autenticación' });
  }
}

function requireAdmin(req, res, next) {
  if (req.user && req.user.rol === 'admin') {
    next();
  } else {
    res.status(403).json({ error: 'Acceso denegado, se requiere rol admin' });
  }
}

module.exports = { authenticate, requireAdmin };
