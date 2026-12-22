// public/rv-cms-runtime.js
(function () {
  'use strict';

  var boot = window.RV_BOOTSTRAP || {};
  var lang = boot.lang === 'en' || /\/en(\/|$)/.test(location.pathname) ? 'en' : 'es';
  var apiBase = boot.apiBase || '/apps/carta-invitacion-mexico/api';
  var CONSENT_KEY = 'rv_analytics_consent_v1';
  var consentMode = 'off';

  function getSavedConsent() {
    try { return localStorage.getItem(CONSENT_KEY) || ''; } catch (e) { return ''; }
  }

  function saveConsent(val) {
    try { localStorage.setItem(CONSENT_KEY, val); } catch (e) {}
    window.dispatchEvent(new CustomEvent('rv:consent-change', { detail: { consent: val, mode: consentMode } }));
  }

  function canTrack() {
    if (consentMode === 'opt-in') return getSavedConsent() === 'accepted';
    if (consentMode === 'opt-out') return getSavedConsent() !== 'rejected';
    return true;
  }

  function sendTrack(eventName, blockId, meta) {
    if (!eventName || !canTrack()) return;
    var payload = JSON.stringify({
      event_name: String(eventName).toLowerCase(),
      block_id: blockId || null,
      lang: lang,
      meta: meta || undefined
    });
    var url = apiBase + '/track';
    if (navigator.sendBeacon) {
      try {
        var blob = new Blob([payload], { type: 'application/json' });
        if (navigator.sendBeacon(url, blob)) return;
      } catch (e) {}
    }
    try {
      fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive: true }).catch(function () {});
    } catch (e) {}
  }

  function applyOverrides(overrides) {
    if (!overrides) return;
    document.querySelectorAll('[data-cms-key]').forEach(function (el) {
      var k = el.getAttribute('data-cms-key');
      if (overrides[k] && !overrides[k].isHtml) el.textContent = overrides[k].value;
    });
    document.querySelectorAll('[data-cms-html]').forEach(function (el) {
      var k = el.getAttribute('data-cms-html');
      if (overrides[k]) {
        if (overrides[k].isHtml) el.innerHTML = overrides[k].value;
        else el.textContent = overrides[k].value;
      }
    });
    document.querySelectorAll('[data-cms-placeholder]').forEach(function (el) {
      var k = el.getAttribute('data-cms-placeholder');
      if (overrides[k]) el.setAttribute('placeholder', overrides[k].value);
    });
    document.querySelectorAll('[data-cms-aria]').forEach(function (el) {
      var k = el.getAttribute('data-cms-aria');
      if (overrides[k]) el.setAttribute('aria-label', overrides[k].value);
    });
    document.querySelectorAll('[data-cms-title]').forEach(function (el) {
      var k = el.getAttribute('data-cms-title');
      if (overrides[k]) el.setAttribute('title', overrides[k].value);
    });
  }

  function applyLayout(layout, workspaceLayout) {
    if (Array.isArray(layout)) {
      layout.forEach(function (row) {
        var el = document.querySelector('[data-section-id="' + row.section_id + '"]');
        if (!el) return;
        el.setAttribute('data-section-order', String(row.sort_order));
        el.setAttribute('data-section-visible', row.is_visible ? 'true' : 'false');
        el.style.setProperty('--sec-order', String(row.sort_order));
        el.style.setProperty('--sec-order-mobile', String(row.sort_order_mobile));
        if (row.is_visible) el.removeAttribute('hidden');
        else el.setAttribute('hidden', '');
      });
    }
    var ws = document.getElementById('secWorkspace');
    if (ws && workspaceLayout) ws.setAttribute('data-workspace-layout', workspaceLayout);
  }

  function setupConsentBanner(mode) {
    consentMode = mode || 'off';
    var banner = document.getElementById('consentBanner');
    if (!banner) return;
    banner.setAttribute('data-consent-mode', consentMode);

    if (consentMode === 'off' || getSavedConsent()) {
      banner.setAttribute('hidden', '');
      return;
    }
    banner.removeAttribute('hidden');

    var acceptBtn = document.getElementById('consentAcceptBtn');
    var rejectBtn = document.getElementById('consentRejectBtn');
    if (acceptBtn) {
      acceptBtn.onclick = function () {
        saveConsent('accepted');
        banner.setAttribute('hidden', '');
      };
    }
    if (rejectBtn) {
      rejectBtn.onclick = function () {
        saveConsent('rejected');
        banner.setAttribute('hidden', '');
      };
    }
  }

  function bindTracking() {
    document.addEventListener('click', function (e) {
      var target = e.target && e.target.closest ? e.target.closest('[data-track]') : null;
      if (!target) return;
      var ev = target.getAttribute('data-track');
      if (!ev || ev === 'faq_toggle' || ev === 'paper_size_change') return;
      var blockEl = target.closest('[data-track-block]');
      var meta = null;
      if (target.hasAttribute('data-plan-select')) meta = { plan: target.getAttribute('data-plan-select') };
      sendTrack(ev, blockEl ? blockEl.getAttribute('data-track-block') : null, meta);
    }, { passive: true });

    document.addEventListener('change', function (e) {
      var t = e.target;
      if (!t || !t.matches) return;
      if (t.matches('select[data-track="paper_size_change"]')) {
        sendTrack('paper_size_change', 'workspace', { paper_size: t.value });
      }
    }, { passive: true });

    document.querySelectorAll('details[data-track="faq_toggle"]').forEach(function (det) {
      det.addEventListener('toggle', function () {
        if (det.open) sendTrack('faq_toggle', 'faq', { faq_id: det.getAttribute('data-faq-id') || '' });
      });
    });

    // Botón del encabezado: puente temporal sin tocar app.js (abre el modal de plan gratis)
    var headerFreeBtn = document.getElementById('btnDownloadFreeHeader');
    if (headerFreeBtn && !headerFreeBtn.hasAttribute('data-plan-select')) {
      headerFreeBtn.addEventListener('click', function () {
        var tab = document.querySelector('[data-plan-tab="free"]');
        if (tab) {
          tab.click();
          var cta = document.getElementById('drawerActionBtn');
          if (cta) cta.click();
        }
      });
    }
  }

  function init() {
    bindTracking();
    var banner = document.getElementById('consentBanner');
    if (banner) setupConsentBanner(banner.getAttribute('data-consent-mode') || 'off');

    fetch(apiBase + '/public/cms?lang=' + encodeURIComponent(lang))
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data || !data.ok) return;
        applyOverrides(data.overrides);
        applyLayout(data.layout, data.workspaceLayout);
        setupConsentBanner(data.consentMode);
      })
      .catch(function () {});
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();