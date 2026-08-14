---
name: economia
description: "Skill para trabajar con los módulos económicos del backend de Lubricentro. Usar cuando: se trabaja con ventas, cuotas, caja, cheques, facturas, gastos fijos, mercadopago, pedidos, productos, proveedores, reposición de stock, estadísticas, actividad o cualquier lógica de negocio financiera del lubricentro. Cubre rutas Express, modelos Prisma, validaciones y flujos de datos."
argument-hint: "Módulo a trabajar: ventas | cuotas | caja | cheques | facturas | gastos | mercadopago | pedidos | productos | proveedores | reposicion | estadisticas | actividad"
---

# Skill de Economía — Lubricentro Backend

## Qué cubre esta skill

Todos los módulos económicos del backend Express + Prisma de Lubricentro:

| Módulo | Ruta | Descripción |
|--------|------|-------------|
| **Ventas** | `POST /Ventas`, `GET /Ventas/cliente/:id`, `GET /Ventas/:id` | Creación de ventas, descuento de stock automático, generación de cuotas |
| **Cuotas** | `GET /Cuotas/cliente/:id`, `PUT /Cuotas/pagar`, `PUT /Cuotas/pagar-todo/:id`, `GET /Cuotas/resumen` | Listado agrupado por venta, pago individual/masivo/total, resumen de deuda global |
| **Caja** | `/Caja/activa`, `/Caja/abrir`, `/Caja/:id/cerrar`, `/Caja/:id/resumen-parcial` | Apertura/cierre de caja, cálculo de diferencia, resumen en vivo |
| **Cheques** | `/Cheques`, `/Cheques/resumen`, `PUT /Cheques/:id/depositar|endosar|cobrar|rechazar|anular` | Cartera de cheques, ciclo de vida (en_cartera → depositado/endosado → cobrado) |
| **Facturas** | `/Facturas`, `/Facturas/config`, `POST /Facturas/:id/emitir`, `/Facturas/desde-venta/:id` | Facturación electrónica ARCA/AFIP, borradores vs autorizadas |
| **Gastos** | `/Gastos`, `PATCH /Gastos/:id/toggle` | Gastos fijos mensuales por categoría, activar/desactivar. Campo `tipo`: `"fijo"` (monto estable) o `"variable"` (cambia mensualmente) |
| **MercadoPago** | `POST /mercadopago/crear-link/:clienteId`, `POST /mercadopago/webhook`, `POST /mercadopago/simular-pago` | Links de pago, webhook de reconciliación de cuotas |
| **Pedidos** | `/Pedidos`, `PUT /Pedidos/:id/item/:itemId`, `PUT /Pedidos/:id/finalizar` | Pedidos a mayorista, recepción de items, actualización de stock |
| **Productos** | `/Productos`, `/Productos/bajo-stock`, `PUT /Productos/:id` | CRUD de productos, movimientos de stock automáticos, historial de precios |
| **Proveedores** | `/Proveedores`, `POST /Proveedores/:id/productos` | CRUD de proveedores, vinculación con productos |
| **Reposición** | `POST /Reposicion`, `POST /Reposicion/lote` | Carga de stock con precio de compra, historial de precios, actualizar precio de venta opcional |
| **Estadísticas** | `GET /Estadisticas` | Top deudores, productos más vendidos, balance mensual, márgenes de ganancia |
| **Estadísticas — Dólar** | `GET /Estadisticas/dolar` | Cotizaciones en tiempo real desde dolarapi.com (oficial, blue, tarjeta, bolsa, cripto, mayorista) |
| **Estadísticas — Inflación** | `GET /Estadisticas/inflacion` | Últimos 12 meses de CPI desde argentinadatos.com, interanual % calculado, último mes |
| **Estadísticas — Ajuste precios** | `POST /Estadisticas/ajuste-precios` | Ajuste masivo de precios por porcentaje; body: `{ porcentaje, campo: 'venta'\|'compra'\|'ambos', categoriaId? }`; graba HistorialPrecio por cada producto |
| **Actividad** | `GET /Actividad`, `GET /Actividad/resumen`, `POST /Actividad` | Registro y resumen de actividad por usuario/acción/día |

## Stack técnico

- **Runtime**: Node.js + Express.js
- **ORM**: Prisma (PostgreSQL)
- **Base de datos**: `lubricentro` (schema: public)
- **Autenticación**: PIN via `AppConfig` (tabla clave/valor)
- **Pagos**: MercadoPago SDK (`mercadopago` npm), ARCA/AFIP via `arcaService.js`
- **Config por tenant**: `tenant.config.js` (CUIT, razon social, punto de venta, etc.)

## Modelos Prisma clave

```
Producto → StockMovement, VentaItem, PedidoItem, HistorialPrecio, ProveedorProducto
Cliente → Venta → VentaItem, Cuota, Factura, Cheque
Cuota: { ventaId, numeroCuota, monto, pagada: Boolean, fechaPago? }
Pedido → PedidoItem
Proveedor → ProveedorProducto
Caja (apertura/cierre con montos por medio de pago)
Cheque (estados: en_cartera, depositado, endosado, cobrado, rechazado, anulado)
Factura → FacturaItem (tipoComprobante: 1=A, 6=B, 11=C)
GastoFijo (activo/inactivo, categoria, monto mensual, tipo: "fijo"|"variable")
RegistroActividad (accion, usuario, rol, ip, metadata)
```

