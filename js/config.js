/* ==========================================================================
   El Punto Repostero PZO · Configuración central (SITE_CONFIG)
   --------------------------------------------------------------------------
   Todo lo editable de la tienda vive aquí. Desde el panel (admin/index.html)
   se pueden sobrescribir estos valores; esos cambios se guardan como
   "configOverrides" y viajan dentro de js/catalog-data.js al exportar.
   ========================================================================== */
(function () {
  'use strict';

  window.SITE_CONFIG = {
    storeName: 'El Punto Repostero',
    storeSubtitle: 'Cake Shop',
    storeTagline: 'Insumos de repostería al detal y al mayor en Puerto Ordaz.',
    city: 'Puerto Ordaz, Ciudad Guayana, Estado Bolívar, Venezuela',

    // WhatsApp: solo dígitos con código de país (sin +, espacios ni guiones)
    whatsappNumber: '584249230730',
    whatsappDisplay: '+58 424-923-0730',

    instagramHandle: '@elpuntoreposteropzo',
    instagramUrl: 'https://www.instagram.com/elpuntoreposteropzo/',
    tiktokHandle: '@elpuntoreposteropzo',
    tiktokUrl: 'https://www.tiktok.com/@elpuntoreposteropzo',

    // Zona horaria usada para "Abierto ahora / Cerrado" (no la del dispositivo)
    timezone: 'America/Caracas',

    // Horario semanal. day: 0 = domingo … 6 = sábado. Horas en formato 24 h.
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
      /* La ficha de Google Business Profile / Google Maps ya fue creada y está
         en revisión. Google suele tardar unos días en aprobar fichas nuevas.
         Cuando la aprueben: Google Maps → tu negocio → Compartir →
         "Insertar un mapa" → copia el HTML y pégalo en el panel
         (Configuración → Ubicación y Maps). Luego exporta catalog-data.js. */
      status: 'pending_verification',
      addressText: 'Puerto Ordaz, Estado Bolívar, Venezuela',
      embedUrl: 'https://www.google.com/maps?q=Puerto+Ordaz,+Bolivar,+Venezuela&output=embed',
      mapsLink: 'https://www.google.com/maps/search/?api=1&query=Puerto+Ordaz,+Bolivar,+Venezuela',
      showPendingNotice: true,
      pendingNotice: 'Pin exacto en proceso de verificación en Google Maps. Escríbenos por WhatsApp para enviarte la ubicación exacta mientras tanto.'
    },

    bcv: {
      mode: 'auto', // 'auto' (API pública) | 'manual'
      /* Tasa de RESPALDO configurable (no es la oficial del día).
         Se usa solo si la API no responde y no hay caché, o en modo manual.
         Referencia tomada el 19/12/2026 de ve.dolarapi.com: edítala en el panel. */
      manualRate: 940.77,
      cacheTtlMinutes: 240,
      timeoutMs: 5000,
      // Endpoints verificados (responden JSON con CORS abierto "*")
      apiEndpoints: [
        { name: 'DolarApi · oficial', url: 'https://ve.dolarapi.com/v1/dolares/oficial', parser: 'dolarapi' },
        { name: 'DolarApi · lista', url: 'https://ve.dolarapi.com/v1/dolares', parser: 'dolarapi-list' }
      ]
    },

    // Entrega: solo información, sin tarifas inventadas
    delivery: [
      { id: 'pickup', label: 'Retiro en tienda (Puerto Ordaz)', note: 'Sin costo' },
      { id: 'delivery', label: 'Delivery en Puerto Ordaz', note: 'Tarifa según zona, se coordina por WhatsApp' }
    ],

    // Métodos de pago (sin números de cuenta: esos se envían por WhatsApp)
    paymentMethods: ['Pago Móvil', 'Efectivo USD', 'Transferencia', 'Punto de venta'],

    hero3d: { enabled: true, intensity: 'normal' }, // 'soft' | 'normal' | 'no-mobile'

    admin: {
      // Autenticación gestionada por Supabase Auth + tabla admin_users (RLS).
      // No se guarda ninguna contraseña ni credencial privada en el código fuente.
      authMode: 'supabase',
      catalogPublicUrl: 'https://jcacerop-png.github.io/Catalogo-Punto-Repostero/'
    },

    storage: {
      mode: 'supabase', // 'local' | 'supabase'
      prefix: 'pr_pzo_',
      bucket: 'catalogo'
    },

    supabase: {
      // Solo la URL del proyecto y la clave pública (publishable / anon). NUNCA la service_role ni sb_secret.
      url: 'https://rvdbiaitmidbpsmtkmkb.supabase.co',
      anonKey: 'sb_publishable_B1K7EQqHZnfENoltHu1szA_kveIuACa',
      enabled: true
    }
  };
})();
