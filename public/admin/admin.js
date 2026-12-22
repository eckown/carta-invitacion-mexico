// public/admin/admin.js
(function () {
  'use strict';

  var API = '/apps/carta-invitacion-mexico/api';
  var SESSION_KEY = 'rv_admin_secret_tab';
  var adminKey = '';
  var folioOffset = 0;
  var folioLimit = 30;
  var layoutState = [];

  var SECTION_LABELS = {
    notice: 'Aviso corto (notice)',
    'folio-banner': 'Banner de folio',
    benefits: 'Beneficios',
    plans: 'Planes compactos',
    workspace: 'Formulario + Preview',
    faq: 'Preguntas frecuentes'
  };

  function $(id) { return document.getElementById(id); }
  function showToast(msg) {
    var t = $('adminToast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(t._tm);
    t._tm = setTimeout(function () { t.hidden = true; }, 3500);
  }
  function setAlert(id, msg, ok) {
    var el = $(id);
    if (!el) return;
    el.hidden = false;
    el.className = 'alert ' + (ok ? 'is-ok' : 'is-err');
    el.textContent = msg;
  }
  function fmtCst(ms) {
    if (!ms) return '—';
    return new Date(Number(ms) - 6 * 3600000).toISOString().replace('T', ' ').slice(0, 16);
  }
  function apiFetch(path, opts) {
    opts = opts || {};
    var headers = Object.assign({}, opts.headers || {}, { Authorization: 'Bearer ' + adminKey });
    if (opts.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    return fetch(API + path, Object.assign({}, opts, { headers: headers })).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (res.status === 401) {
          logout();
          throw new Error('Llave inválida o sesión expirada.');
        }
        return { ok: res.ok && data.ok !== false, status: res.status, data: data };
      });
    });
  }

  function makeCell(text) {
    var td = document.createElement('td');
    td.textContent = text === undefined || text === null || text === '' ? '—' : String(text);
    return td;
  }

  function showApp() {
    $('loginView').hidden = true;
    $('appView').hidden = false;
    loadAllTabsInitial();
  }

  function logout() {
    adminKey = '';
    try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
    $('appView').hidden = true;
    $('loginView').hidden = false;
  }

  function renderBarChart(series) {
    var wrap = $('revenueChart');
    wrap.innerHTML = '';
    if (!series || !series.length) {
      wrap.textContent = 'Sin datos en el periodo seleccionado.';
      return;
    }
    var max = Math.max.apply(null, series.map(function (s) { return Number(s.revenue_usd || 0); }).concat([1]));
    var barW = 28;
    var gap = 10;
    var h = 140;
    var totalW = Math.max(400, series.length * (barW + gap) + 20);
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', String(totalW));
    svg.setAttribute('height', String(h + 34));
    svg.setAttribute('viewBox', '0 0 ' + totalW + ' ' + (h + 34));

    series.forEach(function (item, idx) {
      var val = Number(item.revenue_usd || 0);
      var bh = Math.max(2, Math.round((val / max) * (h - 20)));
      var x = 10 + idx * (barW + gap);
      var y = h - bh;

      var rect = document.createElementNS(ns, 'rect');
      rect.setAttribute('x', String(x));
      rect.setAttribute('y', String(y));
      rect.setAttribute('width', String(barW));
      rect.setAttribute('height', String(bh));
      rect.setAttribute('rx', '4');
      rect.setAttribute('fill', val > 0 ? '#007f5f' : '#e6f0ee');
      svg.appendChild(rect);

      if (val > 0) {
        var vt = document.createElementNS(ns, 'text');
        vt.setAttribute('x', String(x + barW / 2));
        vt.setAttribute('y', String(y - 4));
        vt.setAttribute('text-anchor', 'middle');
        vt.setAttribute('font-size', '9');
        vt.setAttribute('fill', '#192c27');
        vt.textContent = '$' + val;
        svg.appendChild(vt);
      }

      var lbl = document.createElementNS(ns, 'text');
      lbl.setAttribute('x', String(x + barW / 2));
      lbl.setAttribute('y', String(h + 16));
      lbl.setAttribute('text-anchor', 'middle');
      lbl.setAttribute('font-size', '9');
      lbl.setAttribute('fill', '#365951');
      lbl.textContent = (item.day || '').slice(5);
      svg.appendChild(lbl);
    });
    wrap.appendChild(svg);
  }

  function loadOverview() {
    var days = $('ovDays').value;
    var inc = $('ovIncludeTest').checked ? '1' : '0';
    return apiFetch('/admin/overview?days=' + encodeURIComponent(days) + '&includeTest=' + inc).then(function (r) {
      if (!r.ok) return;
      var k = r.data.kpis;
      $('kpiGrossUsd').textContent = '$' + k.grossUsd.toFixed(2);
      $('kpiGrossMxn').textContent = '$' + k.grossMxn.toFixed(2);
      $('kpiIvaMxn').textContent = '$' + k.ivaMxn.toFixed(2);
      $('kpiResicoMxn').textContent = '$' + k.resicoMxn.toFixed(2);
      $('kpiNetMxn').textContent = '$' + k.netMxn.toFixed(2);
      $('kpiPaidCount').textContent = String(k.paidCount);
      $('kpiFreeCount').textContent = String(k.freeCount);
      $('kpiConversion').textContent = k.conversionPct + '%';
      $('kpiActiveDrafts').textContent = String(k.activeDrafts);
      $('kpiErrors24h').textContent = String(k.errors24h);

      var b = $('envBadge');
      var isStage = !!r.data.rates.stage_mode;
      b.textContent = isStage ? 'STAGE' : 'PROD';
      b.className = 'badge ' + (isStage ? 'is-warn' : 'is-ok');

      renderBarChart(r.data.dailySeries);

      var pb = $('planBreakdownBody'); pb.innerHTML = '';
      (r.data.planBreakdown || []).forEach(function (row) {
        var tr = document.createElement('tr');
        tr.appendChild(makeCell(row.plan));
        tr.appendChild(makeCell(row.count));
        tr.appendChild(makeCell('$' + Number(row.revenue_usd || 0).toFixed(2)));
        pb.appendChild(tr);
      });

      var ab = $('topAirportsBody'); ab.innerHTML = '';
      (r.data.topAirports || []).forEach(function (row) {
        var tr = document.createElement('tr');
        tr.appendChild(makeCell(row.airport_iata));
        tr.appendChild(makeCell(row.count));
        ab.appendChild(tr);
      });

      var eb = $('topEventsBody'); eb.innerHTML = '';
      (r.data.topEvents || []).forEach(function (row) {
        var tr = document.createElement('tr');
        tr.appendChild(makeCell(row.event_name));
        tr.appendChild(makeCell(row.count));
        eb.appendChild(tr);
      });
    });
  }

  function loadFolios() {
    var qs = new URLSearchParams({
      status: $('folioFilterStatus').value,
      plan: $('folioFilterPlan').value,
      q: $('folioSearchQ').value.trim(),
      includeTest: $('folioIncludeTest').checked ? '1' : '0',
      limit: String(folioLimit),
      offset: String(folioOffset)
    });
    return apiFetch('/admin/folios?' + qs.toString()).then(function (r) {
      if (!r.ok) return;
      var body = $('foliosTableBody');
      body.innerHTML = '';
      (r.data.items || []).forEach(function (row) {
        var tr = document.createElement('tr');
        tr.appendChild(makeCell(row.folio + (row.is_test ? ' [T]' : '')));
        tr.appendChild(makeCell(row.plan));
        tr.appendChild(makeCell('$' + row.amount_usd));
        tr.appendChild(makeCell(row.payment_status));
        tr.appendChild(makeCell(row.provider));
        tr.appendChild(makeCell(row.lang));
        tr.appendChild(makeCell(row.airport_iata));
        tr.appendChild(makeCell(row.has_active_draft ? 'Activo' : 'Purgado'));
        tr.appendChild(makeCell(fmtCst(row.created_at)));

        var actTd = document.createElement('td');
        if (row.has_active_draft) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn btn-sm btn-danger';
          btn.textContent = 'Borrar datos';
          btn.onclick = function () {
            if (!confirm('¿Eliminar datos personales de ' + row.folio + '?')) return;
            apiFetch('/folio/' + encodeURIComponent(row.folio), { method: 'DELETE' }).then(function (d) {
              showToast(d.ok ? 'Datos eliminados.' : (d.data.error || 'Error al borrar.'));
              loadFolios();
            });
          };
          actTd.appendChild(btn);
        } else {
          actTd.textContent = '—';
        }
        tr.appendChild(actTd);
        body.appendChild(tr);
      });
      var end = Math.min(r.data.total, folioOffset + (r.data.items || []).length);
      $('foliosPaginationInfo').textContent = (r.data.total ? (folioOffset + 1) + '–' + end : '0') + ' de ' + r.data.total;
      $('btnFoliosPrev').disabled = folioOffset <= 0;
      $('btnFoliosNext').disabled = folioOffset + folioLimit >= r.data.total;
    });
  }

  function loadConfig() {
    return apiFetch('/admin/config').then(function (r) {
      if (!r.ok) return;
      var c = r.data.config;
      $('cfgPrice5').value = c.price_5_usd;
      $('cfgPrice15').value = c.price_15_usd;
      $('cfgUsdMxn').value = c.usd_mxn_rate;
      $('cfgIvaRate').value = c.iva_rate;
      $('cfgResicoRate').value = c.resico_rate;
      $('cfgMaxEdits').value = c.max_edits;
      $('cfgStageMode').checked = !!c.stage_mode;
    });
  }

  function renderLayoutEditor() {
    var list = $('layoutSectionsList');
    list.innerHTML = '';
    layoutState.forEach(function (sec, idx) {
      var row = document.createElement('div');
      row.className = 'layout-row';

      var lbl = document.createElement('strong');
      lbl.textContent = SECTION_LABELS[sec.section_id] || sec.section_id;

      var ordInp = document.createElement('input');
      ordInp.type = 'number';
      ordInp.value = sec.sort_order;
      ordInp.title = 'Orden escritorio';
      ordInp.onchange = function () { sec.sort_order = Number(ordInp.value); };

      var mobInp = document.createElement('input');
      mobInp.type = 'number';
      mobInp.value = sec.sort_order_mobile;
      mobInp.title = 'Orden móvil';
      mobInp.onchange = function () { sec.sort_order_mobile = Number(mobInp.value); };

      var visLbl = document.createElement('label');
      visLbl.className = 'inline-chk';
      var chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = !!sec.is_visible;
      chk.onchange = function () { sec.is_visible = chk.checked ? 1 : 0; };
      visLbl.appendChild(chk);
      visLbl.appendChild(document.createTextNode('Visible'));

      var btns = document.createElement('div');
      var up = document.createElement('button');
      up.type = 'button'; up.className = 'btn btn-sm'; up.textContent = '↑';
      up.disabled = idx === 0;
      up.onclick = function () {
        var tmp = layoutState[idx - 1];
        layoutState[idx - 1] = layoutState[idx];
        layoutState[idx] = tmp;
        layoutState.forEach(function (s, i) { s.sort_order = (i + 1) * 10; s.sort_order_mobile = (i + 1) * 10; });
        renderLayoutEditor();
      };
      var dn = document.createElement('button');
      dn.type = 'button'; dn.className = 'btn btn-sm'; dn.textContent = '↓';
      dn.disabled = idx === layoutState.length - 1;
      dn.onclick = function () {
        var tmp = layoutState[idx + 1];
        layoutState[idx + 1] = layoutState[idx];
        layoutState[idx] = tmp;
        layoutState.forEach(function (s, i) { s.sort_order = (i + 1) * 10; s.sort_order_mobile = (i + 1) * 10; });
        renderLayoutEditor();
      };
      btns.appendChild(up);
      btns.appendChild(document.createTextNode(' '));
      btns.appendChild(dn);

      row.appendChild(lbl);
      row.appendChild(ordInp);
      row.appendChild(mobInp);
      row.appendChild(visLbl);
      row.appendChild(btns);
      list.appendChild(row);
    });
  }

  function loadLayout() {
    return apiFetch('/admin/layout').then(function (r) {
      if (!r.ok) return;
      $('cfgWorkspaceLayout').value = r.data.workspaceLayout;
      layoutState = (r.data.sections || []).slice();
      renderLayoutEditor();
    });
  }

  function loadCms() {
    var lang = $('cmsLangSelect').value;
    return apiFetch('/admin/cms?lang=' + encodeURIComponent(lang)).then(function (r) {
      if (!r.ok) return;
      var body = $('cmsOverridesBody');
      body.innerHTML = '';
      (r.data.items || []).forEach(function (item) {
        var tr = document.createElement('tr');
        tr.appendChild(makeCell(item.cms_key));
        tr.appendChild(makeCell(item.is_html ? 'Sí' : 'No'));
        tr.appendChild(makeCell((item.value_text || '').slice(0, 80)));
        var td = document.createElement('td');
        var btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'btn btn-sm'; btn.textContent = 'Editar';
        btn.onclick = function () {
          $('cmsKeyInput').value = item.cms_key;
          $('cmsIsHtml').checked = !!item.is_html;
          $('cmsValueInput').value = item.value_text;
        };
        td.appendChild(btn);
        tr.appendChild(td);
        body.appendChild(tr);
      });
    });
  }

  function loadAnalytics() {
    return apiFetch('/admin/analytics-config').then(function (r) {
      if (!r.ok) return;
      $('cfgConsentMode').value = r.data.consent_mode || 'off';
      $('cfgSnippetHead').value = r.data.analytics_head_snippet || '';
      $('cfgSnippetBodyStart').value = r.data.analytics_body_start_snippet || '';
      $('cfgSnippetBodyEnd').value = r.data.analytics_body_end_snippet || '';
    });
  }

  function loadTelegram() {
    return apiFetch('/admin/telegram/status').then(function (r) {
      if (!r.ok) return;
      var s = r.data.secrets;
      var setChip = function (id, label, ok) {
        var el = $(id);
        el.textContent = label + ': ' + (ok ? 'OK' : 'FALTA');
        el.className = 'badge ' + (ok ? 'is-ok' : 'is-err');
      };
      setChip('tgSecretStatus', 'BOT_TOKEN', s.hasBotToken);
      setChip('tgChatStatus', 'CHAT_ID', s.hasChatId);
      setChip('tgWebhookStatus', 'WEBHOOK_SECRET', s.hasWebhookSecret);

      var cfg = r.data.settings;
      $('tgEnabled').checked = !!cfg.telegram_enabled;
      $('tgNotifyPaid').checked = !!cfg.telegram_notify_paid;
      $('tgNotifyError').checked = !!cfg.telegram_notify_error;
      $('tgNotifyFree').checked = !!cfg.telegram_notify_free;
      $('tgNotifyDelete').checked = !!cfg.telegram_notify_delete;

      var body = $('tgLogsBody');
      body.innerHTML = '';
      (r.data.logs || []).forEach(function (row) {
        var tr = document.createElement('tr');
        tr.appendChild(makeCell(fmtCst(row.created_at)));
        tr.appendChild(makeCell(row.alert_type));
        tr.appendChild(makeCell(row.ref_folio));
        tr.appendChild(makeCell(row.status));
        tr.appendChild(makeCell(row.error_msg));
        body.appendChild(tr);
      });
    });
  }

  function loadLogs() {
    var qs = new URLSearchParams({
      level: $('logFilterLevel').value,
      type: $('logFilterType').value.trim(),
      includeTest: $('logIncludeTest').checked ? '1' : '0',
      limit: '80'
    });
    return apiFetch('/admin/logs?' + qs.toString()).then(function (r) {
      if (!r.ok) return;
      var body = $('logsTableBody');
      body.innerHTML = '';
      (r.data.items || []).forEach(function (row) {
        var tr = document.createElement('tr');
        tr.appendChild(makeCell(fmtCst(row.created_at)));
        tr.appendChild(makeCell(row.level));
        tr.appendChild(makeCell(row.event_type));
        tr.appendChild(makeCell(row.folio));
        tr.appendChild(makeCell(row.message));
        body.appendChild(tr);
      });
    });
  }

  function loadAllTabsInitial() {
    loadOverview().catch(function () {});
    loadConfig().catch(function () {});
  }

  function bindEvents() {
    $('loginForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var val = $('adminKeyInput').value.trim();
      if (!val) return;
      adminKey = val;
      $('loginError').hidden = true;
      fetch(API + '/admin/overview?days=7', { headers: { Authorization: 'Bearer ' + adminKey } })
        .then(function (res) {
          if (!res.ok) throw new Error('No autorizado. Verifica tu ADMIN_SECRET.');
          try { sessionStorage.setItem(SESSION_KEY, adminKey); } catch (err) {}
          showApp();
        })
        .catch(function (err) {
          adminKey = '';
          $('loginError').textContent = err.message;
          $('loginError').hidden = false;
        });
    });

    $('btnLogout').onclick = logout;
    $('btnRefreshAll').onclick = function () {
      var active = document.querySelector('.tab-btn.is-active');
      var t = active ? active.getAttribute('data-tab') : 'overview';
      if (t === 'overview') loadOverview();
      else if (t === 'folios') loadFolios();
      else if (t === 'config') loadConfig();
      else if (t === 'layout') loadLayout();
      else if (t === 'cms') loadCms();
      else if (t === 'analytics') loadAnalytics();
      else if (t === 'telegram') loadTelegram();
      else if (t === 'logs') loadLogs();
      showToast('Actualizado');
    };

    document.querySelectorAll('.tab-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var name = btn.getAttribute('data-tab');
        document.querySelectorAll('.tab-btn').forEach(function (b) { b.classList.toggle('is-active', b === btn); });
        document.querySelectorAll('.tab-pane').forEach(function (p) { p.classList.toggle('is-active', p.id === 'tab-' + name); });
        if (name === 'overview') loadOverview();
        if (name === 'folios') loadFolios();
        if (name === 'config') loadConfig();
        if (name === 'layout') loadLayout();
        if (name === 'cms') loadCms();
        if (name === 'analytics') loadAnalytics();
        if (name === 'telegram') loadTelegram();
        if (name === 'logs') loadLogs();
      });
    });

    $('ovDays').onchange = loadOverview;
    $('ovIncludeTest').onchange = loadOverview;

    $('btnFilterFolios').onclick = function () { folioOffset = 0; loadFolios(); };
    $('btnFoliosPrev').onclick = function () { folioOffset = Math.max(0, folioOffset - folioLimit); loadFolios(); };
    $('btnFoliosNext').onclick = function () { folioOffset += folioLimit; loadFolios(); };

    $('configForm').addEventListener('submit', function (e) {
      e.preventDefault();
      apiFetch('/admin/config', {
        method: 'PUT',
        body: JSON.stringify({
          price_5_usd: Number($('cfgPrice5').value),
          price_15_usd: Number($('cfgPrice15').value),
          usd_mxn_rate: Number($('cfgUsdMxn').value),
          iva_rate: Number($('cfgIvaRate').value),
          resico_rate: Number($('cfgResicoRate').value),
          max_edits: Number($('cfgMaxEdits').value),
          stage_mode: $('cfgStageMode').checked
        })
      }).then(function (r) {
        setAlert('cfgSaveAlert', r.ok ? 'Configuración guardada.' : (r.data.error || 'Error.'), r.ok);
        if (r.ok) loadOverview();
      });
    });

    $('btnStageSimulate').onclick = function () {
      var code = $('stageSimFolio').value.trim().toUpperCase();
      apiFetch('/stage/simulate-payment', { method: 'POST', body: JSON.stringify({ folio: code }) }).then(function (r) {
        setAlert('stageResult', r.ok ? 'Pago simulado para ' + code + ' (TX: ' + r.data.providerTxId + ').' : (r.data.error || 'Error.'), r.ok);
      });
    };

    $('btnStageCleanup').onclick = function () {
      if (!confirm('¿Eliminar definitivamente todos los registros con is_test = 1?')) return;
      apiFetch('/stage/cleanup', { method: 'DELETE' }).then(function (r) {
        setAlert('stageResult', r.ok ? 'Registros de prueba eliminados.' : (r.data.error || 'Error.'), r.ok);
        if (r.ok) { loadOverview(); loadFolios(); }
      });
    };

    $('btnSaveLayout').onclick = function () {
      apiFetch('/admin/layout', {
        method: 'PUT',
        body: JSON.stringify({
          workspaceLayout: $('cfgWorkspaceLayout').value,
          sections: layoutState
        })
      }).then(function (r) {
        setAlert('layoutAlert', r.ok ? 'Layout guardado (visible en segundos).' : (r.data.error || 'Error.'), r.ok);
      });
    };

    $('cmsLangSelect').onchange = loadCms;
    $('cmsQuickKey').onchange = function () {
      if (this.value) {
        $('cmsKeyInput').value = this.value;
        $('cmsIsHtml').checked = this.value === 'disclaimerShort';
      }
    };
    $('btnCmsSave').onclick = function () {
      apiFetch('/admin/cms', {
        method: 'PUT',
        body: JSON.stringify({
          lang: $('cmsLangSelect').value,
          cms_key: $('cmsKeyInput').value.trim(),
          value_text: $('cmsValueInput').value,
          is_html: $('cmsIsHtml').checked
        })
      }).then(function (r) {
        setAlert('cmsAlert', r.ok ? 'Override guardado.' : (r.data.error || 'Error.'), r.ok);
        if (r.ok) loadCms();
      });
    };
    $('btnCmsResetKey').onclick = function () {
      var k = $('cmsKeyInput').value.trim();
      var l = $('cmsLangSelect').value;
      if (!k) return;
      apiFetch('/admin/cms?lang=' + encodeURIComponent(l) + '&cms_key=' + encodeURIComponent(k), { method: 'DELETE' }).then(function (r) {
        setAlert('cmsAlert', r.ok ? 'Clave restablecida al texto base.' : (r.data.error || 'Error.'), r.ok);
        if (r.ok) loadCms();
      });
    };

    $('btnSaveAnalytics').onclick = function () {
      apiFetch('/admin/analytics-config', {
        method: 'PUT',
        body: JSON.stringify({
          consent_mode: $('cfgConsentMode').value,
          analytics_head_snippet: $('cfgSnippetHead').value,
          analytics_body_start_snippet: $('cfgSnippetBodyStart').value,
          analytics_body_end_snippet: $('cfgSnippetBodyEnd').value
        })
      }).then(function (r) {
        setAlert('analyticsAlert', r.ok ? 'Configuración de analítica guardada.' : (r.data.error || 'Error.'), r.ok);
      });
    };

    $('btnSaveTgSettings').onclick = function () {
      apiFetch('/admin/telegram/settings', {
        method: 'PUT',
        body: JSON.stringify({
          telegram_enabled: $('tgEnabled').checked,
          telegram_notify_paid: $('tgNotifyPaid').checked,
          telegram_notify_error: $('tgNotifyError').checked,
          telegram_notify_free: $('tgNotifyFree').checked,
          telegram_notify_delete: $('tgNotifyDelete').checked
        })
      }).then(function (r) {
        setAlert('tgAlert', r.ok ? 'Preferencias de alertas guardadas.' : 'Error al guardar.', r.ok);
      });
    };

    $('btnTgSetupWebhook').onclick = function () {
      apiFetch('/admin/telegram/setup-webhook', { method: 'POST' }).then(function (r) {
        setAlert('tgActionResult', r.ok ? 'Webhook registrado en ' + r.data.webhookUrl : (r.data.error || 'Error al registrar webhook.'), r.ok);
        loadTelegram();
      });
    };
    $('btnTgTest').onclick = function () {
      apiFetch('/admin/telegram/test', { method: 'POST' }).then(function (r) {
        setAlert('tgActionResult', r.ok ? 'Mensaje de prueba enviado a Telegram.' : (r.data.error || 'Error al enviar prueba.'), r.ok);
        loadTelegram();
      });
    };
    $('btnTgSendSummary').onclick = function () {
      apiFetch('/admin/telegram/send-summary', { method: 'POST' }).then(function (r) {
        setAlert('tgActionResult', r.ok ? 'Resumen diario enviado a Telegram.' : (r.data.error || 'Error al enviar resumen.'), r.ok);
        loadTelegram();
      });
    };

    $('btnFilterLogs').onclick = loadLogs;
  }

  bindEvents();
  var savedKey = '';
  try { savedKey = sessionStorage.getItem(SESSION_KEY) || ''; } catch (e) {}
  if (savedKey) {
    adminKey = savedKey;
    fetch(API + '/admin/overview?days=7', { headers: { Authorization: 'Bearer ' + adminKey } })
      .then(function (res) { if (res.ok) showApp(); else logout(); })
      .catch(logout);
  }
})();