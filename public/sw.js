// Service worker del sistema de gestión (RNF04): guarda las pantallas del sistema en el celular
// para que se puedan abrir aunque se corte internet en el salón.
// Nunca guarda respuestas de la API: los datos del evento los maneja la cola de cambios (js/sistema/cola.js).
const CACHE = 'diverty-sistema-v1';
const INICIALES = ['./sistema.html', './recursos/css/sistema.css', './recursos/js/sistema/app.js', './recursos/imagenes/payasio.png'];

self.addEventListener('install', (evento) => {
  evento.waitUntil(caches.open(CACHE).then(cache => cache.addAll(INICIALES)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (evento) => {
  evento.waitUntil(caches.keys().then(claves => Promise.all(claves.filter(c => c !== CACHE).map(c => caches.delete(c)))));
  self.clients.claim();
});

// Primero la red (así siempre se ve la última versión); si no hay conexión, la copia guardada
self.addEventListener('fetch', (evento) => {
  const pedido = evento.request;
  const url = new URL(pedido.url);
  if (pedido.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  const esSistema = url.pathname.endsWith('/sistema.html') || url.pathname.startsWith('/recursos/');
  if (!esSistema) return;

  evento.respondWith(
    fetch(pedido)
      .then((respuesta) => {
        if (respuesta.ok) {
          const copia = respuesta.clone();
          caches.open(CACHE).then(cache => cache.put(pedido, copia));
        }
        return respuesta;
      })
      .catch(() => caches.match(pedido, { ignoreSearch: true }).then(guardada => guardada || Response.error()))
  );
});
