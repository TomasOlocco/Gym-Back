const express = require('express');
const cors = require('cors');
require('dotenv').config();

const prisma = require('./prisma/client');
const app = express();
const port = process.env.PORT || 3000;

// CORS: en producción usar ALLOWED_ORIGINS (lista separada por comas)
// En desarrollo permite localhost:8080 y el devServer con HTTPS
const ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',').map((o) => o.trim())
  : ['http://localhost:8080', 'http://localhost:8081', 'https://localhost:8080', 'https://192.168.1.102:8080'];

app.use(cors({
  origin: (origin, callback) => {
    // Permitir requests sin Origin (ej: apps nativas, curl, Postman en dev)
    if (!origin) return callback(null, true);
    if (ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
    callback(new Error(`CORS: origen no permitido — ${origin}`));
  },
  credentials: true,
}));
app.use(express.json());

// Middleware multi-tenant
const tenantMiddleware = require('./middleware/tenantMiddleware');
app.use(tenantMiddleware);

// Health check
app.get('/', (req, res) => {
  res.status(200).json({ message: 'API funcionando' });
});

// Rutas
const categoriasRoutes  = require('./routes/Categorias');
const productosRoutes   = require('./routes/Productos');
const movimientosRoutes = require('./routes/Movimientos');
const clientesRoutes    = require('./routes/Clientes');
const ventasRoutes      = require('./routes/Ventas');
const cuotasRoutes      = require('./routes/Cuotas');
const mercadoPagoRoutes = require('./routes/MercadoPago');
const alertasRoutes     = require('./routes/Alertas');
const estadisticasRoutes = require('./routes/Estadisticas');
const busquedaRoutes    = require('./routes/Busqueda');
const reposicionRoutes  = require('./routes/Reposicion');
const pedidosRoutes     = require('./routes/Pedidos');
const proveedoresRoutes = require('./routes/Proveedores');
const configRoutes      = require('./routes/Config');
const facturasRoutes    = require('./routes/Facturas');
const chequesRoutes     = require('./routes/Cheques');
const cajaRoutes        = require('./routes/Caja');
const authRoutes        = require('./routes/Auth');
const empleadosRoutes   = require('./routes/Empleados');
const tareasRoutes           = require('./routes/Tareas');
const gastosRoutes           = require('./routes/Gastos');
const actividadRoutes        = require('./routes/Actividad');
const cuentaCorrienteRoutes  = require('./routes/CuentaCorriente');
const libroCuentasRoutes     = require('./routes/LibroCuentas');
const onboardingRoutes       = require('./routes/Onboarding');
const exportRoutes           = require('./routes/Export');
const listasPreciosRoutes    = require('./routes/ListasPrecios');
const turnosRoutes           = require('./routes/Turnos');
const vehiculosRoutes        = require('./routes/Vehiculos');
const ordenesRoutes          = require('./routes/Ordenes');
const lotesRoutes            = require('./routes/Lotes');
const sucursalesRoutes       = require('./routes/Sucursales');
const devolucionesRoutes     = require('./routes/Devoluciones');
const tenantsRoutes          = require('./routes/Tenants');

app.use('/Categorias',    categoriasRoutes);
app.use('/Productos',     productosRoutes);
app.use('/Movimientos',   movimientosRoutes);
app.use('/Clientes',      clientesRoutes);
app.use('/Ventas',        ventasRoutes);
app.use('/Cuotas',        cuotasRoutes);
app.use('/mercadopago',   mercadoPagoRoutes);
app.use('/Alertas',       alertasRoutes);
app.use('/Estadisticas',  estadisticasRoutes);
app.use('/Busqueda',      busquedaRoutes);
app.use('/Reposicion',    reposicionRoutes);
app.use('/Pedidos',       pedidosRoutes);
app.use('/Proveedores',   proveedoresRoutes);
app.use('/Config',        configRoutes);
app.use('/Facturas',      facturasRoutes);
app.use('/Cheques',       chequesRoutes);
app.use('/Caja',          cajaRoutes);
app.use('/Auth',          authRoutes);
app.use('/Empleados',     empleadosRoutes);
app.use('/Tareas',        tareasRoutes);
app.use('/Gastos',          gastosRoutes);
app.use('/Actividad',       actividadRoutes);
app.use('/CuentaCorriente', cuentaCorrienteRoutes);
app.use('/LibroCuentas',    libroCuentasRoutes);
app.use('/Onboarding',      onboardingRoutes);
app.use('/Export',          exportRoutes);
app.use('/ListasPrecios',   listasPreciosRoutes);
app.use('/Turnos',          turnosRoutes);
app.use('/Vehiculos',       vehiculosRoutes);
app.use('/Ordenes',         ordenesRoutes);
app.use('/Lotes',           lotesRoutes);
app.use('/Sucursales',      sucursalesRoutes);
app.use('/Devoluciones',    devolucionesRoutes);
app.use('/Tenants',         tenantsRoutes);

// Arranque del servidor
async function main() {
  // Prisma conecta automaticamente al primer query,
  // pero lo conectamos explicitamente para detectar errores de config temprano
  await prisma.$connect();
  console.log('✅ Conectado a PostgreSQL');

  app.listen(port, '0.0.0.0', () => {
    console.log(`🚀 Servidor corriendo en el puerto ${port}`);
  });
}

main().catch((err) => {
  console.error('❌ Error al arrancar el servidor:', err);
  process.exit(1);
});
