/**
 * Reglas de negocio de socios: estado de la membresía, deuda y control de acceso.
 */
const prisma = require('../prisma/client');
const { hoyDB, hoyISO, isoDeDB, diasEntre, rangoLocal, inicioSemanaLocal } = require('./fechas');

/** Include de Prisma con las últimas membresías activas (suficiente para calcular el estado). */
const INCLUDE_MEMBRESIAS = {
  membresias: {
    where: { estado: 'activa' },
    orderBy: { fechaFin: 'desc' },
    take: 3,
    include: { plan: { select: { id: true, nombre: true, accesosSemana: true } } },
  },
};

/**
 * Estado de la membresía de un socio (requiere INCLUDE_MEMBRESIAS).
 * estado: 'activo' | 'por_vencer' | 'vencido' | 'sin_plan' | 'baja'
 */
function resumenMembresia(socio, cfg, hoy = hoyDB()) {
  const membresias = socio.membresias || [];
  const ultima = membresias[0];
  const actual = membresias.find((m) => m.fechaInicio <= hoy && m.fechaFin >= hoy) || null;

  const base = {
    estado: 'sin_plan',
    plan: null,
    vence: null,
    diasRestantes: null,
    membresiaId: null,
    accesosSemana: null,
  };
  if (ultima) {
    const ref = actual || ultima;
    Object.assign(base, {
      plan: ref.plan?.nombre || null,
      accesosSemana: ref.plan?.accesosSemana ?? null,
      membresiaId: ref.id,
      vence: isoDeDB(ultima.fechaFin),
      diasRestantes: diasEntre(hoy, ultima.fechaFin),
    });
    if (actual) base.estado = base.diasRestantes <= cfg.diasAvisoVencimiento ? 'por_vencer' : 'activo';
    else base.estado = 'vencido';
  }
  if (!socio.activo) base.estado = 'baja';
  return base;
}

/** Saldo adeudado por socio: precio de membresías activas menos lo pagado. Devuelve Map socioId → saldo. */
async function saldosPorSocio(socioIds) {
  const filtroSocio = socioIds ? { socioId: { in: socioIds } } : {};
  const [cargos, pagos] = await Promise.all([
    prisma.membresia.groupBy({
      by: ['socioId'],
      where: { estado: 'activa', ...filtroSocio },
      _sum: { precio: true },
    }),
    prisma.pago.groupBy({
      by: ['socioId'],
      where: { membresia: { estado: 'activa' }, ...filtroSocio },
      _sum: { monto: true },
    }),
  ]);
  const saldos = new Map();
  for (const c of cargos) saldos.set(c.socioId, c._sum.precio || 0);
  for (const p of pagos) saldos.set(p.socioId, (saldos.get(p.socioId) || 0) - (p._sum.monto || 0));
  for (const [k, v] of saldos) {
    if (v < 0.5) saldos.delete(k); // redondeos / pagos a favor
    else saldos.set(k, Math.round(v * 100) / 100);
  }
  return saldos;
}

function esCumpleanos(socio, iso = hoyISO()) {
  return Boolean(socio.fechaNacimiento) && isoDeDB(socio.fechaNacimiento).slice(5) === iso.slice(5);
}

/**
 * Evalúa si un socio puede ingresar hoy.
 * `motivos` bloquean el ingreso (se pueden forzar); `alertas` sólo informan.
 */
async function evaluarAcceso(socioId, cfg, { verFinanzas = true } = {}) {
  const socio = await prisma.socio.findUnique({ where: { id: socioId }, include: INCLUDE_MEMBRESIAS });
  if (!socio) return null;

  const hoy = hoyDB();
  const resumen = resumenMembresia(socio, cfg, hoy);
  const [asistenciasSemana, ingresoHoy, saldos] = await Promise.all([
    prisma.asistencia.count({ where: { socioId, fecha: { gte: inicioSemanaLocal() } } }),
    prisma.asistencia.findFirst({ where: { socioId, fecha: rangoLocal(hoyISO()) }, orderBy: { fecha: 'desc' } }),
    saldosPorSocio([socioId]),
  ]);

  const motivos = [];
  const alertas = [];

  if (resumen.estado === 'baja') motivos.push('El socio está dado de baja');
  else if (resumen.estado === 'sin_plan') motivos.push('No tiene ninguna membresía');
  else if (resumen.estado === 'vencido') {
    const diasVencido = -resumen.diasRestantes;
    if (diasVencido > cfg.diasGracia) motivos.push(`Membresía vencida hace ${diasVencido} día(s)`);
    else alertas.push(`Membresía vencida hace ${diasVencido} día(s) — en período de gracia`);
  } else if (resumen.estado === 'por_vencer') {
    alertas.push(resumen.diasRestantes === 0 ? 'La membresía vence hoy' : `La membresía vence en ${resumen.diasRestantes} día(s)`);
  }

  if (resumen.accesosSemana && !ingresoHoy && asistenciasSemana >= resumen.accesosSemana) {
    motivos.push(`Ya usó sus ${resumen.accesosSemana} ingresos de esta semana`);
  }

  const aptoVencido = !socio.aptoMedicoVence || socio.aptoMedicoVence < hoy;
  if (aptoVencido) {
    const msg = socio.aptoMedicoVence ? 'Apto médico vencido' : 'Sin apto médico cargado';
    if (cfg.exigirAptoMedico) motivos.push(msg);
    else alertas.push(msg);
  }

  const saldo = saldos.get(socioId) || 0;
  if (saldo > 0 && verFinanzas) alertas.push(`Tiene saldo pendiente de $${saldo.toLocaleString('es-AR')}`);
  if (esCumpleanos(socio)) alertas.push('¡Hoy cumple años! 🎂');

  return {
    socio: {
      id: socio.id,
      nombre: socio.nombre,
      apellido: socio.apellido,
      dni: socio.dni,
      telefono: socio.telefono,
      aptoMedicoVence: socio.aptoMedicoVence,
      observaciones: socio.observaciones,
    },
    membresia: resumen,
    saldo: verFinanzas ? saldo : null,
    asistenciasSemana,
    ingresoHoy,
    permitido: motivos.length === 0,
    motivos,
    alertas,
  };
}

module.exports = { INCLUDE_MEMBRESIAS, resumenMembresia, saldosPorSocio, evaluarAcceso, esCumpleanos };
