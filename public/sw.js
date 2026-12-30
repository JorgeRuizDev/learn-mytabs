// Opens the library without a connection. shell.ts fills the cache.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
    const { request } = event;
    if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;
    if (request.mode === "navigate") {
        event.respondWith(fetch(request).catch(async () => await caches.match("/") ?? Response.error()));
    } else if (new URL(request.url).pathname.startsWith("/assets/")) {
        event.respondWith(caches.match(request).then((hit) => hit ?? fetch(request)));
    }
});
