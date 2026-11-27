// Service worker minimo: permite instalar la PWA y recibir enlaces
// compartidos desde YouTube/YouTube Music (share_target del manifest).
// No cachea respuestas: la app necesita hablar siempre con el servidor.
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', () => {
  // Passthrough: el navegador hace el fetch normal.
});
