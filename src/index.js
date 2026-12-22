import airportsData from './aeropuertos.json';
import { handleAdminAndCmsRequest, applyCmsAndAnalyticsToHtml } from './admin_panel.js';
import { notifyTelegramEvent, maybeSendScheduledTelegramSummary } from './telegram_bot.js';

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
const MAX_PAYLOAD_BYTES = 65000;

const STATIC_PDFS = {
  checklist: 'https://rutasviajantes.com/apps/carta-invitacion-mexico/docs/checklist.pdf',
  basesLegales: 'https://rutasviajantes.com/apps/carta-invitacion-mexico/docs/bases_legales.pdf',
  guiaBreve: 'https://rutasviajantes.com/apps/carta-invitacion-mexico/docs/guia_breve.pdf'
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
};

// CSP base para la app pública (permite snippets de analítica configurados en CMS y Turnstile).
const HTML_CSP = "base-uri 'self'; object-src 'none'; frame-ancestors 'none'";

// CSP estricta para /admin (todos los recursos de administración son locales y sin inline).
const ADMIN_CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'";

const DEFAULT_CONFIG = {
  price_5_usd: 5,
  price_15_usd: 15,
  stage_mode: false,
  usd_mxn_rate: 20.0,
  iva_rate: 0.16,
  resico_rate: 0.01,
  max_edits: 5
};

/* =========================================================================
   UTILIDADES BASE, SEGURIDAD Y SESIÓN FIRMADA
   ========================================================================= */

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

function getSessionSecret(env) {
  if (env.SESSION_SECRET) return env.SESSION_SECRET;
  const fallback = env.STRIPE_WEBHOOK_SECRET || env.ADMIN_SECRET || env.RESEND_API_KEY || '';
  if (fallback) {
    console.warn('SESSION_SECRET no está definido; usando llave de respaldo. Configura SESSION_SECRET en Cloudflare Secrets.');
  }
  return fallback;
}

async function buildSessionToken(env, folio, expiresAt) {
  const secret = getSessionSecret(env);
  if (!secret || !folio || !expiresAt) return '';
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`rv-session:${folio}:${expiresAt}`));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

