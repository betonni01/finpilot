/* Laisse la page de confidentialité s'afficher, même si une ancienne version de l'application l'avait remplacée. */
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    await self.clients.claim();
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    await Promise.all(windows.map((client) => {
      let path = '';
      try { path = new URL(client.url).pathname; } catch { return undefined; }
      if (!path.endsWith('/confidentialite.html')) return undefined;
      return client.navigate(client.url);
    }));
  })());
});
