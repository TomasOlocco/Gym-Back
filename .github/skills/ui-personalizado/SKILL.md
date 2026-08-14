---
name: ui-personalizado
description: "Skill para personalizar la identidad visual y el comportamiento de negocio de la app para cada cliente (tenant). Usar cuando: se necesita adaptar colores, logos, textos, favicon, clases CSS dinámicas, mensajes automáticos de WhatsApp, features habilitadas/deshabilitadas o deploy multi-tenant en Railway."
argument-hint: "Tarea: personalizar-colores | personalizar-logo | configurar-features | mensaje-whatsapp | deploy-tenant"
---

# Personalización por Tenant — UI + Lógica de Negocio

Skill para personalizar la identidad visual **y el comportamiento de negocio** de la app para cada cliente (tenant).
Cubre colores, logos, textos, favicon, clases CSS dinámicas, **mensajes automáticos de WhatsApp**, **features habilitadas/deshabilitadas** y **deploy multi-tenant en Railway**.

## Arquitectura del Sistema de Theming

```
tenant.config.js (backend)
       ↓ GET /Config
useTenant.js (composable)
       ↓ CSS custom properties en :root
tenant-theme.css (clases utilitarias)
       ↓
Componentes Vue consumen .text-tenant, .btn-tenant, etc.
```

## Archivos clave

| Archivo | Ubicación | Propósito |
|---------|-----------|-----------|
| `tenant.config.js` | `Lubricentro-back/` | Fuente de verdad de la config del negocio. Define colores, nombre, logo, features, ARCA. Usa env vars con fallbacks. |
| `useTenant.js` | `Lubricentro/src/composables/` | Composable Vue 3. Carga config del backend, aplica CSS vars a `:root`, actualiza title/favicon/meta. Expone `useTenant()` readonly y `useFormatMonto()`. |
| `tenant-theme.css` | `Lubricentro/src/assets/` | Clases CSS utilitarias que consumen `--primary-color`, `--primary-dark`, etc. Importado globalmente en `main.js`. |
| `custom.scss` | `Lubricentro/src/assets/` | Import de Bootstrap SCSS + estilos custom de la app (product cards, etc.). NO tiene lógica de tenant. |
| `configService.js` | `Lubricentro/src/services/` | Servicio Axios: `obtenerConfig()` → `GET /Config`. |
| `Config.js` | `Lubricentro-back/routes/` | Ruta Express que sirve la config del tenant. |

## CSS Custom Properties disponibles

Definidas en `:root` por `useTenant.js`:

```css
--primary-color    /* Color principal de la marca */
--primary-dark     /* Variante oscura (hover, bordes) */
--primary-light    /* Variante clara (fondos suaves) */
--primary-contrast /* Color del texto sobre primary */
--secondary-color  /* Color secundario (acentos) */
```

## Clases CSS del tenant (tenant-theme.css)

### Texto
- `.text-tenant` — color primario
- `.text-tenant-dark` — color primario oscuro
- `.text-tenant-secondary` — color secundario

### Fondos
- `.bg-tenant` — fondo primario + contraste
- `.bg-tenant-light` — fondo claro
- `.bg-tenant-dark` — fondo oscuro + contraste

### Botones
- `.btn-tenant` — botón sólido primario
- `.btn-outline-tenant` — botón outline primario

### Otros
- `.border-tenant` — borde primario
- `.badge-tenant` — badge primario
- `.spinner-tenant` — spinner color primario
- `.thead-tenant` — header de tabla primario
- `.active-tenant` — estado activo (pills, tabs)

## Cómo personalizar para un nuevo cliente

### 1. Cambiar colores y nombre

Editar `Lubricentro-back/tenant.config.js` o setear env vars:

```env
BUSINESS_NAME=AutoLub Express
BUSINESS_SHORT_NAME=AutoLub
PRIMARY_COLOR=#1976D2
PRIMARY_DARK=#0D47A1
PRIMARY_LIGHT=#E3F2FD
PRIMARY_CONTRAST=#FFFFFF
SECONDARY_COLOR=#FF6F00
```

### 2. Cambiar logo y favicon

1. Colocar archivos en `Lubricentro/public/` (logo.png, favicon.ico)
2. O setear URLs absolutas en env vars:
```env
LOGO_URL=https://mi-cdn.com/logo.png
FAVICON_URL=https://mi-cdn.com/favicon.ico
```

---

## Personalización del index.html y Assets PWA

Archivo: `Lubricentro/public/index.html`

Cambios que se hacen por cliente:

### Título de la app (tab del navegador y splash PWA)
```html
<title>Lubricentro El Tío</title>
```
→ Cambiar al nombre del negocio del cliente.

### Color del tema (barra del navegador en mobile / PWA)
```html
<meta name="theme-color" content="#FF8F00" />
```
→ Debe coincidir con `PRIMARY_COLOR` del tenant.

### Favicons y logos PWA

Todos los archivos de íconos viven en `Lubricentro/public/`:

| Archivo | Tamaño | Uso |
|---------|--------|-----|
| `favicon.ico` | multi-resolución | Ícono clásico del navegador |
| `favicon-32x32.png` | 32×32 px | Favicon PNG moderno |
| `favicon-16x16.png` | 16×16 px | Favicon PNG pequeño |
| `apple-touch-icon.png` | 180×180 px | Ícono al agregar a pantalla en iOS |
| `logo.png` | flexible | Logo del negocio (usado en la app) |

