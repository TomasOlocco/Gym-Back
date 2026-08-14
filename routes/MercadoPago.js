const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const prisma = require('../prisma/client');
const { MercadoPagoConfig, Preference, Payment } = require('mercadopago');

// ── Rate limiter en memoria ─────────────────────────────────────
// Máximo 30 requests por IP por minuto en el webhook
const _rlMap = new Map();
const RL_WINDOW = 60_000;
const RL_MAX = 30;

function checkRateLimit(ip) {
  const now = Date.now();
  const entry = _rlMap.get(ip);
  if (!entry || now > entry.resetAt) {
    _rlMap.set(ip, { count: 1, resetAt: now + RL_WINDOW });
    return true;
  }
  entry.count++;
  return entry.count <= RL_MAX;
}

// Limpiar entradas expiradas cada 5 minutos para no acumular memoria
setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of _rlMap) {
    if (now > entry.resetAt) _rlMap.delete(ip);
  }
}, 5 * 60_000);

// ── Verificación de firma HMAC ──────────────────────────────────
// MercadoPago envía: x-signature: "ts=TIMESTAMP,v1=HASH"
//                    x-request-id: "UUID"
// Manifest firmado: "id:{data.id};request-id:{x-request-id};ts:{ts}"
// Clave: MP_WEBHOOK_SECRET (configurar en .env)
function verifyMPSignature(req) {
  const secret = process.env.MP_WEBHOOK_SECRET;
  if (!secret) {
    // Advertencia pero no bloquear si no está configurado (dev mode)
    return { ok: true, warn: true };
  }

  const xSignature = req.headers['x-signature'];
  const xRequestId = req.headers['x-request-id'];

  if (!xSignature || !xRequestId) {
    return { ok: false, reason: 'Faltan headers de firma (x-signature / x-request-id)' };
  }

  // Parsear "ts=1704067200,v1=abc123"
  const parts = {};
  xSignature.split(',').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx !== -1) parts[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  });

  const { ts, v1 } = parts;
  if (!ts || !v1) {
    return { ok: false, reason: 'Formato de x-signature inválido' };
  }

  // Protección contra replay: rechazar si el timestamp tiene más de 5 minutos
  const tsMs = parseInt(ts, 10) * 1000;
  if (isNaN(tsMs) || Math.abs(Date.now() - tsMs) > 5 * 60 * 1000) {
    return { ok: false, reason: 'Timestamp inválido o expirado (posible replay attack)' };
  }

  const dataId = req.body?.data?.id;
  if (!dataId) {
    return { ok: false, reason: 'No hay data.id en el body' };
  }

  const manifest = `id:${dataId};request-id:${xRequestId};ts:${ts}`;
  const expected = crypto.createHmac('sha256', secret).update(manifest).digest('hex');

  // Comparación en tiempo constante para prevenir timing attacks
  try {
    const match = crypto.timingSafeEqual(
      Buffer.from(expected, 'hex'),
      Buffer.from(v1, 'hex'),
    );
    return match ? { ok: true } : { ok: false, reason: 'Firma HMAC inválida' };
  } catch {
    return { ok: false, reason: 'Error al comparar firma (longitud inválida)' };
  }
}

// ── Configuracion del SDK ───────────────────────────────────────
// Se inicializa solo si hay access token configurado
let mpClient = null;
let mpPreference = null;
let mpPayment = null;

function initMP() {
  const token = process.env.MP_ACCESS_TOKEN;
  if (!token) return false;
  if (mpClient) return true;

  mpClient = new MercadoPagoConfig({ accessToken: token });
  mpPreference = new Preference(mpClient);
  mpPayment = new Payment(mpClient);
  return true;
}

const addId = (obj) => ({ ...obj, _id: obj.id });

