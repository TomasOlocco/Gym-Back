---
name: empleados
description: "Skill para trabajar con los módulos de gestión de personal y operaciones internas de Lubricentro. Usar cuando: se trabaja con empleados, sueldos, roles, autenticación por PIN, tareas del día, alertas del sistema, notificaciones, movimientos de stock, actividad de usuarios, búsqueda global o cualquier funcionalidad operativa interna que no sea directamente económica."
argument-hint: "Módulo a trabajar: empleados | auth | tareas | alertas | movimientos | busqueda | actividad"
---

# Skill de Empleados y Operaciones Internas — Lubricentro

## Qué cubre esta skill

| Módulo | Ruta | Descripción |
|--------|------|-------------|
| **Empleados** | `GET /Empleados`, `GET /Empleados/resumen`, `GET/POST/PUT/DELETE /Empleados/:id` | ABM completo de empleados, sueldos por rol, resumen de nómina |
| **Auth** | `POST /Auth/login`, `POST /Auth/verificar-admin`, `PUT /Auth/cambiar-pin`, `GET /Auth/config` | Login por PIN numérico, cambio de PINs, verificación de rol admin |
| **Tareas** | `GET /Tareas`, `GET /Tareas/resumen`, `POST /Tareas`, `PUT /Tareas/:id`, `PATCH /Tareas/:id/toggle`, `DELETE /Tareas/:id` | Tareas del día con prioridades, toggle completada, resumen de progreso |
| **Alertas** | `GET /Alertas`, `GET /Alertas/count`, `PUT /Alertas/leer/:id`, `PUT /Alertas/leer-todas`, `DELETE /Alertas/:id` | Alertas de pagos MP recibidos, contador de badge para navbar |
| **Movimientos** | `GET /Movimientos/movimientos`, `DELETE /Movimientos/movimientos` | Historial paginado de movimientos de stock |
| **Búsqueda** | `GET /Busqueda` | Búsqueda global across productos, clientes, ventas |
| **Actividad** | `GET /Actividad`, `GET /Actividad/resumen`, `POST /Actividad` | Registro de actividad por usuario, agrupado por día/acción |

## Modelos Prisma

### Empleado
```prisma
model Empleado {
  id           Int      @id @default(autoincrement())
  nombre       String
  apellido     String?
  telefono     String?
  rol          String   @default("empleado")  // "admin" | "empleado"
  sueldo       Float    @default(0)
  fechaIngreso DateTime @default(now())
  activo       Boolean  @default(true)
  createdAt    DateTime @default(now())
}
```

### Auth — AppConfig
- Los PINs se guardan en la tabla `AppConfig` (clave/valor)
- Claves: `pin_admin` (default `"1234"`), `pin_empleado` (default `"0000"`)
- Roles: `"admin"` | `"empleado"`
- No hay JWT — el estado de sesión vive en `sessionStorage` del frontend

### Tarea
```prisma
model Tarea {
  id           Int       // prioridad: "alta" | "normal" | "baja"
  titulo       String
  descripcion  String?
  prioridad    String    @default("normal")
  fecha        DateTime  // normalizado a mediodía (12:00) para evitar timezone
  completada   Boolean   @default(false)
  completadaAt DateTime?
  creadaPor    String?
  asignadaA    String?
}
```

### PagoRecibido (fuente de Alertas)
```prisma
model PagoRecibido {
  id            Int      // creado por webhook de MercadoPago
  clienteId     Int
  monto         Float
  mercadopagoId String   @unique
  estado        String   // approved, pending, rejected
  cuotasPagadas Int
  leido         Boolean  @default(false)
  createdAt     DateTime
}
```

### RegistroActividad
```prisma
model RegistroActividad {
  accion    String   // nombre de la acción registrada
  detalle   String?
  usuario   String?
  rol       String?
  ip        String?
  metadata  String?  // JSON serializado como string
  createdAt DateTime
}
```

## Convenciones específicas

