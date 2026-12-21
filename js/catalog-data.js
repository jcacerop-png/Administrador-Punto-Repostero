/* ==========================================================================
   El Punto Repostero · Catálogo inicial de respaldo
   Si la base de datos en vivo tiene productos o fotos del carrusel, siempre
   tienen prioridad sobre estos datos de referencia.
   ========================================================================== */
window.CATALOG_META = {
  schemaVersion: 2,
  app: 'punto-repostero-pzo',
  exportedAt: '2026-12-21T00:00:00.000Z'
};

window.INITIAL_CATEGORIES = [
  { id: 'comestibles', name: 'Comestibles', slug: 'comestibles', icon: 'candy', description: 'Cacao, frutas confitadas y golosinas para repostería', order: 1, active: true },
  { id: 'esencias-colorantes', name: 'Esencias y colorantes', slug: 'esencias-colorantes', icon: 'drop', description: 'Esencias concentradas y colorantes en gel', order: 2, active: true },
  { id: 'chocolates-coberturas', name: 'Chocolates y coberturas', slug: 'chocolates-coberturas', icon: 'chocolate', description: 'Coberturas, chispas y chocolate para fundir', order: 3, active: true },
  { id: 'cajas-domos', name: 'Cajas y domos', slug: 'cajas-domos', icon: 'box', description: 'Cajas para torta, domos y bases', order: 4, active: true },
  { id: 'toppers-decoracion', name: 'Toppers y decoración', slug: 'toppers-decoracion', icon: 'sparkle', description: 'Toppers, fondant y sprinkles', order: 5, active: true },
  { id: 'utensilios', name: 'Utensilios', slug: 'utensilios', icon: 'whisk', description: 'Mangas, boquillas, capacillos y más', order: 6, active: true }
];

window.INITIAL_BRANDS = [
  { id: 'cacao-real', name: 'Cacao Real', logo: '', url: '', order: 1, active: true },
  { id: 'piotello', name: 'Piotello', logo: '', url: '', order: 2, active: true },
  { id: 'tigo', name: 'Tigo', logo: '', url: '', order: 3, active: true }
];

/* 5 imágenes de exhibición (rotan automáticamente cada 3 segundos) */
window.INITIAL_BANNERS = [
  {
    id: 'slide-1',
    kicker: 'Chocolates y cacao',
    title: 'Cacao y coberturas por peso',
    subtitle: 'Presentaciones de 100 g, 250 g, 500 g y 1 kg listas para tus preparaciones.',
    ctaLabel: 'Ver chocolates',
    ctaHref: '#catalogo?categoria=chocolates-coberturas',
    imageDesktop: './assets/banners/slide-1-cacao.jpg',
    imageMobile: './assets/banners/slide-1-cacao.jpg',
    order: 1,
    active: true
  },
  {
    id: 'slide-2',
    kicker: 'Decoración y detalles',
    title: 'Toppers, sprinkles y fondant',
    subtitle: 'El acabado perfecto para tortas, cupcakes y mesas dulces.',
    ctaLabel: 'Ver decoración',
    ctaHref: '#catalogo?categoria=toppers-decoracion',
    imageDesktop: './assets/banners/slide-2-decoracion.jpg',
    imageMobile: './assets/banners/slide-2-decoracion.jpg',
    order: 2,
    active: true
  },
  {
    id: 'slide-3',
    kicker: 'Presentación y entrega',
    title: 'Cajas, domos y bases doradas',
    subtitle: 'Empaques resistentes al detal y al mayor para entregar cada pedido impecable.',
    ctaLabel: 'Ver empaques',
    ctaHref: '#catalogo?categoria=cajas-domos',
    imageDesktop: './assets/banners/slide-3-empaques.jpg',
    imageMobile: './assets/banners/slide-3-empaques.jpg',
    order: 3,
    active: true
  },
  {
    id: 'slide-4',
    kicker: 'Aroma y color',
    title: 'Esencias y colorantes en gel',
    subtitle: 'Sabores concentrados y pigmentos intensos que cuidan la textura de tus cremas.',
    ctaLabel: 'Ver esencias',
    ctaHref: '#catalogo?categoria=esencias-colorantes',
    imageDesktop: './assets/banners/slide-4-esencias.jpg',
    imageMobile: './assets/banners/slide-4-esencias.jpg',
    order: 4,
    active: true
  },
  {
    id: 'slide-5',
    kicker: 'Herramientas de taller',
    title: 'Boquillas, mangas y utensilios',
    subtitle: 'Insumos prácticos para trabajar más rápido y con acabado profesional.',
    ctaLabel: 'Ver utensilios',
    ctaHref: '#catalogo?categoria=utensilios',
    imageDesktop: './assets/banners/slide-5-utensilios.jpg',
    imageMobile: './assets/banners/slide-5-utensilios.jpg',
    order: 5,
    active: true
  }
];

