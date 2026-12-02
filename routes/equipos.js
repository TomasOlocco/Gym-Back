const router = require('express').Router();
const prisma = require('../prisma/client');
const { requireRol } = require('../middleware/auth');
const { ah, id, str, num, oneOf, bool, pick, notFound } = require('../lib/http');
const { parseFechaDB, sumarDias, hoyDB } = require('../lib/fechas');

const TIPOS = ['maquina', 'cardio', 'peso_libre', 'accesorio'];
const ESTADOS = ['operativo', 'mantenimiento', 'fuera_servicio'];

// GET /equipos — inventario con el último mantenimiento
router.get('/', ah(async (req, res) => {
  const equipos = await prisma.equipo.findMany({
    where: { activo: true },
    orderBy: [{ zona: 'asc' }, { nombre: 'asc' }],
    include: { mantenimientos: { orderBy: { fecha: 'desc' }, take: 1 } },
  });
  res.json(equipos.map(({ mantenimientos, ...e }) => ({ ...e, ultimoMantenimiento: mantenimientos[0] || null })));
}));

// GET /equipos/:id — ficha con historial de mantenimiento
router.get('/:id', ah(async (req, res) => {
  const equipo = await prisma.equipo.findUnique({
    where: { id: id(req.params.id) },
    include: {
      mantenimientos: { orderBy: { fecha: 'desc' } },
      ejercicios: { where: { activo: true }, select: { id: true, nombre: true } },
    },
  });
  if (!equipo) throw notFound('Equipo no encontrado');
  res.json(equipo);
}));

const parsers = {
  nombre: (v) => str(v, 'Nombre', { required: true, max: 80 }),
  tipo: (v) => oneOf(v, 'Tipo', TIPOS) || 'maquina',
  marca: (v) => str(v, 'Marca', { max: 60 }),
  modelo: (v) => str(v, 'Modelo', { max: 60 }),
  numeroSerie: (v) => str(v, 'Número de serie', { max: 60 }),
  zona: (v) => str(v, 'Zona', { max: 60 }),
  cantidad: (v) => num(v, 'Cantidad', { min: 1, int: true }) || 1,
  estado: (v) => oneOf(v, 'Estado', ESTADOS) || 'operativo',
  fechaCompra: (v) => parseFechaDB(v, 'Fecha de compra'),
  costoCompra: (v) => num(v, 'Costo de compra'),
  frecuenciaMantDias: (v) => num(v, 'Frecuencia de mantenimiento', { min: 1, int: true }),
  proximoMantenimiento: (v) => parseFechaDB(v, 'Próximo mantenimiento'),
  notas: (v) => str(v, 'Notas', { max: 1000 }),
  activo: bool,
};

router.post('/', requireRol(), ah(async (req, res) => {
  const data = pick(req.body, parsers, { all: true });
  if (!data.proximoMantenimiento && data.frecuenciaMantDias) {
    data.proximoMantenimiento = sumarDias(hoyDB(), data.frecuenciaMantDias);
  }
  res.status(201).json(await prisma.equipo.create({ data: { ...data, activo: true } }));
}));

// PATCH /equipos/:id — instructores pueden reportar cambios de estado
router.patch('/:id', requireRol('instructor'), ah(async (req, res) => {
  const soloEstado = req.user.rol === 'instructor';
  const data = soloEstado ? pick(req.body, { estado: parsers.estado, notas: parsers.notas }) : pick(req.body, parsers);
  res.json(await prisma.equipo.update({ where: { id: id(req.params.id) }, data }));
}));

/**
 * POST /equipos/:id/mantenimientos
 * body: { fecha, tipo, descripcion, costo?, responsable?, estado? }
 * Registra el service, reprograma el próximo y, si tuvo costo, lo carga como gasto.
 */
router.post('/:id/mantenimientos', requireRol('instructor'), ah(async (req, res) => {
  const equipoId = id(req.params.id);
  const equipo = await prisma.equipo.findUnique({ where: { id: equipoId } });
  if (!equipo) throw notFound('Equipo no encontrado');

  const fecha = parseFechaDB(req.body.fecha, 'Fecha') || hoyDB();
  const tipo = oneOf(req.body.tipo, 'Tipo', ['preventivo', 'correctivo']) || 'preventivo';
  const descripcion = str(req.body.descripcion, 'Descripción', { required: true, max: 500 });
  const costo = num(req.body.costo, 'Costo');
  const responsable = str(req.body.responsable, 'Responsable', { max: 80 });
  const estado = oneOf(req.body.estado, 'Estado', ESTADOS) || 'operativo';

  const mantenimiento = await prisma.$transaction(async (tx) => {
    const gasto = costo
      ? await tx.gasto.create({
        data: { concepto: `Mantenimiento ${equipo.nombre}`, categoria: 'mantenimiento', monto: costo, fecha },
      })
      : null;
    await tx.equipo.update({
      where: { id: equipoId },
      data: {
        estado,
        proximoMantenimiento: equipo.frecuenciaMantDias
          ? sumarDias(fecha, equipo.frecuenciaMantDias)
          : equipo.proximoMantenimiento,
      },
    });
    return tx.mantenimiento.create({
      data: { equipoId, fecha, tipo, descripcion, costo, responsable, gastoId: gasto?.id ?? null },
    });
  });
  res.status(201).json(mantenimiento);
}));

module.exports = router;
