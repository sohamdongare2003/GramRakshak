self.addEventListener('push', (event) => {
  const payload = event.data ? event.data.json() : { title: 'GramRakshak', body: 'Village update' };

  event.waitUntil(
    self.registration.showNotification(payload.title || 'GramRakshak', {
      body: payload.body || 'New update received',
      icon: '/favicon.svg',
      tag: 'gramrakshak-message',
    }),
  );
});
