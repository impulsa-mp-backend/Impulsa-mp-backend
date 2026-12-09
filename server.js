// Backend y frontend de prueba Impulsa Ideas + Mercado Pago Checkout Pro.
// Requiere Node.js 18+.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');

// Carga variables locales desde .env. Las variables del sistema/Render tienen prioridad.
try {
  const envFile = fs.readFileSync(path.join(__dirname, '.env'), 'utf8');
  for (const line of envFile.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
}

const { createCheckoutPreference } = require('./services/mercadopago');
const { handleMercadoPagoWebhook } = require('./routes/mercadopagoWebhook');
const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const MONGODB_URI = (process.env.MONGODB_URI || '').trim();
const APP_ENV = (process.env.APP_ENV || '').trim().toLowerCase();
const NODE_ENV = (process.env.NODE_ENV || '').trim().toLowerCase();
const testGateRequested = (process.env.PAYMENT_GATE_TEST_BYPASS || '').trim().toLowerCase() === 'true';
const PAYMENT_GATE_TEST_BYPASS = testGateRequested && APP_ENV === 'staging' && NODE_ENV === 'staging';
const Order = require('./models/Order');

if (testGateRequested && !PAYMENT_GATE_TEST_BYPASS) {
  console.error('Refusing PAYMENT_GATE_TEST_BYPASS: both APP_ENV and NODE_ENV must be staging.');
  process.exit(1);
}
if (PAYMENT_GATE_TEST_BYPASS) {
  console.warn('TEST ONLY: staging form gate bypass is enabled; do not use production data or service.');
}

const configuredToken = (process.env.MP_ACCESS_TOKEN || '').trim();
if (configuredToken && !configuredToken.startsWith('TEST-') && !configuredToken.startsWith('APP_USR-')) {
  console.error('ERROR: configura el Access Token copiado desde el entorno Prueba de Mercado Pago.');
  process.exit(1);
}

if (MONGODB_URI) {
  mongoose.connect(MONGODB_URI, { serverSelectionTimeoutMS: 10000 })
    .then(() => {
      console.log('MongoDB conectado.');
      return Order.init();
    })
    .catch((err) => console.error('No se pudo conectar/inicializar MongoDB:', err.message));
} else {
  console.warn('MONGODB_URI no configurada; el checkout responderá 503 hasta conectar MongoDB.');
}

function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function serveStatic(res, pathname) {
  const routes = {
    '/': 'index.html',
    '/index.html': 'index.html',
    '/formulario.html': 'formulario.html',
    '/favicon.png': 'favicon.png',
    '/apple-touch-icon.png': 'apple-touch-icon.png',
    '/og.jpg': 'og.jpg',
  };
  const relative = routes[pathname];
  if (!relative) return send(res, 404, { error: 'No encontrado.' });
  const file = path.join(ROOT, relative);
  fs.readFile(file, (err, content) => {
    if (err) return send(res, 404, { error: 'Archivo no encontrado.' });
    const ext = path.extname(file).toLowerCase();
    const types = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg' };
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (req.method === 'GET' && url.pathname === '/health') {
    return send(res, 200, {
      ok: true,
      mode: 'test',
      database_connected: mongoose.connection.readyState === 1,
      token_configured: Boolean(process.env.MP_ACCESS_TOKEN),
      webhook_secret_configured: Boolean(process.env.MP_WEBHOOK_SECRET),
      payment_gate_mode: PAYMENT_GATE_TEST_BYPASS ? 'staging_test_bypass' : 'webhook_required',
    });
  }
  if (req.method === 'POST' && url.pathname === '/webhooks/mercadopago') {
    return handleMercadoPagoWebhook(req, res, url);
  }
  const orderStatus = url.pathname.match(/^\/api\/orders\/(impulsa-(?:primer|marca|total)-[a-f0-9-]{36})\/status$/i);
  if (req.method === 'GET' && orderStatus) {
    if (mongoose.connection.readyState !== 1) return send(res, 503, { error: 'Base de datos no disponible.' });
    try {
      const order = await Order.findOne({ externalReference: orderStatus[1] })
        .select('status fulfillmentStatus plan.key')
        .lean();
      if (!order) return send(res, 404, { error: 'Orden no encontrada.' });
      return send(res, 200, {
        authorized: PAYMENT_GATE_TEST_BYPASS || (order.status === 'paid' && order.fulfillmentStatus === 'unlocked'),
        planKey: order.plan.key,
      });
    } catch (error) {
      console.error('No se pudo consultar el estado de la orden:', error.message);
      return send(res, 500, { error: 'No se pudo verificar la orden.' });
    }
  }
  const checkout = url.pathname.match(/^\/api\/checkout\/([a-z]+)$/);
  if (req.method === 'POST' && checkout) {
    try {
      const result = await createCheckoutPreference(checkout[1], PUBLIC_BASE_URL);
      return send(res, 201, {
        preference_id: result.preference_id,
        checkout_url: result.checkout_url,
      });
    } catch (error) {
      console.error('No se pudo crear el checkout:', error.message);
      return send(res, error.statusCode || 500, { error: error.message || 'Error al crear el checkout.' });
    }
  }
  if (req.method === 'GET') return serveStatic(res, url.pathname);
  return send(res, 405, { error: 'Método no permitido.' });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Impulsa Ideas: ${PUBLIC_BASE_URL}`);
  console.log('Modo de pagos: PRUEBA; este servidor solo redirige a sandbox_init_point.');
});
