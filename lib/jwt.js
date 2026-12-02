/** JWT HS256 mínimo (sin dependencias). */
const crypto = require('crypto');

const SECRET = process.env.JWT_SECRET;
if (!SECRET || SECRET.length < 16) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET no configurado (mínimo 16 caracteres)');
  }
  console.warn('⚠️  JWT_SECRET no configurado: usando una clave de desarrollo');
}
const KEY = SECRET || 'dev-only-insecure-secret';

const b64url = (input) => Buffer.from(input).toString('base64url');
const firmar = (data) => crypto.createHmac('sha256', KEY).update(data).digest('base64url');

function sign(payload, expiresInSeconds = 12 * 3600) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ ...payload, iat: now, exp: now + expiresInSeconds }));
  return `${header}.${body}.${firmar(`${header}.${body}`)}`;
}

function verify(token) {
  try {
    const [header, body, signature] = String(token).split('.');
    if (!header || !body || !signature) return null;

    const esperada = Buffer.from(firmar(`${header}.${body}`));
    const recibida = Buffer.from(signature);
    if (esperada.length !== recibida.length || !crypto.timingSafeEqual(esperada, recibida)) return null;

    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload.exp || Math.floor(Date.now() / 1000) > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

module.exports = { sign, verify };
