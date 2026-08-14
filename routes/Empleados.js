const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

// =============================================
// GET /Empleados — Listar empleados
// =============================================
router.get('/', async (req, res) => {
  try {
    const { activos } = req.query;
    const where = {};
    if (activos === 'true') where.activo = true;
    if (activos === 'false') where.activo = false;

    const empleados = await prisma.empleado.findMany({
      where,
      orderBy: { nombre: 'asc' }
    });

    res.json(empleados);
  } catch (err) {
    console.error('Error al obtener empleados:', err);
    res.status(500).json({ error: 'Error al obtener empleados' });
  }
});

// =============================================
// GET /Empleados/resumen — Resumen para estadísticas
// =============================================
router.get('/resumen', async (req, res) => {
  try {
    const activos = await prisma.empleado.findMany({ where: { activo: true } });
    const totalSueldos = activos.reduce((sum, e) => sum + e.sueldo, 0);

    res.json({
      totalEmpleados: activos.length,
      totalSueldosMensual: Math.round(totalSueldos * 100) / 100,
      empleados: activos.map(e => ({
        id: e.id,
        nombre: e.nombre,
        apellido: e.apellido,
        sueldo: e.sueldo,
        rol: e.rol
      }))
    });
  } catch (err) {
    console.error('Error al obtener resumen empleados:', err);
    res.status(500).json({ error: 'Error al obtener resumen' });
  }
});

// =============================================
// GET /Empleados/:id — Obtener empleado
// =============================================
router.get('/:id', async (req, res) => {
  try {
    const empleado = await prisma.empleado.findUnique({
      where: { id: parseInt(req.params.id) }
    });
    if (!empleado) return res.status(404).json({ error: 'Empleado no encontrado' });
    res.json(empleado);
  } catch (err) {
    console.error('Error al obtener empleado:', err);
    res.status(500).json({ error: 'Error al obtener empleado' });
  }
});

// =============================================
// POST /Empleados — Crear empleado
// =============================================
router.post('/', async (req, res) => {
  try {
    const { nombre, apellido, telefono, rol, funcion, sueldo, fechaIngreso, email, password } = req.body;
    if (!nombre) return res.status(400).json({ error: 'El nombre es requerido' });
    if (!email) return res.status(400).json({ error: 'El email es requerido' });
    if (!password) return res.status(400).json({ error: 'La contraseña es requerida' });

    const bcrypt = require('bcryptjs');
    const hashedPassword = await bcrypt.hash(password, 10);

    const empleado = await prisma.empleado.create({
      data: {
        nombre,
        apellido: apellido || null,
        telefono: telefono || null,
        rol: rol || 'empleado',
        funcion: funcion || null,
        sueldo: parseFloat(sueldo) || 0,
        fechaIngreso: fechaIngreso ? new Date(fechaIngreso) : new Date(),
        email: email.toLowerCase(),
        password: hashedPassword
      }
    });

    res.status(201).json(empleado);
  } catch (err) {
    console.error('Error al crear empleado:', err);
    if (err.code === 'P2002') {
      return res.status(400).json({ error: 'El email ya está registrado' });
    }
    res.status(500).json({ error: 'Error al crear empleado' });
  }
});

// =============================================
// PUT /Empleados/:id — Editar empleado
// =============================================
router.put('/:id', async (req, res) => {
  try {
    const { nombre, apellido, telefono, rol, funcion, sueldo, activo, fechaIngreso, email, password } = req.body;
    const data = {};
    if (nombre !== undefined) data.nombre = nombre;
    if (apellido !== undefined) data.apellido = apellido;
    if (telefono !== undefined) data.telefono = telefono;
    if (rol !== undefined) data.rol = rol;
    if (funcion !== undefined) data.funcion = funcion || null;
    if (sueldo !== undefined) data.sueldo = parseFloat(sueldo);
    if (activo !== undefined) data.activo = activo;
    if (fechaIngreso !== undefined) data.fechaIngreso = new Date(fechaIngreso);
    if (email !== undefined && email) data.email = email.toLowerCase();
    
    if (password) {
      const bcrypt = require('bcryptjs');
      data.password = await bcrypt.hash(password, 10);
    }

    const empleado = await prisma.empleado.update({
      where: { id: parseInt(req.params.id) },
      data
    });

    res.json(empleado);
  } catch (err) {
    console.error('Error al editar empleado:', err);
    if (err.code === 'P2002') {
      return res.status(400).json({ error: 'El email ya está registrado' });
    }
    res.status(500).json({ error: 'Error al editar empleado' });
  }
});

// =============================================
// DELETE /Empleados/:id — Eliminar empleado
// =============================================
router.delete('/:id', async (req, res) => {
  try {
    await prisma.empleado.delete({ where: { id: parseInt(req.params.id) } });
    res.json({ ok: true });
  } catch (err) {
    console.error('Error al eliminar empleado:', err);
    res.status(500).json({ error: 'Error al eliminar empleado' });
  }
});

module.exports = router;
