const prisma = require('../prisma/client');

/** Configuración editable del gimnasio, con sus valores por defecto. */
const DEFAULTS = {
  nombre: 'Mi Gym',
  slogan: 'Tu mejor versión empieza acá',
  direccion: '',
  telefono: '',
  email: '',
  horario: 'Lun a Vie 7 a 23 h · Sáb 9 a 14 h',
  diasAvisoVencimiento: '7', // días antes del vencimiento en que se avisa
  diasGracia: '3',           // días después del vencimiento en que todavía se permite el ingreso
  exigirAptoMedico: 'false', // bloquear el ingreso si el apto médico está vencido
};

const NUMERICAS = ['diasAvisoVencimiento', 'diasGracia'];
const BOOLEANAS = ['exigirAptoMedico'];

async function getConfig() {
  const filas = await prisma.config.findMany();
  const raw = { ...DEFAULTS };
  for (const f of filas) if (f.clave in DEFAULTS) raw[f.clave] = f.valor;

  const cfg = { ...raw };
  for (const k of NUMERICAS) cfg[k] = Math.min(60, Math.max(0, Number.parseInt(raw[k], 10) || 0));
  for (const k of BOOLEANAS) cfg[k] = raw[k] === 'true';
  return cfg;
}

async function setConfig(valores) {
  const ops = Object.entries(valores)
    .filter(([k]) => k in DEFAULTS)
    .map(([clave, v]) => {
      const valor = String(v ?? '').trim().slice(0, 300);
      return prisma.config.upsert({ where: { clave }, update: { valor }, create: { clave, valor } });
    });
  await prisma.$transaction(ops);
  return getConfig();
}

module.exports = { getConfig, setConfig };
