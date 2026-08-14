/**
 * Servicio de integración con ARCA (ex AFIP) para facturación electrónica.
 *
 * Usa el SDK @afipsdk/afip.js para:
 *   - Autenticar vía WSAA (Web Service de Autenticación y Autorización)
 *   - Crear comprobantes electrónicos vía WSFE (Web Service de Facturación Electrónica)
 *   - Obtener último comprobante autorizado
 *   - Consultar comprobantes existentes
 *
 * Si el SDK no está instalado o ARCA no está configurado, las funciones
 * lanzan errores descriptivos sin romper el resto de la app.
 */

const tenantConfig = require('../tenant.config');

let Afip = null;
let afipInstance = null;

// ═══════════════════════════════════════
// MAPAS DE REFERENCIA ARCA
// ═══════════════════════════════════════

// Tipos de comprobante
const TIPO_COMPROBANTE = {
  FACTURA_A: 1,
  NOTA_DEBITO_A: 2,
  NOTA_CREDITO_A: 3,
  FACTURA_B: 6,
  NOTA_DEBITO_B: 7,
  NOTA_CREDITO_B: 8,
  FACTURA_C: 11,
  NOTA_DEBITO_C: 12,
  NOTA_CREDITO_C: 13,
};

const NOMBRE_COMPROBANTE = {
  1: 'Factura A',
  2: 'Nota de Débito A',
  3: 'Nota de Crédito A',
  6: 'Factura B',
  7: 'Nota de Débito B',
  8: 'Nota de Crédito B',
  11: 'Factura C',
  12: 'Nota de Débito C',
  13: 'Nota de Crédito C',
};

// Tipos de documento del receptor
const TIPO_DOC = {
  CUIT: 80,
  CUIL: 86,
  DNI: 96,
  SIN_IDENTIFICAR: 99,
};

// Condición IVA del receptor
const CONDICION_IVA = {
  RESPONSABLE_INSCRIPTO: 1,
  EXENTO: 4,
  CONSUMIDOR_FINAL: 5,
  MONOTRIBUTISTA: 6,
};

const NOMBRE_CONDICION_IVA = {
  1: 'Responsable Inscripto',
  4: 'IVA Exento',
  5: 'Consumidor Final',
  6: 'Monotributista',
};

// Alícuotas de IVA (ID ARCA → porcentaje)
const ALICUOTA_IVA = {
  3: 0,      // 0%
  4: 10.5,   // 10.5%
  5: 21,     // 21%
  6: 27,     // 27%
  8: 5,      // 5%
  9: 2.5,    // 2.5%
};

// Inverso: porcentaje → ID ARCA
const IVA_PORCENTAJE_A_ID = {
  0: 3,
  2.5: 9,
  5: 8,
  10.5: 4,
  21: 5,
  27: 6,
};

// ═══════════════════════════════════════
// INICIALIZACIÓN
// ═══════════════════════════════════════

function isConfigured() {
  return !!tenantConfig.arca?.cuit;
}

function getAfipInstance() {
  if (afipInstance) return afipInstance;

  const { arca } = tenantConfig;
  if (!arca.cuit) {
    throw new Error('ARCA no configurado: falta CUIT. Configurá ARCA_CUIT en el .env');
  }

  if (!Afip) {
    try {
      Afip = require('@afipsdk/afip.js');
    } catch (e) {
      throw new Error(
        'Paquete @afipsdk/afip.js no instalado. Ejecutá: npm install @afipsdk/afip.js'
      );
    }
  }

  const config = { CUIT: arca.cuit };

  if (arca.production) {
    config.production = true;
    if (arca.certPath) config.cert = arca.certPath;
    if (arca.keyPath) config.key = arca.keyPath;
  }

  afipInstance = new Afip(config);
  return afipInstance;
}

// ═══════════════════════════════════════
// LÓGICA DE TIPO DE COMPROBANTE
// ═══════════════════════════════════════

/**
 * Determina automáticamente el tipo de comprobante según la condición
 * IVA del emisor y del receptor.
 *
 * Responsable Inscripto:
 *   → a RI: Factura A (1)
 *   → a CF/Monotrib/Exento: Factura B (6)
 *
 * Monotributista o Exento:
 *   → a cualquiera: Factura C (11)
 */
function determinarTipoComprobante(condicionIVAReceptor) {
  const condicionEmisor = tenantConfig.arca?.condicionIVA || 'monotributista';

  if (condicionEmisor === 'responsable_inscripto') {
    if (condicionIVAReceptor === CONDICION_IVA.RESPONSABLE_INSCRIPTO) {
      return TIPO_COMPROBANTE.FACTURA_A;
    }
    return TIPO_COMPROBANTE.FACTURA_B;
  }

  // Monotributista o Exento → siempre Factura C
  return TIPO_COMPROBANTE.FACTURA_C;
}

/**
 * Determina el tipo de nota de crédito correspondiente al tipo de factura.
 */
function tipoNotaCreditoPara(tipoComprobante) {
  switch (tipoComprobante) {
    case TIPO_COMPROBANTE.FACTURA_A: return TIPO_COMPROBANTE.NOTA_CREDITO_A;
    case TIPO_COMPROBANTE.FACTURA_B: return TIPO_COMPROBANTE.NOTA_CREDITO_B;
    case TIPO_COMPROBANTE.FACTURA_C: return TIPO_COMPROBANTE.NOTA_CREDITO_C;
    default: return TIPO_COMPROBANTE.NOTA_CREDITO_C;
  }
}

// ═══════════════════════════════════════
// OPERACIONES ARCA
// ═══════════════════════════════════════

/**
 * Obtiene el último número de comprobante autorizado.
 */
