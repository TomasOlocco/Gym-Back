require('dotenv').config();
// Zona horaria del gimnasio: define qué es "hoy" para asistencias, cobros y vencimientos.
process.env.TZ = process.env.TZ || 'America/Argentina/Buenos_Aires';

const express = require('express');
const cors = require('cors');
const prisma = require('./prisma/client');
const { authenticate } = require('./middleware/auth');
const { errorHandler } = require('./lib/http');

const app = express();
const port = process.env.PORT || 3000;

const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || 'http://localhost:8080,http://localhost:5173')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

app.set('trust proxy', 1);
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
    cb(new Error(`CORS: origen no permitido — ${origin}`));
  },
}));
app.use(express.json({ limit: '200kb' }));

app.get('/', (req, res) => res.json({ ok: true, servicio: 'gym-api' }));

// Rutas públicas
app.use('/auth', require('./routes/auth'));
app.use('/config', require('./routes/config'));

// Rutas protegidas
app.use(authenticate);
app.use('/dashboard', require('./routes/dashboard'));
app.use('/socios', require('./routes/socios'));
app.use('/planes', require('./routes/planes'));
app.use('/membresias', require('./routes/membresias'));
app.use('/pagos', require('./routes/pagos'));
app.use('/asistencias', require('./routes/asistencias'));
app.use('/clases', require('./routes/clases'));
app.use('/ejercicios', require('./routes/ejercicios'));
app.use('/rutinas', require('./routes/rutinas'));
app.use('/equipos', require('./routes/equipos'));
app.use('/gastos', require('./routes/gastos'));
app.use('/reportes', require('./routes/reportes'));
app.use('/usuarios', require('./routes/usuarios'));

app.use((req, res) => res.status(404).json({ error: 'Ruta no encontrada' }));
app.use(errorHandler);

async function main() {
  await prisma.$connect();
  app.listen(port, '0.0.0.0', () => console.log(`🚀 API del gimnasio en el puerto ${port}`));
}

main().catch((err) => {
  console.error('❌ Error al arrancar el servidor:', err);
  process.exit(1);
});