## Cambios recientes implementados (Fase 6)

### GastoFijo — campo `tipo`
- `schema.prisma`: agregado `tipo String @default("fijo")` al modelo `GastoFijo`
- Valores: `"fijo"` (monto estable mes a mes) | `"variable"` (cambia cada mes, ej: servicios)
- **Pendiente backend**: `Gastos.js` `POST` y `PUT` deben aceptar y guardar el campo `tipo`
- **Pendiente**: historial de fluctuación mensual de gastos variables para estadísticas

### Estadísticas — balance mensual corregido
- **Bug anterior**: `costoFijoMensual` (sueldos + gastos) se aplicaba a todos los 6 meses en el loop
- **Fix**: solo aplica `costoFijoMensual` a meses con actividad real (ingresos O compras). El mes actual siempre se incluye.
- Patrón: `mesesConActividad = new Set([...keys(ingresosPorMes), ...keys(comprasPorMes), mesActualKey])`

### Clientes — WhatsApp con nombre del negocio
- Endpoint `GET /Clientes/:id/resumen-deuda` usa `require('../tenant.config')` para personalizar el mensaje
- El mensaje incluye saludo con nombre del cliente, nombre del negocio como encabezado y firma al pie
- Ver skill `ui-personalizado` para el patrón completo del mensaje

## Patrones y convenciones

### addId helper
Todos los routers usan `const addId = (obj) => ({ ...obj, _id: obj.id })` para compatibilidad con el frontend que espera `_id`.

### Paginación estándar
```js
const { page = 1, limit = 20 } = req.query;
const skip = (parseInt(page) - 1) * parseInt(limit);
// Respuesta: { total, page, pages, items: [...] }
```

### Transacciones Prisma
Las operaciones que tocan stock + movimientos + historial usan `prisma.$transaction([...])`.

### Ajuste masivo de precios
`POST /Estadisticas/ajuste-precios` recorre todos los productos (filtrable por `categoriaId`), aplica el factor `1 + porcentaje/100`, y registra cada cambio en `HistorialPrecio` con `motivo: 'ajuste_inflacion_X%'`. Usa `prisma.$transaction` por producto para atomicidad.

### Errores Prisma
- `P2025` → 404 (registro no encontrado)
- `P1000` → error de credenciales DB (revisar `.env` DATABASE_URL)

### Tipos de pago en Venta
- `efectivo` | `tarjeta` | `mercadopago` | `cuenta_corriente`
- Si `tipoPago !== 'cuenta_corriente'` → `pagoInmediato = true` (cuotas se marcan pagadas al crear)

### Cuotas — flujo y estado
- Al crear una venta, se generan N cuotas con `pagada: false`
- Si `pagoInmediato = true`, todas se crean con `pagada: true, fechaPago: now()`
- `PUT /Cuotas/pagar` recibe `{ cuotaIds: [1,2,3] }` — falla si alguna ya está pagada
- `PUT /Cuotas/pagar-todo/:clienteId` paga todas las cuotas pendientes del cliente de una vez
- `GET /Cuotas/cliente/:id` agrupa cuotas por venta; acepta `?estado=pendiente|pagada|todas`
- `GET /Cuotas/resumen` devuelve el ranking global de deuda por cliente

### Ciclo de cheques
`en_cartera` → `depositado` / `endosado` / `anulado`
`depositado` → `cobrado` / `rechazado`

## Procedimiento para modificar un módulo

1. Leer el archivo de ruta en `Lubricentro-back/routes/<Modulo>.js`
2. Verificar modelos relacionados en `prisma/schema.prisma`
3. Si hay lógica de negocio externa, revisar `services/arcaService.js` o `tenant.config.js`
4. Usar `prisma.$transaction` si la operación toca más de un modelo
5. Mantener el helper `addId` en respuestas de arrays
6. Actualizar el servicio del frontend en `Lubricentro/src/services/<modulo>Service.js`

## Archivos relevantes

- Rutas: [Ventas.js](../../../Lubricentro-back/routes/Ventas.js), [Cuotas.js](../../../Lubricentro-back/routes/Cuotas.js), [Caja.js](../../../Lubricentro-back/routes/Caja.js), [Cheques.js](../../../Lubricentro-back/routes/Cheques.js), [Facturas.js](../../../Lubricentro-back/routes/Facturas.js), [Gastos.js](../../../Lubricentro-back/routes/Gastos.js), [MercadoPago.js](../../../Lubricentro-back/routes/MercadoPago.js), [Pedidos.js](../../../Lubricentro-back/routes/Pedidos.js), [Productos.js](../../../Lubricentro-back/routes/Productos.js), [Proveedores.js](../../../Lubricentro-back/routes/Proveedores.js), [Reposicion.js](../../../Lubricentro-back/routes/Reposicion.js), [Estadisticas.js](../../../Lubricentro-back/routes/Estadisticas.js), [Actividad.js](../../../Lubricentro-back/routes/Actividad.js)
- Schema: [schema.prisma](../../../Lubricentro-back/prisma/schema.prisma)
- Config: [tenant.config.js](../../../Lubricentro-back/tenant.config.js), [index.js](../../../Lubricentro-back/index.js)
- Servicios frontend: [ventaService.js](../../../Lubricentro/src/services/ventaService.js), [cajaService.js](../../../Lubricentro/src/services/cajaService.js)
