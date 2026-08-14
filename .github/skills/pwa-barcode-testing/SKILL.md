---
name: pwa-barcode-testing
description: "Skill para trabajar con escaneo de código de barras en la PWA de Lubricentro y para testear la app localmente desde un celular. Usar cuando: se necesita probar el escáner de código de barras, hostear la app en la red local para testeo mobile, agregar o modificar BarcodeScanner.vue, integrar escaneo en nuevas vistas, o solucionar problemas de cámara/HTTPS en PWA."
argument-hint: "Tarea: testeo-local | agregar-scanner | mejorar-scanner | debug-camara | integrar-en-vista"
---

# Skill: PWA Barcode Testing & Mobile Dev

## Qué cubre esta skill

- Hostear la app Vue en la red local para probarla desde el celular (con HTTPS, requerido para la cámara)
- Usar y modificar el componente `BarcodeScanner.vue` (Quagga2)
- Integrar el scanner en nuevas vistas
- Solucionar problemas frecuentes (cámara bloqueada, HTTPS faltante, Quagga no detecta)

---

## Arquitectura del escáner

### Componente: `BarcodeScanner.vue`
**Ruta:** `Lubricentro/src/components/BarcodeScanner.vue`

- Usa `@ericblade/quagga2` (lazy import, no se carga hasta que se usa)
- Abre la cámara trasera (`facingMode: 'environment'`)
- Emite el evento `@detected(code: string)` con el código detectado
- Se cierra automáticamente 800ms después de detectar un código

**Props:**
```js
btnText: String  // Texto del botón (default: 'Escanear código')
btnClass: String // Clase extra del botón (ej: 'btn-sm', 'w-100')
```

**Eventos:**
```js
@detected(code) // Emite el código de barras detectado como string
```

### Vistas que ya lo usan

| Vista | Uso |
|-------|-----|
| `NuevaVentaView.vue` | Escanea → busca producto → si hay 1 resultado lo agrega al carrito automáticamente |
| `ProductosView.vue` | Escanea → rellena el campo `codigoBarras` al registrar un producto nuevo |

### Integración estándar en una vista
```vue
<template>
  <BarcodeScanner
    btn-text="Escanear"
    btn-class="btn-sm"
    @detected="onBarcodeDetected"
  />
</template>

<script>
import BarcodeScanner from '@/components/BarcodeScanner.vue';

export default {
  components: { BarcodeScanner },
  methods: {
    onBarcodeDetected(code) {
      // code es el string del código de barras (ej: "7790895000153")
      // Hacer búsqueda, rellenar campo, etc.
    }
  }
}
</script>
```

---

## Testeo local desde el celular (HTTPS requerido)

**IMPORTANTE:** El navegador bloquea el acceso a la cámara en páginas no seguras (HTTP). Para testear el escáner en tu celular, la app DEBE servirse con HTTPS.

### Opción A — Vue CLI con HTTPS (LAN local, recomendada para desarrollo rápido)

1. **Obtener la IP local de la PC:**
```powershell
# Buscar la IPv4 de tu PC en la red WiFi
ipconfig | Select-String "IPv4"
# Ejemplo resultado: 192.168.1.100
```

2. **Arrancar el servidor Vue con HTTPS y host expuesto:**
```powershell
cd Lubricentro
npx vue-cli-service serve --https --host 0.0.0.0
```

3. **En el celular:** Abrir Chrome y navegar a `https://192.168.1.100:8080`
   - Chrome mostrará una advertencia de certificado no confiable → tocar "Avanzado" → "Continuar"
   - La app cargará y la cámara funcionará

4. **Para que el celular llegue al backend también**, arrancar el back con:
```powershell
cd Lubricentro-back
npm run dev   # escucha en puerto 3000
```
   - En el celular, el frontend hace llamadas a `http://localhost:3000` → esto NO funciona desde el celular
   - Solución: crear un `.env.development.local` en `Lubricentro/` con:
```
VUE_APP_API_URL=http://192.168.1.100:3000
```
   - **Reemplazar `192.168.1.100` con tu IP real**

### Opción B — ngrok (recomendada para demos, acceso desde cualquier red)

ngrok crea un túnel público HTTPS hacia tu PC. Ideal para mostrar la app a alguien fuera de tu red.

1. **Instalar ngrok:**
```powershell
# Con npm (no requiere cuenta para uso básico)
npm install -g ngrok
# O descargar desde https://ngrok.com/download
```

2. **Arrancar la app Vue normal (HTTP):**
```powershell
cd Lubricentro
npm run serve
# Escucha en http://localhost:8080
```

3. **En otra terminal, crear el túnel:**
```powershell
ngrok http 8080
# ngrok muestra: Forwarding https://xxxx-xxxx.ngrok-free.app -> http://localhost:8080
```

4. **Copiar la URL HTTPS** (ej: `https://abcd-1234.ngrok-free.app`) y abrirla en el celular

