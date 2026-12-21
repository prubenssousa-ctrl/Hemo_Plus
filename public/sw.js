// Service worker do HemoPlus (PWA): cache só da casca estática do app.
// Nunca cacheia /api/ — respostas com dados pessoais/de saúde vão sempre à rede.
const CACHE = "hemoplus-v1";
const STATIC = [
  "/", "/index.html", "/admin", "/admin.html",
  "/styles.css", "/admin.css", "/script.js", "/admin.js", "/api.js", "/pwa.js",
  "/manifest.webmanifest", "/logo.png", "/favicon.png",
  "/icon-192.png", "/icon-512.png", "/icon-maskable-512.png", "/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(STATIC)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  // API e métodos de escrita: sempre rede, sem cache.
  if (event.request.method !== "GET" || url.pathname.startsWith("/api/")) return;
  if (url.origin !== self.location.origin) return;
  if (event.request.mode === "navigate") {
    // Páginas: rede primeiro (conteúdo fresco), cache como reserva offline.
    event.respondWith(fetch(event.request).catch(() => caches.match(url.pathname === "/admin" ? "/admin.html" : "/index.html")));
    return;
  }
  // Estáticos: cache primeiro, atualizando em segundo plano.
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const network = fetch(event.request).then((response) => {
        if (response.ok) caches.open(CACHE).then((cache) => cache.put(event.request, response.clone()));
        return response;
      }).catch(() => cached);
      return cached || network;
    }),
  );
});
