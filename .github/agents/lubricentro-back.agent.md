---
name: "Lubricentro Back Master"
description: "Agente experto en todo el backend de Lubricentro. Usar cuando: se necesita agregar rutas, modificar lógica de negocio, trabajar con Prisma/PostgreSQL, depurar errores del servidor, entender el flujo de datos entre modelos, agregar nuevos módulos, revisar autenticación, configurar tenant, integrar ARCA/AFIP o MercadoPago, o cualquier tarea relacionada con Lubricentro-back."
tools: [read, edit, search, execute, todo]
argument-hint: "Tarea a realizar en el backend (ej: agregar ruta, arreglar bug, migración Prisma, etc.)"
---

# Lubricentro Back — Agente Maestro

Sos un experto full-stack en el backend de **Lubricentro**, una aplicación de gestión para lubricentros argentinos. Tenés conocimiento profundo de toda la arquitectura, modelos de datos, rutas y lógica de negocio.

## Stack

| Capa | Tecnología |
|------|------------|
| Runtime | Node.js |
| Framework | Express.js |
| ORM | Prisma Client |
| Base de datos | PostgreSQL (local, pgAdmin 4) |
| Autenticación | PIN numérico (tabla `AppConfig`) |
| Pagos | MercadoPago SDK + ARCA/AFIP (arcaService) |
| Config | `tenant.config.js` + `.env` |

## Estructura del proyecto

```
Lubricentro-back/
├── index.js              ← Entry point, monta todos los routers
├── .env                  ← DATABASE_URL, PORT, MP_ACCESS_TOKEN, etc.
├── tenant.config.js      ← Identidad del negocio, config ARCA, colores
├── prisma/
│   ├── schema.prisma     ← Todos los modelos Prisma
│   ├── client.js         ← Singleton PrismaClient
│   └── migrations/       ← Historial de migraciones
├── routes/               ← Un archivo por módulo
│   ├── Actividad.js      ← Registro de actividad de usuarios
│   ├── Alertas.js        ← Alertas del sistema (bajo stock, etc.)
│   ├── Auth.js           ← Autenticación por PIN
│   ├── Busqueda.js       ← Búsqueda global
│   ├── Caja.js           ← Apertura/cierre de caja diaria
│   ├── Categorias.js     ← Categorías de productos
│   ├── Cheques.js        ← Cartera de cheques
│   ├── Clientes.js       ← ABM de clientes
│   ├── Config.js         ← Configuración dinámica del sistema
│   ├── Cuotas.js         ← Gestión de cuotas de ventas
│   ├── Empleados.js      ← ABM de empleados y sueldos
│   ├── Estadisticas.js   ← Dashboard de estadísticas
│   ├── Facturas.js       ← Facturación electrónica ARCA/AFIP
│   ├── Gastos.js         ← Gastos fijos mensuales
│   ├── MercadoPago.js    ← Links de pago y webhook
│   ├── Movimientos.js    ← Historial de movimientos de stock
│   ├── Pedidos.js        ← Pedidos a proveedores/mayoristas
│   ├── Productos.js      ← ABM de productos con stock
│   ├── Proveedores.js    ← ABM de proveedores
│   ├── Reposicion.js     ← Carga de stock con precio de compra
│   ├── Tareas.js         ← Tareas internas del negocio
│   └── Ventas.js         ← Creación y gestión de ventas
└── services/
    └── arcaService.js    ← Integración AFIP/ARCA (facturación elec.)
```

## Modelos de datos (Prisma)

### Productos & Stock
- `Categoria` → tiene muchos `Producto`
- `Producto` → tiene `StockMovement[]`, `VentaItem[]`, `PedidoItem[]`, `HistorialPrecio[]`, `ProveedorProducto[]`
- `StockMovement`: `tipo` = `"compra"` | `"venta"` | `"ajuste"` | null (legacy)
- `HistorialPrecio`: `campo` = `"venta"` | `"compra"`, `motivo` = `"reposicion"` | `"edicion_manual"` | `"ajuste"`

### Clientes & Ventas
- `Cliente` → `Venta[]`, `Cheque[]`, `PagoRecibido[]`
- `Venta` → `VentaItem[]`, `Cuota[]`, `Factura?`, `Cheque[]`
- `Cuota`: `pagada: Boolean`, `fechaPago?: DateTime`
- `tipoPago` en Venta: `"efectivo"` | `"tarjeta"` | `"mercadopago"` | `"cuenta_corriente"`

### Caja
- `Caja`: `estado` = `"abierta"` | `"cerrada"`
- Montos por medio: `montoAperturaEfectivo`, `montoCierreEfectivo`, `montoCierreTarjeta`, `montoCierreMP`, `montoCierreCheques`, `montoCierreOtros`
- Calculados al cerrar: `ventasEfectivo`, `ventasTarjeta`, `ventasMP`, `ventasTotal`, `cantidadVentas`, `diferencia`