async function verifySessionToken(env, folio, expiresAt, provided) {
  if (!provided || typeof provided !== 'string') return false;
  const expected = await buildSessionToken(env, folio, expiresAt);
  if (!expected || provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < provided.length; i++) {
    diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

function emailMatchesDraft(draft, email) {
  if (!draft || !email) return false;
  const norm = String(email).trim().toLowerCase();
  if (!isValidEmail(norm)) return false;
  if (draft.host_email && draft.host_email.toLowerCase() === norm) return true;
  if (draft.guest_email && draft.guest_email.toLowerCase() === norm) return true;
  return false;
}

function buildDownloadUrls(folio, plan, status, token) {
  if (!token) return {};
  const q = `?token=${encodeURIComponent(token)}`;
  const base = `/apps/carta-invitacion-mexico/api/folio/${encodeURIComponent(folio)}/pdf`;
  const urls = {};
  if (plan === 'free' || status === 'paid') {
    urls.es = `${base}/es${q}`;
  }
  if (status === 'paid' && (plan === '5' || plan === '15')) {
    urls.en = `${base}/en${q}`;
  }
  if (status === 'paid' && plan === '15') {
    urls.pocket = `${base}/pocket${q}`;
  }
  return urls;
}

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
    // Usa valores por defecto si falla la lectura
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
  let diff = 0;
  for (let i = 0; i < provided.length; i++) {
    diff |= provided.charCodeAt(i) ^ env.ADMIN_SECRET.charCodeAt(i);
  }
  return diff === 0;
}

async function logEvent(env, { folio = null, type, level = 'info', message, isTest = 0, ctx = null }) {
  const safeMsg = String(message ?? '').slice(0, 500);
  try {
    await env.DB.prepare(
      'INSERT INTO event_logs (folio, event_type, level, message, is_test, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(folio, type, level, safeMsg, isTest ? 1 : 0, Date.now()).run();
  } catch {
    // No bloquear el flujo principal por un error de log
  }

  // Notificación automática a Telegram en errores (sin PII y previniendo bucles)
  if (level === 'error' && !String(type || '').startsWith('telegram_')) {
    const notifyPromise = notifyTelegramEvent(env, {
      type: 'error',
      folio,
      message: `[${type}] ${safeMsg}`,
      isTest
    }).catch(() => {});
    if (ctx?.waitUntil) ctx.waitUntil(notifyPromise);
    else await notifyPromise;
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

// Normaliza trazos vectoriales de firma ([x,y] o {x,y} en rango 0..1) para incrustar en PDF sin binarios PNG.
function sanitizeSignatureStrokes(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const maxStrokes = 30;
  const maxPointsPerStroke = 120;
  for (const stroke of raw) {
    if (out.length >= maxStrokes) break;
    if (!Array.isArray(stroke) || stroke.length < 2) continue;
    const pts = [];
    const step = stroke.length > maxPointsPerStroke
      ? (stroke.length - 1) / (maxPointsPerStroke - 1)
      : 1;
    const count = Math.min(stroke.length, maxPointsPerStroke);
    for (let i = 0; i < count; i++) {
      const idx = step === 1 ? i : Math.round(i * step);
      const p = stroke[idx];
      const rx = Array.isArray(p) ? Number(p[0]) : (p && typeof p === 'object' ? Number(p.x) : NaN);
      const ry = Array.isArray(p) ? Number(p[1]) : (p && typeof p === 'object' ? Number(p.y) : NaN);
      if (!Number.isFinite(rx) || !Number.isFinite(ry)) continue;
      const x = Math.round(Math.min(1, Math.max(0, rx)) * 10000) / 10000;
      const y = Math.round(Math.min(1, Math.max(0, ry)) * 10000) / 10000;
      pts.push([x, y]);
    }
    if (pts.length >= 2) out.push(pts);
  }
  return out;
}

function sanitizeFields(f, plan, fallbackAirportIata = null) {
  const src = f && typeof f === 'object' && !Array.isArray(f) ? f : {};
  const dateIn = String(src.dateIn || '').trim();
  const dateOut = String(src.dateOut || '').trim();
  if (dateIn && !isValidIsoDate(dateIn)) return { error: 'Fecha de llegada inválida.' };
  if (dateOut && !isValidIsoDate(dateOut)) return { error: 'Fecha de salida inválida.' };
  if (dateIn && dateOut && dateOut <= dateIn) {
    return { error: 'La fecha de salida debe ser posterior a la fecha de llegada.' };
  }

  const rawIata = String(src.airportIata || fallbackAirportIata || '').toUpperCase().trim();
  const airportIata = VALID_IATAS.has(rawIata) ? rawIata : null;
  const rawPaper = String(src.paperSize || 'letter').toLowerCase().trim();
  const paperSize = plan !== 'free' && ALLOWED_PAPER_SIZES.has(rawPaper) ? rawPaper : 'letter';

  return {
    airportIata,
    data: {
      hostName: cleanText(src.hostName, 80),
      hostNat: cleanText(src.hostNat, 60),
      hostIdType: cleanText(src.hostIdType, 50),
      hostIdNum: cleanId(src.hostIdNum, 30),
      hostJob: cleanText(src.hostJob, 60),
      hostAddress: cleanText(src.hostAddress, 200),
      hostPhone: cleanPhone(src.hostPhone, 22),
      guestName: cleanText(src.guestName, 80),
      guestNat: cleanText(src.guestNat, 60),
      guestPassport: cleanId(src.guestPassport, 25),
      guestDob: isValidIsoDate(src.guestDob) ? src.guestDob : '',
      relationType: ALLOWED_RELATIONS.has(src.relationType) ? src.relationType : 'amistad',
      relation: cleanText(src.relation, 120),
      airportIata,
      airportCustom: cleanText(src.airportCustom, 100),
      dateIn,
      dateOut,
      purpose: cleanText(src.purpose, 120),
      expenses: ALLOWED_EXPENSES.has(src.expenses) ? src.expenses : 'guest',
      issueCity: cleanText(src.issueCity, 60),
      paperSize,
      signatureStrokes: sanitizeSignatureStrokes(src.signatureStrokes)
    }
  };
}

/* =========================================================================
   GENERADOR PDF 1.4 PURO (CERO DEPENDENCIAS, WINANSI ESPAÑOL/INGLÉS)
   ========================================================================= */

const WIN_ANSI_MAP = {
  0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85,
  0x2020: 0x86, 0x2021: 0x87, 0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A,
  0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92,
  0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97,
  0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B, 0x0153: 0x9C,
  0x017E: 0x9E, 0x0178: 0x9F
};

function toPdfHex(str) {
  const s = String(str ?? '').replace(/[\r\n\t]+/g, ' ');
  let hex = '';
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    let byte = 0x20;
    if (code >= 0x20 && code <= 0x7E) {
      byte = code;
    } else if (code >= 0xA0 && code <= 0xFF) {
      byte = code;
    } else if (code in WIN_ANSI_MAP) {
      byte = WIN_ANSI_MAP[code];
    } else {
      const stripped = s[i].normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const sc = stripped ? stripped.charCodeAt(0) : 0x20;
      byte = (sc >= 0x20 && sc <= 0x7E) ? sc : 0x20;
    }
    hex += byte.toString(16).padStart(2, '0').toUpperCase();
  }
  return '<' + hex + '>';
}

function estimateTextWidth(text, fontSize, bold = false) {
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if ('ilIjt.,:;!|\' '.includes(c)) units += 0.28;
    else if ('fr()-[]/\\`'.includes(c)) units += 0.35;
    else if ('mwMW'.includes(c)) units += 0.85;
    else if ((c >= 'A' && c <= 'Z') || 'ÁÉÍÓÚÑÜ'.includes(c)) units += 0.68;
    else if (c === '—' || c === '…') units += 0.95;
    else units += 0.54;
  }
  return units * fontSize * (bold ? 1.08 : 1.0);
}

function wrapText(text, maxWidth, fontSize, bold = false) {
  const words = String(text ?? '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [''];
  const lines = [];
  let current = '';
  const safeMax = maxWidth * 0.94;

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (estimateTextWidth(candidate, fontSize, bold) <= safeMax) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (estimateTextWidth(word, fontSize, bold) <= safeMax) {
        current = word;
      } else {
        let part = '';
        for (const ch of word) {
          if (estimateTextWidth(part + ch, fontSize, bold) <= safeMax) part += ch;
          else {
            if (part) lines.push(part);
            part = ch;
          }
        }
        current = part;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

class PdfDoc {
  constructor(width, height) {
    this.w = width;
    this.h = height;
    this.pages = [];
    this.newPage();
  }

  newPage() {
    this.cur = [];
    this.pages.push(this.cur);
  }

  _rgb(arr) {
    return arr.map(v => v.toFixed(3)).join(' ');
  }

  rect(x, yTop, w, h, { fill = null, stroke = null, lineWidth = 0.75 } = {}) {
    const yPdf = this.h - yTop - h;
    if (fill) {
      this.cur.push(`${this._rgb(fill)} rg ${x.toFixed(2)} ${yPdf.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
    }
    if (stroke) {
      this.cur.push(`${this._rgb(stroke)} RG ${lineWidth.toFixed(2)} w ${x.toFixed(2)} ${yPdf.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S`);
    }
  }

  line(x1, yTop1, x2, yTop2, { color = [0.78, 0.84, 0.82], lineWidth = 0.75 } = {}) {
    const y1 = this.h - yTop1;
    const y2 = this.h - yTop2;
    this.cur.push(`${this._rgb(color)} RG ${lineWidth.toFixed(2)} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
  }

  signatureStrokes(strokes, boxX, boxYTop, boxW, boxH, { color = [0.06, 0.14, 0.12], lineWidth = 1.4 } = {}) {
    if (!Array.isArray(strokes) || !strokes.length) return;
    const ops = [`q ${this._rgb(color)} RG ${lineWidth.toFixed(2)} w 1 J 1 j`];
    let drawn = false;
    for (const stroke of strokes) {
      if (!Array.isArray(stroke) || stroke.length < 2) continue;
      const p0 = stroke[0];
      const px0 = boxX + p0[0] * boxW;
      const py0 = this.h - (boxYTop + p0[1] * boxH);
      ops.push(`${px0.toFixed(2)} ${py0.toFixed(2)} m`);
      for (let i = 1; i < stroke.length; i++) {
        const pi = stroke[i];
        const pxi = boxX + pi[0] * boxW;
        const pyi = this.h - (boxYTop + pi[1] * boxH);
        ops.push(`${pxi.toFixed(2)} ${pyi.toFixed(2)} l`);
      }
      ops.push('S');
      drawn = true;
    }
    ops.push('Q');
    if (drawn) this.cur.push(ops.join(' '));
  }

  text(str, x, yBaselineTop, { size = 10, font = 'F1', color = [0.10, 0.17, 0.15], align = 'left' } = {}) {
    const s = String(str ?? '');
    if (!s) return;
    const bold = font === 'F2';
    let drawX = x;
    if (align === 'right') drawX = x - estimateTextWidth(s, size, bold);
    else if (align === 'center') drawX = x - estimateTextWidth(s, size, bold) / 2;
    const pdfY = this.h - yBaselineTop;
    this.cur.push(`BT /${font} ${size.toFixed(2)} Tf ${this._rgb(color)} rg 1 0 0 1 ${drawX.toFixed(2)} ${pdfY.toFixed(2)} Tm ${toPdfHex(s)} Tj ET`);
  }

  watermark(lines) {
    const cx = this.w / 2;
    const cy = this.h / 2;
    const rad = (32 * Math.PI) / 180;
    const cos = Math.cos(rad).toFixed(4);
    const sin = Math.sin(rad).toFixed(4);
    const nsin = (-Math.sin(rad)).toFixed(4);
    lines.forEach((ln, idx) => {
      const tw = estimateTextWidth(ln, 30, true);
      const offsetY = (idx - (lines.length - 1) / 2) * -38;
      const rx = cx - (tw / 2) * Math.cos(rad) - offsetY * Math.sin(rad);
      const ry = cy - (tw / 2) * Math.sin(rad) + offsetY * Math.cos(rad);
      this.cur.push(`q 0.870 0.930 0.905 rg BT /F2 30 Tf ${cos} ${sin} ${nsin} ${cos} ${rx.toFixed(2)} ${ry.toFixed(2)} Tm ${toPdfHex(ln)} Tj ET Q`);
    });
  }

  toBytes() {
    const enc = new TextEncoder();
    const objects = [];
    const addObj = body => {
      objects.push(body);
      return objects.length;
    };

    objects.push(''); // 1 Catalog
    objects.push(''); // 2 Pages
    objects[2] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'; // 3 F1
    objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'; // 4 F2
    objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>'; // 5 F3

    const pageIds = [];
    for (const ops of this.pages) {
      const streamStr = ops.join('\n');
      const streamLen = enc.encode(streamStr).length;
      const contentId = addObj(`<< /Length ${streamLen} >>\nstream\n${streamStr}\nendstream`);
      const pageId = addObj(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.w.toFixed(2)} ${this.h.toFixed(2)}] ` +
        `/Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${contentId} 0 R >>`
      );
      pageIds.push(pageId);
    }

    objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
    objects[1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

    const chunks = [];
    let offset = 0;
    const push = str => {
      const b = enc.encode(str);
      chunks.push(b);
      offset += b.length;
    };

    push('%PDF-1.4\n');
    const offsets = [0];
    for (let i = 0; i < objects.length; i++) {
      offsets.push(offset);
      push(`${i + 1} 0 obj\n${objects[i]}\nendobj\n`);
    }

    const xrefOffset = offset;
    push(`xref\n0 ${objects.length + 1}\n`);
    push('0000000000 65535 f \n');
    for (let i = 1; i <= objects.length; i++) {
      push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
    }
    push(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

    const out = new Uint8Array(offset);
    let pos = 0;
    for (const c of chunks) {
      out.set(c, pos);
      pos += c.length;
    }
    return out;
  }
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function formatDateEs(iso) {
  if (!isValidIsoDate(iso)) return '';
  const [y, m, d] = iso.split('-');
  const months = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  return `${parseInt(d, 10)} de ${months[parseInt(m, 10) - 1]} de ${y}`;
}

function formatDateEn(iso) {
  if (!isValidIsoDate(iso)) return '';
  const [y, m, d] = iso.split('-');
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return `${months[parseInt(m, 10) - 1]} ${parseInt(d, 10)}, ${y}`;
}

function getTodayIso() {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Mexico_City',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function calcStayDays(dateIn, dateOut) {
  if (!isValidIsoDate(dateIn) || !isValidIsoDate(dateOut)) return null;
  const days = Math.round((new Date(dateOut + 'T00:00:00Z') - new Date(dateIn + 'T00:00:00Z')) / 86400000);
  return days > 0 ? days : null;
}

function translateIdTypeEn(idType) {
  const raw = String(idType || '').trim();
  if (!raw) return 'official ID';
  const low = raw.toLowerCase();
  if (low.includes('ine') || low.includes('credencial para votar')) return 'Voter ID card (INE)';
  if (low.includes('pasaporte mexicano')) return 'Mexican passport';
  if (low.includes('pasaporte')) return 'Passport';
  if (low.includes('residente permanente')) return 'Permanent Resident Card';
  if (low.includes('residente temporal')) return 'Temporary Resident Card';
  if (low.includes('cedula profesional') || low.includes('cédula profesional')) return 'Professional license (Cédula Profesional)';
  if (low.includes('forma migratoria')) return 'Mexican immigration card';
  return raw;
}

function resolveAirportName(payload, lang = 'es') {
  if (payload.airportIata) {
    const found = airportsData.find(a => a.iata === payload.airportIata);
    if (found && found.nombre) {
      return lang === 'en'
        ? `${found.nombre} International Airport (${found.iata})`
        : `Aeropuerto Internacional de ${found.nombre} (${found.iata})`;
    }
    return payload.airportIata;
  }
  return payload.airportCustom || (lang === 'en' ? '[Arrival airport in Mexico]' : '[Aeropuerto de llegada en México]');
}

function getPageDims(paperSize) {
  return paperSize === 'a4'
    ? { w: 595.28, h: 841.89 }
    : { w: 612, h: 792 };
}

const BRAND_GREEN = [0.0, 0.498, 0.373];
const TEXT_DARK = [0.10, 0.17, 0.15];
const TEXT_MUTED = [0.36, 0.44, 0.42];
const BOX_FILL = [0.949, 0.973, 0.965];
const BOX_STROKE = [0.788, 0.875, 0.847];

function drawLetterChrome(doc, { folio, isEs, watermark }) {
  if (watermark) {
    doc.watermark(['BORRADOR GRATUITO', 'RUTASVIAJANTES.COM']);
  }
  doc.rect(0, 0, doc.w, 8, { fill: BRAND_GREEN });
  doc.text(
    isEs ? 'RUTAS VIAJANTES · DOCUMENTO DE APOYO (INM)' : 'RUTAS VIAJANTES · REFERENCE TRANSLATION',
    52,
    34,
    { size: 8, font: 'F2', color: BRAND_GREEN }
  );
  doc.text(`Folio: ${folio}`, doc.w - 52, 34, { size: 8, font: 'F1', color: TEXT_MUTED, align: 'right' });
  doc.line(52, 44, doc.w - 52, 44, { color: [0.85, 0.89, 0.88], lineWidth: 0.6 });

  doc.line(52, doc.h - 46, doc.w - 52, doc.h - 46, { color: [0.85, 0.89, 0.88], lineWidth: 0.5 });
  doc.text(
    isEs
      ? `rutasviajantes.com · Documento informativo de apoyo (no sustituye asesoría legal) · Folio ${folio}`
      : `rutasviajantes.com · Informational reference only (not legal advice) · Folio ${folio}`,
    doc.w / 2,
    doc.h - 32,
    { size: 7.2, font: 'F1', color: TEXT_MUTED, align: 'center' }
  );
}

function buildSpanishLetterPdf(payload, folio, { isFree = false } = {}) {
  const { w, h } = getPageDims(payload.paperSize);
  const doc = new PdfDoc(w, h);
  const mX = 52;
  const maxW = w - mX * 2;
  drawLetterChrome(doc, { folio, isEs: true, watermark: isFree });

  let y = 70;
  const checkBreak = need => {
    if (y + need > h - 68) {
      doc.newPage();
      drawLetterChrome(doc, { folio, isEs: true, watermark: isFree });
      y = 70;
    }
  };

  const writePara = (txt, { size = 10.2, lineH = 15, font = 'F1', color = TEXT_DARK, spaceAfter = 10 } = {}) => {
    const lines = wrapText(txt, maxW, size, font === 'F2');
    checkBreak(lines.length * lineH + spaceAfter);
    for (const ln of lines) {
      doc.text(ln, mX, y, { size, font, color });
      y += lineH;
    }
    y += spaceAfter;
  };

  const city = payload.issueCity || 'México';
  doc.text(`${city}, a ${formatDateEs(getTodayIso())}.`, w - mX, y, { size: 9.8, font: 'F1', color: TEXT_MUTED, align: 'right' });
  y += 28;

  const airportName = resolveAirportName(payload, 'es');
  writePara('A las autoridades del Instituto Nacional de Migración (INM)', { size: 10.5, font: 'F2', lineH: 14, spaceAfter: 2 });
  writePara(airportName, { size: 10.2, font: 'F1', lineH: 14, spaceAfter: 2 });
  writePara('Presente.', { size: 10.2, font: 'F2', lineH: 14, spaceAfter: 16 });

  const jobPart = payload.hostJob ? `, de ocupación ${payload.hostJob}` : '';
  writePara(
    `Por medio de la presente, yo, ${payload.hostName || '[Nombre del anfitrión]'}, de nacionalidad ${payload.hostNat || '[Nacionalidad]'}, ` +
    `identificándome con ${payload.hostIdType || 'identificación oficial'} número ${payload.hostIdNum || '[Núm. ID]'}${jobPart}, ` +
    `con domicilio en ${payload.hostAddress || '[Domicilio completo en México]'} y teléfono ${payload.hostPhone || '[Teléfono]'}; ` +
    `emito formalmente la presente carta de invitación a favor de:`
  );

  const relLabelsEs = { amistad: 'Amistad', pareja: 'Relación sentimental (pareja)', familiar: 'Familiar', negocios: 'Negocios / profesional' };
  const relText = payload.relation || relLabelsEs[payload.relationType] || '—';
  const boxRows = [
    ['Nombre completo:', payload.guestName || '[Nombre del viajero]'],
    ['Nacionalidad:', payload.guestNat || '[Nacionalidad]'],
    ['Número de pasaporte:', payload.guestPassport || '[Núm. de pasaporte]']
  ];
  if (payload.guestDob) boxRows.push(['Fecha de nacimiento:', formatDateEs(payload.guestDob)]);
  boxRows.push(['Vínculo con quien invita:', relText]);

  const labelColW = 148;
  const valMaxW = maxW - labelColW - 26;
  const wrappedRows = boxRows.map(([lbl, val]) => ({
    lbl,
    lines: wrapText(val, valMaxW, 9.8, false)
  }));
  const boxH = wrappedRows.reduce((acc, r) => acc + Math.max(1, r.lines.length) * 14 + 3, 20);
  checkBreak(boxH + 14);

  doc.rect(mX, y - 6, maxW, boxH, { fill: BOX_FILL, stroke: BOX_STROKE, lineWidth: 0.9 });
  let by = y + 12;
  for (const r of wrappedRows) {
    doc.text(r.lbl, mX + 12, by, { size: 9.6, font: 'F2', color: TEXT_DARK });
    for (const ln of r.lines) {
      doc.text(ln, mX + 12 + labelColW, by, { size: 9.8, font: 'F1', color: TEXT_DARK });
      by += 14;
    }
    by += 3;
  }
  y += boxH + 14;

  const days = calcStayDays(payload.dateIn, payload.dateOut);
  const daysStr = days ? ` (${days} días de estancia)` : '';
  writePara(
    `El motivo de la visita es ${payload.purpose || 'turismo y visita personal, sin realizar actividades remuneradas'}, ` +
    `ingresando a territorio nacional el día ${payload.dateIn ? formatDateEs(payload.dateIn) : '[Fecha de llegada]'} ` +
    `y con fecha prevista de salida el día ${payload.dateOut ? formatDateEs(payload.dateOut) : '[Fecha de salida]'}${daysStr}.`
  );

  let expText = 'La persona invitada cubrirá sus propios gastos de viaje y manutención durante su estancia en México.';
  if (payload.expenses === 'host') {
    expText = 'Manifiesto que cubriré los gastos de hospedaje, alimentación y manutención durante su estancia en México.';
  } else if (payload.expenses === 'shared') {
    expText = 'Brindaré hospedaje en mi domicilio, mientras que los demás gastos de viaje y traslado serán cubiertos de forma compartida o por la persona invitada.';
  }
  writePara(`Durante su estancia, la persona invitada se hospedará en el domicilio señalado en el primer párrafo de este documento. ${expText}`);

  writePara('Asimismo, manifiesto que la persona invitada respetará las disposiciones migratorias vigentes en los Estados Unidos Mexicanos y regresará a su país de origen o destino final dentro del plazo autorizado por la autoridad migratoria.');
  writePara('Quedo a su entera disposición en los datos de contacto arriba indicados para confirmar cualquier información adicional que sea requerida en el filtro migratorio.', { spaceAfter: 26 });

  checkBreak(112);
  doc.text('Atentamente,', w / 2, y, { size: 10.2, font: 'F1', color: TEXT_DARK, align: 'center' });
  const hasSig = Array.isArray(payload.signatureStrokes) && payload.signatureStrokes.length > 0;
  if (hasSig) {
    doc.signatureStrokes(payload.signatureStrokes, w / 2 - 90, y + 8, 180, 36);
  }
  y += 46;
  doc.line(w / 2 - 110, y, w / 2 + 110, y, { color: TEXT_DARK, lineWidth: 0.9 });
  y += 14;
  doc.text(payload.hostName || '[Nombre del anfitrión]', w / 2, y, { size: 10.2, font: 'F2', color: TEXT_DARK, align: 'center' });
  y += 13;
  doc.text(`${payload.hostIdType || 'ID'}: ${payload.hostIdNum || '—'}`, w / 2, y, { size: 8.8, font: 'F1', color: TEXT_MUTED, align: 'center' });
  y += 13;
  doc.text(
    hasSig
      ? 'Firma digital incorporada. Se recomienda también llevar copia firmada con tinta si se requiere.'
      : 'Firmar con tinta antes de presentar en el filtro migratorio (INM).',
    w / 2,
    y,
    { size: 7.5, font: 'F3', color: TEXT_MUTED, align: 'center' }
  );

  return doc.toBytes();
}

function buildEnglishLetterPdf(payload, folio, { summaryOnly = false } = {}) {
  const { w, h } = getPageDims(payload.paperSize);
  const doc = new PdfDoc(w, h);
  const mX = 52;
  const maxW = w - mX * 2;
  drawLetterChrome(doc, { folio, isEs: false, watermark: false });

  let y = 62;
  const checkBreak = need => {
    if (y + need > h - 68) {
      doc.newPage();
      drawLetterChrome(doc, { folio, isEs: false, watermark: false });
      y = 62;
    }
  };

  const writePara = (txt, { size = 10.2, lineH = 15, font = 'F1', color = TEXT_DARK, spaceAfter = 10 } = {}) => {
    const lines = wrapText(txt, maxW, size, font === 'F2');
    checkBreak(lines.length * lineH + spaceAfter);
    for (const ln of lines) {
      doc.text(ln, mX, y, { size, font, color });
      y += lineH;
    }
    y += spaceAfter;
  };

  // Aviso de referencia con salto de línea seguro en Letter y A4
  const noticeLines = wrapText(
    'Translation for reference only. The official document presented at Mexican airports is the formal Spanish letter.',
    maxW - 24,
    8.1,
    true
  );
  const bannerH = noticeLines.length * 11.5 + 14;
  doc.rect(mX, y - 6, maxW, bannerH, { fill: [0.996, 0.969, 0.898], stroke: [0.918, 0.776, 0.439], lineWidth: 0.75 });
  let ny = y + 9;
  for (const ln of noticeLines) {
    doc.text(ln, mX + 12, ny, { size: 8.1, font: 'F2', color: [0.46, 0.30, 0.04] });
    ny += 11.5;
  }
  y += bannerH + 14;

  const days = calcStayDays(payload.dateIn, payload.dateOut);
  const daysStr = days ? ` (${days} days)` : '';
  const airportName = resolveAirportName(payload, 'en');

  if (summaryOnly) {
    doc.text('Short English Summary (Clean Letter Plan)', mX, y, { size: 13.5, font: 'F2', color: BRAND_GREEN });
    y += 22;
    doc.line(mX, y - 6, w - mX, y - 6, { color: BOX_STROKE, lineWidth: 0.75 });
    y += 8;

    writePara(
      `${payload.hostName || '[Host]'} invites ${payload.guestName || '[Guest]'} (passport ${payload.guestPassport || '—'}) ` +
      `to visit Mexico from ${payload.dateIn ? formatDateEn(payload.dateIn) : '—'} to ${payload.dateOut ? formatDateEn(payload.dateOut) : '—'}${daysStr}, ` +
      `arriving via ${airportName} and staying at ${payload.hostAddress || '—'}.`,
      { size: 10.6, lineH: 16, spaceAfter: 16 }
    );
    writePara(
      'Host phone in Mexico: ' + (payload.hostPhone || '—'),
      { size: 10.2, font: 'F2', spaceAfter: 14 }
    );
    writePara(
      'The complete line-by-line English mirror copy and downloadable Flight Summary Pocket Card are included in the Complete Kit plan.',
      { size: 9.2, font: 'F3', color: TEXT_MUTED }
    );
    return doc.toBytes();
  }

  const city = payload.issueCity || 'Mexico';
  doc.text(`${city}, ${formatDateEn(getTodayIso())}.`, w - mX, y, { size: 9.8, font: 'F1', color: TEXT_MUTED, align: 'right' });
  y += 24;

  writePara('To the authorities of the National Institute of Migration (INM)', { size: 10.5, font: 'F2', lineH: 14, spaceAfter: 2 });
  writePara(airportName, { size: 10.2, font: 'F1', lineH: 14, spaceAfter: 16 });

  const idTypeEn = translateIdTypeEn(payload.hostIdType);
  const jobPart = payload.hostJob ? `, occupation ${payload.hostJob}` : '';
  writePara(
    `By means of this letter, I, ${payload.hostName || '[Host name]'}, nationality ${payload.hostNat || '[Nationality]'}, ` +
    `identifying myself with ${idTypeEn} number ${payload.hostIdNum || '[ID number]'}${jobPart}, ` +
    `residing at ${payload.hostAddress || '[Full address in Mexico]'} and phone ${payload.hostPhone || '[Phone]'}, ` +
    `formally extend this invitation letter to:`
  );

  const relLabelsEn = { amistad: 'Friendship', pareja: 'Romantic partner', familiar: 'Family', negocios: 'Business / professional' };
  const relText = payload.relation || relLabelsEn[payload.relationType] || '—';
  const boxRows = [
    ['Full name:', payload.guestName || '[Guest name]'],
    ['Nationality:', payload.guestNat || '[Nationality]'],
    ['Passport number:', payload.guestPassport || '[Passport number]']
  ];
  if (payload.guestDob) boxRows.push(['Date of birth:', formatDateEn(payload.guestDob)]);
  boxRows.push(['Relationship to host:', relText]);

  const labelColW = 148;
  const valMaxW = maxW - labelColW - 26;
  const wrappedRows = boxRows.map(([lbl, val]) => ({
    lbl,
    lines: wrapText(val, valMaxW, 9.8, false)
  }));
  const boxH = wrappedRows.reduce((acc, r) => acc + Math.max(1, r.lines.length) * 14 + 3, 20);
  checkBreak(boxH + 14);

  doc.rect(mX, y - 6, maxW, boxH, { fill: BOX_FILL, stroke: BOX_STROKE, lineWidth: 0.9 });
  let by = y + 12;
  for (const r of wrappedRows) {
    doc.text(r.lbl, mX + 12, by, { size: 9.6, font: 'F2', color: TEXT_DARK });
    for (const ln of r.lines) {
      doc.text(ln, mX + 12 + labelColW, by, { size: 9.8, font: 'F1', color: TEXT_DARK });
      by += 14;
    }
    by += 3;
  }
  y += boxH + 14;

  const purpEnMap = {
    'turismo y visita personal, sin realizar actividades remuneradas': 'tourism and personal visit, with no remunerated activities',
    'visita familiar, sin realizar actividades remuneradas': 'family visit, with no remunerated activities',
    'asistencia a un evento social o familiar, sin realizar actividades remuneradas': 'attending a social or family event, with no remunerated activities',
    'reuniones informativas o actividades de negocios no remuneradas en México': 'unpaid informational or business meetings in Mexico'
  };
  const purpEn = purpEnMap[payload.purpose] || 'tourism and personal visit, with no remunerated activities';

  writePara(
    `The purpose of the visit is ${purpEn}, arriving in Mexico on ${payload.dateIn ? formatDateEn(payload.dateIn) : '[Arrival date]'} ` +
    `with an expected departure date of ${payload.dateOut ? formatDateEn(payload.dateOut) : '[Departure date]'}${daysStr}.`
  );

  let expEn = 'The invited guest will cover their own travel and living expenses during their stay in Mexico.';
  if (payload.expenses === 'host') {
    expEn = 'I confirm that I will cover lodging, meals, and living expenses during their stay in Mexico.';
  } else if (payload.expenses === 'shared') {
    expEn = 'I will provide lodging at my residence, while remaining travel expenses will be shared or covered by the guest.';
  }
  writePara(`During their stay, the invited guest will stay at the address stated above. ${expEn}`);
  writePara('I confirm that the invited guest will comply with Mexican immigration regulations and depart within the period authorized by immigration authorities.');
  writePara('I remain available at the contact details listed above to confirm any additional information required during airport screening.', { spaceAfter: 24 });

  checkBreak(96);
  doc.text('Sincerely,', w / 2, y, { size: 10.2, font: 'F1', color: TEXT_DARK, align: 'center' });
  if (Array.isArray(payload.signatureStrokes) && payload.signatureStrokes.length > 0) {
    doc.signatureStrokes(payload.signatureStrokes, w / 2 - 90, y + 6, 180, 34);
  }
  y += 42;
  doc.line(w / 2 - 110, y, w / 2 + 110, y, { color: TEXT_DARK, lineWidth: 0.9 });
  y += 14;
  doc.text(payload.hostName || '[Host name]', w / 2, y, { size: 10.2, font: 'F2', color: TEXT_DARK, align: 'center' });
  y += 13;
  doc.text(`${idTypeEn}: ${payload.hostIdNum || '—'}`, w / 2, y, { size: 8.8, font: 'F1', color: TEXT_MUTED, align: 'center' });

  return doc.toBytes();
}

function buildPocketCardPdf(payload, folio) {
  const w = 340;
  const cx = 14;
  const cw = w - cx * 2;
  const colW = (cw - 44) / 2;

  const relLabels = { amistad: 'Amistad / Friendship', pareja: 'Pareja / Partner', familiar: 'Familiar / Family', negocios: 'Negocios / Business' };
  const relText = payload.relation || relLabels[payload.relationType] || '—';
  const days = calcStayDays(payload.dateIn, payload.dateOut);
  const expMap = {
    guest: 'Viajero cubre sus gastos / Guest covers expenses',
    host: 'Anfitrión cubre hospedaje y gastos / Host covers',
    shared: 'Compartidos (anfitrión da hospedaje) / Shared'
  };

  const rows = [
    { type: 'single', label: 'Viajero / Traveler (as on passport)', value: payload.guestName || '[Traveler]', size: 10.6, divider: true },
    { type: 'pair', l1: 'Pasaporte / Passport', v1: payload.guestPassport || '—', l2: 'Vínculo / Relationship', v2: relText, size: 9.2 },
    {
      type: 'pair',
      l1: 'Llegada / Arrival',
      v1: payload.dateIn ? formatDateEs(payload.dateIn) : '—',
      l2: 'Salida / Departure',
      v2: payload.dateOut ? formatDateEs(payload.dateOut) : '—',
      size: 8.6
    },
    { type: 'single', label: 'Estancia / Length of stay', value: days ? `${days} días / ${days} days` : '—', size: 9.2, divider: true },
    { type: 'single', label: 'Aeropuerto de llegada / Arrival airport', value: resolveAirportName(payload, 'es'), size: 8.8, divider: true },
    { type: 'single', label: 'Anfitrión / Host in Mexico', value: payload.hostName || '[Host]', size: 9.6, divider: true },
    { type: 'single', label: 'Teléfono en México / Host phone', value: payload.hostPhone || '—', size: 10.2, divider: true },
    { type: 'single', label: 'Domicilio en México / Address', value: payload.hostAddress || '—', size: 8.6, divider: true },
    { type: 'single', label: 'Gastos / Expenses', value: expMap[payload.expenses] || expMap.guest, size: 8.6, divider: false }
  ];

  let measureY = 98;
  const measured = rows.map(r => {
    if (r.type === 'single') {
      const lines = wrapText(r.value, cw - 32, r.size, true);
      measureY += 12 + lines.length * (r.size + 3.2) + 5 + (r.divider ? 11 : 0);
      return { ...r, lines };
    }
    const lines1 = wrapText(r.v1, colW, r.size, true);
    const lines2 = wrapText(r.v2, colW, r.size, true);
    const maxLines = Math.max(lines1.length, lines2.length);
    measureY += 12 + maxLines * (r.size + 3.2) + 5 + 11;
    return { ...r, lines1, lines2, maxLines };
  });

  const tipLines = wrapText(
    'Tip: Guarda este PDF sin conexión en tu celular para que tus respuestas coincidan con tu carta firmada en el filtro del INM. / Save offline on your phone.',
    cw - 44,
    7.4,
    false
  );
  const tipH = Math.max(50, tipLines.length * 10.5 + 20);
  const h = Math.max(640, Math.ceil(measureY + tipH + 40));

  const doc = new PdfDoc(w, h);
  doc.rect(0, 0, w, h, { fill: [0.972, 0.982, 0.978] });
  doc.rect(cx, 14, cw, h - 28, { fill: [1, 1, 1], stroke: BRAND_GREEN, lineWidth: 1.5 });
  doc.rect(cx, 14, cw, 68, { fill: BRAND_GREEN });

  doc.text('RUTAS VIAJANTES · FLIGHT SUMMARY', cx + 16, 36, { size: 7.4, font: 'F2', color: [0.84, 0.96, 0.91] });
  doc.text('Immigration Pocket Card', cx + 16, 56, { size: 15, font: 'F2', color: [1, 1, 1] });
  doc.text(`Folio: ${folio}`, cx + cw - 16, 36, { size: 7.4, font: 'F1', color: [0.90, 0.98, 0.95], align: 'right' });
  doc.text('Tarjeta de bolsillo para migración (INM)', cx + 16, 70, { size: 7.8, font: 'F1', color: [0.88, 0.97, 0.93] });

  let y = 98;
  for (const r of measured) {
    if (r.type === 'single') {
      doc.text(r.label.toUpperCase(), cx + 16, y, { size: 6.8, font: 'F2', color: TEXT_MUTED });
      y += 12;
      for (const ln of r.lines) {
        doc.text(ln, cx + 16, y, { size: r.size, font: 'F2', color: TEXT_DARK });
        y += r.size + 3.2;
      }
      y += 5;
      if (r.divider) {
        doc.line(cx + 16, y, cx + cw - 16, y, { color: [0.89, 0.92, 0.91], lineWidth: 0.6 });
        y += 11;
      }
    } else {
      doc.text(r.l1.toUpperCase(), cx + 16, y, { size: 6.8, font: 'F2', color: TEXT_MUTED });
      doc.text(r.l2.toUpperCase(), cx + 28 + colW, y, { size: 6.8, font: 'F2', color: TEXT_MUTED });
      y += 12;
      for (let i = 0; i < r.maxLines; i++) {
        if (r.lines1[i]) doc.text(r.lines1[i], cx + 16, y, { size: r.size, font: 'F2', color: TEXT_DARK });
        if (r.lines2[i]) doc.text(r.lines2[i], cx + 28 + colW, y, { size: r.size, font: 'F2', color: TEXT_DARK });
        y += r.size + 3.2;
      }
      y += 5;
      doc.line(cx + 16, y, cx + cw - 16, y, { color: [0.89, 0.92, 0.91], lineWidth: 0.6 });
      y += 11;
    }
  }

  const tipTop = h - tipH - 26;
  doc.rect(cx + 12, tipTop, cw - 24, tipH, { fill: BOX_FILL, stroke: BOX_STROKE, lineWidth: 0.7 });
  let ty = tipTop + 14;
  for (const ln of tipLines) {
    doc.text(ln, cx + 22, ty, { size: 7.4, font: 'F1', color: [0.12, 0.32, 0.25] });
    ty += 10.5;
  }

  return doc.toBytes();
}

function generatePdfForDoc(docType, payload, folio, plan, status) {
  if (docType === 'es') {
    const isFree = plan === 'free' || status !== 'paid';
    return {
      filename: `carta-invitacion-es-${folio}.pdf`,
      bytes: buildSpanishLetterPdf(payload, folio, { isFree })
    };
  }
  if (docType === 'en') {
    const summaryOnly = plan === '5';
    return {
      filename: summaryOnly ? `resumen-ingles-${folio}.pdf` : `invitation-letter-en-${folio}.pdf`,
      bytes: buildEnglishLetterPdf(payload, folio, { summaryOnly })
    };
  }
  if (docType === 'pocket') {
    return {
      filename: `pocket-card-${folio}.pdf`,
      bytes: buildPocketCardPdf(payload, folio)
    };
  }
  return null;
}

function buildEmailAttachments(payload, folio, plan) {
  const files = [];
  const esDoc = generatePdfForDoc('es', payload, folio, plan, 'paid');
  if (esDoc) files.push({ filename: esDoc.filename, content: bytesToBase64(esDoc.bytes) });

  if (plan === '5' || plan === '15') {
    const enDoc = generatePdfForDoc('en', payload, folio, plan, 'paid');
    if (enDoc) files.push({ filename: enDoc.filename, content: bytesToBase64(enDoc.bytes) });
  }
  if (plan === '15') {
    const pkDoc = generatePdfForDoc('pocket', payload, folio, plan, 'paid');
    if (pkDoc) files.push({ filename: pkDoc.filename, content: bytesToBase64(pkDoc.bytes) });
  }
  return files;
}

/* =========================================================================
   CORREOS DIFERENCIADOS (SOLO PLANES PAGADOS), PDFS FIJOS Y GOOGLE CALENDAR
   ========================================================================= */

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
    ? (isEn ? 'Supporting guides for you (Host):' : 'Guías de apoyo para ti (Anfitrión):')
    : (isEn ? 'Supporting guides for your trip (Guest):' : 'Guías de apoyo para tu viaje (Invitado):');

  return `
    <p style="margin:16px 0 8px;"><strong>${title}</strong></p>
    <ul style="margin:0 0 16px;padding-left:18px;">${items.join('')}</ul>
  `;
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
  if (plan === 'free') return;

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
    'SELECT payload_json, host_email, guest_email, expires_at FROM drafts_temp WHERE folio = ?'
  ).bind(folio).first();
  if (!draft) return;

  const payload = JSON.parse(draft.payload_json || '{}');
  const sessionToken = await buildSessionToken(env, folio, draft.expires_at);
  const tokenParam = sessionToken ? `&token=${encodeURIComponent(sessionToken)}` : '';
  const baseUrl = getReturnBase(url, lang);
  const downloadUrl = `${baseUrl}?folio=${encodeURIComponent(folio)}${tokenParam}&accion=descargar`;
  const editUrl = `${baseUrl}?folio=${encodeURIComponent(folio)}${tokenParam}&accion=editar`;
  const deleteUrl = `${baseUrl}?folio=${encodeURIComponent(folio)}${tokenParam}&accion=eliminar`;
  const cal = buildCalendarLinks(payload, lang, folio);
  const fromEmail = env.EMAIL_FROM || 'Rutas Viajantes <rutasviajantes@owenmarin.com>';
  const isEn = lang === 'en';
  const isFullKit = plan === '15';

  let attachments = [];
  try {
    attachments = buildEmailAttachments(payload, folio, plan);
  } catch (err) {
    await logEvent(env, {
      folio,
      type: 'pdf_error',
      level: 'error',
      message: `Error generando PDFs para adjunto: ${String(err?.message || err)}`,
      isTest
    });
  }

  const attachedListHtml = attachments.length
    ? `<p style="margin:12px 0 6px;"><strong>${isEn ? 'Attached PDF files ready to print/save:' : 'Archivos PDF adjuntos listos para imprimir o guardar:'}</strong></p>
       <ul style="margin:0 0 14px;padding-left:18px;">${attachments.map(a => `<li>${escapeHtml(a.filename)}</li>`).join('')}</ul>`
    : '';

  const remindersHtml = (isFullKit && (cal.before48h || cal.departure))
    ? `<p style="margin:16px 0 8px;"><strong>${isEn ? 'Reminders (add to calendar):' : 'Recordatorios (agrega a tu calendario):'}</strong></p>
       <ul style="margin:0 0 16px;padding-left:18px;">
         ${cal.before48h ? `<li><a href="${escapeHtml(cal.before48h)}">${isEn ? '48 hours before arrival' : '48 horas antes del vuelo'}</a></li>` : ''}
         ${cal.departure ? `<li><a href="${escapeHtml(cal.departure)}">${isEn ? 'Scheduled departure date' : 'Fecha de salida programada'}</a></li>` : ''}
       </ul>`
    : '';

  const actionsHtml = `
    <p style="margin:20px 0;">
      <a href="${escapeHtml(downloadUrl)}" style="display:inline-block;padding:10px 16px;background:#007f5f;color:#fff;text-decoration:none;border-radius:6px;margin:0 8px 8px 0;">${isEn ? 'Open & download PDFs' : 'Abrir y descargar PDFs'}</a>
      ${isFullKit ? `<a href="${escapeHtml(editUrl)}" style="display:inline-block;padding:10px 16px;background:#0f766e;color:#fff;text-decoration:none;border-radius:6px;margin:0 8px 8px 0;">${isEn ? 'Edit folio (72 h)' : 'Editar folio (72 h)'}</a>` : ''}
      <a href="${escapeHtml(deleteUrl)}" style="display:inline-block;padding:10px 16px;background:#dc2626;color:#fff;text-decoration:none;border-radius:6px;margin:0 0 8px 0;">${isEn ? 'Delete my data now' : 'Eliminar mis datos ahora'}</a>
    </p>`;

  const hostDocsHtml = buildStaticDocsHtml(plan, 'host', lang);
  const guestDocsHtml = buildStaticDocsHtml(plan, 'guest', lang);

  const hostHtml = isEn
    ? `<h2>Your invitation letter folio is ready (${escapeHtml(folio)})</h2>
       <p>Hello <strong>${escapeHtml(payload.hostName || 'Host')}</strong>,</p>
       <p>Remember to print and sign the Spanish PDF letter in ink and share a copy of your ID and recent proof of address with <strong>${escapeHtml(payload.guestName || 'your guest')}</strong>.</p>
       <p><strong>Dates:</strong> ${escapeHtml(payload.dateIn || '—')} to ${escapeHtml(payload.dateOut || '—')} · <strong>Paper:</strong> ${escapeHtml((payload.paperSize || 'letter').toUpperCase())}</p>
       ${attachedListHtml}${hostDocsHtml}${remindersHtml}${actionsHtml}
       <p style="font-size:12px;color:#64748b;">Data is automatically purged 72 hours after creation. Full name and passport number remain locked for this folio.</p>`
    : `<h2>Tu folio de carta de invitación está listo (${escapeHtml(folio)})</h2>
       <p>Hola <strong>${escapeHtml(payload.hostName || 'Anfitrión')}</strong>,</p>
       <p>Recuerda imprimir y firmar la carta oficial en español con tinta y enviar a <strong>${escapeHtml(payload.guestName || 'tu invitado')}</strong> copia de tu identificación vigente y un comprobante de domicilio reciente (máx. 3 meses).</p>
       <p><strong>Fechas:</strong> ${escapeHtml(payload.dateIn || '—')} al ${escapeHtml(payload.dateOut || '—')} · <strong>Papel:</strong> ${escapeHtml((payload.paperSize || 'letter').toUpperCase())}</p>
       ${attachedListHtml}${hostDocsHtml}${remindersHtml}${actionsHtml}
       <p style="font-size:12px;color:#64748b;">Los datos se eliminan automáticamente a las 72 horas. El nombre completo y el número de pasaporte quedan bloqueados para este folio.</p>`;

  const guestHtml = isEn
    ? `<h2>Your travel documents for Mexico (${escapeHtml(folio)})</h2>
       <p>Hello <strong>${escapeHtml(payload.guestName || 'Traveler')}</strong>,</p>
       <p>Your host <strong>${escapeHtml(payload.hostName || 'Host')}</strong> (${escapeHtml(payload.hostPhone || '—')}) has prepared your invitation letter details for entry into Mexico.</p>
       <p><strong>Address:</strong> ${escapeHtml(payload.hostAddress || '—')}<br>
          <strong>Stay:</strong> ${escapeHtml(payload.dateIn || '—')} to ${escapeHtml(payload.dateOut || '—')}<br>
          <strong>Purpose:</strong> ${escapeHtml(payload.purpose || '—')}</p>
       ${isFullKit ? '<p>Your attached files include the official Spanish letter, the full English reference copy, and the mobile Pocket Card (save it offline on your phone before boarding).</p>' : ''}
       ${attachedListHtml}${guestDocsHtml}${remindersHtml}${actionsHtml}
       <p style="font-size:12px;color:#64748b;">Data is automatically purged 72 hours after creation.</p>`
    : `<h2>Tus documentos para viajar a México (${escapeHtml(folio)})</h2>
       <p>Hola <strong>${escapeHtml(payload.guestName || 'Viajero')}</strong>,</p>
       <p>Tu anfitrión <strong>${escapeHtml(payload.hostName || 'Anfitrión')}</strong> (${escapeHtml(payload.hostPhone || '—')}) preparó los datos de tu carta de invitación para tu ingreso a México.</p>
       <p><strong>Domicilio:</strong> ${escapeHtml(payload.hostAddress || '—')}<br>
          <strong>Estancia:</strong> ${escapeHtml(payload.dateIn || '—')} al ${escapeHtml(payload.dateOut || '—')}<br>
          <strong>Motivo:</strong> ${escapeHtml(payload.purpose || '—')}</p>
       ${isFullKit ? '<p>En los archivos adjuntos encontrarás la carta oficial en español, la copia espejo completa en inglés y tu Tarjeta de bolsillo (guárdala sin conexión en tu celular antes de abordar).</p>' : ''}
       ${attachedListHtml}${guestDocsHtml}${remindersHtml}${actionsHtml}
       <p style="font-size:12px;color:#64748b;">Los datos se eliminan automáticamente a las 72 horas.</p>`;

  const sendOne = async (to, subject, html) => {
    const bodyObj = { from: fromEmail, to: [to], subject, html };
    if (attachments.length) bodyObj.attachments = attachments;

    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(bodyObj)
    });
    if (!res.ok) {
      const txt = await res.text();
      await logEvent(env, { folio, type: 'email_error', level: 'error', message: `Resend ${res.status}: ${txt.slice(0, 300)}`, isTest });
      return false;
    }
    return true;
  };

  try {
    const tasks = [];
    if (draft.host_email) {
      tasks.push(sendOne(
        draft.host_email,
        isEn ? `[${folio}] Host instructions & PDFs — Mexico Invitation Letter` : `[${folio}] Instrucciones y PDFs para el anfitrión — Carta de Invitación`,
        hostHtml
      ));
    }
    if (draft.guest_email) {
      tasks.push(sendOne(
        draft.guest_email,
        isEn ? `[${folio}] Your Mexico trip PDFs & reminders` : `[${folio}] Tus documentos PDF y recordatorios para México`,
        guestHtml
      ));
    }
    const results = await Promise.all(tasks);
    const sentCount = results.filter(Boolean).length;
    if (sentCount > 0) {
      await logEvent(env, {
        folio,
        type: 'email_sent',
        level: 'info',
        message: `Enviados ${sentCount} correo(s) con ${attachments.length} PDF(s) adjuntos.`,
        isTest
      });
    }
  } catch (err) {
    await logEvent(env, { folio, type: 'email_error', level: 'error', message: String(err?.message || err), isTest });
  }
}

async function confirmPaidFolio(env, url, ctx, { code, ledger, draft, txId, amountTotal, currency, isTest }) {
  if (!ledger) {
    await logEvent(env, {
      folio: code,
      type: 'stripe_webhook_missing_folio',
      level: 'error',
      message: 'Pago confirmado en Stripe pero el folio no existe en folios_ledger.',
      isTest,
      ctx
    });
    return { ok: false, updated: false, reason: 'missing_folio' };
  }

  const expectedCents = Math.round(Number(ledger.amount_usd) * 100);
  const receivedCurrency = String(currency || '').toLowerCase();
  if (receivedCurrency !== 'usd' || Number(amountTotal) !== expectedCents) {
    await logEvent(env, {
      folio: code,
      type: 'stripe_amount_mismatch',
      level: 'error',
      message: `Esperado ${expectedCents} USD, recibido ${amountTotal} ${receivedCurrency.toUpperCase()}`,
      isTest,
      ctx
    });
    return { ok: false, updated: false, reason: 'amount_mismatch' };
  }

  const hasDraft = !!draft;
  const draftActive = hasDraft && draft.expires_at > Date.now();
  if (!hasDraft) {
    await logEvent(env, {
      folio: code,
      type: 'stripe_paid_missing_draft',
      level: 'error',
      message: 'Pago confirmado en Stripe pero drafts_temp no existe (expirado o eliminado).',
      isTest,
      ctx
    });
  } else if (!draftActive) {
    await logEvent(env, {
      folio: code,
      type: 'stripe_paid_expired_draft',
      level: 'warn',
      message: 'Pago confirmado en Stripe pero drafts_temp ya superó las 72 h.',
      isTest,
      ctx
    });
  }

  const payload = hasDraft ? JSON.parse(draft.payload_json || '{}') : {};
  const cfg = await getAppConfig(env);
  const now = Date.now();
  const lockName = normalizeIdentity(payload.guestName);
  const lockPass = normalizeIdentity(payload.guestPassport);

  const upd = await env.DB.prepare(
    `UPDATE folios_ledger
     SET provider = 'stripe',
         provider_tx_id = ?,
         payment_status = 'paid',
         paid_at = ?,
         currency_rate_mxn = ?,
         is_test = ?,
         identity_lock_name = COALESCE(NULLIF(?, ''), identity_lock_name),
         identity_lock_pass = COALESCE(NULLIF(?, ''), identity_lock_pass)
     WHERE folio = ? AND payment_status != 'paid'`
  ).bind(txId, now, cfg.usd_mxn_rate, isTest, lockName, lockPass, code).run();

  if (upd.meta?.changes > 0) {
    await logEvent(env, {
      folio: code,
      type: 'stripe_paid',
      level: 'info',
      message: `Pago confirmado (${Number(amountTotal) / 100} USD)`,
      isTest,
      ctx
    });
    if (ctx?.waitUntil) {
      if (draftActive) {
        ctx.waitUntil(sendDifferentiatedEmails(env, url, { folio: code, plan: ledger.plan, lang: ledger.lang, isTest }));
      }
      ctx.waitUntil(
        notifyTelegramEvent(env, {
          type: 'paid',
          folio: code,
          plan: ledger.plan,
          amountUsd: Number(amountTotal) / 100,
          lang: ledger.lang,
          provider: 'stripe',
          isTest
        }).catch(() => {})
      );
    }
    return { ok: true, updated: true };
  }
  return { ok: true, updated: false };
}

async function purgeExpired(env) {
  const now = Date.now();
  await env.DB.prepare('DELETE FROM drafts_temp WHERE expires_at <= ?').bind(now).run();
}

/* =========================================================================
   ROUTER PRINCIPAL
   ========================================================================= */

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const BASE_PATH = '/apps/carta-invitacion-mexico';
    const isUnderBase = url.pathname === BASE_PATH || url.pathname.startsWith(BASE_PATH + '/');

    if (url.pathname === BASE_PATH) {
      return Response.redirect(url.origin + BASE_PATH + '/' + url.search, 301);
    }

    const path = isUnderBase
      ? (url.pathname.slice(BASE_PATH.length) || '/')
      : url.pathname;

    // Evita que env.ASSETS redirija /en o /admin perdiendo el subdirectorio BASE_PATH
    if (path === '/en') {
      const prefix = isUnderBase ? BASE_PATH : '';
      return Response.redirect(url.origin + prefix + '/en/' + url.search, 301);
    }
    if (path === '/admin') {
      const prefix = isUnderBase ? BASE_PATH : '';
      return Response.redirect(url.origin + prefix + '/admin/' + url.search, 301);
    }

    // 1. Catálogo de aeropuertos
    if (path === '/api/aeropuertos' && request.method === 'GET') {
      return jsonResponse({ ok: true, airports: airportsData });
    }

    // 2. Crear borrador y folio único (gratis sin correo o previo a pago)
    if (path === '/api/folio' && request.method === 'POST') {
      let body;
      try {
        const raw = await request.text();
        if (raw.length > MAX_PAYLOAD_BYTES) return jsonResponse({ ok: false, error: 'Payload demasiado grande.' }, 413);
        body = JSON.parse(raw);
      } catch {
        return jsonResponse({ ok: false, error: 'JSON inválido.' }, 400);
      }

      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return jsonResponse({ ok: false, error: 'Cuerpo de solicitud inválido.' }, 400);
      }

      if (env.TURNSTILE_SECRET) {
        const token = String(body.turnstileToken || '');
        if (!token) {
          return jsonResponse({ ok: false, error: 'Por favor completa la verificación de seguridad.' }, 400);
        }
        try {
          const verifyRes = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              secret: env.TURNSTILE_SECRET,
              response: token,
              remoteip: request.headers.get('CF-Connecting-IP') || ''
            })
          });
          if (!verifyRes.ok) {
            await logEvent(env, { type: 'turnstile_error', level: 'error', message: `Turnstile HTTP ${verifyRes.status}`, ctx });
            return jsonResponse({ ok: false, error: 'No se pudo validar la verificación de seguridad. Intenta de nuevo.' }, 502);
          }
          const verifyData = await verifyRes.json();
          if (!verifyData.success) {
            return jsonResponse({ ok: false, error: 'Verificación anti-bot inválida. Intenta de nuevo.' }, 403);
          }
        } catch (err) {
          await logEvent(env, { type: 'turnstile_error', level: 'error', message: String(err?.message || err), ctx });
          return jsonResponse({ ok: false, error: 'Error al validar la verificación de seguridad. Intenta de nuevo.' }, 502);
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
          const sessionToken = await buildSessionToken(env, folio, expiresAt);
          if (!sessionToken) {
            await logEvent(env, { folio, type: 'session_secret_missing', level: 'error', message: 'No hay SESSION_SECRET configurado para firmar la sesión.', isTest, ctx });
          }
          if (plan === 'free' && ctx?.waitUntil) {
            ctx.waitUntil(
              notifyTelegramEvent(env, {
                type: 'free_created',
                folio,
                plan: 'free',
                amountUsd: 0,
                lang,
                provider: 'none',
                isTest
              }).catch(() => {})
            );
          }
          // Plan 'free' no envía correo para ahorrar cuota; entrega folio y enlace directo en navegador.
          return jsonResponse({
            ok: true,
            folio,
            expiresAt,
            plan,
            amountUsd,
            sessionToken,
            downloadUrls: buildDownloadUrls(folio, plan, 'draft', sessionToken)
          }, 201);
        } catch (err) {
          const msg = String(err?.message || err);
          const isUnique = /UNIQUE constraint|SQLITE_CONSTRAINT/i.test(msg);
          if (!isUnique || attempt === 4) {
            await logEvent(env, { type: 'folio_create_error', level: 'error', message: msg.slice(0, 400), isTest, ctx });
            return jsonResponse({
              ok: false,
              error: isUnique
                ? 'No se pudo generar un folio único. Intenta de nuevo.'
                : 'Error interno al crear el folio. Intenta de nuevo.'
            }, 500);
          }
        }
      }
    }

    // 3A. Abrir sesión autenticada de folio con correo o token (devuelve campos y enlaces PDF)
    const sessionMatch = path.match(/^\/api\/folio\/([^/]+)\/session$/);
    if (sessionMatch && request.method === 'POST') {
      const code = decodeURIComponent(sessionMatch[1]).trim().toUpperCase();
      if (!isValidFolioCode(code)) {
        return jsonResponse({ ok: false, error: 'Formato de folio inválido.' }, 400);
      }
      let body = {};
      try {
        const raw = await request.text();
        if (raw.length > 5000) return jsonResponse({ ok: false, error: 'Payload demasiado grande.' }, 413);
        body = raw.trim() ? JSON.parse(raw) : {};
      } catch {
        return jsonResponse({ ok: false, error: 'JSON inválido.' }, 400);
      }

      const ledger = await env.DB.prepare(
        'SELECT folio, plan, payment_status, lang FROM folios_ledger WHERE folio = ?'
      ).bind(code).first();
      if (!ledger) {
        return jsonResponse({ ok: false, error: 'Folio no encontrado.' }, 404);
      }

      const draft = await env.DB.prepare(
        'SELECT payload_json, host_email, guest_email, expires_at FROM drafts_temp WHERE folio = ?'
      ).bind(code).first();
      if (!draft || draft.expires_at <= Date.now()) {
        return jsonResponse({ ok: false, error: 'El folio expiró o sus datos personales ya fueron eliminados.' }, 410);
      }

      const providedToken = String(body.token || body.sessionToken || request.headers.get('X-Session-Token') || '');
      const validToken = await verifySessionToken(env, code, draft.expires_at, providedToken);
      const validEmail = emailMatchesDraft(draft, body.email);

      if (!validToken && !validEmail) {
        return jsonResponse({ ok: false, error: 'El correo no coincide con este folio.' }, 403);
      }

      const sessionToken = await buildSessionToken(env, code, draft.expires_at);
      const canEdit = ledger.plan === '15' && ledger.payment_status === 'paid';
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
        active: true,
        sessionValid: true,
        sessionToken,
        canEdit,
        editsLeft,
        expiresAt: draft.expires_at,
        fields: JSON.parse(draft.payload_json || '{}'),
        downloadUrls: buildDownloadUrls(ledger.folio, ledger.plan, ledger.payment_status, sessionToken)
      });
    }

    // 3B. Descarga directa de PDFs generados por el servidor (es | en | pocket)
    const pdfMatch = path.match(/^\/api\/folio\/([^/]+)\/pdf\/(es|en|pocket)$/);
    if (pdfMatch && request.method === 'GET') {
      const code = decodeURIComponent(pdfMatch[1]).trim().toUpperCase();
      const docType = pdfMatch[2];
      if (!isValidFolioCode(code)) {
        return jsonResponse({ ok: false, error: 'Formato de folio inválido.' }, 400);
      }

      const ledger = await env.DB.prepare(
        'SELECT folio, plan, payment_status FROM folios_ledger WHERE folio = ?'
      ).bind(code).first();
      if (!ledger) {
        return jsonResponse({ ok: false, error: 'Folio no encontrado.' }, 404);
      }

      const draft = await env.DB.prepare(
        'SELECT payload_json, expires_at FROM drafts_temp WHERE folio = ?'
      ).bind(code).first();
      if (!draft || draft.expires_at <= Date.now()) {
        return jsonResponse({ ok: false, error: 'El folio expiró o fue eliminado.' }, 410);
      }

      const providedToken = url.searchParams.get('token') || request.headers.get('X-Session-Token') || '';
      const validToken = await verifySessionToken(env, code, draft.expires_at, providedToken);
      if (!validToken) {
        return jsonResponse({ ok: false, error: 'Enlace o sesión no válida. Consulta tu folio con tu correo para descargar.' }, 403);
      }

      if (docType === 'es' && ledger.plan !== 'free' && ledger.payment_status !== 'paid') {
        return jsonResponse({ ok: false, error: 'El pago de este folio aún no está confirmado.' }, 403);
      }
      if (docType === 'en' && (ledger.payment_status !== 'paid' || (ledger.plan !== '5' && ledger.plan !== '15'))) {
        return jsonResponse({ ok: false, error: 'La copia en inglés está disponible en los planes pagados (Carta Lista y Kit Completo).' }, 403);
      }
      if (docType === 'pocket' && (ledger.payment_status !== 'paid' || ledger.plan !== '15')) {
        return jsonResponse({ ok: false, error: 'La Pocket Card está disponible únicamente en el Kit Completo.' }, 403);
      }

      const payload = JSON.parse(draft.payload_json || '{}');
      const generated = generatePdfForDoc(docType, payload, code, ledger.plan, ledger.payment_status);
      if (!generated) {
        return jsonResponse({ ok: false, error: 'Documento inválido.' }, 400);
      }

      return new Response(generated.bytes, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${generated.filename}"`,
          'Cache-Control': 'no-store',
          ...SECURITY_HEADERS
        }
      });
    }

    // 3C. Consultar estado de folio (acepta ?token= o ?session_id= de Stripe)
    const folioMatch = path.match(/^\/api\/folio\/([^/]+)$/);
    if (folioMatch && request.method === 'GET') {
      const code = decodeURIComponent(folioMatch[1]).trim().toUpperCase();
      if (!isValidFolioCode(code)) {
        return jsonResponse({ ok: false, error: 'Formato de folio inválido.' }, 400);
      }

      const ledger = await env.DB.prepare(
        'SELECT folio, plan, amount_usd, payment_status, lang, is_test, created_at, deleted_at FROM folios_ledger WHERE folio = ?'
      ).bind(code).first();
      if (!ledger) {
        return jsonResponse({ ok: false, error: 'Folio no encontrado.' }, 404);
      }

      const draft = await env.DB.prepare(
        'SELECT payload_json, expires_at FROM drafts_temp WHERE folio = ?'
      ).bind(code).first();

      const active = !!draft && draft.expires_at > Date.now();
      const providedToken = url.searchParams.get('token') || request.headers.get('X-Session-Token') || '';
      let sessionValid = active && await verifySessionToken(env, code, draft.expires_at, providedToken);
      let currentStatus = ledger.payment_status;

      // Respaldo de verificación directa al volver de Stripe (?session_id=cs_...)
      const stripeSessionId = url.searchParams.get('session_id') || '';
      if (
        stripeSessionId &&
        env.STRIPE_SECRET_KEY &&
        ledger.plan !== 'free' &&
        /^cs_(test|live)_[A-Za-z0-9_]+$/.test(stripeSessionId)
      ) {
        try {
          const sRes = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(stripeSessionId)}`, {
            headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` }
          });
          if (sRes.ok) {
            const stripeSession = await sRes.json();
            const sessionFolio = String(stripeSession.metadata?.folio || stripeSession.client_reference_id || '').trim().toUpperCase();
            if (
              sessionFolio === code &&
              stripeSession.status === 'complete' &&
              stripeSession.payment_status === 'paid'
            ) {
              const isTest = stripeSession.livemode === false ? 1 : 0;
              const confirmed = await confirmPaidFolio(env, url, ctx, {
                code,
                ledger,
                draft,
                txId: stripeSession.payment_intent || stripeSession.id,
                amountTotal: stripeSession.amount_total,
                currency: stripeSession.currency,
                isTest
              });
              if (confirmed.ok) {
                currentStatus = 'paid';
                if (active) sessionValid = true;
              }
            }
          }
        } catch (err) {
          await logEvent(env, { folio: code, type: 'stripe_return_verify_error', level: 'warn', message: String(err?.message || err), isTest: ledger.is_test, ctx });
        }
      }

      const canEdit = ledger.plan === '15' && currentStatus === 'paid' && active;
      let editsLeft = 0;
      if (canEdit) {
        const cfg = await getAppConfig(env);
        const used = await getEditsUsed(env, code);
        editsLeft = Math.max(0, cfg.max_edits - used);
      }

      const response = {
        ok: true,
        folio: ledger.folio,
        plan: ledger.plan,
        status: currentStatus,
        active,
        sessionValid,
        canEdit,
        editsLeft,
        expiresAt: draft ? draft.expires_at : null
      };

      if (sessionValid) {
        const sessionToken = await buildSessionToken(env, code, draft.expires_at);
        response.sessionToken = sessionToken;
        response.fields = JSON.parse(draft.payload_json || '{}');
        response.downloadUrls = buildDownloadUrls(ledger.folio, ledger.plan, currentStatus, sessionToken);
      }

      return jsonResponse(response);
    }

    // 3D. Editar folio por 72 h (plan 15 pagado; sesión verificada; candado doble en guestName y guestPassport)
    if (folioMatch && request.method === 'PUT') {
      const code = decodeURIComponent(folioMatch[1]).trim().toUpperCase();
      if (!isValidFolioCode(code)) {
        return jsonResponse({ ok: false, error: 'Formato de folio inválido.' }, 400);
      }

      let body;
      try {
        const raw = await request.text();
        if (raw.length > MAX_PAYLOAD_BYTES) return jsonResponse({ ok: false, error: 'Payload demasiado grande.' }, 413);
        body = JSON.parse(raw);
      } catch {
        return jsonResponse({ ok: false, error: 'JSON inválido.' }, 400);
      }

      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return jsonResponse({ ok: false, error: 'Cuerpo de solicitud inválido.' }, 400);
      }

      const ledger = await env.DB.prepare(
        'SELECT folio, plan, payment_status, lang, is_test, identity_lock_name, identity_lock_pass FROM folios_ledger WHERE folio = ?'
      ).bind(code).first();

      if (!ledger) {
        return jsonResponse({ ok: false, error: 'Folio no encontrado.' }, 404);
      }
      if (ledger.plan !== '15' || ledger.payment_status !== 'paid') {
        return jsonResponse({ ok: false, error: 'La edición por 72 h está disponible únicamente para el Kit Completo pagado.' }, 403);
      }

      const draft = await env.DB.prepare(
        'SELECT payload_json, host_email, guest_email, expires_at FROM drafts_temp WHERE folio = ?'
      ).bind(code).first();

      if (!draft || draft.expires_at <= Date.now()) {
        return jsonResponse({ ok: false, error: 'El folio expiró o fue eliminado.' }, 410);
      }

      const providedToken = String(request.headers.get('X-Session-Token') || body.sessionToken || body.token || '');
      const validToken = await verifySessionToken(env, code, draft.expires_at, providedToken);
      const validEmail = emailMatchesDraft(draft, body.email);
      if (!validToken && !validEmail) {
        return jsonResponse({
          ok: false,
          error: 'Sesión no verificada. Consulta tu folio ingresando tu correo para habilitar la edición.'
        }, 401);
      }

      const prevPayload = JSON.parse(draft.payload_json || '{}');
      const incoming = body.fields && typeof body.fields === 'object' && !Array.isArray(body.fields) ? body.fields : {};

      // Fusión con datos previos para no vaciar campos omitidos por el cliente
      const merged = { ...prevPayload, ...incoming };
      let resolvedIata = prevPayload.airportIata || null;
      if (body.airportIata !== undefined) {
        resolvedIata = body.airportIata ? String(body.airportIata).toUpperCase().trim() : null;
      } else if (incoming.airportIata !== undefined) {
        resolvedIata = incoming.airportIata ? String(incoming.airportIata).toUpperCase().trim() : null;
      }
      merged.airportIata = resolvedIata || '';

      const cleaned = sanitizeFields(merged, '15', null);
      if (cleaned.error) {
        return jsonResponse({ ok: false, error: cleaned.error }, 400);
      }

      // Candado doble de identidad: bloquea cambio de nombre completo Y de número de pasaporte
      const lockedName = ledger.identity_lock_name || normalizeIdentity(prevPayload.guestName);
      const lockedPass = ledger.identity_lock_pass || normalizeIdentity(prevPayload.guestPassport);
      const candidateName = incoming.guestName !== undefined ? cleaned.data.guestName : prevPayload.guestName;
      const candidatePass = incoming.guestPassport !== undefined ? cleaned.data.guestPassport : prevPayload.guestPassport;

      if (lockedName && normalizeIdentity(candidateName) !== lockedName) {
        return jsonResponse({
          ok: false,
          error: 'No se puede cambiar el nombre completo de la persona invitada. Para otro viajero, genera un nuevo folio.'
        }, 403);
      }
      if (lockedPass && normalizeIdentity(candidatePass) !== lockedPass) {
        return jsonResponse({
          ok: false,
          error: 'No se puede cambiar el número de pasaporte de la persona invitada. Para otro viajero, genera un nuevo folio.'
        }, 403);
      }

      cleaned.data.guestName = prevPayload.guestName;
      cleaned.data.guestPassport = prevPayload.guestPassport;

      // Reserva atómica de cupo de edición en event_logs (sin alterar esquema D1)
      const cfg = await getAppConfig(env);
      const editTs = Date.now();
      const logSlot = await env.DB.prepare(
        `INSERT INTO event_logs (folio, event_type, level, message, is_test, created_at)
         SELECT ?, 'folio_edited', 'info', ?, ?, ?
         WHERE (SELECT COUNT(*) FROM event_logs WHERE folio = ? AND event_type = 'folio_edited') < ?`
      ).bind(
        code,
        `Edición de datos del folio (${cleaned.data.paperSize})`,
        ledger.is_test ? 1 : 0,
        editTs,
        code,
        cfg.max_edits
      ).run();

      if (!logSlot.meta?.changes) {
        return jsonResponse({ ok: false, error: `Se alcanzó el límite de ${cfg.max_edits} ediciones para este folio.` }, 429);
      }

      try {
        await env.DB.batch([
          env.DB.prepare('UPDATE drafts_temp SET payload_json = ? WHERE folio = ?')
            .bind(JSON.stringify(cleaned.data), code),
          env.DB.prepare('UPDATE folios_ledger SET airport_iata = ? WHERE folio = ?')
            .bind(cleaned.airportIata, code)
        ]);
      } catch (err) {
        await env.DB.prepare(
          "DELETE FROM event_logs WHERE folio = ? AND event_type = 'folio_edited' AND created_at = ?"
        ).bind(code, editTs).run();
        await logEvent(env, { folio: code, type: 'folio_edit_error', level: 'error', message: String(err?.message || err), isTest: ledger.is_test, ctx });
        return jsonResponse({ ok: false, error: 'No se pudieron guardar los cambios. Intenta de nuevo.' }, 500);
      }

      const usedNow = await getEditsUsed(env, code);
      const sessionToken = await buildSessionToken(env, code, draft.expires_at);
      return jsonResponse({
        ok: true,
        folio: code,
        updated: true,
        paperSize: cleaned.data.paperSize,
        editsLeft: Math.max(0, cfg.max_edits - usedNow),
        expiresAt: draft.expires_at,
        fields: cleaned.data,
        sessionToken,
        downloadUrls: buildDownloadUrls(code, '15', 'paid', sessionToken)
      });
    }

    // 4. Eliminación manual de datos (autenticada por token, correo o admin; conserva 'paid')
    if (folioMatch && request.method === 'DELETE') {
      const code = decodeURIComponent(folioMatch[1]).trim().toUpperCase();
      if (!isValidFolioCode(code)) {
        return jsonResponse({ ok: false, error: 'Formato de folio inválido.' }, 400);
      }

      const ledger = await env.DB.prepare(
        'SELECT folio, payment_status, is_test FROM folios_ledger WHERE folio = ?'
      ).bind(code).first();
      if (!ledger) {
        return jsonResponse({ ok: false, error: 'Folio no encontrado.' }, 404);
      }

      const draft = await env.DB.prepare(
        'SELECT host_email, guest_email, expires_at FROM drafts_temp WHERE folio = ?'
      ).bind(code).first();

      const isAdmin = isAdminAuthorized(request, env);
      let body = {};
      try {
        const raw = await request.text();
        if (raw && raw.trim() && raw.length <= 2000) body = JSON.parse(raw);
      } catch {
        body = {};
      }

      if (!isAdmin) {
        if (!draft || draft.expires_at <= Date.now()) {
          return jsonResponse({ ok: false, error: 'Los datos personales de este folio ya expiraron o fueron eliminados.' }, 410);
        }
        const providedToken = String(
          url.searchParams.get('token') ||
          request.headers.get('X-Session-Token') ||
          body.sessionToken ||
          body.token ||
          ''
        );
        const validToken = await verifySessionToken(env, code, draft.expires_at, providedToken);
        const validEmail = emailMatchesDraft(draft, body.email);
        if (!validToken && !validEmail) {
          return jsonResponse({
            ok: false,
            error: 'Sesión no verificada. Consulta tu folio con tu correo o usa el enlace recibido para eliminar tus datos.'
          }, 401);
        }
      }

      const now = Date.now();
      await env.DB.batch([
        env.DB.prepare('DELETE FROM drafts_temp WHERE folio = ?').bind(code),
        env.DB.prepare(
          "UPDATE folios_ledger SET payment_status = CASE WHEN payment_status = 'paid' THEN 'paid' ELSE 'deleted' END, deleted_at = COALESCE(deleted_at, ?) WHERE folio = ?"
        ).bind(now, code)
      ]);

      const deleteMsg = isAdmin
        ? 'Datos personales eliminados por administración.'
        : 'Datos personales eliminados manualmente por el usuario.';

      await logEvent(env, {
        folio: code,
        type: 'folio_deleted',
        level: 'info',
        message: deleteMsg,
        isTest: ledger.is_test,
        ctx
      });

      if (ctx?.waitUntil) {
        ctx.waitUntil(
          notifyTelegramEvent(env, {
            type: 'deleted',
            folio: code,
            message: deleteMsg,
            isTest: ledger.is_test
          }).catch(() => {})
        );
      }

      return jsonResponse({ ok: true, deleted: true, folio: code });
    }

    // 4A. Configuración pública vigente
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

    // 4B. STAGE: Simular pago aprobado (is_test = 1, envía correos con PDFs adjuntos)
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
        return jsonResponse({ ok: false, error: 'El folio es gratuito; crea un folio de plan Carta Lista (5) o Kit Completo (15) para simular pago.' }, 400);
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
        message: `Pago simulado en stage (plan ${ledger.plan}: $${ledger.amount_usd} USD)`,
        isTest: 1,
        ctx
      });

      if (ctx?.waitUntil) {
        ctx.waitUntil(sendDifferentiatedEmails(env, url, { folio: code, plan: ledger.plan, lang: ledger.lang, isTest: 1 }));
        ctx.waitUntil(
          notifyTelegramEvent(env, {
            type: 'paid',
            folio: code,
            plan: ledger.plan,
            amountUsd: Number(ledger.amount_usd || 0),
            lang: ledger.lang,
            provider: 'stage',
            isTest: 1
          }).catch(() => {})
        );
      }

      const sessionToken = await buildSessionToken(env, code, draft.expires_at);
      return jsonResponse({
        ok: true,
        folio: code,
        plan: ledger.plan,
        status: 'paid',
        isTest: true,
        providerTxId: fakeTx,
        sessionToken,
        downloadUrls: buildDownloadUrls(code, ledger.plan, 'paid', sessionToken)
      });
    }

    // 4C. STAGE: Limpiar registros de prueba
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

    // 4.3A. Crear sesión de Stripe Checkout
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
        'SELECT expires_at, host_email FROM drafts_temp WHERE folio = ?'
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
        success_url: `${returnBase}?folio=${encodeURIComponent(code)}&pago=ok&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${returnBase}?folio=${encodeURIComponent(code)}&pago=cancelado`,
        client_reference_id: code,
        'metadata[folio]': code,
        'metadata[plan]': ledger.plan,
        'line_items[0][quantity]': '1',
        'line_items[0][price_data][currency]': 'usd',
        'line_items[0][price_data][unit_amount]': String(unitAmount),
        'line_items[0][price_data][product_data][name]': productName
      });

      if (draft.host_email && isValidEmail(draft.host_email)) {
        form.set('customer_email', draft.host_email);
      }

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
          isTest: ledger.is_test,
          ctx
        });
        return jsonResponse({ ok: false, error: 'No se pudo iniciar el pago.' }, 502);
      }

      await env.DB.prepare(
        "UPDATE folios_ledger SET provider = 'stripe', provider_tx_id = ? WHERE folio = ?"
      ).bind(session.id, code).run();

      return jsonResponse({ ok: true, checkoutUrl: session.url, sessionId: session.id });
    }

    // 4.3B. Webhook oficial de Stripe (idempotente, valida monto/moneda y envía PDFs adjuntos)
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

      const isCompletedPaid = event.type === 'checkout.session.completed' && event.data?.object?.payment_status === 'paid';
      const isAsyncPaid = event.type === 'checkout.session.async_payment_succeeded';

      if (isCompletedPaid || isAsyncPaid) {
        const session = event.data?.object || {};
        const code = String(session.metadata?.folio || session.client_reference_id || '').trim().toUpperCase();
        if (isValidFolioCode(code)) {
          const ledger = await env.DB.prepare(
            'SELECT folio, plan, amount_usd, lang FROM folios_ledger WHERE folio = ?'
          ).bind(code).first();
          const draft = await env.DB.prepare(
            'SELECT payload_json, expires_at FROM drafts_temp WHERE folio = ?'
          ).bind(code).first();
          const isTest = session.livemode === false ? 1 : 0;

          await confirmPaidFolio(env, url, ctx, {
            code,
            ledger,
            draft,
            txId: session.payment_intent || session.id,
            amountTotal: session.amount_total,
            currency: session.currency,
            isTest
          });
        }
      }

      return jsonResponse({ received: true });
    }

    // 4.4. Panel admin, CMS, layout dinámico, tracking anónimo y webhook de Telegram
    const adminOrCmsRes = await handleAdminAndCmsRequest({
      request,
      env,
      ctx,
      path,
      url,
      helpers: {
        jsonResponse,
        isAdminAuthorized,
        getAppConfig,
        DEFAULT_CONFIG,
        logEvent,
        isValidFolioCode,
        SECURITY_HEADERS,
        HTML_CSP
      }
    });
    if (adminOrCmsRes) return adminOrCmsRes;

    // Corte explícito para rutas /api/* inexistentes (evita devolver HTML desde env.ASSETS)
    if (path === '/api' || path.startsWith('/api/')) {
      return jsonResponse({ ok: false, error: 'Ruta de API no encontrada.' }, 404);
    }

    // 5. Archivos estáticos
    const assetUrl = new URL(request.url);
    assetUrl.pathname = path;
    const assetRes = await env.ASSETS.fetch(new Request(assetUrl.toString(), request));
    const headers = new Headers(assetRes.headers);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
      headers.set(k, v);
    }

    const isAdminAsset = path === '/admin' || path.startsWith('/admin/');
    if (isAdminAsset) {
      headers.set('X-Robots-Tag', 'noindex, nofollow');
      headers.set('Cache-Control', 'no-store');
    }

    const contentType = headers.get('Content-Type') || '';
    if (contentType.includes('text/html')) {
      if (isAdminAsset) {
        headers.set('Content-Security-Policy', ADMIN_CSP);
        return new Response(assetRes.body, {
          status: assetRes.status,
          statusText: assetRes.statusText,
          headers
        });
      }

      if (!headers.has('Content-Security-Policy')) {
        headers.set('Content-Security-Policy', HTML_CSP);
      }

      if (assetRes.status === 200) {
        headers.set('Cache-Control', 'no-cache');
        headers.delete('Content-Length');
        headers.delete('Content-Encoding');
        headers.delete('ETag');
        const baseHtml = new Response(assetRes.body, {
          status: assetRes.status,
          statusText: assetRes.statusText,
          headers
        });
        const htmlLang = path === '/en' || path.startsWith('/en/') ? 'en' : 'es';
        return applyCmsAndAnalyticsToHtml({ response: baseHtml, env, lang: htmlLang });
      }
    }

    return new Response(assetRes.body, {
      status: assetRes.status,
      statusText: assetRes.statusText,
      headers
    });
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(purgeExpired(env));
    ctx.waitUntil(maybeSendScheduledTelegramSummary(env).catch(() => {}));
  }
};
