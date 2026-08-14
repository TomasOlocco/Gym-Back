# Checklist para deploy a Producción — Lubricentro

## 1. Variables de entorno del backend (`.env`)

Copiar `.env.example` como `.env` y completar todos los valores.

### Obligatorias

| Variable | Ejemplo | Descripción |
|----------|---------|-------------|
| `DATABASE_URL` | `postgresql://user:pass@host:5432/lubricentro?schema=public` | Cadena de conexión PostgreSQL. En Railway/Render se genera automáticamente al crear el servicio de DB. |
| `PORT` | `3000` | Puerto del servidor Express. En Railway se sobreescribe automáticamente. |

### Identidad del negocio

| Variable | Ejemplo | Descripción |
|----------|---------|-------------|
| `BUSINESS_NAME` | `Lubricentro El Tío` | Nombre completo que aparece en el header y facturas |
| `BUSINESS_SHORT_NAME` | `Lubricentro` | Nombre corto usado en PWA y notificaciones |
| `BUSINESS_SLOGAN` | `Tu lubricentro de confianza` | Slogan (opcional) |
| `LOGO_URL` | `/logo.png` | URL del logo (relativa a /public o URL externa) |
| `FAVICON_URL` | `/favicon.ico` | Ruta del favicon |

### Colores del tema

| Variable | Default | Descripción |
|----------|---------|-------------|
| `PRIMARY_COLOR` | `#FF8F00` | Color primario (navbar, botones) |
| `PRIMARY_DARK` | `#E65100` | Variante oscura (hover, bordes) |
| `PRIMARY_LIGHT` | `#FFF3E0` | Variante clara (fondos suaves) |
| `PRIMARY_CONTRAST` | `#FFFFFF` | Texto sobre el color primario |
| `SECONDARY_COLOR` | `#1664DA` | Color secundario |

### MercadoPago

| Variable | Cómo obtenerla | Descripción |
|----------|----------------|-------------|
| `MP_ACCESS_TOKEN` | Panel de MercadoPago → Credenciales → Access Token de producción | Token de producción. En desarrollo usar el token de **test**. |
| `MP_WEBHOOK_URL` | `https://tu-dominio.com/mercadopago/webhook` | URL pública que MercadoPago llamará cuando un pago sea aprobado. Debe ser HTTPS. |

