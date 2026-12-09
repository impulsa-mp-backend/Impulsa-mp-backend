const crypto = require('node:crypto');
const Order = require('../models/Order');
const { getPayment } = require('../services/mercadopago');

function json(res, statusCode, body) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function isValidSignature(req, url) {
  const secret = (process.env.MP_WEBHOOK_SECRET || '').trim();
  const signature = req.headers['x-signature'] || '';
  const requestId = req.headers['x-request-id'] || '';
  const dataId = (url.searchParams.get('data.id') || '').toLowerCase();
  if (!secret || !signature || !requestId || !dataId) return false;

  const fields = {};
  for (const part of signature.split(',')) {
    const separator = part.indexOf('=');
    if (separator > 0) fields[part.slice(0, separator).trim()] = part.slice(separator + 1).trim();
  }
  if (!fields.ts || !fields.v1 || !/^[a-f0-9]+$/i.test(fields.v1)) return false;

  // Manifest requerido por Mercado Pago: data.id en minúsculas, request-id y ts.
  const manifest = `id:${dataId};request-id:${requestId};ts:${fields.ts};`;
  const expected = crypto.createHmac('sha256', secret).update(manifest).digest();
  const received = Buffer.from(fields.v1, 'hex');
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

async function handleMercadoPagoWebhook(req, res, url) {
  console.log('MP webhook query:', Object.fromEntries(url.searchParams.entries()));
  console.log('MP webhook headers:', {
    'x-signature': req.headers['x-signature'] ? '[REDACTED]' : undefined,
    'x-request-id': req.headers['x-request-id'],
    'content-type': req.headers['content-type'],
  });

  const eventType = url.searchParams.get('type') || url.searchParams.get('topic');
  if (eventType && eventType !== 'payment') return json(res, 200, { received: true, ignored: true });

  if (!process.env.MP_WEBHOOK_SECRET) {
    console.error('MP_WEBHOOK_SECRET no configurado.');
    return json(res, 503, { error: 'Webhook no configurado.' });
  }
  const signatureOk = isValidSignature(req, url);
  console.log('MP webhook signature valid:', signatureOk);

  if (!signatureOk) {
    console.error('Firma inválida', {
      dataId: url.searchParams.get('data.id'),
      xSignature: req.headers['x-signature'] ? '[REDACTED]' : undefined,
      xRequestId: req.headers['x-request-id'],
    });
    return json(res, 401, { error: 'Firma de webhook inválida.' });
  }
  if (Order.db.readyState !== 1) return json(res, 503, { error: 'Base de datos no disponible.' });

  const paymentId = url.searchParams.get('data.id');
  try {
    await Order.init();
    // El cuerpo de la notificación no determina el pago: se consulta a Mercado Pago con el token privado.
    const payment = await getPayment(paymentId);
    console.log('MP payment fetched:', {
      id: payment?.id,
      status: payment?.status,
      external_reference: payment?.external_reference,
      transaction_amount: payment?.transaction_amount,
      currency_id: payment?.currency_id,
    });
    if (!payment) {
      console.warn(`Webhook válido, pago aún no consultable: ${paymentId}`);
      return json(res, 200, { received: true, ignored: true });
    }
    if (String(payment.id) !== String(paymentId)) {
      console.error(`El ID consultado (${paymentId}) no coincide con la respuesta de Mercado Pago.`);
      return json(res, 200, { received: true, ignored: true });
    }

    const order = await Order.findOne({ externalReference: payment.external_reference });
    console.log('Order found:', {
      orderId: order?._id?.toString(),
      externalReference: order?.externalReference,
      amount: order?.plan?.amount,
      currency: order?.plan?.currency,
    });
    if (!order) {
      console.warn(`Pago ${paymentId} no asociado a una orden conocida.`);
      return json(res, 200, { received: true, ignored: true });
    }
    const amountMatches = Number(payment.transaction_amount) === order.plan.amount;
    const currencyMatches = payment.currency_id === order.plan.currency;
    if (!amountMatches || !currencyMatches) {
      console.error(`Pago ${paymentId} no coincide con monto/moneda de la orden ${order.externalReference}.`);
      return json(res, 200, { received: true, ignored: true });
    }

    const allowedPaymentStatuses = new Set(['pending', 'approved', 'authorized', 'in_process', 'in_mediation', 'rejected', 'cancelled', 'refunded', 'charged_back']);
    if (!allowedPaymentStatuses.has(payment.status)) {
      console.warn(`Estado de pago desconocido para ${paymentId}: ${payment.status}`);
      return json(res, 200, { received: true, ignored: true });
    }

    const orderStatus = payment.status === 'approved' ? 'paid'
      : payment.status === 'refunded' ? 'refunded'
      : payment.status === 'charged_back' ? 'charged_back'
      : payment.status === 'cancelled' ? 'cancelled'
      : payment.status === 'rejected' ? 'payment_failed'
      : 'pending_payment';

    await Order.updateOne(
      { _id: order._id },
      { $set: {
        status: orderStatus,
        fulfillmentStatus: payment.status === 'approved' ? 'unlocked' : 'locked',
        'payment.providerPaymentId': String(payment.id),
        'payment.status': payment.status,
        'payment.approvedAt': payment.status === 'approved' && payment.date_approved ? new Date(payment.date_approved) : null,
        'payment.transactionAmount': Number(payment.transaction_amount),
        'payment.currency': payment.currency_id,
      } }
    );
    console.log('Order updated:', {
      orderId: String(order._id),
      status: orderStatus,
      fulfillmentStatus: payment.status === 'approved' ? 'unlocked' : 'locked',
    });
    return json(res, 200, { received: true });
  } catch (error) {
    console.error('Error procesando webhook Mercado Pago:', error.message);
    return json(res, 500, { error: 'No se pudo procesar la notificación.' });
  }
}

module.exports = { handleMercadoPagoWebhook };
