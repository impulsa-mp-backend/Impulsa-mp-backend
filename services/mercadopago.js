const crypto = require('node:crypto');
const Order = require('../models/Order');

const PLANS = Object.freeze({
  primer: { name: 'Primer Impulso', amount: 49900 },
  marca: { name: 'Impulso Marca', amount: 97900 },
  total: { name: 'Impulso Total', amount: 119900 },
});

function requireAccessToken() {
  const token = (process.env.MP_ACCESS_TOKEN || '').trim();
  if (!token) {
    const error = new Error('Falta configurar MP_ACCESS_TOKEN.');
    error.statusCode = 503;
    throw error;
  }
  // Checkout Pro puede usar APP_USR- también para credenciales de prueba; el prefijo no distingue el entorno.
  if (!token.startsWith('TEST-') && !token.startsWith('APP_USR-')) {
    const error = new Error('Configura un Access Token copiado desde el entorno Prueba de Mercado Pago.');
    error.statusCode = 503;
    throw error;
  }
  return token;
}

async function createCheckoutPreference(planKey, publicBaseUrl) {
  const plan = PLANS[planKey];
  if (!plan) {
    const error = new Error('Plan no válido.');
    error.statusCode = 404;
    throw error;
  }
  if (Order.db.readyState !== 1) {
    const error = new Error('MongoDB no está conectado.');
    error.statusCode = 503;
    throw error;
  }
  await Order.init();
  const token = requireAccessToken();
  const externalReference = `impulsa-${planKey}-${crypto.randomUUID()}`;
  const order = await Order.create({
    externalReference,
    plan: { key: planKey, name: plan.name, amount: plan.amount, currency: 'CLP' },
  });
  const preference = {
    items: [{ id: planKey, title: plan.name, quantity: 1, unit_price: plan.amount, currency_id: 'CLP' }],
    external_reference: externalReference,
    back_urls: {
      success: `${publicBaseUrl}/formulario.html?resultado=pago_exitoso&plan=${encodeURIComponent(planKey)}&order=${encodeURIComponent(externalReference)}`,
      failure: `${publicBaseUrl}/index.html#planes`,
      pending: `${publicBaseUrl}/index.html#planes`,
    },
    auto_return: 'approved',
  };
  const webhookUrl = process.env.MP_WEBHOOK_URL || (publicBaseUrl.startsWith('https://') ? `${publicBaseUrl}/webhooks/mercadopago` : '');
  if (webhookUrl) preference.notification_url = webhookUrl;

  try {
    const response = await fetch('https://api.mercadopago.com/checkout/preferences', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify(preference),
    });
    const data = await response.json().catch(() => ({}));
    console.log({
      preferenceId: data.id,
      init_point: data.init_point,
      sandbox_init_point: data.sandbox_init_point,
    });
    if (!response.ok) {
      console.error('Mercado Pago preference error:', response.status, data.message || data.error || 'unknown');
      await Order.deleteOne({ _id: order._id });
      const error = new Error('Mercado Pago no pudo crear la preferencia.');
      error.statusCode = 502;
      throw error;
    }
    // Nunca usar init_point en este backend de pruebas: exige la URL sandbox.
    const checkoutUrl = data.sandbox_init_point;
    if (!data.id || !checkoutUrl) {
      await Order.deleteOne({ _id: order._id });
      const error = new Error('Mercado Pago no devolvió sandbox_init_point; se rechazó el fallback a una URL de producción.');
      error.statusCode = 502;
      throw error;
    }
    const safeUrl = (value) => {
      try {
        const url = new URL(value);
        const queryKeys = [...url.searchParams.keys()];
        return `${url.origin}${url.pathname}${queryKeys.length ? `?keys=${queryKeys.join(',')}` : ''}${url.hash}`;
      } catch { return null; }
    };
    console.info('Mercado Pago preference created:', JSON.stringify({
      preference_id: String(data.id),
      collector_id: data.collector_id || null,
      public_base_url: safeUrl(publicBaseUrl),
      checkout_url: safeUrl(checkoutUrl),
      init_point: safeUrl(data.init_point),
      sandbox_init_point: safeUrl(data.sandbox_init_point),
      back_urls: Object.fromEntries(Object.entries(preference.back_urls).map(([key, value]) => [key, safeUrl(value)])),
      notification_url: safeUrl(preference.notification_url),
      auto_return: preference.auto_return,
      item: { id: planKey, currency_id: 'CLP', unit_price: plan.amount },
      external_reference: externalReference,
    }));
    await Order.updateOne({ _id: order._id }, { $set: { 'checkout.preferenceId': String(data.id) } });
    return { checkout_url: checkoutUrl, preference_id: data.id };
  } catch (error) {
    if (!error.statusCode) {
      await Order.deleteOne({ _id: order._id }).catch(() => {});
      error.statusCode = 502;
      error.message = 'No se pudo conectar con Mercado Pago.';
    }
    throw error;
  }
}

async function getPayment(paymentId) {
  const response = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: `Bearer ${requireAccessToken()}` },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Consulta de pago Mercado Pago falló: HTTP ${response.status}`);
  return response.json();
}

module.exports = { createCheckoutPreference, getPayment };