**Pasos para configurar el webhook de MercadoPago:**
1. Ir a [Tus integraciones en Mercado Pago](https://www.mercadopago.com.ar/developers/panel/app)
2. Seleccionar la aplicación → Webhooks o Notificaciones  
3. Agregar la URL: `https://tu-dominio.com/mercadopago/webhook`
4. Eventos a suscribir: `payment` (pagos)
5. Verificar que el servidor responde con `200 OK` al recibir el webhook

### ARCA / AFIP (Facturación Electrónica)

| Variable | Cómo obtenerla | Descripción |
|----------|----------------|-------------|
| `ARCA_CUIT` | CUIT del negocio (sin guiones) | Ej: `20123456789` |
| `ARCA_PUNTO_VENTA` | Número de punto de venta dado de alta en ARCA | Ej: `1` |
| `ARCA_PRODUCTION` | `true` para producción, `false` para homologación | En `false` se usan los servidores de prueba de ARCA |
| `ARCA_CERT_PATH` | Ruta absoluta al archivo `.crt` | Certificado digital emitido por ARCA |
| `ARCA_KEY_PATH` | Ruta absoluta al archivo `.key` | Clave privada generada localmente |
| `ARCA_CONDICION_IVA` | `monotributista` \| `responsable_inscripto` \| `exento` | Determina el tipo de comprobante emitido |
| `ARCA_RAZON_SOCIAL` | Razón social registrada en AFIP | Nombre legal del negocio |

**Pasos para obtener certificados ARCA:**
```bash
# 1. Generar clave privada
openssl genrsa -out private.key 2048

# 2. Generar CSR (Certificate Signing Request)
openssl req -new -key private.key \
  -subj "/C=AR/O=TU_RAZON_SOCIAL/CN=TU_RAZON_SOCIAL/serialNumber=CUIT TU_CUIT" \
  -out cert.csr

# 3. Subir el .csr en ARCA:
#    ARCA → Servicios interactivos → Administración de certificados digitales
#    → Generar certificado → pegar contenido del .csr

# 4. Descargar el .crt emitido y guardarlo en el servidor

# 5. Configurar las rutas en .env:
ARCA_CERT_PATH=/ruta/al/archivo.crt
ARCA_KEY_PATH=/ruta/al/archivo.key
```

### Features (habilitar/deshabilitar módulos)

| Variable | Default | Descripción |
|----------|---------|-------------|
| `FEATURE_MERCADOPAGO` | `true` | Si `false`, deshabilita integración MP |
| `FEATURE_BARCODE` | `true` | Si `false`, deshabilita escáner de barras |
| `FEATURE_SUPPLIERS` | `true` | Si `false`, oculta proveedores |
| `FEATURE_INSTALLMENTS` | `true` | Si `false`, deshabilita cuotas |
| `FEATURE_FACTURACION` | `true` | Si `false`, oculta el módulo de facturas |

---

## 2. Base de datos

### Primer deploy
```bash
# Aplicar todas las migraciones
cd Lubricentro-back
npx prisma migrate deploy

# Verificar que la DB quedó correcta
npx prisma studio  # (solo en desarrollo)
```

### Datos iniciales que se cargan desde la app
Estos no son datos de migración, se cargan manualmente o via la interfaz:
- **PIN del admin** → [Config] → cambiar PIN desde la vista de empleados
- **Datos de caja** → abrir la primera caja desde el frontend
- **Categorías de productos** → cargarse desde [Categorías]
- **Empleados y roles** → cargarse desde [Empleados]

---

## 3. Frontend (Vue PWA)

### Variables de entorno del frontend

Crear `Lubricentro/.env.production`:
```
VUE_APP_API_URL=https://tu-backend.railway.app
VUE_APP_BUSINESS_NAME=Lubricentro El Tío
```

### Build de producción
```bash
cd Lubricentro
npm run build
# Genera /dist → subir a Netlify / Vercel / Nginx
```

### PWA: Service Worker
El `registerServiceWorker.js` registra el SW automáticamente. En producción asegurarse de:
- Que el servidor sirva la app con HTTPS (requerido por SW y cámara para barcode)
- Que el header `Cache-Control` no cachee `service-worker.js`

---

## 4. Plataformas recomendadas

| Servicio | Uso | Tier gratuito |
|----------|-----|---------------|
| **Railway** | Backend Node.js + PostgreSQL | Sí (con límites) |
| **Netlify / Vercel** | Frontend Vue PWA | Sí (sin límites prácticos) |
| **Cloudinary** | Logos e imágenes (opcional) | Sí |

### Deploy en Railway (backend)
1. Crear proyecto → "Deploy from GitHub repo" → seleccionar `Lubricentro-back`
2. Agregar servicio PostgreSQL → Railway genera `DATABASE_URL` automáticamente
3. Agregar todas las variables de entorno del backend en el panel de Railway
4. Configurar start command: `node index.js`
5. En `package.json` del backend verificar que existe `"start": "node index.js"`

---

## 5. Checklist final antes de go-live

- [ ] `DATABASE_URL` apunta a la DB de producción
- [ ] `ARCA_PRODUCTION=true` (si se va a facturar electrónicamente)
- [ ] Certificados ARCA (.crt y .key) subidos al servidor y rutas correctas en `.env`
- [ ] `MP_ACCESS_TOKEN` es el token de **producción** (no el de test)
- [ ] `MP_WEBHOOK_URL` es una URL HTTPS pública configurada en el panel de MP
- [ ] Build del frontend compilado con `VUE_APP_API_URL` apuntando al backend de producción
- [ ] HTTPS habilitado (obligatorio para PWA, cámara y webhooks)
- [ ] Primer `npx prisma migrate deploy` ejecutado exitosamente
- [ ] PIN de admin configurado desde la app
- [ ] Categorías y empleados cargados
- [ ] Prueba de factura tipo C en modo homologación antes de activar `ARCA_PRODUCTION=true`
- [ ] Prueba de pago MercadoPago con monto mínimo antes de activar en producción
