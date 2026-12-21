import airportsData from './aeropuertos.json';

const ALLOWED_PLANS = {
  free: 0,
  '5': 5,
  '15': 15
};
const ALLOWED_RELATIONS = new Set(['amistad', 'pareja', 'familiar', 'negocios']);
const ALLOWED_EXPENSES = new Set(['guest', 'host', 'shared']);
const ALLOWED_LANGS = new Set(['es', 'en']);
const VALID_IATAS = new Set(airportsData.map(a => a.iata).filter(Boolean));
const TTL_MS = 72 * 3600 * 1000;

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

async function purgeExpired(env) {
  const now = Date.now();
  await env.DB.prepare('DELETE FROM drafts_temp WHERE expires_at <= ?').bind(now).run();
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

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

      // Validación anti-bots con Cloudflare Turnstile (ahora sí body ya existe)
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
      const rawIata = String(body.airportIata || '').toUpperCase().trim();
      const airportIata = VALID_IATAS.has(rawIata) ? rawIata : null;

      const f = body.fields || {};
      const dateIn = String(f.dateIn || '');
      const dateOut = String(f.dateOut || '');
      if (dateIn && !isValidIsoDate(dateIn)) return jsonResponse({ ok: false, error: 'Fecha de llegada inválida.' }, 400);
      if (dateOut && !isValidIsoDate(dateOut)) return jsonResponse({ ok: false, error: 'Fecha de salida inválida.' }, 400);

      const sanitized = {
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
        issueCity: cleanText(f.issueCity, 60)
      };

      const now = Date.now();
      const expiresAt = now + TTL_MS;
      const amountUsd = ALLOWED_PLANS[plan];

      // Inserta en ambas tablas con reintento automático si hubiera colisión de folio
      for (let attempt = 0; attempt < 5; attempt++) {
        const folio = generateFolio();
        try {
          await env.DB.batch([
            env.DB.prepare(
              'INSERT INTO folios_ledger (folio, plan, amount_usd, provider, payment_status, lang, airport_iata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
            ).bind(folio, plan, amountUsd, 'none', 'draft', lang, airportIata, now),
            env.DB.prepare(
              'INSERT INTO drafts_temp (folio, payload_json, host_email, guest_email, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)'
            ).bind(folio, JSON.stringify(sanitized), hostEmail, guestEmail || null, expiresAt, now)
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

      return jsonResponse({
        ok: true,
        folio: ledger.folio,
        plan: ledger.plan,
        status: ledger.payment_status,
        active: !!draft && draft.expires_at > Date.now(),
        expiresAt: draft ? draft.expires_at : null
      });
    }

    // 4. Eliminación manual de datos (conserva registro contable anónimo en folios_ledger)
    if (path.startsWith('/api/folio/') && request.method === 'DELETE') {
      const code = path.replace('/api/folio/', '').trim().toUpperCase();
      if (!isValidFolioCode(code)) {
        return jsonResponse({ ok: false, error: 'Formato de folio inválido.' }, 400);
      }

      const now = Date.now();
      await env.DB.batch([
        env.DB.prepare('DELETE FROM drafts_temp WHERE folio = ?').bind(code),
        env.DB.prepare("UPDATE folios_ledger SET payment_status = 'deleted', deleted_at = ? WHERE folio = ?").bind(now, code)
      ]);

      return jsonResponse({ ok: true, deleted: true, folio: code });
    }

    // 5. Servir archivos estáticos desde public/ con cabeceras de seguridad
    const assetRes = await env.ASSETS.fetch(request);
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
