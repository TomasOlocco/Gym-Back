const router = require('express').Router();
const prisma = require('../prisma/client');
const { requireRol } = require('../middleware/auth');
const { ah, id, optId, str, num, oneOf, badRequest, notFound } = require('../lib/http');
const { parseISO, rangoLocal, hoyISO } = require('../lib/fechas');

const METODOS = ['efectivo', 'transferencia', 'debito', 'credito', 'mercadopago'];

router.use(requireRol('recepcion'));

// GET /pagos?desde=&hasta=&metodo=&socioId= — listado con totales por método
router.get('/', ah(async (req, res) => {
  const desde = parseISO(req.query.desde, 'Desde') || hoyISO();
  const hasta = parseISO(req.query.hasta, 'Hasta') || desde;
  const metodo = oneOf(req.query.metodo, 'Método', METODOS);
  const socioId = optId(req.query.socioId, 'Socio');

  const where = { fecha: rangoLocal(desde, hasta) };
  if (metodo) where.metodo = metodo;
  if (socioId) where.socioId = socioId;

  const pagos = await prisma.pago.findMany({
    where,
    orderBy: { fecha: 'desc' },
    include: {
      socio: { select: { id: true, nombre: true, apellido: true } },
      usuario: { select: { nombre: true } },
    },
  });

  const porMetodo = {};
  for (const p of pagos) porMetodo[p.metodo] = (porMetodo[p.metodo] || 0) + p.monto;
  const total = pagos.reduce((a, p) => a + p.monto, 0);

  res.json({ desde, hasta, total, porMetodo, pagos });
}));

/**
 * POST /pagos — cobro suelto o pago a cuenta de una membresía.
 * body: { socioId?, membresiaId?, concepto?, monto, metodo, notas? }
 */
router.post('/', ah(async (req, res) => {
  const membresiaId = optId(req.body.membresiaId, 'Membresía');
  let socioId = optId(req.body.socioId, 'Socio');
  const monto = num(req.body.monto, 'Monto', { required: true });
  if (monto <= 0) throw badRequest('El monto debe ser mayor a cero');
  let concepto = str(req.body.concepto, 'Concepto', { max: 150 });

  if (membresiaId) {
    const m = await prisma.membresia.findUnique({
      where: { id: membresiaId },
      include: { plan: { select: { nombre: true } }, pagos: { select: { monto: true } } },
    });
    if (!m || m.estado !== 'activa') throw notFound('Membresía no encontrada o cancelada');
    const saldo = m.precio - m.pagos.reduce((a, p) => a + p.monto, 0);
    if (monto > saldo + 0.01) throw badRequest(`El monto supera el saldo pendiente ($${saldo})`);
    socioId = m.socioId;
    concepto = concepto || `Saldo membresía ${m.plan.nombre}`;
  }
  if (!concepto) throw badRequest('El concepto es obligatorio');

  const pago = await prisma.pago.create({
    data: {
      socioId,
      membresiaId,
      concepto,
      monto,
      metodo: oneOf(req.body.metodo, 'Método de pago', METODOS) || 'efectivo',
      notas: str(req.body.notas, 'Notas', { max: 300 }),
      usuarioId: req.user.id,
    },
  });
  res.status(201).json(pago);
}));

// DELETE /pagos/:id — anulación de un cobro cargado por error (sólo admin)
router.delete('/:id', requireRol(), ah(async (req, res) => {
  await prisma.pago.delete({ where: { id: id(req.params.id) } });
  res.json({ ok: true });
}));

module.exports = router;
