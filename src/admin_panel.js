// src/admin_panel.js
import { handleTelegramWebhook, sendTelegramMessage, buildPeriodSummaryText } from './telegram_bot.js';

const ALLOWED_SECTIONS = ['notice', 'folio-banner', 'benefits', 'plans', 'workspace', 'faq'];
const ALLOWED_CONSENT_MODES = new Set(['off', 'opt-in', 'opt-out']);
const ALLOWED_WORKSPACE_LAYOUTS = new Set(['form-left', 'preview-left']);
const ALLOWED_EVENT_NAME_RE = /^[a-z0-9_:-]{2,60}$/;
const ALLOWED_CMS_KEY_RE = /^[a-zA-Z0-9_.-]{2,64}$/;
const MX_OFFSET_MS = 6 * 3600 * 1000;

async function upsertConfig(env, pairs) {
  const stmts = pairs.map(([k, v]) =>
    env.DB.prepare(
      'INSERT INTO app_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).bind(k, String(v))
  );
  if (stmts.length) await env.DB.batch(stmts);
}

async function getAllConfigMap(env) {
  const map = {};
  try {
    const { results } = await env.DB.prepare('SELECT key, value FROM app_config').all();
    for (const row of results || []) map[row.key] = row.value;
  } catch {
    // Fallback
  }
  return map;
}

async function getLayoutRows(env) {
  const defaults = [
    { section_id: 'notice', sort_order: 10, sort_order_mobile: 10, is_visible: 1 },
    { section_id: 'folio-banner', sort_order: 20, sort_order_mobile: 20, is_visible: 1 },
    { section_id: 'benefits', sort_order: 30, sort_order_mobile: 30, is_visible: 1 },
    { section_id: 'plans', sort_order: 40, sort_order_mobile: 40, is_visible: 1 },
    { section_id: 'workspace', sort_order: 50, sort_order_mobile: 50, is_visible: 1 },
    { section_id: 'faq', sort_order: 60, sort_order_mobile: 60, is_visible: 1 }
  ];
  try {
    const { results } = await env.DB.prepare(
      'SELECT section_id, sort_order, sort_order_mobile, is_visible FROM layout_config ORDER BY sort_order ASC'
    ).all();
    if (!results || !results.length) return defaults;
    const seen = new Set(results.map(r => r.section_id));
    const merged = [...results];
    for (const d of defaults) if (!seen.has(d.section_id)) merged.push(d);
    return merged.sort((a, b) => a.sort_order - b.sort_order);
  } catch {
    return defaults;
  }
}

async function getCmsOverridesMap(env, lang) {
  const out = {};
  try {
    const { results } = await env.DB.prepare(
      'SELECT cms_key, value_text, is_html, updated_at FROM cms_overrides WHERE lang = ?'
    ).bind(lang).all();
    for (const r of results || []) {
      out[r.cms_key] = { value: r.value_text, isHtml: r.is_html === 1, updatedAt: r.updated_at };
    }
  } catch {
    // Tabla aún no creada
  }
  return out;
}

export async function applyCmsAndAnalyticsToHtml({ response, env, lang }) {
  try {
    const cfg = await getAllConfigMap(env);
    const layoutRows = await getLayoutRows(env);
    const cmsMap = await getCmsOverridesMap(env, lang);

    const headSnippet = cfg.analytics_head_snippet || '';
    const bodyStartSnippet = cfg.analytics_body_start_snippet || '';
    const bodyEndSnippet = cfg.analytics_body_end_snippet || '';
    const workspaceLayout = ALLOWED_WORKSPACE_LAYOUTS.has(cfg.workspace_layout) ? cfg.workspace_layout : 'form-left';
    const consentMode = ALLOWED_CONSENT_MODES.has(cfg.consent_mode) ? cfg.consent_mode : 'off';

    let html = await response.text();
    if (headSnippet) html = html.replace('<!-- RV_ANALYTICS_HEAD_SLOT -->', headSnippet);
    if (bodyStartSnippet) html = html.replace('<!-- RV_ANALYTICS_BODY_START_SLOT -->', bodyStartSnippet);
    if (bodyEndSnippet) html = html.replace('<!-- RV_ANALYTICS_BODY_END_SLOT -->', bodyEndSnippet);

    const baseRes = new Response(html, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers
    });

    const layoutById = new Map(layoutRows.map(r => [r.section_id, r]));
    const rewriter = new HTMLRewriter()
      .on('[data-cms-key]', {
        element(el) {
          const k = el.getAttribute('data-cms-key');
          const ov = cmsMap[k];
          if (ov && !ov.isHtml) el.setInnerContent(ov.value);
        }
      })
      .on('[data-cms-html]', {
        element(el) {
          const k = el.getAttribute('data-cms-html');
          const ov = cmsMap[k];
          if (ov) el.setInnerContent(ov.value, { html: ov.isHtml });
        }
      })
      .on('[data-cms-content]', {
        element(el) {
          const k = el.getAttribute('data-cms-content');
          const ov = cmsMap[k];
          if (ov) el.setAttribute('content', ov.value);
        }
      })
      .on('[data-cms-placeholder]', {
        element(el) {
          const k = el.getAttribute('data-cms-placeholder');
          const ov = cmsMap[k];
          if (ov) el.setAttribute('placeholder', ov.value);
        }
      })
      .on('[data-cms-aria]', {
        element(el) {
          const k = el.getAttribute('data-cms-aria');
          const ov = cmsMap[k];
          if (ov) el.setAttribute('aria-label', ov.value);
        }
      })
      .on('[data-cms-title]', {
        element(el) {
          const k = el.getAttribute('data-cms-title');
          const ov = cmsMap[k];
          if (ov) el.setAttribute('title', ov.value);
        }
      })
      .on('[data-cms-price="5"]', {
        element(el) {
          if (cfg.price_5_usd) el.setInnerContent(`$${Number(cfg.price_5_usd)} USD`);
        }
      })
      .on('[data-cms-price="15"]', {
        element(el) {
          if (cfg.price_15_usd) el.setInnerContent(`$${Number(cfg.price_15_usd)} USD`);
        }
      })
      .on('[data-section-id]', {
        element(el) {
          const id = el.getAttribute('data-section-id');
          const row = layoutById.get(id);
          if (!row) return;
          el.setAttribute('data-section-order', String(row.sort_order));
          el.setAttribute('data-section-visible', row.is_visible ? 'true' : 'false');
          el.setAttribute('style', `--sec-order:${row.sort_order}; --sec-order-mobile:${row.sort_order_mobile};`);
          if (!row.is_visible) el.setAttribute('hidden', '');
          else el.removeAttribute('hidden');
        }
      })
      .on('#secWorkspace', {
        element(el) {
          el.setAttribute('data-workspace-layout', workspaceLayout);
        }
      })
      .on('#consentBanner', {
        element(el) {
          el.setAttribute('data-consent-mode', consentMode);
        }
      });

    return rewriter.transform(baseRes);
  } catch {
    return response;
  }
}

