const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

// ══════════════════════════════════════════════════════════════════
// GET /LibroCuentas
// Libro contable unificado: ingresos y egresos de todos los módulos
//
// Query params:
//   fechaDesde  — ISO date string (default: 1ro del mes actual)
//   fechaHasta  — ISO date string (default: hoy)
//   tipo        — "ingreso" | "egreso" (default: ambos)
//   categoria   — filtra por categoría específica
//   page        — número de página (default: 1)
//   limit       — asientos por página (default: 100, máx 500)
// ══════════════════════════════════════════════════════════════════
router.get('/', async (req, res) => {
  try {
    const ahora = new Date();
    const primeroDeMes = new Date(ahora.getFullYear(), ahora.getMonth(), 1);

    const fechaDesde = req.query.fechaDesde ? new Date(req.query.fechaDesde) : primeroDeMes;
    const fechaHasta = req.query.fechaHasta ? new Date(req.query.fechaHasta) : ahora;
    // Incluir hasta el final del día de fechaHasta
    fechaHasta.setHours(23, 59, 59, 999);

    const filtroTipo = req.query.tipo || null;
    const filtroCategoria = req.query.categoria || null;

    const rango = { gte: fechaDesde, lte: fechaHasta };

    // ── 1. VENTAS COBRADAS AL CONTADO ─────────────────────────────
    // tipoPago != cuenta_corriente → cobro inmediato en la fecha de la venta
    const ventasCobradas = await prisma.venta.findMany({
      where: {
        fecha: rango,
        tipoPago: { not: 'cuenta_corriente' },
      },
      include: { cliente: { select: { nombre: true } } },
    });

    // ── 2. CUOTAS COBRADAS (cuenta corriente clientes) ────────────
    const cuotasCobradas = await prisma.cuota.findMany({
      where: {
        pagada: true,
        fechaPago: rango,
      },
      include: {
        venta: {
          include: { cliente: { select: { nombre: true } } },
        },
      },
    });

    // ── 3. PAGOS MERCADOPAGO ──────────────────────────────────────
    const pagosMP = await prisma.pagoRecibido.findMany({
      where: {
        estado: 'approved',
        createdAt: rango,
      },
      include: { cliente: { select: { nombre: true } } },
    });

    // ── 4. CHEQUES COBRADOS ───────────────────────────────────────
    const chequesCobrados = await prisma.cheque.findMany({
      where: {
        estado: 'cobrado',
        fechaCambioEstado: rango,
      },
    });

    // ── 5. PAGOS A PROVEEDORES (egresos reales) ───────────────────
    const pagosProveedor = await prisma.pagoProveedor.findMany({
      where: { fecha: rango },
      include: {
        compra: {
          include: { proveedor: { select: { nombre: true } } },
        },
      },
    });

    // ── 6. EGRESOS REALES (gastos/sueldos efectivamente pagados) ─
    const egresosReales = await prisma.egresoReal.findMany({
      where: { fecha: rango },
      orderBy: { fecha: 'desc' },
    });

    // ── 7. GASTOS FIJOS PROYECTADOS (los que NO tienen egreso real ese mes) ─
    const gastosFijos = await prisma.gastoFijo.findMany({ where: { activo: true } });
    const mesesEnRango = mesesEntreFechas(fechaDesde, fechaHasta);

    // Construir set de (gastoFijoId, mes) que ya tienen egreso real
    const egresosRealesSet = new Set(
      egresosReales
        .filter(e => e.gastoFijoId)
        .map(e => `${e.gastoFijoId}-${new Date(e.fecha).getFullYear()}-${new Date(e.fecha).getMonth()}`)
    );
    // Set de (empleadoId, mes) con sueldo ya registrado
    const sueldosRealesSet = new Set(
      egresosReales
        .filter(e => e.empleadoId && e.categoria === 'sueldo')
        .map(e => `${e.empleadoId}-${new Date(e.fecha).getFullYear()}-${new Date(e.fecha).getMonth()}`)
    );

    const asientosGastosFijos = [];
    for (const mes of mesesEnRango) {
      for (const g of gastosFijos) {
        const yaRealizado = egresosRealesSet.has(`${g.id}-${mes.year}-${mes.month}`);
        // Solo proyectar si no hay egreso real para este gasto en este mes
        if (!yaRealizado) {
          asientosGastosFijos.push({
            tipo: 'egreso',
            categoria: 'gasto_fijo',
            concepto: g.concepto,
            monto: g.monto,
            fecha: new Date(mes.year, mes.month, 3),
            referencia: g.categoria,
            proyectado: true,
          });
        }
      }
    }

    const empleados = await prisma.empleado.findMany({ where: { activo: true, sueldo: { gt: 0 } } });
    const asientosSueldos = [];
    for (const mes of mesesEnRango) {
      for (const e of empleados) {
        const yaRealizado = sueldosRealesSet.has(`${e.id}-${mes.year}-${mes.month}`);
        if (!yaRealizado) {
          asientosSueldos.push({
            tipo: 'egreso',
            categoria: 'sueldo',
            concepto: `Sueldo ${e.nombre}${e.apellido ? ' ' + e.apellido : ''}`,
            monto: e.sueldo,
            fecha: new Date(mes.year, mes.month, 5),
            referencia: e.rol,
            proyectado: true,
          });
        }
      }
    }

    // ══ Construir lista unificada ═════════════════════════════════
    const asientos = [];

    for (const v of ventasCobradas) {
      asientos.push({
        tipo: 'ingreso',
        categoria: 'venta',
        concepto: `Venta #${v.id}${v.cliente ? ' — ' + v.cliente.nombre : ''}`,
        monto: v.total,
        fecha: v.fecha,
        referencia: v.tipoPago,
        proyectado: false,
        id: `venta-${v.id}`,
      });
    }

    for (const c of cuotasCobradas) {
      const clienteNombre = c.venta?.cliente?.nombre || 'Sin cliente';
      asientos.push({
        tipo: 'ingreso',
        categoria: 'cuota_cc',
        concepto: `Cuota ${c.numeroCuota} — ${clienteNombre} (Venta #${c.ventaId})`,
        monto: c.monto,
        fecha: c.fechaPago,
        referencia: 'cuenta_corriente',
        proyectado: false,
        id: `cuota-${c.id}`,
      });
    }

    for (const p of pagosMP) {
      asientos.push({
        tipo: 'ingreso',
        categoria: 'mercadopago',
        concepto: `MercadoPago — ${p.cliente?.nombre || 'Sin cliente'}`,
        monto: p.monto,
        fecha: p.createdAt,
        referencia: p.mercadopagoId,
        proyectado: false,
        id: `mp-${p.id}`,
      });
    }

    for (const ch of chequesCobrados) {
      asientos.push({
        tipo: 'ingreso',
        categoria: 'cheque',
        concepto: `Cheque cobrado #${ch.numero} — ${ch.banco}${ch.emisor ? ' (' + ch.emisor + ')' : ''}`,
        monto: ch.monto,
        fecha: ch.fechaCambioEstado,
        referencia: ch.banco,
        proyectado: false,
        id: `cheque-${ch.id}`,
      });
    }

    for (const p of pagosProveedor) {
      asientos.push({
        tipo: 'egreso',
        categoria: 'pago_proveedor',
        concepto: `Pago a ${p.compra?.proveedor?.nombre || 'Proveedor'}${p.compra?.nroRemito ? ' — Remito ' + p.compra.nroRemito : ''}`,
        monto: p.monto,
        fecha: p.fecha,
        referencia: p.metodo + (p.referencia ? ' · ' + p.referencia : ''),
        proyectado: false,
        id: `pago-prov-${p.id}`,
      });
    }

    // ── EGRESOS REALES ────────────────────────────────────────────
    for (const e of egresosReales) {
      asientos.push({
        tipo: 'egreso',
        categoria: e.categoria,
        concepto: e.concepto,
        monto: e.monto,
        fecha: e.fecha,
        referencia: e.metodo + (e.referencia ? ' · ' + e.referencia : ''),
        proyectado: false,
        id: `egreso-real-${e.id}`,
      });
    }
    asientos.push(...asientosGastosFijos.map((a, i) => ({ ...a, id: `gasto-proy-${i}` })));
    asientos.push(...asientosSueldos.map((a, i) => ({ ...a, id: `sueldo-proy-${i}` })));

    // ══ Filtrar por tipo y categoría ══════════════════════════════
    let asientosFiltrados = asientos;
    if (filtroTipo) {
      asientosFiltrados = asientosFiltrados.filter(a => a.tipo === filtroTipo);
    }
    if (filtroCategoria) {
      asientosFiltrados = asientosFiltrados.filter(a => a.categoria === filtroCategoria);
    }

    // ══ Ordenar por fecha desc ═════════════════════════════════════
    asientosFiltrados.sort((a, b) => new Date(b.fecha) - new Date(a.fecha));

    // ══ Paginación ════════════════════════════════════════════════
    const page  = Math.max(1, parseInt(req.query.page)  || 1);
    const limit = Math.min(500, Math.max(1, parseInt(req.query.limit) || 100));
    const total = asientosFiltrados.length;
    const pages = Math.ceil(total / limit);
    const asientosPaginados = asientosFiltrados.slice((page - 1) * limit, page * limit);

    // ══ Resumen ═══════════════════════════════════════════════════
    const totalIngresos = asientos
      .filter(a => a.tipo === 'ingreso')
      .reduce((s, a) => s + a.monto, 0);

    const totalEgresos = asientos
      .filter(a => a.tipo === 'egreso')
      .reduce((s, a) => s + a.monto, 0);

    // Desglose por categoría
    const porCategoria = {};
    for (const a of asientos) {
      if (!porCategoria[a.categoria]) {
        porCategoria[a.categoria] = { tipo: a.tipo, total: 0, cantidad: 0 };
      }
      porCategoria[a.categoria].total += a.monto;
      porCategoria[a.categoria].cantidad++;
    }

    // Serie diaria para el gráfico (solo real, no proyectado)
    const serieDiaria = buildSerieDiaria(
      asientos.filter(a => !a.proyectado),
      fechaDesde,
      fechaHasta
    );

    res.json({
      asientos: asientosPaginados,
      paginacion: { total, page, pages, limit },
      resumen: {
        totalIngresos: round2(totalIngresos),
        totalEgresos: round2(totalEgresos),
        saldo: round2(totalIngresos - totalEgresos),
        porCategoria,
        cantidadAsientos: total,
      },
      serieDiaria,
      periodo: {
        desde: fechaDesde.toISOString(),
        hasta: fechaHasta.toISOString(),
      },
    });
  } catch (err) {
    console.error('Error en LibroCuentas:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════
// GET /LibroCuentas/resumen-mensual
// Ingresos y egresos reales agrupados por mes (últimos N meses)
// ══════════════════════════════════════════════════════════════════
router.get('/resumen-mensual', async (req, res) => {
  try {
    const meses = parseInt(req.query.meses) || 6;
    const ahora = new Date();
    const desde = new Date(ahora.getFullYear(), ahora.getMonth() - (meses - 1), 1);

    const [ventas, cuotas, pagosMP, cheques, pagosProveed] = await Promise.all([
      prisma.venta.findMany({
        where: {
          fecha: { gte: desde },
          tipoPago: { not: 'cuenta_corriente' },
        },
        select: { fecha: true, total: true },
      }),
      prisma.cuota.findMany({
        where: { pagada: true, fechaPago: { gte: desde } },
        select: { fechaPago: true, monto: true },
      }),
      prisma.pagoRecibido.findMany({
        where: { estado: 'approved', createdAt: { gte: desde } },
        select: { createdAt: true, monto: true },
      }),
      prisma.cheque.findMany({
        where: { estado: 'cobrado', fechaCambioEstado: { gte: desde } },
        select: { fechaCambioEstado: true, monto: true },
      }),
      prisma.pagoProveedor.findMany({
        where: { fecha: { gte: desde } },
        select: { fecha: true, monto: true },
      }),
    ]);

    const buckets = {};
    for (let i = 0; i < meses; i++) {
      const d = new Date(ahora.getFullYear(), ahora.getMonth() - (meses - 1 - i), 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      buckets[key] = { mes: key, ingresos: 0, egresos: 0 };
    }

    const mesKey = (d) => {
      const dt = new Date(d);
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    };

    for (const v of ventas) {
      const k = mesKey(v.fecha);
      if (buckets[k]) buckets[k].ingresos += v.total;
    }
    for (const c of cuotas) {
      const k = mesKey(c.fechaPago);
      if (buckets[k]) buckets[k].ingresos += c.monto;
    }
    for (const p of pagosMP) {
      const k = mesKey(p.createdAt);
      if (buckets[k]) buckets[k].ingresos += p.monto;
    }
    for (const ch of cheques) {
      const k = mesKey(ch.fechaCambioEstado);
      if (buckets[k]) buckets[k].ingresos += ch.monto;
    }
    for (const p of pagosProveed) {
      const k = mesKey(p.fecha);
      if (buckets[k]) buckets[k].egresos += p.monto;
    }
    // Incluir egresos reales en la serie mensual
    const egresosRealesMensual = await prisma.egresoReal.findMany({
      where: { fecha: { gte: desde } },
      select: { fecha: true, monto: true },
    });
    for (const e of egresosRealesMensual) {
      const k = mesKey(e.fecha);
      if (buckets[k]) buckets[k].egresos += e.monto;
    }

    const serie = Object.values(buckets).map(b => ({
      mes: b.mes,
      ingresos: round2(b.ingresos),
      egresos: round2(b.egresos),
      saldo: round2(b.ingresos - b.egresos),
    }));

    res.json({ serie });
  } catch (err) {
    console.error('Error en resumen-mensual LibroCuentas:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════
// Helpers
// ══════════════════════════════════════════════════════════════════

function mesesEntreFechas(desde, hasta) {
  const meses = [];
  const cur = new Date(desde.getFullYear(), desde.getMonth(), 1);
  const fin = new Date(hasta.getFullYear(), hasta.getMonth(), 1);
  while (cur <= fin) {
    meses.push({ year: cur.getFullYear(), month: cur.getMonth() });
    cur.setMonth(cur.getMonth() + 1);
  }
  return meses;
}

function buildSerieDiaria(asientos, desde, hasta) {
  const buckets = {};
  const cur = new Date(desde);
  cur.setHours(0, 0, 0, 0);
  const fin = new Date(hasta);
  fin.setHours(0, 0, 0, 0);
  while (cur <= fin) {
    const key = cur.toISOString().slice(0, 10);
    buckets[key] = { fecha: key, ingresos: 0, egresos: 0 };
    cur.setDate(cur.getDate() + 1);
  }
  for (const a of asientos) {
    const key = new Date(a.fecha).toISOString().slice(0, 10);
    if (buckets[key]) {
      if (a.tipo === 'ingreso') buckets[key].ingresos += a.monto;
      else buckets[key].egresos += a.monto;
    }
  }
  return Object.values(buckets);
}

const round2 = (n) => Math.round(n * 100) / 100;

// ══════════════════════════════════════════════════════════════════
// CRUD EGRESOS REALES
// ══════════════════════════════════════════════════════════════════

// GET /LibroCuentas/egresos-reales — Listar con filtros
router.get('/egresos-reales', async (req, res) => {
  try {
    const { fechaDesde, fechaHasta, categoria, page = 1, limit = 50 } = req.query;
    const where = {};
    if (fechaDesde || fechaHasta) {
      where.fecha = {};
      if (fechaDesde) where.fecha.gte = new Date(fechaDesde);
      if (fechaHasta) {
        const h = new Date(fechaHasta);
        h.setHours(23, 59, 59, 999);
        where.fecha.lte = h;
      }
    }
    if (categoria) where.categoria = categoria;

    const skip = (parseInt(page) - 1) * parseInt(limit);
    const [egresos, total] = await Promise.all([
      prisma.egresoReal.findMany({
        where,
        orderBy: { fecha: 'desc' },
        skip,
        take: parseInt(limit),
      }),
      prisma.egresoReal.count({ where }),
    ]);

    res.json({
      egresos: egresos.map(e => ({ ...e, _id: e.id })),
      total,
      page: parseInt(page),
      pages: Math.ceil(total / parseInt(limit)),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /LibroCuentas/egresos-reales — Registrar egreso real
router.post('/egresos-reales', async (req, res) => {
  try {
    const { concepto, monto, categoria, metodo, fecha, referencia, notas, gastoFijoId, empleadoId } = req.body;

    if (!concepto || !concepto.trim()) return res.status(400).json({ error: 'El concepto es requerido' });
    if (!monto || monto <= 0) return res.status(400).json({ error: 'El monto debe ser mayor a 0' });

    const egreso = await prisma.egresoReal.create({
      data: {
        concepto: concepto.trim(),
        monto: parseFloat(monto),
        categoria: categoria || 'gasto_fijo',
        metodo: metodo || 'efectivo',
        fecha: fecha ? new Date(fecha) : new Date(),
        referencia: referencia ? referencia.trim() : null,
        notas: notas ? notas.trim() : null,
        gastoFijoId: gastoFijoId ? parseInt(gastoFijoId) : null,
        empleadoId: empleadoId ? parseInt(empleadoId) : null,
      },
    });
    res.status(201).json({ ...egreso, _id: egreso.id });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// DELETE /LibroCuentas/egresos-reales/:id — Eliminar egreso real
router.delete('/egresos-reales/:id', async (req, res) => {
  try {
    await prisma.egresoReal.delete({ where: { id: parseInt(req.params.id) } });
    res.json({ ok: true });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Egreso no encontrado' });
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
