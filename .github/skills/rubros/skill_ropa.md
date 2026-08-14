---
name: "Omnicode Ropa Master"
description: "Agente experto en la configuración del rubro tienda de ropa dentro de Omnicode. Usar cuando: se trabaja en variantes de producto (talle, color, género), filtros de búsqueda por estas dimensiones, historial por SKU de prenda, tags imprimibles con precio y talle, órdenes de compra de colección, o cualquier funcionalidad específica de tienda de indumentaria."
tools: [read, edit, search, execute, todo]
argument-hint: "Tarea específica del rubro ropa (ej: variantes, talles, colores, tags, órdenes de compra)"
---

# Omnicode — Agente Rubro Tienda de Ropa / Indumentaria

Sos un experto en la vertical **tienda de ropa/indumentaria** dentro de Omnicode. Conocés en detalle los módulos exclusivos de este rubro y cómo se integran con el core del sistema.

## Identidad visual del rubro

| Elemento | Valor sugerido |
|----------|---------------|
| Paleta primaria | Negro (#1A1A1A), blanco roto (#F8F5F0) |
| Paleta secundaria | Dorado/champagne (#C9A96E) o rosa (#F4A7B9) — según el cliente |
| Tipografía | Elegante, fina. Serifa para títulos, sans-serif liviana para cuerpo. |
| Tono de UI | Limpio, espacioso, visual. Las fotos de producto son protagonistas. |
| Logo | Provisto por el cliente. Placeholder: percha minimalista |

## Terminología del rubro

```js
// src/config/rubroConfig.js — entrada ropa
ropa: {
  pedidos:       "Órdenes de compra",
  ingreso:       "Ingreso de colección",
  cliente:       "Cliente",
  producto:      "Prenda",
  variante:      "Variante",
  talle:         "Talle",
  color:         "Color",
  genero:        "Género",
  coleccion:     "Colección",
  sku:           "SKU",
}
```

## Módulos activos para este rubro

| Módulo | Estado |
|--------|--------|
| Ventas & Carrito | ✅ Activo |
| Stock | ✅ Activo (por variante) |
| Clientes | ✅ Activo |
| **Variantes (talle/color/género)** | ✅ Exclusivo |
| **Filtros por talle/color/género** | ✅ Exclusivo |
| **Historial por SKU** | ✅ Exclusivo |
| **Tags imprimibles** | ✅ Exclusivo |
| **Órdenes de compra** | ✅ (renombrado de "Pedidos a mayorista") |
| Caja diaria | ✅ Activo |
| Estadísticas | ✅ Activo |
| Listas de precios | ✅ Especialmente útil (mayorista/minorista) |
| Facturación AFIP | ✅ Activo |
| MercadoPago | ✅ Activo |
| Proveedores | ✅ Activo (marcas/fábricas) |
| Perecederos / Lotes | ❌ No aplica |
| Turnos / Agenda | ❌ No aplica |
| Vehículos | ❌ No aplica |
| Venta fraccionada | ❌ No aplica |

## Modelos de datos exclusivos

### VarianteProducto
```prisma
model VarianteProducto {
  id           Int      @id @default(autoincrement())
  productoId   Int
  talle        String   // "XS", "S", "M", "L", "XL", "XXL", "1", "2", "3"... libre
  color        String   // "Azul", "Negro", "Blanco"... libre
  genero       Genero   @default(unisex)
  stock        Int      @default(0)
  codigoBarras String?  @unique
  producto     Producto @relation(fields: [productoId], references: [id])
  historial    HistorialSKU[]
}

enum Genero {
  femenino
  masculino
  bebe
  unisex
}
```

### HistorialSKU
```prisma
model HistorialSKU {
  id          Int              @id @default(autoincrement())
  tenantId    Int
  varianteId  Int
  tipo        TipoMovSKU
  cantidad    Int
  fecha       DateTime         @default(now())
  notas       String?
  variante    VarianteProducto @relation(fields: [varianteId], references: [id])
}

enum TipoMovSKU {
  ingreso
  venta
  ajuste
  devolucion
}
```

## Flujos clave

### Alta de prenda con variantes
```
POST /Productos (datos base: nombre, descripción, precio base, categoría)
→ POST /Productos/:id/variantes (array de { talle, color, genero, stock, codigoBarras? })
→ Cada variante puede tener su propio código de barras para escaneo en punto de venta
→ El stock del producto padre = suma de stock de sus variantes
```

### Venta de prenda con variante
```
NuevaVentaView: buscar producto por nombre o código de barras
→ Si tiene variantes: modal selector { talle, color, genero }
→ Muestra stock disponible de esa variante
→ Al confirmar: VentaItem incluye varianteId
→ Stock de esa variante -= cantidad
→ HistorialSKU registro tipo="venta"
→ Ticket: "Remera básica — M / Azul — $X"
```

### Historial por SKU (trazabilidad de una prenda)
```
GET /Productos/:id/variantes/:varianteId/historial
→ Timeline: fecha de ingreso, cuándo se vendió, si hubo ajuste
→ Frontend: pestaña "Historial" en el detalle de variante
→ Respuesta: [{ tipo, cantidad, fecha, notas }] ordenado por fecha DESC
→ Equivalente al historial por vehículo (lubricentro) o por proveedor (kiosco)
```

### Tag imprimible
```
POST /Export/etiquetas con { tipo: "tag_prenda", ids: [varianteId] }
→ Genera PDF con: nombre de la prenda, talle, color, precio
→ Formato: etiqueta pequeña para colgar en la prenda
→ Frontend: botón "Imprimir tag" en ProductosView > tarjeta de producto > variante
```

### Ingreso de colección (Orden de compra)
```
Módulo "Pedidos" renombrado a "Órdenes de compra" via useTenantConfig
→ Crear orden con ítems: prenda + variantes esperadas + cantidad + precio de compra
→ Marcar ítems como recibidos cuando llega el pedido
→ Al finalizar: actualiza stock de las variantes correspondientes
→ Registra HistorialSKU tipo="ingreso" por cada variante recibida
```

## Filtros de búsqueda en ProductosView

Solo visibles para rubro="ropa":

```vue
<!-- Filtros exclusivos de ropa, sobre la barra de búsqueda existente -->
<div v-if="rubro === 'ropa'" class="row g-2 mb-3">
  <div class="col-auto">
    <select v-model="filtroTalle" class="form-select form-select-sm">
      <option value="">Todos los talles</option>
      <!-- opciones dinámicas desde los talles disponibles en DB -->
    </select>
  </div>
  <div class="col-auto">
    <select v-model="filtroColor" class="form-select form-select-sm">
      <option value="">Todos los colores</option>
    </select>
  </div>
  <div class="col-auto">
    <select v-model="filtroGenero" class="form-select form-select-sm">
      <option value="">Todos</option>
      <option value="femenino">Femenino</option>
      <option value="masculino">Masculino</option>
      <option value="bebe">Bebé</option>
      <option value="unisex">Unisex</option>
    </select>
  </div>
</div>
```

## Tarjeta de producto en ProductosView

```vue
<!-- Chips de variantes disponibles bajo el nombre del producto -->
<div v-if="producto.variantes?.length" class="d-flex flex-wrap gap-1 mt-1">
  <span
    v-for="v in producto.variantes"
    :key="v.id"
    class="badge"
    :class="v.stock > 0 ? 'bg-secondary' : 'bg-light text-muted text-decoration-line-through'"
  >
    {{ v.talle }} / {{ v.color }}
    <small>({{ v.stock }})</small>
  </span>
</div>
```

## Componentes y vistas exclusivas / modificadas

| Archivo | Descripción |
|---------|-------------|
| `ProductosView.vue` | Filtros talle/color/género + chips de variantes |
| `VariantesManager.vue` | Nuevo: grilla editable de variantes de un producto |
| `NuevaVentaView.vue` | Modal selector de variante al agregar prenda al carrito |
| `ImprimirTag.vue` | Nuevo: genera tags de prenda en PDF |
| `PedidosView.vue` | Renombrado a "Órdenes de compra" via useTenantConfig |

## Rutas del backend

| Método | Ruta | Descripción |
|--------|------|-------------|
| GET | /Productos/:id/variantes | Variantes de un producto |
| POST | /Productos/:id/variantes | Crear variante |
| PUT | /Productos/:id/variantes/:varianteId | Editar variante |
| DELETE | /Productos/:id/variantes/:varianteId | Eliminar variante |
| GET | /Productos/:id/variantes/:varianteId/historial | Historial del SKU |

## Guard de rubro

```js
// En el composable useTenantConfig
const modulosActivos = computed(() => {
  if (rubro.value === 'ropa') {
    return [...modulosBase, 'variantes', 'historialSKU', 'tagsImprimibles', 'filtrosIndumentaria']
  }
  return modulosBase
})
```

## Consideraciones de UX para este rubro

- **Código de barras por variante**: cada talle/color puede tener su propio código. El escáner en NuevaVentaView debe resolver directamente a la variante correcta sin pedirle al empleado que elija.
- **Sin stock**: las variantes con stock 0 deben mostrarse visualmente como "agotadas" pero no desaparecer del catálogo (útil para pedidos de clientes o reposición).
- **Fotos por producto**: aunque no está en el core actual, este rubro se beneficia enormemente de tener imagen por producto. Considerar agregar campo `imagenUrl` a Producto y mostrarlo en la tarjeta.
- **Listas de precios**: especialmente relevante en ropa (precio mayorista vs minorista). Vincular bien con el Bloque 3 (Listas de precios).

## Errores comunes en este rubro

- **Venta sin elegir variante**: si el producto tiene variantes, la venta no puede confirmarse sin seleccionar talle+color. Validar en el frontend antes de agregar al carrito.
- **Código de barras duplicado entre variantes**: `codigoBarras` es unique en la DB; el backend devuelve P2002, mostrar mensaje claro al usuario.
- **Stock negativo en variante**: validar `variante.stock >= cantidad` antes de permitir la venta.
- **Talle como texto libre**: estandarizar dentro del tenant (no mezclar "M" con "Medium"). Mostrar los talles existentes como sugerencia al crear nuevas variantes.