// ── POST /mercadopago/crear-link/:clienteId ─────────────────────
// Genera un link de pago de MercadoPago para la deuda pendiente del cliente.
// Body opcional: { cuotaIds: [1,2,3] } para pagar cuotas especificas.
// Si no se mandan cuotaIds, se genera por TODA la deuda pendiente.
router.post('/crear-link/:clienteId', async (req, res) => {
  if (!initMP()) {
    return res.status(503).json({
      error: 'MercadoPago no está configurado. Agregá MP_ACCESS_TOKEN en el .env',
    });
  }

  try {
    const clienteId = parseInt(req.params.clienteId);
    const { cuotaIds } = req.body || {};

    // Buscar cliente
    const cliente = await prisma.cliente.findUnique({ where: { id: clienteId } });
    if (!cliente) return res.status(404).json({ error: 'Cliente no encontrado' });

    // Determinar cuotas a cobrar
    let cuotas;
    if (cuotaIds && Array.isArray(cuotaIds) && cuotaIds.length > 0) {
      cuotas = await prisma.cuota.findMany({
        where: {
          id: { in: cuotaIds.map((id) => parseInt(id)) },
          pagada: false,
          venta: { clienteId },
        },
        include: { venta: { select: { id: true } } },
      });

      if (cuotas.length === 0) {
        return res.status(400).json({ error: 'No se encontraron cuotas pendientes con esos IDs' });
      }
    } else {
      cuotas = await prisma.cuota.findMany({
        where: { pagada: false, venta: { clienteId } },
        include: { venta: { select: { id: true } } },
        orderBy: [{ venta: { fecha: 'asc' } }, { numeroCuota: 'asc' }],
      });

      if (cuotas.length === 0) {
        return res.json({ mensaje: 'El cliente no tiene deuda pendiente' });
      }
    }

    const total = cuotas.reduce((sum, c) => sum + c.monto, 0);
    const cuotaIdsStr = cuotas.map((c) => c.id).join(',');

    // external_reference lleva clienteId y las cuotas especificas
    const externalRef = `cliente_${clienteId}__cuotas_${cuotaIdsStr}`;

    const nombreCompleto = [cliente.nombre, cliente.apellido].filter(Boolean).join(' ');

    // Crear preferencia de pago
    const webhookUrl = process.env.MP_WEBHOOK_URL || null;

    const prefBody = {
      items: [
        {
          title: `Pago deuda - ${nombreCompleto}`,
          description: `${cuotas.length} cuota/s pendiente/s`,
          quantity: 1,
          currency_id: 'ARS',
          unit_price: Number(total.toFixed(2)),
        },
      ],
      external_reference: externalRef,
      payer: {
        name: cliente.nombre,
        surname: cliente.apellido || '',
      },
      back_urls: {
        success: process.env.MP_SUCCESS_URL || 'http://localhost:8080',
        failure: process.env.MP_FAILURE_URL || 'http://localhost:8080',
        pending: process.env.MP_PENDING_URL || 'http://localhost:8080',
      },
      auto_return: 'approved',
    };

    // Solo agregar notification_url si esta configurada (debe ser URL publica)
    if (webhookUrl) {
      prefBody.notification_url = webhookUrl;
    }

    const preference = await mpPreference.create({ body: prefBody });

    res.json({
      linkPago: preference.init_point,
      linkPagoSandbox: preference.sandbox_init_point,
      total: Number(total.toFixed(2)),
      cuotasIncluidas: cuotas.length,
      cuotaIds: cuotas.map((c) => c.id),
      externalReference: externalRef,
      preferenceId: preference.id,
    });
  } catch (err) {
    console.error('Error al crear link de pago:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /mercadopago/webhook ───────────────────────────────────
// Endpoint que MercadoPago llama cuando se recibe un pago.
// Debe ser accesible desde internet (usar ngrok en desarrollo).
router.post('/webhook', async (req, res) => {
  // 1. Rate limiting por IP
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  if (!checkRateLimit(ip)) {
    console.warn(`Webhook MP: rate limit excedido para IP ${ip}`);
    return res.status(429).json({ error: 'Too many requests' });
  }

  // 2. Verificación de firma HMAC
  const sigCheck = verifyMPSignature(req);
  if (!sigCheck.ok) {
    console.warn(`Webhook MP rechazado — ${sigCheck.reason} — IP: ${ip}`);
    return res.sendStatus(401);
  }
  if (sigCheck.warn) {
    console.warn('⚠️  MP_WEBHOOK_SECRET no está configurado. Configuralo en .env para habilitar verificación HMAC.');
  }

  // 3. Responder 200 inmediatamente (MercadoPago requiere respuesta rápida)
  res.sendStatus(200);

  try {
    const { type, data } = req.body;

    // Solo procesar notificaciones de pago
    if (type !== 'payment') return;

    if (!initMP()) {
      console.error('Webhook recibido pero MP_ACCESS_TOKEN no está configurado');
      return;
    }

    const paymentId = data?.id;
    if (!paymentId) return;

    // Obtener datos del pago desde MercadoPago
    const pago = await mpPayment.get({ id: paymentId });

    const { status, transaction_amount, external_reference } = pago;

    if (!external_reference) {
      console.log('Pago sin external_reference, ignorado:', paymentId);
      return;
    }

    // Parsear external_reference: "cliente_2__cuotas_1,2,3"
    const refMatch = external_reference.match(/^cliente_(\d+)__cuotas_([\d,]+)$/);
    if (!refMatch) {
      console.log('external_reference no reconocida:', external_reference);
      return;
    }

    const clienteId = parseInt(refMatch[1]);
    const cuotaIdsFromRef = refMatch[2].split(',').map((id) => parseInt(id));

    // Verificar si ya procesamos este pago
    const existente = await prisma.pagoRecibido.findUnique({
      where: { mercadopagoId: String(paymentId) },
    });
    if (existente) return; // Ya procesado

    if (status === 'approved') {
      // ── Auto-reconciliacion: marcar cuotas como pagadas ──
      const resultado = await reconciliarPago(clienteId, cuotaIdsFromRef, transaction_amount);

      await prisma.pagoRecibido.create({
        data: {
          clienteId,
          monto: transaction_amount,
          mercadopagoId: String(paymentId),
          estado: 'approved',
          cuotasPagadas: resultado.cuotasPagadas,
          detalle: resultado.detalle,
          leido: false,
        },
      });

      console.log(
        `✅ Pago aprobado: $${transaction_amount} de cliente #${clienteId} — ${resultado.detalle}`
      );
    } else {
      // Guardar como alerta informativa (pending, rejected, etc.)
      await prisma.pagoRecibido.create({
        data: {
          clienteId,
          monto: transaction_amount,
          mercadopagoId: String(paymentId),
          estado: status,
          cuotasPagadas: 0,
          detalle: `Pago con estado: ${status}`,
          leido: false,
        },
      });

      console.log(`⚠️ Pago ${status}: $${transaction_amount} de cliente #${clienteId}`);
    }
  } catch (err) {
    console.error('Error procesando webhook:', err);
  }
});

// ── Logica de reconciliacion ────────────────────────────────────
// Dado un clienteId, las cuotaIds esperadas y el monto recibido,
// marca cuotas como pagadas en orden hasta agotar el monto.
async function reconciliarPago(clienteId, cuotaIdsEsperadas, montoRecibido) {
  // Buscar las cuotas especificas que estaban en el link
  const cuotasPendientes = await prisma.cuota.findMany({
    where: {
      id: { in: cuotaIdsEsperadas },
      pagada: false,
      venta: { clienteId },
    },
    orderBy: [{ venta: { fecha: 'asc' } }, { numeroCuota: 'asc' }],
    include: { venta: { select: { id: true } } },
  });

  let montoRestante = montoRecibido;
  const cuotasPagadasIds = [];
  const detalles = [];
  const ahora = new Date();

  for (const cuota of cuotasPendientes) {
    if (montoRestante >= cuota.monto) {
      // Pago total de esta cuota
      await prisma.cuota.update({
        where: { id: cuota.id },
        data: { pagada: true, fechaPago: ahora },
      });
      montoRestante -= cuota.monto;
      cuotasPagadasIds.push(cuota.id);
      detalles.push(`Cuota #${cuota.numeroCuota} (Venta #${cuota.ventaId}) $${cuota.monto}`);
    } else if (montoRestante > 0) {
      // Pago parcial — no se puede marcar como pagada, pero dejamos constancia
      detalles.push(
        `Cuota #${cuota.numeroCuota} (Venta #${cuota.ventaId}) parcial: $${montoRestante.toFixed(2)} de $${cuota.monto}`
      );
      montoRestante = 0;
      break;
    }
  }

  if (montoRestante > 0 && cuotasPagadasIds.length === cuotasPendientes.length) {
    detalles.push(`Saldo a favor: $${montoRestante.toFixed(2)}`);
  }

  return {
    cuotasPagadas: cuotasPagadasIds.length,
    cuotasIds: cuotasPagadasIds,
    detalle: detalles.join(' | '),
    sobrante: montoRestante,
  };
}

// ── POST /mercadopago/simular-pago ──────────────────────────────
// Endpoint para testing: simula la llegada de un pago sin necesidad
// de MercadoPago real. Util para probar la reconciliacion.
// Body: { clienteId, monto, cuotaIds?: [1,2,3] }
router.post('/simular-pago', async (req, res) => {
  try {
    const { clienteId, monto, cuotaIds } = req.body;

    if (!clienteId || !monto) {
      return res.status(400).json({ error: 'Se requiere clienteId y monto' });
    }

    const cliente = await prisma.cliente.findUnique({ where: { id: parseInt(clienteId) } });
    if (!cliente) return res.status(404).json({ error: 'Cliente no encontrado' });

    // Determinar cuotas a pagar
    let cuotasTarget;
    if (cuotaIds && Array.isArray(cuotaIds) && cuotaIds.length > 0) {
      cuotasTarget = cuotaIds.map((id) => parseInt(id));
    } else {
      // Todas las cuotas pendientes del cliente, en orden
      const pendientes = await prisma.cuota.findMany({
        where: { pagada: false, venta: { clienteId: parseInt(clienteId) } },
        orderBy: [{ venta: { fecha: 'asc' } }, { numeroCuota: 'asc' }],
      });
      cuotasTarget = pendientes.map((c) => c.id);
    }

    if (cuotasTarget.length === 0) {
      return res.json({ mensaje: 'No hay cuotas pendientes para este cliente' });
    }

    // Reconciliar
    const resultado = await reconciliarPago(parseInt(clienteId), cuotasTarget, parseFloat(monto));

    // Guardar registro como pago simulado
    const fakePaymentId = `SIM_${Date.now()}_${Math.floor(Math.random() * 10000)}`;

    const pagoRecibido = await prisma.pagoRecibido.create({
      data: {
        clienteId: parseInt(clienteId),
        monto: parseFloat(monto),
        mercadopagoId: fakePaymentId,
        estado: 'approved',
        cuotasPagadas: resultado.cuotasPagadas,
        detalle: `[SIMULADO] ${resultado.detalle}`,
        leido: false,
      },
    });

    res.json({
      mensaje: `Pago simulado procesado`,
      pago: addId(pagoRecibido),
      reconciliacion: resultado,
    });
  } catch (err) {
    console.error('Error al simular pago:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
