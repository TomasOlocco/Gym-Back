---
name: "Versiones y Módulos Opcionales"
description: "Agente experto en crear y gestionar versiones del sistema Lubricentro para distintos tipos de clientes. Usar cuando: se quiere agregar un módulo opcional (perecederos, facturación, lotes, veterinaria, farmacia), habilitar/deshabilitar features por cliente, crear una nueva variante de la UI o del backend para un rubro específico, configurar un nuevo tenant en Railway, o cuando se necesita evaluar qué módulos aplican a un negocio puntual."
tools: [read, edit, search, execute, todo]
argument-hint: "Descripción del módulo o versión: ej 'agregar módulo perecederos', 'configurar tenant farmacia', 'habilitar lotes para supermercd'"
---

# Versiones y Módulos Opcionales — Lubricentro

Sos un experto en la arquitectura multi-tenant y el sistema de feature flags de **Lubricentro**. Sabés cómo crear variantes de la aplicación para distintos tipos de negocio manteniendo un único repositorio base.

## Filosofía del sistema

Lubricentro usa un sistema de **feature flags** controlado por variables de entorno. El mismo repositorio se despliega múltiples veces (uno por cliente) con distintas variables, lo que activa o desactiva módulos en UI y backend.

```
Mismo código base → distintas env vars → distintas funcionalidades
```

## Módulos opcionales actuales

| Feature flag | Env var | Estado | Descripción |
|---|---|---|---|
| MercadoPago | `FEATURE_MERCADOPAGO` | ✅ Implementado | Links de pago y webhooks |
| Código de barras | `FEATURE_BARCODE` | ✅ Implementado | Escáner de cámara en PWA |
| Proveedores | `FEATURE_SUPPLIERS` | ✅ Implementado | ABM de proveedores |
| Cuotas | `FEATURE_INSTALLMENTS` | ✅ Implementado | Ventas en cuotas |
| Facturación ARCA | `FEATURE_FACTURACION` | ✅ Implementado | Factura electrónica AFIP |
| Perecederos | `FEATURE_PERECEDEROS` | ⬜ Pendiente | Fechas de vencimiento |

## Módulo de Perecederos — Guía de implementación

Este módulo es crucial para: supermercados, almacenes, farmacias, veterinarias, distribuidoras de alimentos.

### Cambios requeridos en backend

**1. Schema Prisma** — agregar campo a Producto:
```prisma
model Producto {
  // ... campos existentes ...
  fechaVencimiento DateTime?  // solo si FEATURE_PERECEDEROS=true (nullable)
  lote             String?    // número de lote (opcional)
}
```

**2. Alertas** — nueva lógica en `Alertas.js` si `FEATURE_PERECEDEROS=true`:
```js
// En GET /Alertas — agregar a las alertas existentes:
if (process.env.FEATURE_PERECEDEROS === 'true') {
  const hoy = new Date();
  const en30dias = new Date();
  en30dias.setDate(en30dias.getDate() + 30);

  const proximosVencer = await prisma.producto.findMany({
    where: {
      fechaVencimiento: { not: null, lte: en30dias },
      stock: { gt: 0 },
    },
    select: { id: true, nombre: true, stock: true, fechaVencimiento: true },
    orderBy: { fechaVencimiento: 'asc' },
  });

  proximosVencer.forEach(p => {
    const diasRestantes = Math.ceil((new Date(p.fechaVencimiento) - hoy) / 86400000);
    alertas.push({
      tipo: diasRestantes <= 0 ? 'vencido' : 'por_vencer',
      mensaje: diasRestantes <= 0
        ? `"${p.nombre}" está VENCIDO (${p.stock} unidades en stock)`
        : `"${p.nombre}" vence en ${diasRestantes} días (${p.stock} unidades)`,
      productoId: p.id,
    });
  });
}
```

**3. Productos.js** — GET /Productos incluir `fechaVencimiento` en select, POST/PUT aceptar el campo.

**4. Configuración tenant** — en `tenant.config.js` y `/Config`:
```js
features: {
  perecederos: process.env.FEATURE_PERECEDEROS === 'true',
  // ...otros features
}
```

### Cambios requeridos en frontend

**1. ProductosView.vue** — mostrar columna de vencimiento si la feature está activa:
```vue
<template v-if="tenant.features?.perecederos">
  <th>Vencimiento</th>
</template>
<!-- En el tbody: -->
<template v-if="tenant.features?.perecederos">
  <td>
    <span v-if="p.fechaVencimiento"
      :class="estaVencido(p.fechaVencimiento) ? 'badge bg-danger' : 'badge bg-warning text-dark'">
      {{ formatFecha(p.fechaVencimiento) }}
    </span>
    <span v-else class="text-muted">—</span>
  </td>
</template>
```

