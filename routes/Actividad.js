const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

const addId = (obj) => ({ ...obj, _id: obj.id });

// Limpieza automática: borrar registros de actividad > 60 días
const MAX_DIAS_HISTORIAL = 60;
let ultimaLimpieza = null;

async function limpiarHistorialAntiguo() {
  // Ejecutar máximo una vez por hora para no sobrecargar
  const ahora = new Date();
  if (ultimaLimpieza && (ahora - ultimaLimpieza) < 3600000) return;
  ultimaLimpieza = ahora;

  try {
    const limite = new Date();
    limite.setDate(limite.getDate() - MAX_DIAS_HISTORIAL);
    const { count } = await prisma.registroActividad.deleteMany({
      where: { createdAt: { lt: limite } },
    });
    if (count > 0) {
      console.log(`[Actividad] Limpieza: ${count} registros de actividad eliminados (> ${MAX_DIAS_HISTORIAL} días)`);
    }
  } catch (err) {
    console.error('[Actividad] Error en limpieza automática:', err.message);
  }
}

// ═══ GET /Actividad — Listar registros de actividad (paginado) ═══
router.get('/', async (req, res) => {
  try {
    // Ejecutar limpieza de fondo (no bloquea la respuesta)
    limpiarHistorialAntiguo().catch(() => {});
    const { dias = 7, usuario, rol, accion, page = 1, limit = 50 } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);
    const take = parseInt(limit);

    const desde = new Date();
    desde.setDate(desde.getDate() - parseInt(dias));
    desde.setHours(0, 0, 0, 0);

    const where = { createdAt: { gte: desde } };
    if (req.tenantId) where.tenantId = req.tenantId;
    if (usuario) where.usuario = { contains: usuario, mode: 'insensitive' };
    if (rol) where.rol = rol;
    if (accion) where.accion = accion;

    const [registros, total] = await Promise.all([
      prisma.registroActividad.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      prisma.registroActividad.count({ where }),
    ]);

    res.json({
      registros: registros.map(addId),
      total,
      page: parseInt(page),
      pages: Math.ceil(total / take),
    });
  } catch (err) {
    console.error('Error al obtener actividad:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═══ GET /Actividad/resumen — Resumen de actividad por usuario ═══
router.get('/resumen', async (req, res) => {
  try {
    const { dias = 7 } = req.query;
    const desde = new Date();
    desde.setDate(desde.getDate() - parseInt(dias));
    desde.setHours(0, 0, 0, 0);

    const registros = await prisma.registroActividad.findMany({
      where: { createdAt: { gte: desde }, ...(req.tenantId ? { tenantId: req.tenantId } : {}) },
    });

    // Agrupar por usuario
    const porUsuario = {};
    registros.forEach(r => {
      const key = r.usuario || 'desconocido';
      if (!porUsuario[key]) {
        porUsuario[key] = { usuario: key, rol: r.rol, acciones: 0, porTipo: {} };
      }
      porUsuario[key].acciones++;
      porUsuario[key].porTipo[r.accion] = (porUsuario[key].porTipo[r.accion] || 0) + 1;
    });

    // Agrupar por tipo de acción
    const porAccion = {};
    registros.forEach(r => {
      porAccion[r.accion] = (porAccion[r.accion] || 0) + 1;
    });

    // Agrupar por día
    const porDia = {};
    registros.forEach(r => {
      const dia = r.createdAt.toISOString().slice(0, 10);
      porDia[dia] = (porDia[dia] || 0) + 1;
    });

    res.json({
      totalRegistros: registros.length,
      porUsuario: Object.values(porUsuario).sort((a, b) => b.acciones - a.acciones),
      porAccion,
      porDia,
    });
  } catch (err) {
    console.error('Error al obtener resumen:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═══ POST /Actividad — Registrar una actividad ═══
router.post('/', async (req, res) => {
  try {
    const { accion, detalle, usuario, rol, metadata } = req.body;
    if (!accion) return res.status(400).json({ error: 'accion es requerido' });

    const registro = await prisma.registroActividad.create({
      data: {
        accion,
        detalle: detalle || null,
        usuario: usuario || null,
        rol: rol || null,
        ip: req.ip || null,
        metadata: metadata ? (typeof metadata === 'string' ? metadata : JSON.stringify(metadata)) : null,
        ...(req.tenantId ? { tenantId: req.tenantId } : {}),
      },
    });
    res.status(201).json(addId(registro));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
