const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');
const { Prisma } = require('@prisma/client');
const NodeCache = require('node-cache');

// Caché de 15 minutos para APIs externas (dólar e inflación)
const cache = new NodeCache({ stdTTL: 900, checkperiod: 120 });

// ========================================
// GET /Estadisticas/dolar — Cotizaciones del dólar en tiempo real
// ========================================
router.get('/dolar', async (req, res) => {
  const CACHE_KEY = 'cotizaciones_dolar';
  const cached = cache.get(CACHE_KEY);
  if (cached) return res.json(cached);

  try {
    console.log('Fetching dollar API...');
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000); // 10 seconds timeout
    const response = await fetch('https://dolarapi.com/v1/dolares', { signal: controller.signal });
    clearTimeout(timeoutId);
    console.log('Response status:', response.status);
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    const cotizaciones = await response.json();
    console.log('Fetched', cotizaciones.length, 'cotizaciones');
    cache.set(CACHE_KEY, cotizaciones);
    res.json(cotizaciones);
  } catch (err) {
    console.error('Error al obtener cotizaciones del dólar:', err.message, err.stack);
    res.status(502).json({ error: 'No se pudieron obtener las cotizaciones del dólar' });
  }
});

// ========================================
// GET /Estadisticas/inflacion — Inflación mensual (últimos 12 meses)
// ========================================
router.get('/inflacion', async (req, res) => {
  const CACHE_KEY = 'inflacion_mensual';
  const cached = cache.get(CACHE_KEY);
  if (cached) return res.json(cached);

  try {
    console.log('Fetching inflation API...');
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000); // 10 seconds timeout
    const response = await fetch('https://api.argentinadatos.com/v1/finanzas/indices/inflacion', { signal: controller.signal });
    clearTimeout(timeoutId);
    console.log('Response status:', response.status);
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    const todos = await response.json();
    console.log('Fetched', todos.length, 'inflation records');
    // Últimos 12 meses
    const ultimos12 = todos.slice(-12);
    // Inflación acumulada de los últimos 12 meses (interanual)
    const acumulada12 = ultimos12.reduce((acc, m) => acc * (1 + m.valor / 100), 1);
    const interanual = Math.round((acumulada12 - 1) * 10000) / 100;
    const ultimoMes = ultimos12[ultimos12.length - 1];
    const resultado = {
      mensual: ultimos12,
      interanual,
      ultimoMes: ultimoMes ? { fecha: ultimoMes.fecha, valor: ultimoMes.valor } : null,
    };
    cache.set(CACHE_KEY, resultado);
    res.json(resultado);
  } catch (err) {
    console.error('Error al obtener inflación:', err.message, err.stack);
    res.status(502).json({ error: 'No se pudieron obtener los datos de inflación' });
  }
});

