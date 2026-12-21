/* ==========================================================================
   El Punto Repostero · Capa de datos en tiempo real (window.PRStore)
   Sincronización en la nube + respaldo en caché local + subida de imágenes
   + alertas en vivo de nuevos pedidos.
   ========================================================================== */
(function () {
  'use strict';

  var U = window.PRUtils;
  var BASE_CONFIG = window.SITE_CONFIG || {};
  var PREFIX = (BASE_CONFIG.storage && BASE_CONFIG.storage.prefix) || 'pr_pzo_';
  var CATALOG_KEYS = ['products', 'categories', 'brands', 'banners', 'config_overrides'];
  var ORDER_STATUSES = [
    { id: 'nuevo', label: 'Nuevo' },
    { id: 'confirmado', label: 'Confirmado' },
    { id: 'preparando', label: 'Preparando' },
    { id: 'listo', label: 'Listo / En camino' },
    { id: 'entregado', label: 'Entregado' },
    { id: 'cancelado', label: 'Cancelado' }
  ];

  /* ---------------- Caché local silenciosa ---------------- */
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
      memoryFallback[key] = value;
      return false;
    }
  }
  function rawRemove(key) {
    try { if (HAS_LS) localStorage.removeItem(PREFIX + key); else delete memoryFallback[key]; } catch (e) { /* noop */ }
  }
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

  function readLocalIntoState() {
    var init = initialData();
    state.products = getJSON('products', init.products);
    state.categories = getJSON('categories', init.categories);
    state.brands = getJSON('brands', init.brands);
    state.banners = getJSON('banners', init.banners);
    state.orders = getJSON('orders', init.orders);
    state.configOverrides = getJSON('config_overrides', init.configOverrides);
  }

  function getConfig() {
    return U.deepMerge(BASE_CONFIG, state.configOverrides || {});
  }

  /* ---------------- Eventos y sincronización entre pestañas ---------------- */
  function emit(evt) {
    listeners.slice().forEach(function (fn) { try { fn(evt); } catch (e) { console.error(e); } });
  }
  function on(fn) {
    listeners.push(fn);
    return function () { listeners = listeners.filter(function (f) { return f !== fn; }); };
  }

  function broadcast(keys) {
    try { if (channel) channel.postMessage({ keys: keys, at: Date.now() }); } catch (e) { /* noop */ }
  }

  var remoteTimer = null, pendingKeys = {};
  function handleTabSync(keys) {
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
        channel.onmessage = function (e) { handleTabSync((e.data && e.data.keys) || CATALOG_KEYS); };
      }
    } catch (e) { channel = null; }
    window.addEventListener('storage', function (e) {
      if (!e.key || e.key.indexOf(PREFIX) !== 0) return;
      var k = e.key.slice(PREFIX.length);
      if (k === 'cart') { emit({ type: 'cart', keys: ['cart'], remote: true }); return; }
      if (k === 'bcv_cache') { emit({ type: 'bcv', keys: ['bcv_cache'], remote: true }); return; }
      handleTabSync([k]);
    });
  }

  function newUuid() {
    try { if (window.crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (e) { /* noop */ }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }

  /* ======================================================================
     Servicio en la nube (REST + Storage + Auth con auto-renovación + Realtime)
     ====================================================================== */
  var cloud = (function () {
    var SESSION_KEY = 'cloud_session';
    var memSession = null;
    var remoteCounts = { products: 0, categories: 0, brands: 0, banners: 0 };
    var refreshInflight = null;

    function cfg() { return getConfig(); }
    function isActive() {
      var c = cfg();
      return !!(c.supabase && c.supabase.enabled && c.supabase.url && c.supabase.anonKey);
    }
    function baseUrl() { return String(cfg().supabase.url).replace(/\/+$/, ''); }
    function bucketName() { return (cfg().storage && cfg().storage.bucket) || 'catalogo'; }

    function readStoredSession() {
      if (memSession) return memSession;
      var raw = null;
      try { raw = localStorage.getItem(PREFIX + SESSION_KEY) || sessionStorage.getItem(PREFIX + SESSION_KEY); } catch (e) { raw = null; }
      if (!raw) return null;
      try {
        memSession = JSON.parse(raw);
        return memSession;
      } catch (e) { return null; }
    }

    function writeStoredSession(obj, persist) {
      memSession = obj;
      try {
        var json = JSON.stringify(obj);
        if (persist !== false) {
          localStorage.setItem(PREFIX + SESSION_KEY, json);
          sessionStorage.removeItem(PREFIX + SESSION_KEY);
        } else {
          sessionStorage.setItem(PREFIX + SESSION_KEY, json);
          localStorage.removeItem(PREFIX + SESSION_KEY);
        }
      } catch (e) { /* noop */ }
    }

    function clearStoredSession() {
      memSession = null;
      try {
        localStorage.removeItem(PREFIX + SESSION_KEY);
        sessionStorage.removeItem(PREFIX + SESSION_KEY);
      } catch (e) { /* noop */ }
    }

    function session() { return readStoredSession(); }

    function isTokenValid(s) {
      if (!s || !s.access_token) return false;
      if (!s.expires_at) return true;
      return (s.expires_at * 1000) > (Date.now() + 30000);
    }

    function hasSession() {
      var s = readStoredSession();
      return !!(s && (isTokenValid(s) || s.refresh_token));
    }

    function refreshSession() {
      var s = readStoredSession();
      if (!s || !s.refresh_token) return Promise.reject(new Error('Sesión expirada'));
      if (refreshInflight) return refreshInflight;
      var key = String(cfg().supabase.anonKey || '').trim();
      refreshInflight = fetch(baseUrl() + '/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        headers: { apikey: key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: s.refresh_token })
      }).then(function (r) {
        if (!r.ok) {
          clearStoredSession();
          throw new Error('Tu sesión venció. Ingresa tu contraseña nuevamente.');
        }
        return r.json();
      }).then(function (data) {
        var persisted = false;
        try { persisted = !!localStorage.getItem(PREFIX + SESSION_KEY); } catch (e) { /* noop */ }
        var next = {
          access_token: data.access_token,
          refresh_token: data.refresh_token || s.refresh_token,
          expires_at: data.expires_at || Math.floor(Date.now() / 1000) + (data.expires_in || 3600),
          email: (data.user && data.user.email) || s.email,
          user_id: (data.user && data.user.id) || s.user_id
        };
        writeStoredSession(next, persisted);
        refreshInflight = null;
        return next;
      }, function (err) {
        refreshInflight = null;
        throw err;
      });
      return refreshInflight;
    }

    function ensureFreshToken() {
      var s = readStoredSession();
      if (!s) return Promise.resolve(null);
      if (isTokenValid(s)) return Promise.resolve(s);
      if (s.refresh_token) return refreshSession().catch(function () { return null; });
      return Promise.resolve(null);
    }

    function buildHeaders(extra, activeSession, omitContentType) {
      var c = cfg(), key = String(c.supabase.anonKey || '').trim();
      var h = { apikey: key };
      if (!omitContentType) h['Content-Type'] = 'application/json';
      if (activeSession && activeSession.access_token) {
        h.Authorization = 'Bearer ' + activeSession.access_token;
      } else if (key && key.indexOf('sb_publishable_') !== 0) {
        h.Authorization = 'Bearer ' + key;
      }
      Object.keys(extra || {}).forEach(function (k) { h[k] = extra[k]; });
      return h;
    }

    function req(path, options) {
      options = options || {};
      var needToken = options.auth !== false && hasSession();
      var prep = needToken ? ensureFreshToken() : Promise.resolve(null);
      return prep.then(function (activeSession) {
        var ctrl = ('AbortController' in window) ? new AbortController() : null;
        var t = ctrl ? setTimeout(function () { ctrl.abort(); }, options.timeout || 12000) : null;
        var isRaw = options.rawBody != null;
        return fetch(baseUrl() + path, {
          method: options.method || 'GET',
          headers: buildHeaders(options.headers, activeSession, isRaw),
          body: isRaw ? options.rawBody : (options.body ? JSON.stringify(options.body) : undefined),
          signal: ctrl ? ctrl.signal : undefined
        }).then(function (r) {
          if (t) clearTimeout(t);
          if (!r.ok) {
            return r.text().then(function (txt) {
              var detail = txt.slice(0, 180);
              try { var j = JSON.parse(txt); detail = j.error_description || j.msg || j.message || detail; } catch (e) { /* noop */ }
              var err = new Error(detail || 'Error de conexión');
              err.status = r.status;
              err.detail = detail;
              throw err;
            });
          }
          if (r.status === 204) return null;
          return r.text().then(function (txt) {
            if (!txt) return null;
            try { return JSON.parse(txt); } catch (e) { return txt; }
          });
        });
      });
    }

    // --- Mapeo de tablas ---
    function catFromRow(r) { return { id: r.id, name: r.name, slug: r.slug, icon: r.icon, description: r.description || '', order: r.sort_order || 0, active: r.active !== false }; }
    function catToRow(c) { return { id: c.id, name: c.name, slug: c.slug, icon: c.icon || 'tag', description: c.description || '', sort_order: c.order || 0, active: c.active !== false }; }
    function brandFromRow(r) { return { id: r.id, name: r.name, logo: r.logo || '', url: r.url || '', order: r.sort_order || 0, active: r.active !== false }; }
    function brandToRow(b) { return { id: b.id, name: b.name, logo: b.logo || '', url: b.url || '', sort_order: b.order || 0, active: b.active !== false }; }
    function bannerFromRow(r) { return { id: r.id, kicker: r.kicker || '', title: r.title || '', subtitle: r.subtitle || '', ctaLabel: r.cta_label || '', ctaHref: r.cta_href || '', imageDesktop: r.image_desktop || '', imageMobile: r.image_mobile || '', order: r.sort_order || 0, active: r.active !== false }; }
    function bannerToRow(b) { return { id: b.id, kicker: b.kicker || '', title: b.title || '', subtitle: b.subtitle || '', cta_label: b.ctaLabel || '', cta_href: b.ctaHref || '', image_desktop: b.imageDesktop || '', image_mobile: b.imageMobile || b.imageDesktop || '', sort_order: b.order || 0, active: b.active !== false }; }
    function productFromRow(r) {
      return {
        id: r.id, sku: r.sku || '', name: r.name, slug: r.slug || '', categoryId: r.category_id || '', brandId: r.brand_id || '',
        description: r.description || '', image: r.image || '', badges: r.badges || [], active: r.active !== false, featured: !!r.featured, order: r.sort_order || 0,
        variants: (r.product_variants || []).sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); }).map(function (v) {
          return { id: v.id, label: v.label, sku: v.sku || '', priceUsd: Number(v.price_usd) || 0, stockStatus: v.stock_status || 'available', stockQty: v.stock_qty == null ? null : Number(v.stock_qty) };
        })
      };
    }
    function productToRow(p) {
      return { id: p.id, sku: p.sku || '', name: p.name, slug: p.slug || U.slugify(p.name), category_id: p.categoryId || null, brand_id: p.brandId || null, description: p.description || '', image: p.image || '', badges: p.badges || [], active: p.active !== false, featured: !!p.featured, sort_order: p.order || 0 };
    }
    function variantRows(p) {
      return (p.variants || []).map(function (v, i) {
        return { id: v.id, product_id: p.id, label: v.label, sku: v.sku || '', price_usd: U.round2(v.priceUsd), stock_status: v.stockStatus || 'available', stock_qty: v.stockQty == null ? null : v.stockQty, sort_order: i };
      });
    }
    function orderFromRow(r) {
      return {
        id: r.id, code: r.code, status: r.status, createdAt: r.created_at, source: r.source,
        customer: { name: r.customer_name, phone: r.customer_phone },
        delivery: { mode: r.delivery_mode, zone: r.delivery_zone },
        paymentMethod: r.payment_method, notes: r.notes,
        totalUsd: Number(r.total_usd) || 0,
        bcvRate: r.bcv_rate == null ? null : Number(r.bcv_rate),
        bcvSource: r.bcv_source,
        totalBs: r.total_bs == null ? null : Number(r.total_bs),
        items: (r.order_items || []).map(function (i) {
          return { productId: i.product_id, variantId: i.variant_id, name: i.name, variantLabel: i.variant_label, sku: i.sku, qty: i.qty, priceUsd: Number(i.price_usd) || 0 };
        })
      };
    }

    function loadRemote() {
      return Promise.all([
        req('/rest/v1/categories?select=*&order=sort_order.asc'),
        req('/rest/v1/brands?select=*&order=sort_order.asc'),
        req('/rest/v1/banners?select=*&order=sort_order.asc'),
        req('/rest/v1/products?select=*,product_variants(*)&order=sort_order.asc'),
        req('/rest/v1/site_settings?select=key,value&key=eq.config_overrides')
      ]).then(function (res) {
        var data = {
          categories: (res[0] || []).map(catFromRow),
          brands: (res[1] || []).map(brandFromRow),
          banners: (res[2] || []).map(bannerFromRow),
          products: (res[3] || []).map(productFromRow),
          configOverrides: (res[4] && res[4][0] && res[4][0].value) || null
        };
        remoteCounts = {
          products: data.products.length,
          categories: data.categories.length,
          brands: data.brands.length,
          banners: data.banners.length
        };
        return data;
      });
    }

    function upsert(table, rows, conflictCol) {
      if (!rows.length) return Promise.resolve();
      return req('/rest/v1/' + table + '?on_conflict=' + (conflictCol || 'id'), {
        method: 'POST', body: rows, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }
      });
    }
    function deleteMissing(table, ids) {
      if (!ids || !ids.length) {
        return req('/rest/v1/' + table + '?id=not.is.null', { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      }
      var list = ids.map(function (i) { return '"' + String(i).replace(/"/g, '') + '"'; }).join(',');
      return req('/rest/v1/' + table + '?id=not.in.(' + list + ')', { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    }

    function pushKey(key) {
      var ids = function (l) { return l.map(function (x) { return x.id; }); };
      if (key === 'categories') {
        return upsert('categories', state.categories.map(catToRow))
          .then(function () { return deleteMissing('categories', ids(state.categories)); })
          .then(function () { remoteCounts.categories = state.categories.length; });
      }
      if (key === 'brands') {
        return upsert('brands', state.brands.map(brandToRow))
          .then(function () { return deleteMissing('brands', ids(state.brands)); })
          .then(function () { remoteCounts.brands = state.brands.length; });
      }
      if (key === 'banners') {
        return upsert('banners', state.banners.map(bannerToRow))
          .then(function () { return deleteMissing('banners', ids(state.banners)); })
          .then(function () { remoteCounts.banners = state.banners.length; });
      }
      if (key === 'config_overrides') {
        return upsert('site_settings', [{ key: 'config_overrides', value: state.configOverrides, is_public: true }], 'key');
      }
      if (key === 'products') {
        // Asegura que categorías y marcas existan primero para evitar errores de referencia
        var pre = Promise.resolve();
        if (remoteCounts.categories === 0 && state.categories.length) {
          pre = pre.then(function () { return upsert('categories', state.categories.map(catToRow)); })
                   .then(function () { remoteCounts.categories = state.categories.length; });
        }
        if (remoteCounts.brands === 0 && state.brands.length) {
          pre = pre.then(function () { return upsert('brands', state.brands.map(brandToRow)); })
                   .then(function () { remoteCounts.brands = state.brands.length; });
        }
        var vrows = [];
        state.products.forEach(function (p) { vrows = vrows.concat(variantRows(p)); });
        return pre
          .then(function () { return upsert('products', state.products.map(productToRow)); })
          .then(function () { return upsert('product_variants', vrows); })
          .then(function () { return deleteMissing('product_variants', ids(vrows)); })
          .then(function () { return deleteMissing('products', ids(state.products)); })
          .then(function () { remoteCounts.products = state.products.length; });
      }
      return Promise.resolve();
    }

    function pushAll() {
      return pushKey('categories')
        .then(function () { return pushKey('brands'); })
        .then(function () { return pushKey('banners'); })
        .then(function () { return pushKey('products'); })
        .then(function () { return pushKey('config_overrides'); });
    }

    function insertOrder(o) {
      var row = {
        id: o.id, code: o.code, status: o.status,
        customer_name: (o.customer && o.customer.name) || '',
        customer_phone: (o.customer && o.customer.phone) || '',
        delivery_mode: (o.delivery && o.delivery.mode) || 'pickup',
        delivery_zone: (o.delivery && o.delivery.zone) || '',
        payment_method: o.paymentMethod || '',
        notes: o.notes || '',
        total_usd: o.totalUsd,
        bcv_rate: o.bcvRate || null,
        bcv_source: o.bcvSource || '',
        total_bs: o.totalBs || null,
        source: o.source || 'web',
        created_at: o.createdAt
      };
      var items = (o.items || []).map(function (it) {
        return {
          order_id: o.id, product_id: it.productId, variant_id: it.variantId,
          name: it.name, variant_label: it.variantLabel || '', sku: it.sku || '',
          qty: it.qty, price_usd: it.priceUsd
        };
      });
      return req('/rest/v1/orders', { method: 'POST', body: row, headers: { Prefer: 'return=minimal' } })
        .then(function () {
          return items.length
            ? req('/rest/v1/order_items', { method: 'POST', body: items, headers: { Prefer: 'return=minimal' } })
            : null;
        });
    }

    function fetchOrders() {
      return req('/rest/v1/orders?select=*,order_items(*)&order=created_at.desc&limit=500')
        .then(function (rows) { return (rows || []).map(orderFromRow); });
    }

    function updateOrderStatus(id, status) {
      return req('/rest/v1/orders?id=eq.' + encodeURIComponent(id), {
        method: 'PATCH', body: { status: status }, headers: { Prefer: 'return=minimal' }
      });
    }

    function deleteOrderRemote(id) {
      return req('/rest/v1/orders?id=eq.' + encodeURIComponent(id), {
        method: 'DELETE', headers: { Prefer: 'return=minimal' }
      });
    }

    /* ---- Subida de imágenes en tiempo real a la nube (con compresión automática) ---- */
    function processImage(file, opts) {
      opts = opts || {};
      var maxSide = opts.maxSide || 1000;
      var keepPng = !!opts.keepTransparency && /png|webp/i.test(file.type || '');
      var quality = opts.quality || 0.82;

      return new Promise(function (resolve, reject) {
        if (!file || !/^image\//i.test(file.type || '')) {
          return reject(new Error('Elige una foto válida (JPG, PNG o WebP).'));
        }
        if (file.size > 20 * 1024 * 1024) {
          return reject(new Error('La foto es demasiado pesada (máximo 20 MB).'));
        }
        var reader = new FileReader();
        reader.onerror = function () { reject(new Error('No se pudo leer la imagen seleccionada.')); };
        reader.onload = function () {
          var img = new Image();
          img.onerror = function () { reject(new Error('No se pudo abrir esa foto. Prueba con otra.')); };
          img.onload = function () {
            var w = img.naturalWidth || maxSide, h = img.naturalHeight || maxSide;
            if (w > maxSide || h > maxSide) {
              if (w >= h) { h = Math.round(h * (maxSide / w)); w = maxSide; }
              else { w = Math.round(w * (maxSide / h)); h = maxSide; }
            }
            var canvas = document.createElement('canvas');
            canvas.width = w; canvas.height = h;
            var ctx = canvas.getContext('2d');
            if (!keepPng) {
              ctx.fillStyle = '#FFFFFF';
              ctx.fillRect(0, 0, w, h);
            }
            ctx.drawImage(img, 0, 0, w, h);

            var mime = keepPng ? 'image/png' : 'image/webp';
            var dataUrl = canvas.toDataURL(mime, quality);
            if (mime === 'image/webp' && dataUrl.indexOf('data:image/webp') !== 0) {
              mime = 'image/jpeg';
              dataUrl = canvas.toDataURL(mime, quality);
            }
            var ext = mime === 'image/png' ? 'png' : (mime === 'image/webp' ? 'webp' : 'jpg');

            function finishWithBlob(blob) {
              resolve({ blob: blob, dataUrl: dataUrl, mime: mime, ext: ext, width: w, height: h });
            }
            if (canvas.toBlob) {
              canvas.toBlob(function (b) {
                if (b) finishWithBlob(b);
                else finishWithBlob(dataUrlToBlob(dataUrl, mime));
              }, mime, quality);
            } else {
              finishWithBlob(dataUrlToBlob(dataUrl, mime));
            }
          };
          img.src = reader.result;
        };
        reader.readAsDataURL(file);
      });
    }

    function dataUrlToBlob(dataUrl, mime) {
      var parts = dataUrl.split(',');
      var bin = atob(parts[1] || '');
      var arr = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return new Blob([arr], { type: mime });
    }

    function uploadImage(file, folder, opts) {
      opts = opts || {};
      return processImage(file, opts).then(function (img) {
        if (!isActive() || !hasSession()) {
          return { url: img.dataUrl, cloud: false };
        }
        var bucket = bucketName();
        var cleanFolder = String(folder || 'productos').replace(/[^a-z0-9_-]/gi, '');
        var filePath = cleanFolder + '/' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8) + '.' + img.ext;
        return req('/storage/v1/object/' + encodeURIComponent(bucket) + '/' + filePath, {
          method: 'POST',
          rawBody: img.blob,
          headers: { 'Content-Type': img.mime, 'x-upsert': 'true', 'cache-control': '31536000' },
          timeout: 25000
        }).then(function () {
          var pubUrl = baseUrl() + '/storage/v1/object/public/' + encodeURIComponent(bucket) + '/' + filePath;
          return { url: pubUrl, cloud: true };
        }, function () {
          // Respaldo compacto si el almacenamiento de archivos aún no se ha activado en la nube
          return processImage(file, { maxSide: 680, quality: 0.72, keepTransparency: opts.keepTransparency }).then(function (compact) {
            return { url: compact.dataUrl, cloud: false };
          });
        });
      });
    }

    /* ---- Auth ---- */
    function signIn(email, password, persist) {
      return req('/auth/v1/token?grant_type=password', {
        method: 'POST', auth: false, body: { email: email, password: password }
      }).then(function (s) {
        var obj = {
          access_token: s.access_token,
          refresh_token: s.refresh_token || '',
          expires_at: s.expires_at || Math.floor(Date.now() / 1000) + (s.expires_in || 3600),
          email: (s.user && s.user.email) || email,
          user_id: (s.user && s.user.id) || ''
        };
        writeStoredSession(obj, persist !== false);
        return obj;
      });
    }

    function updatePassword(newPassword) {
      return req('/auth/v1/user', {
        method: 'PUT', body: { password: newPassword }
      });
    }

    function verifyAdmin() {
      if (!hasSession()) return Promise.resolve({ isAdmin: false });
      return req('/rest/v1/admin_users?select=user_id,email&limit=1').then(function (rows) {
        return { isAdmin: Array.isArray(rows) && rows.length > 0 };
      }, function () {
        return { isAdmin: false };
      });
    }

    function signOut() { clearStoredSession(); }

    /* ---- Monitor en vivo de pedidos nuevos (WebSocket + respaldo cada 15s) ---- */
    var watcher = null;
    function startOrderWatcher(onNewOrders) {
      stopOrderWatcher();
      if (!isActive() || !hasSession()) return;

      var seenIds = {};
      (state.orders || []).forEach(function (o) { if (o && o.id) seenIds[o.id] = true; });
      var initialized = (state.orders || []).length > 0;
      var ws = null;
      var hbTimer = null;
      var pollTimer = null;
      var closed = false;

      function syncOrdersNow(notifyIfNew) {
        if (closed || !hasSession()) return Promise.resolve();
        return fetchOrders().then(function (ords) {
          var fresh = [];
          (ords || []).forEach(function (o) {
            if (!seenIds[o.id]) {
              seenIds[o.id] = true;
              if (initialized && notifyIfNew) fresh.push(o);
            }
          });
          initialized = true;
          saveOrders(ords || []);
          if (fresh.length && typeof onNewOrders === 'function') {
            onNewOrders(fresh);
          }
        }, function () { /* sin red momentánea */ });
      }

      function connectWs() {
        if (closed || !('WebSocket' in window)) return;
        ensureFreshToken().then(function (s) {
          if (closed || !s || !s.access_token) return;
          try {
            var key = String(cfg().supabase.anonKey || '').trim();
            var wsUrl = baseUrl().replace(/^http/i, 'ws') + '/realtime/v1/websocket?apikey=' + encodeURIComponent(key) + '&vsn=1.0.0';
            ws = new WebSocket(wsUrl);
            var ref = 1;
            ws.onopen = function () {
              if (closed) { try { ws.close(); } catch (e) { /* noop */ } return; }
              ws.send(JSON.stringify({
                topic: 'realtime:public:orders',
                event: 'phx_join',
                payload: {
                  config: {
                    broadcast: { self: false },
                    presence: { key: '' },
                    postgres_changes: [{ event: 'INSERT', schema: 'public', table: 'orders' }]
                  },
                  access_token: s.access_token
                },
                ref: String(ref++)
              }));
              clearInterval(hbTimer);
              hbTimer = setInterval(function () {
                if (ws && ws.readyState === 1) {
                  ws.send(JSON.stringify({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(ref++) }));
                }
              }, 25000);
            };
            ws.onmessage = function (ev) {
              try {
                var msg = JSON.parse(ev.data);
                if (msg && msg.event === 'postgres_changes') {
                  setTimeout(function () { syncOrdersNow(true); }, 650);
                }
              } catch (e) { /* noop */ }
            };
            ws.onclose = function () {
              clearInterval(hbTimer);
              if (!closed) setTimeout(connectWs, 12000);
            };
          } catch (e) { /* el respaldo por consulta periódica sigue activo */ }
        });
      }

      syncOrdersNow(false).then(function () {
        connectWs();
      });

      pollTimer = setInterval(function () {
        if (!document.hidden) syncOrdersNow(true);
      }, 15000);

      var onVis = function () { if (!document.hidden) syncOrdersNow(true); };
      document.addEventListener('visibilitychange', onVis);

      watcher = {
        stop: function () {
          closed = true;
          clearInterval(hbTimer);
          clearInterval(pollTimer);
          document.removeEventListener('visibilitychange', onVis);
          try { if (ws) ws.close(); } catch (e) { /* noop */ }
        },
        checkNow: function () { return syncOrdersNow(true); }
      };
    }

    function stopOrderWatcher() {
      if (watcher) { watcher.stop(); watcher = null; }
    }

    return {
      isActive: isActive,
      hasSession: hasSession,
      session: session,
      isRemoteEmpty: function () { return remoteCounts.products === 0 && remoteCounts.categories === 0; },
      loadRemote: loadRemote,
      pushKey: pushKey,
      pushAll: pushAll,
      insertOrder: insertOrder,
      fetchOrders: fetchOrders,
      updateOrderStatus: updateOrderStatus,
      deleteOrderRemote: deleteOrderRemote,
      uploadImage: uploadImage,
      signIn: signIn,
      updatePassword: updatePassword,
      verifyAdmin: verifyAdmin,
      signOut: signOut,
      startOrderWatcher: startOrderWatcher,
      stopOrderWatcher: stopOrderWatcher
    };
  })();

  /* ---------------- Guardado genérico ---------------- */
  function saveKey(stateKey, storageKey, list, opts) {
    opts = opts || {};
    state[stateKey] = U.clone(list);
    setJSON(storageKey, state[stateKey]);
    emit({ type: 'data', keys: [storageKey] });
    broadcast([storageKey]);
    if (cloud.isActive() && opts.remote !== false && cloud.hasSession()) {
      return cloud.pushKey(storageKey).then(function () {
        return { ok: true, remote: true };
      }, function (e) {
        throw new Error('No se pudo guardar en línea. Revisa tu conexión e intenta de nuevo.');
      });
    }
    return Promise.resolve({ ok: true });
  }
  function saveProducts(list) { return saveKey('products', 'products', list); }
  function saveCategories(list) { return saveKey('categories', 'categories', list); }
  function saveBrands(list) { return saveKey('brands', 'brands', list); }
  function saveBanners(list) { return saveKey('banners', 'banners', list); }
  function saveConfigOverrides(obj) { return saveKey('configOverrides', 'config_overrides', obj || {}); }
  function patchConfig(partial) { return saveConfigOverrides(U.deepMerge(state.configOverrides || {}, partial)); }

  /* ---------------- Pedidos ---------------- */
  function saveOrders(list) {
    state.orders = U.clone(list);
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
    o.status = o.status || 'nuevo';
    var list = getJSON('orders', state.orders || []);
    list.unshift(o);
    var p = saveOrders(list);
    if (cloud.isActive()) {
      return cloud.insertOrder(o).then(function () { return o; }, function () { return o; });
    }
    return p.then(function () { return o; });
  }
  function updateOrder(id, patch) {
    var list = getJSON('orders', state.orders || []);
    var found = null;
    list.forEach(function (o) {
      if (o.id === id) { Object.assign(o, patch, { updatedAt: new Date().toISOString() }); found = o; }
    });
    if (!found) return Promise.reject(new Error('Pedido no encontrado'));
    return saveOrders(list).then(function () {
      if (cloud.isActive() && cloud.hasSession() && patch.status) {
        return cloud.updateOrderStatus(id, patch.status).then(function () { return found; }, function () { return found; });
      }
      return found;
    });
  }
  function updateOrderStatus(id, status) { return updateOrder(id, { status: status }); }
  function deleteOrder(id) {
    var next = getJSON('orders', state.orders || []).filter(function (o) { return o.id !== id; });
    return saveOrders(next).then(function () {
      if (cloud.isActive() && cloud.hasSession()) {
        return cloud.deleteOrderRemote(id).catch(function () { /* noop */ });
      }
    });
  }

  /* ---------------- Carrito y valores auxiliares ---------------- */
  function getCart() { return getJSON('cart', []); }
  function saveCart(items) { setJSON('cart', items || []); }
  function get(key, fallback) { return getJSON(key, fallback); }
  function set(key, value) { return setJSON(key, value); }
  function remove(key) { rawRemove(key); }

  /* ---------------- Carga inicial y refresco en vivo ---------------- */
  var readyPromise = null;
  var lastRemoteAt = 0;

  function applyRemoteData(data) {
    ['products', 'categories', 'brands', 'banners'].forEach(function (k) {
      if (data[k] && data[k].length) {
        state[k] = data[k];
        setJSON(k, data[k]);
      }
    });
    if (data.configOverrides) {
      state.configOverrides = data.configOverrides;
      setJSON('config_overrides', data.configOverrides);
    }
    lastRemoteAt = Date.now();
  }

  function loadAll() {
    if (readyPromise) return readyPromise;
    readLocalIntoState();
    setupSync();
    if (cloud.isActive()) {
      readyPromise = cloud.loadRemote().then(function (data) {
        applyRemoteData(data);
        return state;
      }, function () {
        return state;
      });
    } else {
      readyPromise = Promise.resolve(state);
    }
    return readyPromise;
  }

  function refreshRemote() {
    if (!cloud.isActive()) return Promise.resolve(state);
    if (Date.now() - lastRemoteAt < 15000) return Promise.resolve(state);
    return cloud.loadRemote().then(function (data) {
      applyRemoteData(data);
      emit({ type: 'sync', keys: CATALOG_KEYS, remote: true });
      return state;
    }, function () { return state; });
  }

  window.PRStore = {
    PREFIX: PREFIX,
    ORDER_STATUSES: ORDER_STATUSES,
    state: state,
    loadAll: loadAll,
    refreshRemote: refreshRemote,
    getConfig: getConfig,
    on: on,
    saveProducts: saveProducts,
    saveCategories: saveCategories,
    saveBrands: saveBrands,
    saveBanners: saveBanners,
    saveConfigOverrides: saveConfigOverrides,
    patchConfig: patchConfig,
    addOrder: addOrder,
    updateOrder: updateOrder,
    updateOrderStatus: updateOrderStatus,
    deleteOrder: deleteOrder,
    saveOrders: saveOrders,
    getCart: getCart,
    saveCart: saveCart,
    get: get,
    set: set,
    remove: remove,
    cloud: cloud,
    supabase: cloud
  };
})();
