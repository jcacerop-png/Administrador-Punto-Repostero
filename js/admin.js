/* ==========================================================================
   El Punto Repostero · Panel de Administración
   100% intuitivo, sin código visible, acceso rápido solo con contraseña,
   subida directa desde galería, Google Maps sencillo y notificaciones en vivo.
   ========================================================================== */
(function () {
  'use strict';

  var U = window.PRUtils;
  var S = window.PRStore;
  var BCV = window.BCVService;

  var ACCT_KEY = 'admin_account_email';
  var SOUND_KEY = 'admin_notif_sound';
  var MAX_CAROUSEL = 5;

  var TAB_TITLES = {
    dashboard: 'Resumen',
    orders: 'Pedidos',
    products: 'Productos',
    banners: 'Carrusel de inicio',
    categories: 'Categorías',
    brands: 'Marcas aliadas',
    settings: 'Configuración'
  };

  var state = {
    authed: false,
    tab: 'dashboard',
    drawerOpen: false,
    sidebarOpen: false,
    notifOpen: false,
    prodFilter: { q: '', cat: '', brand: '', status: '', sort: 'order' },
    orderFilter: { q: '', status: '' },
    draftProduct: null,
    draftManualOrder: null,
    draftSlide: null,
    draftBrand: null,
    activeAlertOrder: null,
    uploading: false,
    swReg: null
  };

  function $(id) { return document.getElementById(id); }

  /* ---------------- Utilidades de WhatsApp para clientes ---------------- */
  function customerWaUrl(order) {
    var phoneDigits = String((order && order.customer && order.customer.phone) || '').replace(/\D/g, '');
    if (!phoneDigits) return '';
    if (phoneDigits.indexOf('0') === 0) phoneDigits = '58' + phoneDigits.slice(1);
    else if (phoneDigits.length === 10 && /^(412|414|416|424|426)/.test(phoneDigits)) phoneDigits = '58' + phoneDigits;
    var store = (S.getConfig().storeName || 'El Punto Repostero');
    var greet = 'Hola ' + ((order.customer && order.customer.name) || '') + ', te escribimos de ' + store + ' sobre tu pedido ' + order.code + '.';
    return 'https://wa.me/' + phoneDigits + '?text=' + encodeURIComponent(greet);
  }

  /* ---------------- Notificaciones (Teléfono, PC, Sonido y Alerta en vivo) ---------------- */
  function soundEnabled() {
    var v = S.get(SOUND_KEY, true);
    return v !== false;
  }

  function playOrderChime() {
    if (!soundEnabled()) return;
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      var ctx = new Ctx();
      var now = ctx.currentTime;
      [660, 880].forEach(function (freq, idx) {
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.14);
        gain.gain.setValueAtTime(0.001, now + idx * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.14 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.32);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.14);
        osc.stop(now + idx * 0.14 + 0.34);
      });
    } catch (e) { /* audio bloqueado hasta interacción */ }
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('./sw.js').then(function (reg) {
      state.swReg = reg;
    }).catch(function () { /* entornos sin SW */ });

    navigator.serviceWorker.addEventListener('message', function (ev) {
      if (ev.data && ev.data.type === 'OPEN_ORDER' && ev.data.orderId) {
        switchTab('orders');
        openOrderDetailDrawer(ev.data.orderId);
      }
    });
  }

  function notificationSupport() {
    return ('Notification' in window);
  }
  function notificationPermission() {
    return notificationSupport() ? Notification.permission : 'unsupported';
  }

  function requestNotificationPermission() {
    if (!notificationSupport()) {
      U.toast('Este navegador no admite alertas externas, pero verás los avisos aquí dentro.', 'warn');
      return Promise.resolve('unsupported');
    }
    if (Notification.permission === 'denied') {
      U.toast('Las notificaciones están bloqueadas. Actívalas en el candado junto a la dirección web.', 'warn');
      return Promise.resolve('denied');
    }
    return Notification.requestPermission().then(function (perm) {
      if (perm === 'granted') {
        U.toast('Notificaciones activadas en este dispositivo', 'ok');
        playOrderChime();
      } else {
        U.toast('No se activaron las notificaciones del navegador', 'warn');
      }
      renderNotifPopover();
      if (state.tab === 'settings') renderCurrentTab();
      return perm;
    });
  }

  function sendDeviceNotification(title, body, orderId) {
    if (notificationPermission() !== 'granted') return;
    var opts = {
      body: body,
      icon: './assets/icon-192.png',
      badge: './assets/favicon.png',
      tag: orderId ? ('order-' + orderId) : 'pr-order-alert',
      renotify: true,
      data: { orderId: orderId || '' }
    };
    if (state.swReg && state.swReg.showNotification) {
      state.swReg.showNotification(title, opts).catch(function () {
        try { new Notification(title, opts); } catch (e) { /* noop */ }
      });
    } else {
      try {
        var n = new Notification(title, opts);
        n.onclick = function () {
          window.focus();
          if (orderId) {
            switchTab('orders');
            openOrderDetailDrawer(orderId);
          }
          n.close();
        };
      } catch (e) { /* noop */ }
    }
  }

  function showLiveOrderAlert(order) {
    state.activeAlertOrder = order;
    var bar = $('order-alert-bar');
    if (!bar) return;
    var waHref = customerWaUrl(order);
    bar.innerHTML =
      '<div class="order-alert-left">' +
        U.icon('bell') +
        '<span>Nuevo pedido <strong>' + U.escapeHtml(order.code) + '</strong> de <strong>' + U.escapeHtml((order.customer && order.customer.name) || 'Cliente') + '</strong> · ' + U.escapeHtml(U.formatUsd(order.totalUsd)) + '</span>' +
      '</div>' +
      '<div class="order-alert-actions">' +
        '<button type="button" class="btn btn-secondary btn-xs" data-order-view="' + U.escapeHtml(order.id) + '">Revisar pedido</button>' +
        (waHref ? '<a class="btn btn-wa btn-xs" href="' + U.escapeHtml(waHref) + '" target="_blank" rel="noopener noreferrer">' + U.icon('whatsapp') + '<span>Ir a WhatsApp</span></a>' : '') +
        '<button type="button" class="icon-btn" id="dismiss-order-alert" aria-label="Cerrar aviso">' + U.icon('close') + '</button>' +
      '</div>';
    bar.hidden = false;
  }

  function handleIncomingOrders(freshOrders) {
    if (!freshOrders || !freshOrders.length) return;
    var latest = freshOrders[0];
    playOrderChime();
    showLiveOrderAlert(latest);
    var who = (latest.customer && latest.customer.name) || 'Nuevo cliente';
    var deliv = (latest.delivery && latest.delivery.mode === 'delivery') ? 'Delivery' : 'Retiro en tienda';
    sendDeviceNotification(
      'Nuevo pedido ' + latest.code + ' · El Punto Repostero',
      who + ' · ' + U.formatUsd(latest.totalUsd) + ' (' + deliv + '). Toca para revisar y escribir por WhatsApp.',
      latest.id
    );
    U.toast('Llegó el pedido ' + latest.code + ' de ' + who, 'ok');
    syncChrome();
    if (state.tab === 'dashboard' || state.tab === 'orders') renderCurrentTab();
  }

  function renderNotifPopover() {
    var pop = $('notif-popover');
    if (!pop) return;
    var pending = (S.state.orders || []).filter(function (o) { return o.status === 'nuevo'; });
    var perm = notificationPermission();

    var permBox = '';
    if (perm === 'default') {
      permBox = '<div class="info-box">' +
        '<div><strong>Activa las alertas en tu teléfono o PC</strong> para enterarte al instante cuando llegue un pedido.</div>' +
        '<button type="button" class="btn btn-primary btn-xs" id="pop-enable-notif" style="margin-top:8px">' + U.icon('bell') + '<span>Activar notificaciones</span></button>' +
      '</div>';
    } else if (perm === 'denied') {
      permBox = '<div class="info-box is-warn">Las notificaciones del navegador están bloqueadas. Actívalas en los permisos del sitio para recibir avisos.</div>';
    }

    var listHtml = pending.length
      ? pending.slice(0, 6).map(function (o) {
        var waHref = customerWaUrl(o);
        return '<div class="notif-item">' +
          '<div class="notif-item-top">' +
            '<strong>' + U.escapeHtml(o.code) + ' · ' + U.escapeHtml((o.customer && o.customer.name) || 'Cliente') + '</strong>' +
            '<span class="tabular" style="font-weight:700;color:var(--brand-primary)">' + U.escapeHtml(U.formatUsd(o.totalUsd)) + '</span>' +
          '</div>' +
          '<span class="hint">' + U.escapeHtml(U.formatDateTime(o.createdAt)) + ' · ' + ((o.delivery && o.delivery.mode === 'delivery') ? 'Delivery' : 'Retiro en tienda') + '</span>' +
          '<div class="notif-item-actions">' +
            '<button type="button" class="btn btn-secondary btn-xs" data-order-view="' + U.escapeHtml(o.id) + '">Revisar</button>' +
            (waHref ? '<a class="btn btn-wa btn-xs" href="' + U.escapeHtml(waHref) + '" target="_blank" rel="noopener noreferrer">' + U.icon('whatsapp') + '<span>WhatsApp</span></a>' : '') +
          '</div>' +
        '</div>';
      }).join('')
      : '<p class="hint" style="text-align:center;padding:12px 4px">No tienes pedidos nuevos pendientes por atender.</p>';

    pop.innerHTML =
      '<div class="notif-pop-head">' +
        '<strong>Pedidos nuevos (' + pending.length + ')</strong>' +
        '<button type="button" class="btn btn-ghost btn-xs" data-go-tab="orders">Ver todos</button>' +
      '</div>' +
      permBox +
      listHtml;
  }

  function toggleNotifPopover(force) {
    state.notifOpen = typeof force === 'boolean' ? force : !state.notifOpen;
    var pop = $('notif-popover');
    var btn = $('notif-bell-btn');
    if (state.notifOpen) renderNotifPopover();
    if (pop) pop.hidden = !state.notifOpen;
    if (btn) btn.setAttribute('aria-expanded', String(state.notifOpen));
  }

  /* ---------------- Google Maps sencillo (sin código ni iframe) ---------------- */
  function buildMapsFromUserInput(locationInput, addressText) {
    var raw = String(locationInput || '').trim();
    var fallbackAddr = String(addressText || '').trim() || 'Puerto Ordaz, Estado Bolívar, Venezuela';

    if (!raw) {
      var q0 = encodeURIComponent(fallbackAddr);
      return {
        ok: true,
        coords: '',
        embedUrl: 'https://www.google.com/maps?q=' + q0 + '&output=embed',
        mapsLink: 'https://www.google.com/maps/search/?api=1&query=' + q0
      };
    }

    // 1. Coordenadas directas (ej. 8.2971, -62.7418)
    var coordMatch = /^\s*(-?\d{1,2}\.\d+)\s*[,;\s]\s*(-?\d{1,3}\.\d+)\s*$/.exec(raw);
    if (coordMatch) {
      var lat = coordMatch[1], lng = coordMatch[2];
      var cStr = lat + ', ' + lng;
      return {
        ok: true,
        coords: cStr,
        embedUrl: 'https://www.google.com/maps?q=' + encodeURIComponent(lat + ',' + lng) + '&z=17&output=embed',
        mapsLink: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(lat + ',' + lng)
      };
    }

    // 2. Si pegó por si acaso un código embed o enlace de Google Maps con @lat,lng o ?q=
    if (/<iframe/i.test(raw)) {
      var mSrc = /src\s*=\s*["']([^"']+)["']/i.exec(raw);
      if (mSrc) raw = mSrc[1].replace(/&amp;/g, '&').trim();
    }
    if (/^https?:\/\//i.test(raw)) {
      var atMatch = /@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/.exec(raw);
      if (atMatch) {
        var alat = atMatch[1], alng = atMatch[2];
        return {
          ok: true,
          coords: alat + ', ' + alng,
          embedUrl: 'https://www.google.com/maps?q=' + encodeURIComponent(alat + ',' + alng) + '&z=17&output=embed',
          mapsLink: raw
        };
      }
      var bangMatch = /!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/.exec(raw);
      if (bangMatch) {
        var blat = bangMatch[1], blng = bangMatch[2];
        return {
          ok: true,
          coords: blat + ', ' + blng,
          embedUrl: 'https://www.google.com/maps?q=' + encodeURIComponent(blat + ',' + blng) + '&z=17&output=embed',
          mapsLink: raw
        };
      }
      if (/google\.[a-z.]+\/maps\/embed/i.test(raw) || /output=embed/i.test(raw)) {
        return {
          ok: true,
          coords: '',
          embedUrl: raw,
          mapsLink: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(fallbackAddr)
        };
      }
      if (/maps\.app\.goo\.gl|goo\.gl\/maps/i.test(raw)) {
        var qShort = encodeURIComponent(fallbackAddr);
        return {
          ok: true,
          coords: '',
          embedUrl: 'https://www.google.com/maps?q=' + qShort + '&output=embed',
          mapsLink: raw,
          note: 'Enlace guardado para el botón de Google Maps. Para mover el pin exacto del mapa, pega las coordenadas o usa el botón GPS.'
        };
      }
    }

    // 3. Dirección o nombre del lugar escrito en texto normal
    var q = encodeURIComponent(raw);
    return {
      ok: true,
      coords: raw,
      embedUrl: 'https://www.google.com/maps?q=' + q + '&z=16&output=embed',
      mapsLink: 'https://www.google.com/maps/search/?api=1&query=' + q
    };
  }

  /* ---------------- Acceso rápido (solo contraseña) ---------------- */
  function currentAdminEmail() {
    var saved = S.get(ACCT_KEY, '');
    if (saved && String(saved).indexOf('@') > 0) return String(saved).trim();
    var cfg = S.getConfig();
    return (cfg.admin && cfg.admin.defaultEmail) || 'admin@elpuntorepostero.com';
  }

  function clearSession() {
    state.authed = false;
    S.cloud.stopOrderWatcher();
    S.cloud.signOut();
  }

  function formatAuthError(err) {
    var msg = (err && (err.detail || err.message)) || '';
    if (/invalid login credentials/i.test(msg)) return 'Contraseña incorrecta. Verifica e intenta de nuevo.';
    if (/email not confirmed/i.test(msg)) return 'Esta cuenta aún no está activada.';
    if (/failed to fetch|abort|network/i.test(msg)) return 'Sin conexión a internet. Revisa tu red e intenta de nuevo.';
    return 'No se pudo iniciar sesión. Verifica tu contraseña.';
  }

  function safeSave(fn, okMsg) {
    try {
      return Promise.resolve(fn()).then(function () {
        if (okMsg) U.toast(okMsg, 'ok');
        syncChrome();
        return true;
      }, function (err) {
        U.toast((err && err.message) || 'No se pudo guardar. Intenta de nuevo.', 'error');
        return false;
      });
    } catch (err) {
      U.toast((err && err.message) || 'No se pudo guardar.', 'error');
      return Promise.resolve(false);
    }
  }

  /* ---------------- Sincronización de barra superior y badges ---------------- */
  function syncChrome() {
    var prods = S.state.products || [];
    var cats = S.state.categories || [];
    var banners = (S.state.banners || []).filter(function (b) { return !!(b.imageDesktop || b.imageMobile); });
    var orders = S.state.orders || [];
    var newOrders = orders.filter(function (o) { return o.status === 'nuevo'; }).length;

    if ($('nav-count-products')) $('nav-count-products').textContent = String(prods.length);
    if ($('nav-count-categories')) $('nav-count-categories').textContent = String(cats.length);
    if ($('nav-count-banners')) $('nav-count-banners').textContent = banners.length + '/' + MAX_CAROUSEL;

    var ordPill = $('nav-count-orders');
    if (ordPill) {
      ordPill.textContent = String(newOrders);
      ordPill.hidden = newOrders === 0;
    }

    var nBadge = $('notif-badge');
    if (nBadge) {
      nBadge.textContent = String(newOrders);
      nBadge.hidden = newOrders === 0;
    }
    var nBtn = $('notif-bell-btn');
    if (nBtn) nBtn.classList.toggle('has-new', newOrders > 0);
    if (state.notifOpen) renderNotifPopover();

    var st = BCV.getStatus();
    var chip = $('adm-bcv-text');
    if (chip) {
      chip.textContent = U.isValidRate(st.rate)
        ? 'BCV: ' + U.formatBs(st.rate)
        : 'BCV: Por confirmar';
    }
    if ($('adm-bcv-refresh')) $('adm-bcv-refresh').classList.toggle('is-spinning', !!st.loading);

    var catUrl = (S.getConfig().catalogUrl) || 'https://jcacerop-png.github.io/Catalogo-Punto-Repostero/';
    if ($('sidebar-catalog-link')) $('sidebar-catalog-link').href = catUrl;
    if ($('login-catalog-link')) $('login-catalog-link').href = catUrl;
  }

  function switchTab(tab) {
    if (!TAB_TITLES[tab]) tab = 'dashboard';
    state.tab = tab;
    if ($('adm-page-title')) $('adm-page-title').textContent = TAB_TITLES[tab];
    document.querySelectorAll('.side-item').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-tab') === tab);
    });
    closeSidebar();
    toggleNotifPopover(false);
    renderCurrentTab();
  }

  function openSidebar() { state.sidebarOpen = true; $('sidebar').classList.add('is-open'); syncBackdrop(); }
  function closeSidebar() { state.sidebarOpen = false; $('sidebar').classList.remove('is-open'); syncBackdrop(); }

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
    state.draftSlide = null;
    state.draftBrand = null;
    $('adm-drawer').classList.remove('is-open');
    $('adm-drawer').setAttribute('aria-hidden', 'true');
    syncBackdrop();
  }
  function syncBackdrop() {
    var on = state.drawerOpen || state.sidebarOpen;
    $('adm-backdrop').classList.toggle('is-open', on);
    document.body.classList.toggle('no-scroll', on);
  }

  /* ==========================================================================
     MÓDULO 1: RESUMEN
     ========================================================================== */
  function renderDashboard() {
    var prods = S.state.products || [];
    var cats = S.state.categories || [];
    var orders = S.state.orders || [];
    var activeP = prods.filter(function (p) { return p.active !== false; }).length;
    var lowOrOut = prods.filter(function (p) { var s = U.productStock(p); return s === 'low' || s === 'out'; }).length;
    var newOrders = orders.filter(function (o) { return o.status === 'nuevo'; }).length;
    var salesUsd = U.round2(orders.filter(function (o) { return o.status !== 'cancelado'; }).reduce(function (a, o) { return a + (Number(o.totalUsd) || 0); }, 0));
    var salesBs = salesUsd > 0 ? (BCV.formatBs(salesUsd) || 'Por confirmar') : (BCV.getRate() ? 'Bs. 0,00' : 'Sin ventas aún');
    var bcvSt = BCV.getStatus();
    var cfg = S.getConfig();
    var catUrl = cfg.catalogUrl || 'https://jcacerop-png.github.io/Catalogo-Punto-Repostero/';

    var starterCard = S.cloud.isRemoteEmpty()
      ? '<div class="panel" style="border-color:var(--brand-border-soft);background:var(--brand-soft)">' +
          '<div class="panel-head" style="margin-bottom:6px"><h3 class="panel-title">Tu tienda está lista para comenzar</h3></div>' +
          '<p class="hint" style="color:var(--text-secondary);margin-bottom:12px">Todavía no has guardado productos en línea. Puedes cargar el catálogo base de ejemplo con un solo toque y luego editar precios y subir tus propias fotos.</p>' +
          '<div class="quick-actions">' +
            '<button type="button" class="btn btn-primary btn-sm" id="dash-seed-btn">Cargar productos de ejemplo</button>' +
            '<button type="button" class="btn btn-secondary btn-sm" data-action="new-product">' + U.icon('plus') + '<span>Crear mi primer producto</span></button>' +
          '</div>' +
        '</div>'
      : '';

    var notifPrompt = notificationPermission() === 'default'
      ? '<div class="info-box" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px">' +
          '<div style="display:flex;align-items:center;gap:9px">' + U.icon('bell') + '<span><strong>Activa las alertas de pedidos</strong> para recibir una notificación en tu teléfono o computadora cuando un cliente haga un pedido.</span></div>' +
          '<button type="button" class="btn btn-primary btn-sm" id="dash-enable-notif">Activar notificaciones</button>' +
        '</div>'
      : '';

    var recentOrders = orders.slice(0, 6);
    var ordersHtml = recentOrders.length
      ? '<div class="table-wrap"><table class="adm-table"><thead><tr><th>Pedido</th><th>Cliente</th><th>Total</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>' +
        recentOrders.map(function (o) {
          var waHref = customerWaUrl(o);
          return '<tr>' +
            '<td class="tabular"><strong>' + U.escapeHtml(o.code) + '</strong><div class="prod-sku">' + U.escapeHtml(U.formatDateTime(o.createdAt)) + '</div></td>' +
            '<td>' + U.escapeHtml((o.customer && o.customer.name) || '—') + '</td>' +
            '<td class="tabular"><strong>' + U.escapeHtml(U.formatUsd(o.totalUsd)) + '</strong></td>' +
            '<td>' + orderStatusBadge(o.status) + '</td>' +
            '<td><div class="row-actions">' +
              '<button type="button" class="btn btn-secondary btn-xs" data-order-view="' + U.escapeHtml(o.id) + '">Ver</button>' +
              (waHref ? '<a class="btn btn-wa btn-xs" href="' + U.escapeHtml(waHref) + '" target="_blank" rel="noopener noreferrer" title="Escribir por WhatsApp">' + U.icon('whatsapp') + '</a>' : '') +
            '</div></td>' +
          '</tr>';
        }).join('') + '</tbody></table></div>'
      : '<p class="hint">Todavía no hay pedidos registrados. Cuando un cliente arme su pedido en el catálogo, aparecerá aquí al instante.</p>';

    return starterCard + notifPrompt +
      '<div class="kpi-grid">' +
        '<div class="kpi-card is-brand"><span class="kpi-label">Pedidos nuevos</span><span class="kpi-value tabular">' + newOrders + '</span><span class="kpi-sub tabular">' + orders.length + ' pedido(s) en total</span></div>' +
        '<div class="kpi-card"><span class="kpi-label">Productos</span><span class="kpi-value tabular">' + prods.length + '</span><span class="kpi-sub tabular">' + activeP + ' visibles · ' + (prods.length - activeP) + ' ocultos</span></div>' +
        '<div class="kpi-card"><span class="kpi-label">Por reponer</span><span class="kpi-value tabular">' + lowOrOut + '</span><span class="kpi-sub">Stock bajo o agotado</span></div>' +
        '<div class="kpi-card"><span class="kpi-label">Categorías</span><span class="kpi-value tabular">' + cats.length + '</span><span class="kpi-sub">Secciones del catálogo</span></div>' +
        '<div class="kpi-card"><span class="kpi-label">Total pedidos</span><span class="kpi-value tabular">' + U.escapeHtml(U.formatUsd(salesUsd)) + '</span><span class="kpi-sub tabular">' + U.escapeHtml(salesBs) + '</span></div>' +
      '</div>' +

      '<div class="panel">' +
        '<div class="panel-head"><h3 class="panel-title">Accesos rápidos</h3></div>' +
        '<div class="quick-actions">' +
          '<button type="button" class="btn btn-primary btn-sm" data-action="new-product">' + U.icon('plus') + '<span>Nuevo producto</span></button>' +
          '<button type="button" class="btn btn-secondary btn-sm" data-go-tab="banners">' + U.icon('image') + '<span>Cambiar fotos del carrusel</span></button>' +
          '<button type="button" class="btn btn-secondary btn-sm" data-go-tab="orders">' + U.icon('list') + '<span>Ver pedidos</span></button>' +
          '<a class="btn btn-soft btn-sm" href="' + U.escapeHtml(catUrl) + '" target="_blank" rel="noopener noreferrer">' + U.icon('external') + '<span>Ver tienda pública</span></a>' +
        '</div>' +
      '</div>' +

      '<div class="dash-grid">' +
        '<div class="panel">' +
          '<div class="panel-head"><h3 class="panel-title">Últimos pedidos</h3><button type="button" class="btn btn-ghost btn-xs" data-go-tab="orders">Ver todos →</button></div>' +
          ordersHtml +
        '</div>' +

        '<div class="panel">' +
          '<div class="panel-head"><h3 class="panel-title">Tasa BCV del día</h3><span class="badge ' + (bcvSt.source === 'live' ? 'badge-ok' : 'badge-brand') + '">' + U.escapeHtml(bcvSt.sourceLabel) + '</span></div>' +
          '<div style="display:grid;gap:12px">' +
            '<div>' +
              '<div class="kpi-value tabular">' + U.escapeHtml(U.isValidRate(bcvSt.rate) ? U.formatBs(bcvSt.rate) : 'Por confirmar') + '</div>' +
              '<p class="hint">' + (bcvSt.updatedAt ? 'Actualizada: ' + U.escapeHtml(U.formatDateTime(bcvSt.updatedAt)) : 'Modo: ' + U.escapeHtml(cfg.bcv && cfg.bcv.mode === 'manual' ? 'Tasa fija manual' : 'Automática en vivo')) + '</p>' +
            '</div>' +
            '<div class="form-row">' +
              '<div class="form-group">' +
                '<label class="label" for="dash-bcv-mode">Modo</label>' +
                '<select class="select" id="dash-bcv-mode">' +
                  '<option value="auto"' + ((cfg.bcv && cfg.bcv.mode) !== 'manual' ? ' selected' : '') + '>Automática (en vivo)</option>' +
                  '<option value="manual"' + ((cfg.bcv && cfg.bcv.mode) === 'manual' ? ' selected' : '') + '>Tasa fija manual</option>' +
                '</select>' +
              '</div>' +
              '<div class="form-group">' +
                '<label class="label" for="dash-bcv-rate">Tasa fija (Bs.)</label>' +
                '<input class="input tabular" id="dash-bcv-rate" type="number" step="0.01" min="0" value="' + U.escapeHtml((cfg.bcv && cfg.bcv.manualRate) || '') + '">' +
              '</div>' +
            '</div>' +
            '<div class="quick-actions">' +
              '<button type="button" class="btn btn-primary btn-sm" id="dash-bcv-save">Guardar tasa</button>' +
              '<button type="button" class="btn btn-secondary btn-sm" id="dash-bcv-refresh">' + U.icon('refresh') + '<span>Actualizar ahora</span></button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  /* ==========================================================================
     MÓDULO 2: PRODUCTOS (Subida directa desde galería en tiempo real)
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
        var hay = U.normalizeText([p.name, p.description, (p.variants || []).map(function (v) { return v.label; }).join(' ')].join(' '));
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
    var src = p && p.image ? U.safeUrl(U.resolveAsset(p.image)) : '';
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
        '<td><div class="prod-cell"><div class="prod-thumb">' + prodThumbHtml(p) + '</div><div><div class="prod-name">' + U.escapeHtml(p.name) + '</div><div class="prod-sku">' + ((p.variants || []).length) + ' presentación(es)</div></div></div></td>' +
        '<td>' + U.escapeHtml(catMap[p.categoryId] || '—') + (brandMap[p.brandId] ? '<div class="prod-sku">' + U.escapeHtml(brandMap[p.brandId]) + '</div>' : '') + '</td>' +
        '<td class="tabular"><strong>' + U.escapeHtml(pTxt) + '</strong><div class="prod-sku">' + U.escapeHtml(bsTxt) + '</div></td>' +
        '<td>' + stockBadge(st) + '</td>' +
        '<td><label class="switch"><input type="checkbox" data-prod-toggle="' + U.escapeHtml(p.id) + '"' + (p.active !== false ? ' checked' : '') + '><span class="switch-track"></span></label></td>' +
        '<td><div class="row-actions">' +
          '<button type="button" class="icon-btn" data-prod-edit="' + U.escapeHtml(p.id) + '" title="Editar">' + U.icon('edit') + '</button>' +
          '<button type="button" class="icon-btn" data-prod-dup="' + U.escapeHtml(p.id) + '" title="Duplicar">' + U.icon('duplicate') + '</button>' +
          '<button type="button" class="icon-btn" data-prod-del="' + U.escapeHtml(p.id) + '" title="Eliminar">' + U.icon('trash') + '</button>' +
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
        '<input class="input" id="prod-q" type="search" placeholder="Buscar producto…" value="' + U.escapeHtml(f.q) + '">' +
        '<select class="select" id="prod-f-cat"><option value="">Todas las categorías</option>' + cats.map(function (c) { return '<option value="' + U.escapeHtml(c.id) + '"' + (f.cat === c.id ? ' selected' : '') + '>' + U.escapeHtml(c.name) + '</option>'; }).join('') + '</select>' +
        '<select class="select" id="prod-f-status">' +
          '<option value="">Todos los estados</option>' +
          '<option value="active"' + (f.status === 'active' ? ' selected' : '') + '>Visibles</option>' +
          '<option value="hidden"' + (f.status === 'hidden' ? ' selected' : '') + '>Ocultos</option>' +
          '<option value="low"' + (f.status === 'low' ? ' selected' : '') + '>Quedan pocas</option>' +
          '<option value="out"' + (f.status === 'out' ? ' selected' : '') + '>Agotados</option>' +
        '</select>' +
        '<select class="select" id="prod-f-sort">' +
          '<option value="order"' + (f.sort === 'order' ? ' selected' : '') + '>Orden del catálogo</option>' +
          '<option value="name"' + (f.sort === 'name' ? ' selected' : '') + '>Nombre A–Z</option>' +
          '<option value="price-asc"' + (f.sort === 'price-asc' ? ' selected' : '') + '>Menor precio</option>' +
          '<option value="price-desc"' + (f.sort === 'price-desc' ? ' selected' : '') + '>Mayor precio</option>' +
        '</select>' +
        '<div class="filter-bar-right">' +
          '<button type="button" class="btn btn-secondary btn-sm" id="prod-export-csv">' + U.icon('download') + '<span>Descargar lista</span></button>' +
          '<button type="button" class="btn btn-primary btn-sm" data-action="new-product">' + U.icon('plus') + '<span>Nuevo producto</span></button>' +
        '</div>' +
      '</div>' +
      (list.length
        ? '<div class="table-wrap desktop-table"><table class="adm-table"><thead><tr><th>Producto</th><th>Categoría / Marca</th><th>Precio USD / Bs.</th><th>Estado</th><th>Visible</th><th>Acciones</th></tr></thead><tbody>' + rowsHtml + '</tbody></table></div>' +
          '<div class="mobile-cards">' + mobCards + '</div>'
        : '<p class="hint" style="padding:22px 0;text-align:center">No hay productos con esos filtros.</p>') +
    '</div>';
  }

  function openProductDrawer(productId) {
    var existing = productId ? (S.state.products || []).filter(function (p) { return p.id === productId; })[0] : null;
    if (existing) {
      state.draftProduct = U.clone(existing);
      if (!state.draftProduct.variants || !state.draftProduct.variants.length) {
        state.draftProduct.variants = [{ id: U.uid('v'), label: 'Unidad', sku: '', priceUsd: 1, stockStatus: 'available', stockQty: null }];
      }
    } else {
      var cats = S.state.categories || [];
      state.draftProduct = {
        id: U.uid('p'), sku: '', name: '', slug: '',
        categoryId: cats[0] ? cats[0].id : '', brandId: '', description: '', image: '',
        badges: [], active: true, featured: false, order: (S.state.products || []).length + 1,
        variants: [{ id: U.uid('v'), label: 'Unidad', sku: '', priceUsd: 1, stockStatus: 'available', stockQty: 10 }],
        _isNew: true
      };
    }
    renderProductDrawer();
  }

  function renderProductDrawer() {
    var p = state.draftProduct;
    if (!p) return;
    var cats = S.state.categories || [];
    var brands = S.state.brands || [];

    var variantsHtml = (p.variants || []).map(function (v, idx) {
      var bs = BCV.formatBs(v.priceUsd) || '—';
      return '<div class="variant-row" data-v-idx="' + idx + '">' +
        '<div class="variant-grid">' +
          '<div class="form-group"><label class="label">Presentación *</label><input class="input" data-vf="label" value="' + U.escapeHtml(v.label) + '" placeholder="Ej. 250 g, Unidad"></div>' +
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
            '<button type="button" class="icon-btn" data-v-del="1" title="Quitar presentación"' + (p.variants.length <= 1 ? ' disabled' : '') + '>' + U.icon('trash') + '</button>' +
          '</div>' +
        '</div>' +
        '<div class="variant-bs tabular" data-v-bs>Equivalente en Bs.: ' + U.escapeHtml(bs) + '</div>' +
      '</div>';
    }).join('');

    var badgeChecks = Object.keys(U.BADGES).map(function (k) {
      var on = (p.badges || []).indexOf(k) > -1;
      return '<label class="check-row"><input type="checkbox" data-pf-badge="' + k + '"' + (on ? ' checked' : '') + '><span>' + U.escapeHtml(U.BADGES[k].label) + '</span></label>';
    }).join('');

    var body =
      '<div class="preview-box" id="prod-live-preview">' + productPreviewInner(p) + '</div>' +

      /* Subida visual desde galería (cero texto técnico) */
      '<div class="form-group">' +
        '<span class="label">Foto del producto</span>' +
        '<div class="photo-uploader">' +
          '<div class="photo-uploader-preview" id="pf-photo-preview">' + prodThumbHtml(p) + '</div>' +
          '<div class="photo-uploader-body">' +
            '<div class="quick-actions">' +
              '<label class="btn btn-primary btn-sm" style="cursor:pointer">' + U.icon('camera') + '<span>' + (p.image ? 'Cambiar foto de galería' : 'Elegir foto de galería') + '</span><input type="file" id="pf-upload-img" accept="image/*" hidden></label>' +
              (p.image ? '<button type="button" class="btn btn-ghost btn-sm" id="pf-clear-img">Quitar foto</button>' : '') +
            '</div>' +
            '<span class="hint">Toca el botón para elegir una imagen de tu teléfono o computadora. Se optimiza y guarda en vivo automáticamente.</span>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<div class="form-group"><label class="label" for="pf-name">Nombre del producto *</label><input class="input" id="pf-name" value="' + U.escapeHtml(p.name) + '" placeholder="Ej. Cacao en polvo sin azúcar"></div>' +

      '<div class="form-row">' +
        '<div class="form-group"><label class="label" for="pf-cat">Categoría *</label><select class="select" id="pf-cat">' +
          cats.map(function (c) { return '<option value="' + U.escapeHtml(c.id) + '"' + (p.categoryId === c.id ? ' selected' : '') + '>' + U.escapeHtml(c.name) + '</option>'; }).join('') +
        '</select></div>' +
        '<div class="form-group"><label class="label" for="pf-brand">Marca (opcional)</label><select class="select" id="pf-brand"><option value="">Sin marca específica</option>' +
          brands.map(function (b) { return '<option value="' + U.escapeHtml(b.id) + '"' + (p.brandId === b.id ? ' selected' : '') + '>' + U.escapeHtml(b.name) + '</option>'; }).join('') +
        '</select></div>' +
      '</div>' +

      '<div class="form-group"><label class="label" for="pf-desc">Descripción breve</label><textarea class="textarea" id="pf-desc" rows="2" placeholder="Para qué se usa, sabor o detalles útiles para el cliente…">' + U.escapeHtml(p.description || '') + '</textarea></div>' +

      '<div class="form-row-3">' +
        '<div class="form-group"><label class="label" for="pf-order">Orden</label><input class="input tabular" id="pf-order" type="number" value="' + U.escapeHtml(p.order || 0) + '"></div>' +
        '<div class="form-group" style="justify-content:end"><label class="switch"><input type="checkbox" id="pf-active"' + (p.active !== false ? ' checked' : '') + '><span class="switch-track"></span><span class="switch-label">Visible en tienda</span></label></div>' +
        '<div class="form-group" style="justify-content:end"><label class="switch"><input type="checkbox" id="pf-featured"' + (p.featured ? ' checked' : '') + '><span class="switch-track"></span><span class="switch-label">Destacado</span></label></div>' +
      '</div>' +

      '<div class="form-group"><span class="label">Etiquetas opcionales</span><div style="display:flex;flex-wrap:wrap;gap:12px">' + badgeChecks + '</div></div>' +

      '<div class="form-group">' +
        '<div class="panel-head" style="margin-bottom:6px">' +
          '<span class="label" style="margin:0">Presentaciones y precios</span>' +
          '<div class="quick-actions">' +
            '<button type="button" class="btn btn-ghost btn-xs" data-v-preset="weights">+ Por peso (100g a 1kg)</button>' +
            '<button type="button" class="btn btn-ghost btn-xs" data-v-preset="units">+ Unidad / Docena</button>' +
            '<button type="button" class="btn btn-soft btn-xs" id="pf-add-variant">+ Agregar</button>' +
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
    var bs = BCV.formatBs(v.priceUsd) || 'Por confirmar';
    var cat = (S.state.categories || []).filter(function (c) { return c.id === p.categoryId; })[0];
    return '<div class="preview-thumb">' + prodThumbHtml(p) + '</div>' +
      '<div style="flex:1;min-width:0">' +
        '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
          stockBadge(U.variantStock(v)) +
          '<span class="prod-sku">' + U.escapeHtml((cat && cat.name) || 'Categoría') + '</span>' +
        '</div>' +
        '<div class="prod-name" style="margin-top:4px;font-size:15px">' + U.escapeHtml(p.name || 'Vista previa del producto') + '</div>' +
        '<div class="tabular" style="margin-top:4px"><strong>' + U.escapeHtml(U.formatUsd(v.priceUsd || 0)) + '</strong> · <span style="color:var(--brand-primary);font-size:12.5px">' + U.escapeHtml(bs) + '</span></div>' +
      '</div>';
  }

  function updateProductPreview() {
    var box = $('prod-live-preview');
    if (box && state.draftProduct) box.innerHTML = productPreviewInner(state.draftProduct);
    var pPrev = $('pf-photo-preview');
    if (pPrev && state.draftProduct) pPrev.innerHTML = prodThumbHtml(state.draftProduct);
  }

  function saveDraftProduct() {
    var p = state.draftProduct;
    if (!p) return;
    if (state.uploading) { U.toast('Espera un momento mientras termina de subir la foto…'); return; }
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
    if (!validVars.length) { U.toast('Agrega al menos una presentación', 'error'); return; }

    var clean = {
      id: p.id, sku: String(p.sku || '').trim(), name: p.name, slug: U.slugify(p.name) || p.id,
      categoryId: p.categoryId || '', brandId: p.brandId || '', description: String(p.description || '').trim(),
      image: String(p.image || '').trim(), badges: p.badges || [], active: p.active !== false,
      featured: !!p.featured, order: parseInt(p.order, 10) || 0, variants: validVars
    };

    var list = U.clone(S.state.products || []);
    var idx = -1;
    for (var i = 0; i < list.length; i++) if (list[i].id === clean.id) { idx = i; break; }
    if (idx > -1) list[idx] = clean; else list.push(clean);

    safeSave(function () { return S.saveProducts(list); }, 'Producto guardado en vivo').then(function (ok) {
      if (ok) { closeDrawer(); renderCurrentTab(); }
    });
  }

  /* ---- Descargar lista en formato compatible con Excel ---- */
  function csvCell(v) {
    var s = String(v == null ? '' : v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function exportProductsCsv() {
    var cats = {}; (S.state.categories || []).forEach(function (c) { cats[c.id] = c.name; });
    var headers = ['Producto', 'Categoria', 'Presentacion', 'Precio_USD', 'Disponibilidad', 'Cantidad', 'Visible'];
    var rows = [headers.join(',')];
    (S.state.products || []).forEach(function (p) {
      (p.variants || [{ label: 'Unidad', priceUsd: 0, stockStatus: 'available', stockQty: '' }]).forEach(function (v) {
        rows.push([
          p.name, cats[p.categoryId] || '', v.label, v.priceUsd,
          U.STOCK_LABELS[v.stockStatus] || 'Disponible', v.stockQty == null ? '' : v.stockQty,
          p.active !== false ? 'Sí' : 'No'
        ].map(csvCell).join(','));
      });
    });
    U.downloadFile('catalogo-punto-repostero.csv', '\uFEFF' + rows.join('\r\n'), 'text/csv;charset=utf-8');
    U.toast('Lista de productos descargada', 'ok');
  }

  /* ==========================================================================
     MÓDULO 3: CARRUSEL DE INICIO (Hasta 5 fotos · cambian cada 3 segundos)
     ========================================================================== */
  function renderBanners() {
    var slides = (S.state.banners || []).slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
    var count = slides.length;
    var canAdd = count < MAX_CAROUSEL;

    return '<div class="panel">' +
      '<div class="panel-head">' +
        '<div>' +
          '<h3 class="panel-title">Carrusel de inicio (' + count + ' de ' + MAX_CAROUSEL + ' fotos)</h3>' +
          '<p class="hint">Sube hasta 5 fotos de tus artículos destacados (por ejemplo: presentaciones de cacao, chocolates, cajas o decoración). En el catálogo cambian automáticamente cada 3 segundos.</p>' +
        '</div>' +
        '<div class="quick-actions">' +
          (canAdd
            ? '<label class="btn btn-primary btn-sm" style="cursor:pointer">' + U.icon('camera') + '<span>Agregar foto de galería</span><input type="file" id="carousel-quick-upload" accept="image/*" multiple hidden></label>'
            : '<span class="badge badge-low">Límite de 5 fotos alcanzado</span>') +
        '</div>' +
      '</div>' +

      (slides.length
        ? '<div class="carousel-grid">' +
          slides.map(function (b, idx) {
            var src = (b.imageDesktop || b.imageMobile) ? U.safeUrl(U.resolveAsset(b.imageDesktop || b.imageMobile)) : '';
            return '<article class="slide-card">' +
              '<div class="slide-card-img">' +
                (src ? '<img src="' + U.escapeHtml(src) + '" alt="' + U.escapeHtml(b.title || 'Foto del carrusel') + '">' : U.placeholderHtml('Sin foto', 'image')) +
                '<span class="slide-order-pill">Foto ' + (idx + 1) + '</span>' +
              '</div>' +
              '<div class="slide-card-body">' +
                '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
                  '<strong style="font-size:14.5px">' + U.escapeHtml(b.title || 'Imagen destacada #' + (idx + 1)) + '</strong>' +
                  '<label class="switch" title="Mostrar u ocultar"><input type="checkbox" data-banner-toggle="' + U.escapeHtml(b.id) + '"' + (b.active !== false ? ' checked' : '') + '><span class="switch-track"></span></label>' +
                '</div>' +
                (b.subtitle ? '<p class="hint">' + U.escapeHtml(b.subtitle) + '</p>' : '') +
                '<div class="slide-card-foot">' +
                  '<div class="row-actions">' +
                    '<button type="button" class="icon-btn" data-banner-move="-1" data-id="' + U.escapeHtml(b.id) + '" title="Mover antes"' + (idx === 0 ? ' disabled' : '') + '>←</button>' +
                    '<button type="button" class="icon-btn" data-banner-move="1" data-id="' + U.escapeHtml(b.id) + '" title="Mover después"' + (idx === slides.length - 1 ? ' disabled' : '') + '>→</button>' +
                  '</div>' +
                  '<div class="row-actions">' +
                    '<button type="button" class="btn btn-secondary btn-xs" data-banner-edit="' + U.escapeHtml(b.id) + '">Editar</button>' +
                    '<button type="button" class="btn btn-danger btn-xs" data-banner-del="' + U.escapeHtml(b.id) + '">Quitar</button>' +
                  '</div>' +
                '</div>' +
              '</div>' +
            '</article>';
          }).join('') +
        '</div>'
        : '<div class="info-box is-neutral" style="text-align:center;padding:28px 16px">' +
            '<p style="margin-bottom:10px"><strong>Aún no has subido fotos propias.</strong></p>' +
            '<p class="hint" style="margin-bottom:14px">Toca el botón para elegir hasta 5 fotos desde tu galería. Mientras tanto, el catálogo muestra fotos de referencia.</p>' +
            '<label class="btn btn-primary btn-sm" style="cursor:pointer">' + U.icon('camera') + '<span>Elegir fotos de mi galería</span><input type="file" id="carousel-quick-upload" accept="image/*" multiple hidden></label>' +
          '</div>') +
    '</div>';
  }

  function extractCategoryFromHref(href) {
    var m = /categoria=([^&#]+)/.exec(String(href || ''));
    return m ? decodeURIComponent(m[1]) : '';
  }

  function openBannerDrawer(bannerId) {
    var existing = bannerId ? (S.state.banners || []).filter(function (b) { return b.id === bannerId; })[0] : null;
    if (!existing && (S.state.banners || []).length >= MAX_CAROUSEL) {
      U.toast('Ya tienes 5 fotos en el carrusel. Quita una para agregar otra.', 'warn');
      return;
    }
    state.draftSlide = existing
      ? U.clone(existing)
      : { id: U.uid('slide'), kicker: '', title: '', subtitle: '', ctaLabel: 'Ver catálogo', ctaHref: '#catalogo', imageDesktop: '', imageMobile: '', order: (S.state.banners || []).length + 1, active: true };
    renderBannerDrawer();
  }

  function renderBannerDrawer() {
    var b = state.draftSlide;
    if (!b) return;
    var cats = S.state.categories || [];
    var chosenCat = extractCategoryFromHref(b.ctaHref);
    var previewSrc = (b.imageDesktop || b.imageMobile) ? U.safeUrl(U.resolveAsset(b.imageDesktop || b.imageMobile)) : '';

    var body =
      '<div class="form-group">' +
        '<span class="label">Foto del carrusel *</span>' +
        '<div class="photo-uploader">' +
          '<div class="photo-uploader-preview is-wide" id="bn-photo-preview">' +
            (previewSrc ? '<img src="' + U.escapeHtml(previewSrc) + '" alt="">' : U.placeholderHtml('Sin foto', 'image')) +
          '</div>' +
          '<div class="photo-uploader-body">' +
            '<label class="btn btn-primary btn-sm" style="cursor:pointer;width:fit-content">' + U.icon('camera') + '<span>' + (previewSrc ? 'Cambiar foto de galería' : 'Elegir foto de galería') + '</span><input type="file" id="bn-upload-img" accept="image/*" hidden></label>' +
            '<span class="hint">Usa fotos horizontales claras de tus productos (cacao, coberturas, cajas, toppers, etc.).</span>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="form-group"><label class="label" for="bn-title">Título sobre la foto (opcional)</label><input class="input" id="bn-title" value="' + U.escapeHtml(b.title || '') + '" placeholder="Ej. Presentaciones de cacao por peso"></div>' +
      '<div class="form-group"><label class="label" for="bn-sub">Texto corto (opcional)</label><textarea class="textarea" id="bn-sub" rows="2" placeholder="Ej. Disponible desde 100 g hasta 1 kg">' + U.escapeHtml(b.subtitle || '') + '</textarea></div>' +
      '<div class="form-row">' +
        '<div class="form-group"><label class="label" for="bn-cta-label">Texto del botón (opcional)</label><input class="input" id="bn-cta-label" value="' + U.escapeHtml(b.ctaLabel || '') + '" placeholder="Ej. Ver productos"></div>' +
        '<div class="form-group"><label class="label" for="bn-cat-target">Al tocar el botón lleva a</label><select class="select" id="bn-cat-target">' +
          '<option value="">Todo el catálogo</option>' +
          cats.map(function (c) { return '<option value="' + U.escapeHtml(c.id) + '"' + (chosenCat === c.id ? ' selected' : '') + '>' + U.escapeHtml(c.name) + '</option>'; }).join('') +
        '</select></div>' +
      '</div>' +
      '<label class="switch"><input type="checkbox" id="bn-active"' + (b.active !== false ? ' checked' : '') + '><span class="switch-track"></span><span class="switch-label">Visible en el carrusel</span></label>';

    openDrawer('Editar foto del carrusel', body,
      '<button type="button" class="btn btn-secondary" data-close-drawer>Cancelar</button>' +
      '<button type="button" class="btn btn-primary" id="bn-save-btn">Guardar cambios</button>');
  }

  function handleQuickCarouselUpload(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    var current = U.clone(S.state.banners || []);
    var freeSlots = MAX_CAROUSEL - current.length;
    if (freeSlots <= 0) {
      U.toast('Ya tienes las 5 fotos del carrusel. Quita una para subir otra.', 'warn');
      return;
    }
    var toUpload = files.slice(0, freeSlots);
    U.toast('Subiendo ' + toUpload.length + ' foto(s)…');
    state.uploading = true;

    var chain = Promise.resolve();
    var added = 0;
    toUpload.forEach(function (file) {
      chain = chain.then(function () {
        return S.cloud.uploadImage(file, 'carrusel', { maxSide: 1400, quality: 0.84 }).then(function (res) {
          current.push({
            id: U.uid('slide'),
            kicker: '',
            title: '',
            subtitle: '',
            ctaLabel: 'Ver catálogo',
            ctaHref: '#catalogo',
            imageDesktop: res.url,
            imageMobile: res.url,
            order: current.length + 1,
            active: true
          });
          added++;
        }, function (err) {
          U.toast((err && err.message) || 'No se pudo subir una imagen', 'error');
        });
      });
    });

    chain.then(function () {
      state.uploading = false;
      if (!added) return;
      safeSave(function () { return S.saveBanners(current); }, added + ' foto(s) agregada(s) al carrusel').then(function () {
        renderCurrentTab();
      });
    });
  }

  /* ==========================================================================
     MÓDULO 4: CATEGORÍAS (Sin columna ni campo Slug)
     ========================================================================== */
  function renderCategories() {
    var cats = (S.state.categories || []).slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
    var counts = {};
    (S.state.products || []).forEach(function (p) { if (p.categoryId) counts[p.categoryId] = (counts[p.categoryId] || 0) + 1; });

    return '<div class="panel">' +
      '<div class="panel-head">' +
        '<div><h3 class="panel-title">Categorías del catálogo</h3><p class="hint">Organiza las secciones que verán tus clientes para encontrar cada producto más rápido.</p></div>' +
        '<button type="button" class="btn btn-primary btn-sm" data-cat-edit="">' + U.icon('plus') + '<span>Nueva categoría</span></button>' +
      '</div>' +
      '<div class="table-wrap"><table class="adm-table"><thead><tr><th>Orden</th><th>Categoría</th><th>Productos</th><th>Visible</th><th>Acciones</th></tr></thead><tbody>' +
      cats.map(function (c) {
        return '<tr>' +
          '<td class="tabular">' + (c.order || 0) + '</td>' +
          '<td><div style="display:flex;align-items:center;gap:10px"><span style="color:var(--brand-primary)">' + U.icon(c.icon || 'tag') + '</span><div><strong>' + U.escapeHtml(c.name) + '</strong><div class="prod-sku">' + U.escapeHtml(c.description || '') + '</div></div></div></td>' +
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
      '<div class="form-row">' +
        '<div class="form-group"><label class="label" for="cf-name">Nombre *</label><input class="input" id="cf-name" value="' + U.escapeHtml(c.name) + '" placeholder="Ej. Moldes y cortadores"></div>' +
        '<div class="form-group"><label class="label" for="cf-order">Orden</label><input class="input tabular" id="cf-order" type="number" value="' + U.escapeHtml(c.order || 0) + '"></div>' +
      '</div>' +
      '<div class="form-group"><label class="label" for="cf-desc">Descripción breve</label><input class="input" id="cf-desc" value="' + U.escapeHtml(c.description || '') + '" placeholder="Qué tipo de productos incluye esta sección"></div>' +
      '<div class="form-group"><span class="label">Ícono visual</span><input type="hidden" id="cf-icon" value="' + U.escapeHtml(c.icon || 'tag') + '"><div class="icon-picker">' +
        U.CATEGORY_ICONS.map(function (ic) {
          return '<button type="button" class="icon-pick-btn' + ((c.icon || 'tag') === ic ? ' is-selected' : '') + '" data-pick-icon="' + ic + '">' + U.icon(ic) + '</button>';
        }).join('') +
      '</div></div>' +
      '<label class="switch"><input type="checkbox" id="cf-active"' + (c.active !== false ? ' checked' : '') + '><span class="switch-track"></span><span class="switch-label">Categoría visible en tienda</span></label>';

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
      '<div class="info-box is-warn">La categoría <strong>' + U.escapeHtml(cat.name) + '</strong> tiene <strong>' + affected.length + ' producto(s)</strong>. Elige a qué categoría pasarlos antes de quitarla:</div>' +
      '<div class="form-group"><label class="label" for="del-cat-target">Mover productos a:</label><select class="select" id="del-cat-target">' +
        '<option value="">Sin categoría</option>' +
        others.map(function (o) { return '<option value="' + U.escapeHtml(o.id) + '">' + U.escapeHtml(o.name) + '</option>'; }).join('') +
      '</select></div>';
    openDrawer('Eliminar categoría', body,
      '<button type="button" class="btn btn-secondary" data-close-drawer>Cancelar</button>' +
      '<button type="button" class="btn btn-danger" id="confirm-cat-del" data-id="' + U.escapeHtml(catId) + '">Mover y eliminar</button>');
  }

  /* ==========================================================================
     MÓDULO 5: MARCAS ALIADAS (Subida directa desde galería)
     ========================================================================== */
  function renderBrands() {
    var brands = (S.state.brands || []).slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
    return '<div class="panel">' +
      '<div class="panel-head">' +
        '<div><h3 class="panel-title">Marcas que vendemos</h3><p class="hint">Sube el logo de tus marcas aliadas desde tu galería para mostrarlas al final del catálogo.</p></div>' +
        '<button type="button" class="btn btn-primary btn-sm" data-brand-edit="">' + U.icon('plus') + '<span>Nueva marca</span></button>' +
      '</div>' +
      '<div class="card-grid-2">' +
      brands.map(function (b) {
        var src = b.logo ? U.safeUrl(U.resolveAsset(b.logo)) : '';
        return '<div class="panel" style="padding:14px;display:grid;gap:10px">' +
          '<div class="brand-adm-logo">' + (src ? '<img src="' + U.escapeHtml(src) + '" alt="' + U.escapeHtml(b.name) + '">' : '<span style="font-family:var(--font-serif);font-size:18px;font-weight:700">' + U.escapeHtml(b.name) + '</span>') + '</div>' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
            '<strong>' + U.escapeHtml(b.name) + '</strong>' +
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
    state.draftBrand = existing ? U.clone(existing) : { id: '', name: '', logo: '', url: '', order: (S.state.brands || []).length + 1, active: true };
    renderBrandDrawer();
  }

  function renderBrandDrawer() {
    var b = state.draftBrand;
    if (!b) return;
    var src = b.logo ? U.safeUrl(U.resolveAsset(b.logo)) : '';
    var body =
      '<div class="form-row">' +
        '<div class="form-group"><label class="label" for="bf-name">Nombre de la marca *</label><input class="input" id="bf-name" value="' + U.escapeHtml(b.name) + '" placeholder="Ej. Cacao Real"></div>' +
        '<div class="form-group"><label class="label" for="bf-order">Orden</label><input class="input tabular" id="bf-order" type="number" value="' + U.escapeHtml(b.order || 0) + '"></div>' +
      '</div>' +
      '<div class="form-group">' +
        '<span class="label">Logo de la marca (opcional)</span>' +
        '<div class="photo-uploader">' +
          '<div class="photo-uploader-preview is-contain" id="bf-logo-preview">' +
            (src ? '<img src="' + U.escapeHtml(src) + '" alt="">' : U.placeholderHtml('', 'tag')) +
          '</div>' +
          '<div class="photo-uploader-body">' +
            '<div class="quick-actions">' +
              '<label class="btn btn-primary btn-sm" style="cursor:pointer">' + U.icon('camera') + '<span>' + (src ? 'Cambiar logo' : 'Elegir logo de galería') + '</span><input type="file" id="bf-upload-logo" accept="image/*" hidden></label>' +
              (src ? '<button type="button" class="btn btn-ghost btn-sm" id="bf-clear-logo">Quitar logo</button>' : '') +
            '</div>' +
            '<span class="hint">Si no subes imagen, la marca se mostrará con tipografía elegante en el catálogo.</span>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<label class="switch"><input type="checkbox" id="bf-active"' + (b.active !== false ? ' checked' : '') + '><span class="switch-track"></span><span class="switch-label">Visible en el catálogo</span></label>';

    openDrawer(b.id ? 'Editar marca' : 'Nueva marca', body,
      '<button type="button" class="btn btn-secondary" data-close-drawer>Cancelar</button>' +
      '<button type="button" class="btn btn-primary" id="bf-save-btn">Guardar marca</button>');
  }

  /* ==========================================================================
     MÓDULO 6: PEDIDOS (Directo a WhatsApp + Estados + Recibo)
     ========================================================================== */
  function orderStatusBadge(st) {
    var map = { nuevo: 'badge-brand', confirmado: 'badge-info', preparando: 'badge-low', listo: 'badge-ok', entregado: 'badge-ok', cancelado: 'badge-danger' };
    var label = (S.ORDER_STATUSES.filter(function (x) { return x.id === st; })[0] || { label: st }).label;
    return '<span class="badge ' + (map[st] || 'badge-out') + '">' + U.escapeHtml(label) + '</span>';
  }

  function renderOrders() {
    var f = state.orderFilter;
    var q = U.normalizeText(f.q);
    var list = (S.state.orders || []).filter(function (o) {
      if (f.status && o.status !== f.status) return false;
      if (q) {
        var hay = U.normalizeText([o.code, o.customer && o.customer.name, o.customer && o.customer.phone, o.notes].join(' '));
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    var rowsHtml = list.map(function (o) {
      var bs = o.totalBs ? U.formatBs(o.totalBs) : '—';
      var waHref = customerWaUrl(o);
      return '<tr>' +
        '<td class="tabular"><strong>' + U.escapeHtml(o.code) + '</strong><div class="prod-sku">' + U.escapeHtml(U.formatDateTime(o.createdAt)) + '</div></td>' +
        '<td><strong>' + U.escapeHtml((o.customer && o.customer.name) || '—') + '</strong><div class="prod-sku">' + U.escapeHtml((o.customer && o.customer.phone) || '') + '</div></td>' +
        '<td>' + U.escapeHtml((o.delivery && o.delivery.mode === 'delivery') ? 'Delivery' : 'Retiro en tienda') + '<div class="prod-sku">' + U.escapeHtml((o.delivery && o.delivery.zone) || o.paymentMethod || '') + '</div></td>' +
        '<td class="tabular"><strong>' + U.escapeHtml(U.formatUsd(o.totalUsd)) + '</strong><div class="prod-sku">' + U.escapeHtml(bs) + '</div></td>' +
        '<td><select class="select" style="padding:6px 9px;font-size:12.5px" data-order-status="' + U.escapeHtml(o.id) + '">' +
          S.ORDER_STATUSES.map(function (st) { return '<option value="' + st.id + '"' + (o.status === st.id ? ' selected' : '') + '>' + U.escapeHtml(st.label) + '</option>'; }).join('') +
        '</select></td>' +
        '<td><div class="row-actions">' +
          (waHref ? '<a class="btn btn-wa btn-xs" href="' + U.escapeHtml(waHref) + '" target="_blank" rel="noopener noreferrer">' + U.icon('whatsapp') + '<span>WhatsApp</span></a>' : '') +
          '<button type="button" class="btn btn-secondary btn-xs" data-order-view="' + U.escapeHtml(o.id) + '">Detalle</button>' +
          '<button type="button" class="icon-btn" data-order-del="' + U.escapeHtml(o.id) + '" title="Eliminar">' + U.icon('trash') + '</button>' +
        '</div></td>' +
      '</tr>';
    }).join('');

    var mobCards = list.map(function (o) {
      var waHref = customerWaUrl(o);
      return '<div class="mob-card">' +
        '<div class="mob-card-top">' +
          '<div><strong class="tabular">' + U.escapeHtml(o.code) + '</strong> · ' + U.escapeHtml((o.customer && o.customer.name) || 'Cliente') + '<div class="prod-sku">' + U.escapeHtml(U.formatDateTime(o.createdAt)) + '</div></div>' +
          orderStatusBadge(o.status) +
        '</div>' +
        '<div class="mob-card-foot">' +
          '<strong class="tabular">' + U.escapeHtml(U.formatUsd(o.totalUsd)) + '</strong>' +
          '<div class="row-actions">' +
            (waHref ? '<a class="btn btn-wa btn-xs" href="' + U.escapeHtml(waHref) + '" target="_blank" rel="noopener noreferrer">' + U.icon('whatsapp') + '<span>WhatsApp</span></a>' : '') +
            '<button type="button" class="btn btn-secondary btn-xs" data-order-view="' + U.escapeHtml(o.id) + '">Ver</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');

    return '<div class="panel">' +
      '<div class="filter-bar">' +
        '<input class="input" id="ord-q" type="search" placeholder="Buscar por código o cliente…" value="' + U.escapeHtml(f.q) + '">' +
        '<select class="select" id="ord-f-status"><option value="">Todos los estados</option>' +
          S.ORDER_STATUSES.map(function (st) { return '<option value="' + st.id + '"' + (f.status === st.id ? ' selected' : '') + '>' + U.escapeHtml(st.label) + '</option>'; }).join('') +
        '</select>' +
        '<div class="filter-bar-right">' +
          '<button type="button" class="btn btn-secondary btn-sm" id="ord-refresh-btn">' + U.icon('refresh') + '<span>Actualizar</span></button>' +
          '<button type="button" class="btn btn-secondary btn-sm" id="ord-export-csv">' + U.icon('download') + '<span>Descargar</span></button>' +
          '<button type="button" class="btn btn-primary btn-sm" id="ord-new-manual">' + U.icon('plus') + '<span>Pedido manual</span></button>' +
        '</div>' +
      '</div>' +
      (list.length
        ? '<div class="table-wrap desktop-table"><table class="adm-table"><thead><tr><th>Pedido</th><th>Cliente</th><th>Entrega</th><th>Total USD / Bs.</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>' + rowsHtml + '</tbody></table></div>' +
          '<div class="mobile-cards">' + mobCards + '</div>'
        : '<p class="hint" style="padding:24px 0;text-align:center">No hay pedidos para mostrar.</p>') +
    '</div>';
  }

  function orderSummaryText(o) {
    var lines = [
      'Pedido ' + o.code + ' — El Punto Repostero',
      'Fecha: ' + U.formatDateTime(o.createdAt),
      'Estado: ' + o.status,
      'Cliente: ' + ((o.customer && o.customer.name) || '—') + (o.customer && o.customer.phone ? ' (' + o.customer.phone + ')' : ''),
      'Entrega: ' + (o.delivery && o.delivery.mode === 'delivery' ? 'Delivery' + (o.delivery.zone ? ' — ' + o.delivery.zone : '') : 'Retiro en tienda'),
      'Pago: ' + (o.paymentMethod || '—'),
      '', 'Productos:'
    ];
    (o.items || []).forEach(function (it) {
      lines.push('• ' + it.qty + ' x ' + it.name + (it.variantLabel ? ' (' + it.variantLabel + ')' : '') + ' — ' + U.formatUsd(U.round2(it.priceUsd * it.qty)));
    });
    lines.push('', 'Total USD: ' + U.formatUsd(o.totalUsd));
    if (o.totalBs && o.bcvRate) lines.push('Total Bs.: ' + U.formatBs(o.totalBs) + ' (Tasa: ' + U.formatBsNumber(o.bcvRate) + ')');
    if (o.notes) lines.push('Notas: ' + o.notes);
    return lines.join('\n');
  }

  function openOrderDetailDrawer(orderId) {
    var o = (S.state.orders || []).filter(function (x) { return x.id === orderId; })[0];
    if (!o) return;
    var waHref = customerWaUrl(o);

    var body =
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">' +
        '<div><strong class="tabular" style="font-size:18px">' + U.escapeHtml(o.code) + '</strong><div class="hint">' + U.escapeHtml(U.formatDateTime(o.createdAt)) + '</div></div>' +
        '<select class="select" style="width:auto" data-order-status="' + U.escapeHtml(o.id) + '">' +
          S.ORDER_STATUSES.map(function (st) { return '<option value="' + st.id + '"' + (o.status === st.id ? ' selected' : '') + '>' + U.escapeHtml(st.label) + '</option>'; }).join('') +
        '</select>' +
      '</div>' +
      (waHref
        ? '<a class="btn btn-wa btn-lg btn-block" href="' + U.escapeHtml(waHref) + '" target="_blank" rel="noopener noreferrer">' + U.icon('whatsapp') + '<span>Escribir al cliente por WhatsApp</span></a>'
        : '<div class="info-box is-warn">El cliente no dejó número de teléfono registrado en este pedido.</div>') +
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
        '<div style="display:flex;justify-content:space-between;margin-top:4px"><span>Total Bs.' + (o.bcvRate ? ' (Tasa ' + U.formatBsNumber(o.bcvRate) + ')' : '') + '</span><strong class="tabular">' + U.escapeHtml(o.totalBs ? U.formatBs(o.totalBs) : 'Por confirmar') + '</strong></div>' +
      '</div>';

    var foot =
      '<button type="button" class="btn btn-secondary btn-sm" data-order-copy="' + U.escapeHtml(o.id) + '">' + U.icon('copy') + '<span>Copiar resumen</span></button>' +
      '<button type="button" class="btn btn-primary btn-sm" data-order-print="' + U.escapeHtml(o.id) + '">' + U.icon('print') + '<span>Imprimir recibo</span></button>';

    openDrawer('Detalle del pedido', body, foot);
  }

  function printOrderTicket(orderId) {
    var o = (S.state.orders || []).filter(function (x) { return x.id === orderId; })[0];
    if (!o) return;
    var cfg = S.getConfig();
    $('print-area').innerHTML =
      '<div class="print-head"><div><h2>' + U.escapeHtml(cfg.storeName || 'El Punto Repostero') + '</h2><div>' + U.escapeHtml(cfg.whatsappDisplay || '') + ' · Puerto Ordaz</div></div>' +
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
        (o.totalBs ? '<div>Total Bs.: ' + U.escapeHtml(U.formatBs(o.totalBs)) + ' (Tasa ' + U.escapeHtml(U.formatBsNumber(o.bcvRate)) + ')</div>' : '') +
      '</div>';
    window.print();
  }

  function exportOrdersCsv() {
    var headers = ['Codigo', 'Fecha', 'Estado', 'Cliente', 'Telefono', 'Entrega', 'Zona', 'Pago', 'Total_USD', 'Tasa_BCV', 'Total_Bs', 'Productos', 'Notas'];
    var rows = [headers.join(',')];
    (S.state.orders || []).forEach(function (o) {
      var itemsTxt = (o.items || []).map(function (i) { return i.qty + 'x ' + i.name + (i.variantLabel ? ' (' + i.variantLabel + ')' : ''); }).join(' | ');
      rows.push([
        o.code, U.formatDateTime(o.createdAt), o.status,
        o.customer && o.customer.name, o.customer && o.customer.phone,
        o.delivery && o.delivery.mode === 'delivery' ? 'Delivery' : 'Retiro', o.delivery && o.delivery.zone,
        o.paymentMethod, o.totalUsd, o.bcvRate == null ? '' : o.bcvRate, o.totalBs == null ? '' : o.totalBs,
        itemsTxt, o.notes
      ].map(csvCell).join(','));
    });
    U.downloadFile('pedidos-punto-repostero.csv', '\uFEFF' + rows.join('\r\n'), 'text/csv;charset=utf-8');
    U.toast('Lista de pedidos descargada', 'ok');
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
        '<div class="form-group"><label class="label" for="mo-phone">WhatsApp / Teléfono</label><input class="input" id="mo-phone" value="' + U.escapeHtml(d.phone) + '" placeholder="0424-000-0000"></div>' +
      '</div>' +
      '<div class="form-row">' +
        '<div class="form-group"><label class="label" for="mo-del">Modalidad</label><select class="select" id="mo-del"><option value="pickup"' + (d.deliveryMode === 'pickup' ? ' selected' : '') + '>Retiro en tienda</option><option value="delivery"' + (d.deliveryMode === 'delivery' ? ' selected' : '') + '>Delivery</option></select></div>' +
        '<div class="form-group"><label class="label" for="mo-pay">Método de pago</label><select class="select" id="mo-pay">' + methods.map(function (m) { return '<option value="' + U.escapeHtml(m) + '"' + (d.paymentMethod === m ? ' selected' : '') + '>' + U.escapeHtml(m) + '</option>'; }).join('') + '</select></div>' +
      '</div>' +
      '<div class="form-group"><label class="label" for="mo-zone">Zona / referencia (si aplica)</label><input class="input" id="mo-zone" value="' + U.escapeHtml(d.zone) + '"></div>' +
      '<div class="form-group"><label class="label">Agregar producto</label>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
          '<select class="select" id="mo-pick" style="flex:1;min-width:200px">' + optionsHtml + '</select>' +
          '<input class="input tabular" id="mo-qty" type="number" min="1" value="1" style="width:74px">' +
          '<button type="button" class="btn btn-soft btn-sm" id="mo-add-item">+ Agregar</button>' +
        '</div>' +
      '</div>' +
      (d.items.length
        ? '<table class="adm-table"><thead><tr><th>Producto</th><th>Cant.</th><th>Sub.</th><th></th></tr></thead><tbody>' +
          d.items.map(function (it, idx) {
            return '<tr><td>' + U.escapeHtml(it.name + ' (' + it.variantLabel + ')') + '</td><td class="tabular">' + it.qty + '</td><td class="tabular">' + U.escapeHtml(U.formatUsd(U.round2(it.priceUsd * it.qty))) + '</td><td><button type="button" class="icon-btn" data-mo-rm="' + idx + '">' + U.icon('trash') + '</button></td></tr>';
          }).join('') + '</tbody></table>'
        : '<p class="hint">Agrega al menos un producto para guardar el pedido.</p>') +
      '<div class="form-group"><label class="label" for="mo-notes">Notas</label><textarea class="textarea" id="mo-notes" rows="2">' + U.escapeHtml(d.notes) + '</textarea></div>' +
      '<div class="info-box"><strong class="tabular">Total: ' + U.escapeHtml(U.formatUsd(totalUsd)) + '</strong> · <span class="tabular">' + U.escapeHtml(BCV.formatBs(totalUsd) || 'Por confirmar') + '</span></div>';

    openDrawer('Registrar pedido manual', body,
      '<button type="button" class="btn btn-secondary" data-close-drawer>Cancelar</button>' +
      '<button type="button" class="btn btn-primary" id="mo-save-btn">Guardar pedido</button>');
  }

  /* ==========================================================================
     MÓDULO 7: CONFIGURACIÓN (100% intuitiva, SIN código ni tecnicismos)
     ========================================================================== */
  function renderSettings() {
    var cfg = S.getConfig();
    var maps = cfg.maps || {};
    var bcv = cfg.bcv || {};
    var bcvSt = BCV.getStatus();
    var perm = notificationPermission();
    var permBadge = perm === 'granted' ? '<span class="badge badge-ok">Activadas</span>' : (perm === 'denied' ? '<span class="badge badge-danger">Bloqueadas</span>' : '<span class="badge badge-low">Sin activar</span>');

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
      /* 1. Ubicación en Google Maps — SÚPER SENCILLO */
      '<div class="panel">' +
        '<div class="panel-head"><h3 class="panel-title">Ubicación en Google Maps</h3><span class="badge ' + (maps.showPendingNotice ? 'badge-low' : 'badge-ok') + '">' + (maps.showPendingNotice ? 'Pin por confirmar' : 'Ubicación confirmada') + '</span></div>' +
        '<div class="info-box is-neutral" style="margin-bottom:14px">' +
          '<strong>¿Cómo colocar tu tienda en el mapa? (muy fácil):</strong>' +
          '<ol>' +
            '<li>Si estás en la tienda ahora mismo, pulsa <strong>Usar mi ubicación actual</strong> y listo.</li>' +
            '<li>O abre Google Maps, mantén presionado sobre tu local, copia los números de ubicación (ejemplo: <em>8.2971, -62.7418</em>) o tu dirección y pégalos abajo.</li>' +
          '</ol>' +
        '</div>' +
        '<div style="display:grid;gap:12px">' +
          '<div class="form-group">' +
            '<label class="label" for="cfg-maps-addr">Dirección que leerán tus clientes</label>' +
            '<input class="input" id="cfg-maps-addr" value="' + U.escapeHtml(maps.addressText || '') + '" placeholder="Ej. Alta Vista, Puerto Ordaz, Estado Bolívar">' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="label" for="cfg-maps-loc">Coordenadas, dirección o enlace de Google Maps</label>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
              '<input class="input" style="flex:1;min-width:220px" id="cfg-maps-loc" value="' + U.escapeHtml(maps.coords || '') + '" placeholder="Ej. 8.2971, -62.7418 o pega el enlace de Google Maps">' +
              '<button type="button" class="btn btn-soft btn-sm" id="cfg-maps-gps">' + U.icon('crosshair') + '<span>Usar mi ubicación actual</span></button>' +
              '<a class="btn btn-secondary btn-sm" href="https://www.google.com/maps/search/Puerto+Ordaz,+Bolivar,+Venezuela" target="_blank" rel="noopener noreferrer">' + U.icon('pin') + '<span>Buscar en Google Maps</span></a>' +
            '</div>' +
            '<span class="hint" id="cfg-maps-msg">El mapa de abajo se actualiza al instante para que compruebes el punto.</span>' +
          '</div>' +
          '<iframe class="maps-preview" id="cfg-maps-preview" title="Vista previa de ubicación" loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="' + U.escapeHtml(U.safeUrl(maps.embedUrl) || '') + '"></iframe>' +
          '<label class="switch"><input type="checkbox" id="cfg-maps-pending"' + (maps.showPendingNotice ? ' checked' : '') + '><span class="switch-track"></span><span class="switch-label">Mostrar aviso temporal mientras se confirma el punto exacto</span></label>' +
          '<div class="form-group"><label class="label" for="cfg-maps-notice">Mensaje del aviso temporal (opcional)</label><input class="input" id="cfg-maps-notice" value="' + U.escapeHtml(maps.pendingNotice || '') + '"></div>' +
          '<div><button type="button" class="btn btn-primary btn-sm" id="cfg-save-maps">Guardar ubicación</button></div>' +
        '</div>' +
      '</div>' +

      /* 2. Notificaciones de pedidos nuevos */
      '<div class="panel">' +
        '<div class="panel-head"><h3 class="panel-title">Notificaciones de pedidos nuevos</h3>' + permBadge + '</div>' +
        '<div style="display:grid;gap:12px">' +
          '<p class="hint">Recibe una alerta en tu teléfono o computadora apenas llegue un pedido nuevo para revisarlo e ir directo al WhatsApp del cliente.</p>' +
          '<label class="switch"><input type="checkbox" id="cfg-notif-sound"' + (soundEnabled() ? ' checked' : '') + '><span class="switch-track"></span><span class="switch-label">Sonido de alerta cuando llegue un pedido</span></label>' +
          '<div class="quick-actions">' +
            '<button type="button" class="btn btn-primary btn-sm" id="cfg-enable-notif">' + U.icon('bell') + '<span>' + (perm === 'granted' ? 'Notificaciones activas ✓' : 'Activar notificaciones en este dispositivo') + '</span></button>' +
            '<button type="button" class="btn btn-secondary btn-sm" id="cfg-test-notif">Probar notificación</button>' +
          '</div>' +
          '<div class="info-box is-neutral"><strong>Consejo para tu teléfono:</strong> abre este enlace en Chrome o Safari y elige <em>"Agregar a pantalla de inicio"</em> para tenerlo como una app y recibir los avisos más cómodo.</div>' +
        '</div>' +
      '</div>' +

      /* 3. Datos de la tienda, redes y horario */
      '<div class="panel">' +
        '<div class="panel-head"><h3 class="panel-title">Datos de la tienda, redes y horario</h3></div>' +
        '<div style="display:grid;gap:12px">' +
          '<div class="form-row">' +
            '<div class="form-group"><label class="label" for="cfg-name">Nombre de la tienda</label><input class="input" id="cfg-name" value="' + U.escapeHtml(cfg.storeName || '') + '"></div>' +
            '<div class="form-group"><label class="label" for="cfg-sub">Subtítulo</label><input class="input" id="cfg-sub" value="' + U.escapeHtml(cfg.storeSubtitle || '') + '"></div>' +
          '</div>' +
          '<div class="form-row">' +
            '<div class="form-group"><label class="label" for="cfg-wa-num">WhatsApp de pedidos (con 58)</label><input class="input tabular" id="cfg-wa-num" value="' + U.escapeHtml(cfg.whatsappNumber || '') + '"></div>' +
            '<div class="form-group"><label class="label" for="cfg-wa-disp">Número visible al cliente</label><input class="input tabular" id="cfg-wa-disp" value="' + U.escapeHtml(cfg.whatsappDisplay || '') + '"></div>' +
          '</div>' +
          '<div class="form-row">' +
            '<div class="form-group"><label class="label" for="cfg-ig-h">Instagram (@usuario)</label><input class="input" id="cfg-ig-h" value="' + U.escapeHtml(cfg.instagramHandle || '') + '"></div>' +
            '<div class="form-group"><label class="label" for="cfg-ig-u">Enlace de Instagram</label><input class="input" id="cfg-ig-u" value="' + U.escapeHtml(cfg.instagramUrl || '') + '"></div>' +
          '</div>' +
          '<div class="form-row">' +
            '<div class="form-group"><label class="label" for="cfg-tt-h">TikTok (@usuario)</label><input class="input" id="cfg-tt-h" value="' + U.escapeHtml(cfg.tiktokHandle || '') + '"></div>' +
            '<div class="form-group"><label class="label" for="cfg-tt-u">Enlace de TikTok</label><input class="input" id="cfg-tt-u" value="' + U.escapeHtml(cfg.tiktokUrl || '') + '"></div>' +
          '</div>' +
          '<div class="form-group"><label class="label" for="cfg-payments">Métodos de pago aceptados (separados por coma)</label><input class="input" id="cfg-payments" value="' + U.escapeHtml((cfg.paymentMethods || []).join(', ')) + '"></div>' +
          '<div class="form-group"><span class="label">Horario semanal de atención (hora de Venezuela)</span><div class="schedule-edit-grid" id="cfg-schedule-grid">' + schedHtml + '</div></div>' +
          '<div><button type="button" class="btn btn-primary btn-sm" id="cfg-save-store">Guardar datos y horario</button></div>' +
        '</div>' +
      '</div>' +

      /* 4. Tasa BCV */
      '<div class="panel">' +
        '<div class="panel-head"><h3 class="panel-title">Tasa BCV del día</h3><span class="badge ' + (bcvSt.source === 'live' ? 'badge-ok' : 'badge-brand') + '">' + U.escapeHtml(bcvSt.sourceLabel) + '</span></div>' +
        '<div style="display:grid;gap:12px">' +
          '<div class="form-row">' +
            '<div class="form-group"><label class="label" for="cfg-bcv-mode">Tipo de actualización</label><select class="select" id="cfg-bcv-mode"><option value="auto"' + (bcv.mode !== 'manual' ? ' selected' : '') + '>Automática (en vivo)</option><option value="manual"' + (bcv.mode === 'manual' ? ' selected' : '') + '>Tasa fija manual</option></select></div>' +
            '<div class="form-group"><label class="label" for="cfg-bcv-rate">Tasa fija / respaldo (Bs.)</label><input class="input tabular" id="cfg-bcv-rate" type="number" step="0.01" min="0" value="' + U.escapeHtml(bcv.manualRate || '') + '"></div>' +
          '</div>' +
          '<div class="quick-actions">' +
            '<button type="button" class="btn btn-primary btn-sm" id="cfg-save-bcv">Guardar tasa BCV</button>' +
            '<button type="button" class="btn btn-secondary btn-sm" id="cfg-test-bcv">' + U.icon('refresh') + '<span>Actualizar tasa ahora</span></button>' +
          '</div>' +
        '</div>' +
      '</div>' +

      /* 5. Seguridad y cambio de contraseña */
      '<div class="panel">' +
        '<div class="panel-head"><h3 class="panel-title">Seguridad y contraseña</h3><span class="badge badge-ok">' + U.icon('shield') + '<span>Sesión protegida</span></span></div>' +
        '<div style="display:grid;gap:12px">' +
          '<p class="hint">Puedes cambiar tu contraseña de acceso en cualquier momento. Usa al menos 8 caracteres combinando letras y números.</p>' +
          '<div class="form-row">' +
            '<div class="form-group"><label class="label" for="cfg-new-pass">Nueva contraseña</label><input class="input" id="cfg-new-pass" type="password" autocomplete="new-password" placeholder="Mínimo 8 caracteres"></div>' +
            '<div class="form-group"><label class="label" for="cfg-new-pass-2">Confirmar nueva contraseña</label><input class="input" id="cfg-new-pass-2" type="password" autocomplete="new-password" placeholder="Repite la contraseña"></div>' +
          '</div>' +
          '<div><button type="button" class="btn btn-secondary btn-sm" id="cfg-change-pass">Actualizar contraseña</button></div>' +
        '</div>' +
      '</div>';
  }

  /* ---------------- Render de pestaña actual ---------------- */
  function renderCurrentTab() {
    var host = $('adm-content');
    if (!host) return;
    if (state.tab === 'dashboard') host.innerHTML = renderDashboard();
    else if (state.tab === 'orders') host.innerHTML = renderOrders();
    else if (state.tab === 'products') host.innerHTML = renderProducts();
    else if (state.tab === 'banners') host.innerHTML = renderBanners();
    else if (state.tab === 'categories') host.innerHTML = renderCategories();
    else if (state.tab === 'brands') host.innerHTML = renderBrands();
    else if (state.tab === 'settings') host.innerHTML = renderSettings();
  }

  /* ---------------- Hidratar íconos ---------------- */
  function hydrateStaticIcons() {
    document.querySelectorAll('[data-ico]').forEach(function (el) {
      el.innerHTML = U.icon(el.getAttribute('data-ico'));
    });
    var map = {
      'login-lock-ico': 'lock',
      'login-pass-toggle': 'eye',
      'sidebar-close': 'close',
      'sidebar-open': 'menu',
      'sidebar-ext-ico': 'external',
      'adm-bcv-refresh': 'refresh',
      'notif-bell-ico': 'bell',
      'adm-drawer-close': 'close'
    };
    Object.keys(map).forEach(function (id) {
      var el = $(id);
      if (el) el.innerHTML = U.icon(map[id]);
    });
  }

  function setupErrorFallback() {
    document.addEventListener('error', function (e) {
      var img = e.target;
      if (!img || img.tagName !== 'IMG') return;
      if (img.hasAttribute('data-adm-fb')) {
        var wrap = img.parentElement;
        if (wrap) wrap.innerHTML = U.placeholderHtml('', 'cupcake');
      }
    }, true);
  }

  /* ---------------- Eventos ---------------- */
  function bindEvents() {
    // Cambio de tema (claro predeterminado / oscuro opcional)
    document.addEventListener('click', function (e) {
      if (e.target.closest('[data-theme-toggle]')) U.toggleTheme();
    });

    // Login rápido (solo contraseña + opción discreta para cambiar cuenta)
    $('login-pass-toggle').addEventListener('click', function () {
      var inp = $('login-password');
      var show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      this.innerHTML = U.icon(show ? 'eyeOff' : 'eye');
    });

    $('toggle-account-btn').addEventListener('click', function () {
      var wrap = $('login-account-wrap');
      var emailInp = $('login-email');
      if (!wrap) return;
      wrap.hidden = !wrap.hidden;
      if (!wrap.hidden && emailInp) {
        emailInp.value = currentAdminEmail();
        emailInp.focus();
      }
    });

    $('login-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var pw = $('login-password').value;
      var remember = $('login-remember').checked;
      var err = $('login-error');
      var btn = $('login-submit-btn');
      var emailWrap = $('login-account-wrap');
      var emailInp = $('login-email');
      var email = (emailWrap && !emailWrap.hidden && emailInp && emailInp.value.trim())
        ? emailInp.value.trim()
        : currentAdminEmail();

      if (!pw) {
        err.textContent = 'Escribe tu contraseña para continuar.';
        err.hidden = false;
        return;
      }
      err.hidden = true;
      if (btn) { btn.disabled = true; btn.textContent = 'Entrando…'; }

      S.cloud.signIn(email, pw, remember).then(function () {
        return S.cloud.verifyAdmin().then(function (check) {
          if (check.isAdmin) {
            S.set(ACCT_KEY, email);
            if (emailWrap) emailWrap.hidden = true;
            state.authed = true;
            enterAdmin();
            return;
          }
          S.cloud.signOut();
          err.textContent = 'Esta cuenta no tiene permisos de administración.';
          err.hidden = false;
        });
      }, function (authErr) {
        err.textContent = formatAuthError(authErr);
        err.hidden = false;
        $('login-password').select();
      }).then(function () {
        if (btn) { btn.disabled = false; btn.textContent = 'Entrar al panel'; }
      });
    });

    $('logout-btn').addEventListener('click', function () {
      clearSession();
      $('admin-app').hidden = true;
      $('login-screen').hidden = false;
      $('login-password').value = '';
      $('login-password').focus();
    });

    // Navegación sidebar, drawer, campana
    $('sidebar-nav').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-tab]');
      if (btn) switchTab(btn.getAttribute('data-tab'));
    });
    $('sidebar-open').addEventListener('click', openSidebar);
    $('sidebar-close').addEventListener('click', closeSidebar);
    $('adm-drawer-close').addEventListener('click', closeDrawer);
    $('adm-backdrop').addEventListener('click', function () { closeDrawer(); closeSidebar(); });

    $('notif-bell-btn').addEventListener('click', function (e) {
      e.stopPropagation();
      toggleNotifPopover();
    });
    document.addEventListener('click', function (e) {
      if (state.notifOpen && !e.target.closest('.notif-wrap')) toggleNotifPopover(false);
    });

    $('adm-bcv-refresh').addEventListener('click', function () {
      BCV.refreshRate(true).then(function (st) {
        U.toast(st.source === 'live' ? 'Tasa BCV actualizada: ' + U.formatBs(st.rate) : 'Tasa BCV: ' + st.sourceLabel, st.source === 'live' ? 'ok' : '');
      });
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (state.notifOpen) toggleNotifPopover(false);
        if (state.drawerOpen) closeDrawer();
        if (state.sidebarOpen) closeSidebar();
      }
    });

    // Delegación general de clics
    document.addEventListener('click', function (e) {
      var t = e.target;

      if (t.closest('[data-close-drawer]')) { closeDrawer(); return; }
      var goTab = t.closest('[data-go-tab]');
      if (goTab) { switchTab(goTab.getAttribute('data-go-tab')); return; }

      if (t.closest('#dismiss-order-alert')) {
        state.activeAlertOrder = null;
        if ($('order-alert-bar')) $('order-alert-bar').hidden = true;
        return;
      }

      if (t.closest('#dash-enable-notif') || t.closest('#cfg-enable-notif') || t.closest('#pop-enable-notif')) {
        requestNotificationPermission();
        return;
      }

      if (t.closest('#cfg-test-notif')) {
        playOrderChime();
        if (notificationPermission() === 'granted') {
          sendDeviceNotification('Notificación de prueba · El Punto Repostero', 'Así recibirás las alertas cuando entre un pedido nuevo.', '');
          U.toast('Notificación de prueba enviada', 'ok');
        } else {
          requestNotificationPermission().then(function (perm) {
            if (perm === 'granted') {
              sendDeviceNotification('Notificación de prueba · El Punto Repostero', '¡Listo! Ya recibirás las alertas de nuevos pedidos.', '');
            }
          });
        }
        return;
      }

      if (t.closest('#dash-seed-btn')) {
        var sb = $('dash-seed-btn');
        if (sb) { sb.disabled = true; sb.textContent = 'Cargando catálogo…'; }
        S.cloud.pushAll().then(function () {
          U.toast('Catálogo base cargado en línea', 'ok');
          syncChrome();
          renderCurrentTab();
        }, function () {
          U.toast('No se pudo cargar ahora. Revisa tu conexión.', 'error');
          if (sb) { sb.disabled = false; sb.textContent = 'Cargar productos de ejemplo'; }
        });
        return;
      }

      var act = t.closest('[data-action]');
      if (act) {
        if (act.getAttribute('data-action') === 'new-product') openProductDrawer(null);
        return;
      }

      // Dashboard BCV
      if (t.closest('#dash-bcv-save')) {
        var mode = $('dash-bcv-mode').value;
        var rate = U.toNumber($('dash-bcv-rate').value, 0);
        if (mode === 'manual' && !U.isValidRate(rate)) { U.toast('Ingresa una tasa mayor a 0', 'error'); return; }
        safeSave(function () { return S.patchConfig({ bcv: { mode: mode, manualRate: rate } }); }, 'Tasa BCV guardada')
          .then(function () { return BCV.refreshRate(mode === 'auto'); })
          .then(function () { renderCurrentTab(); });
        return;
      }
      if (t.closest('#dash-bcv-refresh') || t.closest('#cfg-test-bcv')) {
        BCV.refreshRate(true).then(function (st) {
          syncChrome();
          renderCurrentTab();
          U.toast(st.source === 'live' ? 'Tasa actualizada: ' + U.formatBs(st.rate) : 'Tasa actual: ' + st.sourceLabel, st.source === 'live' ? 'ok' : '');
        });
        return;
      }

      // Productos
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

      // Drawer producto
      if (t.closest('#pf-clear-img') && state.draftProduct) {
        state.draftProduct.image = '';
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
        var idx = parseInt(vMove.closest('[data-v-idx]').getAttribute('data-v-idx'), 10);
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

      // Carrusel de 5 fotos
      var bnEdit = t.closest('[data-banner-edit]');
      if (bnEdit) { openBannerDrawer(bnEdit.getAttribute('data-banner-edit') || null); return; }
      var bnDel = t.closest('[data-banner-del]');
      if (bnDel) {
        var bnid = bnDel.getAttribute('data-banner-del');
        if (!window.confirm('¿Quitar esta foto del carrusel?')) return;
        var nextSlides = (S.state.banners || []).filter(function (x) { return x.id !== bnid; })
          .map(function (x, i) { x.order = i + 1; return x; });
        safeSave(function () { return S.saveBanners(nextSlides); }, 'Foto quitada del carrusel').then(function () { renderCurrentTab(); });
        return;
      }
      var bnMove = t.closest('[data-banner-move]');
      if (bnMove) {
        var mid = bnMove.getAttribute('data-id');
        var delta = parseInt(bnMove.getAttribute('data-banner-move'), 10);
        var sorted = U.clone(S.state.banners || []).sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
        var curI = -1;
        sorted.forEach(function (x, k) { if (x.id === mid) curI = k; });
        var nxtI = curI + delta;
        if (curI > -1 && nxtI >= 0 && nxtI < sorted.length) {
          var swp = sorted[curI]; sorted[curI] = sorted[nxtI]; sorted[nxtI] = swp;
          sorted.forEach(function (x, k) { x.order = k + 1; });
          safeSave(function () { return S.saveBanners(sorted); }, 'Orden actualizado').then(function () { renderCurrentTab(); });
        }
        return;
      }
      if (t.closest('#bn-save-btn') && state.draftSlide) {
        if (state.uploading) { U.toast('Espera a que termine de subir la foto…'); return; }
        var sl = state.draftSlide;
        if (!sl.imageDesktop && !sl.imageMobile) { U.toast('Elige una foto de tu galería primero', 'error'); return; }
        var catTarget = $('bn-cat-target') ? $('bn-cat-target').value : '';
        sl.title = $('bn-title').value.trim();
        sl.subtitle = $('bn-sub').value.trim();
        sl.ctaLabel = $('bn-cta-label').value.trim();
        sl.ctaHref = catTarget ? ('#catalogo?categoria=' + encodeURIComponent(catTarget)) : '#catalogo';
        sl.active = $('bn-active').checked;
        var listBn = U.clone(S.state.banners || []), foundBn = false;
        listBn = listBn.map(function (x) { if (x.id === sl.id) { foundBn = true; return sl; } return x; });
        if (!foundBn) listBn.push(sl);
        safeSave(function () { return S.saveBanners(listBn); }, 'Carrusel actualizado').then(function (ok) { if (ok) { closeDrawer(); renderCurrentTab(); } });
        return;
      }

      // Categorías
      var cEdit = t.closest('[data-cat-edit]');
      if (cEdit) { openCategoryDrawer(cEdit.getAttribute('data-cat-edit') || null); return; }
      var cDel = t.closest('[data-cat-del]');
      if (cDel) { openCategoryDeleteDrawer(cDel.getAttribute('data-cat-del')); return; }
      var pickIco = t.closest('[data-pick-icon]');
      if (pickIco) {
        $('cf-icon').value = pickIco.getAttribute('data-pick-icon');
        document.querySelectorAll('.icon-pick-btn').forEach(function (b) { b.classList.toggle('is-selected', b === pickIco); });
        return;
      }
      if (t.closest('#cf-save-btn')) {
        var cName = $('cf-name').value.trim();
        if (!cName) { U.toast('Escribe el nombre de la categoría', 'error'); return; }
        var cid = $('cf-id').value.trim();
        var cSlug = U.slugify(cName) || U.uid('cat');
        var listC = U.clone(S.state.categories || []);
        var objC = { id: cid || cSlug, name: cName, slug: cid ? cSlug : cSlug, icon: $('cf-icon').value || 'tag', description: $('cf-desc').value.trim(), order: parseInt($('cf-order').value, 10) || 0, active: $('cf-active').checked };
        var foundC = false;
        listC = listC.map(function (x) { if (x.id === objC.id) { foundC = true; objC.slug = x.slug || cSlug; return objC; } return x; });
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
        safeSave(function () { return S.saveProducts(nextProds).then(function () { return S.saveCategories(nextCats); }); }, 'Categoría eliminada').then(function (ok) { if (ok) { closeDrawer(); renderCurrentTab(); } });
        return;
      }

      // Marcas
      var bEdit = t.closest('[data-brand-edit]');
      if (bEdit) { openBrandDrawer(bEdit.getAttribute('data-brand-edit') || null); return; }
      var bDel = t.closest('[data-brand-del]');
      if (bDel) {
        var bid = bDel.getAttribute('data-brand-del');
        if (!window.confirm('¿Eliminar esta marca?')) return;
        safeSave(function () { return S.saveBrands((S.state.brands || []).filter(function (x) { return x.id !== bid; })); }, 'Marca eliminada').then(function () { renderCurrentTab(); });
        return;
      }
      if (t.closest('#bf-clear-logo') && state.draftBrand) {
        state.draftBrand.logo = '';
        renderBrandDrawer();
        return;
      }
      if (t.closest('#bf-save-btn') && state.draftBrand) {
        if (state.uploading) { U.toast('Espera a que termine de subir el logo…'); return; }
        var bName = $('bf-name').value.trim();
        if (!bName) { U.toast('Escribe el nombre de la marca', 'error'); return; }
        var bId = state.draftBrand.id || U.slugify(bName) || U.uid('brand');
        var objB = { id: bId, name: bName, logo: state.draftBrand.logo || '', url: '', order: parseInt($('bf-order').value, 10) || 0, active: $('bf-active').checked };
        var listB = U.clone(S.state.brands || []), foundB = false;
        listB = listB.map(function (x) { if (x.id === objB.id) { foundB = true; return objB; } return x; });
        if (!foundB) listB.push(objB);
        safeSave(function () { return S.saveBrands(listB); }, 'Marca guardada').then(function (ok) { if (ok) { closeDrawer(); renderCurrentTab(); } });
        return;
      }

      // Pedidos
      var oView = t.closest('[data-order-view]');
      if (oView) { toggleNotifPopover(false); openOrderDetailDrawer(oView.getAttribute('data-order-view')); return; }
      var oDel = t.closest('[data-order-del]');
      if (oDel) {
        if (!window.confirm('¿Eliminar este pedido?')) return;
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
      if (t.closest('#ord-refresh-btn')) {
        S.cloud.fetchOrders().then(function (ords) {
          S.saveOrders(ords || []);
          syncChrome();
          renderCurrentTab();
          U.toast('Pedidos actualizados', 'ok');
        }, function () { U.toast('No se pudieron actualizar los pedidos', 'error'); });
        return;
      }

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
          status: 'nuevo', source: 'manual',
          customer: { name: d.name.trim(), phone: d.phone.trim() },
          delivery: { mode: d.deliveryMode, zone: d.zone.trim() },
          paymentMethod: d.paymentMethod, notes: d.notes.trim(),
          items: d.items, totalUsd: totUsd, bcvRate: rate, bcvSource: rate ? bst.sourceLabel : '',
          totalBs: rate ? U.round2(totUsd * rate) : null
        }).then(function () { closeDrawer(); syncChrome(); renderCurrentTab(); U.toast('Pedido guardado', 'ok'); });
        return;
      }

      // Configuración: GPS para Google Maps
      if (t.closest('#cfg-maps-gps')) {
        if (!('geolocation' in navigator)) { U.toast('Este dispositivo no permite obtener la ubicación automática', 'warn'); return; }
        var gBtn = $('cfg-maps-gps');
        if (gBtn) gBtn.disabled = true;
        U.toast('Obteniendo tu ubicación actual…');
        navigator.geolocation.getCurrentPosition(function (pos) {
          if (gBtn) gBtn.disabled = false;
          var cStr = pos.coords.latitude.toFixed(6) + ', ' + pos.coords.longitude.toFixed(6);
          if ($('cfg-maps-loc')) $('cfg-maps-loc').value = cStr;
          var parsed = buildMapsFromUserInput(cStr, $('cfg-maps-addr') ? $('cfg-maps-addr').value : '');
          if ($('cfg-maps-preview')) $('cfg-maps-preview').src = parsed.embedUrl;
          if ($('cfg-maps-msg')) $('cfg-maps-msg').textContent = '✓ Ubicación detectada (' + cStr + '). Pulsa "Guardar ubicación" para aplicarla.';
          U.toast('Ubicación detectada correctamente', 'ok');
        }, function () {
          if (gBtn) gBtn.disabled = false;
          U.toast('No se pudo obtener el GPS. Permite el acceso a ubicación o pega las coordenadas de Google Maps.', 'warn');
        }, { enableHighAccuracy: true, timeout: 10000 });
        return;
      }

      if (t.closest('#cfg-save-maps')) {
        var addr = $('cfg-maps-addr').value.trim();
        var locVal = $('cfg-maps-loc').value.trim();
        var built = buildMapsFromUserInput(locVal, addr);
        if ($('cfg-maps-preview')) $('cfg-maps-preview').src = built.embedUrl;
        safeSave(function () {
          return S.patchConfig({
            maps: {
              addressText: addr || 'Puerto Ordaz, Estado Bolívar, Venezuela',
              coords: built.coords,
              embedUrl: built.embedUrl,
              mapsLink: built.mapsLink,
              showPendingNotice: $('cfg-maps-pending').checked,
              pendingNotice: $('cfg-maps-notice').value.trim(),
              status: $('cfg-maps-pending').checked ? 'pending_verification' : 'verified'
            }
          });
        }, built.note || 'Ubicación guardada en el catálogo').then(function () { renderCurrentTab(); });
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
        }, 'Datos de la tienda guardados');
        return;
      }

      if (t.closest('#cfg-save-bcv')) {
        var bMode = $('cfg-bcv-mode').value;
        var bRate = U.toNumber($('cfg-bcv-rate').value, 0);
        if (bMode === 'manual' && !U.isValidRate(bRate)) { U.toast('Ingresa una tasa válida', 'error'); return; }
        safeSave(function () { return S.patchConfig({ bcv: { mode: bMode, manualRate: bRate } }); }, 'Tasa BCV guardada')
          .then(function () { return BCV.refreshRate(bMode === 'auto'); })
          .then(function () { syncChrome(); renderCurrentTab(); });
        return;
      }

      if (t.closest('#cfg-change-pass')) {
        var np1 = $('cfg-new-pass').value;
        var np2 = $('cfg-new-pass-2').value;
        if (!np1 || np1.length < 8) { U.toast('La nueva contraseña debe tener al menos 8 caracteres', 'error'); return; }
        if (np1 !== np2) { U.toast('Las contraseñas no coinciden', 'error'); return; }
        S.cloud.updatePassword(np1).then(function () {
          $('cfg-new-pass').value = '';
          $('cfg-new-pass-2').value = '';
          U.toast('Contraseña actualizada correctamente', 'ok');
        }, function () {
          U.toast('No se pudo actualizar la contraseña. Intenta cerrar sesión y entrar de nuevo.', 'error');
        });
        return;
      }
    });

    // Inputs en vivo
    var onProdSearch = U.debounce(function (val) { state.prodFilter.q = val; renderCurrentTab(); }, 150);
    var onOrderSearch = U.debounce(function (val) { state.orderFilter.q = val; renderCurrentTab(); }, 150);
    var onMapsPreview = U.debounce(function () {
      var locEl = $('cfg-maps-loc'), addrEl = $('cfg-maps-addr'), prev = $('cfg-maps-preview');
      if (!locEl || !prev) return;
      var b = buildMapsFromUserInput(locEl.value, addrEl ? addrEl.value : '');
      if (prev.src !== b.embedUrl) prev.src = b.embedUrl;
    }, 500);

    document.addEventListener('input', function (e) {
      var t = e.target;
      if (t.id === 'prod-q') { onProdSearch(t.value); return; }
      if (t.id === 'ord-q') { onOrderSearch(t.value); return; }
      if (t.id === 'cfg-maps-loc' || t.id === 'cfg-maps-addr') { onMapsPreview(); return; }

      if (state.draftProduct) {
        var p = state.draftProduct;
        if (t.id === 'pf-name') { p.name = t.value; updateProductPreview(); return; }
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
              if (bsEl) bsEl.textContent = 'Equivalente en Bs.: ' + (BCV.formatBs(v.priceUsd) || '—');
              if (idx === 0) updateProductPreview();
            }
          }
          return;
        }
      }

      if (state.draftManualOrder) {
        if (t.id === 'mo-name') state.draftManualOrder.name = t.value;
        else if (t.id === 'mo-phone') state.draftManualOrder.phone = t.value;
        else if (t.id === 'mo-zone') state.draftManualOrder.zone = t.value;
        else if (t.id === 'mo-notes') state.draftManualOrder.notes = t.value;
      }
    });

    document.addEventListener('change', function (e) {
      var t = e.target;

      // Filtros
      if (t.id === 'prod-f-cat') { state.prodFilter.cat = t.value; renderCurrentTab(); return; }
      if (t.id === 'prod-f-status') { state.prodFilter.status = t.value; renderCurrentTab(); return; }
      if (t.id === 'prod-f-sort') { state.prodFilter.sort = t.value; renderCurrentTab(); return; }
      if (t.id === 'ord-f-status') { state.orderFilter.status = t.value; renderCurrentTab(); return; }

      if (t.id === 'cfg-notif-sound') {
        S.set(SOUND_KEY, t.checked);
        U.toast(t.checked ? 'Sonido de alertas activado' : 'Sonido de alertas desactivado');
        if (t.checked) playOrderChime();
        return;
      }

      // Toggles inline
      if (t.hasAttribute('data-prod-toggle')) {
        var pid = t.getAttribute('data-prod-toggle');
        var list = U.clone(S.state.products || []).map(function (p) { if (p.id === pid) p.active = t.checked; return p; });
        safeSave(function () { return S.saveProducts(list); }, t.checked ? 'Producto visible en tienda' : 'Producto oculto');
        return;
      }
      if (t.hasAttribute('data-cat-toggle')) {
        var cid = t.getAttribute('data-cat-toggle');
        var cList = U.clone(S.state.categories || []).map(function (c) { if (c.id === cid) c.active = t.checked; return c; });
        safeSave(function () { return S.saveCategories(cList); }, t.checked ? 'Categoría visible' : 'Categoría oculta');
        return;
      }
      if (t.hasAttribute('data-brand-toggle')) {
        var bid = t.getAttribute('data-brand-toggle');
        var bList = U.clone(S.state.brands || []).map(function (b) { if (b.id === bid) b.active = t.checked; return b; });
        safeSave(function () { return S.saveBrands(bList); }, t.checked ? 'Marca visible' : 'Marca oculta');
        return;
      }
      if (t.hasAttribute('data-banner-toggle')) {
        var bnid = t.getAttribute('data-banner-toggle');
        var bnList = U.clone(S.state.banners || []).map(function (b) { if (b.id === bnid) b.active = t.checked; return b; });
        safeSave(function () { return S.saveBanners(bnList); }, t.checked ? 'Foto visible en carrusel' : 'Foto oculta');
        return;
      }

      // Estado de pedido
      if (t.hasAttribute('data-order-status')) {
        var oid = t.getAttribute('data-order-status');
        S.updateOrderStatus(oid, t.value).then(function () { U.toast('Estado actualizado', 'ok'); syncChrome(); renderCurrentTab(); });
        return;
      }

      // Subida directa de foto de producto
      if (t.id === 'pf-upload-img' && t.files && t.files[0] && state.draftProduct) {
        state.uploading = true;
        U.toast('Subiendo foto…');
        S.cloud.uploadImage(t.files[0], 'productos', { maxSide: 900, quality: 0.82 }).then(function (res) {
          state.uploading = false;
          state.draftProduct.image = res.url;
          renderProductDrawer();
          U.toast('Foto lista. Pulsa Guardar producto para publicar.', 'ok');
        }, function (err) {
          state.uploading = false;
          U.toast((err && err.message) || 'No se pudo subir la foto', 'error');
        });
        return;
      }

      // Subida rápida de fotos del carrusel (hasta 5)
      if (t.id === 'carousel-quick-upload' && t.files && t.files.length) {
        handleQuickCarouselUpload(t.files);
        t.value = '';
        return;
      }

      // Cambio de foto dentro del editor de slide
      if (t.id === 'bn-upload-img' && t.files && t.files[0] && state.draftSlide) {
        state.uploading = true;
        U.toast('Subiendo foto…');
        S.cloud.uploadImage(t.files[0], 'carrusel', { maxSide: 1400, quality: 0.84 }).then(function (res) {
          state.uploading = false;
          state.draftSlide.imageDesktop = res.url;
          state.draftSlide.imageMobile = res.url;
          var pBox = $('bn-photo-preview');
          if (pBox) pBox.innerHTML = '<img src="' + U.escapeHtml(res.url) + '" alt="">';
          U.toast('Foto cargada. Pulsa Guardar cambios.', 'ok');
        }, function (err) {
          state.uploading = false;
          U.toast((err && err.message) || 'No se pudo subir la foto', 'error');
        });
        return;
      }

      // Subida directa de logo de marca
      if (t.id === 'bf-upload-logo' && t.files && t.files[0] && state.draftBrand) {
        state.uploading = true;
        U.toast('Subiendo logo…');
        S.cloud.uploadImage(t.files[0], 'marcas', { maxSide: 600, keepTransparency: true }).then(function (res) {
          state.uploading = false;
          state.draftBrand.logo = res.url;
          renderBrandDrawer();
          U.toast('Logo cargado. Pulsa Guardar marca.', 'ok');
        }, function (err) {
          state.uploading = false;
          U.toast((err && err.message) || 'No se pudo subir el logo', 'error');
        });
        return;
      }

      // Selects del borrador de producto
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
      }

      if (state.draftManualOrder) {
        if (t.id === 'mo-del') state.draftManualOrder.deliveryMode = t.value;
        else if (t.id === 'mo-pay') state.draftManualOrder.paymentMethod = t.value;
      }

      if (t.hasAttribute('data-sc-closed')) {
        var sRow = t.closest('[data-sched-day]');
        if (sRow) {
          sRow.querySelector('[data-sc-open]').disabled = t.checked;
          sRow.querySelector('[data-sc-close]').disabled = t.checked;
        }
      }
    });

    window.addEventListener('pr:bcv', function () {
      syncChrome();
      if (state.tab === 'dashboard' || state.tab === 'products' || state.tab === 'settings') renderCurrentTab();
    });
  }

  function enterAdmin() {
    $('login-screen').hidden = true;
    $('admin-app').hidden = false;
    syncChrome();
    switchTab('dashboard');
    registerServiceWorker();
    S.cloud.startOrderWatcher(handleIncomingOrders);

    // Si abrió desde una notificación con #pedido=ID
    var m = /^#pedido=([^&]+)/.exec(window.location.hash || '');
    if (m) {
      var oid = decodeURIComponent(m[1]);
      setTimeout(function () {
        switchTab('orders');
        openOrderDetailDrawer(oid);
      }, 900);
    }
  }

  function init() {
    // Siempre inicia en fondo claro (blanco) por defecto
    U.setTheme('light');
    hydrateStaticIcons();
    setupErrorFallback();
    bindEvents();

    S.loadAll().then(function () {
      BCV.init();
      if (S.cloud.hasSession()) {
        S.cloud.verifyAdmin().then(function (check) {
          if (check.isAdmin) {
            state.authed = true;
            enterAdmin();
          } else {
            clearSession();
            $('login-screen').hidden = false;
            $('admin-app').hidden = true;
          }
        });
      } else {
        $('login-screen').hidden = false;
        $('admin-app').hidden = true;
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