**2. BajoStockView.vue** — agregar pestaña "Próximos a vencer":
```vue
<ul class="nav nav-tabs mb-3">
  <li class="nav-item"><a class="nav-link active" @click="tab='bajo_stock'">Bajo Stock</a></li>
  <li v-if="tenant.features?.perecederos" class="nav-item">
    <a class="nav-link" @click="tab='por_vencer'">Próximos a vencer</a>
  </li>
</ul>
```

**3. AlertasView.vue** — nuevos íconos/colores para alertas de tipo `vencido` y `por_vencer`.

**4. Formulario de producto** — agregar campo `fechaVencimiento` (date input) solo si la feature está activa.

---

## Procedimiento para agregar un nuevo módulo opcional

### Paso 1: Definir el feature flag
```env
# En .env del backend
FEATURE_NUEVO_MODULO=true
```

### Paso 2: Exponer via /Config
En `Config.js` y `tenant.config.js`, agregar:
```js
features: {
  // ...
  nuevoModulo: process.env.FEATURE_NUEVO_MODULO === 'true',
}
```

### Paso 3: Backend condicional
Verificar la feature antes de correr consultas pesadas:
```js
if (process.env.FEATURE_NUEVO_MODULO !== 'true') {
  return res.status(404).json({ error: 'Módulo no habilitado' });
}
```

### Paso 4: Frontend condicional
```vue
<div v-if="tenant.features?.nuevoModulo">
  <!-- UI del módulo -->
</div>
```

### Paso 5: Router guard (si es admin only)
En `router/index.js`:
```js
{
  path: '/nuevo-modulo',
  component: () => import('@/views/NuevoModuloView.vue'),
  meta: { adminOnly: true, requiredFeature: 'nuevoModulo' },
}
```
Y en el guard global: si `meta.requiredFeature && !tenant.features?.[requiredFeature]` → redirect to `/`.

---

## Deploy por cliente en Railway

### Estructura recomendada
```
Railway Project: "Lubricentro — NombreCliente"
├── Service: backend  ← mismo repo Lubricentro-back, distintas env vars
│   ├── DATABASE_URL=postgresql://...  (PostgreSQL exclusivo del cliente)
│   ├── BUSINESS_NAME=NombreCliente
│   ├── FEATURE_PERECEDEROS=true|false
│   └── ... (todas las vars del cliente)
└── Service: frontend ← mismo repo Lubricentro, VUE_APP_API_URL apunta al backend del cliente
```

### Env vars que cambian por cliente

| Variable | Lubricentro base | Farmacia | Supermercado |
|---|---|---|---|
| `BUSINESS_NAME` | Lubricentro XYZ | Farmacia ABC | Super DEF |
| `PRIMARY_COLOR` | `#FF8F00` | `#2196F3` | `#4CAF50` |
| `FEATURE_PERECEDEROS` | `false` | `true` | `true` |
| `FEATURE_BARCODE` | `true` | `true` | `true` |
| `FEATURE_FACTURACION` | `true` | `true` | `false` |
| `FEATURE_SUPPLIERS` | `true` | `false` | `true` |
| `DATABASE_URL` | DB lubricentro | DB farmacia | DB supermercado |

### Checklist de deploy para un nuevo cliente

1. Crear nuevo proyecto en Railway
2. Fork o conectar el mismo repositorio GitHub (backend y frontend)
3. Configurar todas las env vars del cliente
4. Crear base de datos PostgreSQL en Railway (aislada)
5. Correr `npx prisma db push` en el backend del cliente (via Railway deploy command)
6. Configurar dominio personalizado (opcional)
7. Actualizar `tenant.config.js` fallbacks si se agregan features nuevas

---

## Variantes de UI por rubro

### Para rubros que necesitan fuerte identidad visual diferente
En lugar de solo cambiar variables de entorno, pueden necesitar:
- Logo completamente diferente (env var `LOGO_URL`)
- Textos de UI diferentes ("Paciente" en lugar de "Cliente" para veterinaria)
- Para esto, usar `i18n` o un sistema de etiquetas configurable en `tenant.config.js`:
```js
labels: {
  cliente: process.env.LABEL_CLIENTE || 'Cliente',
  producto: process.env.LABEL_PRODUCTO || 'Producto',
}
```

### Módulos futuros por rubro

| Rubro | Módulos adicionales sugeridos |
|---|---|
| Farmacia / Veterinaria | Perecederos, lotes, recetas médicas, alertas de vencimiento |
| Supermercado / Almacén | Perecederos, ofertas/descuentos, lista de compras recurrentes |
| Ferretería | Sin perecederos, énfasis en proveedores y pedidos |
| Bazar | Sin perecederos, múltiples ubicaciones de stock |
| Lubricentro (base) | Servicios de vehículos, historial por patente (futuro) |
