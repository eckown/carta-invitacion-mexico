// src/telegram_bot.js

const MX_OFFSET_MS = 6 * 3600 * 1000; // CST (UTC-6)

function escapeTgHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>');
}

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function getMxDateStartMs(date = new Date()) {
  const shifted = new Date(date.getTime() - MX_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = shifted.getUTCMonth();
  const d = shifted.getUTCDate();
  return Date.UTC(y, m, d) + MX_OFFSET_MS;
}

function getMxMonthStartMs(date = new Date()) {
  const shifted = new Date(date.getTime() - MX_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = shifted.getUTCMonth();
  return Date.UTC(y, m, 1) + MX_OFFSET_MS;
}

function getMxTodayIso(date = new Date()) {
  return new Date(date.getTime() - MX_OFFSET_MS).toISOString().slice(0, 10);
}

async function getRawConfigMap(env) {
  const map = {};
  try {
    const { results } = await env.DB.prepare('SELECT key, value FROM app_config').all();
    for (const row of results || []) map[row.key] = row.value;
  } catch {
    // Fallback silencioso
  }
  return map;
}

async function logTgAlert(env, alertType, refFolio, status, errorMsg = null) {
  try {
    await env.DB.prepare(
      'INSERT INTO telegram_alerts_log (alert_type, ref_folio, status, error_msg, created_at) VALUES (?, ?, ?, ?, ?)'
    ).bind(
      String(alertType || 'unknown').slice(0, 50),
      refFolio || null,
      status,
      errorMsg ? String(errorMsg).slice(0, 300) : null,
      Date.now()
    ).run();
  } catch {
    // Evitar bucles si falla la tabla de log
  }
}

export async function sendTelegramMessage(env, htmlText, { alertType = 'manual', refFolio = null, replyToChatId = null } = {}) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const chatId = replyToChatId || env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    await logTgAlert(env, alertType, refFolio, 'skipped', 'Faltan TELEGRAM_BOT_TOKEN o TELEGRAM_CHAT_ID.');
    return { ok: false, skipped: true, error: 'Bot o Chat ID no configurados en Secrets.' };
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: String(chatId),
        text: String(htmlText).slice(0, 4000),
        parse_mode: 'HTML',
        disable_web_page_preview: true
      })
    });
    if (!res.ok) {
      const txt = await res.text();
      await logTgAlert(env, alertType, refFolio, 'error', `HTTP ${res.status}: ${txt.slice(0, 220)}`);
      return { ok: false, error: `Telegram HTTP ${res.status}: ${txt.slice(0, 220)}` };
    }
    await logTgAlert(env, alertType, refFolio, 'sent', null);
    return { ok: true };
  } catch (err) {
    const msg = String(err?.message || err);
    await logTgAlert(env, alertType, refFolio, 'error', msg);
    return { ok: false, error: msg };
  }
}

export async function notifyTelegramEvent(env, { type, folio = null, plan = null, amountUsd = 0, lang = null, provider = null, message = '', isTest = 0 }) {
  const cfg = await getRawConfigMap(env);
  if (cfg.telegram_enabled !== '1') return { ok: false, skipped: true };

  if (type === 'paid' && cfg.telegram_notify_paid !== '1') return { ok: false, skipped: true };
  if (type === 'error' && cfg.telegram_notify_error !== '1') return { ok: false, skipped: true };
  if (type === 'free_created' && cfg.telegram_notify_free !== '1') return { ok: false, skipped: true };
  if (type === 'deleted' && cfg.telegram_notify_delete !== '1') return { ok: false, skipped: true };

  const testBadge = isTest ? ' <b>[TEST]</b>' : '';
  let text = '';

  if (type === 'paid') {
    const rate = Number(cfg.usd_mxn_rate || 20);
    const mxn = (Number(amountUsd) * rate).toFixed(2);
    text =
      `<b>Pago confirmado${testBadge}</b>\n` +
      `Folio: <code>${escapeTgHtml(folio)}</code>\n` +
      `Plan: <b>$${escapeTgHtml(plan)} USD</b> ($${escapeTgHtml(amountUsd)} USD ≈ $${mxn} MXN)\n` +
      `Idioma: ${escapeTgHtml((lang || 'es').toUpperCase())} · Proveedor: ${escapeTgHtml(provider || 'stripe')}`;
  } else if (type === 'error') {
    text =
      `<b>Alerta de error${testBadge}</b>\n` +
      (folio ? `Folio: <code>${escapeTgHtml(folio)}</code>\n` : '') +
      `Tipo: <code>${escapeTgHtml(type)}</code>\n` +
      `Detalle: ${escapeTgHtml(message.slice(0, 400))}`;
  } else if (type === 'free_created') {
    text =
      `<b>Borrador gratis creado${testBadge}</b>\n` +
      `Folio: <code>${escapeTgHtml(folio)}</code> · Idioma: ${escapeTgHtml((lang || 'es').toUpperCase())}`;
  } else if (type === 'deleted') {
    text =
      `<b>Datos eliminados${testBadge}</b>\n` +
      `Folio: <code>${escapeTgHtml(folio)}</code>\n` +
      `${escapeTgHtml(message || 'Borrado de drafts_temp confirmado.')}`;
  } else {
    return { ok: false, skipped: true };
  }

  return sendTelegramMessage(env, text, { alertType: type, refFolio: folio });
}

