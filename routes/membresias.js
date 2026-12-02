const router = require('express').Router();
const prisma = require('../prisma/client');
const { requireRol } = require('../middleware/auth');
const { ah, id, str, num, oneOf, badRequest, notFound } = require('../lib/http');
const { hoyDB, sumarDias, parseFechaDB } = require('../lib/fechas');

const METODOS = ['efectivo', 'transferencia', 'debito', 'credito', 'mercadopago'];

/**
 * POST /membresias — alta o renovación de membresía, con cobro opcional.
 * body: { socioId, planId, fechaInicio?, precio?, notas?, pago?: { monto, metodo } }
 * Si no se indica fechaInicio y el socio tiene una membresía vigente, la nueva arranca
 * al día siguiente de su vencimiento (renovación sin perder días).
 */
router.post('/', requireRol('recepcion'), ah(async (req, res) => {
  const socioId = id(req.body.socioId, 'Socio');
  const planId = id(req.body.planId, 'Plan');
  const notas = str(req.body.notas, 'Notas', { max: 300 });

  const [socio, plan] = await Promise.all([
    prisma.socio.findUnique({ where: { id: socioId } }),
    prisma.plan.findUnique({ where: { id: planId } }),
  ]);
  if (!socio) throw notFound('Socio no encontrado');
  if (!plan || !plan.activo) throw badRequest('El plan no existe o está inactivo');

  let fechaInicio = parseFechaDB(req.body.fechaInicio, 'Fecha de inicio');
  if (!fechaInicio) {
    const hoy = hoyDB();
    const vigente = await prisma.membresia.findFirst({
      where: { socioId, estado: 'activa', fechaFin: { gte: hoy } },
      orderBy: { fechaFin: 'desc' },
    });
    fechaInicio = vigente ? sumarDias(vigente.fechaFin, 1) : hoy;
  }
  const fechaFin = sumarDias(fechaInicio, plan.duracionDias - 1);
  const precio = num(req.body.precio, 'Precio') ?? plan.precio;

  let pago = null;
  if (req.body.pago) {
    const monto = num(req.body.pago.monto, 'Monto cobrado', { required: true });
    if (monto > precio) throw badRequest('El monto cobrado supera el precio de la membresía');
    if (monto > 0) pago = { monto, metodo: oneOf(req.body.pago.metodo, 'Método de pago', METODOS) || 'efectivo' };
  }

  const resultado = await prisma.$transaction(async (tx) => {
    // Si vuelve un socio dado de baja, se reactiva automáticamente.
    if (!socio.activo) await tx.socio.update({ where: { id: socioId }, data: { activo: true } });
    const membresia = await tx.membresia.create({
      data: { socioId, planId, fechaInicio, fechaFin, precio, notas },
      include: { plan: { select: { nombre: true } } },
    });
    const pagoCreado = pago
      ? await tx.pago.create({
        data: {
          ...pago,
          socioId,
          membresiaId: membresia.id,
          concepto: `Membresía ${plan.nombre}`,
          usuarioId: req.user.id,
        },
      })
      : null;
    return { membresia, pago: pagoCreado };
  });

  res.status(201).json(resultado);
}));

/**
 * PATCH /membresias/:id — ajustes de admin: extender/congelar (fechaFin), precio o notas.
 */
router.patch('/:id', requireRol(), ah(async (req, res) => {
  const membresiaId = id(req.params.id);
  const actual = await prisma.membresia.findUnique({ where: { id: membresiaId } });
  if (!actual) throw notFound('Membresía no encontrada');

  const data = {};
  if ('fechaFin' in req.body) {
    data.fechaFin = parseFechaDB(req.body.fechaFin, 'Fecha de fin', { required: true });
    if (data.fechaFin < actual.fechaInicio) throw badRequest('La fecha de fin no puede ser anterior al inicio');
  }
  if ('precio' in req.body) data.precio = num(req.body.precio, 'Precio', { required: true });
  if ('notas' in req.body) data.notas = str(req.body.notas, 'Notas', { max: 300 });

  res.json(await prisma.membresia.update({ where: { id: membresiaId }, data }));
}));

// POST /membresias/:id/cancelar — anula la membresía (no borra los pagos)
router.post('/:id/cancelar', requireRol(), ah(async (req, res) => {
  res.json(await prisma.membresia.update({ where: { id: id(req.params.id) }, data: { estado: 'cancelada' } }));
}));

module.exports = router;