async function getUltimoComprobante(puntoVenta, tipoComprobante) {
  const afip = getAfipInstance();
  const last = await afip.ElectronicBilling.getLastVoucher(puntoVenta, tipoComprobante);
  return last;
}

/**
 * Crea un comprobante electrónico en ARCA y devuelve el CAE.
 *
 * @param {Object} params
 * @param {number} params.tipoComprobante - Tipo de comprobante (1, 6, 11, etc.)
 * @param {number} params.concepto - 1=Productos, 2=Servicios, 3=Ambos
 * @param {number} params.tipoDocReceptor - Tipo doc receptor (80, 86, 96, 99)
 * @param {string} params.nroDocReceptor - Número de documento del receptor
 * @param {number} params.importeNeto - Importe neto (base imponible)
 * @param {number} params.importeIVA - Importe total de IVA
 * @param {number} params.importeTotal - Importe total del comprobante
 * @param {Array} params.itemsIVA - Array de { baseImponible, alicuota, importe }
 * @param {Date} [params.fechaServDesde] - Solo para concepto 2 o 3
 * @param {Date} [params.fechaServHasta] - Solo para concepto 2 o 3
 * @param {Date} [params.fechaVtoPago] - Solo para concepto 2 o 3
 * @returns {{ cae: string, caeFchVto: string, cbteDesde: number, cbteFch: string }}
 */
async function crearComprobante(params) {
  const afip = getAfipInstance();
  const {
    tipoComprobante, concepto, tipoDocReceptor, nroDocReceptor,
    importeNeto, importeIVA, importeTotal, itemsIVA,
    fechaServDesde, fechaServHasta, fechaVtoPago,
  } = params;

  const puntoVenta = tenantConfig.arca.puntoVenta;
  const ultimo = await getUltimoComprobante(puntoVenta, tipoComprobante);
  const proximoNumero = ultimo + 1;

  const hoy = new Date();
  const cbteFch = parseInt(hoy.toISOString().slice(0, 10).replace(/-/g, ''));

  const data = {
    CantReg: 1,
    PtoVta: puntoVenta,
    CbteTipo: tipoComprobante,
    Concepto: concepto,
    DocTipo: tipoDocReceptor,
    DocNro: tipoDocReceptor === TIPO_DOC.SIN_IDENTIFICAR ? 0 : parseInt(nroDocReceptor),
    CbteDesde: proximoNumero,
    CbteHasta: proximoNumero,
    CbteFch: cbteFch,
    ImpTotal: round(importeTotal),
    ImpTotConc: 0,
    ImpNeto: round(importeNeto),
    ImpOpEx: 0,
    ImpIVA: round(importeIVA),
    ImpTrib: 0,
    MonId: 'PES',
    MonCotiz: 1,
  };

  // Agregar desglose de IVA (solo para Factura A y B; C no discrimina)
  if (tipoComprobante !== TIPO_COMPROBANTE.FACTURA_C &&
      tipoComprobante !== TIPO_COMPROBANTE.NOTA_CREDITO_C &&
      tipoComprobante !== TIPO_COMPROBANTE.NOTA_DEBITO_C) {
    if (itemsIVA && itemsIVA.length > 0) {
      // Agrupar por alícuota
      const ivaMap = {};
      for (const item of itemsIVA) {
        const ivaId = IVA_PORCENTAJE_A_ID[item.alicuota] || 5; // default 21%
        if (!ivaMap[ivaId]) {
          ivaMap[ivaId] = { Id: ivaId, BaseImp: 0, Importe: 0 };
        }
        ivaMap[ivaId].BaseImp += item.baseImponible;
        ivaMap[ivaId].Importe += item.importe;
      }

      data.Iva = Object.values(ivaMap).map(iv => ({
        Id: iv.Id,
        BaseImp: round(iv.BaseImp),
        Importe: round(iv.Importe),
      }));
    }
  }

  // Campos para servicios (concepto 2 o 3)
  if (concepto !== 1) {
    if (fechaServDesde) data.FchServDesde = formatFechaARCA(fechaServDesde);
    if (fechaServHasta) data.FchServHasta = formatFechaARCA(fechaServHasta);
    if (fechaVtoPago) data.FchVtoPago = formatFechaARCA(fechaVtoPago);
  }

  const result = await afip.ElectronicBilling.createVoucher(data);

  return {
    cae: result.CAE,
    caeFchVto: result.CAEFchVto,
    cbteDesde: proximoNumero,
    cbteFch: String(cbteFch),
  };
}

/**
 * Consulta la información de un comprobante ya autorizado.
 */
async function consultarComprobante(numero, puntoVenta, tipoComprobante) {
  const afip = getAfipInstance();
  return await afip.ElectronicBilling.getVoucherInfo(numero, puntoVenta, tipoComprobante);
}

// ═══════════════════════════════════════
// UTILIDADES
// ═══════════════════════════════════════

function round(num) {
  return Math.round(num * 100) / 100;
}

function formatFechaARCA(date) {
  const d = new Date(date);
  return parseInt(d.toISOString().slice(0, 10).replace(/-/g, ''));
}

// ═══════════════════════════════════════
// EXPORTS
// ═══════════════════════════════════════

module.exports = {
  // Constantes
  TIPO_COMPROBANTE,
  NOMBRE_COMPROBANTE,
  TIPO_DOC,
  CONDICION_IVA,
  NOMBRE_CONDICION_IVA,
  ALICUOTA_IVA,
  IVA_PORCENTAJE_A_ID,

  // Funciones
  isConfigured,
  determinarTipoComprobante,
  tipoNotaCreditoPara,
  getUltimoComprobante,
  crearComprobante,
  consultarComprobante,
  round,
};
