---
name: dolar-inflacion
description: "Skill para trabajar con cotizaciones del dólar, índices de inflación y ajuste masivo de precios en Lubricentro. Usar cuando: se trabaja con el widget de dólar en el dashboard, las cards de cotización/inflación en Estadísticas, el modal de ajuste masivo de precios, o las rutas /Estadisticas/dolar | /inflacion | /ajuste-precios."
argument-hint: "Qué necesitás hacerle: dolar widget | inflacion card | ajuste-precios modal | nueva api | fix de fetch"
---

# Skill: Dólar e Inflación — Lubricentro

## Qué cubre esta skill

Las funcionalidades de datos económicos externos (dólar + inflación argentina) y el ajuste masivo de precios a partir de esos datos.

## APIs externas usadas

| API | URL | Descripción |
|-----|-----|-------------|
| **dolarapi.com** | `https://dolarapi.com/v1/dolares` | Array de cotizaciones: oficial, blue, bolsa, cripto, tarjeta, mayorista. Gratuita, sin auth, CORS habilitado. |
| **argentinadatos.com** | `https://api.argentinadatos.com/v1/finanzas/indices/inflacion` | Array de `{ fecha: 'YYYY-MM', valor: number }` desde 1943. Gratuita, sin auth. |

**Estructura de respuesta — dolarapi:**
```json
[
  { "casa": "oficial",    "nombre": "Oficial",    "compra": 1050, "venta": 1090 },
  { "casa": "blue",       "nombre": "Blue",       "compra": 1270, "venta": 1280 },
  { "casa": "tarjeta",    "nombre": "Tarjeta",    "compra": null, "venta": 1634 },
  { "casa": "bolsa",      "nombre": "Bolsa",      "compra": 1250, "venta": 1260 },
  { "casa": "cripto",     "nombre": "Cripto",     "compra": 1265, "venta": 1275 },
  { "casa": "mayorista",  "nombre": "Mayorista",  "compra": 1045, "venta": 1055 }
]
```

**Estructura de respuesta — inflacion (procesada en el backend):**
```json
{
  "mensual": [ { "fecha": "2024-03", "valor": 11 }, ... ],  // últimos 12 meses
  "interanual": 211.4,                                       // % calculado con compounding
  "ultimoMes": { "fecha": "2025-04", "valor": 3.7 }
}
```

## Backend — Rutas en Estadisticas.js

| Ruta | Método | Qué hace |
|------|--------|----------|
| `/Estadisticas/dolar` | `GET` | Proxy hacia dolarapi.com. Devuelve array completo de cotizaciones. Error 502 si la API externa falla. |
| `/Estadisticas/inflacion` | `GET` | Proxy hacia argentinadatos.com. Calcula interanual con compounding, devuelve los últimos 12 meses. Error 502 si la API externa falla. |
| `/Estadisticas/ajuste-precios` | `POST` | Ajuste masivo. Body: `{ porcentaje: number, campo: 'venta'|'compra'|'ambos', categoriaId?: number }`. Graba `HistorialPrecio` por cada producto modificado. |

**Registro de historial de precios en ajuste masivo:**
```js
// motivo sigue el patrón:
motivo: `ajuste_inflacion_${porcentaje}%`
// campo: 'venta' | 'compra'
```

## Frontend — Servicios (`estadisticaService.js`)

```js
export const obtenerDolar     = () => api.get('/Estadisticas/dolar');
export const obtenerInflacion = () => api.get('/Estadisticas/inflacion');
export const ajustarPrecios   = (datos) => api.post('/Estadisticas/ajuste-precios', datos);
// datos: { porcentaje, campo, categoriaId? }
```

## Frontend — Componentes que usan estos datos

### InicioView.vue — Widget de dólar (dashboard)
- Ref: `dolar` (array de cotizaciones)
- Se carga en `cargarDatos()` con `obtenerDolar()`, no bloquea el resto del dashboard
- Muestra oficial / blue / tarjeta en una fila compacta debajo de top deudores
- Maneja null graciosamente (si falla la API, no se muestra el widget)

### EstadisticasView.vue — Cards y modal
**Card de cotización del dólar:**
- Computed `dolarBlue`: `dolar.value?.find(d => d.casa === 'blue')`
- Muestra: oficial venta, blue venta, tarjeta venta, bolsa
- Sección "Equivalente en USD" convierte top métricas al tipo de cambio seleccionado
- Helper `toUSD(monto, tipo)` → divide monto por `cotizacion.venta`

**Card de inflación:**
- Refs: `inflacion` (objeto con `mensual`, `interanual`, `ultimoMes`)
- Tabla mensual con badges de color (≥10% → danger, ≥5% → warning, resto → success)
- Botón "Sugerir ajuste de precios" rellena el modal con el % del último mes

**Modal de ajuste masivo de precios:**
- Teleport a `body` para evitar z-index issues
- Refs: `modalAjuste` (boolean), `ajustePorcentaje`, `ajusteCampo`, `ajustando`, `ajusteResultado`
- Shortcuts de porcentaje (+5%, +10%, +25%, +50%)
- Selector de campo: venta / compra / ambos
- Después del ajuste muestra el mensaje de éxito con cantidad de productos actualizados
- Función principal: `ejecutarAjuste()` → llama `ajustarPrecios({ porcentaje, campo })`

## Patrones de manejo de errores

```js
// Carga no bloqueante (dashboard):
try {
  const resp = await obtenerDolar();
  dolar.value = resp.data;
} catch { /* silencioso — no arruina el resto del dashboard */ }

// Carga bloqueante (estadísticas):
try {
  const [r1, r2] = await Promise.all([obtenerDolar(), obtenerInflacion()]);
  dolar.value = r1.data;
  inflacion.value = r2.data;
} catch (e) {
  console.error('Error al cargar datos económicos:', e.message);
}
```

## Consideraciones para nuevas funcionalidades

- **Caché**: Las APIs externas no tienen límite documentado, pero en producción conviene cachear las respuestas 15-30 min (con `node-cache` o similar) para no depender de disponibilidad externa en cada visita.
- **Nueva API de dólar**: Si dolarapi.com cambia, solo hay que cambiar la URL en `Estadisticas.js` — el frontend no se toca.
- **Perecederos en estadísticas**: El campo `perecedero: Boolean` y `fechaVencimiento: DateTime?` existen en `Producto` pero aún no hay rutas ni vistas de estadísticas para ellos. Las alertas de vencimiento están en `Alertas.js`.
- **Historial de precios**: `HistorialPrecio` acumula todos los ajustes. Se puede construir un gráfico de evolución de precios con estos datos en el futuro.
