/* ==========================================================================
   El Punto Repostero PZO · Capa de datos (window.PRStore)
   --------------------------------------------------------------------------
   - Modo 'local' (por defecto): localStorage con prefijo pr_pzo_ y
     sincronización instantánea entre pestañas (evento storage +
     BroadcastChannel 'pr_pzo_sync'). Reemplaza el SSE del antiguo server.js.
   - Modo 'supabase' (opcional): lee el catálogo vía REST de Supabase y
     guarda pedidos en las tablas de supabase-schema.sql. Si la URL/clave
     están vacías o falla la red, todo sigue funcionando en local.
   ========================================================================== */
(function () {
  'use strict';

  var U = window.PRUtils;
  var BASE_CONFIG = window.SITE_CONFIG || {};
  var PREFIX = (BASE_CONFIG.storage && BASE_CONFIG.storage.prefix) || 'pr_pzo_';
  var CATALOG_KEYS = ['products', 'categories', 'brands', 'banners', 'config_overrides'];
  var ORDER_STATUSES = [
    { id: 'pendiente', label: 'Pendiente' },
    { id: 'aceptado', label: 'Aceptado' },
    { id: 'aceptado_con_condiciones', label: 'Aceptado con condiciones' },
    { id: 'rechazado', label: 'Rechazado' }
  ];

  function normalizeOrderStatus(st) {
    if (st === 'aceptado' || st === 'aceptado_con_condiciones' || st === 'rechazado' || st === 'pendiente') return st;
    if (st === 'cancelado') return 'rechazado';
    if (st === 'confirmado' || st === 'preparando' || st === 'listo' || st === 'entregado') return 'aceptado';
    return 'pendiente';
  }
  function sortOrdersFifo(list) {
    return (list || []).slice().sort(function (a, b) {
      return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
    });
  }

  /* ---------------- Acceso seguro a localStorage ---------------- */
  var memoryFallback = {};
  function lsAvailable() {
    try { var k = PREFIX + '__t'; localStorage.setItem(k, '1'); localStorage.removeItem(k); return true; } catch (e) { return false; }
  }
  var HAS_LS = lsAvailable();

  function rawGet(key) {
    try { return HAS_LS ? localStorage.getItem(PREFIX + key) : (memoryFallback[key] || null); } catch (e) { return null; }
  }
  function rawSet(key, value) {
    try {
      if (HAS_LS) localStorage.setItem(PREFIX + key, value); else memoryFallback[key] = value;
      return true;
    } catch (e) {
      var err = new Error('No hay espacio suficiente en el almacenamiento del navegador. Usa fotos en ./assets/ en lugar de subirlas.');
      err.code = 'QUOTA';
      throw err;
    }
  }
  function rawRemove(key) { try { if (HAS_LS) localStorage.removeItem(PREFIX + key); else delete memoryFallback[key]; } catch (e) { /* nada */ } }
  function getJSON(key, fallback) {
    var v = rawGet(key);
    if (v == null) return fallback;
    try { return JSON.parse(v); } catch (e) { return fallback; }
  }
  function setJSON(key, value) { return rawSet(key, JSON.stringify(value)); }

  /* ---------------- Estado en memoria ---------------- */
  var state = { products: [], categories: [], brands: [], banners: [], orders: [], configOverrides: {} };
  var listeners = [];
  var channel = null;
  var publishedUpdate = null; // { exportedAt } cuando hay versión publicada más nueva y hay cambios locales
  var supabaseStatus = { active: false, ok: null, message: 'Desactivado' };

  function initialData() {
    return {
      products: U.clone(window.INITIAL_CATALOG || []),
      categories: U.clone(window.INITIAL_CATEGORIES || []),
      brands: U.clone(window.INITIAL_BRANDS || []),
      banners: U.clone(window.INITIAL_BANNERS || []),
      orders: U.clone(window.INITIAL_ORDERS || []),
      configOverrides: U.clone(window.INITIAL_CONFIG_OVERRIDES || {})
    };
  }
  function publishedAt() { return (window.CATALOG_META && window.CATALOG_META.exportedAt) || '1970-01-01T00:00:00.000Z'; }

  function readLocalIntoState() {
    var init = initialData();
    state.products = (getJSON('products', init.products) || []).map(function (p) {
      var imgs = U.productImages(p);
      p.images = imgs;
      p.image = imgs[0] || '';
      return p;
    });
    state.categories = getJSON('categories', init.categories);
    state.brands = getJSON('brands', init.brands);
    state.banners = getJSON('banners', init.banners);
    state.orders = sortOrdersFifo((getJSON('orders', init.orders) || []).map(function (o) {
      o.status = normalizeOrderStatus(o.status);
      return o;
    }));
    state.configOverrides = getJSON('config_overrides', init.configOverrides);
  }

  function writeCatalogFromInitial() {
    var init = initialData();
    setJSON('products', init.products);
    setJSON('categories', init.categories);
    setJSON('brands', init.brands);
    setJSON('banners', init.banners);
    setJSON('config_overrides', init.configOverrides);
    rawSet('base_exported_at', publishedAt());
  }

  /**
   * Decide qué datos usar al arrancar:
   * - Sin datos guardados → se siembran desde catalog-data.js.
   * - catalog-data.js más nuevo que lo guardado y SIN cambios pendientes → se actualiza solo.
   * - catalog-data.js más nuevo pero CON cambios pendientes → se avisa en el panel.
   */
  function reconcileWithPublished() {
    var hasData = rawGet('products') != null;
    var base = rawGet('base_exported_at');
    var newer = !base || new Date(publishedAt()).getTime() > new Date(base).getTime();
    publishedUpdate = null;
    if (!hasData) { writeCatalogFromInitial(); return; }
    if (newer) {
      if (!isDirty()) writeCatalogFromInitial();
      else publishedUpdate = { exportedAt: publishedAt() };
    }
  }

  /* ---------------- Configuración efectiva ---------------- */
  function getConfig() {
    return U.deepMerge(BASE_CONFIG, state.configOverrides || {});
  }

  /* ---------------- Eventos y sincronización entre pestañas ---------------- */
  function emit(evt) {
    listeners.slice().forEach(function (fn) { try { fn(evt); } catch (e) { console.error(e); } });
  }
  function on(fn) { listeners.push(fn); return function () { listeners = listeners.filter(function (f) { return f !== fn; }); }; }

  function broadcast(keys) {
    try { if (channel) channel.postMessage({ keys: keys, at: Date.now() }); } catch (e) { /* file:// puede no soportarlo */ }
  }
  var remoteTimer = null, pendingKeys = {};
  function handleRemote(keys) {
    (keys || []).forEach(function (k) { pendingKeys[k] = true; });
    clearTimeout(remoteTimer);
    remoteTimer = setTimeout(function () {
      var ks = Object.keys(pendingKeys); pendingKeys = {};
      readLocalIntoState();
      emit({ type: 'sync', keys: ks, remote: true });
    }, 60);
  }
  function setupSync() {
    try {
      if ('BroadcastChannel' in window) {
        channel = new BroadcastChannel('pr_pzo_sync');
        channel.onmessage = function (e) { handleRemote((e.data && e.data.keys) || CATALOG_KEYS); };
      }
    } catch (e) { channel = null; }
    window.addEventListener('storage', function (e) {
      if (!e.key || e.key.indexOf(PREFIX) !== 0) return;
      var k = e.key.slice(PREFIX.length);
      if (k === 'cart') { emit({ type: 'cart', keys: ['cart'], remote: true }); return; }
      if (k === 'bcv_cache') { emit({ type: 'bcv', keys: ['bcv_cache'], remote: true }); return; }
      handleRemote([k]);
    });
  }

  /* ---------------- Dirty state (cambios sin publicar) ---------------- */
  function isDirty() { return rawGet('dirty') === '1'; }
  function setDirty(v) {
    if (v) rawSet('dirty', '1'); else rawRemove('dirty');
    emit({ type: 'dirty', keys: ['dirty'] });
    broadcast(['dirty']);
  }
  /** Tras subir catalog-data.js a GitHub: limpia el aviso y fija la versión base. */
  function markPublished(exportedAt) {
    rawSet('base_exported_at', exportedAt || new Date().toISOString());
    setDirty(false);
  }

  /* ---------------- Guardado genérico ---------------- */
  function saveKey(stateKey, storageKey, list, opts) {
    opts = opts || {};
    state[stateKey] = U.clone(list);
    setJSON(storageKey, state[stateKey]);
    if (opts.dirty !== false) rawSet('dirty', '1');
    emit({ type: 'data', keys: [storageKey] });
    broadcast([storageKey, 'dirty']);
    if (supabase.isActive() && opts.remote !== false && supabase.hasSession()) {
      return supabase.pushKey(storageKey).then(function () {
        rawRemove('dirty');
        emit({ type: 'dirty', keys: ['dirty'] });
        broadcast(['dirty']);
        return { ok: true, remote: true };
      }, function (e) {
        supabaseStatus = { active: true, ok: false, message: e.message };
        throw e;
      });
    }
    return Promise.resolve({ ok: true });
  }
  function saveProducts(list) { return saveKey('products', 'products', list); }
  function saveCategories(list) { return saveKey('categories', 'categories', list); }
  function saveBrands(list) { return saveKey('brands', 'brands', list); }
  function saveBanners(list) { return saveKey('banners', 'banners', list); }
  function saveConfigOverrides(obj) { return saveKey('configOverrides', 'config_overrides', obj || {}); }
  /** Mezcla un cambio parcial de configuración con los overrides existentes. */
  function patchConfig(partial) { return saveConfigOverrides(U.deepMerge(state.configOverrides || {}, partial)); }

  /* ---------------- Pedidos en tiempo real (Cola FIFO: más antiguo arriba) ---------------- */
  function saveOrders(list) {
    state.orders = sortOrdersFifo((list || []).map(function (o) {
      var copy = U.clone(o);
      copy.status = normalizeOrderStatus(copy.status);
      return copy;
    }));
    setJSON('orders', state.orders);
    emit({ type: 'orders', keys: ['orders'] });
    broadcast(['orders']);
    return Promise.resolve({ ok: true });
  }
  function addOrder(order) {
    var o = U.clone(order);
    o.id = o.id || newUuid();
    o.code = o.code || U.orderCode();
    o.createdAt = o.createdAt || new Date().toISOString();
    o.updatedAt = o.updatedAt || o.createdAt;
    o.status = normalizeOrderStatus(o.status || 'pendiente');
    o.rejectReason = String(o.rejectReason || '');
    o.adminNote = String(o.adminNote || '');
    o.acceptedPolicies = o.acceptedPolicies !== false;

    var list = getJSON('orders', state.orders || []);
    list.push(o); // FIFO: nuevos al final
    var p = saveOrders(list);
    if (supabase.isActive()) {
      return supabase.insertOrder(o).then(function () {
        o._remoteSaved = true;
        return o;
      }, function (err) {
        o._remoteSaved = false;
        o._remoteError = (err && (err.detail || err.message)) || 'Error al registrar en Supabase';
        return o;
      });
    }
    return p.then(function () { return o; });
  }
  function updateOrder(id, patch) {
    var list = getJSON('orders', state.orders || []);
    var found = null;
    var cleanPatch = U.clone(patch || {});
    if (cleanPatch.status) cleanPatch.status = normalizeOrderStatus(cleanPatch.status);
    list.forEach(function (o) {
      if (o.id === id) {
        Object.assign(o, cleanPatch, { updatedAt: new Date().toISOString() });
        found = o;
      }
    });
    if (!found) return Promise.reject(new Error('Pedido no encontrado'));
    return saveOrders(list).then(function () {
      if (supabase.isActive() && supabase.hasSession()) {
        return supabase.updateOrder(id, cleanPatch).then(function () { return found; });
      }
      return found;
    });
  }
  function updateOrderStatus(id, status, extra) {
    var patch = Object.assign({ status: status }, extra || {});
    return updateOrder(id, patch);
  }
  function deleteOrder(id) {
    return saveOrders(getJSON('orders', state.orders || []).filter(function (o) { return o.id !== id; })).then(function () {
      if (supabase.isActive() && supabase.hasSession()) {
        return supabase.deleteOrder(id).catch(function () {});
      }
    });
  }
  function newUuid() {
    try { if (window.crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (e) { /* file:// sin contexto seguro */ }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }

  /* ---------------- Carrito y valores sueltos ---------------- */
  function getCart() { return getJSON('cart', []); }
  function saveCart(items) { setJSON('cart', items || []); }
  function get(key, fallback) { return getJSON(key, fallback); }
  function set(key, value) { return setJSON(key, value); }
  function remove(key) { rawRemove(key); }

  /* ---------------- Exportación / importación ---------------- */
  function sortByOrder(list) { return (list || []).slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0); }); }

  /** Genera el contenido de js/catalog-data.js con los datos actuales. */
  function exportCatalogDataJs(opts) {
    opts = opts || {};
    var exportedAt = opts.exportedAt || new Date().toISOString();
    var j = function (v) { return JSON.stringify(v, null, 2); };
    var out = [
      '/* ==========================================================================',
      '   El Punto Repostero PZO · Datos del catálogo',
      '   Archivo generado por el panel de administración (admin/index.html).',
      '   Reemplaza ./js/catalog-data.js con este archivo y súbelo a GitHub para',
      '   que todos tus clientes vean los cambios.',
      '   Generado: ' + exportedAt,
      '   ========================================================================== */',
      'window.CATALOG_META = ' + j({ schemaVersion: 1, app: 'punto-repostero-pzo', exportedAt: exportedAt }) + ';',
      '',
      'window.INITIAL_CATEGORIES = ' + j(sortByOrder(state.categories)) + ';',
      '',
      'window.INITIAL_BRANDS = ' + j(sortByOrder(state.brands)) + ';',
      '',
      'window.INITIAL_BANNERS = ' + j(sortByOrder(state.banners)) + ';',
      '',
      'window.INITIAL_CATALOG = ' + j(sortByOrder(state.products)) + ';',
      '',
      '/* Por privacidad, los pedidos de clientes no se publican en este archivo. */',
      'window.INITIAL_ORDERS = ' + j(opts.includeOrders ? state.orders : []) + ';',
      '',
      'window.INITIAL_CONFIG_OVERRIDES = ' + j(state.configOverrides || {}) + ';',
      ''
    ];
    return { code: out.join('\n'), exportedAt: exportedAt };
  }

  function exportBackupJson() {
    return JSON.stringify({
      app: 'punto-repostero-pzo', schemaVersion: 1, type: 'backup', exportedAt: new Date().toISOString(),
      data: {
        products: state.products, categories: state.categories, brands: state.brands,
        banners: state.banners, orders: state.orders, configOverrides: state.configOverrides
      }
    }, null, 2);
  }

  /** Valida y aplica un respaldo. mode: 'replace' | 'merge' (por id). */
  function importBackupJson(text, mode) {
    var parsed;
    try { parsed = typeof text === 'string' ? JSON.parse(text) : text; } catch (e) { return Promise.reject(new Error('El archivo no es un JSON válido.')); }
    var d = parsed && (parsed.data || parsed);
    if (!d || !Array.isArray(d.products) || !Array.isArray(d.categories)) return Promise.reject(new Error('El respaldo no tiene el formato esperado (faltan productos o categorías).'));
    var bad = d.products.filter(function (p) { return !p || !p.id || !p.name || !Array.isArray(p.variants); });
    if (bad.length) return Promise.reject(new Error(bad.length + ' producto(s) del respaldo no tienen id, nombre o variantes.'));
    function mergeById(cur, inc) {
      var map = {}; (cur || []).forEach(function (x) { map[x.id] = x; });
      (inc || []).forEach(function (x) { if (x && x.id) map[x.id] = x; });
      return Object.keys(map).map(function (k) { return map[k]; });
    }
    var m = mode === 'merge';
    var next = {
      products: m ? mergeById(state.products, d.products) : d.products,
      categories: m ? mergeById(state.categories, d.categories) : d.categories,
      brands: m ? mergeById(state.brands, d.brands || []) : (d.brands || []),
      banners: m ? mergeById(state.banners, d.banners || []) : (d.banners || []),
      orders: m ? mergeById(state.orders, d.orders || []) : (d.orders || []),
      configOverrides: m ? U.deepMerge(state.configOverrides, d.configOverrides || {}) : (d.configOverrides || {})
    };
    setJSON('products', next.products); setJSON('categories', next.categories); setJSON('brands', next.brands);
    setJSON('banners', next.banners); setJSON('orders', next.orders); setJSON('config_overrides', next.configOverrides);
    rawSet('dirty', '1');
    readLocalIntoState();
    emit({ type: 'data', keys: CATALOG_KEYS.concat(['orders']) });
    broadcast(CATALOG_KEYS.concat(['orders', 'dirty']));
    return Promise.resolve({ ok: true, counts: { products: next.products.length, categories: next.categories.length } });
  }

  /** Vuelve a los datos de js/catalog-data.js (los pedidos se conservan si keepOrders). */
  function resetToDefaults(opts) {
    opts = opts || {};
    writeCatalogFromInitial();
    if (!opts.keepOrders) setJSON('orders', U.clone(window.INITIAL_ORDERS || []));
    rawRemove('dirty');
    publishedUpdate = null;
    readLocalIntoState();
    emit({ type: 'data', keys: CATALOG_KEYS.concat(['orders', 'dirty']) });
    broadcast(CATALOG_KEYS.concat(['orders', 'dirty']));
    return Promise.resolve({ ok: true });
  }
  /** Carga la versión publicada más nueva de catalog-data.js descartando cambios locales. */
  function applyPublished() { return resetToDefaults({ keepOrders: true }); }

  function getStorageUsageBytes() {
    var total = 0;
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(PREFIX) === 0) total += (k.length + (localStorage.getItem(k) || '').length) * 2;
      }
    } catch (e) { /* nada */ }
    return total;
  }

  /* ======================================================================
     Adaptador Supabase (REST, sin compilar nada). Se activa con:
     storage.mode = 'supabase' + supabase.enabled = true + url + anonKey.
     ====================================================================== */
  var supabase = (function () {
    var SESSION_KEY = 'sb_session';
    var memSession = null;
    var remoteEmpty = false;
    function cfg() { return getConfig(); }
    function isActive() {
      var c = cfg();
      return !!(c.storage && c.storage.mode === 'supabase' && c.supabase && c.supabase.enabled && c.supabase.url && c.supabase.anonKey);
    }
    function baseUrl() { return String(cfg().supabase.url).replace(/\/+$/, ''); }
    function session() {
      if (memSession) return memSession;
      try { return JSON.parse(sessionStorage.getItem(PREFIX + SESSION_KEY) || 'null'); } catch (e) { return null; }
    }
    function hasSession() { var s = session(); return !!(s && s.access_token && (!s.expires_at || s.expires_at * 1000 > Date.now())); }
    function headers(extra) {
      var c = cfg(), s = session(), key = String(c.supabase.anonKey || '').trim();
      var h = { apikey: key, 'Content-Type': 'application/json' };
      if (hasSession()) {
        h.Authorization = 'Bearer ' + s.access_token;
      } else if (key && key.indexOf('sb_publishable_') !== 0) {
        h.Authorization = 'Bearer ' + key;
      }
      Object.keys(extra || {}).forEach(function (k) { h[k] = extra[k]; });
      return h;
    }
    function req(path, options) {
      options = options || {};
      var ctrl = ('AbortController' in window) ? new AbortController() : null;
      var t = ctrl ? setTimeout(function () { ctrl.abort(); }, options.timeout || 10000) : null;
      var bodyPayload = options.rawBody !== undefined ? options.rawBody : (options.body ? JSON.stringify(options.body) : undefined);
      return fetch(baseUrl() + path, {
        method: options.method || 'GET', headers: headers(options.headers), body: bodyPayload,
        signal: ctrl ? ctrl.signal : undefined
      }).then(function (r) {
        if (t) clearTimeout(t);
        if (!r.ok) {
          return r.text().then(function (txt) {
            var detail = txt.slice(0, 180);
            try { var j = JSON.parse(txt); detail = j.error_description || j.msg || j.message || detail; } catch (e) { /* texto plano */ }
            var err = new Error('Supabase ' + r.status + ': ' + detail);
            err.status = r.status;
            err.detail = detail;
            throw err;
          });
        }
        return r.status === 204 ? null : r.text().then(function (txt) { return txt ? JSON.parse(txt) : null; });
      });
    }

    // --- Mapeo snake_case (SQL) <-> camelCase (app) ---
    function catFromRow(r) { return { id: r.id, name: r.name, slug: r.slug, icon: r.icon, description: r.description || '', order: r.sort_order || 0, active: r.active !== false }; }
    function catToRow(c) { return { id: c.id, name: c.name, slug: c.slug, icon: c.icon || 'tag', description: c.description || '', sort_order: c.order || 0, active: c.active !== false }; }
    function brandFromRow(r) { return { id: r.id, name: r.name, logo: r.logo || '', url: r.url || '', order: r.sort_order || 0, active: r.active !== false }; }
    function brandToRow(b) { return { id: b.id, name: b.name, logo: b.logo || '', url: b.url || '', sort_order: b.order || 0, active: b.active !== false }; }
    function bannerFromRow(r) { return { id: r.id, kicker: r.kicker || '', title: r.title || '', subtitle: r.subtitle || '', ctaLabel: r.cta_label || '', ctaHref: r.cta_href || '', imageDesktop: r.image_desktop || '', imageMobile: r.image_mobile || '', order: r.sort_order || 0, active: r.active !== false }; }
    function bannerToRow(b) { return { id: b.id, kicker: b.kicker || '', title: b.title || '', subtitle: b.subtitle || '', cta_label: b.ctaLabel || '', cta_href: b.ctaHref || '', image_desktop: b.imageDesktop || '', image_mobile: b.imageMobile || '', sort_order: b.order || 0, active: b.active !== false }; }
    function productFromRow(r) {
      var imgs = [];
      if (Array.isArray(r.imagenes) && r.imagenes.length) {
        imgs = r.imagenes.filter(Boolean).slice(0, 3);
      } else if (r.image) {
        imgs = [r.image];
      }
      return {
        id: r.id, sku: r.sku || '', name: r.name, slug: r.slug || '', categoryId: r.category_id || '', brandId: r.brand_id || '',
        description: r.description || '', image: imgs[0] || '', images: imgs, badges: r.badges || [], active: r.active !== false, featured: !!r.featured, order: r.sort_order || 0,
        variants: (r.product_variants || []).sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); }).map(function (v) {
          return { id: v.id, label: v.label, sku: v.sku || '', priceUsd: Number(v.price_usd) || 0, stockStatus: v.stock_status || 'available', stockQty: v.stock_qty == null ? null : Number(v.stock_qty) };
        })
      };
    }
    function productToRow(p, includeImagenes) {
      var imgs = U.productImages(p);
      var row = {
        id: p.id, sku: p.sku || '', name: p.name, slug: p.slug || U.slugify(p.name),
        category_id: p.categoryId || null, brand_id: p.brandId || null, description: p.description || '',
        image: imgs[0] || '', badges: p.badges || [], active: p.active !== false, featured: !!p.featured, sort_order: p.order || 0
      };
      if (includeImagenes !== false) row.imagenes = imgs;
      return row;
    }
    function variantRows(p) {
      return (p.variants || []).map(function (v, i) {
        return { id: v.id, product_id: p.id, label: v.label, sku: v.sku || '', price_usd: U.round2(v.priceUsd), stock_status: v.stockStatus || 'available', stock_qty: v.stockQty == null ? null : v.stockQty, sort_order: i };
      });
    }

    function loadRemote() {
      return Promise.all([
        req('/rest/v1/categories?select=*'),
        req('/rest/v1/brands?select=*'),
        req('/rest/v1/banners?select=*'),
        req('/rest/v1/products?select=*,product_variants(*)'),
        req('/rest/v1/site_settings?select=key,value&key=eq.config_overrides')
      ]).then(function (res) {
        var data = {
          categories: (res[0] || []).map(catFromRow), brands: (res[1] || []).map(brandFromRow),
          banners: (res[2] || []).map(bannerFromRow), products: (res[3] || []).map(productFromRow),
          configOverrides: (res[4] && res[4][0] && res[4][0].value) || null
        };
        remoteEmpty = data.products.length === 0 && data.categories.length === 0;
        supabaseStatus = {
          active: true,
          ok: true,
          message: remoteEmpty ? 'Conectado · Base de datos vacía (sube el catálogo inicial)' : ('Conectado · ' + data.products.length + ' productos')
        };
        return data;
      });
    }
    function upsert(table, rows, conflictCol) {
      if (!rows.length) return Promise.resolve();
      return req('/rest/v1/' + table + '?on_conflict=' + (conflictCol || 'id'), { method: 'POST', body: rows, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
    }
    function deleteMissing(table, ids) {
      if (!ids || !ids.length) return Promise.resolve();
      var list = ids.map(function (i) { return '"' + String(i).replace(/"/g, '') + '"'; }).join(',');
      return req('/rest/v1/' + table + '?id=not.in.(' + list + ')', { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    }
    function pushKey(key) {
      var ids = function (l) { return l.map(function (x) { return x.id; }); };
      if (key === 'categories') return upsert('categories', state.categories.map(catToRow)).then(function () { return deleteMissing('categories', ids(state.categories)); });
      if (key === 'brands') return upsert('brands', state.brands.map(brandToRow)).then(function () { return deleteMissing('brands', ids(state.brands)); });
      if (key === 'banners') return upsert('banners', state.banners.map(bannerToRow)).then(function () { return deleteMissing('banners', ids(state.banners)); });
      if (key === 'config_overrides') return upsert('site_settings', [{ key: 'config_overrides', value: state.configOverrides, is_public: true }], 'key');
      if (key === 'products') {
        var vrows = []; state.products.forEach(function (p) { vrows = vrows.concat(variantRows(p)); });
        return upsert('products', state.products.map(function (p) { return productToRow(p, true); }))
          .catch(function (err) {
            // Compatibilidad si aún no se ejecutó ALTER TABLE products ADD COLUMN imagenes
            if (/imagenes|PGRST204/i.test((err && err.message) || '')) {
              return upsert('products', state.products.map(function (p) { return productToRow(p, false); }));
            }
            throw err;
          })
          .then(function () { return upsert('product_variants', vrows); })
          .then(function () { return deleteMissing('product_variants', ids(vrows)); })
          .then(function () { return deleteMissing('products', ids(state.products)); });
      }
      return Promise.resolve();
    }
    function pushAll() {
      return pushKey('categories').then(function () { return pushKey('brands'); }).then(function () { return pushKey('banners'); })
        .then(function () { return pushKey('products'); }).then(function () { return pushKey('config_overrides'); })
        .then(function () {
          remoteEmpty = false;
          rawRemove('dirty');
          supabaseStatus = { active: true, ok: true, message: 'Conectado · ' + state.products.length + ' productos' };
          emit({ type: 'dirty', keys: ['dirty'] });
        });
    }
    function pedidoFromRow(r) {
      return {
        id: r.id,
        code: r.codigo_pedido || r.code || '',
        status: normalizeOrderStatus(r.estado || r.status),
        createdAt: r.created_at,
        updatedAt: r.updated_at || r.created_at,
        source: r.origen || r.source || 'web',
        customer: { name: r.cliente_nombre || r.customer_name || '', phone: r.cliente_telefono || r.customer_phone || '' },
        delivery: { mode: r.entrega_modo || r.delivery_mode || 'pickup', zone: r.entrega_zona || r.delivery_zone || '' },
        paymentMethod: r.metodo_pago || r.payment_method || '',
        notes: r.notas_cliente || r.notes || '',
        totalUsd: Number(r.total_usd) || 0,
        bcvRate: (r.tasa_bcv != null ? Number(r.tasa_bcv) : (r.bcv_rate != null ? Number(r.bcv_rate) : null)),
        bcvSource: r.bcv_source || '',
        totalBs: r.total_bs == null ? null : Number(r.total_bs),
        rejectReason: r.motivo_rechazo || '',
        adminNote: r.nota_admin || '',
        acceptedPolicies: r.acepto_politicas !== false,
        items: Array.isArray(r.items) ? r.items : []
      };
    }

    function insertOrder(o) {
      var row = {
        id: o.id,
        codigo_pedido: o.code,
        cliente_nombre: (o.customer && o.customer.name) || '',
        cliente_telefono: (o.customer && o.customer.phone) || '',
        items: o.items || [],
        total_usd: U.round2(o.totalUsd),
        total_bs: o.totalBs == null ? null : U.round2(o.totalBs),
        tasa_bcv: o.bcvRate == null ? null : o.bcvRate,
        estado: normalizeOrderStatus(o.status || 'pendiente'),
        motivo_rechazo: o.rejectReason || '',
        nota_admin: o.adminNote || '',
        acepto_politicas: o.acceptedPolicies !== false,
        entrega_modo: (o.delivery && o.delivery.mode) || 'pickup',
        entrega_zona: (o.delivery && o.delivery.zone) || '',
        metodo_pago: o.paymentMethod || '',
        notas_cliente: o.notes || '',
        origen: o.source || 'web',
        created_at: o.createdAt
      };
      return req('/rest/v1/pedidos', { method: 'POST', body: row, headers: { Prefer: 'return=minimal' } });
    }
    function fetchOrders() {
      // Orden FIFO estricto: más antiguo arriba, nuevos abajo
      return req('/rest/v1/pedidos?select=*&order=created_at.asc&limit=500').then(function (rows) {
        return sortOrdersFifo((rows || []).map(pedidoFromRow));
      });
    }
    function fetchOrderByCode(code) {
      if (!code) return Promise.resolve(null);
      return req('/rest/v1/pedidos?codigo_pedido=eq.' + encodeURIComponent(code) + '&select=*&limit=1').then(function (rows) {
        return (rows && rows[0]) ? pedidoFromRow(rows[0]) : null;
      });
    }
    function updateOrder(id, patch) {
      var body = {};
      if (patch.status) body.estado = normalizeOrderStatus(patch.status);
      if (patch.rejectReason !== undefined) body.motivo_rechazo = String(patch.rejectReason || '');
      if (patch.adminNote !== undefined) body.nota_admin = String(patch.adminNote || '');
      return req('/rest/v1/pedidos?id=eq.' + encodeURIComponent(id), { method: 'PATCH', body: body, headers: { Prefer: 'return=minimal' } });
    }
    function updateOrderStatus(id, status) { return updateOrder(id, { status: status }); }
    function deleteOrder(id) {
      return req('/rest/v1/pedidos?id=eq.' + encodeURIComponent(id), { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    }

    /* ---------- Supabase Realtime (WebSocket + respaldo periódico) ---------- */
    var rtClient = null;
    function getRealtimeClient() {
      if (!isActive() || !window.supabase || typeof window.supabase.createClient !== 'function') return null;
      if (!rtClient) {
        var c = cfg();
        rtClient = window.supabase.createClient(baseUrl(), String(c.supabase.anonKey || '').trim(), {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
        });
      }
      if (hasSession() && rtClient.realtime && typeof rtClient.realtime.setAuth === 'function') {
        rtClient.realtime.setAuth(session().access_token);
      }
      return rtClient;
    }

    function subscribeCustomerOrder(code, onUpdate) {
      var stopped = false, lastSig = '';
      var ch = null, pollId = null;

      function deliver(ord) {
        if (stopped || !ord) return;
        var sig = [ord.status, ord.rejectReason, ord.adminNote].join('|');
        if (sig === lastSig) return;
        lastSig = sig;
        try { onUpdate(ord); } catch (e) { console.error(e); }
      }

      var client = getRealtimeClient();
      if (client) {
        try {
          ch = client.channel('pedido-cliente-' + code + '-' + Date.now())
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'pedidos', filter: 'codigo_pedido=eq.' + code }, function (payload) {
              if (payload && payload.new) deliver(pedidoFromRow(payload.new));
            })
            .subscribe();
        } catch (e) { ch = null; }
      }

      // Respaldo de consulta periódica cada 4 s por si la red móvil corta WebSockets
      pollId = setInterval(function () {
        if (stopped) return;
        fetchOrderByCode(code).then(function (ord) { if (ord) deliver(ord); }, function () {});
      }, 4000);

      return function unsubscribe() {
        stopped = true;
        clearInterval(pollId);
        if (ch && client) { try { client.removeChannel(ch); } catch (e) {} }
      };
    }

    function subscribeAdminOrders(handlers) {
      handlers = handlers || {};
      var stopped = false, ch = null, pollId = null;
      var knownIds = {};
      (state.orders || []).forEach(function (o) { knownIds[o.id] = o.status + '|' + (o.updatedAt || ''); });

      function syncList(rows, notifyNew) {
        if (stopped || !Array.isArray(rows)) return;
        var newOnes = [];
        rows.forEach(function (o) {
          var sig = o.status + '|' + (o.updatedAt || '');
          if (notifyNew && !knownIds[o.id] && o.status === 'pendiente') newOnes.push(o);
          knownIds[o.id] = sig;
        });
        saveOrders(rows);
        if (newOnes.length && handlers.onNewOrder) {
          newOnes.forEach(function (o) { handlers.onNewOrder(o); });
        }
        if (handlers.onSync) handlers.onSync(rows);
      }

      var client = getRealtimeClient();
      if (client) {
        try {
          ch = client.channel('pedidos-admin-' + Date.now())
            .on('postgres_changes', { event: '*', schema: 'public', table: 'pedidos' }, function (payload) {
              if (stopped) return;
              if (payload && payload.eventType === 'INSERT' && payload.new) {
                var ord = pedidoFromRow(payload.new);
                var exists = !!knownIds[ord.id];
                knownIds[ord.id] = ord.status + '|' + (ord.updatedAt || '');
                var list = (state.orders || []).filter(function (x) { return x.id !== ord.id; });
                list.push(ord);
                saveOrders(list);
                if (!exists && ord.status === 'pendiente' && handlers.onNewOrder) handlers.onNewOrder(ord);
                if (handlers.onSync) handlers.onSync(state.orders);
              } else {
                fetchOrders().then(function (rows) { syncList(rows, true); }, function () {});
              }
            })
            .subscribe();
        } catch (e) { ch = null; }
      }

      // Sincronización de respaldo cada 6 s (evita perder pedidos en reconexiones)
      pollId = setInterval(function () {
        if (stopped || !hasSession()) return;
        fetchOrders().then(function (rows) { syncList(rows, true); }, function () {});
      }, 6000);

      return function unsubscribe() {
        stopped = true;
        clearInterval(pollId);
        if (ch && client) { try { client.removeChannel(ch); } catch (e) {} }
      };
    }
    function bucketName() { return (cfg().storage && cfg().storage.bucket) || 'catalogo'; }
    function dataUrlToBlob(dataUrl, mime) {
      var parts = String(dataUrl || '').split(',');
      var bin = atob(parts[1] || '');
      var arr = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return new Blob([arr], { type: mime });
    }
    function processImageFile(file, opts) {
      opts = opts || {};
      var maxSide = opts.maxSide || 1000;
      var keepPng = !!opts.keepTransparency && /png|webp/i.test(file.type || '');
      var quality = opts.quality || 0.82;
      return new Promise(function (resolve, reject) {
        if (!file || !/^image\//i.test(file.type || '')) return reject(new Error('Selecciona una imagen válida (JPG, PNG o WebP).'));
        if (file.size > 20 * 1024 * 1024) return reject(new Error('Imagen demasiado pesada (máximo 20 MB).'));
        var reader = new FileReader();
        reader.onerror = function () { reject(new Error('No se pudo leer la imagen.')); };
        reader.onload = function () {
          var img = new Image();
          img.onerror = function () { reject(new Error('No se pudo abrir la imagen.')); };
          img.onload = function () {
            var w = img.naturalWidth || maxSide, h = img.naturalHeight || maxSide;
            if (w > maxSide || h > maxSide) {
              if (w >= h) { h = Math.round(h * (maxSide / w)); w = maxSide; }
              else { w = Math.round(w * (maxSide / h)); h = maxSide; }
            }
            var canvas = document.createElement('canvas');
            canvas.width = w; canvas.height = h;
            var ctx = canvas.getContext('2d');
            if (!keepPng) { ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, w, h); }
            ctx.drawImage(img, 0, 0, w, h);
            var mime = keepPng ? 'image/png' : 'image/webp';
            var dataUrl = canvas.toDataURL(mime, quality);
            if (mime === 'image/webp' && dataUrl.indexOf('data:image/webp') !== 0) {
              mime = 'image/jpeg';
              dataUrl = canvas.toDataURL(mime, quality);
            }
            var ext = mime === 'image/png' ? 'png' : (mime === 'image/webp' ? 'webp' : 'jpg');
            resolve({ dataUrl: dataUrl, blob: dataUrlToBlob(dataUrl, mime), mime: mime, ext: ext, kb: Math.round((dataUrl.length * 0.75) / 1024) });
          };
          img.src = reader.result;
        };
        reader.readAsDataURL(file);
      });
    }
    /** Sube una imagen al bucket público "catalogo" en Supabase Storage; si no hay sesión/bucket cae a WebP comprimido. */
    function uploadImage(file, folder, opts) {
      opts = opts || {};
      return processImageFile(file, opts).then(function (img) {
        if (!isActive() || !hasSession()) return { url: img.dataUrl, cloud: false, kb: img.kb };
        var bucket = bucketName();
        var cleanFolder = String(folder || 'productos').replace(/[^a-z0-9_-]/gi, '');
        var filePath = cleanFolder + '/' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8) + '.' + img.ext;
        return req('/storage/v1/object/' + encodeURIComponent(bucket) + '/' + filePath, {
          method: 'POST',
          rawBody: img.blob,
          headers: { 'Content-Type': img.mime, 'x-upsert': 'true', 'cache-control': '31536000' },
          timeout: 25000
        }).then(function () {
          return { url: baseUrl() + '/storage/v1/object/public/' + encodeURIComponent(bucket) + '/' + filePath, cloud: true, kb: img.kb };
        }, function () {
          return processImageFile(file, { maxSide: 680, quality: 0.72, keepTransparency: opts.keepTransparency }).then(function (c) {
            return { url: c.dataUrl, cloud: false, kb: c.kb };
          });
        });
      });
    }

    function signIn(email, password, persist) {
      return req('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: email, password: password } }).then(function (s) {
        var obj = {
          access_token: s.access_token,
          expires_at: s.expires_at,
          email: (s.user && s.user.email) || email,
          user_id: (s.user && s.user.id) || ''
        };
        memSession = obj;
        try {
          if (persist !== false) sessionStorage.setItem(PREFIX + SESSION_KEY, JSON.stringify(obj));
          else sessionStorage.removeItem(PREFIX + SESSION_KEY);
        } catch (e) { /* nada */ }
        return obj;
      });
    }
    function verifyAdmin() {
      if (!hasSession()) return Promise.resolve({ isAdmin: false, tableMissing: false });
      return req('/rest/v1/admin_users?select=user_id,email&limit=1').then(function (rows) {
        return { isAdmin: Array.isArray(rows) && rows.length > 0, tableMissing: false };
      }, function (e) {
        var missing = /PGRST205|404/i.test((e && e.message) || '');
        return { isAdmin: false, tableMissing: missing, error: e.message };
      });
    }
    function signOut() {
      memSession = null;
      try { sessionStorage.removeItem(PREFIX + SESSION_KEY); } catch (e) { /* nada */ }
    }
    function testConnection() {
      return req('/auth/v1/settings').then(function () {
        return req('/rest/v1/categories?select=id&limit=1').then(function () {
          supabaseStatus = { active: isActive(), ok: true, message: 'Conectado y tablas listas' };
          return supabaseStatus;
        }, function (e) {
          var missing = /PGRST205|404/i.test((e && e.message) || '');
          supabaseStatus = {
            active: isActive(),
            ok: false,
            message: missing ? 'Clave válida · Falta ejecutar supabase-schema.sql en el SQL Editor' : e.message
          };
          throw new Error(supabaseStatus.message);
        });
      }, function (e) {
        supabaseStatus = { active: isActive(), ok: false, message: e.message };
        throw e;
      });
    }
    return {
      isActive: isActive, hasSession: hasSession, isRemoteEmpty: function () { return remoteEmpty; },
      loadRemote: loadRemote, pushKey: pushKey, pushAll: pushAll,
      insertOrder: insertOrder, fetchOrders: fetchOrders, fetchOrderByCode: fetchOrderByCode,
      updateOrder: updateOrder, updateOrderStatus: updateOrderStatus, deleteOrder: deleteOrder,
      subscribeCustomerOrder: subscribeCustomerOrder, subscribeAdminOrders: subscribeAdminOrders,
      uploadImage: uploadImage,
      signIn: signIn, verifyAdmin: verifyAdmin, signOut: signOut, testConnection: testConnection, session: session
    };
  })();

  /* ---------------- Carga inicial ---------------- */
  var readyPromise = null;
  function loadAll() {
    if (readyPromise) return readyPromise;
    reconcileWithPublished();
    readLocalIntoState();
    setupSync();
    if (supabase.isActive()) {
      readyPromise = supabase.loadRemote().then(function (data) {
        ['products', 'categories', 'brands', 'banners'].forEach(function (k) { if (data[k] && data[k].length) { state[k] = data[k]; setJSON(k, data[k]); } });
        if (data.configOverrides) { state.configOverrides = data.configOverrides; setJSON('config_overrides', data.configOverrides); }
        return state;
      }, function (e) {
        var missing = /PGRST205|404/i.test((e && e.message) || '');
        supabaseStatus = {
          active: true,
          ok: false,
          message: missing
            ? 'Conectado a Supabase · Falta ejecutar supabase-schema.sql (usando datos locales mientras tanto)'
            : 'Sin conexión con Supabase, usando datos locales (' + e.message + ')'
        };
        return state;
      });
    } else {
      readyPromise = Promise.resolve(state);
    }
    return readyPromise;
  }

  window.PRStore = {
    PREFIX: PREFIX, ORDER_STATUSES: ORDER_STATUSES, hasLocalStorage: HAS_LS,
    state: state,
    loadAll: loadAll, getConfig: getConfig, on: on,
    saveProducts: saveProducts, saveCategories: saveCategories, saveBrands: saveBrands, saveBanners: saveBanners,
    saveConfigOverrides: saveConfigOverrides, patchConfig: patchConfig,
    addOrder: addOrder, updateOrder: updateOrder, updateOrderStatus: updateOrderStatus, deleteOrder: deleteOrder, saveOrders: saveOrders,
    getCart: getCart, saveCart: saveCart, get: get, set: set, remove: remove,
    isDirty: isDirty, setDirty: setDirty, markPublished: markPublished,
    getPublishedUpdate: function () { return publishedUpdate; }, applyPublished: applyPublished,
    exportCatalogDataJs: exportCatalogDataJs, exportBackupJson: exportBackupJson, importBackupJson: importBackupJson,
    resetToDefaults: resetToDefaults, getStorageUsageBytes: getStorageUsageBytes,
    supabase: supabase, getSupabaseStatus: function () { return supabaseStatus; },
    reload: function () { readLocalIntoState(); emit({ type: 'sync', keys: CATALOG_KEYS, remote: false }); }
  };
})();
