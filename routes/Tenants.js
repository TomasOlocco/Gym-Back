const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

// ================================================================
// POST /Tenants/registro
// Crea un nuevo tenant (negocio) con rubro gym.
// Body: { nombre, adminEmail, adminPassword, adminNombre?, primaryColor?, logoUrl? }
// Returns: { ok, tenantId, nombre, rubro }
// ================================================================
router.post('/registro', async (req, res) => {
  try {
    const { nombre, primaryColor, secondaryColor, logoUrl, adminEmail, adminPassword, adminNombre } = req.body;

    if (!nombre || !nombre.trim()) {
      return res.status(400).json({ error: 'El nombre del negocio es requerido' });
    }

    if (!adminEmail || !adminPassword) {
      return res.status(400).json({ error: 'Email y contraseña del administrador son requeridos' });
    }

    // Rubro fijo: gym
    const rubro = 'gym';

    // Colores por defecto para gym: naranja energético + azul profundo
    const coloresDefecto = {
      primary:  '#FF6B00',
      secondary: '#302B63',
      dark:     '#CC5500',
      light:    '#FFF0E6',
      contrast: '#FFFFFF',
    };

    const colores = {
      primary:   primaryColor   || coloresDefecto.primary,
      secondary: secondaryColor || coloresDefecto.secondary,
      dark:      coloresDefecto.dark,
      light:     coloresDefecto.light,
      contrast:  coloresDefecto.contrast,
    };

    const bcrypt = require('bcryptjs');
    const hashedPassword = await bcrypt.hash(adminPassword, 10);

    const tenant = await prisma.tenant.create({
      data: {
        nombre: nombre.trim(),
        rubro,
        colores,
        logoUrl: logoUrl || null,
        activo: true,
        empleados: {
          create: {
            nombre: adminNombre || 'Administrador',
            email: adminEmail.toLowerCase(),
            password: hashedPassword,
            rol: 'admin',
            activo: true
          }
        }
      },
    });

    res.status(201).json({
      ok: true,
      tenantId: tenant.id,
      nombre: tenant.nombre,
      rubro: tenant.rubro,
      colores,
    });
  } catch (err) {
    console.error('Error al crear tenant:', err);
    if (err.code === 'P2002') {
       return res.status(400).json({ error: 'El email ya está registrado' });
    }
    res.status(500).json({ error: 'Error interno al crear el gimnasio' });
  }
});

// ================================================================
// GET /Tenants/:id
// Obtiene los datos de un tenant por ID (para verificación / debug)
// ================================================================
router.get('/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ error: 'ID inválido' });

    const tenant = await prisma.tenant.findUnique({ where: { id } });
    if (!tenant || !tenant.activo) {
      return res.status(404).json({ error: 'Tenant no encontrado' });
    }

    const colores = tenant.colores || {};
    res.json({
      tenantId: tenant.id,
      nombre: tenant.nombre,
      rubro: tenant.rubro,
      plan: tenant.plan,
      colores,
      logoUrl: tenant.logoUrl,
      onboardingCompletado: tenant.onboardingCompletado,
    });
  } catch (err) {
    console.error('Error al obtener tenant:', err);
    res.status(500).json({ error: 'Error interno' });
  }
});

module.exports = router;
