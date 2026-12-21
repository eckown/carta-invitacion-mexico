import airportsData from './aeropuertos.json';

const ALLOWED_PLANS = {
  free: 0,
  '5': 5,
  '15': 15
};
const ALLOWED_RELATIONS = new Set(['amistad', 'pareja', 'familiar', 'negocios']);
const ALLOWED_EXPENSES = new Set(['guest', 'host', 'shared']);
const ALLOWED_LANGS = new Set(['es', 'en']);
const ALLOWED_PAPER_SIZES = new Set(['letter', 'a4']);
const VALID_IATAS = new Set(airportsData.map(a => a.iata).filter(Boolean));
const TTL_MS = 72 * 3600 * 1000;

const STATIC_PDFS = {
  checklist: 'https://rutasviajantes.com/apps/carta-invitacion-mexico/docs/checklist.pdf',
  basesLegales: 'https://rutasviajantes.com/apps/carta-invitacion-mexico/docs/bases_legales.pdf',
  guiaBreve: 'https://rutasviajantes.com/apps/carta-invitacion-mexico/docs/guia_breve.pdf'
};

function buildStaticDocsHtml(plan, role, lang = 'es') {
  const isEn = lang === 'en';
  const items = [
    `<li><a href="${escapeHtml(STATIC_PDFS.checklist)}">${isEn ? 'Supporting Documents Checklist (PDF)' : 'Checklist de anexos recomendados (PDF)'}</a></li>`
  ];

  if (plan === '5' || plan === '15') {
    items.push(
      `<li><a href="${escapeHtml(STATIC_PDFS.basesLegales)}">${isEn ? 'Legal Framework & INM Basis (PDF)' : 'Bases legales y fundamentos INM (PDF)'}</a></li>`
    );
  }

  if (plan === '15') {
    items.push(
      `<li><a href="${escapeHtml(STATIC_PDFS.guiaBreve)}">${isEn ? 'Immigration FAQ Quick Guide (PDF)' : 'Guía breve de preguntas frecuentes migratorias (PDF)'}</a></li>`
    );
  }

  const title = role === 'host'
    ? (isEn ? 'Supporting documents for you (Host):' : 'Documentos de apoyo para ti (Anfitrión):')
    : (isEn ? 'Supporting documents for your trip (Guest):' : 'Documentos de apoyo para tu viaje (Invitado):');

  return `
    <p style="margin:16px 0 8px;"><strong>${title}</strong></p>
    <ul style="margin:0 0 16px;padding-left:18px;">${items.join('')}</ul>
  `;
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS
    }
  });
}

function generateFolio() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < bytes.length; i++) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return 'RV-' + code;
}

const DEFAULT_CONFIG = {
  price_5_usd: 5,
  price_15_usd: 15,
  stage_mode: false,
  usd_mxn_rate: 20.0,
  iva_rate: 0.16,
  resico_rate: 0.01,
  max_edits: 5
};

async function getAppConfig(env) {
  const cfg = { ...DEFAULT_CONFIG };
  try {
    const { results } = await env.DB.prepare('SELECT key, value FROM app_config').all();
    for (const row of results || []) {
      if (row.key === 'stage_mode') cfg.stage_mode = row.value === '1';
      else if (row.key in cfg) {
        const n = Number(row.value);
        if (Number.isFinite(n)) cfg[row.key] = n;
      }
    }
  } catch {
    // Si falla lectura, usa valores por defecto sin tirar el Worker
  }
  return cfg;
}

async function verifyStripeSignature(payload, sigHeader, secret) {
  if (!payload || !sigHeader || !secret) return false;
  const parts = sigHeader.split(',');
  let timestamp = '';
  const signatures = [];
  for (const part of parts) {
    const [k, v] = part.trim().split('=');
    if (k === 't') timestamp = v;
    if (k === 'v1' && v) signatures.push(v);
  }
  if (!timestamp || signatures.length === 0) return false;

  // Rechaza webhooks con más de 5 minutos de antigüedad
  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isFinite(age) || age > 300) return false;

  const signedPayload = `${timestamp}.${payload}`;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(signedPayload));
  const expected = [...new Uint8Array(sigBuf)]
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');

  return signatures.some(sig => {
    if (sig.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < sig.length; i++) {
      diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
    }
    return diff === 0;
  });
}

function getReturnBase(url, lang) {
  const base = `${url.origin}/apps/carta-invitacion-mexico`;
  return lang === 'en' ? `${base}/en/` : `${base}/`;
}

function isAdminAuthorized(request, env) {
  if (!env.ADMIN_SECRET) return false;
  const auth = request.headers.get('Authorization') || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const headerKey = (request.headers.get('X-Admin-Key') || '').trim();
  const provided = bearer || headerKey;
  if (!provided || provided.length !== env.ADMIN_SECRET.length) return false;
  // Comparación en tiempo constante simple
  let diff = 0;
  for (let i = 0; i < provided.length; i++) {
    diff |= provided.charCodeAt(i) ^ env.ADMIN_SECRET.charCodeAt(i);
  }
  return diff === 0;
}

