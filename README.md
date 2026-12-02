# Gym Back

API REST para la gestión de un gimnasio: socios, planes y membresías, cobros, control de ingresos, clases con cupos, rutinas, equipamiento y gastos.

**Stack:** Node.js 18+ · Express · Prisma · PostgreSQL

## Puesta en marcha

```bash
cp .env.example .env        # completar DATABASE_URL y JWT_SECRET
npm install                 # también genera el cliente de Prisma
npm run db:deploy           # crea las tablas
npm run db:seed             # admin inicial, planes, actividades, horarios, equipos, ejercicios y una rutina base
npm run dev                 # http://localhost:3000
```

`SEED_DEMO=true npm run db:seed` agrega además socios de ejemplo con membresías, pagos y asistencias.

Usuario inicial: `admin@gym.com` / `admin123` (configurable con `SEED_ADMIN_EMAIL` y `SEED_ADMIN_PASSWORD`). Cambiá la contraseña al primer ingreso.

## Variables de entorno

| Variable | Descripción |
|---|---|
| `DATABASE_URL` | Conexión a PostgreSQL |
| `JWT_SECRET` | Clave de firma de sesiones (obligatoria en producción, mínimo 16 caracteres) |
| `ALLOWED_ORIGINS` | URLs del front permitidas por CORS, separadas por coma |
| `TZ` | Zona horaria del gimnasio (por defecto `America/Argentina/Buenos_Aires`) |
| `PORT` | Puerto (por defecto 3000) |

El nombre del gimnasio, datos de contacto, días de aviso de vencimiento, días de gracia y la exigencia de apto médico se editan desde la app (**Configuración**).

## Roles

| Rol | Acceso |
|---|---|
| `admin` | Todo |
| `recepcion` | Socios, ingresos, membresías, cobros, reservas de clases |
| `instructor` | Ingresos, clases y reservas, rutinas, ejercicios, estado y mantenimiento del equipamiento. No recibe información económica |

## Módulos (rutas)

| Ruta | Qué hace |
|---|---|
| `POST /auth/login`, `GET /auth/me`, `PATCH /auth/password` | Sesión |
| `GET/PUT /config` | Configuración del gimnasio |
| `GET /dashboard` | Resumen del día: KPIs, vencimientos, clases de hoy, equipos a revisar |
| `/socios` | Alta, edición, baja, ficha completa y `GET /socios/:id/acceso` (control de acceso) |
| `/planes` | Planes de membresía (precio, duración, ingresos por semana) |
| `/membresias` | Alta/renovación con cobro (total o parcial), extensión/congelamiento y anulación |
| `/pagos` | Caja por período y medio de pago, cobros sueltos y de saldo |
| `/asistencias` | Check-in por DNI o socio, con validación de membresía, días de gracia, cupo semanal y apto médico |
| `/clases` | Actividades, horario semanal, agenda por día y reservas con control de cupo |
| `/ejercicios`, `/rutinas` | Biblioteca de ejercicios, rutinas por días y asignación a socios |
| `/equipos` | Inventario, estado, service preventivo y registro de mantenimientos (el costo se carga como gasto) |
| `/gastos` | Egresos por categoría |
| `/reportes` | Ingresos vs gastos, ingresos por plan y medio, asistencias por día y horario, renovación |
| `/usuarios` | Staff y permisos |

## Reglas de negocio principales

- **Estado del socio:** `activo`, `por_vencer` (dentro de los días de aviso), `vencido`, `sin_plan` o `baja`.
- **Renovación sin perder días:** si el socio tiene una membresía vigente, la nueva arranca al día siguiente del vencimiento.
- **Saldo:** precio de las membresías activas menos lo pagado. Se puede cobrar en partes.
- **Ingreso:** se bloquea si la membresía venció hace más de los días de gracia, si agotó los ingresos semanales del plan o si falta el apto médico (cuando se exige). Recepción puede permitirlo como excepción; queda registrado quién lo hizo. Al ingresar, sus reservas del día quedan como "asistió".

## Migración desde la versión anterior

Esta versión reemplaza por completo el modelo de datos heredado (productos, stock, proveedores, cheques, facturación, vehículos, multi-tenant). La migración `init` crea el esquema desde cero: usá una base nueva o reseteá la existente (`npx prisma migrate reset`, **borra los datos**).