5. **Hacer lo mismo para el backend** (si el frontend llama a localhost:3000):
```powershell
ngrok http 3000
# Obtener URL como https://yyyy-5678.ngrok-free.app
```
   - Actualizar `VUE_APP_API_URL` con la nueva URL del backend en ngrok

> **Nota:** Con la cuenta gratuita de ngrok, las URLs cambian cada vez que reiniciás el túnel. Usá la Opción A para desarrollo del día a día.

### Opción C — HTTPS con certificado auto-firmado (más estable en LAN)

Si la advertencia de Chrome en la Opción A molesta, se puede crear un certificado auto-firmado y agregarlo como confiable en el celular.

```powershell
# Instalar mkcert
choco install mkcert  # o descargar desde https://github.com/FiloSottile/mkcert

# Crear CA local e instalarla (solo la primera vez)
mkcert -install

# Generar certificado para tu IP local
cd Lubricentro
mkcert 192.168.1.100 localhost 127.0.0.1
# Genera: 192.168.1.100+2.pem y 192.168.1.100+2-key.pem
```

- Enviar el archivo `rootCA.pem` al celular (en `%APPDATA%\mkcert\`) e instalarlo como certificado de confianza
- Iniciar Vue CLI: `npx vue-cli-service serve --https --cert 192.168.1.100+2.pem --key 192.168.1.100+2-key.pem --host 0.0.0.0`

---

## Formatos de código de barras soportados

El scanner actual en `BarcodeScanner.vue` soporta:

| Formato | Uso típico |
|---------|-----------|
| `ean_reader` (EAN-13) | Productos de supermercado (Argentina) |
| `ean_8_reader` (EAN-8) | Productos pequeños |
| `code_128_reader` | Logística, productos industriales |
| `code_39_reader` | Industria, repuestos |
| `upc_reader` (UPC-A) | Productos importados (USA) |
| `upc_e_reader` (UPC-E) | Productos importados compactos |

Para agregar más formatos, editar `BarcodeScanner.vue` en la sección `decoder.readers`.

---

## Problemas frecuentes y soluciones

### Error: "No se pudo acceder a la cámara"
- **Causa:** La página se sirve por HTTP (sin S) → el navegador bloquea la cámara
- **Solución:** Usar HTTPS (Opciones A, B o C de arriba)

### Error: "Permission denied" en la cámara
- **Causa:** El usuario denegó el permiso de cámara en algún momento
- **Solución:** En Chrome mobile → Configuración → Privacidad → Permisos del sitio → Cámara → Buscar la URL y permitir

### Quagga detecta muchos falsos positivos
- Ajustar `frequency` en `BarcodeScanner.vue` (bajar de 10 a 5)
- Agregar validación de longitud según el tipo esperado (EAN-13 tiene exactamente 13 dígitos)

### El celular no llega al backend (CORS)
- Verificar que el backend tenga CORS habilitado para la IP del frontend
- En `Lubricentro-back/index.js`, el `cors()` sin opciones acepta cualquier origen en desarrollo

### La cámara abre pero no detecta el código
- Asegurarse que haya buena iluminación
- Sostener el celular estable a ~15-20cm del código
- Verificar que el código sea de un formato soportado (ver tabla arriba)
- Los códigos muy deteriorados o brillosos fallan con Quagga → considerar `html5-qrcode` como alternativa

---

## Flujo completo: venta por código de barras (NuevaVentaView)

1. Usuario toca "Escanear" → se abre la cámara
2. Apunta al código → Quagga detecta → emite `@detected(code)`
3. `onBarcodeDetected(code)` hace `GET /Busqueda?q=<code>`
4. Si hay 1 resultado → se agrega al carrito automáticamente
5. Si hay 0 resultados → se muestra "No encontrado" en el buscador
6. Si hay +1 resultados → se muestran en la lista para elegir manualmente
7. El usuario puede seguir escaneando más productos o agregar manualmente (compatible)

---

## Flujo completo: registrar producto por código de barras (ProductosView)

1. Usuario abre panel "Nuevo Producto"
2. Toca "Escanear código" debajo del campo código de barras
3. Quagga detecta → rellena automáticamente el campo `codigoBarras`
4. Usuario completa el resto del formulario (nombre, precio, stock, etc.)
5. Si es compra mayorista: activar el toggle para calcular costo unitario desde el lote

---

## Archivos relevantes

- Scanner: [BarcodeScanner.vue](../../../Lubricentro/src/components/BarcodeScanner.vue)
- Integración ventas: [NuevaVentaView.vue](../../../Lubricentro/src/views/NuevaVentaView.vue)
- Integración productos: [ProductosView.vue](../../../Lubricentro/src/views/ProductosView.vue)
- Config Vue CLI: [vue.config.js](../../../Lubricentro/vue.config.js)
- Env dev: `Lubricentro/.env.development`