export async function buildPeriodSummaryText(env, { period = 'today' } = {}) {
  const cfg = await getRawConfigMap(env);
  const rate = Number(cfg.usd_mxn_rate || 20);
  const ivaRate = Number(cfg.iva_rate || 0.16);
  const resicoRate = Number(cfg.resico_rate || 0.01);
  const startMs = period === 'month' ? getMxMonthStartMs() : getMxDateStartMs();
  const label = period === 'month' ? 'Mes en curso' : `Hoy (${getMxTodayIso()})`;

  const sales = await env.DB.prepare(
    `SELECT
       COUNT(*) AS paid_count,
       COALESCE(SUM(amount_usd), 0) AS gross_usd,
       SUM(CASE WHEN plan = '5' THEN 1 ELSE 0 END) AS count_5,
       SUM(CASE WHEN plan = '15' THEN 1 ELSE 0 END) AS count_15
     FROM folios_ledger
     WHERE payment_status = 'paid' AND is_test = 0 AND COALESCE(paid_at, created_at) >= ?`
  ).bind(startMs).first();

  const freeRow = await env.DB.prepare(
    `SELECT COUNT(*) AS free_count
     FROM folios_ledger
     WHERE plan = 'free' AND is_test = 0 AND created_at >= ?`
  ).bind(startMs).first();

  const activeDrafts = await env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM drafts_temp WHERE expires_at > ?'
  ).bind(Date.now()).first();

  const errs = await env.DB.prepare(
    `SELECT COUNT(*) AS cnt FROM event_logs WHERE level = 'error' AND is_test = 0 AND created_at >= ?`
  ).bind(startMs).first();

  const grossUsd = Number(sales?.gross_usd || 0);
  const grossMxn = grossUsd * rate;
  const subtotalMxn = grossMxn / (1 + ivaRate);
  const ivaMxn = grossMxn - subtotalMxn;
  const resicoMxn = subtotalMxn * resicoRate;
  const netMxn = grossMxn - ivaMxn - resicoMxn;

  return (
    `<b>Resumen Rutas Viajantes — ${escapeTgHtml(label)}</b>\n\n` +
    `Pagos confirmados: <b>${Number(sales?.paid_count || 0)}</b> (Plan 5: ${Number(sales?.count_5 || 0)} · Kit 15: ${Number(sales?.count_15 || 0)})\n` +
    `Borradores gratis: <b>${Number(freeRow?.free_count || 0)}</b>\n` +
    `Borradores activos (72h): <b>${Number(activeDrafts?.cnt || 0)}</b>\n` +
    `Errores registrados: <b>${Number(errs?.cnt || 0)}</b>\n\n` +
    `Ingresos brutos: <b>$${grossUsd.toFixed(2)} USD</b> ($${grossMxn.toFixed(2)} MXN)\n` +
    `IVA desglosado est.: $${ivaMxn.toFixed(2)} MXN\n` +
    `RESICO est.: $${resicoMxn.toFixed(2)} MXN\n` +
    `Neto estimado: <b>$${netMxn.toFixed(2)} MXN</b>`
  );
}

