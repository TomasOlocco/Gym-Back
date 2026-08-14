const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

// ═══════════════════════════════════════════
// GET /Tareas — tareas del día (o por fecha)
// ═══════════════════════════════════════════
router.get('/', async (req, res) => {
  try {
    const { fecha, todas } = req.query;

    // Por defecto muestra las de hoy
    let where = {};

    if (todas === 'true') {
      // No filtrar por fecha — para historial
    } else {
      const dia = fecha ? new Date(fecha) : new Date();
      const inicio = new Date(dia);
      inicio.setHours(0, 0, 0, 0);
      const fin = new Date(dia);
      fin.setHours(23, 59, 59, 999);

      where.fecha = { gte: inicio, lte: fin };
    }

    const tareas = await prisma.tarea.findMany({
      where,
      orderBy: [
        { completada: 'asc' },
        { prioridad: 'asc' },  // alta primero (a < n < b)
        { createdAt: 'desc' },
      ],
    });

    res.json(tareas);
  } catch (error) {
    console.error('Error al obtener tareas:', error);
    res.status(500).json({ error: 'Error al obtener tareas' });
  }
});

// ═══════════════════════════════════════════
// GET /Tareas/resumen — progreso del día
// ═══════════════════════════════════════════
router.get('/resumen', async (req, res) => {
  try {
    const { fecha } = req.query;
    const dia = fecha ? new Date(fecha) : new Date();
    const inicio = new Date(dia);
    inicio.setHours(0, 0, 0, 0);
    const fin = new Date(dia);
    fin.setHours(23, 59, 59, 999);

    const where = { fecha: { gte: inicio, lte: fin } };

    const total = await prisma.tarea.count({ where });
    const completadas = await prisma.tarea.count({ where: { ...where, completada: true } });
    const pendientes = total - completadas;
    const porcentaje = total > 0 ? Math.round((completadas / total) * 100) : 0;

    // Por prioridad
    const alta = await prisma.tarea.count({ where: { ...where, prioridad: 'alta', completada: false } });

    res.json({ total, completadas, pendientes, porcentaje, altaPrioridadPendientes: alta });
  } catch (error) {
    console.error('Error al obtener resumen:', error);
    res.status(500).json({ error: 'Error al obtener resumen de tareas' });
  }
});

// ═══════════════════════════════════════════
// POST /Tareas — crear tarea
// ═══════════════════════════════════════════
router.post('/', async (req, res) => {
  try {
    const { titulo, descripcion, prioridad, fecha, creadaPor, asignadaA } = req.body;

    if (!titulo || !titulo.trim()) {
      return res.status(400).json({ error: 'El título es obligatorio' });
    }

    // Si viene fecha, usarla; sino hoy a las 00:00
    let fechaTarea;
    if (fecha) {
      fechaTarea = new Date(fecha);
    } else {
      fechaTarea = new Date();
    }
    fechaTarea.setHours(12, 0, 0, 0); // Normalizar a mediodía para evitar problemas de timezone

    const tarea = await prisma.tarea.create({
      data: {
        titulo: titulo.trim(),
        descripcion: descripcion?.trim() || null,
        prioridad: prioridad || 'normal',
        fecha: fechaTarea,
        creadaPor: creadaPor || null,
        asignadaA: asignadaA || null,
      },
    });

    res.status(201).json(tarea);
  } catch (error) {
    console.error('Error al crear tarea:', error);
    res.status(500).json({ error: 'Error al crear tarea' });
  }
});

// ═══════════════════════════════════════════
// PUT /Tareas/:id — editar tarea
// ═══════════════════════════════════════════
router.put('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const data = {};

    if (req.body.titulo !== undefined) data.titulo = req.body.titulo.trim();
    if (req.body.descripcion !== undefined) data.descripcion = req.body.descripcion?.trim() || null;
    if (req.body.prioridad !== undefined) data.prioridad = req.body.prioridad;
    if (req.body.asignadaA !== undefined) data.asignadaA = req.body.asignadaA;

    if (req.body.completada !== undefined) {
      data.completada = req.body.completada;
      data.completadaAt = req.body.completada ? new Date() : null;
    }

    const tarea = await prisma.tarea.update({
      where: { id: Number(id) },
      data,
    });

    res.json(tarea);
  } catch (error) {
    console.error('Error al actualizar tarea:', error);
    res.status(500).json({ error: 'Error al actualizar tarea' });
  }
});

// ═══════════════════════════════════════════
// PATCH /Tareas/:id/toggle — toggle completada
// ═══════════════════════════════════════════
router.patch('/:id/toggle', async (req, res) => {
  try {
    const { id } = req.params;
    const tarea = await prisma.tarea.findUnique({ where: { id: Number(id) } });
    if (!tarea) return res.status(404).json({ error: 'Tarea no encontrada' });

    const updated = await prisma.tarea.update({
      where: { id: Number(id) },
      data: {
        completada: !tarea.completada,
        completadaAt: !tarea.completada ? new Date() : null,
      },
    });

    res.json(updated);
  } catch (error) {
    console.error('Error al toggle tarea:', error);
    res.status(500).json({ error: 'Error al actualizar tarea' });
  }
});

// ═══════════════════════════════════════════
// DELETE /Tareas/:id
// ═══════════════════════════════════════════
router.delete('/:id', async (req, res) => {
  try {
    await prisma.tarea.delete({ where: { id: Number(req.params.id) } });
    res.json({ ok: true });
  } catch (error) {
    console.error('Error al eliminar tarea:', error);
    res.status(500).json({ error: 'Error al eliminar tarea' });
  }
});

module.exports = router;