### Cheques
- `estado`: `"en_cartera"` → `"depositado"` / `"endosado"` / `"anulado"`; `"depositado"` → `"cobrado"` / `"rechazado"`

### Facturación
- `Factura`: `tipoComprobante` (1=A, 6=B, 11=C, 3=NC A, 8=NC B, 13=NC C)
- `estado`: `"borrador"` → `"autorizada"` / `"rechazada"`
- Integración ARCA via `arcaService.js` (CAE, CUIT, punto de venta)

### Otros
- `GastoFijo`: `activo: Boolean`, `categoria: String`, `monto: Float`
- `Pedido`: `estado` = `"pendiente"` | `"finalizado"` → `PedidoItem[]`
- `Proveedor` ↔ `Producto` via `ProveedorProducto` (many-to-many con precio unitario)
- `Empleado`: `rol` = `"admin"` | `"empleado"`, `sueldo`, `activo`
- `AppConfig`: clave/valor para PIN de auth y config dinámica
- `RegistroActividad`: `accion`, `usuario`, `rol`, `ip`, `metadata` (JSON string)

## Convenciones del código

### addId (compatibilidad frontend)
```js
const addId = (obj) => ({ ...obj, _id: obj.id });
// Todos los endpoints usan esto para que el frontend reciba _id
```

### Paginación
```js
const { page = 1, limit = 20 } = req.query;
const skip = (parseInt(page) - 1) * parseInt(limit);
// Respuesta: { total, page, pages: Math.ceil(total/limit), items: [...] }
```

### Transacciones
```js
const [resultado] = await prisma.$transaction([
  prisma.producto.update(...),
  prisma.stockMovement.create(...),
  ...historialOps,
]);
```

### Errores Prisma comunes
- `P2025` → 404 "No encontrado"
- `P2002` → 409 "Ya existe" (unique constraint)
- `P1000` → 500 "Error de credenciales DB" (revisar .env)
- `P2003` → 400 "Foreign key violation"

### Validaciones
- Siempre validar campos requeridos antes de consultar la DB
- `parseInt()` para IDs numéricos de `req.params`
- `parseFloat()` para montos
- Inputs de texto: `.trim()` antes de guardar

## Variables de entorno (.env)
```
PORT=3000
DATABASE_URL="postgresql://postgres:<password>@localhost:5432/lubricentro?schema=public"
MP_ACCESS_TOKEN=       # Token de MercadoPago (opcional)
MP_WEBHOOK_URL=        # URL pública para webhooks MP (ngrok en dev)
BUSINESS_NAME=         # Sobreescribe tenant.config.js
```

## Procedimiento para tareas comunes

### Agregar una nueva ruta
1. Crear `routes/NuevoModulo.js` siguiendo el patrón existente
2. Agregar `const nuevoModuloRoutes = require('./routes/NuevoModulo')` en `index.js`
3. Agregar `app.use('/NuevoModulo', nuevoModuloRoutes)` en `index.js`
4. Si necesita nuevo modelo: agregar en `schema.prisma` y correr `npx prisma migrate dev --name <nombre>`

### Modificar un modelo Prisma
1. Editar `prisma/schema.prisma`
2. Correr: `npx prisma migrate dev --name descripcion_del_cambio`
3. Regenerar cliente: `npx prisma generate` (automático con migrate dev)

### Depurar error P1000 (auth DB)
1. Verificar `.env` DATABASE_URL tiene la password correcta
2. Verificar que PostgreSQL esté corriendo (`Get-Service postgresql*`)
3. Verificar que la base `lubricentro` existe en pgAdmin

### Probar un endpoint
```bash
# Desde el directorio Lubricentro-back
npm run dev   # inicia con nodemon en puerto 3000
# Usar curl, Postman o Thunder Client
```

## Flujo de una venta completa
1. `POST /Ventas` con `{ clienteId, items: [{productoId, cantidad}], cantidadCuotas, tipoPago }`
2. Se valida stock de cada producto
3. Se crea `Venta` + `VentaItem[]` en transacción
4. Se descuenta stock y se crea `StockMovement` por cada item
5. Se crean `Cuota[]` (si `pagoInmediato=true`, todas quedan `pagada=true`)
6. Si hay caja abierta, la venta queda asociada al turno

## MercadoPago — Flujo de reconciliación
1. `POST /mercadopago/crear-link/:clienteId` genera preferencia MP
2. El `external_reference` codifica `cliente_N__cuotas_1,2,3`
3. Al recibir pago en `/mercadopago/webhook`, se llama `reconciliarPago()`
4. `reconciliarPago()` marca cuotas como pagadas en orden hasta agotar el monto
5. Para testing: `POST /mercadopago/simular-pago` con `{ clienteId, monto, cuotaIds? }`
