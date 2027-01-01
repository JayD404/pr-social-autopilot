self.addEventListener('push', (event) => {
  let body = 'Buka Peringatan untuk melihat notifikasi terbaru.'
  try {
    const message = event.data?.json()?.body
    if (typeof message === 'string' && message) body = message
  } catch {
    // Still display a notification for an empty or malformed payload.
  }
  event.waitUntil(self.registration.showNotification('Control Center', { body }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(self.clients.openWindow('/alerts'))
})