### Auth — flujo de login
1. `POST /Auth/login { pin }` → devuelve `{ ok: true, rol: "admin" | "empleado" }`
2. El frontend guarda el estado en `sessionStorage` (se borra al cerrar pestaña)
3. Para escalar privilegios: `POST /Auth/verificar-admin { pin }` desde modo empleado
4. `PUT /Auth/cambiar-pin { pinActual, nuevoPinAdmin?, nuevoPinEmpleado? }` requiere PIN admin actual
5. PINs mínimo 4 dígitos

### Tareas — ordenamiento
Las tareas se ordenan: `completada ASC` (incompletas primero), luego `prioridad ASC` (alta = "a" < normal = "n" < baja = "b"), luego `createdAt DESC`.

La fecha se normaliza a mediodía (`setHours(12, 0, 0, 0)`) al crear para evitar problemas de timezone.

### Alertas/count — badge compuesto
El endpoint `/Alertas/count` agrega varios contadores para el badge de la navbar:
```js
{
  noLeidas,           // pagos MP no vistos
  cuotasVencidas,     // cuotas sin pagar de ventas con +30 días
  pedidosAtrasados,   // pedidos pendientes con +7 días
  chequesProximosVencer, // cheques en cartera que vencen en ≤7 días
  chequesRechazados,
  totalNotificaciones // suma de todos
}
```

### Movimientos — filtro por tiempo
`GET /Movimientos/movimientos?dias=30` filtra por `date >= now - N*86400*1000` (aritmética de ms, no Prisma date helper).

### Actividad — metadata
El campo `metadata` acepta objeto o string. El router serializa automáticamente:
```js
metadata: metadata ? (typeof metadata === 'string' ? metadata : JSON.stringify(metadata)) : null
```

## Procedimiento para tareas comunes

### Agregar un nuevo rol de empleado
1. Editar `routes/Auth.js` — agregar lógica en `POST /Auth/login`
2. Agregar `getPinNuevoRol()` siguiendo el patrón de `getPinAdmin`/`getPinEmpleado`
3. Actualizar `PUT /Auth/cambiar-pin` para aceptar el nuevo PIN
4. Actualizar `useAuth.js` en el frontend para reconocer el nuevo rol

### Agregar un tipo de alerta nuevo
1. Agregar el count en `GET /Alertas/count` en `routes/Alertas.js`
2. Sumar al `totalNotificaciones`
3. Actualizar el servicio en `Lubricentro/src/services/alertaService.js`
4. Actualizar el badge en `App.vue` o el componente de navbar

### Registrar actividad desde otro router
```js
await prisma.registroActividad.create({
  data: {
    accion: 'nombre_accion',
    detalle: 'descripcion opcional',
    usuario: req.body.usuario || null,
    rol: req.body.rol || null,
    ip: req.ip || null,
    metadata: JSON.stringify({ ...datosRelevantes }),
  },
});
```

## Archivos relevantes

- Rutas: [Empleados.js](../../Lubricentro-back/routes/Empleados.js), [Auth.js](../../Lubricentro-back/routes/Auth.js), [Tareas.js](../../Lubricentro-back/routes/Tareas.js), [Alertas.js](../../Lubricentro-back/routes/Alertas.js), [Movimientos.js](../../Lubricentro-back/routes/Movimientos.js), [Actividad.js](../../Lubricentro-back/routes/Actividad.js)
- Schema: [schema.prisma](../../Lubricentro-back/prisma/schema.prisma)
- Composables frontend: [useAuth.js](../../Lubricentro/src/composables/useAuth.js), [useTenant.js](../../Lubricentro/src/composables/useTenant.js)
- Servicios frontend: [empleadoService.js](../../Lubricentro/src/services/empleadoService.js), [tareasService.js](../../Lubricentro/src/services/tareasService.js), [alertaService.js](../../Lubricentro/src/services/alertaService.js), [actividadService.js](../../Lubricentro/src/services/actividadService.js)
