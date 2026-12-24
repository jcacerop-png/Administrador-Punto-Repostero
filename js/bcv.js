/* ==========================================================================
   El Punto Repostero · Tasa BCV (window.BCVService)
   Etiquetas claras y sin tecnicismos.
   ========================================================================== */
(function () {
  'use strict';

  var U = window.PRUtils;
  var S = window.PRStore;
  var CACHE_KEY = 'bcv_cache';
  var SOURCE_LABELS = { live: 'En vivo', cache: 'Actualizada', manual: 'Manual', fallback: 'Referencial', none: 'Por confirmar' };

  var status = { rate: null, source: 'none', sourceLabel: SOURCE_LABELS.none, updatedAt: null, rateDate: null, endpoint: '', error: null, loading: false };
  var inflight = null;
  var reqSeq = 0;

  function cfg() { return (S.getConfig().bcv) || {}; }
  function setStatus(patch) {
    Object.assign(status, patch);
    status.sourceLabel = SOURCE_LABELS[status.source] || status.source;
    try { window.dispatchEvent(new CustomEvent('pr:bcv', { detail: getStatus() })); } catch (e) { /* noop */ }
  }
  function getStatus() { return U.clone(status); }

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

  function fetchFromEndpoints() {
    var c = cfg(), list = (c.apiEndpoints || []).slice(), ms = c.timeoutMs || 5000;
    var idx = 0, lastErr = null;
    function next() {
      if (idx >= list.length) return Promise.reject(lastErr || new Error('Sin respuesta'));
      var ep = list[idx++];
      if (!ep || !/^https:\/\//i.test(ep.url || '')) return next();
      return fetchWithTimeout(ep.url, ms).then(function (json) {
        var parsed = (PARSERS[ep.parser] || PARSERS.generic)(json);
        if (!U.isValidRate(parsed.rate)) throw new Error('Dato no válido');
        return { rate: Math.round(parsed.rate * 10000) / 10000, date: parsed.date || null, endpoint: ep.name || '' };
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

  function refreshRate(force) {
    var c = cfg();
    if (c.mode === 'manual') {
      reqSeq++;
      inflight = null;
      var m = U.toNumber(c.manualRate, 0);
      if (U.isValidRate(m)) setStatus({ rate: m, source: 'manual', updatedAt: null, rateDate: null, endpoint: '', error: null, loading: false });
      else setStatus({ rate: null, source: 'none', error: 'Ingresa una tasa válida', loading: false });
      return Promise.resolve(getStatus());
    }
    var cache = readCache();
    if (cache && !force) {
      setStatus({ rate: Number(cache.rate), source: 'cache', updatedAt: cache.updatedAt, rateDate: cache.rateDate || null, endpoint: cache.endpoint || '', error: null });
      if (cacheFresh(cache)) return Promise.resolve(getStatus());
    } else if (!status.rate) {
      applyFallback(null);
    }
    if (inflight && !force) return inflight;
    var mySeq = ++reqSeq;
    setStatus({ loading: true });
    var p = fetchFromEndpoints().then(function (res) {
      if (mySeq !== reqSeq) return getStatus();
      var entry = { rate: res.rate, updatedAt: new Date().toISOString(), rateDate: res.date, endpoint: res.endpoint };
      try { S.set(CACHE_KEY, entry); } catch (e) { /* noop */ }
      setStatus({ rate: res.rate, source: 'live', updatedAt: entry.updatedAt, rateDate: res.date, endpoint: res.endpoint, error: null, loading: false });
      return getStatus();
    }, function () {
      if (mySeq !== reqSeq) return getStatus();
      applyFallback('No se pudo actualizar la tasa en este momento');
      return getStatus();
    }).then(function (s) { if (mySeq === reqSeq) inflight = null; return s; });
    inflight = p;
    return p;
  }

  function getRate() { return U.isValidRate(status.rate) ? status.rate : null; }
  function toBs(usd) { var r = getRate(); return r ? U.round2(U.round2(usd) * r) : null; }
  function formatBs(usd) { var v = toBs(usd); return v != null && v > 0 ? U.formatBs(v) : ''; }
  function formatUsd(usd) { return U.formatUsd(usd); }

  var lastCfgSig = '';
  function cfgSig() { var c = cfg(); return [c.mode, c.manualRate].join('|'); }
  S.on(function (evt) {
    if (evt.type === 'bcv') {
      var cache = readCache();
      if (cache && cfg().mode !== 'manual') setStatus({ rate: Number(cache.rate), source: 'cache', updatedAt: cache.updatedAt, rateDate: cache.rateDate, endpoint: cache.endpoint });
      return;
    }
    var sig = cfgSig();
    if (sig !== lastCfgSig) { lastCfgSig = sig; refreshRate(false); }
  });

  function init() { lastCfgSig = cfgSig(); return refreshRate(false); }

  window.BCVService = {
    init: init, getRate: getRate, refreshRate: refreshRate, toBs: toBs,
    formatBs: formatBs, formatUsd: formatUsd, getStatus: getStatus, SOURCE_LABELS: SOURCE_LABELS
  };
})();
