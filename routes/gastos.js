const router = require('express').Router();
const prisma = require('../prisma/client');
const { requireRol } = require('../middleware/auth');
const { ah, id, str, num, oneOf, pick } = require('../lib/http');
const { parseISO, parseFechaDB, fechaDB, mesDe, hoyISO, hoyDB } = require('../lib/fechas');

const CATEGORIAS = ['alquiler', 'servicios', 'sueldos', 'mantenimiento', 'equipamiento', 'insumos', 'marketing', 'impuestos', 'otros'];
const METODOS = ['efectivo', 'transferencia', 'debito', 'credito', 'mercadopago'];

router.use(requireRol());

// GET /gastos?desde=&hasta=&categoria= — por defecto, el mes en curso
router.get('/', ah(async (req, res) => {
  const mes = mesDe(hoyISO());
  const desde = parseISO(req.query.desde, 'Desde') || mes.desde;
  const hasta = parseISO(req.query.hasta, 'Hasta') || mes.hasta;
  const categoria = oneOf(req.query.categoria, 'Categoría', CATEGORIAS);

  const gastos = await prisma.gasto.findMany({
    where: { fecha: { gte: fechaDB(desde), lte: fechaDB(hasta) }, ...(categoria && { categoria }) },
    orderBy: [{ fecha: 'desc' }, { id: 'desc' }],
  });
  const porCategoria = {};
  for (const g of gastos) porCategoria[g.categoria] = (porCategoria[g.categoria] || 0) + g.monto;

  res.json({ desde, hasta, total: gastos.reduce((a, g) => a + g.monto, 0), porCategoria, gastos });
}));

const parsers = {
  concepto: (v) => str(v, 'Concepto', { required: true, max: 120 }),
  categoria: (v) => oneOf(v, 'Categoría', CATEGORIAS) || 'otros',
  monto: (v) => num(v, 'Monto', { required: true }),
  fecha: (v) => parseFechaDB(v, 'Fecha') || hoyDB(),
  metodo: (v) => oneOf(v, 'Método', METODOS) || 'efectivo',
  notas: (v) => str(v, 'Notas', { max: 300 }),
};

router.post('/', ah(async (req, res) => {
  res.status(201).json(await prisma.gasto.create({ data: pick(req.body, parsers, { all: true }) }));
}));

router.patch('/:id', ah(async (req, res) => {
  res.json(await prisma.gasto.update({ where: { id: id(req.params.id) }, data: pick(req.body, parsers) }));
}));

router.delete('/:id', ah(async (req, res) => {
  await prisma.gasto.delete({ where: { id: id(req.params.id) } });
  res.json({ ok: true });
}));

module.exports = router;
