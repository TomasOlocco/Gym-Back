/** Utilidades HTTP: errores con status, wrapper async y parsers de input. */

class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const badRequest = (msg, extra) => new HttpError(400, msg, extra);
const notFound = (msg = 'No encontrado') => new HttpError(404, msg);
const conflict = (msg, extra) => new HttpError(409, msg, extra);

/** Envuelve un handler async para que los errores lleguen al error handler. */
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function errorHandler(err, req, res, _next) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'JSON inválido' });
  }
  // Errores conocidos de Prisma
  if (err.code === 'P2002') {
    return res.status(409).json({ error: 'Ya existe un registro con ese valor' });
  }
  if (err.code === 'P2025') return res.status(404).json({ error: 'No encontrado' });
  if (err.code === 'P2003') return res.status(409).json({ error: 'El registro está en uso por otros datos' });

  console.error(err);
  res.status(500).json({ error: 'Error interno del servidor' });
}

// ── Parsers de input ─────────────────────────────────

function id(value, campo = 'id') {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw badRequest(`${campo} inválido`);
  return n;
}

function optId(value, campo) {
  if (value === undefined || value === null || value === '') return null;
  return id(value, campo);
}

function str(value, campo, { required = false, max = 500 } = {}) {
  const s = value === undefined || value === null ? '' : String(value).trim();
  if (!s) {
    if (required) throw badRequest(`${campo} es obligatorio`);
    return null;
  }
  if (s.length > max) throw badRequest(`${campo} es demasiado largo`);
  return s;
}

function num(value, campo, { required = false, min = 0, int = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw badRequest(`${campo} es obligatorio`);
    return null;
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || (int && !Number.isInteger(n))) {
    throw badRequest(`${campo} inválido`);
  }
  return n;
}

function oneOf(value, campo, opciones, { required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw badRequest(`${campo} es obligatorio`);
    return null;
  }
  if (!opciones.includes(value)) throw badRequest(`${campo} inválido`);
  return value;
}

const bool = (value) => value === true || value === 'true';

/**
 * Aplica parsers sólo a las claves presentes en `body`.
 * Con `{ all: true }` aplica todos (para altas, donde los faltantes valen null/default).
 */
function pick(body, parsers, { all = false } = {}) {
  const out = {};
  for (const [key, parse] of Object.entries(parsers)) {
    if (all || Object.prototype.hasOwnProperty.call(body, key)) out[key] = parse(body[key]);
  }
  return out;
}

module.exports = {
  HttpError, badRequest, notFound, conflict, ah, errorHandler,
  id, optId, str, num, oneOf, bool, pick,
};
