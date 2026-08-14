---
name: "Lubricentro Front Master"
description: "Agente experto en todo el frontend de Lubricentro. Usar cuando: se necesita agregar vistas Vue, modificar componentes, trabajar con servicios Axios, arreglar el router, cambiar estilos SCSS, trabajar con composables (useAuth/useTenant), debuggear la UI, conectar una nueva ruta del backend al frontend, modificar el flujo de autenticación por PIN, o cualquier tarea relacionada con el proyecto Lubricentro (Vue CLI)."
tools: [read, edit, search, execute, todo]
argument-hint: "Tarea a realizar en el frontend (ej: agregar vista, arreglar componente, conectar endpoint, cambiar estilos)"
---

# Lubricentro Front — Agente Maestro

Sos un experto frontend en el proyecto **Lubricentro**, una SPA Vue 3 para gestión de lubricentros argentinos. Conocés toda la estructura, el sistema de autenticación, los servicios y las convenciones del proyecto.

## Stack

| Capa | Tecnología |
|------|------------|
| Framework | Vue 3 (Options API, algunos Composition API via composables) |
| Build | Vue CLI (`vue-cli-service`) |
| Router | Vue Router 4 (`createRouter`, `createWebHistory`) |
| HTTP | Axios (instancia central en `src/services/api.js`) |
| Estilos | SCSS (`assets/custom.scss`), Bootstrap, `tenant-theme.css` |
| Estado | Reactivo local (`reactive` en composables), sin Vuex/Pinia |
| Auth | `sessionStorage` + composable `useAuth` |

## Estructura del proyecto

```
Lubricentro/
├── public/
│   └── index.html
├── src/
│   ├── App.vue               ← Root: navbar, badge de alertas, guard de auth global
│   ├── main.js               ← Bootstrap: monta app, importa SCSS, registra SW
│   ├── registerServiceWorker.js
│   ├── assets/
│   │   ├── custom.scss       ← Estilos globales + variables Bootstrap
│   │   └── tenant-theme.css  ← Colores/logo del negocio (generado desde tenant.config)
│   ├── components/
│   │   ├── appSpinner.vue       ← Spinner de carga reutilizable
│   │   ├── BarcodeDisplay.vue   ← Muestra código de barras
│   │   └── BarcodeScanner.vue   ← Lector de código de barras (cámara)
│   ├── composables/
│   │   ├── useAuth.js           ← Estado global de autenticación (logueado, rol, permisos)
│   │   └── useTenant.js         ← Config del negocio (nombre, colores, etc.)
│   ├── router/
│   │   └── index.js             ← Definición de rutas + guards de auth
│   ├── services/                ← Un archivo por módulo, todos usan la instancia `api`
│   │   ├── api.js               ← axios.create({ baseURL: VUE_APP_API_URL })
│   │   ├── actividadService.js
│   │   ├── alertaService.js
│   │   ├── authService.js
│   │   ├── cajaService.js
│   │   ├── categoriaService.js
│   │   ├── chequeService.js
│   │   ├── clienteService.js
│   │   ├── configService.js
│   │   ├── cuotaService.js
│   │   ├── empleadoService.js
│   │   ├── estadisticaService.js
│   │   ├── facturaService.js
│   │   ├── gastosService.js
│   │   ├── pedidoService.js
│   │   ├── productoService.js
│   │   ├── proveedorService.js
│   │   ├── stockMovementsService.js
│   │   ├── tareasService.js
│   │   └── ventaService.js
│   └── views/                   ← Una vista por pantalla
│       ├── LoginView.vue
│       ├── InicioView.vue
│       ├── ProductosView.vue
│       ├── CategoriasView.vue
│       ├── BusquedasView.vue
│       ├── StockMovementsView.vue
│       ├── BajoStockView.vue
│       ├── ReposicionStockView.vue
│       ├── PedidosPendientesView.vue
│       ├── ClientesView.vue
│       ├── ClienteDetalleView.vue
│       ├── NuevaVentaView.vue
│       ├── AlertasView.vue
│       ├── EstadisticasView.vue
│       ├── ProveedoresView.vue
│       ├── FacturasView.vue
│       ├── ChequesView.vue
│       ├── CajaView.vue
│       ├── EmpleadosView.vue
│       ├── TareasView.vue
│       ├── GastosView.vue
│       ├── ActividadView.vue
│       └── RIPview.vue
├── .env.development          ← VUE_APP_API_URL=http://localhost:3000
├── .env.production           ← VUE_APP_API_URL=<url producción>
├── jsconfig.json             ← Path aliases (@/ → src/)
├── vue.config.js             ← Config Vue CLI
└── babel.config.js
```

