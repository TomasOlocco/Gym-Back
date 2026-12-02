/**
 * Manejo de fechas.
 *
 * - Los campos "sólo fecha" (@db.Date) se guardan como medianoche UTC (2026-03-01T00:00:00Z)
 *   y viajan desde/hacia el front como 'YYYY-MM-DD'.
 * - Los timestamps (asistencias, pagos) se comparan contra el día local del gimnasio,
 *   definido por la variable TZ (ver index.js).
 */
const { badRequest } = require('./http');

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DIA_MS = 86_400_000;

/** Fecha local como 'YYYY-MM-DD'. */
function hoyISO(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 'YYYY-MM-DD' → Date a medianoche UTC (para campos @db.Date). */
const fechaDB = (iso) => new Date(`${iso}T00:00:00.000Z`);

/** Hoy como Date para campos @db.Date. */
const hoyDB = () => fechaDB(hoyISO());

/** Date de campo @db.Date → 'YYYY-MM-DD'. */
const isoDeDB = (date) => date.toISOString().slice(0, 10);

/** Suma días a un Date de campo @db.Date. */
const sumarDias = (date, dias) => new Date(date.getTime() + dias * DIA_MS);

/** Diferencia en días entre dos Date de campos @db.Date (b - a). */
const diasEntre = (a, b) => Math.round((b.getTime() - a.getTime()) / DIA_MS);

/** Rango local [desde, hasta] (ambos inclusive, 'YYYY-MM-DD') como filtro de timestamps. */
function rangoLocal(desdeISO, hastaISO = desdeISO) {
  const [y1, m1, d1] = desdeISO.split('-').map(Number);
  const [y2, m2, d2] = hastaISO.split('-').map(Number);
  return { gte: new Date(y1, m1 - 1, d1), lt: new Date(y2, m2 - 1, d2 + 1) };
}

/** Lunes 00:00 local de la semana en curso. */
function inicioSemanaLocal(d = new Date()) {
  const dia = d.getDay() === 0 ? 7 : d.getDay();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - (dia - 1));
}

/** Día de semana ISO (1 = lunes … 7 = domingo) de una fecha 'YYYY-MM-DD'. */
function diaSemanaISO(iso) {
  const d = fechaDB(iso).getUTCDay();
  return d === 0 ? 7 : d;
}

/** Valida una fecha de input y la devuelve como 'YYYY-MM-DD'. */
function parseISO(value, campo, { required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw badRequest(`${campo} es obligatoria`);
    return null;
  }
  const s = String(value).slice(0, 10);
  if (!ISO_DATE.test(s) || Number.isNaN(fechaDB(s).getTime())) throw badRequest(`${campo} inválida`);
  return s;
}

/** Igual que parseISO pero devuelve el Date para @db.Date. */
function parseFechaDB(value, campo, opts) {
  const iso = parseISO(value, campo, opts);
  return iso ? fechaDB(iso) : null;
}

/** Primer y último día del mes de `iso` ('YYYY-MM-DD'). */
function mesDe(iso = hoyISO()) {
  const [y, m] = iso.split('-').map(Number);
  const ultimo = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return { desde: `${y}-${mm}-01`, hasta: `${y}-${mm}-${String(ultimo).padStart(2, '0')}` };
}

module.exports = {
  hoyISO, hoyDB, fechaDB, isoDeDB, sumarDias, diasEntre,
  rangoLocal, inicioSemanaLocal, diaSemanaISO, parseISO, parseFechaDB, mesDe,
};
