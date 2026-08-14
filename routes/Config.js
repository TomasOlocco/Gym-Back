const express = require('express');
const router = express.Router();
const tenantConfig = require('../tenant.config');
const prisma = require('../prisma/client');

// Colores por defecto para gym
const GYM_COLORS = {
  primary:   '#FF6B00',
  secondary: '#302B63',
  dark:      '#CC5500',
  light:     '#FFF0E6',
  contrast:  '#FFFFFF',
};

// Mapeo de colores/rubro del modelo Tenant (DB) al formato que espera el frontend
function tenantDbToConfig(tenant) {
  const c = tenant.colores || {};
  return {
    businessName:       tenant.nombre,
    businessShortName:  tenant.nombre,
    businessSlogan:     '',
    logoUrl:            tenant.logoUrl || '/logo.png',
    faviconUrl:         '/favicon.ico',
    primaryColor:       c.primary   || GYM_COLORS.primary,
    primaryDark:        c.dark      || GYM_COLORS.dark,
    primaryLight:       c.light     || GYM_COLORS.light,
    primaryContrast:    c.contrast  || GYM_COLORS.contrast,
    secondaryColor:     c.secondary || GYM_COLORS.secondary,
    currency:    'ARS',
    currencySymbol: '$',
    locale:      'es-AR',
    rubro:       tenant.rubro || 'gym',
    tenantId:    tenant.id,
    features: {
      mercadoPago:  true,
      barcode:      true,
      suppliers:    false,
      installments: true,
      // Facturación desactivada por defecto; activar con FEATURE_FACTURACION=true en .env
      facturacion:  process.env.FEATURE_FACTURACION === 'true',
    },
  };
}

// GET /Config — Devuelve configuración del tenant
// Si viene x-tenant-id (header puesto por el frontend), lee de la DB.
// Si no, usa el .env (modo single-tenant / desarrollo local).
router.get('/', async (req, res) => {
  try {
    if (req.tenantId) {
      const tenant = await prisma.tenant.findUnique({ where: { id: req.tenantId } });
      if (!tenant || !tenant.activo) {
        return res.status(403).json({ error: 'Tenant no encontrado o inactivo' });
      }
      return res.json(tenantDbToConfig(tenant));
    }
    // Fallback: modo .env (desarrollo / deploy single-tenant)
    res.json(tenantConfig);
  } catch (err) {
    console.error('Error en GET /Config:', err);
    res.status(500).json({ error: 'Error al obtener configuración' });
  }
});

module.exports = router;
