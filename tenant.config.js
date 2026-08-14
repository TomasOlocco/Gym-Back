/**
 * Configuración del tenant (negocio) — Versión GYM.
 *
 * Para personalizar la app a este cliente, solo se modifica este archivo
 * junto con el .env (DATABASE_URL y variables de entorno del negocio).
 * Todos los colores, textos, logos y configuraciones del negocio se centralizan acá.
 *
 * ARQUITECTURA:
 * ─────────────
 * Deploy single-tenant: este servidor atiende a un único gimnasio.
 * La config del negocio vive aquí y en el .env.
 */

module.exports = {
  // ═══════════════════════════════════════
  // IDENTIDAD DEL NEGOCIO
  // ═══════════════════════════════════════
  businessName:      process.env.BUSINESS_NAME       || 'Mi Gym',
  businessShortName: process.env.BUSINESS_SHORT_NAME || 'Gym',
  businessSlogan:    process.env.BUSINESS_SLOGAN     || 'Tu mejor versión empieza acá',
  // URL del logo (puede ser una ruta relativa a /public o una URL externa)
  logoUrl:    process.env.LOGO_URL    || '/logo.png',
  faviconUrl: process.env.FAVICON_URL || '/favicon.ico',

  // ═══════════════════════════════════════
  // RUBRO DEL NEGOCIO
  // ═══════════════════════════════════════
  // Fijo en 'gym' para esta versión.
  rubro: 'gym',

  // ═══════════════════════════════════════
  // COLORES DEL TEMA
  // ═══════════════════════════════════════
  // Color principal — naranja energético
  primaryColor:    process.env.PRIMARY_COLOR    || '#FF6B00',
  // Variante oscura (hover, bordes)
  primaryDark:     process.env.PRIMARY_DARK     || '#CC5500',
  // Variante clara (fondos suaves, badges)
  primaryLight:    process.env.PRIMARY_LIGHT    || '#FFF0E6',
  // Color del texto sobre el color primario
  primaryContrast: process.env.PRIMARY_CONTRAST || '#FFFFFF',
  // Color secundario — violeta/azul profundo
  secondaryColor:  process.env.SECONDARY_COLOR  || '#302B63',

  // ═══════════════════════════════════════
  // MONEDA Y FORMATO
  // ═══════════════════════════════════════
  currency:       process.env.CURRENCY        || 'ARS',
  currencySymbol: process.env.CURRENCY_SYMBOL || '$',
  locale:         process.env.LOCALE          || 'es-AR',

  // ═══════════════════════════════════════
  // FUNCIONALIDADES HABILITADAS
  // ═══════════════════════════════════════
  features: {
    mercadoPago:  process.env.FEATURE_MERCADOPAGO  !== 'false',
    barcode:      process.env.FEATURE_BARCODE       !== 'false',
    suppliers:    process.env.FEATURE_SUPPLIERS     !== 'false',
    installments: process.env.FEATURE_INSTALLMENTS  !== 'false',
    // Facturación ARCA desactivada por defecto en gym (activar con FEATURE_FACTURACION=true)
    facturacion:  process.env.FEATURE_FACTURACION   === 'true',
  },

  // ═══════════════════════════════════════
  // FACTURACIÓN ELECTRÓNICA (ARCA / AFIP)
  // ═══════════════════════════════════════
  // Para usar facturación electrónica necesitás:
  //   1. CUIT del negocio
  //   2. Certificado digital (.crt) y clave privada (.key) generados en ARCA
  //   3. Punto de venta habilitado en ARCA para facturación electrónica
  arca: {
    cuit:          process.env.ARCA_CUIT           || '',
    puntoVenta:    parseInt(process.env.ARCA_PUNTO_VENTA || '1'),
    production:    process.env.ARCA_PRODUCTION      === 'true',
    certPath:      process.env.ARCA_CERT_PATH       || '',
    keyPath:       process.env.ARCA_KEY_PATH        || '',
    condicionIVA:  process.env.ARCA_CONDICION_IVA   || 'monotributista',
    razonSocial:   process.env.ARCA_RAZON_SOCIAL    || process.env.BUSINESS_NAME || 'Mi Gym',
  },

  // ═══════════════════════════════════════
  // PRECIOS SUGERIDOS DE SERVICIOS (GYM)
  // ═══════════════════════════════════════
  // Lista de servicios con precio sugerido.
  // Se usa en NuevaVentaLibreView como atajos rápidos.
  // Podés editar libremente: nombre y precio (en pesos).
  preciosServicios: [
    { nombre: 'Membresía mensual',      precio: 15000 },
    { nombre: 'Membresía trimestral',   precio: 40000 },
    { nombre: 'Membresía anual',        precio: 140000 },
    { nombre: 'Clase particular',       precio: 8000 },
    { nombre: 'Clase de spinning',      precio: 3000 },
    { nombre: 'Clase de yoga',          precio: 3000 },
    { nombre: 'Plan nutricional',       precio: 12000 },
    { nombre: 'Evaluación física',      precio: 5000 },
  ],
};