window.INITIAL_CATALOG = [
  {
    id: 'p1', sku: 'CHO-001', name: 'Cobertura de chocolate semiamargo', slug: 'cobertura-chocolate-semiamargo',
    categoryId: 'chocolates-coberturas', brandId: 'cacao-real',
    description: 'Ideal para bañar, rellenar y hacer ganache. Funde parejo y da buen brillo.',
    image: '', badges: ['bestseller'], active: true, featured: true, order: 1,
    variants: [
      { id: 'p1-500', label: '500 g', sku: 'CHO-001-500', priceUsd: 7.2, stockStatus: 'available', stockQty: 24 },
      { id: 'p1-1k', label: '1 kg', sku: 'CHO-001-1K', priceUsd: 13.5, stockStatus: 'available', stockQty: 10 }
    ]
  },
  {
    id: 'p2', sku: 'COM-001', name: 'Cacao en polvo sin azúcar', slug: 'cacao-en-polvo',
    categoryId: 'comestibles', brandId: 'cacao-real',
    description: 'Sabor intenso para tortas, brownies y bebidas. Se vende por peso en bolsa.',
    image: '', badges: ['wholesale'], active: true, featured: true, order: 2,
    variants: [
      { id: 'p2-100', label: '100 g', sku: 'COM-001-100', priceUsd: 1.6, stockStatus: 'available', stockQty: 40 },
      { id: 'p2-250', label: '250 g', sku: 'COM-001-250', priceUsd: 4.1, stockStatus: 'available', stockQty: 40 },
      { id: 'p2-500', label: '500 g', sku: 'COM-001-500', priceUsd: 7.8, stockStatus: 'low', stockQty: 5 },
      { id: 'p2-1k', label: '1 kg', sku: 'COM-001-1K', priceUsd: 14.9, stockStatus: 'available', stockQty: 12 }
    ]
  },
  {
    id: 'p3', sku: 'DEC-001', name: 'Fondant blanco', slug: 'fondant-blanco',
    categoryId: 'toppers-decoracion', brandId: '',
    description: 'Fácil de extender y no se agrieta. Para forrar tortas y modelar figuras.',
    image: '', badges: [], active: true, featured: false, order: 3,
    variants: [
      { id: 'p3-500', label: '500 g', sku: 'DEC-001-500', priceUsd: 3.3, stockStatus: 'available', stockQty: 12 },
      { id: 'p3-1k', label: '1 kg', sku: 'DEC-001-1K', priceUsd: 6, stockStatus: 'available', stockQty: 12 }
    ]
  },
  {
    id: 'p4', sku: 'DEC-002', name: 'Sprinkles de colores', slug: 'sprinkles-colores',
    categoryId: 'toppers-decoracion', brandId: '',
    description: 'Mezcla surtida para cupcakes, galletas y tortas.',
    image: '', badges: [], active: true, featured: false, order: 4,
    variants: [
      { id: 'p4-100', label: '100 g', sku: 'DEC-002-100', priceUsd: 2.45, stockStatus: 'low', stockQty: 4 }
    ]
  },
  {
    id: 'p5', sku: 'UTE-001', name: 'Capacillos para cupcakes', slug: 'capacillos-cupcakes',
    categoryId: 'utensilios', brandId: '',
    description: 'Papel resistente a la grasa, no se despega del ponquecito.',
    image: '', badges: [], active: true, featured: false, order: 5,
    variants: [
      { id: 'p5-50', label: 'Paquete x50', sku: 'UTE-001-50', priceUsd: 1.7, stockStatus: 'available', stockQty: 60 },
      { id: 'p5-100', label: 'Paquete x100', sku: 'UTE-001-100', priceUsd: 3.1, stockStatus: 'available', stockQty: 60 }
    ]
  },
  {
    id: 'p6', sku: 'UTE-002', name: 'Mangas pasteleras desechables', slug: 'mangas-pasteleras',
    categoryId: 'utensilios', brandId: '',
    description: 'Mangas de 40 cm, aptas para todo tipo de boquillas.',
    image: '', badges: [], active: true, featured: false, order: 6,
    variants: [
      { id: 'p6-50', label: 'Paquete x50', sku: 'UTE-002-50', priceUsd: 3.7, stockStatus: 'out', stockQty: 0 }
    ]
  },
  {
    id: 'p7', sku: 'ESE-001', name: 'Esencia de vainilla', slug: 'esencia-vainilla',
    categoryId: 'esencias-colorantes', brandId: '',
    description: 'Aroma suave y duradero para tortas, galletas y cremas.',
    image: '', badges: [], active: true, featured: false, order: 7,
    variants: [
      { id: 'p7-250', label: '250 ml', sku: 'ESE-001-250', priceUsd: 2.8, stockStatus: 'available', stockQty: 30 },
      { id: 'p7-1l', label: '1 L', sku: 'ESE-001-1L', priceUsd: 9.5, stockStatus: 'available', stockQty: 8 }
    ]
  },
  {
    id: 'p8', sku: 'ESE-002', name: 'Colorante en gel', slug: 'colorante-gel',
    categoryId: 'esencias-colorantes', brandId: '',
    description: 'Color vivo con pocas gotas. No altera la textura de la crema.',
    image: '', badges: [], active: true, featured: false, order: 8,
    variants: [
      { id: 'p8-rosa', label: 'Rosa 30 g', sku: 'ESE-002-ROS', priceUsd: 1.9, stockStatus: 'available', stockQty: 18 },
      { id: 'p8-rojo', label: 'Rojo 30 g', sku: 'ESE-002-ROJ', priceUsd: 1.9, stockStatus: 'available', stockQty: 10 },
      { id: 'p8-negro', label: 'Negro 30 g', sku: 'ESE-002-NEG', priceUsd: 2.1, stockStatus: 'low', stockQty: 3 }
    ]
  },
  {
    id: 'p9', sku: 'COM-002', name: 'Frutas confitadas', slug: 'frutas-confitadas',
    categoryId: 'comestibles', brandId: '',
    description: 'Frutas confitadas surtidas en envase, para panettone, tortas negras y galletas.',
    image: '', badges: ['new'], active: true, featured: true, order: 9,
    variants: [
      { id: 'p9-250', label: '250 g', sku: 'COM-002-250', priceUsd: 2.5, stockStatus: 'available', stockQty: 20 },
      { id: 'p9-500', label: '500 g', sku: 'COM-002-500', priceUsd: 4.7, stockStatus: 'available', stockQty: 15 },
      { id: 'p9-1k', label: '1 kg', sku: 'COM-002-1K', priceUsd: 8.9, stockStatus: 'low', stockQty: 4 }
    ]
  },
  {
    id: 'p10', sku: 'ESE-003', name: 'Esencia concentrada Panetton', slug: 'esencia-panetton',
    categoryId: 'esencias-colorantes', brandId: '',
    description: 'Esencia concentrada sabor panettone en presentación grande. Rinde bastante.',
    image: '', badges: ['wholesale'], active: true, featured: true, order: 10,
    variants: [
      { id: 'p10-250', label: '250 ml', sku: 'ESE-003-250', priceUsd: 3.2, stockStatus: 'available', stockQty: 14 },
      { id: 'p10-1l', label: '1 L', sku: 'ESE-003-1L', priceUsd: 10.8, stockStatus: 'available', stockQty: 6 }
    ]
  },
  {
    id: 'p11', sku: 'COM-003', name: 'Chocolate Susy', slug: 'susy-chocolate',
    categoryId: 'comestibles', brandId: '',
    description: 'Galleta wafer con chocolate. Para decorar tortas, postres y mesas dulces.',
    image: '', badges: [], active: true, featured: false, order: 11,
    variants: [
      { id: 'p11-u', label: 'Unidad', sku: 'COM-003-U', priceUsd: 0.6, stockStatus: 'available', stockQty: 48 },
      { id: 'p11-c', label: 'Caja x24', sku: 'COM-003-24', priceUsd: 13, stockStatus: 'available', stockQty: 4 }
    ]
  },
  {
    id: 'p12', sku: 'COM-004', name: 'Samba fresa', slug: 'samba-fresa',
    categoryId: 'comestibles', brandId: '',
    description: 'Barquilla rellena sabor fresa cubierta de chocolate. Ideal para toppers comestibles.',
    image: '', badges: [], active: true, featured: false, order: 12,
    variants: [
      { id: 'p12-u', label: 'Unidad', sku: 'COM-004-U', priceUsd: 0.7, stockStatus: 'available', stockQty: 36 },
      { id: 'p12-c', label: 'Caja x24', sku: 'COM-004-24', priceUsd: 15.5, stockStatus: 'low', stockQty: 2 }
    ]
  },
  {
    id: 'p13', sku: 'COM-005', name: 'KitKat', slug: 'kitkat',
    categoryId: 'comestibles', brandId: '',
    description: 'Barras de chocolate para bordear tortas tipo KitKat cake.',
    image: '', badges: [], active: true, featured: false, order: 13,
    variants: [
      { id: 'p13-u', label: 'Unidad', sku: 'COM-005-U', priceUsd: 1.1, stockStatus: 'available', stockQty: 30 },
      { id: 'p13-c', label: 'Display x24', sku: 'COM-005-24', priceUsd: 24, stockStatus: 'out', stockQty: 0 }
    ]
  },
  {
    id: 'p14', sku: 'COM-006', name: 'Ping Pong', slug: 'ping-pong',
    categoryId: 'comestibles', brandId: '',
    description: 'Bombón de chocolate con maní para decorar tortas y cupcakes.',
    image: '', badges: [], active: true, featured: false, order: 14,
    variants: [
      { id: 'p14-u', label: 'Unidad', sku: 'COM-006-U', priceUsd: 0.35, stockStatus: 'available', stockQty: 100 },
      { id: 'p14-b', label: 'Bolsa x20', sku: 'COM-006-20', priceUsd: 6.5, stockStatus: 'available', stockQty: 8 }
    ]
  },
  {
    id: 'p15', sku: 'CHO-002', name: 'Chispas de chocolate', slug: 'chispas-chocolate',
    categoryId: 'chocolates-coberturas', brandId: 'cacao-real',
    description: 'Chispas que mantienen la forma al hornear. Para galletas, muffins y brownies.',
    image: '', badges: [], active: true, featured: false, order: 15,
    variants: [
      { id: 'p15-250', label: '250 g', sku: 'CHO-002-250', priceUsd: 3.4, stockStatus: 'available', stockQty: 20 },
      { id: 'p15-500', label: '500 g', sku: 'CHO-002-500', priceUsd: 6.4, stockStatus: 'available', stockQty: 12 },
      { id: 'p15-1k', label: '1 kg', sku: 'CHO-002-1K', priceUsd: 12.2, stockStatus: 'low', stockQty: 3 }
    ]
  },
  {
    id: 'p16', sku: 'CAJ-001', name: 'Caja para torta con visor', slug: 'caja-torta-visor',
    categoryId: 'cajas-domos', brandId: '',
    description: 'Caja blanca de cartón con ventana transparente para presentar tus tortas.',
    image: '', badges: ['wholesale'], active: true, featured: true, order: 16,
    variants: [
      { id: 'p16-20', label: '20 x 20 cm', sku: 'CAJ-001-20', priceUsd: 0.9, stockStatus: 'available', stockQty: 50 },
      { id: 'p16-25', label: '25 x 25 cm', sku: 'CAJ-001-25', priceUsd: 1.2, stockStatus: 'available', stockQty: 50 },
      { id: 'p16-30', label: '30 x 30 cm', sku: 'CAJ-001-30', priceUsd: 1.6, stockStatus: 'low', stockQty: 6 }
    ]
  },
  {
    id: 'p17', sku: 'CAJ-002', name: 'Domo plástico para torta', slug: 'domo-plastico-torta',
    categoryId: 'cajas-domos', brandId: '',
    description: 'Domo transparente con base. Protege la decoración durante la entrega.',
    image: '', badges: [], active: true, featured: false, order: 17,
    variants: [
      { id: 'p17-p', label: 'Pequeño', sku: 'CAJ-002-P', priceUsd: 1.5, stockStatus: 'available', stockQty: 20 },
      { id: 'p17-m', label: 'Mediano', sku: 'CAJ-002-M', priceUsd: 2.2, stockStatus: 'available', stockQty: 15 },
      { id: 'p17-g', label: 'Grande', sku: 'CAJ-002-G', priceUsd: 3, stockStatus: 'out', stockQty: 0 }
    ]
  },
  {
    id: 'p18', sku: 'CAJ-003', name: 'Base de cartón dorada', slug: 'base-carton-dorada',
    categoryId: 'cajas-domos', brandId: '',
    description: 'Base redonda rígida para tortas, acabado dorado.',
    image: '', badges: [], active: true, featured: false, order: 18,
    variants: [
      { id: 'p18-20', label: '20 cm', sku: 'CAJ-003-20', priceUsd: 0.5, stockStatus: 'available', stockQty: 60 },
      { id: 'p18-25', label: '25 cm', sku: 'CAJ-003-25', priceUsd: 0.7, stockStatus: 'available', stockQty: 40 },
      { id: 'p18-30', label: '30 cm', sku: 'CAJ-003-30', priceUsd: 0.9, stockStatus: 'available', stockQty: 30 }
    ]
  },
  {
    id: 'p19', sku: 'DEC-003', name: 'Topper "Feliz cumpleaños"', slug: 'topper-feliz-cumpleanos',
    categoryId: 'toppers-decoracion', brandId: '',
    description: 'Topper acrílico para tortas. Pregunta por toppers personalizados.',
    image: '', badges: ['new'], active: true, featured: true, order: 19,
    variants: [
      { id: 'p19-dor', label: 'Dorado', sku: 'DEC-003-DOR', priceUsd: 1.8, stockStatus: 'available', stockQty: 15 },
      { id: 'p19-pla', label: 'Plateado', sku: 'DEC-003-PLA', priceUsd: 1.8, stockStatus: 'available', stockQty: 10 },
      { id: 'p19-ros', label: 'Rosa', sku: 'DEC-003-ROS', priceUsd: 1.8, stockStatus: 'low', stockQty: 3 }
    ]
  },
  {
    id: 'p20', sku: 'UTE-003', name: 'Set de boquillas', slug: 'set-boquillas',
    categoryId: 'utensilios', brandId: '',
    description: 'Boquillas de acero inoxidable para decorar con crema y merengue.',
    image: '', badges: ['sale'], active: true, featured: false, order: 20,
    variants: [
      { id: 'p20-6', label: 'Set x6', sku: 'UTE-003-6', priceUsd: 3.5, stockStatus: 'available', stockQty: 10 },
      { id: 'p20-12', label: 'Set x12', sku: 'UTE-003-12', priceUsd: 6.2, stockStatus: 'available', stockQty: 6 }
    ]
  }
];

window.INITIAL_ORDERS = [];
window.INITIAL_CONFIG_OVERRIDES = {};
