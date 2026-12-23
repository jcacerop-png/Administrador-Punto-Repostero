/* ==========================================================================
   El Punto Repostero PZO · Panel de Administración (admin/index.html)
   --------------------------------------------------------------------------
   ⚠ ADVERTENCIA DE SEGURIDAD (SITIO ESTÁTICO):
   En GitHub Pages (sin backend), cualquier clave local vive en el navegador
   y es visible inspeccionando el código fuente o DevTools. Este acceso sirve
   como barrera básica de interfaz para trabajo local. Para seguridad real
   multiusuario y protección de pedidos, activa Supabase Auth + políticas RLS
   con el archivo ./supabase-schema.sql.
   ========================================================================== */
(function () {
  'use strict';

  var U = window.PRUtils;
  var S = window.PRStore;
  var BCV = window.BCVService;

  var SESSION_KEY = S.PREFIX + 'admin_session';
  var PASS_KEY = 'admin_pass_hash';

  var TAB_TITLES = {
    dashboard: 'Resumen',
    products: 'Productos',
    categories: 'Categorías',
    brands: 'Marcas aliadas',
    banners: 'Banners del Hero y 3D',
    orders: 'Pedidos en vivo',
    assets: 'Inspector de Assets',
    settings: 'Configuración y Publicación'
  };

  var state = {
    authed: false,
    tab: 'dashboard',
    drawerOpen: false,
    sidebarOpen: false,
    modalOpen: false,
    unsubOrders: null,
    prodFilter: { q: '', cat: '', brand: '', status: '', sort: 'order' },
    orderFilter: { q: '', status: '' },
    assetReport: null,      // { items: [...], loaded, pending, scanning }
    draftProduct: null,     // borrador en el drawer de productos
    draftManualOrder: null, // borrador de pedido manual
    lastExport: null,       // { code, exportedAt }
    resetArmed: false
  };

  function $(id) { return document.getElementById(id); }
  function catalogHref() {
    var base = document.documentElement.getAttribute('data-base') || '../';
    if (base === './') {
      var pub = S.getConfig().admin && S.getConfig().admin.catalogPublicUrl;
      return pub || 'https://jcacerop-png.github.io/Catalogo-Punto-Repostero/';
    }
    return '../index.html';
  }

  /* ---------------- Autenticación (Supabase Auth + respaldo local sin claves en código) ---------------- */
  function hashPassword(str) {
    var s = 'pr_pzo_v1::' + String(str || '');
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return 'fnv1a_' + (h >>> 0).toString(16);
  }

  function isSupabaseAuthMode() {
    return S.supabase.isActive();
  }

  function checkSession() {
    if (isSupabaseAuthMode()) return S.supabase.hasSession();
    try { return sessionStorage.getItem(SESSION_KEY) === '1'; } catch (e) { return false; }
  }
  function saveLocalSession(persist) {
    state.authed = true;
    try {
      if (persist) sessionStorage.setItem(SESSION_KEY, '1');
      else sessionStorage.removeItem(SESSION_KEY);
    } catch (e) { /* nada */ }
  }
  function clearSession() {
    state.authed = false;
    S.supabase.signOut();
    try { sessionStorage.removeItem(SESSION_KEY); } catch (e) { /* nada */ }
  }

  function configureLoginScreen() {
    var sbMode = isSupabaseAuthMode();
    var emailGroup = $('login-email-group');
    var emailInput = $('login-email');
    var passLabel = $('login-pass-label');
    var notice = $('login-notice');
    if (emailGroup) emailGroup.hidden = !sbMode;
    if (emailInput) emailInput.required = sbMode;
    if (passLabel) passLabel.textContent = sbMode ? 'Contraseña' : 'Clave de acceso local';
    if (notice) {
      notice.innerHTML = sbMode
        ? '<strong>Acceso seguro con Supabase Auth:</strong> tus credenciales se validan directamente en el servidor de Supabase con políticas RLS. Ninguna clave se almacena en el código fuente.'
        : '<strong>Modo local sin servidor:</strong> configura una clave local en este navegador o activa Supabase Auth en <code>js/config.js</code> para seguridad real multiusuario.';
    }
  }

  function formatAuthError(err) {
    var msg = (err && (err.detail || err.message)) || '';
    if (/invalid login credentials/i.test(msg)) return 'Correo o contraseña incorrectos. Verifica el usuario creado en Supabase Authentication.';
    if (/email not confirmed/i.test(msg)) return 'Tu correo aún no está confirmado en Supabase (Authentication → Users).';
    if (/failed to fetch|abort/i.test(msg)) return 'No se pudo conectar con Supabase. Revisa tu conexión a internet.';
    return msg || 'No se pudo iniciar sesión. Intenta de nuevo.';
  }

  /* ---------------- Extractor y validador de Google Maps ---------------- */
  function extractMapsEmbedUrl(rawInput) {
    var raw = String(rawInput || '').trim();
    if (!raw) return { ok: false, error: 'Pega un enlace o el código <iframe> de Google Maps.' };
    var url = raw;
    if (/<iframe/i.test(raw)) {
      var m = /src\s*=\s*["']([^"']+)["']/i.exec(raw);
      if (!m) return { ok: false, error: 'No se encontró el atributo src="..." dentro del <iframe>.' };
      url = m[1].replace(/&amp;/g, '&').trim();
    }
    if (!/^https:\/\//i.test(url)) {
      return { ok: false, error: 'El enlace del mapa debe comenzar por https://' };
    }
    try {
      var parsed = new URL(url);
      var host = parsed.hostname.toLowerCase();
      var isGoogle = /(^|\.)google\.[a-z.]+$/.test(host) || host === 'maps.app.goo.gl';
      if (!isGoogle || (parsed.pathname.indexOf('/maps') === -1 && host.indexOf('maps.') !== 0)) {
        return { ok: false, error: 'El enlace debe pertenecer a Google Maps (ej. https://www.google.com/maps/embed?...).' };
      }
      return { ok: true, url: url };
    } catch (e) {
      return { ok: false, error: 'URL de mapa no válida.' };
    }
  }

  /* ---------------- Compresión de imágenes en <canvas> ---------------- */
  function compressImageFile(file) {
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\//i.test(file.type)) {
        return reject(new Error('Selecciona un archivo de imagen válido (JPG, PNG o WebP).'));
      }
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('No se pudo leer el archivo.')); };
      reader.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error('La imagen parece estar dañada.')); };
        img.onload = function () {
          var maxSide = 800;
          var w = img.naturalWidth || 800, h = img.naturalHeight || 800;
          if (w > maxSide || h > maxSide) {
            if (w >= h) { h = Math.round(h * (maxSide / w)); w = maxSide; }
            else { w = Math.round(w * (maxSide / h)); h = maxSide; }
          }
          var canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          var ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          var dataUrl = canvas.toDataURL('image/webp', 0.78);
          if (dataUrl.indexOf('data:image/webp') !== 0) {
            dataUrl = canvas.toDataURL('image/jpeg', 0.78);
          }
          var kb = Math.round((dataUrl.length * 0.75) / 1024);
          resolve({ dataUrl: dataUrl, kb: kb, width: w, height: h });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  /* ---------------- Helper seguro de guardado (maneja cuota llena) ---------------- */
  function safeSave(fn, okMsg) {
    try {
      return Promise.resolve(fn()).then(function () {
        if (okMsg) U.toast(okMsg, 'ok');
        syncChrome();
        return true;
      }, function (err) {
        U.toast((err && err.message) || 'No se pudo guardar', 'error');
        return false;
      });
    } catch (err) {
      U.toast((err && err.message) || 'Almacenamiento lleno. Usa imágenes en ./assets/', 'error');
      return false;
    }
  }

  /* ---------------- Logos reales con fallback SVG ---------------- */
  function hydrateLogos() {
    var targets = [$('login-logo'), $('sidebar-logo')];
    targets.forEach(function (el) { if (el) el.innerHTML = U.logoFallbackSvg(el.id === 'login-logo' ? 60 : 38); });
    var cands = ['./assets/logo-punto-repostero.png', './assets/logo-punto-repostero.webp', './assets/logo-punto-repostero.jpg'];
    var i = 0;
    function next() {
      if (i >= cands.length) return;
      var src = U.resolveAsset(cands[i++]);
      U.probeImage(src, 3500).then(function (r) {
        if (r.ok) {
          targets.forEach(function (el) {
            if (el) el.innerHTML = '<img src="' + U.escapeHtml(src) + '" alt="El Punto Repostero">';
          });
        } else next();
      });
    }
    next();
  }

  /* ---------------- Barra superior, badges y banners ---------------- */
  function syncChrome() {
    var prods = S.state.products || [];
    var cats = S.state.categories || [];
    var orders = S.state.orders || [];
    var pendingOrders = orders.filter(function (o) { return o.status === 'pendiente'; }).length;

    if ($('nav-count-products')) $('nav-count-products').textContent = String(prods.length);
    if ($('nav-count-categories')) $('nav-count-categories').textContent = String(cats.length);
    var ordPill = $('nav-count-orders');
    if (ordPill) {
      ordPill.textContent = String(pendingOrders);
      ordPill.hidden = pendingOrders === 0;
    }

    if ($('dirty-banner')) $('dirty-banner').hidden = !S.isDirty() || (S.supabase.isActive() && S.supabase.hasSession());
    if ($('published-banner')) $('published-banner').hidden = !S.getPublishedUpdate();
    if ($('sb-seed-banner')) $('sb-seed-banner').hidden = !(S.supabase.isActive() && S.supabase.hasSession() && S.supabase.isRemoteEmpty());

    // Tasa BCV limpia en barra superior (sin palabra "fija")
    var st = BCV.getStatus();
    var chip = $('adm-bcv-text');
    if (chip) {
      chip.textContent = U.isValidRate(st.rate)
        ? 'Tasa BCV: ' + U.formatBs(st.rate)
        : 'Tasa BCV: Por confirmar';
    }
    if ($('adm-bcv-refresh')) $('adm-bcv-refresh').classList.toggle('is-spinning', !!st.loading);
  }

  function openAdmModal(bodyHtml, footHtml) {
    state.modalOpen = true;
    $('adm-modal-body').innerHTML = bodyHtml;
    $('adm-modal-foot').innerHTML = footHtml || '';
    $('adm-modal').hidden = false;
    document.body.classList.add('no-scroll');
  }
  function closeAdmModal() {
    state.modalOpen = false;
    $('adm-modal').hidden = true;
    $('adm-modal-body').innerHTML = '';
    $('adm-modal-foot').innerHTML = '';
    syncBackdrop();
  }

  function switchTab(tab) {
    if (!TAB_TITLES[tab]) tab = 'dashboard';
    state.tab = tab;
    if ($('adm-page-title')) $('adm-page-title').textContent = TAB_TITLES[tab];
    document.querySelectorAll('.side-item').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-tab') === tab);
    });
    closeSidebar();
    renderCurrentTab();
    if (tab === 'assets' && !state.assetReport) runAssetScan();
  }

  function openSidebar() {
    state.sidebarOpen = true;
    $('sidebar').classList.add('is-open');
    syncBackdrop();
  }
  function closeSidebar() {
    state.sidebarOpen = false;
    $('sidebar').classList.remove('is-open');
    syncBackdrop();
  }
  function openDrawer(title, bodyHtml, footHtml) {
    state.drawerOpen = true;
    $('adm-drawer-title').textContent = title;
    $('adm-drawer-body').innerHTML = bodyHtml;
    $('adm-drawer-foot').innerHTML = footHtml || '';
    $('adm-drawer-foot').hidden = !footHtml;
    $('adm-drawer').classList.add('is-open');
    $('adm-drawer').setAttribute('aria-hidden', 'false');
    syncBackdrop();
  }
  function closeDrawer() {
    state.drawerOpen = false;
    state.draftProduct = null;
    state.draftManualOrder = null;
    $('adm-drawer').classList.remove('is-open');
    $('adm-drawer').setAttribute('aria-hidden', 'true');
    syncBackdrop();
  }
  function syncBackdrop() {
    var on = state.drawerOpen || state.sidebarOpen;
    $('adm-backdrop').classList.toggle('is-open', on);
    document.body.classList.toggle('no-scroll', on);
  }

  /* ---------------- Escáner de Assets (usado en Dashboard e Inspector) ---------------- */
  function buildAssetChecklist() {
    var items = [
      { group: 'Identidad', name: 'Logo principal', path: './assets/logo-punto-repostero.png', folder: './assets/', rec: 'PNG transparente · 512×512 px', maxKb: '< 150 KB' },
      { group: 'Identidad', name: 'Favicon (opcional)', path: './assets/favicon.png', folder: './assets/', rec: 'PNG · 64×64 o 128×128 px', maxKb: '< 30 KB' }
    ];
    (S.state.brands || []).forEach(function (b) {
      items.push({
        group: 'Marcas aliadas',
        name: b.name,
        path: b.logo || ('./assets/marcas/' + U.slugify(b.name) + '.png'),
        folder: './assets/marcas/',
        rec: 'PNG transparente · máx. 400×200 px',
        maxKb: '< 80 KB'
      });
    });
    var seenBanner = {};
    [
      { name: 'Banner principal (escritorio · opcional)', path: './assets/banners/hero-1.webp', rec: 'WebP/JPG · 1200×520 px', maxKb: '< 180 KB' },
      { name: 'Banner principal (móvil · opcional)', path: './assets/banners/hero-1-mobile.webp', rec: 'WebP/JPG · 800×600 px', maxKb: '< 140 KB' }
    ].forEach(function (def) {
      seenBanner[def.path] = true;
      items.push({ group: 'Banners del Hero', name: def.name, path: def.path, folder: './assets/banners/', rec: def.rec, maxKb: def.maxKb });
    });
    (S.state.banners || []).forEach(function (bn) {
      ['imageDesktop', 'imageMobile'].forEach(function (k) {
        if (bn[k] && !seenBanner[bn[k]]) {
          seenBanner[bn[k]] = true;
          items.push({ group: 'Banners del Hero', name: bn.title || bn.id, path: bn[k], folder: './assets/banners/', rec: k === 'imageMobile' ? '800×600 px' : '1200×520 px', maxKb: '< 180 KB' });
        }
      });
    });
    (S.state.products || []).forEach(function (p) {
      var imgs = U.productImages(p);
      if (!imgs.length) imgs = ['./assets/productos/' + (p.slug || U.slugify(p.name)) + '.webp'];
      imgs.forEach(function (src, i) {
        items.push({
          group: 'Productos',
          name: p.name + (imgs.length > 1 ? ' (Foto ' + (i + 1) + ')' : ''),
          path: src,
          folder: './assets/productos/',
          rec: 'Foto completa · 800×800 px (.webp/.jpg)',
          maxKb: '< 120 KB'
        });
      });
    });
    return items;
  }

  function runAssetScan() {
    var list = buildAssetChecklist();
    state.assetReport = { items: list, loaded: 0, pending: list.length, scanning: true };
    if (state.tab === 'assets' || state.tab === 'dashboard') renderCurrentTab();
    Promise.all(list.map(function (it) {
      var resolved = U.resolveAsset(it.path);
      return U.probeImage(resolved, 4500).then(function (res) {
        it.ok = !!res.ok;
        it.width = res.width || 0;
        it.height = res.height || 0;
        return it;
      });
    })).then(function (done) {
      var loaded = done.filter(function (x) { return x.ok; }).length;
      state.assetReport = { items: done, loaded: loaded, pending: done.length - loaded, scanning: false };
      if (state.tab === 'assets' || state.tab === 'dashboard') renderCurrentTab();
    });
  }

  /* ==========================================================================
     MÓDULO 1: RESUMEN (DASHBOARD)
     ========================================================================== */
  function renderDashboard() {
    var prods = S.state.products || [];
    var cats = S.state.categories || [];
    var brands = S.state.brands || [];
    var orders = S.state.orders || [];
    var activeP = prods.filter(function (p) { return p.active !== false; }).length;
    var lowOrOut = prods.filter(function (p) { var s = U.productStock(p); return s === 'low' || s === 'out'; }).length;
    var activeCats = cats.filter(function (c) { return c.active !== false; }).length;
    var activeBrands = brands.filter(function (b) { return b.active !== false; }).length;
    var pendingOrders = orders.filter(function (o) { return o.status === 'pendiente'; }).length;
    var salesUsd = U.round2(orders.filter(function (o) { return o.status !== 'rechazado'; }).reduce(function (a, o) { return a + (Number(o.totalUsd) || 0); }, 0));
    var salesBs = salesUsd > 0 ? (BCV.formatBs(salesUsd) || 'Tasa Bs. por confirmar') : (BCV.getRate() ? 'Bs. 0,00' : 'Sin pedidos aún');
    var bcvSt = BCV.getStatus();
    var cfg = S.getConfig();
    var pendingAssets = state.assetReport ? state.assetReport.pending : '…';

    var fifoOrders = orders.slice().sort(function (a, b) {
      return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
    });
    var queueOrders = fifoOrders.filter(function (o) { return o.status === 'pendiente'; }).slice(0, 5);
    if (!queueOrders.length) queueOrders = fifoOrders.slice(0, 5);
    var ordersHtml = queueOrders.length
      ? '<div class="table-wrap"><table class="adm-table"><thead><tr><th>Cola</th><th>Código</th><th>Cliente</th><th>Total</th><th>Estado</th><th></th></tr></thead><tbody>' +
        queueOrders.map(function (o, idx) {
          return '<tr>' +
            '<td class="tabular"><span class="badge badge-out">#' + (idx + 1) + '</span></td>' +
            '<td class="tabular"><strong>' + U.escapeHtml(o.code) + '</strong></td>' +
            '<td>' + U.escapeHtml((o.customer && o.customer.name) || '—') + '</td>' +
            '<td class="tabular">' + U.escapeHtml(U.formatUsd(o.totalUsd)) + '</td>' +
            '<td>' + orderStatusBadge(o.status) + '</td>' +
            '<td><button type="button" class="btn btn-soft btn-xs" data-go-tab="orders">Atender</button></td>' +
          '</tr>';
        }).join('') + '</tbody></table></div>'
      : '<p class="hint">Todavía no hay pedidos registrados. Cuando un cliente envíe su pedido desde el catálogo, aparecerá aquí con alerta sonora.</p>';

    return '' +
      '<div class="kpi-grid">' +
        '<div class="kpi-card"><span class="kpi-label">Productos</span><span class="kpi-value tabular">' + prods.length + '</span><span class="kpi-sub tabular">' + activeP + ' activos · ' + (prods.length - activeP) + ' ocultos</span></div>' +
        '<div class="kpi-card"><span class="kpi-label">Stock bajo / agotado</span><span class="kpi-value tabular">' + lowOrOut + '</span><span class="kpi-sub">Revisa reposición</span></div>' +
        '<div class="kpi-card"><span class="kpi-label">Categorías y marcas</span><span class="kpi-value tabular">' + activeCats + ' / ' + activeBrands + '</span><span class="kpi-sub">Activas en catálogo</span></div>' +
        '<div class="kpi-card is-brand"><span class="kpi-label">Pedidos en cola</span><span class="kpi-value tabular">' + pendingOrders + '</span><span class="kpi-sub tabular">' + orders.length + ' total(es) registrado(s)</span></div>' +
        '<div class="kpi-card"><span class="kpi-label">Estimado ventas</span><span class="kpi-value tabular">' + U.escapeHtml(U.formatUsd(salesUsd)) + '</span><span class="kpi-sub tabular">' + U.escapeHtml(salesBs || 'Tasa Bs. por confirmar') + '</span></div>' +
      '</div>' +

      '<div class="panel">' +
        '<div class="panel-head"><h3 class="panel-title">Accesos rápidos</h3></div>' +
        '<div class="quick-actions">' +
          '<button type="button" class="btn btn-primary btn-sm" data-action="new-product">' + U.icon('plus') + '<span>Nuevo producto</span></button>' +
          '<button type="button" class="btn btn-secondary btn-sm" data-action="open-export">' + U.icon('download') + '<span>Exportar catalog-data.js</span></button>' +
          '<a class="btn btn-secondary btn-sm" href="' + U.escapeHtml(catalogHref()) + '" target="_blank" rel="noopener noreferrer">Abrir catálogo</a>' +
          '<button type="button" class="btn btn-soft btn-sm" data-go-tab="assets">' + U.icon('image') + '<span>Imágenes pendientes: <strong class="tabular">' + pendingAssets + '</strong></span></button>' +
        '</div>' +
      '</div>' +

      '<div class="dash-grid">' +
        '<div class="panel">' +
          '<div class="panel-head"><h3 class="panel-title">Cola de pedidos (orden de llegada)</h3><button type="button" class="btn btn-ghost btn-xs" data-go-tab="orders">Ver todos →</button></div>' +
          ordersHtml +
        '</div>' +

        '<div class="panel">' +
          '<div class="panel-head"><h3 class="panel-title">Control rápido · Tasa BCV</h3><span class="badge ' + (bcvSt.source === 'live' ? 'badge-ok' : 'badge-brand') + '">' + U.escapeHtml(bcvSt.sourceLabel) + '</span></div>' +
          '<div style="display:grid;gap:12px">' +
            '<div>' +
              '<div class="kpi-value tabular">' + U.escapeHtml(U.isValidRate(bcvSt.rate) ? U.formatBs(bcvSt.rate) : 'Por confirmar') + '</div>' +
              '<p class="hint">' + (bcvSt.updatedAt ? 'Actualizada: ' + U.escapeHtml(U.formatDateTime(bcvSt.updatedAt)) : 'Modo: ' + U.escapeHtml(cfg.bcv && cfg.bcv.mode === 'manual' ? 'Manual' : 'Automático')) + '</p>' +
            '</div>' +
            '<div class="form-row">' +
              '<div class="form-group">' +
                '<label class="label" for="dash-bcv-mode">Modo</label>' +
                '<select class="select" id="dash-bcv-mode">' +
                  '<option value="auto"' + ((cfg.bcv && cfg.bcv.mode) !== 'manual' ? ' selected' : '') + '>Automática (API)</option>' +
                  '<option value="manual"' + ((cfg.bcv && cfg.bcv.mode) === 'manual' ? ' selected' : '') + '>Manual</option>' +
                '</select>' +
              '</div>' +
              '<div class="form-group">' +
                '<label class="label" for="dash-bcv-rate">Tasa manual / respaldo (Bs.)</label>' +
                '<input class="input tabular" id="dash-bcv-rate" type="number" step="0.01" min="0" value="' + U.escapeHtml((cfg.bcv && cfg.bcv.manualRate) || '') + '">' +
              '</div>' +
            '</div>' +
            '<div class="quick-actions">' +
              '<button type="button" class="btn btn-primary btn-sm" id="dash-bcv-save">Aplicar tasa</button>' +
              '<button type="button" class="btn btn-secondary btn-sm" id="dash-bcv-refresh">' + U.icon('refresh') + '<span>Consultar API ahora</span></button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  /* ==========================================================================
     MÓDULO 2: PRODUCTOS (CRUD, Variantes, Vista previa, CSV, Compresión)
     ========================================================================== */
  function filteredAdminProducts() {
    var f = state.prodFilter;
    var q = U.normalizeText(f.q);
    var list = (S.state.products || []).filter(function (p) {
      if (f.cat && p.categoryId !== f.cat) return false;
      if (f.brand && p.brandId !== f.brand) return false;
      if (f.status === 'active' && p.active === false) return false;
      if (f.status === 'hidden' && p.active !== false) return false;
      if (f.status === 'low' && U.productStock(p) !== 'low') return false;
      if (f.status === 'out' && U.productStock(p) !== 'out') return false;
      if (q) {
        var hay = U.normalizeText([p.name, p.sku, p.description, (p.variants || []).map(function (v) { return v.label + ' ' + v.sku; }).join(' ')].join(' '));
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    }).slice();

    if (f.sort === 'name') list.sort(function (a, b) { return String(a.name || '').localeCompare(String(b.name || ''), 'es'); });
    else if (f.sort === 'price-asc') list.sort(function (a, b) { return U.priceRange(a).min - U.priceRange(b).min; });
    else if (f.sort === 'price-desc') list.sort(function (a, b) { return U.priceRange(b).min - U.priceRange(a).min; });
    else list.sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
    return list;
  }

  function stockBadge(st) {
    if (st === 'out') return '<span class="badge badge-out">Agotado</span>';
    if (st === 'low') return '<span class="badge badge-low">Quedan pocas</span>';
    return '<span class="badge badge-ok">Disponible</span>';
  }

  function prodThumbHtml(p) {
    var src = p.image ? U.safeUrl(U.resolveAsset(p.image)) : '';
    if (!src) return U.placeholderHtml('', 'cupcake');
    return '<img src="' + U.escapeHtml(src) + '" alt="" loading="lazy" data-adm-fb="1">';
  }

  function renderProducts() {
    var cats = S.state.categories || [];
    var brands = S.state.brands || [];
    var catMap = {}, brandMap = {};
    cats.forEach(function (c) { catMap[c.id] = c.name; });
    brands.forEach(function (b) { brandMap[b.id] = b.name; });

    var list = filteredAdminProducts();
    var f = state.prodFilter;

    var rowsHtml = list.map(function (p) {
      var range = U.priceRange(p);
      var pTxt = range.min === range.max ? U.formatUsd(range.min) : U.formatUsd(range.min) + ' – ' + U.formatUsd(range.max);
      var bsTxt = BCV.formatBs(range.min) || '—';
      var st = U.productStock(p);
      return '<tr>' +
        '<td><div class="prod-cell"><div class="prod-thumb">' + prodThumbHtml(p) + '</div><div><div class="prod-name">' + U.escapeHtml(p.name) + '</div><div class="prod-sku">' + U.escapeHtml(p.sku || 'Sin SKU') + '</div></div></div></td>' +
        '<td>' + U.escapeHtml(catMap[p.categoryId] || '—') + (brandMap[p.brandId] ? '<div class="prod-sku">' + U.escapeHtml(brandMap[p.brandId]) + '</div>' : '') + '</td>' +
        '<td class="tabular"><strong>' + U.escapeHtml(pTxt) + '</strong><div class="prod-sku">' + U.escapeHtml(bsTxt) + '</div></td>' +
        '<td class="tabular">' + ((p.variants || []).length) + '</td>' +
        '<td>' + stockBadge(st) + '</td>' +
        '<td><label class="switch"><input type="checkbox" data-prod-toggle="' + U.escapeHtml(p.id) + '"' + (p.active !== false ? ' checked' : '') + '><span class="switch-track"></span></label></td>' +
        '<td><div class="row-actions">' +
          '<button type="button" class="icon-btn" data-prod-edit="' + U.escapeHtml(p.id) + '" title="Editar" aria-label="Editar">' + U.icon('edit') + '</button>' +
          '<button type="button" class="icon-btn" data-prod-dup="' + U.escapeHtml(p.id) + '" title="Duplicar" aria-label="Duplicar">' + U.icon('duplicate') + '</button>' +
          '<button type="button" class="icon-btn" data-prod-del="' + U.escapeHtml(p.id) + '" title="Eliminar" aria-label="Eliminar">' + U.icon('trash') + '</button>' +
        '</div></td>' +
      '</tr>';
    }).join('');

    var mobCards = list.map(function (p) {
      var range = U.priceRange(p);
      var pTxt = range.min === range.max ? U.formatUsd(range.min) : U.formatUsd(range.min) + ' – ' + U.formatUsd(range.max);
      return '<div class="mob-card">' +
        '<div class="mob-card-top">' +
          '<div class="prod-cell"><div class="prod-thumb">' + prodThumbHtml(p) + '</div><div><div class="prod-name">' + U.escapeHtml(p.name) + '</div><div class="prod-sku">' + U.escapeHtml(catMap[p.categoryId] || 'Sin categoría') + ' · ' + ((p.variants || []).length) + ' pres.</div></div></div>' +
          '<label class="switch"><input type="checkbox" data-prod-toggle="' + U.escapeHtml(p.id) + '"' + (p.active !== false ? ' checked' : '') + '><span class="switch-track"></span></label>' +
        '</div>' +
        '<div class="mob-card-foot">' +
          '<div><strong class="tabular">' + U.escapeHtml(pTxt) + '</strong> ' + stockBadge(U.productStock(p)) + '</div>' +
          '<div class="row-actions">' +
            '<button type="button" class="btn btn-secondary btn-xs" data-prod-edit="' + U.escapeHtml(p.id) + '">Editar</button>' +
            '<button type="button" class="btn btn-ghost btn-xs" data-prod-dup="' + U.escapeHtml(p.id) + '">Duplicar</button>' +
            '<button type="button" class="btn btn-danger btn-xs" data-prod-del="' + U.escapeHtml(p.id) + '">Borrar</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');

    return '<div class="panel">' +
      '<div class="filter-bar">' +
        '<input class="input" id="prod-q" type="search" placeholder="Buscar producto o SKU…" value="' + U.escapeHtml(f.q) + '">' +
        '<select class="select" id="prod-f-cat"><option value="">Todas las categorías</option>' + cats.map(function (c) { return '<option value="' + U.escapeHtml(c.id) + '"' + (f.cat === c.id ? ' selected' : '') + '>' + U.escapeHtml(c.name) + '</option>'; }).join('') + '</select>' +
        '<select class="select" id="prod-f-brand"><option value="">Todas las marcas</option>' + brands.map(function (b) { return '<option value="' + U.escapeHtml(b.id) + '"' + (f.brand === b.id ? ' selected' : '') + '>' + U.escapeHtml(b.name) + '</option>'; }).join('') + '</select>' +
        '<select class="select" id="prod-f-status">' +
          '<option value="">Todos los estados</option>' +
          '<option value="active"' + (f.status === 'active' ? ' selected' : '') + '>Activos</option>' +
          '<option value="hidden"' + (f.status === 'hidden' ? ' selected' : '') + '>Ocultos</option>' +
          '<option value="low"' + (f.status === 'low' ? ' selected' : '') + '>Stock bajo</option>' +
          '<option value="out"' + (f.status === 'out' ? ' selected' : '') + '>Agotados</option>' +
        '</select>' +
        '<select class="select" id="prod-f-sort">' +
          '<option value="order"' + (f.sort === 'order' ? ' selected' : '') + '>Orden catálogo</option>' +
          '<option value="name"' + (f.sort === 'name' ? ' selected' : '') + '>Nombre A–Z</option>' +
          '<option value="price-asc"' + (f.sort === 'price-asc' ? ' selected' : '') + '>Menor precio</option>' +
          '<option value="price-desc"' + (f.sort === 'price-desc' ? ' selected' : '') + '>Mayor precio</option>' +
        '</select>' +
        '<div class="filter-bar-right">' +
          '<button type="button" class="btn btn-secondary btn-sm" id="prod-export-csv">' + U.icon('download') + '<span>CSV</span></button>' +
          '<label class="btn btn-secondary btn-sm" style="cursor:pointer">' + U.icon('upload') + '<span>Importar CSV</span><input type="file" id="prod-import-csv" accept=".csv,text/csv" hidden></label>' +
          '<button type="button" class="btn btn-primary btn-sm" data-action="new-product">' + U.icon('plus') + '<span>Nuevo producto</span></button>' +
        '</div>' +
      '</div>' +
      (list.length
        ? '<div class="table-wrap desktop-table"><table class="adm-table"><thead><tr><th>Producto</th><th>Categoría / Marca</th><th>Precio USD / Bs.</th><th>Pres.</th><th>Stock</th><th>Activo</th><th>Acciones</th></tr></thead><tbody>' + rowsHtml + '</tbody></table></div>' +
          '<div class="mobile-cards">' + mobCards + '</div>'
        : '<p class="hint" style="padding:20px 0;text-align:center">No hay productos que coincidan con los filtros.</p>') +
    '</div>';
  }

  function openProductDrawer(productId) {
    var existing = productId ? (S.state.products || []).filter(function (p) { return p.id === productId; })[0] : null;
    if (existing) {
      state.draftProduct = U.clone(existing);
      state.draftProduct.images = U.productImages(state.draftProduct);
      state.draftProduct.image = state.draftProduct.images[0] || '';
      if (!state.draftProduct.variants || !state.draftProduct.variants.length) {
        state.draftProduct.variants = [{ id: U.uid('v'), label: 'Unidad', sku: '', priceUsd: 1, stockStatus: 'available', stockQty: null }];
      }
    } else {
      var cats = S.state.categories || [];
      state.draftProduct = {
        id: U.uid('p'),
        sku: '',
        name: '',
        slug: '',
        categoryId: cats[0] ? cats[0].id : '',
        brandId: '',
        description: '',
        image: '',
        images: [],
        badges: [],
        active: true,
        featured: false,
        order: (S.state.products || []).length + 1,
        variants: [{ id: U.uid('v'), label: 'Unidad', sku: '', priceUsd: 1, stockStatus: 'available', stockQty: 10 }],
        _isNew: true
      };
    }
    renderProductDrawer();
  }

  function renderGallerySlotsHtml(imgs) {
    var html = '';
    for (var i = 0; i < 3; i++) {
      var raw = imgs[i];
      if (raw) {
        var resolved = U.safeUrl(U.resolveAsset(raw));
        html += '<div class="img-slot" data-img-idx="' + i + '">' +
          '<div class="img-slot-pic">' +
            '<img src="' + U.escapeHtml(resolved) + '" alt="Foto ' + (i + 1) + '" data-adm-fb="1">' +
            '<span class="img-slot-badge">' + (i === 0 ? '#1 Principal' : '#' + (i + 1)) + '</span>' +
          '</div>' +
          '<div class="img-slot-ctrls">' +
            '<button type="button" data-img-move="-1" title="Mover izquierda"' + (i === 0 ? ' disabled' : '') + '>←</button>' +
            '<button type="button" data-img-move="1" title="Mover derecha"' + (i >= imgs.length - 1 ? ' disabled' : '') + '>→</button>' +
            '<button type="button" class="is-del" data-img-del="1" title="Eliminar foto">✕</button>' +
          '</div>' +
        '</div>';
      } else {
        html += '<div class="img-slot is-empty">Espacio ' + (i + 1) + ' libre</div>';
      }
    }
    return html;
  }

  function renderProductDrawer() {
    var p = state.draftProduct;
    if (!p) return;
    p.images = U.productImages(p);
    p.image = p.images[0] || '';
    var cats = S.state.categories || [];
    var brands = S.state.brands || [];
    var usedKb = Math.round(S.getStorageUsageBytes() / 1024);
    var full3 = p.images.length >= 3;

    var variantsHtml = (p.variants || []).map(function (v, idx) {
      var bs = BCV.formatBs(v.priceUsd) || '—';
      return '<div class="variant-row" data-v-idx="' + idx + '">' +
        '<div class="variant-grid">' +
          '<div class="form-group"><label class="label">Presentación *</label><input class="input" data-vf="label" value="' + U.escapeHtml(v.label) + '" placeholder="Ej. 250 g, Unidad"></div>' +
          '<div class="form-group"><label class="label">SKU var.</label><input class="input" data-vf="sku" value="' + U.escapeHtml(v.sku || '') + '" placeholder="Opcional"></div>' +
          '<div class="form-group"><label class="label">Precio USD *</label><input class="input tabular" data-vf="priceUsd" type="number" step="0.01" min="0" value="' + U.escapeHtml(v.priceUsd) + '"></div>' +
          '<div class="form-group"><label class="label">Disponibilidad</label><select class="select" data-vf="stockStatus">' +
            '<option value="available"' + (v.stockStatus === 'available' ? ' selected' : '') + '>Disponible</option>' +
            '<option value="low"' + (v.stockStatus === 'low' ? ' selected' : '') + '>Quedan pocas</option>' +
            '<option value="out"' + (v.stockStatus === 'out' ? ' selected' : '') + '>Agotado</option>' +
          '</select></div>' +
          '<div class="form-group"><label class="label">Cant.</label><input class="input tabular" data-vf="stockQty" type="number" min="0" placeholder="—" value="' + (v.stockQty == null ? '' : U.escapeHtml(v.stockQty)) + '"></div>' +
          '<div class="row-actions">' +
            '<button type="button" class="icon-btn" data-v-move="-1" title="Subir"' + (idx === 0 ? ' disabled' : '') + '>↑</button>' +
            '<button type="button" class="icon-btn" data-v-move="1" title="Bajar"' + (idx === p.variants.length - 1 ? ' disabled' : '') + '>↓</button>' +
            '<button type="button" class="icon-btn" data-v-del="1" title="Eliminar variante"' + (p.variants.length <= 1 ? ' disabled' : '') + '>' + U.icon('trash') + '</button>' +
          '</div>' +
        '</div>' +
        '<div class="variant-bs tabular" data-v-bs>Equivalente Bs.: ' + U.escapeHtml(bs) + '</div>' +
      '</div>';
    }).join('');

    var badgeChecks = Object.keys(U.BADGES).map(function (k) {
      var on = (p.badges || []).indexOf(k) > -1;
      return '<label class="check-row"><input type="checkbox" data-pf-badge="' + k + '"' + (on ? ' checked' : '') + '><span>' + U.escapeHtml(U.BADGES[k].label) + '</span></label>';
    }).join('');

    var body =
      '<div class="preview-box" id="prod-live-preview">' + productPreviewInner(p) + '</div>' +
      '<div class="form-row">' +
        '<div class="form-group"><label class="label" for="pf-name">Nombre del producto *</label><input class="input" id="pf-name" value="' + U.escapeHtml(p.name) + '" placeholder="Ej. Cacao en polvo sin azúcar"></div>' +
        '<div class="form-group"><label class="label" for="pf-sku">SKU <button type="button" class="btn btn-ghost btn-xs" id="pf-gen-sku" style="margin-left:6px">Autogenerar</button></label><input class="input" id="pf-sku" value="' + U.escapeHtml(p.sku || '') + '" placeholder="Ej. COM-001"></div>' +
      '</div>' +
      '<div class="form-row">' +
        '<div class="form-group"><label class="label" for="pf-cat">Categoría *</label><select class="select" id="pf-cat">' +
          cats.map(function (c) { return '<option value="' + U.escapeHtml(c.id) + '"' + (p.categoryId === c.id ? ' selected' : '') + '>' + U.escapeHtml(c.name) + '</option>'; }).join('') +
        '</select></div>' +
        '<div class="form-group"><label class="label" for="pf-brand">Marca (opcional)</label><select class="select" id="pf-brand"><option value="">Sin marca específica</option>' +
          brands.map(function (b) { return '<option value="' + U.escapeHtml(b.id) + '"' + (p.brandId === b.id ? ' selected' : '') + '>' + U.escapeHtml(b.name) + '</option>'; }).join('') +
        '</select></div>' +
      '</div>' +
      '<div class="form-group"><label class="label" for="pf-desc">Descripción</label><textarea class="textarea" id="pf-desc" rows="2" placeholder="Usos, textura, presentación…">' + U.escapeHtml(p.description || '') + '</textarea></div>' +

      '<div class="form-group">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">' +
          '<label class="label" style="margin:0">Imágenes del producto (máximo 3 · ordena con ← / →)</label>' +
          '<span class="badge ' + (full3 ? 'badge-brand' : 'badge-out') + ' tabular">' + p.images.length + ' / 3</span>' +
        '</div>' +
        '<div class="img-gallery-grid" id="pf-gallery">' + renderGallerySlotsHtml(p.images) + '</div>' +
        (full3
          ? '<span class="hint" style="color:var(--brand-primary-hover);font-weight:700">Límite de 3 fotos alcanzado. Elimina una si deseas agregar otra.</span>'
          : '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
              '<input class="input" style="flex:1;min-width:190px" id="pf-image-add" placeholder="./assets/productos/foto.webp o https://…">' +
              '<button type="button" class="btn btn-secondary btn-sm" id="pf-add-img-url">+ Agregar ruta</button>' +
              '<button type="button" class="btn btn-ghost btn-sm" id="pf-suggest-img">Ruta sugerida</button>' +
              '<label class="btn btn-soft btn-sm" style="cursor:pointer">' + U.icon('upload') + '<span>Subir foto(s)</span><input type="file" id="pf-upload-img" accept="image/*" multiple hidden></label>' +
            '</div>') +
        '<span class="hint">La foto #1 es la portada principal. En el catálogo todas se muestran completas sin recortes. Uso actual de localStorage: <strong class="tabular">' + usedKb + ' KB</strong>.</span>' +
      '</div>' +

      '<div class="form-row-3">' +
        '<div class="form-group"><label class="label" for="pf-order">Orden</label><input class="input tabular" id="pf-order" type="number" value="' + U.escapeHtml(p.order || 0) + '"></div>' +
        '<div class="form-group" style="justify-content:end"><label class="switch"><input type="checkbox" id="pf-active"' + (p.active !== false ? ' checked' : '') + '><span class="switch-track"></span><span class="switch-label">Activo en catálogo</span></label></div>' +
        '<div class="form-group" style="justify-content:end"><label class="switch"><input type="checkbox" id="pf-featured"' + (p.featured ? ' checked' : '') + '><span class="switch-track"></span><span class="switch-label">Destacado</span></label></div>' +
      '</div>' +

      '<div class="form-group"><span class="label">Etiquetas opcionales</span><div style="display:flex;flex-wrap:wrap;gap:12px">' + badgeChecks + '</div></div>' +

      '<div class="form-group">' +
        '<div class="panel-head" style="margin-bottom:6px">' +
          '<span class="label" style="margin:0">Presentaciones / Variantes</span>' +
          '<div class="quick-actions">' +
            '<button type="button" class="btn btn-ghost btn-xs" data-v-preset="weights">+ 100g / 250g / 500g / 1kg</button>' +
            '<button type="button" class="btn btn-ghost btn-xs" data-v-preset="units">+ Unidad / Media doc. / Docena</button>' +
            '<button type="button" class="btn btn-soft btn-xs" id="pf-add-variant">+ Agregar fila</button>' +
          '</div>' +
        '</div>' +
        '<div style="display:grid;gap:8px" id="pf-variants-wrap">' + variantsHtml + '</div>' +
      '</div>';

    var foot =
      '<button type="button" class="btn btn-secondary" data-close-drawer>Cancelar</button>' +
      '<button type="button" class="btn btn-primary" id="pf-save-btn">Guardar producto</button>';

    openDrawer(p._isNew ? 'Nuevo producto' : 'Editar producto', body, foot);
  }

  function productPreviewInner(p) {
    var v = (p.variants && p.variants[0]) || { label: '', priceUsd: 0, stockStatus: 'available' };
    var bs = BCV.formatBs(v.priceUsd) || 'Tasa Bs. por confirmar';
    var cat = (S.state.categories || []).filter(function (c) { return c.id === p.categoryId; })[0];
    return '<div class="preview-thumb">' + prodThumbHtml(p) + '</div>' +
      '<div style="flex:1;min-width:0">' +
        '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
          stockBadge(U.variantStock(v)) +
          '<span class="prod-sku">' + U.escapeHtml((cat && cat.name) || 'Categoría') + '</span>' +
        '</div>' +
        '<div class="prod-name" style="margin-top:4px;font-size:15px">' + U.escapeHtml(p.name || 'Vista previa del producto') + '</div>' +
        '<div class="tabular" style="margin-top:4px"><strong>' + U.escapeHtml(U.formatUsd(v.priceUsd || 0)) + '</strong> · <span style="color:var(--brand-primary-hover);font-size:12.5px">' + U.escapeHtml(bs) + '</span></div>' +
      '</div>';
  }

  function updateProductPreview() {
    var box = $('prod-live-preview');
    if (box && state.draftProduct) box.innerHTML = productPreviewInner(state.draftProduct);
  }

  function saveDraftProduct() {
    var p = state.draftProduct;
    if (!p) return;
    p.name = String(p.name || '').trim();
    if (!p.name) { U.toast('Escribe el nombre del producto', 'error'); return; }
    var validVars = (p.variants || []).filter(function (v) { return String(v.label || '').trim(); }).map(function (v) {
      return {
        id: v.id || U.uid('v'),
        label: String(v.label).trim(),
        sku: String(v.sku || '').trim(),
        priceUsd: Math.max(0, U.round2(U.toNumber(v.priceUsd, 0))),
        stockStatus: v.stockStatus || 'available',
        stockQty: v.stockQty === '' || v.stockQty == null ? null : Math.max(0, parseInt(v.stockQty, 10) || 0)
      };
    });
    if (!validVars.length) { U.toast('Agrega al menos una presentación con etiqueta', 'error'); return; }

    var cleanImgs = U.productImages(p);
    var clean = {
      id: p.id,
      sku: String(p.sku || '').trim(),
      name: p.name,
      slug: U.slugify(p.name) || p.id,
      categoryId: p.categoryId || '',
      brandId: p.brandId || '',
      description: String(p.description || '').trim(),
      image: cleanImgs[0] || '',
      images: cleanImgs,
      badges: p.badges || [],
      active: p.active !== false,
      featured: !!p.featured,
      order: parseInt(p.order, 10) || 0,
      variants: validVars
    };

    var list = U.clone(S.state.products || []);
    var idx = -1;
    for (var i = 0; i < list.length; i++) if (list[i].id === clean.id) { idx = i; break; }
    if (idx > -1) list[idx] = clean; else list.push(clean);

    safeSave(function () { return S.saveProducts(list); }, 'Producto guardado').then(function (ok) {
      if (ok) { closeDrawer(); renderCurrentTab(); }
    });
  }

  /* ---- CSV Export / Import ---- */
  function csvCell(v) {
    var s = String(v == null ? '' : v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function exportProductsCsv() {
    var headers = ['id', 'sku', 'nombre', 'categoria_id', 'marca_id', 'descripcion', 'imagen', 'activo', 'destacado', 'variante_etiqueta', 'variante_sku', 'precio_usd', 'estado_stock', 'cantidad_stock'];
    var rows = [headers.join(',')];
    (S.state.products || []).forEach(function (p) {
      (p.variants || [{ label: 'Unidad', sku: '', priceUsd: 0, stockStatus: 'available', stockQty: '' }]).forEach(function (v) {
        rows.push([
          p.id, p.sku, p.name, p.categoryId, p.brandId, p.description, p.image,
          p.active !== false ? '1' : '0', p.featured ? '1' : '0',
          v.label, v.sku, v.priceUsd, v.stockStatus, v.stockQty == null ? '' : v.stockQty
        ].map(csvCell).join(','));
      });
    });
    U.downloadFile('productos-punto-repostero.csv', '\uFEFF' + rows.join('\r\n'), 'text/csv;charset=utf-8');
    U.toast('CSV de productos descargado', 'ok');
  }

  function parseCsv(text) {
    var rows = [], row = [], cur = '', inQ = false;
    var src = String(text || '').replace(/^\uFEFF/, '');
    for (var i = 0; i < src.length; i++) {
      var ch = src[i];
      if (inQ) {
        if (ch === '"' && src[i + 1] === '"') { cur += '"'; i++; }
        else if (ch === '"') inQ = false;
        else cur += ch;
      } else {
        if (ch === '"') inQ = true;
        else if (ch === ',') { row.push(cur); cur = ''; }
        else if (ch === '\r' || ch === '\n') {
          if (ch === '\r' && src[i + 1] === '\n') i++;
          row.push(cur); rows.push(row); row = []; cur = '';
        } else cur += ch;
      }
    }
    if (cur.length || row.length) { row.push(cur); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (c) { return c.trim(); }); });
  }

  function importProductsCsv(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var rows = parseCsv(reader.result);
      if (rows.length < 2) { U.toast('El archivo CSV está vacío', 'error'); return; }
      var h = rows[0].map(function (x) { return U.normalizeText(x).replace(/\s+/g, '_'); });
      var col = function (r, name) { var i = h.indexOf(name); return i > -1 ? (r[i] || '').trim() : ''; };
      var map = {};
      (S.state.products || []).forEach(function (p) { map[p.id] = U.clone(p); });
      var grouped = {};
      for (var i = 1; i < rows.length; i++) {
        var r = rows[i];
        var name = col(r, 'nombre');
        if (!name) continue;
        var id = col(r, 'id') || U.slugify(name) || U.uid('p');
        if (!grouped[id]) {
          grouped[id] = {
            id: id, sku: col(r, 'sku'), name: name, slug: U.slugify(name),
            categoryId: col(r, 'categoria_id') || ((S.state.categories[0] && S.state.categories[0].id) || ''),
            brandId: col(r, 'marca_id'), description: col(r, 'descripcion'), image: col(r, 'imagen'),
            badges: (map[id] && map[id].badges) || [],
            active: col(r, 'activo') !== '0', featured: col(r, 'destacado') === '1',
            order: (map[id] && map[id].order) || (Object.keys(map).length + 1),
            variants: []
          };
        }
        var qtyRaw = col(r, 'cantidad_stock');
        grouped[id].variants.push({
          id: U.uid('v'),
          label: col(r, 'variante_etiqueta') || 'Unidad',
          sku: col(r, 'variante_sku'),
          priceUsd: Math.max(0, U.round2(U.toNumber(col(r, 'precio_usd'), 0))),
          stockStatus: ['available', 'low', 'out'].indexOf(col(r, 'estado_stock')) > -1 ? col(r, 'estado_stock') : 'available',
          stockQty: qtyRaw === '' ? null : Math.max(0, parseInt(qtyRaw, 10) || 0)
        });
      }
      var added = Object.keys(grouped);
      if (!added.length) { U.toast('No se encontraron filas válidas con columna "nombre"', 'error'); return; }
      added.forEach(function (id) { map[id] = grouped[id]; });
      var nextList = Object.keys(map).map(function (k) { return map[k]; });
      safeSave(function () { return S.saveProducts(nextList); }, added.length + ' producto(s) importados desde CSV').then(function () { renderCurrentTab(); });
    };
    reader.readAsText(file, 'utf-8');
  }

  /* ==========================================================================
     MÓDULO 3: CATEGORÍAS (CRUD + reasignación segura al borrar)
     ========================================================================== */
  function renderCategories() {
    var cats = (S.state.categories || []).slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
    var counts = {};
    (S.state.products || []).forEach(function (p) { if (p.categoryId) counts[p.categoryId] = (counts[p.categoryId] || 0) + 1; });

    return '<div class="panel">' +
      '<div class="panel-head">' +
        '<div><h3 class="panel-title">Categorías del catálogo</h3><p class="hint">Se reflejan en la tira de chips, el Mega menú y el Bottom Sheet móvil.</p></div>' +
        '<button type="button" class="btn btn-primary btn-sm" data-cat-edit="">' + U.icon('plus') + '<span>Nueva categoría</span></button>' +
      '</div>' +
      '<div class="table-wrap"><table class="adm-table"><thead><tr><th>Orden</th><th>Categoría</th><th>Slug</th><th>Productos</th><th>Activa</th><th>Acciones</th></tr></thead><tbody>' +
      cats.map(function (c) {
        return '<tr>' +
          '<td class="tabular">' + (c.order || 0) + '</td>' +
          '<td><div style="display:flex;align-items:center;gap:9px"><span style="color:var(--brand-primary)">' + U.icon(c.icon || 'tag') + '</span><div><strong>' + U.escapeHtml(c.name) + '</strong><div class="prod-sku">' + U.escapeHtml(c.description || '') + '</div></div></div></td>' +
          '<td><code>' + U.escapeHtml(c.slug || c.id) + '</code></td>' +
          '<td class="tabular">' + (counts[c.id] || 0) + '</td>' +
          '<td><label class="switch"><input type="checkbox" data-cat-toggle="' + U.escapeHtml(c.id) + '"' + (c.active !== false ? ' checked' : '') + '><span class="switch-track"></span></label></td>' +
          '<td><div class="row-actions">' +
            '<button type="button" class="icon-btn" data-cat-edit="' + U.escapeHtml(c.id) + '" title="Editar">' + U.icon('edit') + '</button>' +
            '<button type="button" class="icon-btn" data-cat-del="' + U.escapeHtml(c.id) + '" title="Eliminar">' + U.icon('trash') + '</button>' +
          '</div></td>' +
        '</tr>';
      }).join('') +
      '</tbody></table></div>' +
    '</div>';
  }

  function openCategoryDrawer(catId) {
    var existing = catId ? (S.state.categories || []).filter(function (c) { return c.id === catId; })[0] : null;
    var c = existing ? U.clone(existing) : { id: '', name: '', slug: '', icon: 'cupcake', description: '', order: (S.state.categories || []).length + 1, active: true };
    var body =
      '<input type="hidden" id="cf-id" value="' + U.escapeHtml(c.id) + '">' +
      '<div class="form-group"><label class="label" for="cf-name">Nombre *</label><input class="input" id="cf-name" value="' + U.escapeHtml(c.name) + '" placeholder="Ej. Moldes y cortadores"></div>' +
      '<div class="form-row">' +
        '<div class="form-group"><label class="label" for="cf-slug">Slug (sin tildes)</label><input class="input" id="cf-slug" value="' + U.escapeHtml(c.slug) + '" placeholder="Se genera automático"></div>' +
        '<div class="form-group"><label class="label" for="cf-order">Orden</label><input class="input tabular" id="cf-order" type="number" value="' + U.escapeHtml(c.order || 0) + '"></div>' +
      '</div>' +
      '<div class="form-group"><label class="label" for="cf-desc">Descripción breve</label><input class="input" id="cf-desc" value="' + U.escapeHtml(c.description || '') + '" placeholder="Se muestra en el Mega menú"></div>' +
      '<div class="form-group"><span class="label">Ícono</span><input type="hidden" id="cf-icon" value="' + U.escapeHtml(c.icon || 'tag') + '"><div class="icon-picker">' +
        U.CATEGORY_ICONS.map(function (ic) {
          return '<button type="button" class="icon-pick-btn' + ((c.icon || 'tag') === ic ? ' is-selected' : '') + '" data-pick-icon="' + ic + '" title="' + ic + '">' + U.icon(ic) + '</button>';
        }).join('') +
      '</div></div>' +
      '<label class="switch"><input type="checkbox" id="cf-active"' + (c.active !== false ? ' checked' : '') + '><span class="switch-track"></span><span class="switch-label">Categoría activa</span></label>';

    openDrawer(existing ? 'Editar categoría' : 'Nueva categoría', body,
      '<button type="button" class="btn btn-secondary" data-close-drawer>Cancelar</button>' +
      '<button type="button" class="btn btn-primary" id="cf-save-btn">Guardar categoría</button>');
  }

  function openCategoryDeleteDrawer(catId) {
    var cat = (S.state.categories || []).filter(function (c) { return c.id === catId; })[0];
    if (!cat) return;
    var others = (S.state.categories || []).filter(function (c) { return c.id !== catId; });
    var affected = (S.state.products || []).filter(function (p) { return p.categoryId === catId; });
    if (!affected.length) {
      if (!window.confirm('¿Eliminar la categoría "' + cat.name + '"?')) return;
      safeSave(function () { return S.saveCategories((S.state.categories || []).filter(function (c) { return c.id !== catId; })); }, 'Categoría eliminada').then(function () { renderCurrentTab(); });
      return;
    }
    var body =
      '<div class="info-box is-warn">La categoría <strong>' + U.escapeHtml(cat.name) + '</strong> tiene <strong>' + affected.length + ' producto(s)</strong> asociados. Elige a qué categoría moverlos antes de borrarla:</div>' +
      '<div class="form-group"><label class="label" for="del-cat-target">Reasignar productos a:</label><select class="select" id="del-cat-target">' +
        '<option value="">Sin categoría</option>' +
        others.map(function (o) { return '<option value="' + U.escapeHtml(o.id) + '">' + U.escapeHtml(o.name) + '</option>'; }).join('') +
      '</select></div>';
    openDrawer('Eliminar categoría', body,
      '<button type="button" class="btn btn-secondary" data-close-drawer>Cancelar</button>' +
      '<button type="button" class="btn btn-danger" id="confirm-cat-del" data-id="' + U.escapeHtml(catId) + '">Reasignar y eliminar</button>');
  }

  /* ==========================================================================
     MÓDULO 4: MARCAS ALIADAS (FOOTER)
     ========================================================================== */
  function renderBrands() {
    var brands = (S.state.brands || []).slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
    return '<div class="panel">' +
      '<div class="panel-head">' +
        '<div><h3 class="panel-title">Marcas que vendemos</h3><p class="hint">Aparecen al final del catálogo, justo antes del bloque de ubicación y footer. Usa PNG transparente en <code>./assets/marcas/</code>.</p></div>' +
        '<button type="button" class="btn btn-primary btn-sm" data-brand-edit="">' + U.icon('plus') + '<span>Nueva marca</span></button>' +
      '</div>' +
      '<div class="card-grid-2">' +
      brands.map(function (b) {
        var src = b.logo ? U.safeUrl(U.resolveAsset(b.logo)) : '';
        return '<div class="panel" style="padding:14px;display:grid;gap:10px">' +
          '<div class="brand-adm-logo">' + (src ? '<img src="' + U.escapeHtml(src) + '" alt="' + U.escapeHtml(b.name) + '" data-adm-brand-fb="' + U.escapeHtml(b.name) + '">' : '<span class="hint">Logo pendiente</span>') + '</div>' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
            '<div><strong>' + U.escapeHtml(b.name) + '</strong><div class="prod-sku">' + U.escapeHtml(b.logo || 'Sin ruta') + '</div></div>' +
            '<label class="switch"><input type="checkbox" data-brand-toggle="' + U.escapeHtml(b.id) + '"' + (b.active !== false ? ' checked' : '') + '><span class="switch-track"></span></label>' +
          '</div>' +
          '<div class="row-actions" style="justify-content:flex-end">' +
            '<button type="button" class="btn btn-secondary btn-xs" data-brand-edit="' + U.escapeHtml(b.id) + '">Editar</button>' +
            '<button type="button" class="btn btn-danger btn-xs" data-brand-del="' + U.escapeHtml(b.id) + '">Eliminar</button>' +
          '</div>' +
        '</div>';
      }).join('') +
      '</div>' +
    '</div>';
  }

  function openBrandDrawer(brandId) {
    var existing = brandId ? (S.state.brands || []).filter(function (b) { return b.id === brandId; })[0] : null;
    var b = existing ? U.clone(existing) : { id: '', name: '', logo: '', url: '', order: (S.state.brands || []).length + 1, active: true };
    var body =
      '<input type="hidden" id="bf-id" value="' + U.escapeHtml(b.id) + '">' +
      '<div class="form-row">' +
        '<div class="form-group"><label class="label" for="bf-name">Nombre de la marca *</label><input class="input" id="bf-name" value="' + U.escapeHtml(b.name) + '" placeholder="Ej. Cacao Real"></div>' +
        '<div class="form-group"><label class="label" for="bf-order">Orden</label><input class="input tabular" id="bf-order" type="number" value="' + U.escapeHtml(b.order || 0) + '"></div>' +
      '</div>' +
      '<div class="form-group">' +
        '<label class="label" for="bf-logo">Ruta del logo (PNG transparente recomendado)</label>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
          '<input class="input" style="flex:1;min-width:190px" id="bf-logo" value="' + U.escapeHtml(b.logo || '') + '" placeholder="./assets/marcas/cacao-real.png">' +
          '<label class="btn btn-soft btn-sm" style="cursor:pointer">' + U.icon('upload') + '<span>Subir temporal</span><input type="file" id="bf-upload-logo" accept="image/*" hidden></label>' +
        '</div>' +
        '<span class="hint">Para GitHub Pages, coloca el PNG transparente en <code>./assets/marcas/</code> (máx. 400×200 px, &lt; 80 KB) para no gastar localStorage.</span>' +
      '</div>' +
      '<div class="form-group"><label class="label" for="bf-url">Enlace opcional</label><input class="input" id="bf-url" value="' + U.escapeHtml(b.url || '') + '" placeholder="https://… (opcional)"></div>' +
      '<label class="switch"><input type="checkbox" id="bf-active"' + (b.active !== false ? ' checked' : '') + '><span class="switch-track"></span><span class="switch-label">Marca visible en el catálogo</span></label>';
    openDrawer(existing ? 'Editar marca' : 'Nueva marca', body,
      '<button type="button" class="btn btn-secondary" data-close-drawer>Cancelar</button>' +
      '<button type="button" class="btn btn-primary" id="bf-save-btn">Guardar marca</button>');
  }

  /* ==========================================================================
     MÓDULO 5: BANNERS DEL HERO Y ESCENA 3D
     ========================================================================== */
  function renderBanners() {
    var banners = (S.state.banners || []).slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
    var h3 = (S.getConfig().hero3d) || { enabled: true, intensity: 'normal' };

    return '' +
      '<div class="panel">' +
        '<div class="panel-head">' +
          '<div><h3 class="panel-title">Escena 3D del Hero (Three.js)</h3><p class="hint">Se muestra en el costado derecho del hero cuando el slide no tiene imagen propia. Si se desactiva o el navegador no soporta WebGL, muestra el diseño SVG de respaldo.</p></div>' +
          '<a class="btn btn-secondary btn-sm" href="../index.html" target="_blank" rel="noopener noreferrer">Probar en catálogo</a>' +
        '</div>' +
        '<div class="form-row" style="align-items:end">' +
          '<label class="switch"><input type="checkbox" id="h3-enabled"' + (h3.enabled !== false ? ' checked' : '') + '><span class="switch-track"></span><span class="switch-label">Activar escena 3D en el hero</span></label>' +
          '<div class="form-group"><label class="label" for="h3-intensity">Intensidad / rendimiento</label><select class="select" id="h3-intensity">' +
            '<option value="normal"' + (h3.intensity === 'normal' ? ' selected' : '') + '>Normal (escritorio y móvil)</option>' +
            '<option value="soft"' + (h3.intensity === 'soft' ? ' selected' : '') + '>Suave (movimiento reducido)</option>' +
            '<option value="no-mobile"' + (h3.intensity === 'no-mobile' ? ' selected' : '') + '>Desactivada en móvil (solo escritorio)</option>' +
          '</select></div>' +
        '</div>' +
      '</div>' +

      '<div class="panel">' +
        '<div class="panel-head">' +
          '<div><h3 class="panel-title">Slides del carrusel Hero</h3><p class="hint">Puedes editar textos, CTAs o agregar fotos opcionales en <code>./assets/banners/</code>.</p></div>' +
          '<button type="button" class="btn btn-primary btn-sm" data-banner-edit="">' + U.icon('plus') + '<span>Nuevo slide</span></button>' +
        '</div>' +
        '<div class="card-grid-2">' +
        banners.map(function (b) {
          return '<div class="panel" style="padding:14px;display:grid;gap:8px;background:var(--bg-soft)">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">' +
              '<span class="badge badge-brand">' + U.escapeHtml(b.kicker || 'Slide #' + (b.order || 1)) + '</span>' +
              '<label class="switch"><input type="checkbox" data-banner-toggle="' + U.escapeHtml(b.id) + '"' + (b.active !== false ? ' checked' : '') + '><span class="switch-track"></span></label>' +
            '</div>' +
            '<strong style="font-family:var(--font-display);font-size:15.5px">' + U.escapeHtml(b.title) + '</strong>' +
            '<p class="hint">' + U.escapeHtml(b.subtitle || '') + '</p>' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:4px">' +
              '<span class="prod-sku">Botón: ' + U.escapeHtml(b.ctaLabel || 'Ver catálogo') + '</span>' +
              '<div class="row-actions">' +
                '<button type="button" class="btn btn-secondary btn-xs" data-banner-edit="' + U.escapeHtml(b.id) + '">Editar</button>' +
                '<button type="button" class="btn btn-danger btn-xs" data-banner-del="' + U.escapeHtml(b.id) + '">Eliminar</button>' +
              '</div>' +
            '</div>' +
          '</div>';
        }).join('') +
        '</div>' +
      '</div>';
  }

  function openBannerDrawer(bannerId) {
    var existing = bannerId ? (S.state.banners || []).filter(function (b) { return b.id === bannerId; })[0] : null;
    var b = existing ? U.clone(existing) : { id: '', kicker: 'Puerto Ordaz · Cake Shop', title: '', subtitle: '', ctaLabel: 'Ver catálogo', ctaHref: '#catalogo', imageDesktop: '', imageMobile: '', order: (S.state.banners || []).length + 1, active: true };
    var body =
      '<input type="hidden" id="bn-id" value="' + U.escapeHtml(b.id) + '">' +
      '<div class="form-row">' +
        '<div class="form-group"><label class="label" for="bn-kicker">Etiqueta superior (kicker)</label><input class="input" id="bn-kicker" value="' + U.escapeHtml(b.kicker || '') + '"></div>' +
        '<div class="form-group"><label class="label" for="bn-order">Orden</label><input class="input tabular" id="bn-order" type="number" value="' + U.escapeHtml(b.order || 0) + '"></div>' +
      '</div>' +
      '<div class="form-group"><label class="label" for="bn-title">Título principal *</label><input class="input" id="bn-title" value="' + U.escapeHtml(b.title || '') + '" placeholder="Texto directo y comercial"></div>' +
      '<div class="form-group"><label class="label" for="bn-sub">Subtítulo</label><textarea class="textarea" id="bn-sub" rows="2">' + U.escapeHtml(b.subtitle || '') + '</textarea></div>' +
      '<div class="form-row">' +
        '<div class="form-group"><label class="label" for="bn-cta-label">Texto del botón</label><input class="input" id="bn-cta-label" value="' + U.escapeHtml(b.ctaLabel || 'Ver catálogo') + '"></div>' +
        '<div class="form-group"><label class="label" for="bn-cta-href">Destino del botón</label><input class="input" id="bn-cta-href" value="' + U.escapeHtml(b.ctaHref || '#catalogo') + '" placeholder="#catalogo o #catalogo?categoria=cajas-domos"></div>' +
      '</div>' +
      '<div class="form-row">' +
        '<div class="form-group"><label class="label" for="bn-img-d">Imagen escritorio (opcional)</label><input class="input" id="bn-img-d" value="' + U.escapeHtml(b.imageDesktop || '') + '" placeholder="./assets/banners/hero-1.webp"></div>' +
        '<div class="form-group"><label class="label" for="bn-img-m">Imagen móvil (opcional)</label><input class="input" id="bn-img-m" value="' + U.escapeHtml(b.imageMobile || '') + '" placeholder="./assets/banners/hero-1-mobile.webp"></div>' +
      '</div>' +
      '<p class="hint">Si dejas los campos de imagen vacíos, este slide mostrará la escena Three.js automáticamente.</p>' +
      '<label class="switch"><input type="checkbox" id="bn-active"' + (b.active !== false ? ' checked' : '') + '><span class="switch-track"></span><span class="switch-label">Slide activo</span></label>';

    openDrawer(existing ? 'Editar slide' : 'Nuevo slide del hero', body,
      '<button type="button" class="btn btn-secondary" data-close-drawer>Cancelar</button>' +
      '<button type="button" class="btn btn-primary" id="bn-save-btn">Guardar slide</button>');
  }

  /* ==========================================================================
     MÓDULO 6: PEDIDOS EN VIVO (Cola FIFO, 3 Acciones, Rechazo, WhatsApp Admin)
     ========================================================================== */
  function orderStatusBadge(st) {
    var map = {
      pendiente: 'badge-brand',
      aceptado: 'badge-ok',
      aceptado_con_condiciones: 'badge-low',
      rechazado: 'badge-danger'
    };
    var label = (S.ORDER_STATUSES.filter(function (x) { return x.id === st; })[0] || { label: st }).label;
    return '<span class="badge ' + (map[st] || 'badge-out') + '">' + U.escapeHtml(label) + '</span>';
  }

  /** Construye el mensaje estructurado de WhatsApp del Administrador hacia el cliente. */
  function buildAdminWhatsappUrl(o) {
    var waPhone = U.formatVePhoneForWa((o.customer && o.customer.phone) || '');
    if (!waPhone) return '';
    var custName = (o.customer && o.customer.name) || 'estimado(a) cliente';
    var isCond = o.status === 'aceptado_con_condiciones';
    var rate = U.isValidRate(o.bcvRate) ? o.bcvRate : BCV.getRate();
    var totalBs = o.totalBs || (rate ? U.round2(o.totalUsd * rate) : null);

    var lines = [
      '*El Punto del Repostero* — Pedido *' + o.code + '*',
      '',
      '¡Hola, ' + custName + '! ' + (isCond
        ? 'Tu pedido ha sido *aceptado con condiciones*.'
        : 'Confirmamos que tu pedido ha sido *aceptado*.')
    ];
    if (isCond && o.adminNote) {
      lines.push('*Condiciones / observación:* ' + o.adminNote);
    }
    lines.push('', '*Detalle de tu pedido:*');
    (o.items || []).forEach(function (it) {
      var sub = U.round2(it.priceUsd * it.qty);
      lines.push('• ' + it.qty + ' × ' + it.name + (it.variantLabel ? ' (' + it.variantLabel + ')' : '') + ' — ' + U.formatUsd(sub));
    });
    lines.push('', '*Total a pagar USD:* ' + U.formatUsd(o.totalUsd));
    if (totalBs && rate) {
      lines.push('*Equivalente en Bolívares:* ' + U.formatBs(totalBs) + ' (Tasa BCV: Bs. ' + U.formatBsNumber(rate) + ')');
    }
    if (o.delivery && o.delivery.mode === 'delivery') {
      lines.push('*Entrega:* Delivery en Puerto Ordaz' + (o.delivery.zone ? ' (' + o.delivery.zone + ')' : ''));
    } else {
      lines.push('*Entrega:* Retiro en nuestro local (Puerto Ordaz)');
    }
    lines.push('', 'Por favor indícanos tu *método de pago* preferido y *la hora aproximada en que pasarás a retirar en el local* para tener todo listo. ¡Gracias por preferirnos!');
    return 'https://wa.me/' + waPhone + '?text=' + encodeURIComponent(lines.join('\n'));
  }

  function openRejectModal(orderId) {
    var o = (S.state.orders || []).filter(function (x) { return x.id === orderId; })[0];
    if (!o) return;
    var body =
      '<h3 class="reject-heading" id="adm-modal-title">¿Está seguro?</h3>' +
      '<p style="font-size:13.5px;color:var(--text-secondary)">Vas a rechazar el pedido <strong class="tabular">' + U.escapeHtml(o.code) + '</strong> de <strong>' + U.escapeHtml((o.customer && o.customer.name) || 'cliente') + '</strong>. El cliente verá el motivo al instante en su teléfono.</p>' +
      '<div class="form-group">' +
        '<label class="label" for="rej-reason">Motivo del rechazo / ¿Por qué? *</label>' +
        '<textarea class="textarea" id="rej-reason" rows="3" maxlength="300" placeholder="Ej. Agotamos el stock de esta presentación hoy…"></textarea>' +
        '<span class="hint" id="rej-err" style="color:var(--state-danger);font-weight:700" hidden>Debes escribir el motivo del rechazo antes de confirmar.</span>' +
      '</div>';
    var foot =
      '<button type="button" class="btn btn-secondary btn-sm" data-close-modal>Cancelar</button>' +
      '<button type="button" class="btn btn-danger btn-sm" id="confirm-reject-btn" data-oid="' + U.escapeHtml(o.id) + '">Confirmar rechazo</button>';
    openAdmModal(body, foot);
    setTimeout(function () { var el = $('rej-reason'); if (el) el.focus(); }, 60);
  }

  function openConditionModal(orderId) {
    var o = (S.state.orders || []).filter(function (x) { return x.id === orderId; })[0];
    if (!o) return;
    var body =
      '<h3 id="adm-modal-title">Aceptar con condiciones</h3>' +
      '<p style="font-size:13.5px;color:var(--text-secondary)">Pedido <strong class="tabular">' + U.escapeHtml(o.code) + '</strong> de <strong>' + U.escapeHtml((o.customer && o.customer.name) || 'cliente') + '</strong>.</p>' +
      '<div class="form-group">' +
        '<label class="label" for="cond-note">Nota de condiciones para el cliente (opcional)</label>' +
        '<textarea class="textarea" id="cond-note" rows="3" maxlength="300" placeholder="Ej. Nos quedan 4 unidades de cacao en lugar de 6; podemos completar con otra presentación.">' + U.escapeHtml(o.adminNote || '') + '</textarea>' +
      '</div>';
    var foot =
      '<button type="button" class="btn btn-secondary btn-sm" data-close-modal>Cancelar</button>' +
      '<button type="button" class="btn btn-primary btn-sm" id="confirm-cond-btn" data-oid="' + U.escapeHtml(o.id) + '">Confirmar con condiciones</button>';
    openAdmModal(body, foot);
    setTimeout(function () { var el = $('cond-note'); if (el) el.focus(); }, 60);
  }

  function renderOrders() {
    var f = state.orderFilter;
    var q = U.normalizeText(f.q);
    // Orden estricto FIFO: más antiguo arriba → más reciente abajo
    var list = (S.state.orders || []).slice().sort(function (a, b) {
      return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
    }).filter(function (o) {
      if (f.status && o.status !== f.status) return false;
      if (q) {
        var hay = U.normalizeText([o.code, o.customer && o.customer.name, o.customer && o.customer.phone, o.notes, o.rejectReason, o.adminNote].join(' '));
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    var cardsHtml = list.map(function (o, idx) {
      var isPending = o.status === 'pendiente';
      var isAccepted = o.status === 'aceptado' || o.status === 'aceptado_con_condiciones';
      var waHref = isAccepted ? buildAdminWhatsappUrl(o) : '';
      var bsTxt = o.totalBs ? U.formatBs(o.totalBs) : (BCV.formatBs(o.totalUsd) || '—');

      return '<article class="order-fifo-card' + (isPending ? ' is-pending' : '') + '">' +
        '<div class="order-fifo-head">' +
          '<div class="order-fifo-id">' +
            '<span class="order-queue-pos tabular">#' + (idx + 1) + ' en cola</span>' +
            '<span class="order-code-big tabular">' + U.escapeHtml(o.code) + '</span>' +
            orderStatusBadge(o.status) +
          '</div>' +
          '<span class="hint tabular">' + U.escapeHtml(U.formatDateTime(o.createdAt)) + '</span>' +
        '</div>' +

        '<div class="order-fifo-grid">' +
          '<div style="display:grid;gap:5px;align-content:start;font-size:13.5px">' +
            '<div><strong>Cliente:</strong> ' + U.escapeHtml((o.customer && o.customer.name) || '—') + '</div>' +
            '<div><strong>Teléfono:</strong> <span class="tabular">' + U.escapeHtml((o.customer && o.customer.phone) || 'No indicado') + '</span></div>' +
            '<div><strong>Entrega:</strong> ' + U.escapeHtml(o.delivery && o.delivery.mode === 'delivery' ? 'Delivery en PZO' : 'Retiro en tienda') + (o.delivery && o.delivery.zone ? ' · ' + U.escapeHtml(o.delivery.zone) : '') + '</div>' +
            '<div><strong>Pago preferido:</strong> ' + U.escapeHtml(o.paymentMethod || '—') + '</div>' +
            (o.notes ? '<div><strong>Nota cliente:</strong> ' + U.escapeHtml(o.notes) + '</div>' : '') +
          '</div>' +
          '<div class="order-fifo-items">' +
            (o.items || []).map(function (it) {
              return '<div class="order-fifo-item-row"><span><strong>' + it.qty + ' ×</strong> ' + U.escapeHtml(it.name) + (it.variantLabel ? ' <span class="hint">(' + U.escapeHtml(it.variantLabel) + ')</span>' : '') + '</span><strong class="tabular">' + U.escapeHtml(U.formatUsd(U.round2(it.priceUsd * it.qty))) + '</strong></div>';
            }).join('') +
            '<div class="order-fifo-totals">' +
              '<strong class="tabular" style="font-size:15px">Total: ' + U.escapeHtml(U.formatUsd(o.totalUsd)) + '</strong>' +
              '<span class="tabular" style="font-weight:700;color:var(--brand-primary-hover)">' + U.escapeHtml(bsTxt) + (o.bcvRate ? ' (BCV ' + U.formatBsNumber(o.bcvRate) + ')' : '') + '</span>' +
            '</div>' +
          '</div>' +
        '</div>' +

        (o.status === 'aceptado_con_condiciones' && o.adminNote ? '<div class="order-cond-box"><strong>Condiciones enviadas:</strong> ' + U.escapeHtml(o.adminNote) + '</div>' : '') +
        (o.status === 'rechazado' && o.rejectReason ? '<div class="order-reject-box"><strong>Motivo del rechazo:</strong> ' + U.escapeHtml(o.rejectReason) + '</div>' : '') +

        '<div class="order-fifo-actions">' +
          (isPending
            ? '<button type="button" class="btn btn-primary btn-sm" data-ord-accept="' + U.escapeHtml(o.id) + '">' + U.icon('check') + '<span>Aceptar</span></button>' +
              '<button type="button" class="btn btn-secondary btn-sm" data-ord-cond="' + U.escapeHtml(o.id) + '">Aceptar con condiciones</button>' +
              '<button type="button" class="btn btn-danger btn-sm" data-ord-reject="' + U.escapeHtml(o.id) + '">Rechazar</button>'
            : '') +
          (isAccepted && waHref
            ? '<a class="btn btn-wa btn-sm" href="' + U.escapeHtml(waHref) + '" target="_blank" rel="noopener noreferrer">' + U.icon('whatsapp') + '<span>Enviar pedido por WhatsApp</span></a>'
            : '') +
          '<button type="button" class="btn btn-ghost btn-xs" data-order-print="' + U.escapeHtml(o.id) + '">' + U.icon('print') + '<span>Ticket</span></button>' +
          '<button type="button" class="btn btn-ghost btn-xs" data-order-copy="' + U.escapeHtml(o.id) + '">' + U.icon('copy') + '<span>Copiar</span></button>' +
          '<button type="button" class="icon-btn" style="margin-left:auto" data-order-del="' + U.escapeHtml(o.id) + '" title="Eliminar pedido">' + U.icon('trash') + '</button>' +
        '</div>' +
      '</article>';
    }).join('');

    return '<div class="panel">' +
      '<div class="panel-head">' +
        '<div><h3 class="panel-title">Cola de Pedidos en Vivo (orden de llegada FIFO)</h3><p class="hint">El primer cliente que realizó su pedido aparece arriba con prioridad; los nuevos se agregan debajo automáticamente.</p></div>' +
        '<div class="quick-actions">' +
          '<button type="button" class="btn btn-soft btn-sm" id="ord-test-sound">' + U.icon('bell') + '<span>Probar sonido</span></button>' +
          '<button type="button" class="btn btn-secondary btn-sm" id="ord-sync-now">' + U.icon('refresh') + '<span>Actualizar</span></button>' +
        '</div>' +
      '</div>' +
      '<div class="filter-bar">' +
        '<input class="input" id="ord-q" type="search" placeholder="Buscar por código, nombre o teléfono…" value="' + U.escapeHtml(f.q) + '">' +
        '<select class="select" id="ord-f-status"><option value="">Todos los estados</option>' +
          S.ORDER_STATUSES.map(function (st) { return '<option value="' + st.id + '"' + (f.status === st.id ? ' selected' : '') + '>' + U.escapeHtml(st.label) + '</option>'; }).join('') +
        '</select>' +
        '<div class="filter-bar-right">' +
          '<button type="button" class="btn btn-secondary btn-sm" id="ord-export-csv">' + U.icon('download') + '<span>Exportar CSV</span></button>' +
          '<button type="button" class="btn btn-primary btn-sm" id="ord-new-manual">' + U.icon('plus') + '<span>Pedido manual</span></button>' +
        '</div>' +
      '</div>' +
      (list.length
        ? '<div class="fifo-orders-list">' + cardsHtml + '</div>'
        : '<p class="hint" style="padding:26px 0;text-align:center">No hay pedidos en esta vista. Los nuevos pedidos aparecerán aquí en tiempo real con alerta sonora.</p>') +
    '</div>';
  }

  function orderSummaryText(o) {
    var lines = [
      'Pedido ' + o.code + ' — El Punto Repostero PZO',
      'Fecha: ' + U.formatDateTime(o.createdAt),
      'Estado: ' + o.status,
      'Cliente: ' + ((o.customer && o.customer.name) || '—') + (o.customer && o.customer.phone ? ' (' + o.customer.phone + ')' : ''),
      'Entrega: ' + (o.delivery && o.delivery.mode === 'delivery' ? 'Delivery' + (o.delivery.zone ? ' — ' + o.delivery.zone : '') : 'Retiro en tienda'),
      'Pago: ' + (o.paymentMethod || '—'),
      '',
      'Productos:'
    ];
    (o.items || []).forEach(function (it) {
      lines.push('• ' + it.qty + ' x ' + it.name + (it.variantLabel ? ' (' + it.variantLabel + ')' : '') + ' — ' + U.formatUsd(U.round2(it.priceUsd * it.qty)));
    });
    lines.push('', 'Total USD: ' + U.formatUsd(o.totalUsd));
    if (o.totalBs && o.bcvRate) lines.push('Total Bs.: ' + U.formatBs(o.totalBs) + ' (Tasa congelada: ' + U.formatBsNumber(o.bcvRate) + ')');
    if (o.notes) lines.push('Notas: ' + o.notes);
    return lines.join('\n');
  }

  function openOrderDetailDrawer(orderId) {
    var o = (S.state.orders || []).filter(function (x) { return x.id === orderId; })[0];
    if (!o) return;
    var waHref = buildAdminWhatsappUrl(o);

    var body =
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">' +
        '<div><strong class="tabular" style="font-size:17px">' + U.escapeHtml(o.code) + '</strong><div class="hint">' + U.escapeHtml(U.formatDateTime(o.createdAt)) + ' · Origen: ' + U.escapeHtml(o.source || 'web') + '</div></div>' +
        '<select class="select" style="width:auto" data-order-status="' + U.escapeHtml(o.id) + '">' +
          S.ORDER_STATUSES.map(function (st) { return '<option value="' + st.id + '"' + (o.status === st.id ? ' selected' : '') + '>' + U.escapeHtml(st.label) + '</option>'; }).join('') +
        '</select>' +
      '</div>' +
      '<div class="info-box is-neutral">' +
        '<div><strong>Cliente:</strong> ' + U.escapeHtml((o.customer && o.customer.name) || '—') + (o.customer && o.customer.phone ? ' · ' + U.escapeHtml(o.customer.phone) : '') + '</div>' +
        '<div><strong>Entrega:</strong> ' + U.escapeHtml(o.delivery && o.delivery.mode === 'delivery' ? 'Delivery en Puerto Ordaz' : 'Retiro en tienda') + (o.delivery && o.delivery.zone ? ' — ' + U.escapeHtml(o.delivery.zone) : '') + '</div>' +
        '<div><strong>Pago preferido:</strong> ' + U.escapeHtml(o.paymentMethod || '—') + '</div>' +
        (o.notes ? '<div><strong>Notas:</strong> ' + U.escapeHtml(o.notes) + '</div>' : '') +
      '</div>' +
      '<table class="adm-table"><thead><tr><th>Producto</th><th>Cant.</th><th>Precio</th><th>Subtotal</th></tr></thead><tbody>' +
        (o.items || []).map(function (it) {
          return '<tr><td><strong>' + U.escapeHtml(it.name) + '</strong><div class="prod-sku">' + U.escapeHtml(it.variantLabel || '') + '</div></td>' +
            '<td class="tabular">' + it.qty + '</td>' +
            '<td class="tabular">' + U.escapeHtml(U.formatUsd(it.priceUsd)) + '</td>' +
            '<td class="tabular"><strong>' + U.escapeHtml(U.formatUsd(U.round2(it.priceUsd * it.qty))) + '</strong></td></tr>';
        }).join('') +
      '</tbody></table>' +
      '<div class="info-box">' +
        '<div style="display:flex;justify-content:space-between;font-size:16px"><strong>Total USD</strong><strong class="tabular">' + U.escapeHtml(U.formatUsd(o.totalUsd)) + '</strong></div>' +
        '<div style="display:flex;justify-content:space-between;margin-top:4px"><span>Total Bs. (tasa congelada al crear pedido' + (o.bcvRate ? ': ' + U.formatBsNumber(o.bcvRate) : '') + ')</span><strong class="tabular">' + U.escapeHtml(o.totalBs ? U.formatBs(o.totalBs) : 'No registrada') + '</strong></div>' +
      '</div>';

    var foot =
      (waHref ? '<a class="btn btn-wa btn-sm" href="' + U.escapeHtml(waHref) + '" target="_blank" rel="noopener noreferrer">' + U.icon('whatsapp') + '<span>WhatsApp cliente</span></a>' : '') +
      '<button type="button" class="btn btn-secondary btn-sm" data-order-copy="' + U.escapeHtml(o.id) + '">' + U.icon('copy') + '<span>Copiar resumen</span></button>' +
      '<button type="button" class="btn btn-primary btn-sm" data-order-print="' + U.escapeHtml(o.id) + '">' + U.icon('print') + '<span>Imprimir ticket</span></button>';

    openDrawer('Detalle de pedido', body, foot);
  }

  function printOrderTicket(orderId) {
    var o = (S.state.orders || []).filter(function (x) { return x.id === orderId; })[0];
    if (!o) return;
    var cfg = S.getConfig();
    $('print-area').innerHTML =
      '<div class="print-head"><div><h2>' + U.escapeHtml(cfg.storeName || 'El Punto Repostero') + ' PZO</h2><div>' + U.escapeHtml(cfg.whatsappDisplay || '') + ' · Puerto Ordaz</div></div>' +
      '<div style="text-align:right"><strong>Pedido ' + U.escapeHtml(o.code) + '</strong><div>' + U.escapeHtml(U.formatDateTime(o.createdAt)) + '</div></div></div>' +
      '<p><strong>Cliente:</strong> ' + U.escapeHtml((o.customer && o.customer.name) || '—') + (o.customer && o.customer.phone ? ' (' + U.escapeHtml(o.customer.phone) + ')' : '') + '<br>' +
      '<strong>Entrega:</strong> ' + U.escapeHtml(o.delivery && o.delivery.mode === 'delivery' ? 'Delivery — ' + (o.delivery.zone || '') : 'Retiro en tienda') + '<br>' +
      '<strong>Pago:</strong> ' + U.escapeHtml(o.paymentMethod || '—') + (o.notes ? '<br><strong>Notas:</strong> ' + U.escapeHtml(o.notes) : '') + '</p>' +
      '<table class="print-table"><thead><tr><th>Producto</th><th>Cant.</th><th>Unit. USD</th><th>Subtotal</th></tr></thead><tbody>' +
        (o.items || []).map(function (it) {
          return '<tr><td>' + U.escapeHtml(it.name + (it.variantLabel ? ' (' + it.variantLabel + ')' : '')) + '</td><td>' + it.qty + '</td><td>' + U.escapeHtml(U.formatUsd(it.priceUsd)) + '</td><td>' + U.escapeHtml(U.formatUsd(U.round2(it.priceUsd * it.qty))) + '</td></tr>';
        }).join('') +
      '</tbody></table>' +
      '<div class="print-totals"><div><strong>Total USD: ' + U.escapeHtml(U.formatUsd(o.totalUsd)) + '</strong></div>' +
        (o.totalBs ? '<div>Total Bs.: ' + U.escapeHtml(U.formatBs(o.totalBs)) + ' (BCV ' + U.escapeHtml(U.formatBsNumber(o.bcvRate)) + ')</div>' : '') +
      '</div>';
    window.print();
  }

  function exportOrdersCsv() {
    var headers = ['codigo', 'fecha', 'estado', 'origen', 'cliente', 'telefono', 'entrega', 'zona', 'pago', 'total_usd', 'tasa_bcv', 'total_bs', 'items', 'notas'];
    var rows = [headers.join(',')];
    (S.state.orders || []).forEach(function (o) {
      var itemsTxt = (o.items || []).map(function (i) { return i.qty + 'x ' + i.name + (i.variantLabel ? ' (' + i.variantLabel + ')' : ''); }).join(' | ');
      rows.push([
        o.code, o.createdAt, o.status, o.source || 'web',
        o.customer && o.customer.name, o.customer && o.customer.phone,
        o.delivery && o.delivery.mode, o.delivery && o.delivery.zone,
        o.paymentMethod, o.totalUsd, o.bcvRate == null ? '' : o.bcvRate, o.totalBs == null ? '' : o.totalBs,
        itemsTxt, o.notes
      ].map(csvCell).join(','));
    });
    U.downloadFile('pedidos-punto-repostero.csv', '\uFEFF' + rows.join('\r\n'), 'text/csv;charset=utf-8');
    U.toast('CSV de pedidos descargado', 'ok');
  }

  function openManualOrderDrawer() {
    var methods = (S.getConfig().paymentMethods || ['Pago Móvil', 'Efectivo USD']);
    state.draftManualOrder = { name: '', phone: '', deliveryMode: 'pickup', zone: '', paymentMethod: methods[0] || '', notes: '', items: [] };
    renderManualOrderDrawer();
  }

  function renderManualOrderDrawer() {
    var d = state.draftManualOrder;
    if (!d) return;
    var prods = S.state.products || [];
    var methods = (S.getConfig().paymentMethods || ['Pago Móvil', 'Efectivo USD']);
    var optionsHtml = '';
    prods.forEach(function (p) {
      (p.variants || []).forEach(function (v) {
        optionsHtml += '<option value="' + U.escapeHtml(p.id + '::' + v.id) + '">' + U.escapeHtml(p.name + ' (' + v.label + ') — ' + U.formatUsd(v.priceUsd)) + '</option>';
      });
    });
    var totalUsd = U.round2(d.items.reduce(function (a, i) { return a + U.round2(i.priceUsd * i.qty); }, 0));

    var body =
      '<div class="form-row">' +
        '<div class="form-group"><label class="label" for="mo-name">Nombre del cliente *</label><input class="input" id="mo-name" value="' + U.escapeHtml(d.name) + '"></div>' +
        '<div class="form-group"><label class="label" for="mo-phone">Teléfono</label><input class="input" id="mo-phone" value="' + U.escapeHtml(d.phone) + '" placeholder="0424-…"></div>' +
      '</div>' +
      '<div class="form-row">' +
        '<div class="form-group"><label class="label" for="mo-del">Modalidad</label><select class="select" id="mo-del"><option value="pickup"' + (d.deliveryMode === 'pickup' ? ' selected' : '') + '>Retiro en tienda</option><option value="delivery"' + (d.deliveryMode === 'delivery' ? ' selected' : '') + '>Delivery</option></select></div>' +
        '<div class="form-group"><label class="label" for="mo-pay">Método de pago</label><select class="select" id="mo-pay">' + methods.map(function (m) { return '<option value="' + U.escapeHtml(m) + '"' + (d.paymentMethod === m ? ' selected' : '') + '>' + U.escapeHtml(m) + '</option>'; }).join('') + '</select></div>' +
      '</div>' +
      '<div class="form-group"><label class="label" for="mo-zone">Zona / referencia (si aplica)</label><input class="input" id="mo-zone" value="' + U.escapeHtml(d.zone) + '"></div>' +
      '<div class="form-group"><label class="label">Agregar producto al pedido</label>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
          '<select class="select" id="mo-pick" style="flex:1;min-width:200px">' + optionsHtml + '</select>' +
          '<input class="input tabular" id="mo-qty" type="number" min="1" value="1" style="width:74px">' +
          '<button type="button" class="btn btn-soft btn-sm" id="mo-add-item">+ Agregar</button>' +
        '</div>' +
      '</div>' +
      (d.items.length
        ? '<table class="adm-table"><thead><tr><th>Ítem</th><th>Cant.</th><th>Sub.</th><th></th></tr></thead><tbody>' +
          d.items.map(function (it, idx) {
            return '<tr><td>' + U.escapeHtml(it.name + ' (' + it.variantLabel + ')') + '</td><td class="tabular">' + it.qty + '</td><td class="tabular">' + U.escapeHtml(U.formatUsd(U.round2(it.priceUsd * it.qty))) + '</td><td><button type="button" class="icon-btn" data-mo-rm="' + idx + '">' + U.icon('trash') + '</button></td></tr>';
          }).join('') + '</tbody></table>'
        : '<p class="hint">Aún no agregas productos a este pedido manual.</p>') +
      '<div class="form-group"><label class="label" for="mo-notes">Notas</label><textarea class="textarea" id="mo-notes" rows="2">' + U.escapeHtml(d.notes) + '</textarea></div>' +
      '<div class="info-box"><strong class="tabular">Total: ' + U.escapeHtml(U.formatUsd(totalUsd)) + '</strong> · <span class="tabular">' + U.escapeHtml(BCV.formatBs(totalUsd) || 'Tasa Bs. por confirmar') + '</span></div>';

    openDrawer('Registrar pedido manual', body,
      '<button type="button" class="btn btn-secondary" data-close-drawer>Cancelar</button>' +
      '<button type="button" class="btn btn-primary" id="mo-save-btn">Guardar pedido</button>');
  }

  /* ==========================================================================
     MÓDULO 7: INSPECTOR DE ASSETS
     ========================================================================== */
  function renderAssets() {
    var rep = state.assetReport;
    if (!rep) return '<div class="panel"><p class="hint">Escaneando imágenes en <code>./assets/</code>…</p></div>';
    return '<div class="panel">' +
      '<div class="panel-head">' +
        '<div><h3 class="panel-title">Inspector de imágenes en <code>./assets/</code></h3><p class="hint">Comprueba automáticamente qué fotos ya están en la carpeta y cuáles faltan por colocar.</p></div>' +
        '<button type="button" class="btn btn-primary btn-sm" id="rescan-assets">' + U.icon('refresh') + '<span>Volver a escanear</span></button>' +
      '</div>' +
      '<div class="kpi-grid" style="margin-bottom:14px">' +
        '<div class="kpi-card"><span class="kpi-label">Total revisados</span><span class="kpi-value tabular">' + rep.items.length + '</span></div>' +
        '<div class="kpi-card"><span class="kpi-label">Cargadas ✓</span><span class="kpi-value tabular" style="color:var(--state-ok-text)">' + rep.loaded + '</span></div>' +
        '<div class="kpi-card is-brand"><span class="kpi-label">Pendientes ✗</span><span class="kpi-value tabular">' + rep.pending + '</span></div>' +
      '</div>' +
      '<div class="table-wrap"><table class="adm-table"><thead><tr><th>Estado</th><th>Sección / Elemento</th><th>Ruta esperada</th><th>Carpeta destino</th><th>Recomendación</th></tr></thead><tbody>' +
      rep.items.map(function (it) {
        var stHtml = rep.scanning
          ? '<span class="badge badge-out">Verificando…</span>'
          : (it.ok
            ? '<span class="badge badge-ok">✓ Cargada (' + it.width + '×' + it.height + ')</span>'
            : '<span class="badge badge-low">✗ Pendiente</span>');
        return '<tr>' +
          '<td>' + stHtml + '</td>' +
          '<td><strong>' + U.escapeHtml(it.name) + '</strong><div class="prod-sku">' + U.escapeHtml(it.group) + '</div></td>' +
          '<td><code>' + U.escapeHtml(it.path) + '</code></td>' +
          '<td><code>' + U.escapeHtml(it.folder) + '</code></td>' +
          '<td class="hint">' + U.escapeHtml(it.rec + ' · ' + it.maxKb) + '</td>' +
        '</tr>';
      }).join('') +
      '</tbody></table></div>' +
    '</div>';
  }

  /* ==========================================================================
     MÓDULO 8: CONFIGURACIÓN, GOOGLE MAPS, PUBLICACIÓN GITHUB Y SUPABASE
     ========================================================================== */
  function renderSettings() {
    var cfg = S.getConfig();
    var maps = cfg.maps || {};
    var bcv = cfg.bcv || {};
    var bcvSt = BCV.getStatus();
    var sb = cfg.supabase || {};
    var sbStatus = S.getSupabaseStatus();
    var sbSession = S.supabase.session();
    var usedBytes = S.getStorageUsageBytes();
    var usedKb = Math.round(usedBytes / 1024);
    var pct = Math.min(100, Math.round((usedKb / 5000) * 100));
    var meterCls = pct > 80 ? 'is-danger' : (pct > 55 ? 'is-warn' : '');

    var dayOrder = [1, 2, 3, 4, 5, 6, 0];
    var schedHtml = dayOrder.map(function (d) {
      var rule = (cfg.schedule || []).filter(function (x) { return Number(x.day) === d; })[0] || { day: d, closed: true, open: '08:00', close: '17:00' };
      return '<div class="schedule-edit-row" data-sched-day="' + d + '">' +
        '<strong>' + U.escapeHtml(U.DAY_LABELS[d]) + '</strong>' +
        '<label class="check-row"><input type="checkbox" data-sc-closed' + (rule.closed ? ' checked' : '') + '><span>Cerrado</span></label>' +
        '<input class="input tabular" type="time" data-sc-open value="' + U.escapeHtml(rule.open || '08:00') + '"' + (rule.closed ? ' disabled' : '') + '>' +
        '<input class="input tabular" type="time" data-sc-close value="' + U.escapeHtml(rule.close || '17:00') + '"' + (rule.closed ? ' disabled' : '') + '>' +
      '</div>';
    }).join('');

    return '' +
      /* Publicación en GitHub Pages + Respaldos */
      '<div class="panel">' +
        '<div class="panel-head"><h3 class="panel-title">Publicación en GitHub Pages y Respaldos</h3></div>' +
        '<div class="info-box" style="margin-bottom:14px">' +
          '<strong>Cómo se publican los cambios:</strong> sin servidor ni Supabase conectado, todo lo que editas se guarda en el <code>localStorage</code> de este navegador. Para que tus clientes vean precios y productos nuevos en cualquier teléfono, pulsa <strong>Exportar catalog-data.js</strong>, reemplaza el archivo <code>./js/catalog-data.js</code> en tu repositorio y sube el cambio a GitHub.' +
        '</div>' +
        '<div class="quick-actions" style="margin-bottom:14px">' +
          '<button type="button" class="btn btn-primary btn-sm" data-action="open-export">' + U.icon('download') + '<span>Exportar catalog-data.js</span></button>' +
          '<button type="button" class="btn btn-secondary btn-sm" id="cfg-export-json">' + U.icon('download') + '<span>Exportar respaldo (.json)</span></button>' +
          '<label class="btn btn-secondary btn-sm" style="cursor:pointer">' + U.icon('upload') + '<span>Importar respaldo (.json)</span><input type="file" id="cfg-import-json" accept=".json,application/json" hidden></label>' +
          '<select class="select" id="cfg-import-mode" style="width:auto;padding:6px 10px;font-size:12.5px"><option value="replace">Al importar: Reemplazar todo</option><option value="merge">Al importar: Fusionar por ID</option></select>' +
          '<button type="button" class="btn btn-danger btn-sm" id="cfg-reset-btn">' + (state.resetArmed ? 'Confirmar: restaurar datos iniciales' : 'Restaurar datos iniciales') + '</button>' +
        '</div>' +
        '<div>' +
          '<div style="display:flex;justify-content:space-between;font-size:12.5px"><span>Uso de <code>localStorage</code> en este navegador</span><strong class="tabular">' + usedKb + ' KB / ~5.000 KB (' + pct + '%)</strong></div>' +
          '<div class="meter-bar"><div class="meter-fill ' + meterCls + '" style="width:' + pct + '%"></div></div>' +
          '<p class="hint">Si supera el 60%, mueve las imágenes subidas a <code>./assets/productos/</code> para mantener la web liviana.</p>' +
        '</div>' +
      '</div>' +

      /* Ubicación y Google Maps */
      '<div class="panel">' +
        '<div class="panel-head"><h3 class="panel-title">Ubicación y Google Maps</h3><span class="badge ' + (maps.showPendingNotice ? 'badge-low' : 'badge-ok') + '">' + (maps.showPendingNotice ? 'Pin en verificación' : 'Pin verificado') + '</span></div>' +
        '<div class="info-box is-neutral" style="margin-bottom:14px">' +
          '<strong>Cuando Google apruebe la ficha del negocio</strong> (suele tardar unos días):' +
          '<ol>' +
            '<li>Busca <strong>El Punto Repostero</strong> en Google Maps y pulsa <em>Compartir → Insertar un mapa</em>.</li>' +
            '<li>Copia el HTML del <code>&lt;iframe&gt;</code> completo (o solo el enlace <code>https://www.google.com/maps/embed?...</code>) y pégalo abajo.</li>' +
            '<li>Desactiva el aviso de verificación, guarda y vuelve a exportar <code>catalog-data.js</code>.</li>' +
          '</ol>' +
        '</div>' +
        '<div style="display:grid;gap:12px">' +
          '<div class="form-group"><label class="label" for="cfg-maps-addr">Dirección visible en el catálogo</label><input class="input" id="cfg-maps-addr" value="' + U.escapeHtml(maps.addressText || '') + '"></div>' +
          '<div class="form-group"><label class="label" for="cfg-maps-raw">Pega aquí el enlace embed o el código &lt;iframe&gt; completo de Google Maps</label>' +
            '<textarea class="textarea" id="cfg-maps-raw" rows="2" placeholder=\'<iframe src="https://www.google.com/maps/embed?..." ...></iframe>\'>' + U.escapeHtml(maps.embedUrl || '') + '</textarea>' +
            '<span class="hint" id="cfg-maps-msg">Se extrae automáticamente el <code>src</code> del iframe y se valida que sea de Google Maps (<code>https://</code>).</span>' +
          '</div>' +
          '<div class="form-group"><label class="label" for="cfg-maps-link">Enlace directo del botón "Abrir en Google Maps"</label><input class="input" id="cfg-maps-link" value="' + U.escapeHtml(maps.mapsLink || '') + '"></div>' +
          '<label class="switch"><input type="checkbox" id="cfg-maps-pending"' + (maps.showPendingNotice ? ' checked' : '') + '><span class="switch-track"></span><span class="switch-label">Mostrar aviso de pin en verificación en el catálogo</span></label>' +
          '<div class="form-group"><label class="label" for="cfg-maps-notice">Texto del aviso</label><input class="input" id="cfg-maps-notice" value="' + U.escapeHtml(maps.pendingNotice || '') + '"></div>' +
          '<iframe class="maps-preview" id="cfg-maps-preview" title="Previsualización de mapa" loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="' + U.escapeHtml(U.safeUrl(maps.embedUrl) || '') + '"></iframe>' +
          '<div><button type="button" class="btn btn-primary btn-sm" id="cfg-save-maps">Guardar ubicación y Maps</button></div>' +
        '</div>' +
      '</div>' +

      /* Datos de la tienda y horarios */
      '<div class="panel">' +
        '<div class="panel-head"><h3 class="panel-title">Datos de la tienda, redes y horario</h3></div>' +
        '<div style="display:grid;gap:12px">' +
          '<div class="form-row">' +
            '<div class="form-group"><label class="label" for="cfg-name">Nombre comercial</label><input class="input" id="cfg-name" value="' + U.escapeHtml(cfg.storeName || '') + '"></div>' +
            '<div class="form-group"><label class="label" for="cfg-sub">Subtítulo</label><input class="input" id="cfg-sub" value="' + U.escapeHtml(cfg.storeSubtitle || '') + '"></div>' +
          '</div>' +
          '<div class="form-row">' +
            '<div class="form-group"><label class="label" for="cfg-wa-num">WhatsApp (solo dígitos con 58)</label><input class="input tabular" id="cfg-wa-num" value="' + U.escapeHtml(cfg.whatsappNumber || '') + '"></div>' +
            '<div class="form-group"><label class="label" for="cfg-wa-disp">WhatsApp visible</label><input class="input tabular" id="cfg-wa-disp" value="' + U.escapeHtml(cfg.whatsappDisplay || '') + '"></div>' +
          '</div>' +
          '<div class="form-row">' +
            '<div class="form-group"><label class="label" for="cfg-ig-h">Instagram (@usuario)</label><input class="input" id="cfg-ig-h" value="' + U.escapeHtml(cfg.instagramHandle || '') + '"></div>' +
            '<div class="form-group"><label class="label" for="cfg-ig-u">Instagram URL</label><input class="input" id="cfg-ig-u" value="' + U.escapeHtml(cfg.instagramUrl || '') + '"></div>' +
          '</div>' +
          '<div class="form-row">' +
            '<div class="form-group"><label class="label" for="cfg-tt-h">TikTok (@usuario)</label><input class="input" id="cfg-tt-h" value="' + U.escapeHtml(cfg.tiktokHandle || '') + '"></div>' +
            '<div class="form-group"><label class="label" for="cfg-tt-u">TikTok URL</label><input class="input" id="cfg-tt-u" value="' + U.escapeHtml(cfg.tiktokUrl || '') + '"></div>' +
          '</div>' +
          '<div class="form-group"><label class="label" for="cfg-payments">Métodos de pago aceptados (separados por coma)</label><input class="input" id="cfg-payments" value="' + U.escapeHtml((cfg.paymentMethods || []).join(', ')) + '"></div>' +
          '<div class="form-group"><span class="label">Horario semanal (zona horaria America/Caracas)</span><div class="schedule-edit-grid" id="cfg-schedule-grid">' + schedHtml + '</div></div>' +
          '<div><button type="button" class="btn btn-primary btn-sm" id="cfg-save-store">Guardar datos y horario</button></div>' +
        '</div>' +
      '</div>' +

      /* Tasa BCV */
      '<div class="panel">' +
        '<div class="panel-head"><h3 class="panel-title">Tasa BCV</h3><span class="badge ' + (bcvSt.source === 'live' ? 'badge-ok' : 'badge-brand') + '">' + U.escapeHtml(bcvSt.sourceLabel) + '</span></div>' +
        '<div style="display:grid;gap:12px">' +
          '<div class="form-row">' +
            '<div class="form-group"><label class="label" for="cfg-bcv-mode">Modo de consulta</label><select class="select" id="cfg-bcv-mode"><option value="auto"' + (bcv.mode !== 'manual' ? ' selected' : '') + '>Automática (API + caché)</option><option value="manual"' + (bcv.mode === 'manual' ? ' selected' : '') + '>Manual</option></select></div>' +
            '<div class="form-group"><label class="label" for="cfg-bcv-rate">Tasa manual / respaldo (Bs. por USD)</label><input class="input tabular" id="cfg-bcv-rate" type="number" step="0.01" min="0" value="' + U.escapeHtml(bcv.manualRate || '') + '"></div>' +
          '</div>' +
          '<div class="info-box is-neutral tabular">' +
            '<strong>Estado actual:</strong> ' + U.escapeHtml(U.isValidRate(bcvSt.rate) ? U.formatBs(bcvSt.rate) : 'Sin tasa') +
            ' · Fuente: ' + U.escapeHtml(bcvSt.sourceLabel) +
            (bcvSt.endpoint ? ' (' + U.escapeHtml(bcvSt.endpoint) + ')' : '') +
            (bcvSt.updatedAt ? ' · Última consulta: ' + U.escapeHtml(U.formatDateTime(bcvSt.updatedAt)) : '') +
            (bcvSt.error ? '<div style="color:var(--state-danger);margin-top:4px">' + U.escapeHtml(bcvSt.error) + '</div>' : '') +
          '</div>' +
          '<div class="quick-actions">' +
            '<button type="button" class="btn btn-primary btn-sm" id="cfg-save-bcv">Guardar ajustes BCV</button>' +
            '<button type="button" class="btn btn-secondary btn-sm" id="cfg-test-bcv">' + U.icon('refresh') + '<span>Probar sincronización</span></button>' +
          '</div>' +
        '</div>' +
      '</div>' +

      /* Acceso y Seguridad */
      '<div class="panel">' +
        '<div class="panel-head"><h3 class="panel-title">Acceso y seguridad</h3>' +
          (S.supabase.isActive() && S.supabase.hasSession() ? '<span class="badge badge-ok">Supabase Auth activo</span>' : '') +
        '</div>' +
        (S.supabase.isActive()
          ? '<div class="info-box is-neutral">Sesión verificada con <strong>Supabase Auth + RLS</strong>' + (sbSession && sbSession.email ? ' (' + U.escapeHtml(sbSession.email) + ')' : '') + '. Ninguna contraseña se guarda en el código del sitio. Para cambiar tu contraseña, hazlo desde el panel de Supabase → <em>Authentication → Users</em>.</div>'
          : '<div class="info-box is-warn" style="margin-bottom:12px"><strong>Modo local:</strong> las claves locales solo protegen la interfaz en este navegador. Para producción multiusuario activa Supabase Auth abajo.</div>' +
            '<div class="form-row">' +
              '<div class="form-group"><label class="label" for="cfg-new-pass">Nueva clave local (solo este navegador)</label><input class="input" id="cfg-new-pass" type="password" placeholder="Mínimo 6 caracteres"></div>' +
              '<div class="form-group" style="justify-content:end"><button type="button" class="btn btn-secondary btn-sm" id="cfg-change-pass">Actualizar clave local</button></div>' +
            '</div>') +
      '</div>' +

      /* Migración a Supabase */
      '<div class="panel">' +
        '<div class="panel-head"><h3 class="panel-title">Supabase (tiempo real multiusuario + seguridad real)</h3><span class="badge ' + (sbStatus.ok ? 'badge-ok' : 'badge-out') + '">' + U.escapeHtml(sbStatus.message) + '</span></div>' +
        '<div class="info-box is-neutral" style="margin-bottom:12px">' +
          'Cuando quieras actualizar precios desde cualquier teléfono y recibir pedidos en vivo sin volver a subir archivos a GitHub: crea un proyecto gratis en Supabase, ejecuta <code>./supabase-schema.sql</code> en su SQL Editor, crea tu usuario en Authentication y agrégalo a la tabla <code>admin_users</code>. Nunca pegues la clave <code>service_role</code> aquí.' +
        '</div>' +
        '<div style="display:grid;gap:12px">' +
          '<div class="form-row">' +
            '<div class="form-group"><label class="label" for="sb-url">SUPABASE_URL</label><input class="input" id="sb-url" value="' + U.escapeHtml(sb.url || '') + '" placeholder="https://tu-proyecto.supabase.co"></div>' +
            '<div class="form-group"><label class="label" for="sb-key">SUPABASE_ANON_KEY / Publishable Key (pública)</label><input class="input" id="sb-key" value="' + U.escapeHtml(sb.anonKey || '') + '" placeholder="sb_publishable_… o eyJhbGciOi…"></div>' +
          '</div>' +
          '<label class="switch"><input type="checkbox" id="sb-enabled"' + (sb.enabled && (cfg.storage && cfg.storage.mode === 'supabase') ? ' checked' : '') + '><span class="switch-track"></span><span class="switch-label">Activar modo Supabase</span></label>' +
          '<div class="quick-actions">' +
            '<button type="button" class="btn btn-primary btn-sm" id="sb-save">Guardar credenciales</button>' +
            '<button type="button" class="btn btn-secondary btn-sm" id="sb-test">Probar conexión</button>' +
          '</div>' +
          '<div class="form-row" style="padding-top:10px;border-top:1px solid var(--border-light)">' +
            '<div class="form-group"><label class="label" for="sb-email">Correo admin (Supabase Auth)</label><input class="input" id="sb-email" type="email" value="' + U.escapeHtml((sbSession && sbSession.email) || '') + '" placeholder="admin@tudominio.com"></div>' +
            '<div class="form-group"><label class="label" for="sb-pass">Contraseña Auth</label><input class="input" id="sb-pass" type="password" placeholder="••••••••"></div>' +
          '</div>' +
          '<div class="quick-actions">' +
            (S.supabase.hasSession()
              ? '<button type="button" class="btn btn-primary btn-sm" id="sb-push-all">Subir catálogo actual a Supabase</button>' +
                '<button type="button" class="btn btn-secondary btn-sm" id="sb-fetch-orders">Cargar pedidos desde Supabase</button>' +
                '<button type="button" class="btn btn-ghost btn-sm" id="sb-signout">Cerrar sesión Supabase</button>'
              : '<button type="button" class="btn btn-soft btn-sm" id="sb-signin">Iniciar sesión en Supabase Auth</button>') +
          '</div>' +
        '</div>' +
      '</div>';
  }

  /* ---------------- Drawer de Publicación / Exportar catalog-data.js ---------------- */
  function openExportDrawer() {
    var exp = S.exportCatalogDataJs({ includeOrders: false });
    state.lastExport = exp;
    var body =
      '<div class="info-box">' +
        '<strong>Pasos para publicar en GitHub Pages:</strong>' +
        '<ol>' +
          '<li>Descarga <code>catalog-data.js</code> con el botón de abajo.</li>' +
          '<li>Reemplaza el archivo <code>./js/catalog-data.js</code> de tu carpeta del proyecto.</li>' +
          '<li>Sube el cambio a GitHub (<code>git add</code> → <code>git commit</code> → <code>git push</code>, o súbelo desde la web de GitHub).</li>' +
          '<li>En ~1–2 minutos todos tus clientes verán los cambios actualizados.</li>' +
        '</ol>' +
      '</div>' +
      '<div class="form-group">' +
        '<span class="label">Código generado (' + U.escapeHtml(exp.exportedAt) + ')</span>' +
        '<textarea class="code-preview" id="export-code-box" readonly>' + U.escapeHtml(exp.code) + '</textarea>' +
      '</div>' +
      '<p class="hint">Por privacidad, este archivo público incluye categorías, marcas, banners, productos y configuración, pero <strong>no</strong> incluye los pedidos de clientes.</p>';

    var foot =
      '<button type="button" class="btn btn-secondary btn-sm" id="exp-copy-btn">' + U.icon('copy') + '<span>Copiar código</span></button>' +
      '<button type="button" class="btn btn-primary btn-sm" id="exp-download-btn">' + U.icon('download') + '<span>Descargar catalog-data.js</span></button>' +
      '<button type="button" class="btn btn-soft btn-sm" id="exp-mark-done">' + U.icon('check') + '<span>Ya subí estos cambios</span></button>';

    openDrawer('Publicar cambios en GitHub Pages', body, foot);
  }

  /* ---------------- Render de pestaña actual ---------------- */
  function renderCurrentTab() {
    var host = $('adm-content');
    if (!host) return;
    if (state.tab === 'dashboard') host.innerHTML = renderDashboard();
    else if (state.tab === 'products') host.innerHTML = renderProducts();
    else if (state.tab === 'categories') host.innerHTML = renderCategories();
    else if (state.tab === 'brands') host.innerHTML = renderBrands();
    else if (state.tab === 'banners') host.innerHTML = renderBanners();
    else if (state.tab === 'orders') host.innerHTML = renderOrders();
    else if (state.tab === 'assets') host.innerHTML = renderAssets();
    else if (state.tab === 'settings') host.innerHTML = renderSettings();
    host.classList.remove('adm-tab-enter');
    void host.offsetWidth;
    host.classList.add('adm-tab-enter');
  }

  /* ---------------- Hidratar íconos estáticos ---------------- */
  function hydrateStaticIcons() {
    document.querySelectorAll('[data-ico]').forEach(function (el) {
      el.innerHTML = U.icon(el.getAttribute('data-ico'));
    });
    var map = {
      'login-pass-toggle': 'eye',
      'sidebar-close': 'close',
      'sidebar-open': 'menu',
      'adm-bcv-refresh': 'refresh',
      'dirty-ico': 'alert',
      'new-order-bell': 'bell',
      'adm-drawer-close': 'close'
    };
    Object.keys(map).forEach(function (id) {
      var el = $(id);
      if (el) el.innerHTML = U.icon(map[id]);
    });
  }

  /* ---------------- Fallback de imágenes rotas en el panel ---------------- */
  function setupErrorFallback() {
    document.addEventListener('error', function (e) {
      var img = e.target;
      if (!img || img.tagName !== 'IMG') return;
      if (img.hasAttribute('data-adm-fb')) {
        var wrap = img.parentElement;
        if (wrap) {
          var tmp = document.createElement('div');
          tmp.innerHTML = U.placeholderHtml('', 'cupcake');
          if (tmp.firstChild) wrap.replaceChild(tmp.firstChild, img);
        }
      } else if (img.hasAttribute('data-adm-brand-fb')) {
        var box = img.parentElement;
        if (box) box.innerHTML = '<span class="hint">Logo pendiente (' + U.escapeHtml(img.getAttribute('data-adm-brand-fb')) + ')</span>';
      }
    }, true);
  }

  /* ---------------- Eventos del panel ---------------- */
  function bindEvents() {
    // Login
    $('login-pass-toggle').addEventListener('click', function () {
      var inp = $('login-password');
      var show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      this.innerHTML = U.icon(show ? 'eyeOff' : 'eye');
    });
    $('login-form').addEventListener('submit', function (e) {
      e.preventDefault();
      U.unlockAudio();
      U.requestNotificationPermission();
      var pw = $('login-password').value;
      var remember = $('login-remember').checked;
      var err = $('login-error');
      var btn = $('login-submit-btn');

      if (isSupabaseAuthMode()) {
        var email = $('login-email').value.trim();
        if (!email || !pw) {
          err.textContent = 'Ingresa tu correo y contraseña de Supabase.';
          err.hidden = false;
          return;
        }
        err.hidden = true;
        if (btn) { btn.disabled = true; btn.textContent = 'Ingresando al panel…'; }
        S.supabase.signIn(email, pw, remember).then(function (sess) {
          return S.supabase.verifyAdmin().then(function (check) {
            if (check.isAdmin) {
              state.authed = true;
              enterAdmin(true);
              return;
            }
            if (check.tableMissing) {
              state.authed = true;
              U.toast('Sesión válida. Falta ejecutar supabase-schema.sql en Supabase.', 'warn');
              enterAdmin(true);
              return;
            }
            S.supabase.signOut();
            err.textContent = 'Tu correo y contraseña son válidos en Supabase, pero tu usuario aún no está en la tabla admin_users. Ejecuta en Supabase SQL Editor: insert into public.admin_users (user_id, email) values (\'' + sess.user_id + '\', \'' + sess.email + '\');';
            err.hidden = false;
          });
        }, function (authErr) {
          err.textContent = formatAuthError(authErr);
          err.hidden = false;
          $('login-password').select();
        }).then(function () {
          if (btn) { btn.disabled = false; btn.textContent = 'Ingresar al panel'; }
        });
        return;
      }

      // Modo puramente local (sin Supabase): usa hash guardado en este navegador
      var storedHash = S.get(PASS_KEY, null);
      if (!storedHash) {
        if (pw.length < 6) {
          err.textContent = 'Modo local sin clave configurada: escribe una clave nueva de al menos 6 caracteres para crearla en este navegador.';
          err.hidden = false;
          return;
        }
        S.set(PASS_KEY, hashPassword(pw));
        err.hidden = true;
        saveLocalSession(remember);
        U.toast('Clave local creada en este navegador', 'ok');
        enterAdmin(true);
        return;
      }
      if (hashPassword(pw) === storedHash) {
        err.hidden = true;
        saveLocalSession(remember);
        enterAdmin(true);
      } else {
        err.textContent = 'Clave incorrecta. Intenta de nuevo.';
        err.hidden = false;
        $('login-password').select();
      }
    });

    $('logout-btn').addEventListener('click', function () {
      if (state.unsubOrders) { try { state.unsubOrders(); } catch (e) {} state.unsubOrders = null; }
      clearSession();
      $('admin-app').hidden = true;
      $('login-screen').classList.remove('is-entering');
      $('login-screen').hidden = false;
      configureLoginScreen();
      $('login-password').value = '';
      ($('login-email') && !isSupabaseAuthMode() ? $('login-password') : ($('login-email') || $('login-password'))).focus();
    });

    if ($('new-order-go-btn')) {
      $('new-order-go-btn').addEventListener('click', function () {
        $('new-order-banner').hidden = true;
        switchTab('orders');
      });
    }
    if ($('new-order-dismiss')) {
      $('new-order-dismiss').addEventListener('click', function () {
        $('new-order-banner').hidden = true;
      });
    }

    if ($('sb-seed-btn')) {
      $('sb-seed-btn').addEventListener('click', function () {
        var b = this;
        b.disabled = true;
        b.textContent = 'Subiendo…';
        S.supabase.pushAll().then(function () {
          U.toast('Catálogo inicial subido a Supabase', 'ok');
          syncChrome();
          renderCurrentTab();
        }, function (err) {
          U.toast('Error al subir: ' + ((err && err.message) || 'revisa admin_users'), 'error');
        }).then(function () {
          b.disabled = false;
          b.textContent = 'Subir catálogo inicial a Supabase';
        });
      });
    }

    // Navegación sidebar y barra superior
    $('sidebar-nav').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-tab]');
      if (btn) switchTab(btn.getAttribute('data-tab'));
    });
    $('sidebar-open').addEventListener('click', openSidebar);
    $('sidebar-close').addEventListener('click', closeSidebar);
    $('adm-drawer-close').addEventListener('click', closeDrawer);
    $('adm-backdrop').addEventListener('click', function () { closeDrawer(); closeSidebar(); });
    $('top-export-btn').addEventListener('click', openExportDrawer);
    $('dirty-export-btn').addEventListener('click', openExportDrawer);
    $('apply-published-btn').addEventListener('click', function () {
      if (!window.confirm('Esto cargará los datos nuevos de js/catalog-data.js y reemplazará los cambios pendientes en este navegador (tus pedidos se conservarán). ¿Continuar?')) return;
      S.applyPublished().then(function () { U.toast('Versión publicada cargada', 'ok'); syncChrome(); renderCurrentTab(); });
    });
    $('adm-bcv-refresh').addEventListener('click', function () {
      BCV.refreshRate(true).then(function (st) {
        U.toast(st.source === 'live' ? 'BCV actualizado: ' + U.formatBs(st.rate) : 'Tasa BCV: ' + st.sourceLabel, st.source === 'live' ? 'ok' : '');
      });
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (state.modalOpen) closeAdmModal();
        else if (state.drawerOpen) closeDrawer();
        if (state.sidebarOpen) closeSidebar();
      }
    });

    // Desbloquear audio en la primera interacción del administrador
    document.addEventListener('pointerdown', function onceUnlock() {
      U.unlockAudio();
      document.removeEventListener('pointerdown', onceUnlock);
    }, { passive: true });

    // Delegación general de clics
    document.addEventListener('click', function (e) {
      var t = e.target;

      if (t.closest('[data-close-modal]') || t === $('adm-modal')) { closeAdmModal(); return; }
      if (t.closest('[data-close-drawer]')) { closeDrawer(); return; }
      var goTab = t.closest('[data-go-tab]');
      if (goTab) { switchTab(goTab.getAttribute('data-go-tab')); return; }

      var act = t.closest('[data-action]');
      if (act) {
        var name = act.getAttribute('data-action');
        if (name === 'new-product') openProductDrawer(null);
        else if (name === 'open-export') openExportDrawer();
        return;
      }

      // Dashboard BCV rápido
      if (t.closest('#dash-bcv-save')) {
        var mode = $('dash-bcv-mode').value;
        var rate = U.toNumber($('dash-bcv-rate').value, 0);
        if (mode === 'manual' && !U.isValidRate(rate)) { U.toast('Ingresa una tasa mayor a 0', 'error'); return; }
        safeSave(function () { return S.patchConfig({ bcv: { mode: mode, manualRate: rate } }); }, 'Tasa BCV actualizada')
          .then(function () { return BCV.refreshRate(mode === 'auto'); })
          .then(function () { renderCurrentTab(); });
        return;
      }
      if (t.closest('#dash-bcv-refresh') || t.closest('#cfg-test-bcv')) {
        BCV.refreshRate(true).then(function (st) {
          syncChrome();
          renderCurrentTab();
          U.toast(st.source === 'live' ? 'Sincronizado: ' + U.formatBs(st.rate) : 'Resultado: ' + st.sourceLabel, st.source === 'live' ? 'ok' : '');
        });
        return;
      }

      // Productos: editar, duplicar, eliminar, CSV
      var pEdit = t.closest('[data-prod-edit]');
      if (pEdit) { openProductDrawer(pEdit.getAttribute('data-prod-edit')); return; }
      var pDup = t.closest('[data-prod-dup]');
      if (pDup) {
        var orig = (S.state.products || []).filter(function (x) { return x.id === pDup.getAttribute('data-prod-dup'); })[0];
        if (!orig) return;
        var copy = U.clone(orig);
        copy.id = U.uid('p'); copy.name = orig.name + ' (copia)'; copy.slug = U.slugify(copy.name);
        copy.variants = (copy.variants || []).map(function (v) { v.id = U.uid('v'); return v; });
        var list = U.clone(S.state.products || []); list.push(copy);
        safeSave(function () { return S.saveProducts(list); }, 'Producto duplicado').then(function () { renderCurrentTab(); });
        return;
      }
      var pDel = t.closest('[data-prod-del]');
      if (pDel) {
        var id = pDel.getAttribute('data-prod-del');
        var item = (S.state.products || []).filter(function (x) { return x.id === id; })[0];
        if (!item || !window.confirm('¿Eliminar "' + item.name + '" del catálogo?')) return;
        safeSave(function () { return S.saveProducts((S.state.products || []).filter(function (x) { return x.id !== id; })); }, 'Producto eliminado').then(function () { renderCurrentTab(); });
        return;
      }
      if (t.closest('#prod-export-csv')) { exportProductsCsv(); return; }

      // Drawer producto: SKU, ruta sugerida, variantes, guardar
      if (t.closest('#pf-gen-sku') && state.draftProduct) {
        var slug = U.slugify(state.draftProduct.name || 'PRD').slice(0, 3).toUpperCase() || 'PRD';
        var sku = slug + '-' + String(Math.floor(100 + Math.random() * 900));
        state.draftProduct.sku = sku;
        $('pf-sku').value = sku;
        return;
      }
      if (t.closest('#pf-add-img-url') && state.draftProduct) {
        var inp = $('pf-image-add');
        var u = inp ? inp.value.trim() : '';
        if (!u) { U.toast('Escribe una ruta local o URL https://', 'error'); return; }
        state.draftProduct.images = U.productImages(state.draftProduct);
        if (state.draftProduct.images.length >= 3) { U.toast('Máximo 3 imágenes por producto', 'warn'); return; }
        state.draftProduct.images.push(u);
        state.draftProduct.image = state.draftProduct.images[0] || '';
        renderProductDrawer();
        return;
      }
      if (t.closest('#pf-suggest-img') && state.draftProduct) {
        state.draftProduct.images = U.productImages(state.draftProduct);
        if (state.draftProduct.images.length >= 3) { U.toast('Máximo 3 imágenes por producto', 'warn'); return; }
        var n = state.draftProduct.images.length;
        var baseSlug = U.slugify(state.draftProduct.name) || 'producto';
        var sug = './assets/productos/' + baseSlug + (n > 0 ? '-' + (n + 1) : '') + '.webp';
        state.draftProduct.images.push(sug);
        state.draftProduct.image = state.draftProduct.images[0] || '';
        renderProductDrawer();
        return;
      }
      var imgMove = t.closest('[data-img-move]');
      if (imgMove && state.draftProduct) {
        var slotEl = imgMove.closest('[data-img-idx]');
        var idxM = parseInt(slotEl.getAttribute('data-img-idx'), 10);
        var toM = idxM + parseInt(imgMove.getAttribute('data-img-move'), 10);
        var arrM = U.productImages(state.draftProduct);
        if (toM >= 0 && toM < arrM.length) {
          var tmpM = arrM[idxM]; arrM[idxM] = arrM[toM]; arrM[toM] = tmpM;
          state.draftProduct.images = arrM;
          state.draftProduct.image = arrM[0] || '';
          renderProductDrawer();
        }
        return;
      }
      if (t.closest('[data-img-del]') && state.draftProduct) {
        var slotDel = t.closest('[data-img-idx]');
        var idxD = parseInt(slotDel.getAttribute('data-img-idx'), 10);
        var arrD = U.productImages(state.draftProduct);
        arrD.splice(idxD, 1);
        state.draftProduct.images = arrD;
        state.draftProduct.image = arrD[0] || '';
        renderProductDrawer();
        return;
      }
      if (t.closest('#pf-add-variant') && state.draftProduct) {
        state.draftProduct.variants.push({ id: U.uid('v'), label: '', sku: '', priceUsd: 0, stockStatus: 'available', stockQty: null });
        renderProductDrawer();
        return;
      }
      var vPreset = t.closest('[data-v-preset]');
      if (vPreset && state.draftProduct) {
        var presets = vPreset.getAttribute('data-v-preset') === 'weights'
          ? ['100 g', '250 g', '500 g', '1 kg']
          : ['Unidad', 'Media docena', 'Docena'];
        state.draftProduct.variants = presets.map(function (lbl) {
          return { id: U.uid('v'), label: lbl, sku: '', priceUsd: 1, stockStatus: 'available', stockQty: 10 };
        });
        renderProductDrawer();
        return;
      }
      var vMove = t.closest('[data-v-move]');
      if (vMove && state.draftProduct) {
        var rowEl = vMove.closest('[data-v-idx]');
        var idx = parseInt(rowEl.getAttribute('data-v-idx'), 10);
        var to = idx + parseInt(vMove.getAttribute('data-v-move'), 10);
        var vs = state.draftProduct.variants;
        if (to >= 0 && to < vs.length) { var tmp = vs[idx]; vs[idx] = vs[to]; vs[to] = tmp; renderProductDrawer(); }
        return;
      }
      if (t.closest('[data-v-del]') && state.draftProduct) {
        var rIdx = parseInt(t.closest('[data-v-idx]').getAttribute('data-v-idx'), 10);
        if (state.draftProduct.variants.length > 1) { state.draftProduct.variants.splice(rIdx, 1); renderProductDrawer(); }
        return;
      }
      if (t.closest('#pf-save-btn')) { saveDraftProduct(); return; }

      // Categorías
      var cEdit = t.closest('[data-cat-edit]');
      if (cEdit) { openCategoryDrawer(cEdit.getAttribute('data-cat-edit') || null); return; }
      var cDel = t.closest('[data-cat-del]');
      if (cDel) { openCategoryDeleteDrawer(cDel.getAttribute('data-cat-del')); return; }
      var pickIco = t.closest('[data-pick-icon]');
      if (pickIco) {
        var ic = pickIco.getAttribute('data-pick-icon');
        $('cf-icon').value = ic;
        document.querySelectorAll('.icon-pick-btn').forEach(function (b) { b.classList.toggle('is-selected', b === pickIco); });
        return;
      }
      if (t.closest('#cf-save-btn')) {
        var cName = $('cf-name').value.trim();
        if (!cName) { U.toast('Escribe el nombre de la categoría', 'error'); return; }
        var cid = $('cf-id').value.trim();
        var cSlug = U.slugify($('cf-slug').value.trim() || cName) || U.uid('cat');
        var listC = U.clone(S.state.categories || []);
        var objC = { id: cid || cSlug, name: cName, slug: cSlug, icon: $('cf-icon').value || 'tag', description: $('cf-desc').value.trim(), order: parseInt($('cf-order').value, 10) || 0, active: $('cf-active').checked };
        var foundC = false;
        listC = listC.map(function (x) { if (x.id === objC.id) { foundC = true; return objC; } return x; });
        if (!foundC) listC.push(objC);
        safeSave(function () { return S.saveCategories(listC); }, 'Categoría guardada').then(function (ok) { if (ok) { closeDrawer(); renderCurrentTab(); } });
        return;
      }
      var confDelC = t.closest('#confirm-cat-del');
      if (confDelC) {
        var delId = confDelC.getAttribute('data-id');
        var targetId = $('del-cat-target').value;
        var nextProds = U.clone(S.state.products || []).map(function (p) { if (p.categoryId === delId) p.categoryId = targetId; return p; });
        var nextCats = (S.state.categories || []).filter(function (c) { return c.id !== delId; });
        safeSave(function () { return S.saveProducts(nextProds).then(function () { return S.saveCategories(nextCats); }); }, 'Categoría eliminada y productos reasignados').then(function (ok) { if (ok) { closeDrawer(); renderCurrentTab(); } });
        return;
      }

      // Marcas
      var bEdit = t.closest('[data-brand-edit]');
      if (bEdit) { openBrandDrawer(bEdit.getAttribute('data-brand-edit') || null); return; }
      var bDel = t.closest('[data-brand-del]');
      if (bDel) {
        var bid = bDel.getAttribute('data-brand-del');
        if (!window.confirm('¿Eliminar esta marca aliada?')) return;
        safeSave(function () { return S.saveBrands((S.state.brands || []).filter(function (x) { return x.id !== bid; })); }, 'Marca eliminada').then(function () { renderCurrentTab(); });
        return;
      }
      if (t.closest('#bf-save-btn')) {
        var bName = $('bf-name').value.trim();
        if (!bName) { U.toast('Escribe el nombre de la marca', 'error'); return; }
        var bId = $('bf-id').value.trim() || U.slugify(bName) || U.uid('brand');
        var objB = { id: bId, name: bName, logo: $('bf-logo').value.trim(), url: $('bf-url').value.trim(), order: parseInt($('bf-order').value, 10) || 0, active: $('bf-active').checked };
        var listB = U.clone(S.state.brands || []), foundB = false;
        listB = listB.map(function (x) { if (x.id === objB.id) { foundB = true; return objB; } return x; });
        if (!foundB) listB.push(objB);
        safeSave(function () { return S.saveBrands(listB); }, 'Marca guardada').then(function (ok) { if (ok) { closeDrawer(); renderCurrentTab(); } });
        return;
      }

      // Banners
      var bnEdit = t.closest('[data-banner-edit]');
      if (bnEdit) { openBannerDrawer(bnEdit.getAttribute('data-banner-edit') || null); return; }
      var bnDel = t.closest('[data-banner-del]');
      if (bnDel) {
        var bnid = bnDel.getAttribute('data-banner-del');
        if (!window.confirm('¿Eliminar este slide del hero?')) return;
        safeSave(function () { return S.saveBanners((S.state.banners || []).filter(function (x) { return x.id !== bnid; })); }, 'Slide eliminado').then(function () { renderCurrentTab(); });
        return;
      }
      if (t.closest('#bn-save-btn')) {
        var bnTitle = $('bn-title').value.trim();
        if (!bnTitle) { U.toast('Escribe el título del slide', 'error'); return; }
        var bnId = $('bn-id').value.trim() || U.uid('hero');
        var objBn = {
          id: bnId, kicker: $('bn-kicker').value.trim(), title: bnTitle, subtitle: $('bn-sub').value.trim(),
          ctaLabel: $('bn-cta-label').value.trim() || 'Ver catálogo', ctaHref: $('bn-cta-href').value.trim() || '#catalogo',
          imageDesktop: $('bn-img-d').value.trim(), imageMobile: $('bn-img-m').value.trim(),
          order: parseInt($('bn-order').value, 10) || 0, active: $('bn-active').checked
        };
        var listBn = U.clone(S.state.banners || []), foundBn = false;
        listBn = listBn.map(function (x) { if (x.id === objBn.id) { foundBn = true; return objBn; } return x; });
        if (!foundBn) listBn.push(objBn);
        safeSave(function () { return S.saveBanners(listBn); }, 'Slide guardado').then(function (ok) { if (ok) { closeDrawer(); renderCurrentTab(); } });
        return;
      }

      // Pedidos en vivo: Aceptar / Aceptar con condiciones / Rechazar / Sonido / Sync
      var ordAcc = t.closest('[data-ord-accept]');
      if (ordAcc) {
        var aid = ordAcc.getAttribute('data-ord-accept');
        ordAcc.disabled = true;
        S.updateOrder(aid, { status: 'aceptado', rejectReason: '', adminNote: '' }).then(function () {
          U.toast('Pedido aceptado y notificado al cliente', 'ok');
          syncChrome(); renderCurrentTab();
        }, function (err) {
          U.toast('Error al aceptar: ' + ((err && err.message) || 'revisa Supabase'), 'error');
          renderCurrentTab();
        });
        return;
      }
      var ordCond = t.closest('[data-ord-cond]');
      if (ordCond) { openConditionModal(ordCond.getAttribute('data-ord-cond')); return; }
      var ordRej = t.closest('[data-ord-reject]');
      if (ordRej) { openRejectModal(ordRej.getAttribute('data-ord-reject')); return; }

      if (t.closest('#confirm-cond-btn')) {
        var cOid = t.closest('#confirm-cond-btn').getAttribute('data-oid');
        var note = ($('cond-note') ? $('cond-note').value : '').trim();
        S.updateOrder(cOid, { status: 'aceptado_con_condiciones', adminNote: note, rejectReason: '' }).then(function () {
          closeAdmModal();
          U.toast('Pedido aceptado con condiciones', 'ok');
          syncChrome(); renderCurrentTab();
        }, function (err) {
          U.toast('Error: ' + ((err && err.message) || ''), 'error');
        });
        return;
      }

      if (t.closest('#confirm-reject-btn')) {
        var rOid = t.closest('#confirm-reject-btn').getAttribute('data-oid');
        var reason = ($('rej-reason') ? $('rej-reason').value : '').trim();
        if (!reason) {
          if ($('rej-err')) $('rej-err').hidden = false;
          if ($('rej-reason')) $('rej-reason').focus();
          return;
        }
        S.updateOrder(rOid, { status: 'rechazado', rejectReason: reason, adminNote: '' }).then(function () {
          closeAdmModal();
          U.toast('Pedido rechazado y motivo enviado al cliente');
          syncChrome(); renderCurrentTab();
        }, function (err) {
          U.toast('Error: ' + ((err && err.message) || ''), 'error');
        });
        return;
      }

      if (t.closest('#ord-test-sound')) {
        U.unlockAudio();
        U.playAlertSound('new-order');
        U.toast('Sonido de alerta activado', 'ok');
        return;
      }
      if (t.closest('#ord-sync-now')) {
        if (!S.supabase.isActive() || !S.supabase.hasSession()) { U.toast('Sin sesión activa de Supabase', 'warn'); return; }
        S.supabase.fetchOrders().then(function (ords) {
          S.saveOrders(ords);
          syncChrome(); renderCurrentTab();
          U.toast('Cola sincronizada (' + ords.length + ' pedidos)', 'ok');
        }, function (err) { U.toast(err.message, 'error'); });
        return;
      }

      var oView = t.closest('[data-order-view]');
      if (oView) { openOrderDetailDrawer(oView.getAttribute('data-order-view')); return; }
      var oDel = t.closest('[data-order-del]');
      if (oDel) {
        if (!window.confirm('¿Eliminar este pedido del historial?')) return;
        S.deleteOrder(oDel.getAttribute('data-order-del')).then(function () { U.toast('Pedido eliminado'); syncChrome(); renderCurrentTab(); });
        return;
      }
      var oCopy = t.closest('[data-order-copy]');
      if (oCopy) {
        var oObj = (S.state.orders || []).filter(function (x) { return x.id === oCopy.getAttribute('data-order-copy'); })[0];
        if (oObj) U.copyText(orderSummaryText(oObj)).then(function (ok) { U.toast(ok ? 'Resumen copiado' : 'No se pudo copiar', ok ? 'ok' : 'error'); });
        return;
      }
      var oPrint = t.closest('[data-order-print]');
      if (oPrint) { printOrderTicket(oPrint.getAttribute('data-order-print')); return; }
      if (t.closest('#ord-export-csv')) { exportOrdersCsv(); return; }
      if (t.closest('#ord-new-manual')) { openManualOrderDrawer(); return; }

      // Pedido manual
      if (t.closest('#mo-add-item') && state.draftManualOrder) {
        var val = $('mo-pick').value, qty = Math.max(1, parseInt($('mo-qty').value, 10) || 1);
        var parts = val.split('::');
        var prod = (S.state.products || []).filter(function (p) { return p.id === parts[0]; })[0];
        var vari = prod && (prod.variants || []).filter(function (v) { return v.id === parts[1]; })[0];
        if (prod && vari) {
          state.draftManualOrder.items.push({ productId: prod.id, variantId: vari.id, name: prod.name, variantLabel: vari.label, sku: vari.sku || prod.sku || '', qty: qty, priceUsd: U.round2(vari.priceUsd) });
          renderManualOrderDrawer();
        }
        return;
      }
      var moRm = t.closest('[data-mo-rm]');
      if (moRm && state.draftManualOrder) {
        state.draftManualOrder.items.splice(parseInt(moRm.getAttribute('data-mo-rm'), 10), 1);
        renderManualOrderDrawer();
        return;
      }
      if (t.closest('#mo-save-btn') && state.draftManualOrder) {
        var d = state.draftManualOrder;
        if (!d.name.trim()) { U.toast('Escribe el nombre del cliente', 'error'); return; }
        if (!d.items.length) { U.toast('Agrega al menos un producto', 'error'); return; }
        var totUsd = U.round2(d.items.reduce(function (a, i) { return a + U.round2(i.priceUsd * i.qty); }, 0));
        var bst = BCV.getStatus();
        var rate = U.isValidRate(bst.rate) ? bst.rate : null;
        S.addOrder({
          status: 'pendiente', source: 'manual', acceptedPolicies: true,
          customer: { name: d.name.trim(), phone: d.phone.trim() },
          delivery: { mode: d.deliveryMode, zone: d.zone.trim() },
          paymentMethod: d.paymentMethod, notes: d.notes.trim(),
          items: d.items, totalUsd: totUsd, bcvRate: rate, bcvSource: rate ? bst.sourceLabel : '',
          totalBs: rate ? U.round2(totUsd * rate) : null
        }).then(function () { closeDrawer(); syncChrome(); renderCurrentTab(); U.toast('Pedido manual registrado', 'ok'); });
        return;
      }

      // Inspector de Assets
      if (t.closest('#rescan-assets')) { runAssetScan(); return; }

      // Export drawer
      if (t.closest('#exp-download-btn') && state.lastExport) {
        U.downloadFile('catalog-data.js', state.lastExport.code, 'text/javascript;charset=utf-8');
        U.toast('catalog-data.js descargado', 'ok');
        return;
      }
      if (t.closest('#exp-copy-btn') && state.lastExport) {
        U.copyText(state.lastExport.code).then(function (ok) { U.toast(ok ? 'Código copiado al portapapeles' : 'No se pudo copiar', ok ? 'ok' : 'error'); });
        return;
      }
      if (t.closest('#exp-mark-done') && state.lastExport) {
        S.markPublished(state.lastExport.exportedAt);
        closeDrawer();
        syncChrome();
        U.toast('Cambios marcados como publicados', 'ok');
        return;
      }

      // Configuración: Maps, Tienda, BCV, Clave, Respaldos, Supabase
      if (t.closest('#cfg-save-maps')) {
        var ext = extractMapsEmbedUrl($('cfg-maps-raw').value);
        if (!ext.ok) { U.toast(ext.error, 'error'); return; }
        $('cfg-maps-raw').value = ext.url;
        $('cfg-maps-preview').src = ext.url;
        safeSave(function () {
          return S.patchConfig({
            maps: {
              addressText: $('cfg-maps-addr').value.trim(),
              embedUrl: ext.url,
              mapsLink: $('cfg-maps-link').value.trim(),
              showPendingNotice: $('cfg-maps-pending').checked,
              pendingNotice: $('cfg-maps-notice').value.trim(),
              status: $('cfg-maps-pending').checked ? 'pending_verification' : 'verified'
            }
          });
        }, 'Ubicación y Google Maps guardados').then(function () { renderCurrentTab(); });
        return;
      }

      if (t.closest('#cfg-save-store')) {
        var sched = [];
        document.querySelectorAll('[data-sched-day]').forEach(function (row) {
          sched.push({
            day: parseInt(row.getAttribute('data-sched-day'), 10),
            closed: row.querySelector('[data-sc-closed]').checked,
            open: row.querySelector('[data-sc-open]').value || '08:00',
            close: row.querySelector('[data-sc-close]').value || '17:00'
          });
        });
        var pays = $('cfg-payments').value.split(',').map(function (x) { return x.trim(); }).filter(Boolean);
        safeSave(function () {
          return S.patchConfig({
            storeName: $('cfg-name').value.trim() || 'El Punto Repostero',
            storeSubtitle: $('cfg-sub').value.trim() || 'Cake Shop',
            whatsappNumber: $('cfg-wa-num').value.replace(/\D/g, '') || '584249230730',
            whatsappDisplay: $('cfg-wa-disp').value.trim() || '+58 424-923-0730',
            instagramHandle: $('cfg-ig-h').value.trim(),
            instagramUrl: $('cfg-ig-u').value.trim(),
            tiktokHandle: $('cfg-tt-h').value.trim(),
            tiktokUrl: $('cfg-tt-u').value.trim(),
            paymentMethods: pays.length ? pays : ['Pago Móvil', 'Efectivo USD'],
            schedule: sched
          });
        }, 'Datos de la tienda y horario guardados');
        return;
      }

      if (t.closest('#cfg-save-bcv')) {
        var bMode = $('cfg-bcv-mode').value;
        var bRate = U.toNumber($('cfg-bcv-rate').value, 0);
        if (bMode === 'manual' && !U.isValidRate(bRate)) { U.toast('Ingresa una tasa manual válida', 'error'); return; }
        safeSave(function () { return S.patchConfig({ bcv: { mode: bMode, manualRate: bRate } }); }, 'Ajustes de tasa BCV guardados')
          .then(function () { return BCV.refreshRate(bMode === 'auto'); })
          .then(function () { syncChrome(); renderCurrentTab(); });
        return;
      }

      if (t.closest('#cfg-change-pass')) {
        var np = $('cfg-new-pass').value;
        if (!np || np.length < 6) { U.toast('La clave debe tener al menos 6 caracteres', 'error'); return; }
        S.set(PASS_KEY, hashPassword(np));
        $('cfg-new-pass').value = '';
        U.toast('Clave local actualizada en este navegador', 'ok');
        return;
      }

      if (t.closest('#cfg-export-json')) {
        U.downloadFile('respaldo-punto-repostero.json', S.exportBackupJson(), 'application/json;charset=utf-8');
        U.toast('Respaldo JSON descargado', 'ok');
        return;
      }

      if (t.closest('#cfg-reset-btn')) {
        if (!state.resetArmed) {
          state.resetArmed = true;
          renderCurrentTab();
          U.toast('Pulsa de nuevo para confirmar la restauración', 'warn');
          setTimeout(function () { if (state.resetArmed) { state.resetArmed = false; if (state.tab === 'settings') renderCurrentTab(); } }, 7000);
          return;
        }
        state.resetArmed = false;
        S.resetToDefaults({ keepOrders: false }).then(function () {
          U.toast('Datos restaurados desde js/catalog-data.js', 'ok');
          syncChrome(); renderCurrentTab();
        });
        return;
      }

      // Supabase
      if (t.closest('#sb-save')) {
        var url = $('sb-url').value.trim(), key = $('sb-key').value.trim(), en = $('sb-enabled').checked;
        if (en && (!url || !key)) { U.toast('Ingresa SUPABASE_URL y SUPABASE_ANON_KEY para activarlo', 'error'); return; }
        safeSave(function () {
          return S.patchConfig({ storage: { mode: en ? 'supabase' : 'local' }, supabase: { url: url, anonKey: key, enabled: en } });
        }, 'Configuración de Supabase guardada').then(function () { renderCurrentTab(); });
        return;
      }
      if (t.closest('#sb-test')) {
        S.supabase.testConnection().then(function (st) { U.toast(st.message, 'ok'); renderCurrentTab(); }, function (err) { U.toast(err.message, 'error'); renderCurrentTab(); });
        return;
      }
      if (t.closest('#sb-signin')) {
        S.supabase.signIn($('sb-email').value.trim(), $('sb-pass').value).then(function () {
          U.toast('Sesión de Supabase Auth iniciada', 'ok'); renderCurrentTab();
        }, function (err) { U.toast('Error Auth: ' + err.message, 'error'); });
        return;
      }
      if (t.closest('#sb-signout')) { S.supabase.signOut(); U.toast('Sesión de Supabase cerrada'); renderCurrentTab(); return; }
      if (t.closest('#sb-push-all')) {
        S.supabase.pushAll().then(function () { U.toast('Catálogo subido a Supabase', 'ok'); }, function (err) { U.toast(err.message, 'error'); });
        return;
      }
      if (t.closest('#sb-fetch-orders')) {
        S.supabase.fetchOrders().then(function (ords) {
          S.saveOrders(ords);
          U.toast(ords.length + ' pedido(s) sincronizados desde Supabase', 'ok');
          syncChrome();
        }, function (err) { U.toast(err.message, 'error'); });
        return;
      }
    });

    // Inputs y cambios (filtros, toggles, borrador de producto, Maps en vivo, archivos)
    var onProdSearch = U.debounce(function (val) { state.prodFilter.q = val; renderCurrentTab(); }, 150);
    var onOrderSearch = U.debounce(function (val) { state.orderFilter.q = val; renderCurrentTab(); }, 150);

    document.addEventListener('input', function (e) {
      var t = e.target;
      if (t.id === 'prod-q') { onProdSearch(t.value); return; }
      if (t.id === 'ord-q') { onOrderSearch(t.value); return; }

      // Borrador de producto en vivo
      if (state.draftProduct) {
        var p = state.draftProduct;
        if (t.id === 'pf-name') { p.name = t.value; updateProductPreview(); return; }
        if (t.id === 'pf-sku') { p.sku = t.value; return; }
        if (t.id === 'pf-desc') { p.description = t.value; return; }
        if (t.id === 'pf-order') { p.order = parseInt(t.value, 10) || 0; return; }
        if (t.hasAttribute('data-vf')) {
          var row = t.closest('[data-v-idx]');
          var idx = parseInt(row.getAttribute('data-v-idx'), 10);
          var field = t.getAttribute('data-vf');
          var v = p.variants[idx];
          if (v) {
            v[field] = field === 'priceUsd' ? U.toNumber(t.value, 0) : (field === 'stockQty' ? (t.value === '' ? null : parseInt(t.value, 10)) : t.value);
            if (field === 'priceUsd') {
              var bsEl = row.querySelector('[data-v-bs]');
              if (bsEl) bsEl.textContent = 'Equivalente Bs.: ' + (BCV.formatBs(v.priceUsd) || '—');
              if (idx === 0) updateProductPreview();
            }
          }
          return;
        }
      }

      // Borrador de pedido manual
      if (state.draftManualOrder) {
        if (t.id === 'mo-name') state.draftManualOrder.name = t.value;
        else if (t.id === 'mo-phone') state.draftManualOrder.phone = t.value;
        else if (t.id === 'mo-zone') state.draftManualOrder.zone = t.value;
        else if (t.id === 'mo-notes') state.draftManualOrder.notes = t.value;
      }

      // Auto-generar slug de categoría al escribir nombre
      if (t.id === 'cf-name' && $('cf-id') && !$('cf-id').value) {
        $('cf-slug').value = U.slugify(t.value);
      }

      // Previsualización en vivo del extractor de Google Maps
      if (t.id === 'cfg-maps-raw') {
        var ext = extractMapsEmbedUrl(t.value);
        var msg = $('cfg-maps-msg');
        if (ext.ok) {
          if (msg) msg.textContent = '✓ Enlace de Google Maps válido detectado.';
          var prev = $('cfg-maps-preview');
          if (prev && prev.src !== ext.url) prev.src = ext.url;
        } else if (msg) {
          msg.textContent = ext.error;
        }
      }
    });

    document.addEventListener('change', function (e) {
      var t = e.target;

      // Filtros
      if (t.id === 'prod-f-cat') { state.prodFilter.cat = t.value; renderCurrentTab(); return; }
      if (t.id === 'prod-f-brand') { state.prodFilter.brand = t.value; renderCurrentTab(); return; }
      if (t.id === 'prod-f-status') { state.prodFilter.status = t.value; renderCurrentTab(); return; }
      if (t.id === 'prod-f-sort') { state.prodFilter.sort = t.value; renderCurrentTab(); return; }
      if (t.id === 'ord-f-status') { state.orderFilter.status = t.value; renderCurrentTab(); return; }

      // Toggles inline
      if (t.hasAttribute('data-prod-toggle')) {
        var pid = t.getAttribute('data-prod-toggle');
        var list = U.clone(S.state.products || []).map(function (p) { if (p.id === pid) p.active = t.checked; return p; });
        safeSave(function () { return S.saveProducts(list); }, t.checked ? 'Producto activado' : 'Producto ocultado');
        return;
      }
      if (t.hasAttribute('data-cat-toggle')) {
        var cid = t.getAttribute('data-cat-toggle');
        var cList = U.clone(S.state.categories || []).map(function (c) { if (c.id === cid) c.active = t.checked; return c; });
        safeSave(function () { return S.saveCategories(cList); }, t.checked ? 'Categoría activada' : 'Categoría ocultada');
        return;
      }
      if (t.hasAttribute('data-brand-toggle')) {
        var bid = t.getAttribute('data-brand-toggle');
        var bList = U.clone(S.state.brands || []).map(function (b) { if (b.id === bid) b.active = t.checked; return b; });
        safeSave(function () { return S.saveBrands(bList); }, t.checked ? 'Marca activada' : 'Marca ocultada');
        return;
      }
      if (t.hasAttribute('data-banner-toggle')) {
        var bnid = t.getAttribute('data-banner-toggle');
        var bnList = U.clone(S.state.banners || []).map(function (b) { if (b.id === bnid) b.active = t.checked; return b; });
        safeSave(function () { return S.saveBanners(bnList); }, t.checked ? 'Slide activado' : 'Slide desactivado');
        return;
      }

      // Escena 3D config
      if (t.id === 'h3-enabled' || t.id === 'h3-intensity') {
        safeSave(function () {
          return S.patchConfig({ hero3d: { enabled: $('h3-enabled').checked, intensity: $('h3-intensity').value } });
        }, 'Ajustes de escena 3D guardados');
        return;
      }

      // Estado de pedido
      if (t.hasAttribute('data-order-status')) {
        var oid = t.getAttribute('data-order-status');
        S.updateOrderStatus(oid, t.value).then(function () { U.toast('Estado actualizado', 'ok'); syncChrome(); renderCurrentTab(); });
        return;
      }

      // Borrador de producto selects y checkboxes
      if (state.draftProduct) {
        var dp = state.draftProduct;
        if (t.id === 'pf-cat') { dp.categoryId = t.value; updateProductPreview(); return; }
        if (t.id === 'pf-brand') { dp.brandId = t.value; return; }
        if (t.id === 'pf-active') { dp.active = t.checked; return; }
        if (t.id === 'pf-featured') { dp.featured = t.checked; return; }
        if (t.hasAttribute('data-pf-badge')) {
          var bk = t.getAttribute('data-pf-badge');
          dp.badges = (dp.badges || []).filter(function (x) { return x !== bk; });
          if (t.checked) dp.badges.push(bk);
          return;
        }
        if (t.hasAttribute('data-vf')) {
          var idx = parseInt(t.closest('[data-v-idx]').getAttribute('data-v-idx'), 10);
          if (dp.variants[idx]) { dp.variants[idx][t.getAttribute('data-vf')] = t.value; if (idx === 0) updateProductPreview(); }
          return;
        }
        if (t.id === 'pf-upload-img' && t.files && t.files.length) {
          dp.images = U.productImages(dp);
          var remaining = Math.max(0, 3 - dp.images.length);
          if (!remaining) { U.toast('Ya alcanzaste el máximo de 3 imágenes', 'warn'); t.value = ''; return; }
          var selectedFiles = Array.prototype.slice.call(t.files, 0, remaining);
          U.toast('Subiendo ' + selectedFiles.length + ' foto(s)…');
          var uploader = (S.supabase && S.supabase.uploadImage)
            ? function (f) { return S.supabase.uploadImage(f, 'productos', { maxSide: 1000, quality: 0.82 }); }
            : function (f) { return compressImageFile(f).then(function (r) { return { url: r.dataUrl, cloud: false, kb: r.kb }; }); };
          Promise.all(selectedFiles.map(uploader)).then(function (results) {
            var cloudCount = 0;
            results.forEach(function (res) {
              if (dp.images.length < 3 && res && res.url) dp.images.push(res.url);
              if (res && res.cloud) cloudCount++;
            });
            dp.image = dp.images[0] || '';
            t.value = '';
            renderProductDrawer();
            U.toast(cloudCount ? (cloudCount + ' foto(s) subida(s) a Supabase Storage') : (results.length + ' foto(s) agregada(s)'), 'ok');
          }, function (err) { t.value = ''; U.toast(err.message, 'error'); });
          return;
        }
      }

      // Subir logo de marca (a Supabase Storage si está activo, o comprimido)
      if (t.id === 'bf-upload-logo' && t.files && t.files[0]) {
        var logoUp = (S.supabase && S.supabase.uploadImage)
          ? S.supabase.uploadImage(t.files[0], 'marcas', { maxSide: 600, keepTransparency: true })
          : compressImageFile(t.files[0]).then(function (r) { return { url: r.dataUrl, cloud: false, kb: r.kb }; });
        logoUp.then(function (res) {
          $('bf-logo').value = res.url;
          U.toast(res.cloud ? 'Logo subido a Supabase Storage' : 'Logo comprimido (' + res.kb + ' KB)', 'ok');
        }, function (err) { U.toast(err.message, 'error'); });
        return;
      }

      // Pedido manual selects
      if (state.draftManualOrder) {
        if (t.id === 'mo-del') state.draftManualOrder.deliveryMode = t.value;
        else if (t.id === 'mo-pay') state.draftManualOrder.paymentMethod = t.value;
      }

      // Horario: checkbox cerrado deshabilita inputs de hora
      if (t.hasAttribute('data-sc-closed')) {
        var sRow = t.closest('[data-sched-day]');
        if (sRow) {
          sRow.querySelector('[data-sc-open]').disabled = t.checked;
          sRow.querySelector('[data-sc-close]').disabled = t.checked;
        }
        return;
      }

      // Importar CSV productos
      if (t.id === 'prod-import-csv' && t.files && t.files[0]) {
        importProductsCsv(t.files[0]);
        t.value = '';
        return;
      }

      // Importar respaldo JSON
      if (t.id === 'cfg-import-json' && t.files && t.files[0]) {
        var mode = $('cfg-import-mode') ? $('cfg-import-mode').value : 'replace';
        var reader = new FileReader();
        reader.onload = function () {
          S.importBackupJson(reader.result, mode).then(function (res) {
            U.toast('Respaldo importado (' + res.counts.products + ' productos)', 'ok');
            syncChrome(); renderCurrentTab();
          }, function (err) { U.toast(err.message, 'error'); });
        };
        reader.readAsText(t.files[0], 'utf-8');
        t.value = '';
      }
    });

    // Sincronización en vivo (pedidos nuevos desde index.html u cambios en otra pestaña)
    window.addEventListener('pr:bcv', function () {
      syncChrome();
      if (state.tab === 'dashboard' || state.tab === 'products' || state.tab === 'settings') renderCurrentTab();
    });
    S.on(function (evt) {
      if (!state.authed) return;
      syncChrome();
      if (evt.remote) {
        renderCurrentTab();
        if (evt.keys && evt.keys.indexOf('orders') > -1) U.toast('Nuevo pedido recibido desde el catálogo', 'ok');
      }
    });
  }

  function handleIncomingNewOrder(ord) {
    U.playAlertSound('new-order');
    U.notifyUser('¡Pedido nuevo! · ' + ord.code, ((ord.customer && ord.customer.name) || 'Cliente') + ' · ' + U.formatUsd(ord.totalUsd));
    U.toast('¡Pedido nuevo! ' + ord.code + ' — ' + ((ord.customer && ord.customer.name) || ''), 'ok');
    var banner = $('new-order-banner'), txt = $('new-order-banner-text');
    if (banner && txt) {
      txt.innerHTML = '<strong>¡Pedido nuevo!</strong> Código <span class="tabular">' + U.escapeHtml(ord.code) + '</span> · ' + U.escapeHtml((ord.customer && ord.customer.name) || 'Cliente') + ' (' + U.escapeHtml(U.formatUsd(ord.totalUsd)) + ')';
      banner.hidden = false;
    }
    syncChrome();
    if (state.tab === 'orders' || state.tab === 'dashboard') renderCurrentTab();
  }

  function startAdminRealtimeOrders() {
    if (state.unsubOrders) { try { state.unsubOrders(); } catch (e) {} state.unsubOrders = null; }
    if (!S.supabase.isActive() || !S.supabase.hasSession()) return;
    S.supabase.fetchOrders().then(function (ords) {
      if (Array.isArray(ords)) {
        S.saveOrders(ords);
        syncChrome();
        if (state.tab === 'dashboard' || state.tab === 'orders') renderCurrentTab();
      }
      state.unsubOrders = S.supabase.subscribeAdminOrders({
        onNewOrder: handleIncomingNewOrder,
        onSync: function () {
          syncChrome();
          if (state.tab === 'dashboard' || state.tab === 'orders') renderCurrentTab();
        }
      });
    }, function () { /* tabla pedidos aún no creada o sin red */ });
  }

  function enterAdmin(animateLogin) {
    function revealApp() {
      $('login-screen').hidden = true;
      $('login-screen').classList.remove('is-entering');
      var app = $('admin-app');
      app.hidden = false;
      app.classList.add('is-arriving');
      setTimeout(function () { app.classList.remove('is-arriving'); }, 650);
      syncChrome();
      switchTab('dashboard');
      runAssetScan();
      startAdminRealtimeOrders();
    }
    if (animateLogin && !$('login-screen').hidden) {
      $('login-screen').classList.add('is-entering');
      setTimeout(revealApp, 360);
    } else {
      revealApp();
    }
  }

  function init() {
    hydrateStaticIcons();
    hydrateLogos();
    setupErrorFallback();
    bindEvents();
    // Registrar Service Worker PWA cuando el panel corre en HTTPS/HTTP (ej. GitHub Pages)
    if ('serviceWorker' in navigator && /^https?:/i.test(window.location.protocol)) {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    }

    S.loadAll().then(function () {
      BCV.init();
      configureLoginScreen();
      if (checkSession()) {
        if (isSupabaseAuthMode()) {
          S.supabase.verifyAdmin().then(function (check) {
            if (check.isAdmin || check.tableMissing) {
              state.authed = true;
              enterAdmin();
            } else {
              clearSession();
              $('login-screen').hidden = false;
              $('admin-app').hidden = true;
            }
          });
        } else {
          state.authed = true;
          enterAdmin();
        }
      } else {
        $('login-screen').hidden = false;
        $('admin-app').hidden = true;
      }
    });
  }

  // Exporta helper puro para pruebas unitarias (sin exponer credenciales)
  window.PRAdminUtils = { extractMapsEmbedUrl: extractMapsEmbedUrl };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
