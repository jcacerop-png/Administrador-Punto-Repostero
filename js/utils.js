/* ==========================================================================
   El Punto Repostero PZO · Utilidades compartidas (window.PRUtils)
   Formato de montos, horario America/Caracas, búsqueda sin tildes,
   escape XSS, validación de URLs, íconos SVG, toasts y helpers varios.
   ========================================================================== */
(function () {
  'use strict';

  /* ---------- Rutas: el panel vive en /admin/ y necesita "../" ---------- */
  var BASE = (document.documentElement.getAttribute('data-base') || './');

  /** Convierte rutas guardadas como "./assets/..." a la ruta correcta según la página. */
  function resolveAsset(path) {
    if (!path) return '';
    var p = String(path).trim();
    if (/^(https?:|data:image\/|blob:)/i.test(p)) return p;
    if (p.indexOf('./') === 0) return BASE + p.slice(2);
    if (p.charAt(0) === '/' || p.indexOf('../') === 0) return p; // se respeta, pero no se recomienda
    return BASE + p;
  }

  /* ---------- Seguridad ---------- */
  var ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"'`]/g, function (c) { return ESC_MAP[c]; });
  }

  /**
   * Devuelve la URL solo si es segura: http(s), rutas relativas ./ ../ assets/,
   * anclas # y (opcional) data:image/. Bloquea javascript:, vbscript:, data:text, etc.
   */
  function safeUrl(url, opts) {
    opts = opts || {};
    if (url == null) return '';
    var u = String(url).trim();
    if (!u) return '';
    if (/^data:image\/(png|jpe?g|webp|gif|svg\+xml);/i.test(u)) return opts.allowData === false ? '' : u;
    if (/^https?:\/\//i.test(u)) return u;
    if (/^(\.\/|\.\.\/|#|\?)/.test(u)) return u;
    if (/^[a-z0-9_\-\/\.]+\.(png|jpe?g|webp|gif|svg|html)$/i.test(u) && u.indexOf(':') === -1) return u;
    if (/^(mailto:|tel:)/i.test(u) && opts.allowContact) return u;
    return '';
  }

  /* ---------- Números y montos ---------- */
  function round2(n) {
    var x = Number(n);
    if (!isFinite(x)) return 0;
    return Math.round((x + Number.EPSILON) * 100) / 100;
  }
  function toNumber(v, fallback) {
    if (typeof v === 'string') v = v.replace(/\s/g, '').replace(',', '.');
    var n = Number(v);
    return isFinite(n) ? n : (fallback == null ? 0 : fallback);
  }
  var fmtUsd = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  var fmtBs = new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function formatUsd(n) { return '$' + fmtUsd.format(round2(n)); }
  function formatBsNumber(n) { return fmtBs.format(round2(n)); }
  function formatBs(n) { return 'Bs. ' + formatBsNumber(n); }
  function isValidRate(r) { return typeof r === 'number' && isFinite(r) && r > 0; }

  /* ---------- Texto ---------- */
  function normalizeText(s) {
    return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
  }
  function slugify(s) {
    return normalizeText(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  }
  function uid(prefix) {
    return (prefix || 'id') + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }
  function orderCode() {
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', tail = '';
    for (var i = 0; i < 2; i++) tail += chars.charAt(Math.floor(Math.random() * chars.length));
    return 'PR-' + String(Math.floor(1000 + Math.random() * 9000)) + tail;
  }

  /** Normaliza un arreglo de hasta 3 imágenes de producto (compatibilidad con p.image). */
  function productImages(p) {
    var raw = [];
    if (p && Array.isArray(p.images) && p.images.length) raw = p.images;
    else if (p && Array.isArray(p.imagenes) && p.imagenes.length) raw = p.imagenes;
    else if (p && p.image) raw = [p.image];
    var out = [], seen = {};
    for (var i = 0; i < raw.length && out.length < 3; i++) {
      var u = String(raw[i] || '').trim();
      if (u && !seen[u]) { seen[u] = true; out.push(u); }
    }
    return out;
  }

  /** Valida teléfono (entre 10 y 15 dígitos, ej. 0424-123-4567 o +58 424...). */
  function isValidPhone(phone) {
    var d = String(phone || '').replace(/\D/g, '');
    return d.length >= 10 && d.length <= 15;
  }

  /** Formatea teléfono venezolano a dígitos internacionales +58 sin símbolo "+" para wa.me. */
  function formatVePhoneForWa(phone) {
    var d = String(phone || '').replace(/\D/g, '');
    if (!d) return '';
    if (d.indexOf('00') === 0) d = d.slice(2);
    if (d.indexOf('0') === 0 && d.length === 11) return '58' + d.slice(1);
    if (d.length === 10 && (d.charAt(0) === '4' || d.charAt(0) === '2')) return '58' + d;
    return d;
  }

  /* ---------- Audio y Notificaciones (Web Audio API, sin archivos MP3) ---------- */
  var audioCtx = null;
  function getAudioCtx() {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!audioCtx) { try { audioCtx = new AC(); } catch (e) { return null; } }
    return audioCtx;
  }
  /** Desbloquea el audio dentro de un clic del usuario (necesario en móviles). */
  function unlockAudio() {
    var ctx = getAudioCtx();
    if (!ctx) return false;
    try {
      if (ctx.state === 'suspended') ctx.resume();
      var osc = ctx.createOscillator(), gain = ctx.createGain();
      gain.gain.value = 0.0001;
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(); osc.stop(ctx.currentTime + 0.02);
      return true;
    } catch (e) { return false; }
  }
  /** Emite un sonido claro de alerta: 'new-order' | 'accepted' | 'rejected'. */
  function playAlertSound(kind) {
    var ctx = getAudioCtx();
    if (!ctx) return;
    try {
      if (ctx.state === 'suspended') ctx.resume();
      var notes = kind === 'rejected'
        ? [{ f: 349.23, d: 0.16, t: 0 }, { f: 261.63, d: 0.24, t: 0.18 }]
        : (kind === 'accepted'
          ? [{ f: 587.33, d: 0.14, t: 0 }, { f: 880.0, d: 0.26, t: 0.15 }]
          : [{ f: 523.25, d: 0.12, t: 0 }, { f: 659.25, d: 0.12, t: 0.14 }, { f: 783.99, d: 0.24, t: 0.28 }]);
      var base = ctx.currentTime + 0.02;
      notes.forEach(function (n) {
        var osc = ctx.createOscillator(), gain = ctx.createGain();
        osc.type = kind === 'rejected' ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(n.f, base + n.t);
        gain.gain.setValueAtTime(0.001, base + n.t);
        gain.gain.exponentialRampToValueAtTime(0.22, base + n.t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, base + n.t + n.d);
        osc.connect(gain); gain.connect(ctx.destination);
        osc.start(base + n.t); osc.stop(base + n.t + n.d + 0.03);
      });
    } catch (e) { /* bloqueado por política de autoplay */ }
  }
  function requestNotificationPermission() {
    try {
      if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission().catch(function () {});
      }
    } catch (e) { /* no soportado */ }
  }
  function notifyUser(title, body) {
    try { if (navigator.vibrate) navigator.vibrate([180, 90, 180]); } catch (e) {}
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification(title, { body: body || '' });
      }
    } catch (e) { /* nada */ }
  }
  function debounce(fn, ms) {
    var t;
    return function () { var a = arguments, c = this; clearTimeout(t); t = setTimeout(function () { fn.apply(c, a); }, ms); };
  }
  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function isPlainObject(o) { return o !== null && typeof o === 'object' && !Array.isArray(o); }
  /** Mezcla profunda: los arrays se reemplazan completos. */
  function deepMerge(target, src) {
    var out = clone(target) || {};
    if (!isPlainObject(src)) return out;
    Object.keys(src).forEach(function (k) {
      if (isPlainObject(src[k]) && isPlainObject(out[k])) out[k] = deepMerge(out[k], src[k]);
      else out[k] = clone(src[k]);
    });
    return out;
  }

  /* ---------- Horario America/Caracas ---------- */
  var DAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  var DAY_LABELS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  var WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

  /** Día (0-6) y minutos desde medianoche en la zona horaria indicada. */
  function zonedNow(timezone, date) {
    var d = date || new Date();
    try {
      var parts = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone || 'America/Caracas', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      }).formatToParts(d);
      var o = {};
      parts.forEach(function (p) { o[p.type] = p.value; });
      return { day: WD[o.weekday], minutes: (parseInt(o.hour, 10) % 24) * 60 + parseInt(o.minute, 10) };
    } catch (e) {
      // Respaldo: Venezuela es UTC-4 todo el año (sin horario de verano)
      var t = new Date(d.getTime() - 4 * 3600 * 1000);
      return { day: t.getUTCDay(), minutes: t.getUTCHours() * 60 + t.getUTCMinutes() };
    }
  }
  function hhmmToMin(s) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(s || ''));
    return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
  }
  /** "17:00" → "5:00 p.m." */
  function formatTime12(s) {
    var min = hhmmToMin(s);
    if (min == null) return '';
    var h = Math.floor(min / 60), mm = min % 60, suf = h >= 12 ? 'p.m.' : 'a.m.';
    var h12 = h % 12 === 0 ? 12 : h % 12;
    return h12 + ':' + (mm < 10 ? '0' : '') + mm + ' ' + suf;
  }
  function getDayRule(schedule, day) {
    var list = Array.isArray(schedule) ? schedule : [];
    for (var i = 0; i < list.length; i++) if (Number(list[i].day) === day) return list[i];
    return { day: day, closed: true };
  }
  function isOpenRule(rule) {
    return rule && !rule.closed && hhmmToMin(rule.open) != null && hhmmToMin(rule.close) != null && hhmmToMin(rule.close) > hhmmToMin(rule.open);
  }

  /**
   * Estado de apertura: { open, label, detail, text }
   * Ej.: "Abierto · Cierra a las 5:00 p.m." / "Cerrado · Abre el lunes a las 8:00 a.m."
   */
  function getOpenStatus(schedule, timezone, date) {
    var now = zonedNow(timezone, date);
    var today = getDayRule(schedule, now.day);
    if (isOpenRule(today)) {
      var o = hhmmToMin(today.open), c = hhmmToMin(today.close);
      if (now.minutes >= o && now.minutes < c) {
        var detail = 'Cierra a las ' + formatTime12(today.close);
        return { open: true, label: 'Abierto ahora', detail: detail, text: 'Abierto · ' + detail };
      }
      if (now.minutes < o) {
        var d1 = 'Abre hoy a las ' + formatTime12(today.open);
        return { open: false, label: 'Cerrado', detail: d1, text: 'Cerrado · ' + d1 };
      }
    }
    for (var k = 1; k <= 7; k++) {
      var day = (now.day + k) % 7, rule = getDayRule(schedule, day);
      if (isOpenRule(rule)) {
        var when = k === 1 ? 'mañana' : 'el ' + DAY_NAMES[day];
        var d2 = 'Abre ' + when + ' a las ' + formatTime12(rule.open);
        return { open: false, label: 'Cerrado', detail: d2, text: 'Cerrado · ' + d2 };
      }
    }
    return { open: false, label: 'Cerrado', detail: 'Horario por confirmar', text: 'Cerrado' };
  }

  /** Agrupa días con el mismo horario: [{ days: 'Lunes a viernes', hours: '8:00 a.m. – 5:00 p.m.' }] */
  function scheduleSummary(schedule) {
    var order = [1, 2, 3, 4, 5, 6, 0], groups = [];
    order.forEach(function (d) {
      var r = getDayRule(schedule, d);
      var hours = isOpenRule(r) ? formatTime12(r.open) + ' – ' + formatTime12(r.close) : 'Cerrado';
      var last = groups[groups.length - 1];
      if (last && last.hours === hours && order.indexOf(last.end) === order.indexOf(d) - 1) { last.end = d; }
      else groups.push({ start: d, end: d, hours: hours });
    });
    return groups.map(function (g) {
      var days = g.start === g.end ? DAY_LABELS[g.start] : DAY_LABELS[g.start] + ' a ' + DAY_LABELS[g.end].toLowerCase();
      return { days: days, hours: g.hours, closed: g.hours === 'Cerrado' };
    });
  }

  /* ---------- Stock y precios ---------- */
  var STOCK_LABELS = { available: 'Disponible', low: 'Quedan pocas', out: 'Agotado' };
  function variantStock(v) {
    if (!v) return 'out';
    var q = v.stockQty;
    if (v.stockStatus === 'out' || (typeof q === 'number' && q <= 0)) return 'out';
    if (v.stockStatus === 'low') return 'low';
    return 'available';
  }
  function maxQty(v) {
    if (variantStock(v) === 'out') return 0;
    return (typeof v.stockQty === 'number' && v.stockQty > 0) ? Math.min(v.stockQty, 999) : 99;
  }
  function productStock(p) {
    var vs = (p && p.variants) || [];
    if (!vs.length) return 'out';
    var st = vs.map(variantStock);
    if (st.indexOf('available') > -1) return 'available';
    if (st.indexOf('low') > -1) return 'low';
    return 'out';
  }
  function priceRange(p) {
    var prices = ((p && p.variants) || []).map(function (v) { return round2(v.priceUsd); }).filter(function (n) { return n > 0; });
    if (!prices.length) return { min: 0, max: 0 };
    return { min: Math.min.apply(null, prices), max: Math.max.apply(null, prices) };
  }
  /** Primera variante con stock (o la primera si todas están agotadas). */
  function defaultVariant(p) {
    var vs = (p && p.variants) || [];
    for (var i = 0; i < vs.length; i++) if (variantStock(vs[i]) !== 'out') return vs[i];
    return vs[0] || null;
  }
  var BADGES = {
    new: { label: 'Nuevo', cls: 'new' },
    sale: { label: 'Oferta', cls: 'sale' },
    bestseller: { label: 'Más vendido', cls: 'best' },
    wholesale: { label: 'Al mayor', cls: 'mayor' }
  };

  /* ---------- Íconos SVG (trazo, 24x24, sin dependencias) ---------- */
  var ICON_PATHS = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    cart: '<path d="M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6"/><circle cx="10" cy="20" r="1.3"/><circle cx="17" cy="20" r="1.3"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h10"/>',
    grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
    chevronDown: '<path d="m6 9 6 6 6-6"/>',
    chevronLeft: '<path d="m15 6-6 6 6 6"/>',
    chevronRight: '<path d="m9 6 6 6-6 6"/>',
    arrowUp: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.9-3.5M4 4v4h4M4 13a8 8 0 0 0 14.9 3.5M20 20v-4h-4"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/>',
    check: '<path d="m5 12 5 5 9-10"/>',
    pin: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    truck: '<path d="M3 6h11v10H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="1.6"/><circle cx="17" cy="18" r="1.6"/>',
    store: '<path d="M4 9.5 5.5 4h13L20 9.5M4 9.5V20h16V9.5M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0"/><path d="M10 20v-5h4v5"/>',
    image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m4 18 5-5 4 4 2.5-2.5L20 19"/>',
    tag: '<path d="M3.5 12.5V4.5h8l9 9-8 8z"/><circle cx="8" cy="9" r="1.4"/>',
    instagram: '<rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.2" cy="6.8" r="1" fill="currentColor" stroke="none"/>',
    tiktok: '<path d="M14 3.5v11.2a3.8 3.8 0 1 1-3.3-3.8"/><path d="M14 3.5c.4 2.6 2.2 4.4 5 4.6"/>',
    whatsapp: '<path d="M4.5 19.5 5.6 16A8 8 0 1 1 8.4 18.6z"/><path d="M9.2 8.6c.2-.5.5-.6.8-.6h.5c.2 0 .4.1.5.4l.7 1.6c.1.3 0 .5-.2.7l-.5.6c.6 1.2 1.6 2.2 2.8 2.8l.6-.5c.2-.2.5-.3.7-.2l1.6.7c.3.1.4.3.4.5v.5c0 .3-.1.6-.6.8-.6.3-1.6.4-3-.3a8.3 8.3 0 0 1-3.6-3.6c-.7-1.4-.6-2.4-.3-3z" fill="currentColor" stroke="none"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M3 3l18 18M10.6 6A10 10 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-2.8 3.5M6.6 6.7C3.9 8.4 2.5 12 2.5 12S6 18.5 12 18.5c1.6 0 3-.4 4.2-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
    duplicate: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    upload: '<path d="M12 20V9M7 14l5-5 5 5M5 4h14"/>',
    logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10"/>',
    home: '<path d="M4 11 12 4l8 7v9h-5v-6h-6v6H4z"/>',
    box: '<path d="M3.5 8 12 3.5 20.5 8v8L12 20.5 3.5 16z"/><path d="M3.5 8 12 12.5 20.5 8M12 12.5v8"/>',
    list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    print: '<path d="M6 9V3h12v6M6 18H4v-7h16v7h-2M7 14h10v7H7z"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
    alert: '<path d="M12 4 2.5 20h19z"/><path d="M12 10v4M12 17h.01"/>',
    zoomIn: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M11 8v6M8 11h6"/>',
    zoomOut: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8 11h6"/>',
    bell: '<path d="M18 8a6 6 0 1 0-12 0c0 7-3 8.5-3 8.5h18s-3-1.5-3-8.5"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
    shield: '<path d="M12 3 4.5 6v6c0 5 3.3 8.2 7.5 9.5 4.2-1.3 7.5-4.5 7.5-9.5V6z"/><path d="m9.5 12 1.8 1.8 3.5-3.8"/>',
    xCircle: '<circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9 9l6 6"/>',
    checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.4 2.4 4.8-5.1"/>',
    // Íconos de categorías (repostería)
    candy: '<circle cx="12" cy="12" r="4.5"/><path d="M7.8 10.3 3.5 8l.8 4-.8 4 4.3-2.3M16.2 13.7l4.3 2.3-.8-4 .8-4-4.3 2.3"/>',
    drop: '<path d="M12 3.5s6 6.4 6 10.5a6 6 0 0 1-12 0c0-4.1 6-10.5 6-10.5z"/><path d="M9.5 15a2.6 2.6 0 0 0 2.5 2.5"/>',
    chocolate: '<rect x="5" y="3.5" width="14" height="17" rx="2"/><path d="M5 9.2h14M5 14.8h14M12 3.5v17"/>',
    sparkle: '<path d="M12 3.5 13.8 10 20.5 12 13.8 14 12 20.5 10.2 14 3.5 12 10.2 10z"/>',
    whisk: '<path d="M12 21v-6"/><path d="M12 15c-3.5 0-5-4.5-5-7.5a5 5 0 0 1 10 0c0 3-1.5 7.5-5 7.5z"/><path d="M12 15c-1.3 0-2-4.5-2-7.5S10.7 2.5 12 2.5 14 4.5 14 7.5 13.3 15 12 15z"/>',
    cupcake: '<path d="M6 12h12l-1.6 8.5H7.6z"/><path d="M5.5 12a3 3 0 0 1 1.6-5.4A4.8 4.8 0 0 1 12 3.5a4.8 4.8 0 0 1 4.9 3.1A3 3 0 0 1 18.5 12"/><path d="M10 12l.6 8.5M14 12l-.6 8.5"/>',
    cake: '<path d="M4 20.5h16M5 20.5v-7h14v7M5 16.5c1.2 1 2.3 1 3.5 0s2.3-1 3.5 0 2.3 1 3.5 0 2.3-1 3.5 0"/><path d="M12 13.5v-4M12 7.5c-.8-.6-.8-1.6 0-3 .8 1.4.8 2.4 0 3z"/>',
    heart: '<path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/>'
  };
  var CATEGORY_ICONS = ['cupcake', 'cake', 'candy', 'drop', 'chocolate', 'box', 'sparkle', 'whisk', 'heart', 'tag', 'store', 'layers'];

  function icon(name, cls) {
    var p = ICON_PATHS[name] || ICON_PATHS.tag;
    return '<svg class="ico ' + (cls || '') + '" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + p + '</svg>';
  }

  /** Placeholder minimalista para productos sin foto (nunca un bloque de color vacío). */
  function placeholderHtml(label, iconName) {
    return '<div class="ph-media" role="img" aria-label="Foto pendiente">' + icon(iconName || 'cupcake', 'ph-ico') +
      '<span class="ph-label">' + escapeHtml(label || 'Foto pendiente') + '</span></div>';
  }

  /** Logo de respaldo en SVG (sello festoneado + cupcake) por si falta el archivo real. */
  function logoFallbackSvg(size) {
    var s = size || 48, scallops = '', n = 16, i;
    for (i = 0; i < n; i++) {
      var a = (i / n) * Math.PI * 2;
      scallops += '<circle cx="' + (32 + Math.cos(a) * 27).toFixed(2) + '" cy="' + (32 + Math.sin(a) * 27).toFixed(2) + '" r="5.2"/>';
    }
    return '<svg class="logo-fallback" width="' + s + '" height="' + s + '" viewBox="0 0 64 64" role="img" aria-label="El Punto Repostero">' +
      '<defs><radialGradient id="lgbg" cx="50%" cy="40%" r="60%"><stop offset="0" stop-color="#FFF0F6"/><stop offset="1" stop-color="#F9C9DD"/></radialGradient></defs>' +
      '<g fill="#E01E76">' + scallops + '<circle cx="32" cy="32" r="27"/></g>' +
      '<circle cx="32" cy="32" r="24" fill="url(#lgbg)"/>' +
      '<path d="M22 34h20l-2.6 12H24.6z" fill="#FFF3C4" stroke="#C11462" stroke-width="1.4" stroke-linejoin="round"/>' +
      '<path d="M21 34a5 5 0 0 1 2.6-9A8.6 8.6 0 0 1 32 19a8.6 8.6 0 0 1 8.4 6A5 5 0 0 1 43 34z" fill="#E01E76"/>' +
      '<path d="M32 15.5c-1.2-1.6-4-.8-3.3 1.4.5 1.5 3.3 3.1 3.3 3.1s2.8-1.6 3.3-3.1c.7-2.2-2.1-3-3.3-1.4z" fill="#9ED621"/>' +
      '<g fill="#9ED621"><rect x="25" y="27" width="3.2" height="1.4" rx=".7" transform="rotate(-30 26.6 27.7)"/><rect x="36" y="28" width="3.2" height="1.4" rx=".7" transform="rotate(25 37.6 28.7)"/></g>' +
      '<g fill="#fff"><rect x="30.5" y="25" width="3" height="1.3" rx=".65" transform="rotate(60 32 25.6)"/></g>' +
      '</svg>';
  }

  /* ---------- Portapapeles y descargas ---------- */
  function copyText(text) {
    return new Promise(function (resolve) {
      function legacy() {
        try {
          var ta = document.createElement('textarea');
          ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
          document.body.appendChild(ta); ta.select();
          var ok = document.execCommand('copy'); document.body.removeChild(ta); resolve(ok);
        } catch (e) { resolve(false); }
      }
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(function () { resolve(true); }, legacy);
      } else legacy();
    });
  }
  function downloadFile(filename, content, mime) {
    var blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = filename; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 400);
  }

  /* ---------- Toast ---------- */
  function toast(message, type) {
    var host = document.getElementById('toast-host');
    if (!host) { host = document.createElement('div'); host.id = 'toast-host'; host.setAttribute('aria-live', 'polite'); document.body.appendChild(host); }
    var el = document.createElement('div');
    el.className = 'toast' + (type ? ' toast--' + type : '');
    el.textContent = message;
    host.appendChild(el);
    requestAnimationFrame(function () { el.classList.add('is-on'); });
    setTimeout(function () { el.classList.remove('is-on'); setTimeout(function () { el.remove(); }, 300); }, 2600);
  }

  /** Prueba si una imagen carga (para fallbacks e Inspector de assets). */
  function probeImage(src, timeout) {
    return new Promise(function (resolve) {
      if (!src) return resolve({ ok: false });
      var img = new Image(), done = false;
      var t = setTimeout(function () { if (!done) { done = true; resolve({ ok: false, timeout: true }); } }, timeout || 6000);
      img.onload = function () { if (done) return; done = true; clearTimeout(t); resolve({ ok: true, width: img.naturalWidth, height: img.naturalHeight }); };
      img.onerror = function () { if (done) return; done = true; clearTimeout(t); resolve({ ok: false }); };
      img.src = src;
    });
  }

  function formatDateTime(iso) {
    try {
      return new Intl.DateTimeFormat('es-VE', { timeZone: 'America/Caracas', day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
    } catch (e) { return String(iso || ''); }
  }

  window.PRUtils = {
    BASE: BASE, resolveAsset: resolveAsset,
    escapeHtml: escapeHtml, safeUrl: safeUrl,
    round2: round2, toNumber: toNumber, formatUsd: formatUsd, formatBs: formatBs, formatBsNumber: formatBsNumber, isValidRate: isValidRate,
    normalizeText: normalizeText, slugify: slugify, uid: uid, orderCode: orderCode, debounce: debounce, clone: clone, deepMerge: deepMerge, isPlainObject: isPlainObject,
    productImages: productImages, isValidPhone: isValidPhone, formatVePhoneForWa: formatVePhoneForWa,
    unlockAudio: unlockAudio, playAlertSound: playAlertSound, requestNotificationPermission: requestNotificationPermission, notifyUser: notifyUser,
    DAY_LABELS: DAY_LABELS, zonedNow: zonedNow, formatTime12: formatTime12, getOpenStatus: getOpenStatus, scheduleSummary: scheduleSummary, hhmmToMin: hhmmToMin,
    STOCK_LABELS: STOCK_LABELS, variantStock: variantStock, productStock: productStock, maxQty: maxQty, priceRange: priceRange, defaultVariant: defaultVariant, BADGES: BADGES,
    ICON_PATHS: ICON_PATHS, CATEGORY_ICONS: CATEGORY_ICONS, icon: icon, placeholderHtml: placeholderHtml, logoFallbackSvg: logoFallbackSvg,
    copyText: copyText, downloadFile: downloadFile, toast: toast, probeImage: probeImage, formatDateTime: formatDateTime
  };
})();