// ========================================
// POST /Estadisticas/ajuste-precios — Ajustar precios masivamente por porcentaje
// Body: { porcentaje: number, campo: 'venta'|'compra'|'ambos', categoriaId?: number }
// ========================================
router.post('/ajuste-precios', async (req, res) => {
  try {
    const { porcentaje, campo = 'venta', categoriaId } = req.body;
    if (porcentaje == null || isNaN(porcentaje)) {
      return res.status(400).json({ error: 'Se requiere un porcentaje válido' });
    }
    const factor = 1 + porcentaje / 100;

    const where = {};
    if (req.tenantId) where.tenantId = req.tenantId;
    if (categoriaId) where.categoriaId = parseInt(categoriaId);

    const productos = await prisma.producto.findMany({ where });
    let actualizados = 0;

    for (const p of productos) {
      const data = {};
      const historial = [];

      if ((campo === 'venta' || campo === 'ambos') && p.precio > 0) {
        const nuevoPrecio = Math.round(p.precio * factor * 100) / 100;
        data.precio = nuevoPrecio;
        historial.push({
          productoId: p.id,
          precioAnterior: p.precio,
          precioNuevo: nuevoPrecio,
          campo: 'venta',
          motivo: `ajuste_inflacion_${porcentaje}%`,
        });
      }
      if ((campo === 'compra' || campo === 'ambos') && p.precioCompra != null && p.precioCompra > 0) {
        const nuevoPrecioCompra = Math.round(p.precioCompra * factor * 100) / 100;
        data.precioCompra = nuevoPrecioCompra;
        historial.push({
          productoId: p.id,
          precioAnterior: p.precioCompra,
          precioNuevo: nuevoPrecioCompra,
          campo: 'compra',
          motivo: `ajuste_inflacion_${porcentaje}%`,
        });
      }

      if (Object.keys(data).length > 0) {
        await prisma.$transaction([
          prisma.producto.update({ where: { id: p.id }, data }),
          ...historial.map(h => prisma.historialPrecio.create({ data: h })),
        ]);
        actualizados++;
      }
    }

    // Verificar si ya hubo un ajuste este mes (para advertencia)
    const inicioMes = new Date();
    inicioMes.setDate(1); inicioMes.setHours(0, 0, 0, 0);
    const ajustesMesCount = await prisma.historialPrecio.count({
      where: { motivo: { startsWith: 'ajuste_inflacion_' }, fecha: { gte: inicioMes } },
    }).catch(() => 0);

    res.json({
      mensaje: `Se actualizaron ${actualizados} productos con un ajuste del ${porcentaje}%`,
      actualizados,
      total: productos.length,
      advertencia: ajustesMesCount >= 1
        ? `Ya aplicaste un ajuste de precios este mes. Aplicar otro podría sobre-ajustar tus precios.`
        : null,
    });
  } catch (err) {
    console.error('Error al ajustar precios:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /Estadisticas — Datos generales para la vista de estadisticas
router.get('/', async (req, res) => {
  try {
    // ── Rango de meses filtrable (default: últimos 6 meses) ──
    const parseMesParam = (str) => {
      if (str && /^\d{4}-\d{2}$/.test(str)) {
        const [y, m] = str.split('-').map(Number);
        return new Date(y, m - 1, 1);
      }
      return null;
    };
    const _hoy = new Date();
    const fechaDesde = parseMesParam(req.query.desde) || (() => {
      const d = new Date(_hoy); d.setMonth(d.getMonth() - 5); d.setDate(1); d.setHours(0,0,0,0); return d;
    })();
    const fechaHasta = parseMesParam(req.query.hasta)
      ? (() => { const [y, m] = req.query.hasta.split('-').map(Number); return new Date(y, m, 1); })()
      : new Date(_hoy.getFullYear(), _hoy.getMonth() + 1, 1);

    const tenantCond = req.tenantId ? Prisma.sql`AND c."tenantId" = ${req.tenantId}` : Prisma.sql``;

    // ========================================
    // 1. Top clientes con mas deuda
    // ─ Reemplaza el findMany con include anidado (N+1) por una
    //   consulta SQL directa que agrupa en la DB.
    // ========================================
    const topDeudores = await prisma.$queryRaw`
      SELECT
        c.id          AS "_id",
        c.nombre,
        COALESCE(c.apellido, '')  AS apellido,
        c.telefono,
        ROUND(CAST(SUM(cu.monto) AS NUMERIC), 2) AS deuda,
        COUNT(cu.id)::int                         AS "cuotasPendientes"
      FROM "Cliente"  c
      JOIN "Venta"    v  ON v."clienteId" = c.id
      JOIN "Cuota"    cu ON cu."ventaId"  = v.id AND cu.pagada = false
      WHERE 1=1 ${tenantCond}
      GROUP BY c.id, c.nombre, c.apellido, c.telefono
      HAVING SUM(cu.monto) > 0
      ORDER BY deuda DESC
      LIMIT 10
    `;
    // $queryRaw devuelve BigInt en algunos campos — normalizar a number
    const topDeudoresNorm = topDeudores.map((r) => ({
      _id:             Number(r._id),
      nombre:          r.nombre,
      apellido:        r.apellido,
      telefono:        r.telefono,
      deuda:           Number(r.deuda),
      cuotasPendientes: Number(r.cuotasPendientes),
    }));

    // ========================================
    // 2. Productos mas vendidos
    // ========================================
    const ventaItems = await prisma.ventaItem.groupBy({
      by: ['productoId'],
      where: {
        venta: {
          ...(req.tenantId ? { tenantId: req.tenantId } : {}),
          fecha: { gte: fechaDesde, lt: fechaHasta },
        },
      },
      _sum: { cantidad: true, subtotal: true },
      orderBy: { _sum: { cantidad: 'desc' } },
      take: 10,
    });

    const productoIds = ventaItems.map((vi) => vi.productoId).filter((id) => Number.isInteger(id));
    const productos = productoIds.length > 0 ? await prisma.producto.findMany({
      where: { id: { in: productoIds } },
      select: { id: true, nombre: true, precio: true, precioCompra: true, stock: true },
    }) : [];
    const prodMap = Object.fromEntries(productos.map((p) => [p.id, p]));

    const topProductos = ventaItems.map((vi) => ({
      _id: vi.productoId,
      nombre: prodMap[vi.productoId]?.nombre || 'Producto eliminado',
      precio: prodMap[vi.productoId]?.precio || 0,
      stock: prodMap[vi.productoId]?.stock || 0,
      cantidadVendida: vi._sum.cantidad || 0,
      totalFacturado: Math.round((vi._sum.subtotal || 0) * 100) / 100,
    }));

    // ========================================
    // 3. Balance de ingresos y egresos (con precios reales)
    // ========================================

    // Ingresos = cuotas pagadas (monto cobrado)
    const cuotasPagadas = await prisma.cuota.aggregate({
      where: { pagada: true },
      _sum: { monto: true },
      _count: true,
    });
    const totalCobrado = cuotasPagadas._sum.monto || 0;

    // Ingresos por mes (ventas directas tipo='venta' + cuotas pagadas)
    const cuotasPorMes = await prisma.cuota.findMany({
      where: {
        pagada: true,
        fechaPago: { gte: fechaDesde, lt: fechaHasta },
      },
      select: { monto: true, fechaPago: true },
    });

    // Ingresos de ventas directas (stock movements con tipo='venta')
    const ventasDirectas = await prisma.stockMovement.findMany({
      where: {
        tipo: 'venta',
        date: { gte: fechaDesde, lt: fechaHasta },
      },
      select: { difference: true, precioVenta: true, date: true, producto: { select: { precio: true } } },
    });

    const ingresosPorMes = {};
    cuotasPorMes.forEach((c) => {
      if (!c.fechaPago) return;
      const key = `${c.fechaPago.getFullYear()}-${String(c.fechaPago.getMonth() + 1).padStart(2, '0')}`;
      ingresosPorMes[key] = (ingresosPorMes[key] || 0) + c.monto;
    });

    // Sumar ventas directas a ingresos
    let totalVentasDirectas = 0;
    ventasDirectas.forEach((m) => {
      const precio = m.precioVenta || m.producto?.precio || 0;
      const ingreso = Math.abs(m.difference) * precio;
      totalVentasDirectas += ingreso;
      const key = `${m.date.getFullYear()}-${String(m.date.getMonth() + 1).padStart(2, '0')}`;
      ingresosPorMes[key] = (ingresosPorMes[key] || 0) + ingreso;
    });

    // Egresos = movimientos de stock tipo='compra' con precioCompra real
    const movimientosCompra = await prisma.stockMovement.findMany({
      where: {
        date: { gte: fechaDesde, lt: fechaHasta },
        OR: [
          { tipo: 'compra' },
          { tipo: null, difference: { gt: 0 } }, // legacy movements sin tipo
        ],
      },
      select: { difference: true, precioCompra: true, date: true, producto: { select: { precio: true, precioCompra: true } } },
    });

    const egresosPorMes = {};
    let totalEgresos = 0;
    movimientosCompra.forEach((m) => {
      // Usar precioCompra real si existe, sino estimar con precioCompra del producto, sino 60% del precio venta
      const costo = m.precioCompra
        || m.producto?.precioCompra
        || (m.producto?.precio || 0) * 0.6;
      const egreso = Math.abs(m.difference) * costo;
      totalEgresos += egreso;
      const key = `${m.date.getFullYear()}-${String(m.date.getMonth() + 1).padStart(2, '0')}`;
      egresosPorMes[key] = (egresosPorMes[key] || 0) + egreso;
    });

    // ── Sumar gastos fijos + sueldos a cada mes del balance ──
    // Obtener gastos fijos y sueldos ahora para usarlos en el balance
    const gastosFijosBalance = await prisma.gastoFijo.findMany({ where: { activo: true } });
    const totalGastosFijosBalance = gastosFijosBalance.reduce((sum, g) => sum + g.monto, 0);
    const empleadosBalance = await prisma.empleado.findMany({ where: { activo: true } });
    const totalSueldosBalance = empleadosBalance.reduce((sum, e) => sum + e.sueldo, 0);
    const costoFijoMensual = totalGastosFijosBalance + totalSueldosBalance;

    // Trackear compras (egreso por stock) separadas por mes
    const comprasPorMes = { ...egresosPorMes };

    // Solo agregar costos fijos a meses que tienen actividad real (ingresos o compras)
    // Esto evita aplicar sueldos retroactivamente a meses antes de que el sistema estuviera en uso
    const mesesConActividad = new Set([
      ...Object.keys(ingresosPorMes),
      ...Object.keys(comprasPorMes),
    ]);

    // También incluir el mes actual (siempre tiene costos fijos)
    const ahora = new Date();
    const mesActualKey = `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}`;
    mesesConActividad.add(mesActualKey);

    for (const key of mesesConActividad) {
      egresosPorMes[key] = (egresosPorMes[key] || 0) + costoFijoMensual;
    }

    // Armar array de balance mensual
    const mesesSet = new Set([...Object.keys(ingresosPorMes), ...Object.keys(egresosPorMes)]);
    const mesesOrdenados = [...mesesSet].sort();
    const balanceMensual = mesesOrdenados.map((mes) => {
      const tieneActividad = mesesConActividad.has(mes);
      const comprasMes = Math.round((comprasPorMes[mes] || 0) * 100) / 100;
      return {
        mes,
        ingresos: Math.round((ingresosPorMes[mes] || 0) * 100) / 100,
        egresos: Math.round((egresosPorMes[mes] || 0) * 100) / 100,
        detalle: {
          compras: Math.max(comprasMes, 0),
          gastosFijos: tieneActividad ? Math.round(totalGastosFijosBalance * 100) / 100 : 0,
          sueldos: tieneActividad ? Math.round(totalSueldosBalance * 100) / 100 : 0,
        },
      };
    });

    // ========================================
    // 4. Productos con mayor margen de ganancia
    // ========================================
    const todosProductos = await prisma.producto.findMany({
      where: { 
        precioCompra: { not: null, gt: 0 },
        ...(req.tenantId ? { tenantId: req.tenantId } : {})
      },
      select: { id: true, nombre: true, precio: true, precioCompra: true, stock: true },
      orderBy: { nombre: 'asc' },
    });

    const productosConMargen = todosProductos
      .map((p) => ({
        _id: p.id,
        nombre: p.nombre,
        precio: p.precio,
        precioCompra: p.precioCompra,
        stock: p.stock,
        margen: Math.round(((p.precio - p.precioCompra) / p.precioCompra) * 10000) / 100,
        gananciaUnitaria: Math.round((p.precio - p.precioCompra) * 100) / 100,
      }))
      .sort((a, b) => b.margen - a.margen)
      .slice(0, 10);

    // ========================================
    // 5. Historial de compras (reposiciones)
    // ========================================
    let historialPrecios = [];
    
    const cambiosPrecios = await prisma.stockMovement.findMany({
      where: {
        tipo: 'compra',
        precioCompra: { not: null },
        ...(req.tenantId ? { producto: { tenantId: req.tenantId } } : {})
      },
      include: {
        producto: { select: { id: true, nombre: true, precio: true } },
      },
      orderBy: { date: 'desc' },
      take: 20,
    });

    historialPrecios = cambiosPrecios.map((m) => ({
      productoId: m.producto?.id,
      nombre: m.producto?.nombre || 'Producto eliminado',
      campo: 'compra',
      precioAnterior: null,
      precioNuevo: m.precioCompra,
      motivo: 'reposicion',
      fecha: m.date,
      precioVentaActual: m.producto?.precio || 0,
      cantidad: Math.abs(m.difference),
    }));

    // ========================================
    // 6. Resumen general (datos del día corriente)
    // ========================================
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    const manana = new Date(hoy);
    manana.setDate(manana.getDate() + 1);

    // Ventas del día
    const ventaWhereBase = {};
    if (req.query.sucursalId) ventaWhereBase.sucursalId = parseInt(req.query.sucursalId);
    const ventasHoy = await prisma.venta.aggregate({
      where: { ...ventaWhereBase, fecha: { gte: hoy, lt: manana } },
      _sum: { total: true },
      _count: true,
    });

    // Cobrado hoy (cuotas pagadas hoy)
    const cobradoHoy = await prisma.cuota.aggregate({
      where: { pagada: true, fechaPago: { gte: hoy, lt: manana } },
      _sum: { monto: true },
    });

    // Ventas directas (stock movements tipo=venta) de hoy
    const ventasDirectasHoy = await prisma.stockMovement.findMany({
      where: { tipo: 'venta', date: { gte: hoy, lt: manana } },
      select: { difference: true, precioVenta: true, producto: { select: { precio: true } } },
    });
    let ingresoDirectoHoy = 0;
    ventasDirectasHoy.forEach((m) => {
      const precio = m.precioVenta || m.producto?.precio || 0;
      ingresoDirectoHoy += Math.abs(m.difference) * precio;
    });

    // Egresos de hoy (compras)
    const comprasHoy = await prisma.stockMovement.findMany({
      where: {
        date: { gte: hoy, lt: manana },
        OR: [
          { tipo: 'compra' },
          { tipo: null, difference: { gt: 0 } },
        ],
      },
      select: { difference: true, precioCompra: true, producto: { select: { precio: true, precioCompra: true } } },
    });
    let egresosHoy = 0;
    comprasHoy.forEach((m) => {
      const costo = m.precioCompra || m.producto?.precioCompra || (m.producto?.precio || 0) * 0.6;
      egresosHoy += Math.abs(m.difference) * costo;
    });

    const totalClientes = await prisma.cliente.count();
    const totalProductosCount = await prisma.producto.count();
    const deudaTotal = topDeudoresNorm.reduce((sum, c) => sum + c.deuda, 0);

    const totalCobradoHoy = (cobradoHoy._sum.monto || 0) + ingresoDirectoHoy;

    // ========================================
    // 7. Sueldos de empleados (reuse from balance)
    // ========================================
    const empleadosActivos = empleadosBalance;
    const totalSueldosMensual = totalSueldosBalance;
    const sueldoDiario = totalSueldosMensual / 30;

    // ========================================
    // 8. Gastos fijos mensuales (reuse from balance)
    // ========================================
    const gastosFijos = gastosFijosBalance;
    const totalGastosFijos = totalGastosFijosBalance;
    const gastosFijosPorCategoria = {};
    gastosFijos.forEach(g => {
      gastosFijosPorCategoria[g.categoria] = (gastosFijosPorCategoria[g.categoria] || 0) + g.monto;
    });

    // ========================================
    // 9. Flujo de caja proyectado (próximos 3 meses)
    // ========================================
    // Ingresos proyectados: cuotas pendientes por cobrar
    const cuotasPendientes = await prisma.cuota.findMany({
      where: { pagada: false },
      select: { monto: true, numeroCuota: true, venta: { select: { fecha: true, cantidadCuotas: true } } },
    });

    let ingresosProyectados = 0;
    const ingresosPorMesProyectado = {};
    cuotasPendientes.forEach(c => {
      ingresosProyectados += c.monto;
      // Estimar mes de cobro basado en numero de cuota y fecha de venta
      const fechaVenta = new Date(c.venta.fecha);
      const mesEstimado = new Date(fechaVenta);
      mesEstimado.setMonth(mesEstimado.getMonth() + c.numeroCuota);
      const key = `${mesEstimado.getFullYear()}-${String(mesEstimado.getMonth() + 1).padStart(2, '0')}`;
      ingresosPorMesProyectado[key] = (ingresosPorMesProyectado[key] || 0) + c.monto;
    });

    // Promedio ventas mensuales (últimos 3 meses) para proyección
    const hace3Meses = new Date();
    hace3Meses.setMonth(hace3Meses.getMonth() - 3);
    const ventasRecientes = await prisma.venta.aggregate({
      where: { ...ventaWhereBase, fecha: { gte: hace3Meses } },
      _sum: { total: true },
      _count: true,
    });
    const promedioVentasMensual = Math.round(((ventasRecientes._sum.total || 0) / 3) * 100) / 100;

    // Gastos mensuales totales = gastos fijos + sueldos
    const gastosRecurrentesMensuales = totalGastosFijos + totalSueldosMensual;

    // Proyección meses futuros
    const ahora2 = new Date();
    const flujoCaja = [];
    for (let i = 1; i <= 3; i++) {
      const mesProyeccion = new Date(ahora2);
      mesProyeccion.setMonth(mesProyeccion.getMonth() + i);
      const key = `${mesProyeccion.getFullYear()}-${String(mesProyeccion.getMonth() + 1).padStart(2, '0')}`;
      const cuotasMes = ingresosPorMesProyectado[key] || 0;
      const ingreso = promedioVentasMensual + cuotasMes;
      const egreso = gastosRecurrentesMensuales;
      flujoCaja.push({
        mes: key,
        ingresosEstimados: Math.round(ingreso * 100) / 100,
        cuotasPorCobrar: Math.round(cuotasMes * 100) / 100,
        ventasEstimadas: promedioVentasMensual,
        egresosRecurrentes: Math.round(egreso * 100) / 100,
        balanceEstimado: Math.round((ingreso - egreso) * 100) / 100,
      });
    }

    // ========================================
    // 10. Métricas avanzadas: ROI, Margen Bruto, Break-Even, Rotación
    // ========================================

    // -- ROI sobre inventario actual --
    const inventarioActual = await prisma.producto.findMany({
      where: { 
        precioCompra: { not: null, gt: 0 }, 
        stock: { gt: 0 },
        ...(req.tenantId ? { tenantId: req.tenantId } : {})
      },
      select: { stock: true, precioCompra: true, precio: true },
    });
    const valorInventario = inventarioActual.reduce((sum, p) => sum + (p.stock * p.precioCompra), 0);
    const gananciaInventario = inventarioActual.reduce((sum, p) => sum + (p.stock * (p.precio - p.precioCompra)), 0);
    const roiInventario = valorInventario > 0 ? Math.round((gananciaInventario / valorInventario) * 10000) / 100 : 0;

    // -- Margen bruto global (historial completo de ventas) --
    const todasVentasItems = await prisma.ventaItem.findMany({
      where: {
        ...(req.tenantId ? { venta: { tenantId: req.tenantId } } : {})
      },
      select: {
        cantidad: true,
        precioUnitario: true,
        subtotal: true,
        producto: { select: { precioCompra: true, precio: true } },
      },
    });
    let totalRevenueHistorico = 0;
    let totalCostHistorico = 0;
    todasVentasItems.forEach((item) => {
      totalRevenueHistorico += item.subtotal || item.cantidad * item.precioUnitario;
      const costo = item.producto?.precioCompra || item.precioUnitario * 0.6;
      totalCostHistorico += costo * item.cantidad;
    });
    const gananciaBruta = totalRevenueHistorico - totalCostHistorico;
    const margenBrutoGlobal = totalRevenueHistorico > 0
      ? Math.round((gananciaBruta / totalRevenueHistorico) * 10000) / 100
      : 0;

    // -- Punto de equilibrio --
    // Margen de contribución = (venta - costo variable) / venta (últimos 6 meses)
    const ventaItems6meses = await prisma.ventaItem.findMany({
      where: { venta: { fecha: { gte: fechaDesde, lt: fechaHasta } } },
      select: {
        cantidad: true,
        precioUnitario: true,
        subtotal: true,
        producto: { select: { precioCompra: true } },
      },
    });
    let totalVenta6 = 0;
    let totalCosto6 = 0;
    ventaItems6meses.forEach((item) => {
      const rev = item.subtotal || item.cantidad * item.precioUnitario;
      totalVenta6 += rev;
      const costo = item.producto?.precioCompra || item.precioUnitario * 0.6;
      totalCosto6 += costo * item.cantidad;
    });
    const margenContribucion = totalVenta6 > 0 ? (totalVenta6 - totalCosto6) / totalVenta6 : 0.4;
    const ventasBreakEven = margenContribucion > 0
      ? Math.round((gastosRecurrentesMensuales / margenContribucion) * 100) / 100
      : null;
    const cubierto = promedioVentasMensual > 0 && ventasBreakEven !== null
      ? Math.round((promedioVentasMensual / ventasBreakEven) * 10000) / 100
      : null;

    // -- Rotación de inventario (últimos 30 días) --
    const hace30Dias = new Date();
    hace30Dias.setDate(hace30Dias.getDate() - 30);
    const rotacionAgrupada = await prisma.ventaItem.groupBy({
      by: ['productoId'],
      where: { venta: { fecha: { gte: hace30Dias } } },
      _sum: { cantidad: true },
    });
    const rotacionIds = rotacionAgrupada.map((r) => r.productoId).filter((id) => Number.isInteger(id));
    const productosRotacion = rotacionIds.length > 0 ? await prisma.producto.findMany({
      where: { id: { in: rotacionIds } },
      select: { id: true, nombre: true, stock: true, precioCompra: true },
    }) : [];
    const prodRotMap = Object.fromEntries(productosRotacion.map((p) => [p.id, p]));
    const rotacionInventario = rotacionAgrupada
      .map((r) => {
        const prod = prodRotMap[r.productoId];
        if (!prod) return null;
        const unidades = r._sum.cantidad || 0;
        const stock = prod.stock || 0;
        // Días de stock restante al ritmo actual de ventas
        const diasStock = unidades > 0 && stock > 0 ? Math.round(stock / (unidades / 30)) : null;
        return {
          _id: prod.id,
          nombre: prod.nombre,
          stockActual: stock,
          unidadesVendidas30d: unidades,
          diasStock,
          capitalInmovilizado: Math.round(stock * (prod.precioCompra || 0) * 100) / 100,
        };
      })
      .filter(Boolean)
      .sort((a, b) => b.unidadesVendidas30d - a.unidadesVendidas30d)
      .slice(0, 15);

    const metricas = {
      roi: {
        valorInventario: Math.round(valorInventario * 100) / 100,
        gananciaInventario: Math.round(gananciaInventario * 100) / 100,
        roiPorcentaje: roiInventario,
      },
      margenBruto: {
        totalVentas: Math.round(totalRevenueHistorico * 100) / 100,
        totalCostos: Math.round(totalCostHistorico * 100) / 100,
        gananciaBruta: Math.round(gananciaBruta * 100) / 100,
        margenPorcentaje: margenBrutoGlobal,
      },
      breakEven: {
        costosRecurrentesMensuales: Math.round(gastosRecurrentesMensuales * 100) / 100,
        margenContribucionPromedio: Math.round(margenContribucion * 10000) / 100,
        ventasNecesarias: ventasBreakEven,
        cubiertoPorcentaje: cubierto,
      },
      rotacionInventario,
    };

    // ========================================
    // 11. Rentabilidad por cliente (top 10)
    // ========================================
    const clientesConVentas = await prisma.cliente.findMany({
      where: {
        ...(req.tenantId ? { tenantId: req.tenantId } : {})
      },
      include: {
        ventas: {
          include: {
            items: {
              include: {
                producto: { select: { precioCompra: true, precio: true } },
              },
            },
            cuotas: true,
          },
        },
      },
    });

    const rentabilidadClientes = clientesConVentas
      .map(c => {
        let totalVentas = 0;
        let totalCosto = 0;
        let totalPagado = 0;
        let cantidadVentas = c.ventas.length;

        c.ventas.forEach(v => {
          totalVentas += v.total;
          v.items.forEach(item => {
            const costo = item.producto?.precioCompra || (item.precioUnitario * 0.6);
            totalCosto += costo * item.cantidad;
          });
          v.cuotas.forEach(cu => {
            if (cu.pagada) totalPagado += cu.monto;
          });
        });

        const gananciaReal = totalVentas - totalCosto;
        const margen = totalVentas > 0 ? Math.round((gananciaReal / totalVentas) * 10000) / 100 : 0;

        return {
          _id: c.id,
          nombre: c.nombre,
          apellido: c.apellido || '',
          cantidadVentas,
          totalComprado: Math.round(totalVentas * 100) / 100,
          totalCosto: Math.round(totalCosto * 100) / 100,
          gananciaReal: Math.round(gananciaReal * 100) / 100,
          margen,
          totalPagado: Math.round(totalPagado * 100) / 100,
          deudaPendiente: Math.round((totalVentas - totalPagado) * 100) / 100,
        };
      })
      .filter(c => c.cantidadVentas > 0)
      .sort((a, b) => b.gananciaReal - a.gananciaReal)
      .slice(0, 15);

    // ========================================
    // 12. Comparación estacional (hemisferio sur)
    // Verano: Dic-Ene-Feb | Otoño: Mar-Abr-May | Invierno: Jun-Jul-Ago | Primavera: Sep-Oct-Nov
    // ========================================
    const getEstacion = (mes) => {
      if ([12, 1, 2].includes(mes)) return 'verano';
      if ([3, 4, 5].includes(mes)) return 'otono';
      if ([6, 7, 8].includes(mes)) return 'invierno';
      return 'primavera';
    };

    const hace2Anios = new Date();
    hace2Anios.setFullYear(hace2Anios.getFullYear() - 2);
    hace2Anios.setDate(1);
    hace2Anios.setHours(0, 0, 0, 0);

    const [cuotasEstacional, egresoEstacional] = await Promise.all([
      prisma.cuota.findMany({
        where: { pagada: true, fechaPago: { gte: hace2Anios } },
        select: { monto: true, fechaPago: true },
      }),
      prisma.stockMovement.findMany({
        where: {
          date: { gte: hace2Anios },
          OR: [{ tipo: 'compra' }, { tipo: null, difference: { gt: 0 } }],
        },
        select: { difference: true, precioCompra: true, date: true, producto: { select: { precio: true, precioCompra: true } } },
      }),
    ]);

    const estacionalData = {};

    cuotasEstacional.forEach((c) => {
      if (!c.fechaPago) return;
      const mes = c.fechaPago.getMonth() + 1;
      // Diciembre pertenece al verano del año siguiente
      const anio = mes === 12 ? c.fechaPago.getFullYear() + 1 : c.fechaPago.getFullYear();
      const estacion = getEstacion(mes);
      if (!estacionalData[anio]) estacionalData[anio] = {};
      if (!estacionalData[anio][estacion]) estacionalData[anio][estacion] = { ingresos: 0, egresos: 0 };
      estacionalData[anio][estacion].ingresos += c.monto;
    });

    egresoEstacional.forEach((m) => {
      const mes = m.date.getMonth() + 1;
      const anio = mes === 12 ? m.date.getFullYear() + 1 : m.date.getFullYear();
      const estacion = getEstacion(mes);
      if (!estacionalData[anio]) estacionalData[anio] = {};
      if (!estacionalData[anio][estacion]) estacionalData[anio][estacion] = { ingresos: 0, egresos: 0 };
      const costo = m.precioCompra || m.producto?.precioCompra || (m.producto?.precio || 0) * 0.6;
      estacionalData[anio][estacion].egresos += Math.abs(m.difference) * costo;
    });

    // Redondear y calcular balance por estación/año
    Object.keys(estacionalData).forEach((anio) => {
      ['verano', 'otono', 'invierno', 'primavera'].forEach((est) => {
        if (!estacionalData[anio][est]) return;
        const s = estacionalData[anio][est];
        s.ingresos = Math.round(s.ingresos * 100) / 100;
        s.egresos = Math.round(s.egresos * 100) / 100;
        s.balance = Math.round((s.ingresos - s.egresos) * 100) / 100;
      });
    });

    const mesActualNum = ahora.getMonth() + 1;
    const estacionActual = getEstacion(mesActualNum);
    const anioActualNum = ahora.getFullYear();

    // ========================================
    // 13. Devoluciones del mes (rubro ropa)
    // ========================================
    const inicioMesActualDev = new Date(ahora.getFullYear(), ahora.getMonth(), 1);
    const tenantId = req.tenantId;
    const devWhere = { fecha: { gte: inicioMesActualDev } };
    if (tenantId) devWhere.tenantId = tenantId;
    const devolucionesMes = await prisma.devolucion.aggregate({
      where: devWhere,
      _count: { id: true },
      _sum: { montoDevuelto: true, montoCobrado: true },
    }).catch(() => null); // silencia si la tabla no existe en otro entorno

    res.json({
      resumen: {
        totalVentas: ventasHoy._count || 0,
        montoVentas: Math.round((ventasHoy._sum.total || 0) * 100) / 100,
        totalCobrado: Math.round(totalCobradoHoy * 100) / 100,
        totalEgresos: Math.round(egresosHoy * 100) / 100,
        deudaTotal: Math.round(deudaTotal * 100) / 100,
        totalClientes,
        totalProductos: totalProductosCount,
        totalSueldosMensual: Math.round(totalSueldosMensual * 100) / 100,
        sueldoDiario: Math.round(sueldoDiario * 100) / 100,
        cantidadEmpleados: empleadosActivos.length,
        totalGastosFijos: Math.round(totalGastosFijos * 100) / 100,
        gastosRecurrentesMensuales: Math.round(gastosRecurrentesMensuales * 100) / 100,
        promedioVentasMensual,
      },
      topDeudores: topDeudoresNorm,
      topProductos,
      balanceMensual,
      productosConMargen,
      historialPrecios,
      flujoCaja,
      rentabilidadClientes,
      gastosFijosPorCategoria,
      metricas,
      comparacionEstacional: {
        data: estacionalData,
        estacionActual,
        anioActual: anioActualNum,
      },
      devoluciones: devolucionesMes ? {
        totalMes:       devolucionesMes._count.id || 0,
        devueltoMes:    Math.round((devolucionesMes._sum.montoDevuelto || 0) * 100) / 100,
        cobradoMes:     Math.round((devolucionesMes._sum.montoCobrado || 0) * 100) / 100,
        impactoNetoMes: Math.round(((devolucionesMes._sum.montoCobrado || 0) - (devolucionesMes._sum.montoDevuelto || 0)) * 100) / 100,
      } : null,
    });
  } catch (err) {
    console.error('Error al obtener estadisticas:', err);
    res.status(500).json({ error: err.message });
  }
});

// ========================================
// GET /sugerencias — Reglas de negocio simples (sin ML)
// Analiza ventas, stock, deuda y gastos para dar consejos accionables
// ========================================
router.get('/sugerencias', async (req, res) => {
  try {
    const ahora = new Date();
    const hace30Dias = new Date(ahora.getTime() - 30 * 24 * 60 * 60 * 1000);
    const hace60Dias = new Date(ahora.getTime() - 60 * 24 * 60 * 60 * 1000);
    const hace180Dias = new Date(ahora.getTime() - 180 * 24 * 60 * 60 * 1000);
    const inicioHoy = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate());
    const inicioMesActual = new Date(ahora.getFullYear(), ahora.getMonth(), 1);
    const inicioMesAnterior = new Date(ahora.getFullYear(), ahora.getMonth() - 1, 1);

    const [
      productos,
      gastosFijos,
      empleados,
      cuotasMesActual,
      cuotasMesAnterior,
      ventasDirectasMesActual,
      ventasDirectasMesAnterior,
      cuotasSinPagar,
      ventaItems30d,
      // Nuevas alertas
      stockAgotadoHoy,
      ventasHoyCount,
      egresosDelMes,
      clientesConCompras,
      cuotasSinPagarRecientes,
    ] = await Promise.all([
      prisma.producto.findMany({
        where: { precioCompra: { not: null, gt: 0 } },
        select: { id: true, precio: true, precioCompra: true, stock: true },
      }),
      prisma.gastoFijo.findMany({ where: { activo: true } }),
      prisma.empleado.findMany({ where: { activo: true }, select: { sueldo: true } }),
      prisma.cuota.findMany({
        where: { pagada: true, fechaPago: { gte: inicioMesActual } },
        select: { monto: true },
      }),
      prisma.cuota.findMany({
        where: { pagada: true, fechaPago: { gte: inicioMesAnterior, lt: inicioMesActual } },
        select: { monto: true },
      }),
      prisma.stockMovement.findMany({
        where: { tipo: 'venta', date: { gte: inicioMesActual } },
        select: { difference: true, precioVenta: true, date: true, producto: { select: { precio: true } } },
      }),
      prisma.stockMovement.findMany({
        where: { tipo: 'venta', date: { gte: inicioMesAnterior, lt: inicioMesActual } },
        select: { difference: true, precioVenta: true, producto: { select: { precio: true } } },
      }),
      prisma.cuota.findMany({
        where: {
          pagada: false,
          venta: { fecha: { lt: hace30Dias } },
        },
        include: { venta: { select: { clienteId: true } } },
      }),
      prisma.ventaItem.findMany({
        where: { venta: { fecha: { gte: hace30Dias } } },
        select: { productoId: true },
      }),
      // Alerta 1: productos que llegaron a 0 stock hoy
      prisma.stockMovement.findMany({
        where: { tipo: 'venta', date: { gte: inicioHoy }, newStock: { lte: 0 } },
        distinct: ['productId'],
        select: { productId: true, producto: { select: { nombre: true } } },
      }),
      // Alerta 2: ventas de hoy (para detectar "día sin ventas")
      prisma.venta.count({ where: { fecha: { gte: inicioHoy } } }),
      // Alerta 6: egresos reales registrados este mes
      prisma.egresoReal.count({ where: { fecha: { gte: inicioMesActual } } }),
      // Alerta 4: clientes activos (compraron en últimos 180 días)
      prisma.venta.groupBy({
        by: ['clienteId'],
        where: { clienteId: { not: null }, fecha: { gte: hace180Dias } },
        _max: { fecha: true },
      }),
      // Alerta 5: cuotas sin pagar de ventas recientes (para "vencida inminente")
      prisma.cuota.findMany({
        where: {
          pagada: false,
          venta: { fecha: { gte: hace180Dias, lt: ahora } },
        },
        select: { id: true, monto: true, numeroCuota: true, venta: { select: { fecha: true, clienteId: true } } },
      }),
    ]);

    // Calcular días de actividad real en el mes actual
    const diasConVentas = new Set(
      ventasDirectasMesActual.map((m) => new Date(m.date).toDateString())
    ).size;
    const diasDesdeInicioActividad = diasConVentas > 0 ? diasConVentas : 0;

    const sugerencias = [];

    // ── Calcular ingresos mensuales ──
    const calcMovIngresos = (movs) =>
      movs.reduce((sum, m) => sum + Math.abs(m.difference) * (m.precioVenta || m.producto?.precio || 0), 0);

    const ingresosMesActual =
      cuotasMesActual.reduce((s, c) => s + c.monto, 0) + calcMovIngresos(ventasDirectasMesActual);
    const ingresosMesAnterior =
      cuotasMesAnterior.reduce((s, c) => s + c.monto, 0) + calcMovIngresos(ventasDirectasMesAnterior);

    const totalGastosFijos = gastosFijos.reduce((s, g) => s + g.monto, 0);
    const totalSueldos = empleados.reduce((s, e) => s + e.sueldo, 0);
    const gastosMensuales = totalGastosFijos + totalSueldos;

    // ── Factores de tiempo del mes ──
    const diaActual = ahora.getDate();
    const diasEnMes = new Date(ahora.getFullYear(), ahora.getMonth() + 1, 0).getDate();

    // Proyección usando días con actividad real (no días calendario)
    // Solo proyectar si hay >= 5 días con ventas; caso contrario usar mes anterior
    const ingresosProyectados = diasDesdeInicioActividad >= 5
      ? Math.round((ingresosMesActual / diasDesdeInicioActividad) * diasEnMes)
      : null;

    // Referencia confiable: proyección si hay suficientes datos, sino mes anterior
    const referenciaIngresos = ingresosProyectados ?? ingresosMesAnterior;

    const ingresoPromedio = ingresosMesAnterior > 0
      ? (ingresosMesAnterior + (ingresosProyectados ?? ingresosMesAnterior)) / 2
      : ingresosProyectados ?? 0;

    // ── Regla 1: Ventas cayeron > 20% ──
    // Solo comparar si estamos suficientemente avanzados Y hay suficiente historial
    if (diaActual >= 10 && diasDesdeInicioActividad >= 7 && ingresosMesAnterior > 0) {
      const mesAnteriorProrrateado = (ingresosMesAnterior / diasEnMes) * diaActual;
      if (ingresosMesActual < mesAnteriorProrrateado * 0.8) {
        const caida = Math.round((1 - ingresosMesActual / mesAnteriorProrrateado) * 100);
        sugerencias.push({
          tipo: 'alerta',
          prioridad: 1,
          mensaje: `Las ventas de este mes bajaron un ${caida}% respecto al mismo período del mes anterior`,
          accion: 'Revisá el historial de ventas y buscá tendencias',
          ruta: '/estadisticas',
        });
      }
    }

    // ── Regla 2: Balance negativo (gastos > ingresos proyectados) ──
    // Solo mostrar si tenemos referencia confiable (proyección con >= 5 días O mes anterior)
    if (referenciaIngresos > 0 && gastosMensuales > referenciaIngresos) {
      const deficit = Math.round(gastosMensuales - referenciaIngresos);
      const faltanDatos = diasDesdeInicioActividad < 5;
      if (!faltanDatos) {
        sugerencias.push({
          tipo: 'alerta',
          prioridad: 2,
          mensaje: ingresosProyectados
            ? `Los gastos fijos ($${gastosMensuales.toLocaleString('es-AR')}) superan la proyección de ingresos de este mes (déficit estimado: $${deficit.toLocaleString('es-AR')})`
            : `Los gastos fijos ($${gastosMensuales.toLocaleString('es-AR')}) superaron los ingresos del mes anterior ($${referenciaIngresos.toLocaleString('es-AR')})`,
          accion: 'Revisá tus gastos fijos y sueldos',
          ruta: '/gastos',
        });
      }
    }

    // ── Regla 3: Gastos > 40% del ingreso de referencia ──
    if (diasDesdeInicioActividad >= 5 && referenciaIngresos > 0 && gastosMensuales > referenciaIngresos * 0.4 && gastosMensuales <= referenciaIngresos) {
      const porcentaje = Math.round((gastosMensuales / referenciaIngresos) * 100);
      // Solo mostrar si los gastos son significativos pero no ya cubiertos por regla 2
      if (porcentaje > 40) {
        sugerencias.push({
          tipo: 'alerta',
          prioridad: 2,
          mensaje: `Gastos fijos y sueldos representan el ${porcentaje}% de tus ingresos${diaActual < 10 ? ' del mes anterior' : ' proyectados'}`,
          accion: 'Analizá si podés reducir algún gasto fijo',
          ruta: '/gastos',
        });
      }
    }

    // ── Regla 4: Clientes con cuotas vencidas hace +30 días ──
    const clientesConDeuda = new Set(cuotasSinPagar.map((c) => c.venta?.clienteId).filter(Boolean));
    if (clientesConDeuda.size > 0) {
      const totalVencido = Math.round(cuotasSinPagar.reduce((s, c) => s + c.monto, 0));
      sugerencias.push({
        tipo: 'alerta',
        prioridad: 2,
        mensaje: `${clientesConDeuda.size} cliente${clientesConDeuda.size > 1 ? 's tienen' : ' tiene'} cuotas vencidas hace más de 30 días ($${totalVencido.toLocaleString('es-AR')})`,
        accion: 'Contactá a los clientes con deuda pendiente',
        ruta: '/clientes',
      });
    }

    // ── Regla 5: Productos sin stock que se vendieron en los últimos 30 días ──
    const vendidosIds = new Set(ventaItems30d.map((v) => v.productoId));
    const sinStockVendidos = productos.filter((p) => p.stock <= 0 && vendidosIds.has(p.id));
    if (sinStockVendidos.length > 0) {
      sugerencias.push({
        tipo: 'oportunidad',
        prioridad: 1,
        mensaje: `${sinStockVendidos.length} producto${sinStockVendidos.length > 1 ? 's vendidos' : ' vendido'} en el último mes está${sinStockVendidos.length > 1 ? 'n' : ''} sin stock`,
        accion: 'Reabastecé esos productos para no perder ventas',
        ruta: '/stock-bajo',
      });
    }

    // ── Regla 6: Margen promedio bajo (< 20%) ──
    const margenes = productos
      .filter((p) => p.precioCompra > 0)
      .map((p) => ((p.precio - p.precioCompra) / p.precioCompra) * 100);

    if (margenes.length > 0) {
      const margenPromedio = margenes.reduce((s, m) => s + m, 0) / margenes.length;
      if (margenPromedio < 20) {
        sugerencias.push({
          tipo: 'oportunidad',
          prioridad: 2,
          mensaje: `El margen promedio de tus productos es del ${Math.round(margenPromedio)}% — considerá ajustar precios de venta`,
          accion: 'Usá el ajuste masivo de precios',
          ruta: '/estadisticas',
        });
      }

      // ── Regla 7: Productos con margen < 10% ──
      const bajisimos = productos.filter(
        (p) => p.precioCompra > 0 && ((p.precio - p.precioCompra) / p.precioCompra) * 100 < 10,
      );
      if (bajisimos.length > 0) {
        sugerencias.push({
          tipo: 'oportunidad',
          prioridad: 3,
          mensaje: `${bajisimos.length} producto${bajisimos.length > 1 ? 's tienen' : ' tiene'} un margen menor al 10%`,
          accion: 'Revisá sus precios de compra y venta',
          ruta: '/estadisticas',
        });
      }
    }

    // ── Regla 8: Capital inmovilizado en stock > 3 meses de ingresos ──
    if (ingresoPromedio > 0) {
      const capitalInmovilizado = productos.reduce((s, p) => s + p.stock * (p.precioCompra || 0), 0);
      if (capitalInmovilizado > ingresoPromedio * 3) {
        sugerencias.push({
          tipo: 'info',
          prioridad: 3,
          mensaje: `Tenés $${Math.round(capitalInmovilizado).toLocaleString('es-AR')} inmovilizados en stock (más de 3 meses de ingresos)`,
          accion: 'Considerá promocionar los productos con mayor stock parado',
          ruta: '/productos',
        });
      }
    }

    // ── Regla 9: Ajustes de precios por inflación ──
    try {
      const inicioMesActual2 = new Date(ahora.getFullYear(), ahora.getMonth(), 1);
      const ajustesMesActual = await prisma.historialPrecio.findMany({
        where: {
          motivo: { startsWith: 'ajuste_inflacion_' },
          fecha: { gte: inicioMesActual2 },
        },
        select: { fecha: true, motivo: true },
        distinct: ['motivo'],
        orderBy: { fecha: 'asc' },
      });

      if (ajustesMesActual.length >= 2) {
        // Ajuste duplicado este mes
        sugerencias.push({
          tipo: 'alerta',
          prioridad: 2,
          mensaje: `Aplicaste ${ajustesMesActual.length} ajustes de precios este mes — revisá si es necesario hacerlo nuevamente`,
          accion: 'Ver historial de ajustes de precios',
          ruta: '/estadisticas',
        });
      }

      // Si no hubo ajuste en > 45 días, sugerir
      const hace45Dias = new Date(ahora.getTime() - 45 * 24 * 60 * 60 * 1000);
      const ultimoAjuste = await prisma.historialPrecio.findFirst({
        where: { motivo: { startsWith: 'ajuste_inflacion_' } },
        orderBy: { fecha: 'desc' },
      });
      if (!ultimoAjuste || ultimoAjuste.fecha < hace45Dias) {
        sugerencias.push({
          tipo: 'oportunidad',
          prioridad: 2,
          mensaje: ultimoAjuste
            ? `Hace más de 45 días que no ajustás los precios por inflación`
            : `Aún no registrás ningún ajuste de precios por inflación`,
          accion: 'Ajustá precios por IPC desde Reportes',
          ruta: '/estadisticas',
        });
      }
    } catch (e) { /* historialPrecio puede no existir */ }

    sugerencias.sort((a, b) => a.prioridad - b.prioridad);

    // ══════════════════════════════════════════════════════
    // BLOQUE 2: Alertas operativas (tiempo real)
    // ══════════════════════════════════════════════════════

    // ── Alerta A: Stock agotado hoy ──
    if (stockAgotadoHoy.length > 0) {
      const nombres = stockAgotadoHoy.slice(0, 3).map((m) => m.producto?.nombre).filter(Boolean).join(', ');
      const resto = stockAgotadoHoy.length > 3 ? ` y ${stockAgotadoHoy.length - 3} más` : '';
      sugerencias.unshift({
        tipo: 'alerta',
        prioridad: 0,
        mensaje: `${stockAgotadoHoy.length} producto${stockAgotadoHoy.length > 1 ? 's' : ''} se quedaron sin stock hoy: ${nombres}${resto}`,
        accion: 'Reponer stock ahora',
        ruta: '/stock-bajo',
      });
    }

    // ── Alerta B: Día sin ninguna venta (después del mediodía) ──
    const horaActual = ahora.getHours();
    if (ventasHoyCount === 0 && horaActual >= 12 && diasDesdeInicioActividad >= 3) {
      sugerencias.unshift({
        tipo: 'alerta',
        prioridad: 0,
        mensaje: 'Hoy no se registró ninguna venta todavía',
        accion: 'Registrar una venta',
        ruta: '/ventas',
      });
    }

    // ── Alerta C: Cuotas que vencen esta semana (0–30 días, antes del rango de Regla 4) ──
    const TRENTA_DIAS_MS = 30 * 24 * 60 * 60 * 1000;
    const SIETE_DIAS_MS = 7 * 24 * 60 * 60 * 1000;
    const cuotasProximasAVencer = cuotasSinPagarRecientes.filter((c) => {
      const fechaVenta = new Date(c.venta.fecha);
      const dueDate = new Date(fechaVenta.getTime() + c.numeroCuota * TRENTA_DIAS_MS);
      // Vence en los próximos 7 días o ya venció hace menos de 30 días (no cubierto por Regla 4)
      return dueDate >= hace30Dias && dueDate <= new Date(ahora.getTime() + SIETE_DIAS_MS);
    });

    if (cuotasProximasAVencer.length > 0) {
      const totalMonto = Math.round(cuotasProximasAVencer.reduce((s, c) => s + c.monto, 0));
      const vencenHoy = cuotasProximasAVencer.filter((c) => {
        const dueDate = new Date(new Date(c.venta.fecha).getTime() + c.numeroCuota * TRENTA_DIAS_MS);
        return dueDate <= ahora && dueDate >= inicioHoy;
      }).length;
      sugerencias.unshift({
        tipo: 'alerta',
        prioridad: 0,
        mensaje: vencenHoy > 0
          ? `${vencenHoy} cuota${vencenHoy > 1 ? 's' : ''} vence${vencenHoy > 1 ? 'n' : ''} hoy — $${totalMonto.toLocaleString('es-AR')} a cobrar`
          : `${cuotasProximasAVencer.length} cuota${cuotasProximasAVencer.length > 1 ? 's' : ''} vence${cuotasProximasAVencer.length > 1 ? 'n' : ''} esta semana — $${totalMonto.toLocaleString('es-AR')}`,
        accion: 'Ver cuentas corrientes',
        ruta: '/clientes',
      });
    }

    // ── Alerta D: Clientes que no compran hace 60+ días (retención) ──
    const clientesSinComprarReciente = clientesConCompras.filter(
      (c) => new Date(c._max.fecha) < hace60Dias,
    );
    if (clientesSinComprarReciente.length >= 3) {
      sugerencias.push({
        tipo: 'oportunidad',
        prioridad: 3,
        mensaje: `${clientesSinComprarReciente.length} cliente${clientesSinComprarReciente.length > 1 ? 's' : ''} no compraron en los últimos 60 días`,
        accion: 'Ver clientes y contactarlos',
        ruta: '/clientes',
      });
    }

    // ── Alerta E: Gastos del mes sin registrar ──
    const hayGastosFijosConfigurados = gastosFijos.length > 0;
    if (hayGastosFijosConfigurados && egresosDelMes === 0 && ahora.getDate() >= 5) {
      sugerencias.push({
        tipo: 'info',
        prioridad: 3,
        mensaje: 'Todavía no registraste ningún gasto real este mes',
        accion: 'Registrar egresos en el Libro de Cuentas',
        ruta: '/libro-cuentas',
      });
    }

    // ── Alerta F: Vencimiento del certificado ARCA ──
    try {
      const { arca: arcaConfig } = require('../tenant.config');
      if (arcaConfig.certPath && arcaConfig.production) {
        const fs = require('fs');
        const crypto = require('crypto');
        if (fs.existsSync(arcaConfig.certPath)) {
          const certPem = fs.readFileSync(arcaConfig.certPath, 'utf8');
          const cert = new crypto.X509Certificate(certPem);
          const validTo = new Date(cert.validTo);
          const diasRestantes = Math.ceil((validTo - ahora) / (24 * 60 * 60 * 1000));
          if (diasRestantes <= 60) {
            sugerencias.unshift({
              tipo: diasRestantes <= 15 ? 'alerta' : 'info',
              prioridad: diasRestantes <= 15 ? 0 : 1,
              mensaje: diasRestantes <= 0
                ? `¡El certificado digital de ARCA venció! No podés emitir facturas hasta renovarlo`
                : `El certificado digital de ARCA vence en ${diasRestantes} días (${validTo.toLocaleDateString('es-AR')})`,
              accion: diasRestantes <= 0 ? 'Renovar certificado urgente' : 'Renovar certificado en ARCA',
              ruta: '/configuracion',
            });
          }
        }
      }
    } catch (_) { /* el cert puede no existir o no ser parseable */ }

    // Re-ordenar con las alertas del bloque 2 incorporadas
    sugerencias.sort((a, b) => a.prioridad - b.prioridad);

    res.json({ sugerencias });
  } catch (err) {
    console.error('Error al obtener sugerencias:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