async function logEvent(env, { folio = null, type, level = 'info', message, isTest = 0 }) {
  try {
    await env.DB.prepare(
      'INSERT INTO event_logs (folio, event_type, level, message, is_test, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(folio, type, level, String(message).slice(0, 500), isTest ? 1 : 0, Date.now()).run();
  } catch {
    // No bloquear el flujo principal por un error de log
  }
}

function normalizeIdentity(val) {
  return String(val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function cleanText(val, maxLen) {
  if (typeof val !== 'string') return '';
  return val.replace(/[<>`{}]/g, '').trim().slice(0, maxLen);
}

function cleanId(val, maxLen) {
  if (typeof val !== 'string') return '';
  return val.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, maxLen);
}

function cleanPhone(val, maxLen = 22) {
  if (typeof val !== 'string') return '';
  return val.replace(/[^0-9+\-\s()]/g, '').trim().slice(0, maxLen);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isValidEmail(email) {
  return typeof email === 'string' && email.length <= 100 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function isValidIsoDate(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return false;
  const d = new Date(iso + 'T00:00:00Z');
  if (isNaN(d.getTime())) return false;
  return d.toISOString().slice(0, 10) === iso;
}

function isValidFolioCode(code) {
  return /^RV-[A-Z2-9]{6,10}$/.test(code || '');
}

function sanitizeFields(f, plan, fallbackAirportIata = null) {
  const dateIn = String(f.dateIn || '');
  const dateOut = String(f.dateOut || '');
  if (dateIn && !isValidIsoDate(dateIn)) return { error: 'Fecha de llegada inválida.' };
  if (dateOut && !isValidIsoDate(dateOut)) return { error: 'Fecha de salida inválida.' };

  const rawIata = String(f.airportIata || fallbackAirportIata || '').toUpperCase().trim();
  const airportIata = VALID_IATAS.has(rawIata) ? rawIata : null;
  const rawPaper = String(f.paperSize || 'letter').toLowerCase().trim();
  const paperSize = plan !== 'free' && ALLOWED_PAPER_SIZES.has(rawPaper) ? rawPaper : 'letter';

  return {
    airportIata,
    data: {
      hostName: cleanText(f.hostName, 80),
      hostNat: cleanText(f.hostNat, 40),
      hostIdType: cleanText(f.hostIdType, 50),
      hostIdNum: cleanId(f.hostIdNum, 30),
      hostJob: cleanText(f.hostJob, 60),
      hostAddress: cleanText(f.hostAddress, 200),
      hostPhone: cleanPhone(f.hostPhone, 22),
      guestName: cleanText(f.guestName, 80),
      guestNat: cleanText(f.guestNat, 40),
      guestPassport: cleanId(f.guestPassport, 25),
      guestDob: isValidIsoDate(f.guestDob) ? f.guestDob : '',
      relationType: ALLOWED_RELATIONS.has(f.relationType) ? f.relationType : 'amistad',
      relation: cleanText(f.relation, 120),
      airportIata,
      airportCustom: cleanText(f.airportCustom, 100),
      dateIn,
      dateOut,
      purpose: cleanText(f.purpose, 120),
      expenses: ALLOWED_EXPENSES.has(f.expenses) ? f.expenses : 'guest',
      issueCity: cleanText(f.issueCity, 60),
      paperSize
    }
  };
}

function toGCalDate(dateObj) {
  return dateObj.toISOString().slice(0, 10).replace(/-/g, '');
}

function buildCalendarLinks(payload, lang, folio) {
  const links = { before48h: null, departure: null };
  if (isValidIsoDate(payload.dateIn)) {
    const start = new Date(payload.dateIn + 'T00:00:00Z');
    start.setUTCDate(start.getUTCDate() - 2);
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 1);
    const title = lang === 'en'
      ? `Prep Mexico Invitation Letter (${folio})`
      : `Revisar carta de invitación México (${folio})`;
    const details = lang === 'en'
      ? `Check printed letter, host ID copy, return ticket and pocket card before flying. Host: ${payload.hostName || ''} (${payload.hostPhone || ''}).`
      : `Verifica carta firmada, copia de ID del anfitrión, boleto de regreso y tarjeta de bolsillo. Anfitrión: ${payload.hostName || ''} (${payload.hostPhone || ''}).`;
    links.before48h = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${toGCalDate(start)}/${toGCalDate(end)}&details=${encodeURIComponent(details)}`;
  }
  if (isValidIsoDate(payload.dateOut)) {
    const start = new Date(payload.dateOut + 'T00:00:00Z');
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 1);
    const title = lang === 'en'
      ? `Departure from Mexico (${folio})`
      : `Salida de México (${folio})`;
    const details = lang === 'en'
      ? `Scheduled departure date stated in invitation letter ${folio}.`
      : `Fecha de salida declarada en la carta de invitación ${folio}.`;
    links.departure = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${toGCalDate(start)}/${toGCalDate(end)}&details=${encodeURIComponent(details)}`;
  }
  return links;
}

async function getEditsUsed(env, folio) {
  try {
    const row = await env.DB.prepare(
      "SELECT COUNT(*) AS cnt FROM event_logs WHERE folio = ? AND event_type = 'folio_edited'"
    ).bind(folio).first();
    return Number(row?.cnt || 0);
  } catch {
    return 0;
  }
}

async function sendDifferentiatedEmails(env, url, { folio, plan, lang, isTest = 0 }) {
  if (!env.RESEND_API_KEY) {
    await logEvent(env, {
      folio,
      type: 'email_skipped',
      level: 'info',
      message: 'RESEND_API_KEY no configurada; correos diferenciados pendientes.',
      isTest
    });
    return;
  }

  const draft = await env.DB.prepare(
    'SELECT payload_json, host_email, guest_email FROM drafts_temp WHERE folio = ?'
  ).bind(folio).first();
  if (!draft) return;

  const payload = JSON.parse(draft.payload_json || '{}');
  const baseUrl = getReturnBase(url, lang);
  const editUrl = `${baseUrl}?folio=${encodeURIComponent(folio)}&accion=editar`;
  const deleteUrl = `${baseUrl}?folio=${encodeURIComponent(folio)}&accion=eliminar`;
  const cal = buildCalendarLinks(payload, lang, folio);
  const fromEmail = env.EMAIL_FROM || 'Rutas Viajantes <rutasviajantes@owenmarin.com>';  const isEn = lang === 'en';
  const isFullKit = plan === '15';

  const remindersHtml = (isFullKit && (cal.before48h || cal.departure))
    ? `<p style="margin:16px 0 8px;"><strong>${isEn ? 'Reminders (add to calendar):' : 'Recordatorios (agrega a tu calendario):'}</strong></p>
       <ul style="margin:0 0 16px;padding-left:18px;">
         ${cal.before48h ? `<li><a href="${escapeHtml(cal.before48h)}">${isEn ? '48 hours before arrival' : '48 horas antes del vuelo'}</a></li>` : ''}
         ${cal.departure ? `<li><a href="${escapeHtml(cal.departure)}">${isEn ? 'Scheduled departure date' : 'Fecha de salida programada'}</a></li>` : ''}
       </ul>`
    : '';

  const actionsHtml = `
    <p style="margin:20px 0;">
      ${isFullKit ? `<a href="${escapeHtml(editUrl)}" style="display:inline-block;padding:10px 16px;background:#0f766e;color:#fff;text-decoration:none;border-radius:6px;margin-right:8px;">${isEn ? 'Edit folio (72 h)' : 'Editar folio (72 h)'}</a>` : ''}
      <a href="${escapeHtml(deleteUrl)}" style="display:inline-block;padding:10px 16px;background:#dc2626;color:#fff;text-decoration:none;border-radius:6px;">${isEn ? 'Delete my data now' : 'Eliminar mis datos ahora'}</a>
    </p>`;

  const hostDocsHtml = buildStaticDocsHtml(plan, 'host', lang);
  const guestDocsHtml = buildStaticDocsHtml(plan, 'guest', lang);

  const hostHtml = isEn
    ? `<h2>Your invitation letter folio is ready (${escapeHtml(folio)})</h2>
       <p>Hello <strong>${escapeHtml(payload.hostName || 'Host')}</strong>,</p>
       <p>Remember to sign the PDF letter and share a copy of your ID and proof of address with <strong>${escapeHtml(payload.guestName || 'your guest')}</strong>.</p>
       <p><strong>Dates:</strong> ${escapeHtml(payload.dateIn || '—')} to ${escapeHtml(payload.dateOut || '—')} · <strong>Paper:</strong> ${escapeHtml((payload.paperSize || 'letter').toUpperCase())}</p>
       ${hostDocsHtml}${remindersHtml}${actionsHtml}
       <p style="font-size:12px;color:#64748b;">Data is automatically purged 72 hours after creation.</p>`
    : `<h2>Tu folio de carta de invitación está listo (${escapeHtml(folio)})</h2>
       <p>Hola <strong>${escapeHtml(payload.hostName || 'Anfitrión')}</strong>,</p>
       <p>Recuerda firmar la carta en PDF y enviar a <strong>${escapeHtml(payload.guestName || 'tu invitado')}</strong> copia de tu identificación y comprobante de domicilio.</p>
       <p><strong>Fechas:</strong> ${escapeHtml(payload.dateIn || '—')} al ${escapeHtml(payload.dateOut || '—')} · <strong>Papel:</strong> ${escapeHtml((payload.paperSize || 'letter').toUpperCase())}</p>
       ${hostDocsHtml}${remindersHtml}${actionsHtml}
       <p style="font-size:12px;color:#64748b;">Los datos se eliminan automáticamente a las 72 horas.</p>`;

  const guestHtml = isEn
    ? `<h2>Your travel summary for Mexico (${escapeHtml(folio)})</h2>
       <p>Hello <strong>${escapeHtml(payload.guestName || 'Traveler')}</strong>,</p>
       <p>Your host <strong>${escapeHtml(payload.hostName || 'Host')}</strong> (${escapeHtml(payload.hostPhone || '—')}) has prepared your invitation letter details for entry into Mexico.</p>
       <p><strong>Address:</strong> ${escapeHtml(payload.hostAddress || '—')}<br>
          <strong>Stay:</strong> ${escapeHtml(payload.dateIn || '—')} to ${escapeHtml(payload.dateOut || '—')}<br>
          <strong>Purpose:</strong> ${escapeHtml(payload.purpose || '—')}</p>
       ${isFullKit ? '<p>Your Full Kit includes the English reference copy, immigration FAQ guide, and the mobile Pocket Card.</p>' : ''}
       ${guestDocsHtml}${remindersHtml}${actionsHtml}
       <p style="font-size:12px;color:#64748b;">Data is automatically purged 72 hours after creation.</p>`
    : `<h2>Tu resumen para viajar a México (${escapeHtml(folio)})</h2>
       <p>Hola <strong>${escapeHtml(payload.guestName || 'Viajero')}</strong>,</p>
       <p>Tu anfitrión <strong>${escapeHtml(payload.hostName || 'Anfitrión')}</strong> (${escapeHtml(payload.hostPhone || '—')}) preparó los datos de tu carta de invitación para tu ingreso a México.</p>
       <p><strong>Domicilio:</strong> ${escapeHtml(payload.hostAddress || '—')}<br>
          <strong>Estancia:</strong> ${escapeHtml(payload.dateIn || '—')} al ${escapeHtml(payload.dateOut || '—')}<br>
          <strong>Motivo:</strong> ${escapeHtml(payload.purpose || '—')}</p>
       ${isFullKit ? '<p>Tu Kit Completo incluye la copia espejo en inglés, la guía breve de preguntas frecuentes y la Tarjeta de bolsillo para tu celular.</p>' : ''}
       ${guestDocsHtml}${remindersHtml}${actionsHtml}
       <p style="font-size:12px;color:#64748b;">Los datos se eliminan automáticamente a las 72 horas.</p>`;

  const sendOne = async (to, subject, html) => {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ from: fromEmail, to: [to], subject, html })
    });
    if (!res.ok) {
      const txt = await res.text();
      await logEvent(env, { folio, type: 'email_error', level: 'error', message: `Resend ${res.status}: ${txt.slice(0, 300)}`, isTest });
    }
  };

  try {
    const tasks = [];
    if (draft.host_email) {
      tasks.push(sendOne(
        draft.host_email,
        isEn ? `[${folio}] Host instructions — Mexico Invitation Letter` : `[${folio}] Instrucciones para el anfitrión — Carta de Invitación`,
        hostHtml
      ));
    }
    if (draft.guest_email) {
      tasks.push(sendOne(
        draft.guest_email,
        isEn ? `[${folio}] Your Mexico trip summary & reminders` : `[${folio}] Tu resumen de viaje y recordatorios para México`,
        guestHtml
      ));
    }
    await Promise.all(tasks);
  } catch (err) {
    await logEvent(env, { folio, type: 'email_error', level: 'error', message: String(err?.message || err), isTest });
  }
}

async function purgeExpired(env) {
  const now = Date.now();
  await env.DB.prepare('DELETE FROM drafts_temp WHERE expires_at <= ?').bind(now).run();
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const BASE_PATH = '/apps/carta-invitacion-mexico';
    const isUnderBase = url.pathname === BASE_PATH || url.pathname.startsWith(BASE_PATH + '/');

    // Redirige /apps/carta-invitacion-mexico -> /apps/carta-invitacion-mexico/ (para que ./en/ y ./logo.svg resuelvan bien)
    if (url.pathname === BASE_PATH) {
      return Response.redirect(url.origin + BASE_PATH + '/' + url.search, 301);
    }

    const path = isUnderBase
      ? (url.pathname.slice(BASE_PATH.length) || '/')
      : url.pathname;

    // 1. Catálogo de aeropuertos (validado desde src/aeropuertos.json)
    if (path === '/api/aeropuertos' && request.method === 'GET') {
      return jsonResponse({ ok: true, airports: airportsData });
    }

    // 2. Crear borrador y folio único (gratis o previo a pago)
    if (path === '/api/folio' && request.method === 'POST') {
      let body;
      try {
        const raw = await request.text();
        if (raw.length > 25000) return jsonResponse({ ok: false, error: 'Payload demasiado grande.' }, 413);
        body = JSON.parse(raw);
      } catch {
        return jsonResponse({ ok: false, error: 'JSON inválido.' }, 400);
      }

      if (!body || typeof body !== 'object') {
        return jsonResponse({ ok: false, error: 'Cuerpo de solicitud inválido.' }, 400);
      }

      // Validación anti-bots con Cloudflare Turnstile
      if (env.TURNSTILE_SECRET) {
        const token = String(body.turnstileToken || '');
        if (!token) {
          return jsonResponse({ ok: false, error: 'Por favor completa la verificación de seguridad.' }, 400);
        }
        const verifyRes = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            secret: env.TURNSTILE_SECRET,
            response: token,
            remoteip: request.headers.get('CF-Connecting-IP') || ''
          })
        });
        const verifyData = await verifyRes.json();
        if (!verifyData.success) {
          return jsonResponse({ ok: false, error: 'Verificación anti-bot inválida. Intenta de nuevo.' }, 403);
        }
      }

      const plan = String(body.plan || 'free');
      if (!(plan in ALLOWED_PLANS)) {
        return jsonResponse({ ok: false, error: 'Plan no válido.' }, 400);
      }

      const hostEmail = String(body.hostEmail || '').trim().toLowerCase();
      const guestEmail = body.guestEmail ? String(body.guestEmail).trim().toLowerCase() : '';
      if (!isValidEmail(hostEmail)) {
        return jsonResponse({ ok: false, error: 'Correo de anfitrión inválido.' }, 400);
      }
      if (plan !== 'free' && !isValidEmail(guestEmail)) {
        return jsonResponse({ ok: false, error: 'Correo de invitado inválido.' }, 400);
      }
      if (guestEmail && !isValidEmail(guestEmail)) {
        return jsonResponse({ ok: false, error: 'Formato de correo de invitado inválido.' }, 400);
      }

      const lang = ALLOWED_LANGS.has(body.lang) ? body.lang : 'es';
      const cleaned = sanitizeFields(body.fields || {}, plan, body.airportIata);
      if (cleaned.error) {
        return jsonResponse({ ok: false, error: cleaned.error }, 400);
      }

      const now = Date.now();
      const expiresAt = now + TTL_MS;
      const cfg = await getAppConfig(env);
      const amountUsd = plan === '5' ? cfg.price_5_usd : (plan === '15' ? cfg.price_15_usd : 0);
      const isTest = isAdminAuthorized(request, env) && body.isTest === true ? 1 : 0;

      // Inserta en ambas tablas con reintento automático si hubiera colisión de folio
      for (let attempt = 0; attempt < 5; attempt++) {
        const folio = generateFolio();
        try {
          await env.DB.batch([
            env.DB.prepare(
              'INSERT INTO folios_ledger (folio, plan, amount_usd, provider, payment_status, lang, airport_iata, is_test, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
            ).bind(folio, plan, amountUsd, 'none', 'draft', lang, cleaned.airportIata, isTest, now),
            env.DB.prepare(
              'INSERT INTO drafts_temp (folio, payload_json, host_email, guest_email, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)'
            ).bind(folio, JSON.stringify(cleaned.data), hostEmail, guestEmail || null, expiresAt, now)
          ]);
          return jsonResponse({ ok: true, folio, expiresAt, plan, amountUsd }, 201);
        } catch (err) {
          if (attempt === 4) {
            return jsonResponse({ ok: false, error: 'No se pudo generar un folio único. Intenta de nuevo.' }, 500);
          }
        }
      }
    }

    // 3. Consultar estado de un folio (sin exponer datos personales)
    if (path.startsWith('/api/folio/') && request.method === 'GET') {
      const code = path.replace('/api/folio/', '').trim().toUpperCase();
      if (!isValidFolioCode(code)) {
        return jsonResponse({ ok: false, error: 'Formato de folio inválido.' }, 400);
      }

      const ledger = await env.DB.prepare(
        'SELECT folio, plan, payment_status, lang, created_at, deleted_at FROM folios_ledger WHERE folio = ?'
      ).bind(code).first();

      if (!ledger) {
        return jsonResponse({ ok: false, error: 'Folio no encontrado.' }, 404);
      }

      const draft = await env.DB.prepare(
        'SELECT expires_at FROM drafts_temp WHERE folio = ?'
      ).bind(code).first();

      const active = !!draft && draft.expires_at > Date.now();
      const canEdit = ledger.plan === '15' && ledger.payment_status === 'paid' && active;
      let editsLeft = 0;
      if (canEdit) {
        const cfg = await getAppConfig(env);
        const used = await getEditsUsed(env, code);
        editsLeft = Math.max(0, cfg.max_edits - used);
      }

      return jsonResponse({
        ok: true,
        folio: ledger.folio,
        plan: ledger.plan,
        status: ledger.payment_status,
        active,
        canEdit,
        editsLeft,
        expiresAt: draft ? draft.expires_at : null
      });
    }

    // 3B. Editar folio por 72 h (solo plan 15 pagado; bloquea únicamente cambio de guestName)
    if (path.startsWith('/api/folio/') && request.method === 'PUT') {
      const code = path.replace('/api/folio/', '').trim().toUpperCase();
      if (!isValidFolioCode(code)) {
        return jsonResponse({ ok: false, error: 'Formato de folio inválido.' }, 400);
      }

      let body;
      try {
        const raw = await request.text();
        if (raw.length > 25000) return jsonResponse({ ok: false, error: 'Payload demasiado grande.' }, 413);
        body = JSON.parse(raw);
      } catch {
        return jsonResponse({ ok: false, error: 'JSON inválido.' }, 400);
      }

      const ledger = await env.DB.prepare(
        'SELECT folio, plan, payment_status, lang, is_test, identity_lock_name FROM folios_ledger WHERE folio = ?'
      ).bind(code).first();

      if (!ledger) {
        return jsonResponse({ ok: false, error: 'Folio no encontrado.' }, 404);
      }
      if (ledger.plan !== '15' || ledger.payment_status !== 'paid') {
        return jsonResponse({ ok: false, error: 'La edición por 72 h está disponible únicamente para el Kit Completo ($15 USD) pagado.' }, 403);
      }

      const draft = await env.DB.prepare(
        'SELECT payload_json, expires_at FROM drafts_temp WHERE folio = ?'
      ).bind(code).first();

      if (!draft || draft.expires_at <= Date.now()) {
        return jsonResponse({ ok: false, error: 'El folio expiró o fue eliminado.' }, 410);
      }

      const cfg = await getAppConfig(env);
      const used = await getEditsUsed(env, code);
      if (used >= cfg.max_edits) {
        return jsonResponse({ ok: false, error: `Se alcanzó el límite de ${cfg.max_edits} ediciones para este folio.` }, 429);
      }

      const prevPayload = JSON.parse(draft.payload_json || '{}');
      const cleaned = sanitizeFields(body.fields || {}, '15', body.airportIata || prevPayload.airportIata);
      if (cleaned.error) {
        return jsonResponse({ ok: false, error: cleaned.error }, 400);
      }

      // Candado de identidad: bloquea únicamente el cambio de nombre completo del invitado
      const lockedName = ledger.identity_lock_name || normalizeIdentity(prevPayload.guestName);
      if (lockedName && normalizeIdentity(cleaned.data.guestName) !== lockedName) {
        return jsonResponse({
          ok: false,
          error: 'No se puede cambiar el nombre de la persona invitada. Para otro viajero, genera una nueva carta.'
        }, 403);
      }

      await env.DB.batch([
        env.DB.prepare('UPDATE drafts_temp SET payload_json = ? WHERE folio = ?')
          .bind(JSON.stringify(cleaned.data), code),
        env.DB.prepare('UPDATE folios_ledger SET airport_iata = ? WHERE folio = ?')
          .bind(cleaned.airportIata, code)
      ]);

      await logEvent(env, {
        folio: code,
        type: 'folio_edited',
        level: 'info',
        message: `Edición #${used + 1} de datos del folio (${cleaned.data.paperSize})`,
        isTest: ledger.is_test
      });

      return jsonResponse({
        ok: true,
        folio: code,
        updated: true,
        paperSize: cleaned.data.paperSize,
        editsLeft: Math.max(0, cfg.max_edits - (used + 1)),
        expiresAt: draft.expires_at
      });
    }

    // 4. Eliminación manual de datos (conserva 'paid' en folios_ledger para histórico contable)
    if (path.startsWith('/api/folio/') && request.method === 'DELETE') {
      const code = path.replace('/api/folio/', '').trim().toUpperCase();
      if (!isValidFolioCode(code)) {
        return jsonResponse({ ok: false, error: 'Formato de folio inválido.' }, 400);
      }

      const now = Date.now();
      await env.DB.batch([
        env.DB.prepare('DELETE FROM drafts_temp WHERE folio = ?').bind(code),
        env.DB.prepare(
          "UPDATE folios_ledger SET payment_status = CASE WHEN payment_status = 'paid' THEN 'paid' ELSE 'deleted' END, deleted_at = COALESCE(deleted_at, ?) WHERE folio = ?"
        ).bind(now, code)
      ]);

      return jsonResponse({ ok: true, deleted: true, folio: code });
    }

    // 4A. Configuración pública vigente (precios dinámicos y bandera stage)
    if (path === '/api/config' && request.method === 'GET') {
      const cfg = await getAppConfig(env);
      return jsonResponse({
        ok: true,
        prices: {
          free: 0,
          '5': cfg.price_5_usd,
          '15': cfg.price_15_usd
        },
        stageMode: cfg.stage_mode,
        maxEdits: cfg.max_edits
      });
    }

    // 4B. STAGE: Simular pago aprobado (is_test = 1, sin cobrar en Stripe)
    if (path === '/api/stage/simulate-payment' && request.method === 'POST') {
      if (!isAdminAuthorized(request, env)) {
        return jsonResponse({ ok: false, error: 'No autorizado.' }, 401);
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ ok: false, error: 'JSON inválido.' }, 400);
      }

      const code = String(body.folio || '').trim().toUpperCase();
      if (!isValidFolioCode(code)) {
        return jsonResponse({ ok: false, error: 'Formato de folio inválido.' }, 400);
      }

      const ledger = await env.DB.prepare(
        'SELECT folio, plan, amount_usd, lang FROM folios_ledger WHERE folio = ?'
      ).bind(code).first();
      if (!ledger) {
        return jsonResponse({ ok: false, error: 'Folio no encontrado.' }, 404);
      }
      if (ledger.plan === 'free') {
        return jsonResponse({ ok: false, error: 'El folio es gratuito; crea un folio de plan 5 o 15 para simular pago.' }, 400);
      }

      const draft = await env.DB.prepare(
        'SELECT payload_json, expires_at FROM drafts_temp WHERE folio = ?'
      ).bind(code).first();
      if (!draft || draft.expires_at <= Date.now()) {
        return jsonResponse({ ok: false, error: 'El borrador ya expiró o fue eliminado.' }, 410);
      }

      const payload = JSON.parse(draft.payload_json || '{}');
      const now = Date.now();
      const fakeTx = 'stage_' + now;
      const cfg = await getAppConfig(env);

      await env.DB.prepare(
        `UPDATE folios_ledger
         SET provider = 'stage',
             provider_tx_id = ?,
             payment_status = 'paid',
             paid_at = ?,
             currency_rate_mxn = ?,
             is_test = 1,
             identity_lock_name = ?,
             identity_lock_pass = ?
         WHERE folio = ?`
      ).bind(
        fakeTx,
        now,
        cfg.usd_mxn_rate,
        normalizeIdentity(payload.guestName),
        normalizeIdentity(payload.guestPassport),
        code
      ).run();

      await logEvent(env, {
        folio: code,
        type: 'stage_payment',
        level: 'info',
        message: `Pago simulado en stage (${ledger.plan} USD: ${ledger.amount_usd})`,
        isTest: 1
      });

      if (ctx?.waitUntil) {
        ctx.waitUntil(sendDifferentiatedEmails(env, url, { folio: code, plan: ledger.plan, lang: ledger.lang, isTest: 1 }));
      }

      return jsonResponse({
        ok: true,
        folio: code,
        plan: ledger.plan,
        status: 'paid',
        isTest: true,
        providerTxId: fakeTx
      });
    }

    // 4C. STAGE: Limpiar registros de prueba (no toca ventas reales)
    if (path === '/api/stage/cleanup' && request.method === 'DELETE') {
      if (!isAdminAuthorized(request, env)) {
        return jsonResponse({ ok: false, error: 'No autorizado.' }, 401);
      }
      await env.DB.batch([
        env.DB.prepare('DELETE FROM drafts_temp WHERE folio IN (SELECT folio FROM folios_ledger WHERE is_test = 1)'),
        env.DB.prepare('DELETE FROM event_logs WHERE is_test = 1'),
        env.DB.prepare('DELETE FROM folios_ledger WHERE is_test = 1')
      ]);
      return jsonResponse({ ok: true, cleaned: true });
    }

    // 4.3A. Crear sesión de Stripe Checkout (precios leídos de D1, nunca del frontend)
    if (path === '/api/checkout' && request.method === 'POST') {
      if (!env.STRIPE_SECRET_KEY) {
        return jsonResponse({ ok: false, error: 'Stripe no está configurado.' }, 500);
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ ok: false, error: 'JSON inválido.' }, 400);
      }

      const code = String(body.folio || '').trim().toUpperCase();
      if (!isValidFolioCode(code)) {
        return jsonResponse({ ok: false, error: 'Formato de folio inválido.' }, 400);
      }

      const ledger = await env.DB.prepare(
        'SELECT folio, plan, amount_usd, payment_status, lang, is_test FROM folios_ledger WHERE folio = ?'
      ).bind(code).first();
      if (!ledger) {
        return jsonResponse({ ok: false, error: 'Folio no encontrado.' }, 404);
      }
      if (ledger.plan === 'free') {
        return jsonResponse({ ok: false, error: 'Este folio es gratuito y no requiere pago.' }, 400);
      }
      if (ledger.payment_status === 'paid') {
        return jsonResponse({ ok: false, error: 'Este folio ya fue pagado.' }, 409);
      }
      if (ledger.payment_status === 'deleted') {
        return jsonResponse({ ok: false, error: 'Este folio fue eliminado. Genera uno nuevo para continuar.' }, 410);
      }

      const draft = await env.DB.prepare(
        'SELECT expires_at FROM drafts_temp WHERE folio = ?'
      ).bind(code).first();
      if (!draft || draft.expires_at <= Date.now()) {
        return jsonResponse({ ok: false, error: 'El borrador expiró o fue eliminado. Genera un folio nuevo para pagar.' }, 410);
      }

      const unitAmount = Math.round(Number(ledger.amount_usd) * 100);
      const returnBase = getReturnBase(url, ledger.lang);
      const productName = ledger.lang === 'en'
        ? `Mexico Invitation Letter (${ledger.plan === '15' ? 'Full Kit' : 'Clean Letter'})`
        : `Carta de Invitación México (${ledger.plan === '15' ? 'Kit Completo' : 'Carta Lista'})`;

      const form = new URLSearchParams({
        mode: 'payment',
        success_url: `${returnBase}?folio=${encodeURIComponent(code)}&pago=ok`,
        cancel_url: `${returnBase}?folio=${encodeURIComponent(code)}&pago=cancelado`,
        client_reference_id: code,
        'metadata[folio]': code,
        'metadata[plan]': ledger.plan,
        'line_items[0][quantity]': '1',
        'line_items[0][price_data][currency]': 'usd',
        'line_items[0][price_data][unit_amount]': String(unitAmount),
        'line_items[0][price_data][product_data][name]': productName
      });

      const stripeRes = await fetch('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: form.toString()
      });

      const session = await stripeRes.json();
      if (!stripeRes.ok || !session.url) {
        await logEvent(env, {
          folio: code,
          type: 'stripe_checkout_error',
          level: 'error',
          message: session?.error?.message || 'Error al crear sesión en Stripe',
          isTest: ledger.is_test
        });
        return jsonResponse({ ok: false, error: 'No se pudo iniciar el pago.' }, 502);
      }

      await env.DB.prepare(
        "UPDATE folios_ledger SET provider = 'stripe', provider_tx_id = ? WHERE folio = ?"
      ).bind(session.id, code).run();

      return jsonResponse({ ok: true, checkoutUrl: session.url, sessionId: session.id });
    }

    // 4.3B. Webhook oficial de Stripe (valida firma HMAC-SHA256 e idempotencia estricta)
    if (path === '/api/webhook/stripe' && request.method === 'POST') {
      const rawBody = await request.text();
      const sig = request.headers.get('Stripe-Signature') || '';
      const valid = await verifyStripeSignature(rawBody, sig, env.STRIPE_WEBHOOK_SECRET);
      if (!valid) {
        return jsonResponse({ ok: false, error: 'Firma inválida.' }, 400);
      }

      let event;
      try {
        event = JSON.parse(rawBody);
      } catch {
        return jsonResponse({ ok: false, error: 'JSON inválido.' }, 400);
      }

      if (event.type === 'checkout.session.completed') {
        const session = event.data?.object || {};
        const code = String(session.metadata?.folio || session.client_reference_id || '').trim().toUpperCase();
        if (isValidFolioCode(code) && session.payment_status === 'paid') {
          const ledger = await env.DB.prepare(
            'SELECT plan, lang FROM folios_ledger WHERE folio = ?'
          ).bind(code).first();

          const draft = await env.DB.prepare(
            'SELECT payload_json FROM drafts_temp WHERE folio = ?'
          ).bind(code).first();
          const payload = draft ? JSON.parse(draft.payload_json || '{}') : {};
          const cfg = await getAppConfig(env);
          const now = Date.now();
          const isTest = session.livemode === false ? 1 : 0;

          const upd = await env.DB.prepare(
            `UPDATE folios_ledger
             SET provider = 'stripe',
                 provider_tx_id = ?,
                 payment_status = 'paid',
                 paid_at = ?,
                 currency_rate_mxn = ?,
                 is_test = ?,
                 identity_lock_name = ?,
                 identity_lock_pass = ?
             WHERE folio = ? AND payment_status != 'paid'`
          ).bind(
            session.payment_intent || session.id,
            now,
            cfg.usd_mxn_rate,
            isTest,
            normalizeIdentity(payload.guestName),
            normalizeIdentity(payload.guestPassport),
            code
          ).run();

          if (upd.meta?.changes > 0) {
            await logEvent(env, {
              folio: code,
              type: 'stripe_paid',
              level: 'info',
              message: `Pago confirmado (${session.amount_total / 100} ${(session.currency || 'usd').toUpperCase()})`,
              isTest
            });

            if (ledger && ctx?.waitUntil) {
              ctx.waitUntil(sendDifferentiatedEmails(env, url, { folio: code, plan: ledger.plan, lang: ledger.lang, isTest }));
            }
          }
        }
      }

      return jsonResponse({ received: true });
    }

    // 5. Servir archivos estáticos desde public/ con cabeceras de seguridad
    const assetUrl = new URL(request.url);
    assetUrl.pathname = path;
    const assetRes = await env.ASSETS.fetch(new Request(assetUrl.toString(), request));
    const headers = new Headers(assetRes.headers);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
      headers.set(k, v);
    }
    return new Response(assetRes.body, {
      status: assetRes.status,
      statusText: assetRes.statusText,
      headers
    });
  },

  // Cron cada hora para purgar borradores vencidos (>72 h)
  async scheduled(event, env, ctx) {
    ctx.waitUntil(purgeExpired(env));
  }
};