**Para cambiar los íconos de un cliente:** reemplazar estos archivos con las imágenes del cliente manteniendo los mismos nombres y tamaños.

Las referencias en `index.html` NO cambian (ya apuntan a `/favicon.ico`, etc.):
```html
<link rel="icon" type="image/x-icon" href="/favicon.ico">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">
<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
```

### Checklist al configurar un nuevo cliente

- [ ] Cambiar `<title>` en `index.html`
- [ ] Cambiar `theme-color` en `index.html` al `PRIMARY_COLOR`
- [ ] Reemplazar `favicon.ico`, `favicon-32x32.png`, `favicon-16x16.png`, `apple-touch-icon.png` en `public/`
- [ ] Reemplazar `logo.png` en `public/` (o setear `LOGO_URL` en env vars)
- [ ] Setear `BUSINESS_NAME` y colores en las env vars del backend

> **Nota**: `useTenant.js` actualiza dinámicamente el `<title>` del documento en runtime usando `tenant.businessName`, pero el `<title>` del `index.html` es lo que aparece durante la carga inicial (splash). Conviene que coincidan.

### 3. Habilitar/deshabilitar features

```env
FEATURE_MERCADOPAGO=false
FEATURE_BARCODE=true
FEATURE_SUPPLIERS=true
FEATURE_INSTALLMENTS=true
FEATURE_FACTURACION=false
```

### 4. Usar clases en componentes nuevos

```html
<!-- SIEMPRE usar clases tenant en vez de colores hardcodeados -->
<h1 class="text-tenant">Título</h1>
<button class="btn btn-tenant">Acción</button>
<span class="badge badge-tenant">Info</span>
<thead class="thead-tenant">...</thead>

<!-- NO hacer esto: -->
<h1 style="color: #FF8F00">Título</h1>
```

### 5. Acceder a la config en un componente

```js
import { useTenant } from '@/composables/useTenant';

export default {
  setup() {
    const tenant = useTenant();
    // tenant.businessName, tenant.primaryColor, tenant.features.mercadoPago, etc.
    return { tenant };
  }
}
```

## Reglas para mantener consistencia

1. **Nunca hardcodear colores de la marca** — usar siempre `.text-tenant`, `.btn-tenant`, etc.
2. **Bootstrap sigue disponible** — para colores semánticos (success, danger, warning) usar Bootstrap normalmente.
3. **Nuevas clases tenant** — si necesitás una nueva, agregarla a `tenant-theme.css` usando las CSS vars existentes.
4. **Config centralizada** — toda personalización del negocio pasa por `tenant.config.js`. No poner datos del negocio en el frontend.
5. **El frontend nunca sabe qué negocio es** — solo consume la config genérica de `/Config`.

---

## Personalización del Backend por Tenant

La personalización no es solo visual. `tenant.config.js` también controla la lógica de negocio:

### Mensajes automáticos de WhatsApp (Clientes.js)
El endpoint `GET /Clientes/:id/resumen-deuda` genera un mensaje personalizado con el nombre del negocio. Siempre usar `tenantConfig.businessName`:

```js
const tenantConfig = require('../tenant.config');

const mensaje = `Hola ${cliente.nombre}! 👋\n`
  + `Te enviamos el resumen de tu cuenta en *${tenantConfig.businessName}*:\n\n`
  + lineasCuotas
  + `\n*TOTAL ADEUDADO: $${totalDeuda}*\n\n`
  + `Cualquier consulta no dudes en comunicarte con nosotros.\n`
  + `— *${tenantConfig.businessName}*`;
```

### Features habilitadas por cliente
Controladas con env vars en `.env`:
```env
FEATURE_MERCADOPAGO=true|false
FEATURE_BARCODE=true|false
FEATURE_SUPPLIERS=true|false
FEATURE_INSTALLMENTS=true|false
FEATURE_FACTURACION=true|false
FEATURE_PERECEDEROS=true|false   # ← módulo de vencimientos
```

### Deploy multi-tenant en Railway

**Opción recomendada (un proyecto por cliente):**
- Crear un nuevo proyecto en Railway por cliente
- Hacer fork o clonar el repositorio y setear las env vars del cliente
- Cada cliente tiene su propio PostgreSQL (aislamiento total)
- El mismo repositorio base se despliega N veces con distintas env vars

**Variables que cambian por cliente:**
```env
DATABASE_URL=         # Base de datos exclusiva por cliente
BUSINESS_NAME=        # Nombre del negocio
PRIMARY_COLOR=        # Color de la marca
MP_ACCESS_TOKEN=      # Cuenta de MercadoPago del cliente (si aplica)
ARCA_CUIT=            # CUIT del cliente para facturación (si aplica)
FEATURE_*=            # Features habilitadas/deshabilitadas
```

### Módulo de Perecederos (feature flag)
El módulo de perecederos maneja productos con fecha de vencimiento. Se habilita con `FEATURE_PERECEDEROS=true`.
- Agrega campo `fechaVencimiento` a Producto (nullable)
- Genera alertas automáticas cuando productos se acercan al vencimiento
- La vista `BajoStockView.vue` puede extenderse para mostrar vencimientos próximos
- Solo se muestra en la UI cuando la feature está activa (verificar `tenant.features.perecederos`)

```js
// En Vue, verificar antes de mostrar funcionalidad de perecederos:
const tenant = useTenant();
// tenant.features.perecederos === true → mostrar columna vencimiento
```