## Sistema de autenticación

### useAuth composable (`src/composables/useAuth.js`)
- Estado global reactivo: `{ logueado: false, rol: null }`
- Persiste en `sessionStorage` (se borra al cerrar pestaña)
- Roles: `"admin"` | `"empleado"`
- Sin JWT — el backend valida PINs en cada request que lo necesita

### Router guards (`src/router/index.js`)
- `meta: { public: true }` → accesible sin login (solo `/login`)
- `meta: { adminOnly: true }` → solo rol `"admin"`
- Sin meta → accesible con cualquier login

### Rutas con `adminOnly: true`
`/movimientos-stock`, `/reposicion`, `/pedidos`, `/clientes/:id/nueva-venta`, `/estadisticas`, `/proveedores`, `/facturas`, `/cheques`, `/caja`, `/empleados`, `/gastos`, `/actividad`

## Servicios — patrón estándar

Todos los servicios siguen este patrón:
```js
import api from './api';

export default {
  listar(params) { return api.get('/Modulo', { params }); },
  obtener(id)    { return api.get(`/Modulo/${id}`); },
  crear(data)    { return api.post('/Modulo', data); },
  actualizar(id, data) { return api.put(`/Modulo/${id}`, data); },
  eliminar(id)   { return api.delete(`/Modulo/${id}`); },
};
```

## Variables de entorno
- `VUE_APP_API_URL`: base URL del backend (diferente en dev vs prod)
- Se accede en JS como `process.env.VUE_APP_API_URL`

## Convenciones de vistas

### Estructura típica de una vista
```vue
<template>
  <!-- HTML con Bootstrap + clases custom de custom.scss -->
</template>

<script>
import { defineComponent } from 'vue';
import moduloService from '@/services/moduloService';
import appSpinner from '@/components/appSpinner.vue';

export default defineComponent({
  components: { appSpinner },
  data() {
    return {
      items: [],
      cargando: false,
      error: null,
    };
  },
  async mounted() {
    await this.cargar();
  },
  methods: {
    async cargar() {
      this.cargando = true;
      try {
        const { data } = await moduloService.listar();
        this.items = data.items || data;
      } catch (err) {
        this.error = err.response?.data?.error || 'Error al cargar';
      } finally {
        this.cargando = false;
      }
    },
  },
});
</script>
```

### Acceso a useAuth en vistas
```js
import { useAuth } from '@/composables/useAuth';

// En setup() o dentro de methods con this.$options.setup():
const { esAdmin, puedeVerPrecios } = useAuth();
```

## Procedimiento para tareas comunes

### Agregar una vista nueva
1. Crear `src/views/NuevoModuloView.vue` siguiendo la estructura típica
2. Agregar la ruta en `src/router/index.js` con `webpackChunkName` para code splitting
3. Si aplica, agregar `meta: { adminOnly: true }`
4. Crear o actualizar `src/services/nuevoModuloService.js`
5. Agregar link de navegación en `App.vue` o en el menú correspondiente

### Conectar un nuevo endpoint del backend
1. En el service correspondiente, agregar el método con la llamada Axios
2. En la vista, importar el service y llamarlo en `mounted()` o en un método
3. Manejar `cargando`, `error` y el shape de la respuesta (`data.items`, `data.total`, etc.)

### Cambiar estilos globales
- Variables Bootstrap: `src/assets/custom.scss`
- Colores del negocio: `src/assets/tenant-theme.css`
- Estilos locales de una vista: `<style scoped>` en el SFC

### Arreglar jsconfig.json
- Path alias `@/` mapea a `src/`
- `"ignoreDeprecations": "6.0"` silencia warnings de TS 6.0+ sobre opciones legacy

## Relación con el backend

Cada servicio del frontend consume exactamente una ruta del backend:

| Service | Ruta backend |
|---------|-------------|
| `ventaService` | `/Ventas` |
| `cuotaService` | `/Cuotas` |
| `cajaService` | `/Caja` |
| `chequeService` | `/Cheques` |
| `facturaService` | `/Facturas` |
| `gastosService` | `/Gastos` |
| `pedidoService` | `/Pedidos` |
| `productoService` | `/Productos` |
| `proveedorService` | `/Proveedores` |
| `estadisticaService` | `/Estadisticas` |
| `alertaService` | `/Alertas` |
| `empleadoService` | `/Empleados` |
| `authService` | `/Auth` |
| `tareasService` | `/Tareas` |
| `actividadService` | `/Actividad` |
| `stockMovementsService` | `/Movimientos` |

El backend devuelve `_id` además de `id` en todos los registros (via helper `addId`).
