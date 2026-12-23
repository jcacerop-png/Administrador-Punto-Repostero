/* ==========================================================================
   El Punto Repostero PZO · Tasa BCV (window.BCVService)
   --------------------------------------------------------------------------
   Orden de prioridad:
   1) Modo manual → manualRate (fuente "Manual").
   2) Modo auto   → caché vigente (no bloquea) + consulta en segundo plano a
                    los endpoints configurados con timeout (AbortController).
   3) Si la API falla → último valor en caché ("Caché") → manualRate ("Respaldo").
   4) Si nada es válido → solo USD y aviso "Tasa Bs. por confirmar".
   Emite el evento window 'pr:bcv' cada vez que cambia el estado.
   ========================================================================== */
(function () {
  'use strict';

  var U = window.PRUtils;
  var S = window.PRStore;
  var CACHE_KEY = 'bcv_cache';
  var SOURCE_LABELS = { live: 'En vivo', cache: 'Caché', manual: 'Manual', fallback: 'Respaldo', none: 'Sin tasa' };

  var status = { rate: null, source: 'none', sourceLabel: SOURCE_LABELS.none, updatedAt: null, rateDate: null, endpoint: '', error: null, loading: false };
  var inflight = null;
  var reqSeq = 0;

  function cfg() { return (S.getConfig().bcv) || {}; }
  function setStatus(patch) {
    Object.assign(status, patch);
    status.sourceLabel = SOURCE_LABELS[status.source] || status.source;
    try { window.dispatchEvent(new CustomEvent('pr:bcv', { detail: getStatus() })); } catch (e) { /* nada */ }
  }
  function getStatus() { return U.clone(status); }

  /* --------- Parsers tolerantes a distintos formatos de respuesta --------- */
  var PARSERS = {
    'dolarapi': function (j) { return { rate: Number(j && (j.promedio || j.venta || j.price)), date: j && j.fechaActualizacion }; },
    'dolarapi-list': function (j) {
      var o = Array.isArray(j) ? j.filter(function (x) { return x && /oficial/i.test(x.fuente || ''); })[0] : null;
      return o ? { rate: Number(o.promedio || o.venta), date: o.fechaActualizacion } : { rate: NaN };
    },
    'generic': function (j) {
      var cand = j && (j.rate || j.price || j.promedio || j.usd || (j.monitors && j.monitors.usd && j.monitors.usd.price));
      return { rate: Number(cand), date: j && (j.date || j.last_update || j.fechaActualizacion) };
    }
  };

  function fetchWithTimeout(url, ms) {
    var ctrl = ('AbortController' in window) ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, ms) : null;
    return fetch(url, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined, headers: { Accept: 'application/json' } })
      .then(function (r) { if (timer) clearTimeout(timer); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); },
        function (e) { if (timer) clearTimeout(timer); throw e; });
  }

  /** Recorre los endpoints en orden hasta obtener un número positivo finito. */
  function fetchFromEndpoints() {
    var c = cfg(), list = (c.apiEndpoints || []).slice(), ms = c.timeoutMs || 5000;
    var idx = 0, lastErr = null;
    function next() {
      if (idx >= list.length) return Promise.reject(lastErr || new Error('Sin endpoints configurados'));
      var ep = list[idx++];
      if (!ep || !/^https:\/\//i.test(ep.url || '')) return next();
      return fetchWithTimeout(ep.url, ms).then(function (json) {
        var parsed = (PARSERS[ep.parser] || PARSERS.generic)(json);
        if (!U.isValidRate(parsed.rate)) throw new Error('Respuesta sin tasa válida');
        return { rate: Math.round(parsed.rate * 10000) / 10000, date: parsed.date || null, endpoint: ep.name || ep.url };
      }).catch(function (e) { lastErr = e; return next(); });
    }
    return next();
  }

  function readCache() {
    var c = S.get(CACHE_KEY, null);
    return c && U.isValidRate(Number(c.rate)) ? c : null;
  }
  function cacheFresh(c) {
    var ttl = (cfg().cacheTtlMinutes || 240) * 60000;
    return c && c.updatedAt && (Date.now() - new Date(c.updatedAt).getTime()) < ttl;
  }
  function applyFallback(errMsg) {
    var cache = readCache();
    if (cache) return setStatus({ rate: Number(cache.rate), source: 'cache', updatedAt: cache.updatedAt, rateDate: cache.rateDate || null, endpoint: cache.endpoint || '', error: errMsg || null, loading: false });
    var manual = U.toNumber(cfg().manualRate, 0);
    if (U.isValidRate(manual)) return setStatus({ rate: manual, source: 'fallback', updatedAt: null, rateDate: null, endpoint: '', error: errMsg || null, loading: false });
    return setStatus({ rate: null, source: 'none', updatedAt: null, error: errMsg || 'Tasa Bs. por confirmar', loading: false });
  }

  /**
   * Actualiza la tasa. force=true ignora la caché vigente.
   * Nunca rechaza: siempre resuelve con el estado final.
   */
  function refreshRate(force) {
    var c = cfg();
    if (c.mode === 'manual') {
      reqSeq++;
      inflight = null;
      var m = U.toNumber(c.manualRate, 0);
      if (U.isValidRate(m)) setStatus({ rate: m, source: 'manual', updatedAt: null, rateDate: null, endpoint: '', error: null, loading: false });
      else setStatus({ rate: null, source: 'none', error: 'Tasa manual no válida', loading: false });
      return Promise.resolve(getStatus());
    }
    var cache = readCache();
    if (cache && !force) {
      setStatus({ rate: Number(cache.rate), source: 'cache', updatedAt: cache.updatedAt, rateDate: cache.rateDate || null, endpoint: cache.endpoint || '', error: null });
      if (cacheFresh(cache)) return Promise.resolve(getStatus());
    } else if (!status.rate) {
      applyFallback(null); // muestra algo de inmediato mientras consulta
    }
    if (inflight && !force) return inflight;
    var mySeq = ++reqSeq;
    setStatus({ loading: true });
    var p = fetchFromEndpoints().then(function (res) {
      if (mySeq !== reqSeq) return getStatus();
      var entry = { rate: res.rate, updatedAt: new Date().toISOString(), rateDate: res.date, endpoint: res.endpoint };
      try { S.set(CACHE_KEY, entry); } catch (e) { /* cuota llena: igual se usa en memoria */ }
      setStatus({ rate: res.rate, source: 'live', updatedAt: entry.updatedAt, rateDate: res.date, endpoint: res.endpoint, error: null, loading: false });
      return getStatus();
    }, function (err) {
      if (mySeq !== reqSeq) return getStatus();
      applyFallback('No se pudo consultar la API (' + (err && err.name === 'AbortError' ? 'tiempo agotado' : (err && err.message) || 'error') + ')');
      return getStatus();
    }).then(function (s) { if (mySeq === reqSeq) inflight = null; return s; });
    inflight = p;
    return p;
  }

  function getRate() { return U.isValidRate(status.rate) ? status.rate : null; }
  function toBs(usd) { var r = getRate(); return r ? U.round2(U.round2(usd) * r) : null; }
  /** "Bs. 6.773,54" o '' si no hay tasa válida (nunca NaN ni Bs. 0,00). */
  function formatBs(usd) { var v = toBs(usd); return v != null && v > 0 ? U.formatBs(v) : ''; }
  function formatUsd(usd) { return U.formatUsd(usd); }

  // Re-evaluar si cambian los ajustes BCV desde el panel (misma u otra pestaña)
  var lastCfgSig = '';
  function cfgSig() { var c = cfg(); return [c.mode, c.manualRate].join('|'); }
  S.on(function (evt) {
    if (evt.type === 'bcv') { var cache = readCache(); if (cache && cfg().mode !== 'manual') setStatus({ rate: Number(cache.rate), source: 'cache', updatedAt: cache.updatedAt, rateDate: cache.rateDate, endpoint: cache.endpoint }); return; }
    var sig = cfgSig();
    if (sig !== lastCfgSig) { lastCfgSig = sig; refreshRate(false); }
  });

  function init() { lastCfgSig = cfgSig(); return refreshRate(false); }

  window.BCVService = {
    init: init, getRate: getRate, refreshRate: refreshRate, toBs: toBs,
    formatBs: formatBs, formatUsd: formatUsd, getStatus: getStatus, SOURCE_LABELS: SOURCE_LABELS
  };
})();
