const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const prisma = require('../prisma/client');
const jwt = require('../services/jwt');
const { authenticate } = require('../middleware/auth');

// Máximo 10 intentos por IP en una ventana de 15 minutos.
const _authRlMap = new Map();
const AUTH_RL_WINDOW = 15 * 60_000;
const AUTH_RL_MAX    = 10;

function checkAuthRateLimit(ip) {
  const now = Date.now();
  const entry = _authRlMap.get(ip);
  if (!entry || now > entry.resetAt) {
    _authRlMap.set(ip, { count: 1, resetAt: now + AUTH_RL_WINDOW });
    return { allowed: true };
  }
  entry.count++;
  if (entry.count > AUTH_RL_MAX) {
    const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
    return { allowed: false, retryAfter };
  }
  return { allowed: true };
}

setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of _authRlMap) {
    if (now > entry.resetAt) _authRlMap.delete(ip);
  }
}, 30 * 60_000);

// POST /Auth/login — Iniciar sesión con email y contraseña
router.post('/login', async (req, res) => {
  try {
    const ip = req.ip || req.connection?.remoteAddress || 'unknown';
    const rl = checkAuthRateLimit(ip);
    if (!rl.allowed) {
      return res.status(429).json({
        ok: false,
        error: `Demasiados intentos. Intentá nuevamente en ${Math.ceil(rl.retryAfter / 60)} minutos.`,
      });
    }

    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ ok: false, error: 'Email y contraseña requeridos' });
    }

    const tid = req.tenantId || null;

    // Buscar empleado por email y tenant
    const empleado = await prisma.empleado.findFirst({
      where: { 
        email: email.toLowerCase(),
        tenantId: tid,
        activo: true
      }
    });

    if (!empleado || !empleado.password) {
      return res.status(401).json({ ok: false, error: 'Credenciales inválidas' });
    }

    const passwordValida = await bcrypt.compare(password, empleado.password);
    if (!passwordValida) {
      return res.status(401).json({ ok: false, error: 'Credenciales inválidas' });
    }

    // Generar token JWT
    const token = jwt.sign({
      id: empleado.id,
      tenantId: empleado.tenantId,
      rol: empleado.rol
    });

    let rubro = null;
    let plan = null;
    if (tid) {
      const tenant = await prisma.tenant.findUnique({ where: { id: tid }, select: { rubro: true, plan: true } });
      rubro = tenant?.rubro || null;
      plan = tenant?.plan || null;
    }

    return res.json({ 
      ok: true, 
      token,
      user: {
        id: empleado.id,
        nombre: empleado.nombre,
        email: empleado.email,
        rol: empleado.rol
      },
      tenantId: tid, 
      rubro,
      plan
    });
  } catch (err) {
    console.error('Error en login:', err);
    res.status(500).json({ ok: false, error: 'Error interno' });
  }
});

// POST /Auth/dev-login — Login automático para desarrollo
router.post('/dev-login', async (req, res) => {
  if (process.env.NODE_ENV === 'production') {
    return res.status(403).json({ ok: false, error: 'Ruta solo disponible en desarrollo' });
  }
  
  try {
    let tid = req.tenantId || null;
    let admin = await prisma.empleado.findFirst({
      where: { tenantId: tid, rol: 'admin', activo: true }
    });
    
    if (!admin) {
      if (!tid) {
        let tenant = await prisma.tenant.findFirst();
        if (!tenant) {
           tenant = await prisma.tenant.create({ data: { nombre: 'Dev Gym', rubro: 'gym' } });
        }
        tid = tenant.id;
      }
      
      admin = await prisma.empleado.create({
        data: {
          nombre: 'Admin Dev',
          email: 'admin@dev.com',
          rol: 'admin',
          activo: true,
          tenantId: tid
        }
      });
    }
    
    const token = jwt.sign({
      id: admin.id,
      tenantId: admin.tenantId,
      rol: admin.rol
    });

    let rubro = null;
    let plan = null;
    if (tid) {
      const tenant = await prisma.tenant.findUnique({ where: { id: tid }, select: { rubro: true, plan: true } });
      rubro = tenant?.rubro || null;
      plan = tenant?.plan || null;
    }

    return res.json({ 
      ok: true, 
      token,
      user: {
        id: admin.id,
        nombre: admin.nombre,
        email: admin.email,
        rol: admin.rol
      },
      tenantId: tid, 
      rubro,
      plan
    });
  } catch (err) {
    console.error('Error en dev-login:', err);
    res.status(500).json({ ok: false, error: 'Error interno' });
  }
});

// GET /Auth/me — Obtener usuario actual
router.get('/me', authenticate, async (req, res) => {
  try {
    res.json({
      ok: true,
      user: {
        id: req.user.id,
        nombre: req.user.nombre,
        email: req.user.email,
        rol: req.user.rol
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Error interno' });
  }
});

// GET /Auth/config — Estado de configuración (para retrocompatibilidad)
router.get('/config', async (req, res) => {
  try {
    const tid = req.tenantId || null;
    // Verificamos si hay al menos un admin registrado
    const adminCount = await prisma.empleado.count({
      where: { tenantId: tid, rol: 'admin', email: { not: null }, password: { not: null } }
    });
    
    res.json({
      hayAdmins: adminCount > 0,
      requiereConfiguracion: adminCount === 0
    });
  } catch (err) {
    res.status(500).json({ error: 'Error interno' });
  }
});

module.exports = router;