export async function maybeSendScheduledTelegramSummary(env) {
  const now = new Date();
  if (now.getUTCHours() !== 15) return; // 15:00 UTC = 09:00 CST México
  const todayIso = getMxTodayIso(now);
  const cfg = await getRawConfigMap(env);
  if (cfg.telegram_enabled !== '1') return;
  if (cfg.telegram_last_daily_summary === todayIso) return;

  const text = await buildPeriodSummaryText(env, { period: 'today' });
  const res = await sendTelegramMessage(env, text, { alertType: 'daily_summary' });
  if (res.ok) {
    await env.DB.prepare(
      "INSERT INTO app_config (key, value) VALUES ('telegram_last_daily_summary', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    ).bind(todayIso).run();
  }
}

export async function handleTelegramWebhook({ request, env, isValidFolioCode, logEvent }) {
  if (!env.TELEGRAM_WEBHOOK_SECRET || !env.TELEGRAM_CHAT_ID) {
    return new Response(JSON.stringify({ ok: false, error: 'Telegram secrets no configurados.' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  const secretHeader = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
  if (!constantTimeEqual(secretHeader, env.TELEGRAM_WEBHOOK_SECRET)) {
    return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  let update;
  try {
    update = await request.json();
  } catch {
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }

  const msg = update?.message;
  const chatId = msg?.chat?.id !== undefined ? String(msg.chat.id) : '';
  const rawText = typeof msg?.text === 'string' ? msg.text.trim() : '';

  if (!chatId || !constantTimeEqual(chatId, String(env.TELEGRAM_CHAT_ID))) {
    await logEvent(env, {
      type: 'telegram_unauthorized_chat',
      level: 'warn',
      message: `Intento ignorado desde chat_id ${chatId || 'desconocido'}`
    });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }

  if (!rawText) return new Response(JSON.stringify({ ok: true }), { status: 200 });

  const parts = rawText.split(/\s+/);
  const cmd = parts[0].toLowerCase().split('@')[0];
  let reply = '';

  if (cmd === '/start' || cmd === '/ayuda' || cmd === '/help') {
    reply =
      `<b>Comandos disponibles</b>\n` +
      `/resumen o /hoy — Ventas y actividad del día\n` +
      `/mes — Finanzas acumuladas del mes (IVA/RESICO)\n` +
      `/folio RV-XXXX — Estado del folio (sin PII)\n` +
      `/errores — Últimos 5 errores/alertas\n` +
      `/precios — Precios actuales y modo Stage\n` +
      `/precio 5 7 — Cambia precio de plan 5 o 15 USD\n` +
      `/stage on | off — Activa o desactiva modo Stage\n` +
      `/borrar RV-XXXX — Elimina drafts_temp del folio\n` +
      `/alertas — Ver interruptores de notificación`;
  } else if (cmd === '/resumen' || cmd === '/hoy') {
    reply = await buildPeriodSummaryText(env, { period: 'today' });
  } else if (cmd === '/mes') {
    reply = await buildPeriodSummaryText(env, { period: 'month' });
  } else if (cmd === '/folio') {
    const code = (parts[1] || '').toUpperCase().trim();
    if (!isValidFolioCode(code)) {
      reply = 'Uso: <code>/folio RV-XXXXXXXX</code>';
    } else {
      const ledger = await env.DB.prepare(
        'SELECT folio, plan, amount_usd, provider, payment_status, lang, airport_iata, is_test, created_at, paid_at, deleted_at FROM folios_ledger WHERE folio = ?'
      ).bind(code).first();
      if (!ledger) {
        reply = `Folio <code>${escapeTgHtml(code)}</code> no encontrado.`;
      } else {
        const draft = await env.DB.prepare('SELECT expires_at FROM drafts_temp WHERE folio = ?').bind(code).first();
        const draftState = draft
          ? (draft.expires_at > Date.now() ? `Activo (~${Math.max(1, Math.ceil((draft.expires_at - Date.now()) / 3600000))} h)` : 'Expirado')
          : 'Sin borrador (purgado/eliminado)';
        reply =
          `<b>Folio <code>${escapeTgHtml(ledger.folio)}</code></b>${ledger.is_test ? ' [TEST]' : ''}\n` +
          `Plan: <b>${escapeTgHtml(ledger.plan)}</b> ($${escapeTgHtml(ledger.amount_usd)} USD)\n` +
          `Estado: <b>${escapeTgHtml(ledger.payment_status)}</b> (${escapeTgHtml(ledger.provider)})\n` +
          `Idioma: ${escapeTgHtml(ledger.lang.toUpperCase())} · IATA: ${escapeTgHtml(ledger.airport_iata || '—')}\n` +
          `Borrador: ${escapeTgHtml(draftState)}`;
      }
    }
  } else if (cmd === '/errores') {
    const { results } = await env.DB.prepare(
      "SELECT folio, event_type, level, message, created_at FROM event_logs WHERE level IN ('error', 'warn') ORDER BY created_at DESC LIMIT 5"
    ).all();
    if (!results || !results.length) {
      reply = 'Sin errores ni advertencias recientes.';
    } else {
      reply = '<b>Últimas alertas:</b>\n\n' + results.map(r => {
        const dt = new Date(r.created_at - MX_OFFSET_MS).toISOString().replace('T', ' ').slice(0, 16);
        return `• [${escapeTgHtml(r.level.toUpperCase())}] ${dt}\n  <code>${escapeTgHtml(r.event_type)}</code>${r.folio ? ` (${escapeTgHtml(r.folio)})` : ''}\n  ${escapeTgHtml((r.message || '').slice(0, 160))}`;
      }).join('\n\n');
    }
  } else if (cmd === '/precios') {
    const cfg = await getRawConfigMap(env);
    reply =
      `<b>Configuración actual</b>\n` +
      `Plan 5: <b>$${escapeTgHtml(cfg.price_5_usd || '5')} USD</b>\n` +
      `Kit 15: <b>$${escapeTgHtml(cfg.price_15_usd || '15')} USD</b>\n` +
      `Stage Mode: <b>${cfg.stage_mode === '1' ? 'ON' : 'OFF'}</b>\n` +
      `Max ediciones: <b>${escapeTgHtml(cfg.max_edits || '5')}</b>\n` +
      `Tipo cambio: <b>$${escapeTgHtml(cfg.usd_mxn_rate || '20.0')} MXN</b>`;
  } else if (cmd === '/precio') {
    const plan = parts[1];
    const amount = Number(parts[2]);
    if ((plan !== '5' && plan !== '15') || !Number.isFinite(amount) || amount < 1 || amount > 500) {
      reply = 'Uso: <code>/precio 5 7</code> o <code>/precio 15 19</code> (valores entre 1 y 500 USD).';
    } else {
      const key = plan === '5' ? 'price_5_usd' : 'price_15_usd';
      await env.DB.prepare(
        'INSERT INTO app_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      ).bind(key, String(Math.round(amount * 100) / 100)).run();
      await logEvent(env, { type: 'telegram_price_change', level: 'info', message: `${key} actualizado a ${amount} USD` });
      reply = `Listo: plan <b>${plan}</b> actualizado a <b>$${amount} USD</b>.`;
    }
  } else if (cmd === '/stage') {
    const mode = (parts[1] || '').toLowerCase();
    if (mode !== 'on' && mode !== 'off') {
      reply = 'Uso: <code>/stage on</code> o <code>/stage off</code>';
    } else {
      await env.DB.prepare(
        "INSERT INTO app_config (key, value) VALUES ('stage_mode', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      ).bind(mode === 'on' ? '1' : '0').run();
      reply = `Modo Stage actualizado a <b>${mode.toUpperCase()}</b>.`;
    }
  } else if (cmd === '/borrar') {
    const code = (parts[1] || '').toUpperCase().trim();
    if (!isValidFolioCode(code)) {
      reply = 'Uso: <code>/borrar RV-XXXXXXXX</code>';
    } else {
      const now = Date.now();
      await env.DB.batch([
        env.DB.prepare('DELETE FROM drafts_temp WHERE folio = ?').bind(code),
        env.DB.prepare(
          "UPDATE folios_ledger SET payment_status = CASE WHEN payment_status = 'paid' THEN 'paid' ELSE 'deleted' END, deleted_at = COALESCE(deleted_at, ?) WHERE folio = ?"
        ).bind(now, code)
      ]);
      await logEvent(env, { folio: code, type: 'folio_deleted', level: 'info', message: 'Datos eliminados vía Bot de Telegram.' });
      reply = `Datos personales del folio <code>${escapeTgHtml(code)}</code> eliminados.`;
    }
  } else if (cmd === '/alertas') {
    const cfg = await getRawConfigMap(env);
    const f = k => (cfg[k] === '1' ? 'ON' : 'OFF');
    reply =
      `<b>Alertas Telegram</b>\n` +
      `General: <b>${f('telegram_enabled')}</b>\n` +
      `Pagos confirmados: <b>${f('telegram_notify_paid')}</b>\n` +
      `Errores: <b>${f('telegram_notify_error')}</b>\n` +
      `Borradores gratis: <b>${f('telegram_notify_free')}</b>\n` +
      `Borrado de datos: <b>${f('telegram_notify_delete')}</b>`;
  } else {
    reply = 'Comando no reconocido. Escribe <code>/ayuda</code> para ver la lista.';
  }

  await sendTelegramMessage(env, reply, { alertType: 'bot_reply', replyToChatId: chatId });
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
}