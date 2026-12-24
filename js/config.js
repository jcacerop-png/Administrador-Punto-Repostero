/* ==========================================================================
   El Punto Repostero · Configuración del Panel de Administración
   Ninguna contraseña se guarda en este archivo; el acceso se valida en vivo.
   ========================================================================== */
(function () {
  'use strict';

  window.SITE_CONFIG = {
    storeName: 'El Punto Repostero',
    storeSubtitle: 'Cake Shop',
    storeTagline: 'Insumos de repostería al detal y al mayor en Puerto Ordaz.',
    city: 'Puerto Ordaz, Ciudad Guayana, Estado Bolívar, Venezuela',
    catalogUrl: 'https://jcacerop-png.github.io/Catalogo-Punto-Repostero/',

    whatsappNumber: '584249230730',
    whatsappDisplay: '+58 424-923-0730',

    instagramHandle: '@elpuntoreposteropzo',
    instagramUrl: 'https://www.instagram.com/elpuntoreposteropzo/',
    tiktokHandle: '@elpuntoreposteropzo',
    tiktokUrl: 'https://www.tiktok.com/@elpuntoreposteropzo',

    timezone: 'America/Caracas',

    schedule: [
      { day: 0, closed: true, open: '08:00', close: '15:00' },
      { day: 1, closed: false, open: '08:00', close: '17:00' },
      { day: 2, closed: false, open: '08:00', close: '17:00' },
      { day: 3, closed: false, open: '08:00', close: '17:00' },
      { day: 4, closed: false, open: '08:00', close: '17:00' },
      { day: 5, closed: false, open: '08:00', close: '17:00' },
      { day: 6, closed: false, open: '08:00', close: '15:00' }
    ],

    maps: {
      status: 'pending_verification',
      addressText: 'Puerto Ordaz, Estado Bolívar, Venezuela',
      coords: '',
      embedUrl: 'https://www.google.com/maps?q=Puerto+Ordaz,+Bolivar,+Venezuela&output=embed',
      mapsLink: 'https://www.google.com/maps/search/?api=1&query=Puerto+Ordaz,+Bolivar,+Venezuela',
      showPendingNotice: true,
      pendingNotice: 'Ubicación exacta en proceso de confirmación en Google Maps. Escríbenos por WhatsApp y te enviamos el punto exacto al instante.'
    },

    bcv: {
      mode: 'auto',
      manualRate: 947.40,
      cacheTtlMinutes: 240,
      timeoutMs: 5000,
      apiEndpoints: [
        { name: 'BCV Oficial', url: 'https://ve.dolarapi.com/v1/dolares/oficial', parser: 'dolarapi' },
        { name: 'BCV Alterno', url: 'https://ve.dolarapi.com/v1/dolares', parser: 'dolarapi-list' }
      ]
    },

    delivery: [
      { id: 'pickup', label: 'Retiro en tienda (Puerto Ordaz)', note: 'Sin costo' },
      { id: 'delivery', label: 'Delivery en Puerto Ordaz', note: 'Tarifa según zona, coordinada por WhatsApp' }
    ],

    paymentMethods: ['Pago Móvil', 'Efectivo USD', 'Transferencia', 'Punto de venta'],

    admin: {
      defaultEmail: 'admin@elpuntorepostero.com'
    },

    storage: {
      mode: 'supabase',
      prefix: 'pr_pzo_',
      bucket: 'catalogo'
    },

    supabase: {
      url: 'https://rvdbiaitmidbpsmtkmkb.supabase.co',
      anonKey: 'sb_publishable_B1K7EQqHZnfENoltHu1szA_kveIuACa',
      enabled: true
    }
  };
})();
