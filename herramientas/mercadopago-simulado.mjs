// =====================================================================================
// Mercado Pago SIMULADO, para probar el cobro sin cuenta ni internet (ver PRUEBAS_MERCADOPAGO.md).
//
// Imita las 3 llamadas que usa src/utilidades/mercadopago.mjs (crear link, ver un pago, buscar pagos)
// y agrega una pantalla de pago con dos botones: "aprobado" y "rechazado". Al pagar, envía al sistema
// el mismo aviso (webhook) que manda Mercado Pago, firmado con MP_WEBHOOK_SECRET.
//
// Uso: en el .env poner
//   MP_ACCESS_TOKEN=TEST-prueba-local
//   MP_WEBHOOK_SECRET=cualquier_clave
//   MP_API_URL=http://localhost:4500
//   FRONTEND_URL=http://localhost:3000      (el puerto donde corre el sistema)
// y en otra terminal: npm run mp:simulado
//
// Extras para probar casos raros:
//   POST /pagar/<id>  { "estado": "approved", "silencioso": true }  -> paga sin avisar (aviso perdido)
//   POST /reavisar/<pago>                                           -> repite el aviso (reintento de MP)
//   GET  /log                                                       -> todo lo que pasó
// =====================================================================================
import 'dotenv/config';
import http from 'node:http';
import crypto from 'node:crypto';

const PUERTO = 4500;
const SECRETO = process.env.MP_WEBHOOK_SECRET || '';
const preferencias = new Map();
const pagos = new Map();
const log = [];
// Números de operación únicos aunque se reinicie el simulador (como en Mercado Pago real)
let siguientePago = Math.floor(Date.now() / 1000);

function json(res, estado, datos) {
  res.writeHead(estado, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(datos));
}

async function cuerpo(req) {
  let texto = '';
  for await (const parte of req) texto += parte;
  try { return texto ? JSON.parse(texto) : {}; } catch { return Object.fromEntries(new URLSearchParams(texto)); }
}

async function avisar(pref, pago) {
  if (!pref.notification_url) return 'sin notification_url';
  const ts = String(Date.now());
  const idPedido = crypto.randomUUID();
  const manifiesto = `id:${pago.id};request-id:${idPedido};ts:${ts};`;
  const v1 = crypto.createHmac('sha256', SECRETO).update(manifiesto).digest('hex');
  const url = `${pref.notification_url}?type=payment&data.id=${pago.id}`;
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': idPedido },
    body: JSON.stringify({ type: 'payment', action: 'payment.created', data: { id: String(pago.id) } })
  });
  const texto = await r.text();
  log.push({ webhook: url, estado: r.status, respuesta: texto });
  return `${r.status} ${texto}`;
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PUERTO}`);
  const auth = req.headers.authorization || '';
  const esApi = url.pathname.startsWith('/checkout/preferences') || url.pathname.startsWith('/v1/');
  if (esApi && !/^Bearer (TEST|APP_USR)-/.test(auth)) return json(res, 401, { message: 'invalid access token' });

  // Crear preferencia (link de pago)
  if (req.method === 'POST' && url.pathname === '/checkout/preferences') {
    const datos = await cuerpo(req);
    const id = `pref-${crypto.randomUUID().slice(0, 8)}`;
    preferencias.set(id, { ...datos, id, idempotencia: req.headers['x-idempotency-key'] });
    log.push({ preferencia: id, monto: datos.items?.[0]?.unit_price, referencia: datos.external_reference, vence: datos.expiration_date_to, excluidos: datos.payment_methods?.excluded_payment_types?.map(t => t.id) });
    return json(res, 201, { id, init_point: `http://localhost:${PUERTO}/pagar/${id}` });
  }
  // Ver un pago
  let m = /^\/v1\/payments\/(\d+)$/.exec(url.pathname);
  if (req.method === 'GET' && m) {
    const pago = pagos.get(Number(m[1]));
    return pago ? json(res, 200, pago) : json(res, 404, { message: 'Payment not found' });
  }
  // Buscar pagos por referencia
  if (req.method === 'GET' && url.pathname === '/v1/payments/search') {
    const ref = url.searchParams.get('external_reference');
    return json(res, 200, { results: [...pagos.values()].filter(p => p.external_reference === ref).reverse() });
  }
  // Pantalla de pago simulada
  m = /^\/pagar\/([\w-]+)$/.exec(url.pathname);
  if (req.method === 'GET' && m) {
    const pref = preferencias.get(m[1]);
    if (!pref) { res.writeHead(404); return res.end('Link inexistente'); }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><meta charset="utf-8"><title>Mercado Pago (simulado)</title>
      <body style="font-family:sans-serif;max-width:420px;margin:40px auto">
      <h1>Mercado Pago <small>(simulado)</small></h1><p>${pref.items[0].title}</p><h2>$ ${pref.items[0].unit_price}</h2>
      <form method="post" action="/pagar/${pref.id}"><button name="estado" value="approved" id="aprobar">Pagar (aprobado)</button>
      <button name="estado" value="rejected" id="rechazar">Pagar (rechazado)</button></form></body>`);
  }
  // Ejecutar el pago simulado
  if (req.method === 'POST' && m) {
    const pref = preferencias.get(m[1]);
    const { estado = 'approved', silencioso } = await cuerpo(req);
    const pago = {
      id: siguientePago++, status: estado, transaction_amount: Number(pref.items[0].unit_price),
      external_reference: pref.external_reference, date_approved: estado === 'approved' ? new Date().toISOString() : null
    };
    pagos.set(pago.id, pago);
    const resultadoAviso = silencioso ? 'aviso no enviado (simula que se perdió)' : await avisar(pref, pago);
    log.push({ pago: pago.id, estado, aviso: resultadoAviso });
    if (req.headers.accept?.includes('application/json')) return json(res, 200, { pago, aviso: resultadoAviso });
    const vuelta = estado === 'approved' ? pref.back_urls?.success : pref.back_urls?.failure;
    res.writeHead(302, { Location: vuelta || '/' });
    return res.end();
  }
  // Reenviar el aviso de un pago (simula los reintentos de MP)
  m = /^\/reavisar\/(\d+)$/.exec(url.pathname);
  if (req.method === 'POST' && m) {
    const pago = pagos.get(Number(m[1]));
    const pref = [...preferencias.values()].find(p => p.external_reference === pago.external_reference);
    return json(res, 200, { aviso: await avisar(pref, pago) });
  }
  if (url.pathname === '/log') return json(res, 200, log);
  json(res, 404, { message: 'not found' });
}).listen(PUERTO, () => console.log(`Mercado Pago simulado en http://localhost:${PUERTO}`));
