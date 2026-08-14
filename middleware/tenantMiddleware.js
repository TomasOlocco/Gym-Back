const prisma = require('../prisma/client');

/**
 * Middleware que extrae el tenantId del header x-tenant-id
 * y lo inyecta en req.tenantId.
 * Si no hay header, permite pasar (modo single-tenant / migración).
 */
async function tenantMiddleware(req, res, next) {
  const headerTenant = req.headers['x-tenant-id'];

  if (!headerTenant) {
    // Sin header → modo compatibilidad (single-tenant)
    req.tenantId = null;
    req.sucursalId = null;
    return next();
  }

  const tenantId = parseInt(headerTenant, 10);
  if (isNaN(tenantId)) {
    return res.status(400).json({ error: 'x-tenant-id inválido' });
  }

  try {
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant || !tenant.activo) {
      return res.status(403).json({ error: 'Tenant no encontrado o inactivo' });
    }

    req.tenantId = tenantId;
    req.tenant = tenant;

    // Leer sucursal (opcional)
    const headerSucursal = req.headers['x-sucursal-id'];
    if (headerSucursal) {
      const sucursalId = parseInt(headerSucursal, 10);
      req.sucursalId = isNaN(sucursalId) ? null : sucursalId;
    } else {
      req.sucursalId = null;
    }

    next();
  } catch (err) {
    console.error('Error en tenantMiddleware:', err);
    res.status(500).json({ error: 'Error al verificar tenant' });
  }
}

module.exports = tenantMiddleware;