export async function handleAdminAndCmsRequest({ request, env, path, url, helpers }) {
  const { jsonResponse, isAdminAuthorized, getAppConfig, logEvent, isValidFolioCode, SECURITY_HEADERS } = helpers;

  // 1. Webhook público (autenticado por secret token de Telegram)
  if (path === '/api/telegram/webhook' && request.method === 'POST') {
    return handleTelegramWebhook({ request, env, isValidFolioCode, logEvent });
  }

  // 2. Config pública CMS + layout + consentimiento (cero PII)
  if (path === '/api/public/cms' && request.method === 'GET') {
    const lang = url.searchParams.get('lang') === 'en' ? 'en' : 'es';
    const [cfg, rawMap, layout, overrides] = await Promise.all([
      getAppConfig(env),
      getAllConfigMap(env),
      getLayoutRows(env),
      getCmsOverridesMap(env, lang)
    ]);
    return new Response(JSON.stringify({
      ok: true,
      lang,
      prices: { free: 0, '5': cfg.price_5_usd, '15': cfg.price_15_usd },
      workspaceLayout: ALLOWED_WORKSPACE_LAYOUTS.has(rawMap.workspace_layout) ? rawMap.workspace_layout : 'form-left',
      consentMode: ALLOWED_CONSENT_MODES.has(rawMap.consent_mode) ? rawMap.consent_mode : 'off',
      layout,
      overrides
    }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
        ...SECURITY_HEADERS
      }
    });
  }

  // 3. Tracking anónimo de eventos data-track (estrictamente sin PII)
  if (path === '/api/track' && request.method === 'POST') {
    let body;
    try {
      const raw = await request.text();
      if (raw.length > 2048) return jsonResponse({ ok: false, error: 'Payload demasiado grande.' }, 413);
      body = JSON.parse(raw);
    } catch {
      return jsonResponse({ ok: false, error: 'JSON inválido.' }, 400);
    }
    const eventName = String(body?.event_name || '').trim().toLowerCase();
    if (!ALLOWED_EVENT_NAME_RE.test(eventName)) {
      return jsonResponse({ ok: false, error: 'event_name inválido.' }, 400);
    }
    const blockId = body?.block_id ? String(body.block_id).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) : null;
    const lang = body?.lang === 'en' ? 'en' : 'es';
    let metaJson = null;
    if (body?.meta && typeof body.meta === 'object' && !Array.isArray(body.meta)) {
      const safeMeta = {};
      for (const [k, v] of Object.entries(body.meta)) {
        if (!['faq_id', 'paper_size', 'slide', 'plan'].includes(k)) continue;
        safeMeta[k] = String(v).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
      }
      if (Object.keys(safeMeta).length) metaJson = JSON.stringify(safeMeta);
    }
    try {
      await env.DB.prepare(
        'INSERT INTO analytics_events (event_name, block_id, lang, meta_json, is_test, created_at) VALUES (?, ?, ?, ?, 0, ?)'
      ).bind(eventName, blockId, lang, metaJson, Date.now()).run();
    } catch {
      // No romper experiencia pública si falta migración
    }
    return jsonResponse({ ok: true }, 201);
  }

  // Corte para rutas de administración
  if (!path.startsWith('/api/admin/')) return null;

  if (!isAdminAuthorized(request, env)) {
    return jsonResponse({ ok: false, error: 'No autorizado.' }, 401);
  }

  // 4. Overview & Finanzas (IVA / RESICO)
  if (path === '/api/admin/overview' && request.method === 'GET') {
    const days = Math.min(365, Math.max(1, parseInt(url.searchParams.get('days') || '30', 10) || 30));
    const includeTest = url.searchParams.get('includeTest') === '1';
    const sinceMs = Date.now() - days * 86400000;
    const since24h = Date.now() - 86400000;
    const testClause = includeTest ? '' : 'AND is_test = 0';

    const cfg = await getAppConfig(env);
    const ledgerStats = await env.DB.prepare(
      `SELECT
         COUNT(*) AS total_folios,
         SUM(CASE WHEN payment_status = 'paid' THEN 1 ELSE 0 END) AS paid_count,
         SUM(CASE WHEN plan = 'free' THEN 1 ELSE 0 END) AS free_count,
         SUM(CASE WHEN plan != 'free' AND payment_status = 'draft' THEN 1 ELSE 0 END) AS draft_pending,
         SUM(CASE WHEN payment_status = 'deleted' THEN 1 ELSE 0 END) AS deleted_count,
         COALESCE(SUM(CASE WHEN payment_status = 'paid' THEN amount_usd ELSE 0 END), 0) AS gross_usd
       FROM folios_ledger
       WHERE created_at >= ? ${testClause}`
    ).bind(sinceMs).first();

    const activeDraftsRow = await env.DB.prepare(
      'SELECT COUNT(*) AS cnt FROM drafts_temp WHERE expires_at > ?'
    ).bind(Date.now()).first();

    const errors24hRow = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM event_logs WHERE level = 'error' AND created_at >= ? ${testClause}`
    ).bind(since24h).first();

    const { results: planBreakdown } = await env.DB.prepare(
      `SELECT plan, COUNT(*) AS count, COALESCE(SUM(CASE WHEN payment_status = 'paid' THEN amount_usd ELSE 0 END), 0) AS revenue_usd
       FROM folios_ledger
       WHERE created_at >= ? ${testClause}
       GROUP BY plan`
    ).bind(sinceMs).all();

    const { results: dailySeries } = await env.DB.prepare(
      `SELECT
         strftime('%Y-%m-%d', created_at / 1000, 'unixepoch', '-6 hours') AS day,
         SUM(CASE WHEN payment_status = 'paid' THEN 1 ELSE 0 END) AS paid_count,
         SUM(CASE WHEN plan = 'free' THEN 1 ELSE 0 END) AS free_count,
         COALESCE(SUM(CASE WHEN payment_status = 'paid' THEN amount_usd ELSE 0 END), 0) AS revenue_usd
       FROM folios_ledger
       WHERE created_at >= ? ${testClause}
       GROUP BY day
       ORDER BY day ASC`
    ).bind(sinceMs).all();

    const { results: topAirports } = await env.DB.prepare(
      `SELECT airport_iata, COUNT(*) AS count
       FROM folios_ledger
       WHERE airport_iata IS NOT NULL AND created_at >= ? ${testClause}
       GROUP BY airport_iata
       ORDER BY count DESC
       LIMIT 8`
    ).bind(sinceMs).all();

    let topEvents = [];
    try {
      const evRes = await env.DB.prepare(
        `SELECT event_name, COUNT(*) AS count
         FROM analytics_events
         WHERE created_at >= ?
         GROUP BY event_name
         ORDER BY count DESC
         LIMIT 12`
      ).bind(sinceMs).all();
      topEvents = evRes.results || [];
    } catch {
      topEvents = [];
    }

    const totalFolios = Number(ledgerStats?.total_folios || 0);
    const paidCount = Number(ledgerStats?.paid_count || 0);
    const grossUsd = Number(ledgerStats?.gross_usd || 0);
    const grossMxn = grossUsd * cfg.usd_mxn_rate;
    const subtotalMxn = grossMxn / (1 + cfg.iva_rate);
    const ivaMxn = grossMxn - subtotalMxn;
    const resicoMxn = subtotalMxn * cfg.resico_rate;
    const netMxn = grossMxn - ivaMxn - resicoMxn;

    return jsonResponse({
      ok: true,
      days,
      includeTest,
      rates: {
        usd_mxn_rate: cfg.usd_mxn_rate,
        iva_rate: cfg.iva_rate,
        resico_rate: cfg.resico_rate,
        price_5_usd: cfg.price_5_usd,
        price_15_usd: cfg.price_15_usd,
        stage_mode: cfg.stage_mode
      },
      kpis: {
        totalFolios,
        paidCount,
        freeCount: Number(ledgerStats?.free_count || 0),
        draftPending: Number(ledgerStats?.draft_pending || 0),
        deletedCount: Number(ledgerStats?.deleted_count || 0),
        activeDrafts: Number(activeDraftsRow?.cnt || 0),
        grossUsd,
        grossMxn,
        ivaMxn,
        resicoMxn,
        netMxn,
        conversionPct: totalFolios > 0 ? Math.round((paidCount / totalFolios) * 1000) / 10 : 0,
        errors24h: Number(errors24hRow?.cnt || 0)
      },
      planBreakdown: planBreakdown || [],
      dailySeries: dailySeries || [],
      topAirports: topAirports || [],
      topEvents
    });
  }

  // 5. Tabla paginada de folios (sin PII)
  if (path === '/api/admin/folios' && request.method === 'GET') {
    const status = url.searchParams.get('status') || 'all';
    const plan = url.searchParams.get('plan') || 'all';
    const q = (url.searchParams.get('q') || '').trim().toUpperCase();
    const includeTest = url.searchParams.get('includeTest') === '1';
    const limit = Math.min(100, Math.max(5, parseInt(url.searchParams.get('limit') || '30', 10) || 30));
    const offset = Math.max(0, parseInt(url.searchParams.get('offset') || '0', 10) || 0);

    const wheres = ['1=1'];
    const params = [];
    if (!includeTest) wheres.push('l.is_test = 0');
    if (['draft', 'paid', 'deleted'].includes(status)) {
      wheres.push('l.payment_status = ?');
      params.push(status);
    }
    if (['free', '5', '15'].includes(plan)) {
      wheres.push('l.plan = ?');
      params.push(plan);
    }
    if (q) {
      wheres.push('l.folio LIKE ?');
      params.push(`%${q.replace(/[^A-Z0-9-]/g, '')}%`);
    }

    const whereSql = wheres.join(' AND ');
    const totalRow = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM folios_ledger l WHERE ${whereSql}`
    ).bind(...params).first();

    const { results } = await env.DB.prepare(
      `SELECT l.folio, l.plan, l.amount_usd, l.provider, l.payment_status, l.lang, l.airport_iata,
              l.is_test, l.created_at, l.paid_at, l.deleted_at,
              CASE WHEN d.folio IS NOT NULL AND d.expires_at > ? THEN 1 ELSE 0 END AS has_active_draft,
              d.expires_at
       FROM folios_ledger l
       LEFT JOIN drafts_temp d ON d.folio = l.folio
       WHERE ${whereSql}
       ORDER BY l.created_at DESC
       LIMIT ? OFFSET ?`
    ).bind(Date.now(), ...params, limit, offset).all();

    return jsonResponse({ ok: true, total: Number(totalRow?.cnt || 0), limit, offset, items: results || [] });
  }

  // 6. Logs de eventos
  if (path === '/api/admin/logs' && request.method === 'GET') {
    const level = url.searchParams.get('level') || 'all';
    const type = (url.searchParams.get('type') || '').trim();
    const includeTest = url.searchParams.get('includeTest') === '1';
    const limit = Math.min(200, Math.max(10, parseInt(url.searchParams.get('limit') || '80', 10) || 80));

    const wheres = ['1=1'];
    const params = [];
    if (!includeTest) wheres.push('is_test = 0');
    if (['info', 'warn', 'error'].includes(level)) {
      wheres.push('level = ?');
      params.push(level);
    }
    if (type) {
      wheres.push('event_type LIKE ?');
      params.push(`%${type.replace(/[^a-zA-Z0-9_-]/g, '')}%`);
    }

    const { results } = await env.DB.prepare(
      `SELECT folio, event_type, level, message, is_test, created_at
       FROM event_logs
       WHERE ${wheres.join(' AND ')}
       ORDER BY created_at DESC
       LIMIT ?`
    ).bind(...params, limit).all();

    return jsonResponse({ ok: true, items: results || [] });
  }

  // 7. Configuración general (precios, impuestos, stage)
  if (path === '/api/admin/config' && request.method === 'GET') {
    const cfg = await getAppConfig(env);
    const raw = await getAllConfigMap(env);
    return jsonResponse({
      ok: true,
      config: {
        ...cfg,
        workspace_layout: ALLOWED_WORKSPACE_LAYOUTS.has(raw.workspace_layout) ? raw.workspace_layout : 'form-left',
        consent_mode: ALLOWED_CONSENT_MODES.has(raw.consent_mode) ? raw.consent_mode : 'off'
      }
    });
  }

  if (path === '/api/admin/config' && request.method === 'PUT') {
    let body;
    try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: 'JSON inválido.' }, 400); }
    const pairs = [];
    const numBounds = {
      price_5_usd: [1, 500],
      price_15_usd: [1, 500],
      usd_mxn_rate: [5, 100],
      iva_rate: [0, 0.5],
      resico_rate: [0, 0.35],
      max_edits: [0, 20]
    };
    for (const [k, [min, max]] of Object.entries(numBounds)) {
      if (body[k] !== undefined) {
        const n = Number(body[k]);
        if (!Number.isFinite(n) || n < min || n > max) {
          return jsonResponse({ ok: false, error: `Valor fuera de rango para ${k} (${min}–${max}).` }, 400);
        }
        pairs.push([k, k === 'max_edits' ? Math.round(n) : n]);
      }
    }
    if (body.stage_mode !== undefined) {
      pairs.push(['stage_mode', body.stage_mode ? '1' : '0']);
    }
    if (pairs.length) await upsertConfig(env, pairs);
    await logEvent(env, { type: 'admin_config_updated', level: 'info', message: `Claves actualizadas: ${pairs.map(p => p[0]).join(', ')}` });
    return jsonResponse({ ok: true, config: await getAppConfig(env) });
  }

  // 8. Layout y orden de bloques
  if (path === '/api/admin/layout' && request.method === 'GET') {
    const [layout, raw] = await Promise.all([getLayoutRows(env), getAllConfigMap(env)]);
    return jsonResponse({
      ok: true,
      workspaceLayout: ALLOWED_WORKSPACE_LAYOUTS.has(raw.workspace_layout) ? raw.workspace_layout : 'form-left',
      sections: layout
    });
  }

  if (path === '/api/admin/layout' && request.method === 'PUT') {
    let body;
    try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: 'JSON inválido.' }, 400); }
    const now = Date.now();
    const stmts = [];
    if (Array.isArray(body.sections)) {
      for (const s of body.sections) {
        if (!ALLOWED_SECTIONS.includes(s?.section_id)) continue;
        const ord = Math.max(0, Math.min(999, parseInt(s.sort_order, 10) || 100));
        const ordMob = Math.max(0, Math.min(999, parseInt(s.sort_order_mobile, 10) || ord));
        const vis = s.is_visible ? 1 : 0;
        stmts.push(
          env.DB.prepare(
            `INSERT INTO layout_config (section_id, sort_order, sort_order_mobile, is_visible, updated_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(section_id) DO UPDATE SET
               sort_order = excluded.sort_order,
               sort_order_mobile = excluded.sort_order_mobile,
               is_visible = excluded.is_visible,
               updated_at = excluded.updated_at`
          ).bind(s.section_id, ord, ordMob, vis, now)
        );
      }
    }
    if (ALLOWED_WORKSPACE_LAYOUTS.has(body.workspaceLayout)) {
      stmts.push(
        env.DB.prepare(
          "INSERT INTO app_config (key, value) VALUES ('workspace_layout', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
        ).bind(body.workspaceLayout)
      );
    }
    if (stmts.length) await env.DB.batch(stmts);
    await logEvent(env, { type: 'admin_layout_updated', level: 'info', message: 'Orden/visibilidad de bloques actualizado.' });
    return jsonResponse({ ok: true, sections: await getLayoutRows(env) });
  }

  // 9. Textos CMS (ES / EN)
  if (path === '/api/admin/cms' && request.method === 'GET') {
    const lang = url.searchParams.get('lang') === 'en' ? 'en' : 'es';
    const { results } = await env.DB.prepare(
      'SELECT cms_key, value_text, is_html, updated_at FROM cms_overrides WHERE lang = ? ORDER BY cms_key ASC'
    ).bind(lang).all();
    return jsonResponse({ ok: true, lang, items: results || [] });
  }

  if (path === '/api/admin/cms' && request.method === 'PUT') {
    let body;
    try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: 'JSON inválido.' }, 400); }
    const lang = body.lang === 'en' ? 'en' : 'es';
    const key = String(body.cms_key || '').trim();
    if (!ALLOWED_CMS_KEY_RE.test(key)) {
      return jsonResponse({ ok: false, error: 'cms_key inválida.' }, 400);
    }
    const val = String(body.value_text ?? '').slice(0, 8000);
    const isHtml = body.is_html ? 1 : 0;
    await env.DB.prepare(
      `INSERT INTO cms_overrides (lang, cms_key, value_text, is_html, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(lang, cms_key) DO UPDATE SET
         value_text = excluded.value_text,
         is_html = excluded.is_html,
         updated_at = excluded.updated_at`
    ).bind(lang, key, val, isHtml, Date.now()).run();
    await logEvent(env, { type: 'admin_cms_updated', level: 'info', message: `CMS ${lang}:${key} actualizado.` });
    return jsonResponse({ ok: true, lang, cms_key: key });
  }

  if (path === '/api/admin/cms' && request.method === 'DELETE') {
    const lang = url.searchParams.get('lang') === 'en' ? 'en' : 'es';
    const key = (url.searchParams.get('cms_key') || '').trim();
    if (!ALLOWED_CMS_KEY_RE.test(key)) {
      return jsonResponse({ ok: false, error: 'cms_key inválida.' }, 400);
    }
    await env.DB.prepare('DELETE FROM cms_overrides WHERE lang = ? AND cms_key = ?').bind(lang, key).run();
    return jsonResponse({ ok: true, deleted: true });
  }

  // 10. Analítica y consentimiento
  if (path === '/api/admin/analytics-config' && request.method === 'GET') {
    const raw = await getAllConfigMap(env);
    return jsonResponse({
      ok: true,
      consent_mode: ALLOWED_CONSENT_MODES.has(raw.consent_mode) ? raw.consent_mode : 'off',
      analytics_head_snippet: raw.analytics_head_snippet || '',
      analytics_body_start_snippet: raw.analytics_body_start_snippet || '',
      analytics_body_end_snippet: raw.analytics_body_end_snippet || ''
    });
  }

  if (path === '/api/admin/analytics-config' && request.method === 'PUT') {
    let body;
    try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: 'JSON inválido.' }, 400); }
    const mode = ALLOWED_CONSENT_MODES.has(body.consent_mode) ? body.consent_mode : 'off';
    const head = String(body.analytics_head_snippet || '').slice(0, 12000);
    const bodyStart = String(body.analytics_body_start_snippet || '').slice(0, 12000);
    const bodyEnd = String(body.analytics_body_end_snippet || '').slice(0, 12000);
    await upsertConfig(env, [
      ['consent_mode', mode],
      ['analytics_head_snippet', head],
      ['analytics_body_start_snippet', bodyStart],
      ['analytics_body_end_snippet', bodyEnd]
    ]);
    await logEvent(env, { type: 'admin_analytics_updated', level: 'info', message: `Consentimiento: ${mode}` });
    return jsonResponse({ ok: true, consent_mode: mode });
  }

  // 11. Telegram: estado, ajustes, test, webhook 1-clic y resumen manual
  if (path === '/api/admin/telegram/status' && request.method === 'GET') {
    const raw = await getAllConfigMap(env);
    let logs = [];
    try {
      const lr = await env.DB.prepare(
        'SELECT alert_type, ref_folio, status, error_msg, created_at FROM telegram_alerts_log ORDER BY created_at DESC LIMIT 25'
      ).all();
      logs = lr.results || [];
    } catch {
      logs = [];
    }
    return jsonResponse({
      ok: true,
      secrets: {
        hasBotToken: !!env.TELEGRAM_BOT_TOKEN,
        hasChatId: !!env.TELEGRAM_CHAT_ID,
        hasWebhookSecret: !!env.TELEGRAM_WEBHOOK_SECRET
      },
      settings: {
        telegram_enabled: raw.telegram_enabled === '1',
        telegram_notify_paid: raw.telegram_notify_paid === '1',
        telegram_notify_error: raw.telegram_notify_error === '1',
        telegram_notify_free: raw.telegram_notify_free === '1',
        telegram_notify_delete: raw.telegram_notify_delete === '1',
        last_daily_summary: raw.telegram_last_daily_summary || ''
      },
      logs
    });
  }

  if (path === '/api/admin/telegram/settings' && request.method === 'PUT') {
    let body;
    try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: 'JSON inválido.' }, 400); }
    await upsertConfig(env, [
      ['telegram_enabled', body.telegram_enabled ? '1' : '0'],
      ['telegram_notify_paid', body.telegram_notify_paid ? '1' : '0'],
      ['telegram_notify_error', body.telegram_notify_error ? '1' : '0'],
      ['telegram_notify_free', body.telegram_notify_free ? '1' : '0'],
      ['telegram_notify_delete', body.telegram_notify_delete ? '1' : '0']
    ]);
    return jsonResponse({ ok: true });
  }

  if (path === '/api/admin/telegram/test' && request.method === 'POST') {
    const res = await sendTelegramMessage(
      env,
      '<b>Prueba de conexión exitosa</b>\nPanel Rutas Viajantes conectado con Telegram.',
      { alertType: 'test' }
    );
    return jsonResponse(res, res.ok ? 200 : 502);
  }

  if (path === '/api/admin/telegram/send-summary' && request.method === 'POST') {
    const text = await buildPeriodSummaryText(env, { period: 'today' });
    const res = await sendTelegramMessage(env, text, { alertType: 'manual_summary' });
    return jsonResponse(res, res.ok ? 200 : 502);
  }

  if (path === '/api/admin/telegram/setup-webhook' && request.method === 'POST') {
    if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET) {
      return jsonResponse({ ok: false, error: 'Configura TELEGRAM_BOT_TOKEN y TELEGRAM_WEBHOOK_SECRET primero.' }, 400);
    }
    const webhookUrl = `${url.origin}/apps/carta-invitacion-mexico/api/telegram/webhook`;
    const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/setWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: webhookUrl,
        secret_token: env.TELEGRAM_WEBHOOK_SECRET,
        allowed_updates: ['message']
      })
    });
    const data = await res.json();
    return jsonResponse({ ok: !!data.ok, webhookUrl, telegram: data }, data.ok ? 200 : 502);
  }

  return jsonResponse({ ok: false, error: 'Ruta admin no encontrada.' }, 404);
}