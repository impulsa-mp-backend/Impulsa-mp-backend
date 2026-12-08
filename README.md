# Impulsa Ideas — backend de pruebas

Servidor Node.js para Checkout Pro de Mercado Pago en modo de prueba, con persistencia de órdenes en MongoDB Atlas, verificación del pago mediante webhook y validación de autorización antes de mostrar el formulario.

## Requisitos

- Node.js 18 o superior
- Base MongoDB Atlas y usuario dedicado con permiso `readWrite` sobre `impulsa_ideas`
- Credenciales de prueba de Mercado Pago y secreto del webhook

## Variables de entorno

Configura estas variables en el entorno del servicio (en Render: **Environment**). No subas `.env` ni pegues secretos en GitHub:

- `MONGODB_URI`: URI Atlas apuntando a la base `impulsa_ideas`
- `MP_ACCESS_TOKEN`: Access Token del entorno de prueba
- `MP_WEBHOOK_SECRET`: secreto de Webhooks de Mercado Pago
- `PUBLIC_BASE_URL`: opcional; Render proporciona `RENDER_EXTERNAL_URL`
- `MP_WEBHOOK_URL`: opcional; si se omite, se deriva de la URL pública
- `PORT`: normalmente asignado automáticamente por Render

`.env.example` solo es una plantilla; reemplaza sus valores localmente o crea las variables en Render. No incluyas credenciales reales en archivos versionados.

## Ejecutar localmente

```bash
npm install
cp .env.example .env
# Completa .env con credenciales reales, sin compartirlo
npm start
```

Abre `http://localhost:3000`. El endpoint `GET /health` reporta el estado de conexión y si hay credenciales configuradas (no revela valores).

## Desplegar en Render

1. Crea un repositorio GitHub y sube el contenido de esta carpeta extraída.
2. En Render, **New + → Web Service**, conecta el repositorio.
3. Usa **Build Command** `npm install` y **Start Command** `npm start`.
4. En **Environment**, configura las variables requeridas arriba. Guarda y espera el despliegue.
5. Configura en Mercado Pago el webhook de pagos hacia `https://TU-SERVICIO.onrender.com/webhooks/mercadopago`.
6. Confirma en `https://TU-SERVICIO.onrender.com/health` que `database_connected`, `token_configured` y `webhook_secret_configured` estén en `true`.

## Alcance y precauciones

Esta versión es para pruebas: fuerza el flujo sandbox de Checkout Pro. No uses credenciales de producción sin revisar primero la configuración. La URI Atlas contiene credenciales; guárdala solo en variables privadas del servicio. Mantén el usuario de Atlas con privilegios mínimos.
