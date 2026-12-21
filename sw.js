/* Service Worker para notificaciones de pedidos en teléfono y computadora */
self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var data = event.notification.data || {};
  var orderId = data.orderId || '';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (var i = 0; i < clientList.length; i++) {
        var client = clientList[i];
        if ('focus' in client) {
          if (orderId) client.postMessage({ type: 'OPEN_ORDER', orderId: orderId });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        var target = './index.html' + (orderId ? '#pedido=' + encodeURIComponent(orderId) : '');
        return self.clients.openWindow(target);
      }
    })
  );
});
