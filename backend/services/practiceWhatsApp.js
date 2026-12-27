/**
 * WhatsApp per practice — notify-only (migration 115).
 *
 * Each practice connects its OWN WhatsApp Business number (Meta Cloud API): either through Meta's
 * Embedded Signup (when the platform is a Meta Tech Provider: AC_META_APP_ID, AC_META_APP_SECRET,
 * AC_META_ES_CONFIG_ID) or by pasting the phone number id, WhatsApp Business Account id and a
 * permanent access token from their own Meta app. The token is stored encrypted.
 *
 * Notify-only: WhatsApp carries only "you have a new secure message — open AureonCare" alerts.
 * No message content, diagnosis or attachment is ever sent over WhatsApp or stored from it; the
 * conversation stays in AureonCare's encrypted messaging. Replies on WhatsApp get an automatic
 * answer pointing back to the app (with an emergency disclaimer).
 *
 * Who is alerted: patients and staff of THIS practice who verified their number by sending
 * "VERIFY <code>" from it to the practice's number (that message is also their opt-in), who have
 * not sent STOP, and who keep alerts on. Staff are alerted only while they are active members of
 * the practice. Doctors are never given each other's or patients' numbers: everyone talks to the
 * practice number, and the conversation happens in the app.
 */
const crypto = require('crypto');
const { encrypt, decrypt } = require('../utils/messageCrypto');
const { withTenant, assertSchema } = require('../db/tenantClient');

const GRAPH_VERSION = () => process.env.AC_META_GRAPH_VERSION || 'v21.0';
const VERIFY_TTL_MIN = 30;
const ALERT_DEBOUNCE_MIN = 15;     // at most one alert per thread and person in this window
const AUTO_REPLY_EVERY_HOURS = 12; // at most one "this number only sends alerts" reply per sender
const WINDOW_HOURS = 24;           // Meta's customer-service window for free-form messages

class WhatsAppError extends Error {
  constructor(message, status = 400, code = 'whatsapp_error') { super(message); this.status = status; this.code = code; }
}

// ── Graph API transport (replaceable in tests) ──────────────────────────────────────────────────
// Meta can be slow, above all when registering a new number (step after Embedded Signup); a
// timeout comes back as a plain Graph error so the practice sees what happened, not a bare 500.
let transport = async (method, path, { token, body, query, raw, headers, timeoutMs = 10000 } = {}) => {
  const url = new URL(`https://graph.facebook.com/${GRAPH_VERSION()}/${path.replace(/^\//, '')}`);
  for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v);
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...(headers || {}) },
      body: raw || (body ? JSON.stringify(body) : undefined),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const timedOut = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
    return { status: timedOut ? 504 : 502, ok: false, body: { error: { message: timedOut
      ? 'Meta did not answer in time. Check in WhatsApp Manager that the number has a payment method and is not still being set up, then try again.'
      : `Could not reach Meta (${e && e.message})` } } };
  }
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  return { status: res.status, ok: res.ok, body: json };
};
const setTransport = (fn) => { transport = fn; };
const graph = (...args) => transport(...args);
const graphError = (r) => (r && r.body && r.body.error && (r.body.error.error_user_msg || r.body.error.message)) || `HTTP ${r && r.status}`;

// ── helpers ─────────────────────────────────────────────────────────────────────────────────────
const digits = (v) => String(v || '').replace(/\D/g, '');
const peerHash = (phone) => crypto.createHash('sha256').update(`wa-peer:${digits(phone)}`).digest('hex');
const codeHash = (practiceId, code) => crypto.createHash('sha256').update(`wa-verify:${practiceId}:${code}`).digest('hex');
const appBase = () => (process.env.FRONTEND_URL || process.env.AC_FE_URL || '').split(',')[0].trim().replace(/\/+$/, '');

const embeddedSignupConfig = () => {
  const appId = process.env.AC_META_APP_ID;
  const configId = process.env.AC_META_ES_CONFIG_ID;
  return appId && configId && process.env.AC_META_APP_SECRET ? { appId, configId, graphVersion: GRAPH_VERSION() } : null;
};
const webhookConfigured = () => Boolean(process.env.AC_META_APP_SECRET && process.env.AC_WA_WEBHOOK_VERIFY_TOKEN);

const publicView = (row) => (row ? {
  connected: true,
  phoneNumberId: row.phone_number_id,
  wabaId: row.waba_id,
  displayPhoneNumber: row.display_phone_number,
  verifiedName: row.verified_name,
  mode: row.mode,
  templateName: row.template_name,
  templateLanguage: row.template_language,
  connectedVia: row.connected_via,
  connectedAt: row.connected_at,
  lastError: row.last_error,
  ownApp: Boolean(row.app_secret_ciphertext),
  // Shown only for a practice using its own Meta app: its webhook points at AureonCare with this token.
  webhookVerifyToken: row.app_secret_ciphertext ? row.webhook_verify_token : null,
} : { connected: false });

async function loadConnection(pool, practiceId) {
  const { rows: [row] } = await pool.query('SELECT * FROM public.practice_whatsapp WHERE practice_id = $1', [practiceId]);
  return row || null;
}
const tokenOf = (row) => decrypt({ ciphertext: row.token_ciphertext, iv: row.token_iv, tag: row.token_tag });

// ── connecting a number ─────────────────────────────────────────────────────────────────────────
/**
 * Check the number with Meta, subscribe the app to its WhatsApp Business Account (so its messages
 * reach our webhook), and save it for the practice. `via` is 'manual' or 'embedded'.
 */
async function connect(pool, practiceId, { phoneNumberId, wabaId, accessToken, appSecret, via = 'manual', userId = null }) {
  const phoneId = digits(phoneNumberId);
  const waba = wabaId ? digits(wabaId) : null;
  const token = String(accessToken || '').trim();
  if (!phoneId || phoneId.length < 6) throw new WhatsAppError('Enter the phone number ID from WhatsApp Manager (digits only).', 400, 'phone_number_id');
  if (wabaId && (!waba || waba.length < 6)) throw new WhatsAppError('The WhatsApp Business Account ID is digits only.', 400, 'waba_id');
  if (token.length < 20 || /\s/.test(token)) throw new WhatsAppError('Paste the full permanent access token.', 400, 'access_token');
  const secret = appSecret === undefined || appSecret === null ? '' : String(appSecret).trim();
  if (secret && !/^[0-9a-f]{32}$/i.test(secret)) throw new WhatsAppError('The app secret is 32 letters and digits (App settings → Basic → App secret).', 400, 'app_secret');

  const taken = await pool.query('SELECT practice_id FROM public.practice_whatsapp WHERE phone_number_id = $1 AND practice_id <> $2', [phoneId, practiceId]);
  if (taken.rowCount) throw new WhatsAppError('That WhatsApp number is already connected to another practice.', 409, 'number_taken');

  const info = await graph('GET', phoneId, { token, query: { fields: 'display_phone_number,verified_name' } });
  if (!info.ok) throw new WhatsAppError(`Meta did not accept these details: ${graphError(info)}`, 400, 'meta_rejected');

  let lastError = null;
  if (waba) {
    const sub = await graph('POST', `${waba}/subscribed_apps`, { token });
    if (!sub.ok) lastError = `Could not subscribe to the business account's messages: ${graphError(sub)}`;
  }
  const enc = encrypt(token);
  const sec = secret ? encrypt(secret) : null;
  const { rows: [row] } = await pool.query(
    `INSERT INTO public.practice_whatsapp (practice_id, phone_number_id, waba_id, display_phone_number, verified_name,
        token_ciphertext, token_iv, token_tag, token_key_version, connected_via, connected_by, connected_at, last_error,
        app_secret_ciphertext, app_secret_iv, app_secret_tag, webhook_verify_token, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now(),$12,$13,$14,$15,$16,now())
     ON CONFLICT (practice_id) DO UPDATE SET phone_number_id = EXCLUDED.phone_number_id, waba_id = EXCLUDED.waba_id,
        display_phone_number = EXCLUDED.display_phone_number, verified_name = EXCLUDED.verified_name,
        token_ciphertext = EXCLUDED.token_ciphertext, token_iv = EXCLUDED.token_iv, token_tag = EXCLUDED.token_tag,
        token_key_version = EXCLUDED.token_key_version, connected_via = EXCLUDED.connected_via, connected_by = EXCLUDED.connected_by,
        connected_at = now(), last_error = EXCLUDED.last_error,
        app_secret_ciphertext = EXCLUDED.app_secret_ciphertext, app_secret_iv = EXCLUDED.app_secret_iv, app_secret_tag = EXCLUDED.app_secret_tag,
        webhook_verify_token = COALESCE(EXCLUDED.webhook_verify_token, public.practice_whatsapp.webhook_verify_token), updated_at = now()
     RETURNING *`,
    [practiceId, phoneId, waba, (info.body && info.body.display_phone_number) || null, (info.body && info.body.verified_name) || null,
      enc.ciphertext, enc.iv, enc.tag, enc.keyVersion, via, userId, lastError,
      sec && sec.ciphertext, sec && sec.iv, sec && sec.tag, sec ? crypto.randomBytes(24).toString('hex') : null]);
  return publicView(row);
}

/**
 * Embedded Signup: the practice finished Meta's popup, which returned a one-time `code` plus the
 * phone number id and business account id it chose. Swap the code for the business's token, then
 * register the number for the Cloud API (a 6-digit two-step PIN the practice picks) and connect it.
 */
// ── the practice's own templates, created for it (one-click setup) ───────────────────────────────
/**
 * WhatsApp templates belong to one WhatsApp Business Account, so a practice's own number cannot
 * use AureonCare's. On connecting, AureonCare creates these two in the practice's account and
 * uses them from then on: nobody types a template name or a language code. WhatsApp reviews them
 * (usually minutes, at most 24 hours); the settings page shows where that stands.
 */
const PRACTICE_TEMPLATES = {
  alert: {
    name: 'aureoncare_message_alert',
    body: 'Hello, you have a new secure message from {{1}}. Please sign in to AureonCare at {{2}} to read it.',
    examples: ['Harbour Clinic', 'https://app.aureoncare.tech'],
  },
  // Used instead of `alert` when the practice's account already holds aureoncare_message_alert as
  // an APPROVED Marketing template: Meta never changes an approved template's category, and an
  // alert sent as Marketing is billed as marketing and can be held back. Worded as a plain account
  // notification, so it is reviewed as Utility.
  alertUtility: {
    name: 'aureoncare_secure_message_notice',
    body: 'You have a new secure message from {{1}} in your patient account. Sign in at {{2}} to read it. This is an automated account notification.',
    examples: ['Harbour Clinic', 'https://app.aureoncare.tech'],
    onlyWhenNeeded: true,
  },
  test: {
    name: 'aureoncare_connection_check',
    body: 'This is a test message from AureonCare. Your practice WhatsApp number is connected and ready to send alerts.',
    examples: [],
  },
};
const PRACTICE_TEMPLATE_LANG = 'en';
const ALERT_NAMES = [PRACTICE_TEMPLATES.alert.name, PRACTICE_TEMPLATES.alertUtility.name];

// ── AureonCare's message catalogue in the practice's own account ─────────────────────────────────
// Templates belong to one WhatsApp account, so a practice's number cannot send the ones in
// AureonCare's account. Every catalogue message (services/whatsappTemplates.js) is created in the
// practice's account too, under the same name, and the practice chooses which it uses
// (setup.whatsappPracticeTemplates; all of them until it chooses). A chosen, approved message
// then goes out from the practice's own number; anything else still goes from AureonCare's.
const catalogue = () => require('./whatsappTemplates');
const CATALOGUE_PREFIX = 'aureoncare_';
const SELECTION = 'whatsappPracticeTemplates';
const catalogueName = (key) => `${CATALOGUE_PREFIX}${catalogue().nameOf(key)}`;

async function practiceSetup(pool, practiceId) {
  const { rows: [p] } = await pool.query("SELECT COALESCE(setup, '{}'::jsonb) AS setup FROM public.practices WHERE id::text = $1::text", [practiceId]);
  return (p && p.setup) || {};
}
/** The catalogue keys the practice uses: its choice, or every one until it has chosen. */
function selectedKeys(setup) {
  const { KEYS } = catalogue();
  const chosen = setup && Array.isArray(setup[SELECTION]) ? setup[SELECTION] : null;
  return chosen ? KEYS.filter((k) => chosen.includes(k)) : KEYS.slice();
}
async function getSelection(pool, practiceId) { return selectedKeys(await practiceSetup(pool, practiceId)); }
async function setSelection(pool, practiceId, keys) {
  const { KEYS } = catalogue();
  if (!Array.isArray(keys)) throw new WhatsAppError('Choose the messages as a list.', 400, 'selection');
  const clean = KEYS.filter((k) => keys.includes(k));
  await pool.query(
    "UPDATE public.practices SET setup = jsonb_set(COALESCE(setup, '{}'::jsonb), $2::text[], $3::jsonb, true) WHERE id::text = $1::text",
    [practiceId, [SELECTION], JSON.stringify(clean)]);
  return clean;
}

/** Meta's example image for a header (the video-link QR code), uploaded once per setup. */
async function uploadExampleImage(token) {
  const appId = process.env.AC_META_APP_ID;
  if (!appId) throw new Error('AC_META_APP_ID is not set, so the example image for the video-link message cannot be uploaded');
  const png = await require('qrcode').toBuffer(`${appBase() || 'https://app.aureoncare.tech'}/s/Abc123Def456`, { type: 'png', width: 264, margin: 2 });
  const start = await graph('POST', `${appId}/uploads`, { token, timeoutMs: 15000, query: { file_name: 'qr-example.png', file_length: String(png.length), file_type: 'image/png' } });
  if (!start.ok || !start.body || !start.body.id) throw new Error(graphError(start));
  const up = await graph('POST', start.body.id, { token, raw: png, timeoutMs: 20000, headers: { Authorization: `OAuth ${token}`, file_offset: '0', 'Content-Type': 'application/octet-stream' } });
  if (!up.ok || !up.body || !up.body.h) throw new Error(graphError(up));
  return up.body.h;
}

const isCategoryMismatch = (r) => /2388026|doesn.t match the one that.s already associated/i.test(`${graphError(r)} ${r.body && r.body.error && r.body.error.error_subcode}`);
const isAlreadyThere = (r) => /already exists|duplicate|2388024/i.test(`${graphError(r)} ${r.body && r.body.error && r.body.error.error_subcode}`);

/**
 * Create AureonCare's templates in the practice's account: the alert and test messages always,
 * plus each catalogue message the practice uses (only those missing, when `existing` names are
 * given). Never throws; returns { ok, problems, created }.
 */
async function setupTemplates(pool, practiceId, { existing = null, known = null } = {}) {
  const conn = await loadConnection(pool, practiceId);
  if (!conn || !conn.waba_id) return { ok: false, reason: 'no_waba', problems: [], created: [] };
  const token = tokenOf(conn);
  const problems = [];
  const created = [];
  const have = (name) => existing && existing.has(name);
  const notes = [];
  let alertName = PRACTICE_TEMPLATES.alert.name;
  const post = (name, components) => graph('POST', `${conn.waba_id}/message_templates`, { token, timeoutMs: 15000,
    body: { name, language: PRACTICE_TEMPLATE_LANG, category: 'UTILITY', components } });
  // The name is already taken in this account under another category (usually Marketing).
  // Rejected or paused: Meta lets us change the category in place. Approved: it never does, so
  // the alert moves to a Utility replacement; a catalogue message keeps working as it is.
  const fixCategory = async (name) => {
    const found = await graph('GET', `${conn.waba_id}/message_templates`, { token, timeoutMs: 8000,
      query: { name, fields: 'id,name,status,category,language', limit: '20' } });
    const t = found.ok && found.body && Array.isArray(found.body.data)
      ? found.body.data.find((x) => x.name === name && String(x.language || '').split('_')[0] === PRACTICE_TEMPLATE_LANG) : null;
    if (!t) return { ok: false, error: graphError(found) || 'not found' };
    if (t.status !== 'APPROVED') {
      const r = await graph('POST', t.id, { token, timeoutMs: 15000, body: { category: 'UTILITY' } });
      return r.ok ? { ok: true, recategorised: true } : { ok: false, error: graphError(r) };
    }
    return { ok: false, approvedAs: t.category || 'MARKETING' };
  };
  const create = async (name, components, { isAlert = false } = {}) => {
    if (have(name)) return;
    const r = await post(name, components);
    if (r.ok) { created.push(name); return; }
    if (isAlreadyThere(r)) return;
    if (!isCategoryMismatch(r)) { problems.push(`${name}: ${graphError(r)}`); return; }
    const fix = await fixCategory(name);
    if (fix.ok) { created.push(name); notes.push(`${name}: category changed to Utility; WhatsApp is checking it again`); return; }
    if (!fix.approvedAs) { problems.push(`${name}: could not change its category (${fix.error})`); return; }
    if (!isAlert) { notes.push(`${name}: WhatsApp approved it as ${String(fix.approvedAs).toLowerCase()}, so it is billed that way`); return; }
    alertName = PRACTICE_TEMPLATES.alertUtility.name;
  };
  const bodyOf = (t) => { const b = { type: 'BODY', text: t.body }; if (t.examples.length) b.example = { body_text: [t.examples] }; return [b]; };
  if (conn.template_name === PRACTICE_TEMPLATES.alertUtility.name) alertName = PRACTICE_TEMPLATES.alertUtility.name;
  // Already approved as Marketing in this account: go straight to the Utility replacement.
  const account = known || await accountTemplates(conn).catch(() => null);
  const current = account && account.get(PRACTICE_TEMPLATES.alert.name);
  if (current && current.status === 'approved' && current.category && current.category !== 'utility'
      && (!conn.template_name || ALERT_NAMES.includes(conn.template_name))) alertName = PRACTICE_TEMPLATES.alertUtility.name;
  if (alertName === PRACTICE_TEMPLATES.alert.name) await create(PRACTICE_TEMPLATES.alert.name, bodyOf(PRACTICE_TEMPLATES.alert), { isAlert: true });
  if (alertName === PRACTICE_TEMPLATES.alertUtility.name) {
    const before = problems.length;
    await create(alertName, bodyOf(PRACTICE_TEMPLATES.alertUtility));
    if (problems.length === before && !have(alertName)) notes.push(`${PRACTICE_TEMPLATES.alert.name} is approved as Marketing in your WhatsApp account and WhatsApp does not change that, so alerts now use ${alertName} (Utility)`);
  }
  await create(PRACTICE_TEMPLATES.test.name, bodyOf(PRACTICE_TEMPLATES.test));
  const { CATALOGUE, metaComponents } = catalogue();
  let handle = null;
  for (const key of await getSelection(pool, practiceId)) {
    const name = catalogueName(key);
    if (have(name)) continue;
    try {
      if (CATALOGUE[key].header === 'IMAGE' && !handle) handle = await uploadExampleImage(token);
      await create(name, metaComponents(key, handle));
    } catch (e) { problems.push(`${name}: ${e.message}`); }
  }
  // Use our alert template unless the practice chose one of its own.
  await pool.query(
    `UPDATE public.practice_whatsapp SET template_name = $2, template_language = $3, updated_at = now()
      WHERE practice_id = $1 AND (template_name IS NULL OR template_name = ANY($4::text[]))`,
    [practiceId, alertName, PRACTICE_TEMPLATE_LANG, ALERT_NAMES]);
  await pool.query('UPDATE public.practice_whatsapp SET last_error = $2, updated_at = now() WHERE practice_id = $1',
    [practiceId, problems.length ? `Could not create WhatsApp messages: ${problems.join('; ')}`.slice(0, 1000) : null]);
  return { ok: problems.length === 0, problems, created, notes, alertName };
}

const STATUS_LABEL = { APPROVED: 'approved', PENDING: 'in_review', IN_APPEAL: 'in_review', REJECTED: 'rejected', PAUSED: 'paused', DISABLED: 'disabled' };
/** Every template in the practice's account in our language: name → { status, reason }. */
async function accountTemplates(conn) {
  const out = new Map();
  let after = null;
  for (let page = 0; page < 10; page += 1) {
    const r = await graph('GET', `${conn.waba_id}/message_templates`, { token: tokenOf(conn), timeoutMs: 8000,
      query: { fields: 'name,status,language,rejected_reason,category', limit: '200', ...(after ? { after } : {}) } });
    if (!r.ok) return page ? out : null;
    for (const x of (r.body && Array.isArray(r.body.data)) ? r.body.data : []) {
      if (String(x.language || '').split('_')[0] !== PRACTICE_TEMPLATE_LANG) continue;
      out.set(x.name, { status: STATUS_LABEL[x.status] || String(x.status || '').toLowerCase(), category: x.category ? String(x.category).toLowerCase() : null,
        reason: x.rejected_reason && x.rejected_reason !== 'NONE' ? x.rejected_reason : null });
    }
    after = r.body && r.body.paging && r.body.paging.next && r.body.paging.cursors && r.body.paging.cursors.after;
    if (!after) break;
  }
  return out;
}
const MISSING = { status: 'missing', reason: null };

/**
 * Where WhatsApp's review stands: { alert, test, catalogue: [{ key, name, label, use, selected,
 * status, reason }] }, or null when Meta could not be asked.
 */
async function templateStatus(conn, { pool = null, practiceId = null } = {}) {
  if (!conn || !conn.waba_id) return null;
  const found = await accountTemplates(conn);
  if (!found) return null;
  const out = {};
  for (const [k, t] of Object.entries(PRACTICE_TEMPLATES)) if (!t.onlyWhenNeeded) out[k] = found.get(t.name) || MISSING;
  // The alert in use: the Utility replacement once the practice has moved to it.
  if (conn.template_name === PRACTICE_TEMPLATES.alertUtility.name) out.alert = { ...(found.get(PRACTICE_TEMPLATES.alertUtility.name) || MISSING), name: PRACTICE_TEMPLATES.alertUtility.name };
  const { KEYS, CATALOGUE } = catalogue();
  const selected = pool && practiceId ? await getSelection(pool, practiceId) : KEYS;
  out.catalogue = KEYS.map((key) => ({ key, name: catalogueName(key), label: CATALOGUE[key].label || key, use: CATALOGUE[key].use || '',
    selected: selected.includes(key), ...(found.get(catalogueName(key)) || MISSING) }));
  return out;
}

/** Create whatever is missing for every connected practice (the daily job). Never throws. */
async function syncAllPractices(pool) {
  const summary = { practices: 0, created: 0, problems: 0 };
  let rows = [];
  try { ({ rows } = await pool.query("SELECT practice_id FROM public.practice_whatsapp WHERE waba_id IS NOT NULL AND mode <> 'off'")); } catch (e) {
    console.error('[whatsapp] template sync: could not list practices:', e.message);
    return summary;
  }
  for (const { practice_id: practiceId } of rows) {
    try {
      const conn = await loadConnection(pool, practiceId);
      const found = conn && await accountTemplates(conn);
      if (!found) continue;
      const out = await setupTemplates(pool, practiceId, { existing: new Set(found.keys()), known: found });
      summary.practices += 1; summary.created += out.created.length; summary.problems += out.problems.length;
    } catch (e) { console.error('[whatsapp] template sync failed for a practice:', e.message); }
  }
  return summary;
}

/**
 * Send catalogue message `tpl` ({ key, vars, buttonPayloads }) from the practice's own number when
 * it is connected and uses that message. `db` is tenant-scoped. Returns { sent, id } when it went
 * out that way, or null to send it from AureonCare's number instead. Never throws.
 */
async function practiceCatalogueRoute(db) {
  const { rows: [p] } = await db.query(
    `SELECT t.practice_id, COALESCE(p.setup, '{}'::jsonb) AS setup
       FROM control.tenants t JOIN public.practices p ON p.id::text = t.practice_id::text
      WHERE t.schema_name = current_schema() AND t.status = 'active'`);
  if (!p) return null;
  const conn = await loadConnection(db, p.practice_id);
  if (!conn || conn.mode === 'off' || !conn.waba_id) return null;
  return { conn, selected: selectedKeys(p.setup) };
}
/** Does the practice send catalogue message `key` from its own number? */
async function practiceUses(db, key) {
  try { const route = await practiceCatalogueRoute(db); return !!(route && route.selected.includes(key)); } catch { return false; }
}
async function sendCatalogue(db, to, tpl) {
  try {
    const T = catalogue();
    if (!db || !tpl || !T.CATALOGUE[tpl.key] || !digits(to)) return null;
    const route = await practiceCatalogueRoute(db);
    if (!route) return null;
    const attempt = async ({ key, vars, buttonPayloads }) => {
      if (!route.selected.includes(key)) return { ok: false, error: 'not chosen' };
      const values = T.valuesFor(key, vars);
      let headerImageUrl = null;
      if (T.CATALOGUE[key].header === 'IMAGE') {
        headerImageUrl = values.map((v) => require('./whatsappService').qrImageFor(String(v || ''))).find(Boolean) || null;
        if (!headerImageUrl) return { ok: false, error: 'no link for the QR code' };
      }
      const template = T.metaTemplatePayload({ prefix: CATALOGUE_PREFIX, lang: PRACTICE_TEMPLATE_LANG }, key, values, { headerImageUrl, buttonPayloads });
      return sendRaw(route.conn, { to: digits(to), type: 'template', template });
    };
    let r = await attempt(tpl);
    const fallback = T.CATALOGUE[tpl.key].fallback;
    if (!r.ok && fallback) r = await attempt({ key: fallback, vars: tpl.vars });
    if (r.ok) return { sent: true, id: r.id, via: 'practice' };
    if (r.error !== 'not chosen') console.warn(`[whatsapp] practice number could not send "${tpl.key}" (${r.error}); sending from AureonCare's number instead`);
    return null;
  } catch (e) {
    console.error('[whatsapp] practice catalogue send failed:', e.message);
    return null;
  }
}

/** Plain words for the Graph errors a practice actually meets when sending. */
function friendlySendError(raw, { name, language } = {}) {
  const e = String(raw || '');
  if (/132001|template name does not exist/i.test(e)) {
    const ours = !name || Object.values(PRACTICE_TEMPLATES).some((t) => t.name === name);
    if (ours) return 'WhatsApp has not finished approving AureonCare\'s test message for your number. That usually takes a few minutes and at most 24 hours; try again later, or click "Set up again" if it says rejected.';
    return `Your practice's WhatsApp account has no approved template called "${name}" in language "${language}". Templates belong to one WhatsApp account, so AureonCare's or Meta's samples (such as welcome2aureoncare or hello_world) can't be sent from your number. Leave "Advanced" empty to send AureonCare's test message, or check the exact name and language in WhatsApp Manager.`;
  }
  if (/131030|not in allowed list/i.test(e)) return 'This is still a Meta test number, which can only message phones added in WhatsApp Manager → API Setup. Add the phone there, or connect your real number.';
  if (/131042|payment/i.test(e)) return 'WhatsApp needs a payment method for this number. Add one in WhatsApp Manager → Payment methods, then try again.';
  if (/133010|not registered/i.test(e)) return 'The number is not fully registered with WhatsApp yet. Click Connect WhatsApp again to finish setting it up.';
  if (/131026|undeliverable/i.test(e)) return 'WhatsApp could not deliver to that phone. Check the number has WhatsApp and is written with its country code.';
  if (/131047|re-engagement/i.test(e)) return 'More than 24 hours have passed since this person last wrote to you, so only an approved message can be sent.';
  if (/\(#190\)|access token|OAuth/i.test(e)) return 'The connection to WhatsApp has expired. Click Connect WhatsApp again.';
  return `WhatsApp did not accept the message: ${e}`;
}

/**
 * The part of Embedded Signup that needs AureonCare's Meta app secret: exchange the sign-up code
 * for the business's token and, with a PIN, register the number. → token. Used by
 * connectEmbedded below and, for installed servers, by AureonCare Connect in the cloud.
 */
async function exchangeEmbedded({ code, phoneNumberId, pin }) {
  const cfg = embeddedSignupConfig();
  if (!cfg) throw new WhatsAppError('WhatsApp Embedded Signup is not set up on this server yet. Connect with your own token instead.', 503, 'embedded_not_configured');
  if (!code) throw new WhatsAppError('Meta did not return a sign-up code. Try again.', 400, 'code');
  const ex = await graph('GET', 'oauth/access_token', { query: { client_id: cfg.appId, client_secret: process.env.AC_META_APP_SECRET, code: String(code) }, timeoutMs: 20000 });
  if (!ex.ok || !ex.body || !ex.body.access_token) throw new WhatsAppError(`Meta did not accept the sign-up: ${graphError(ex)}`, 400, 'meta_rejected');
  const token = ex.body.access_token;
  if (pin !== undefined && pin !== null && pin !== '') {
    if (!/^\d{6}$/.test(String(pin))) throw new WhatsAppError('The two-step verification PIN is 6 digits.', 400, 'pin');
    const reg = await graph('POST', `${digits(phoneNumberId)}/register`, { token, body: { messaging_product: 'whatsapp', pin: String(pin) }, timeoutMs: 25000 });
    if (!reg.ok) throw new WhatsAppError(`Meta could not register the number: ${graphError(reg)}`, 400, 'register_failed');
  }
  return token;
}

async function connectEmbedded(pool, practiceId, { code, phoneNumberId, wabaId, pin, userId }) {
  const token = await exchangeEmbedded({ code, phoneNumberId, pin });
  const view = await connect(pool, practiceId, { phoneNumberId, wabaId, accessToken: token, via: 'embedded', userId });
  await setupTemplates(pool, practiceId).catch((e) => console.error('[whatsapp] template setup failed:', e.message));
  return publicView(await loadConnection(pool, practiceId));
}

async function updateSettings(pool, practiceId, { mode, templateName, templateLanguage }) {
  const row = await loadConnection(pool, practiceId);
  if (!row) throw new WhatsAppError('Connect a WhatsApp number first.', 404, 'not_connected');
  if (mode !== undefined && !['notify_only', 'off'].includes(mode)) {
    throw new WhatsAppError(mode === 'relay' ? 'Two-way relay is not available yet; WhatsApp sends alerts only.' : 'Unknown mode.', 400, 'mode');
  }
  const tName = templateName === undefined ? row.template_name : (String(templateName || '').trim() || null);
  if (tName && !/^[a-z0-9_]{1,120}$/.test(tName)) throw new WhatsAppError('Template names are lower-case letters, digits and underscores, as in WhatsApp Manager.', 400, 'template_name');
  const tLang = templateLanguage === undefined ? row.template_language : (String(templateLanguage || '').trim() || null);
  if (tLang && !/^[a-z]{2,3}(_[A-Z]{2})?$/.test(tLang)) throw new WhatsAppError('Template language is a code such as en, en_US, fr or de.', 400, 'template_language');
  const { rows: [out] } = await pool.query(
    `UPDATE public.practice_whatsapp SET mode = $2, template_name = $3, template_language = $4, updated_at = now()
      WHERE practice_id = $1 RETURNING *`, [practiceId, mode || row.mode, tName, tLang || (tName ? 'en' : null)]);
  return publicView(out);
}

async function disconnect(pool, practiceId) {
  const { rowCount } = await pool.query('DELETE FROM public.practice_whatsapp WHERE practice_id = $1', [practiceId]);
  return { disconnected: rowCount > 0 };
}

// ── sending ─────────────────────────────────────────────────────────────────────────────────────
async function sendRaw(conn, payload) {
  const r = await graph('POST', `${conn.phone_number_id}/messages`, { token: tokenOf(conn), body: { messaging_product: 'whatsapp', ...payload } });
  const id = r.ok && r.body && Array.isArray(r.body.messages) && r.body.messages[0] && r.body.messages[0].id;
  return id ? { ok: true, id } : { ok: false, error: graphError(r) };
}
const sendText = (conn, to, text) => sendRaw(conn, { to: digits(to), type: 'text', text: { body: text, preview_url: false } });
const sendTemplate = (conn, to, params) => sendRaw(conn, {
  to: digits(to), type: 'template',
  template: { name: conn.template_name, language: { code: conn.template_language || 'en' },
    components: [{ type: 'body', parameters: params.map((p) => ({ type: 'text', text: String(p) })) }] },
});

// ── contacts: verification and choices ──────────────────────────────────────────────────────────
/**
 * Start (or restart) verification for a person in this practice. Returns the code and a wa.me link
 * that opens WhatsApp with "VERIFY <code>" addressed to the practice's number.
 */
/**
 * What a patient is told — and must accept — before switching WhatsApp alerts on, so the opt-in is
 * informed (GDPR explicit consent; under HIPAA, a patient's choice of a less secure channel after
 * being told the risk). Bump NOTICE_VERSION whenever the wording changes; the accepted version and
 * time are recorded on the contact.
 */
const NOTICE_VERSION = '2026-12-v1';
const patientNotice = (practiceName) => ({
  version: NOTICE_VERSION,
  points: [
    `Alerts are sent through WhatsApp, a service run by Meta. Meta receives your phone number and the fact that ${practiceName} sent you an alert, and handles them under its own terms — AureonCare and ${practiceName} do not control that.`,
    `Anyone who can see your phone or its notifications may see that ${practiceName} has contacted you.`,
    'Alerts never include what a message says. You read your messages by signing in to AureonCare.',
    'Do not send medical questions or personal details on WhatsApp — replies there are not read. In an emergency, call your local emergency number.',
    'You can stop at any time by replying STOP, or by removing your number here.',
  ],
});

async function startVerification(pool, db, practiceId, person, { acknowledgedNotice } = {}) {
  const conn = await loadConnection(pool, practiceId);
  if (!conn || conn.mode === 'off') throw new WhatsAppError('This practice has not turned on WhatsApp alerts.', 409, 'not_connected');
  const needsNotice = person.kind === 'patient';
  if (needsNotice && acknowledgedNotice !== NOTICE_VERSION) {
    throw new WhatsAppError('Please read and accept the notice about WhatsApp alerts first.', 400, 'notice_required');
  }
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  await db.query(
    `INSERT INTO whatsapp_contacts (person_kind, person_id, verify_code_hash, verify_expires_at, verify_attempts, notice_version, notice_accepted_at)
     VALUES ($1,$2,$3, now() + make_interval(mins => $4), 0, $5::varchar, CASE WHEN $5::varchar IS NULL THEN NULL ELSE now() END)
     ON CONFLICT (person_kind, person_id) DO UPDATE SET verify_code_hash = EXCLUDED.verify_code_hash,
       verify_expires_at = EXCLUDED.verify_expires_at, verify_attempts = 0,
       notice_version = COALESCE(EXCLUDED.notice_version, whatsapp_contacts.notice_version),
       notice_accepted_at = COALESCE(EXCLUDED.notice_accepted_at, whatsapp_contacts.notice_accepted_at), updated_at = now()`,
    [person.kind, person.id, codeHash(practiceId, code), VERIFY_TTL_MIN, needsNotice ? NOTICE_VERSION : null]);
  const number = digits(conn.display_phone_number);
  return {
    code,
    expiresInMinutes: VERIFY_TTL_MIN,
    practiceNumber: conn.display_phone_number,
    link: number ? `https://wa.me/${number}?text=${encodeURIComponent(`VERIFY ${code}`)}` : null,
  };
}

const maskPhone = (p) => (p ? `${String(p).slice(0, 4)}•••${String(p).slice(-3)}` : null);

async function contactStatus(pool, db, practiceId, person) {
  const conn = await loadConnection(pool, practiceId);
  const { rows: [c] } = await db.query('SELECT * FROM whatsapp_contacts WHERE person_kind = $1 AND person_id = $2', [person.kind, person.id]);
  let notice = null;
  if (person.kind === 'patient' && conn) {
    const { rows: [pr] } = await pool.query('SELECT name FROM public.practices WHERE id = $1', [practiceId]);
    notice = patientNotice((pr && pr.name) || 'your practice');
  }
  return {
    notice,
    noticeAccepted: Boolean(c && c.notice_version === NOTICE_VERSION),
    available: Boolean(conn && conn.mode !== 'off'),
    practiceNumber: conn ? conn.display_phone_number : null,
    verified: Boolean(c && c.verified_at),
    phone: c && c.verified_at ? maskPhone(c.phone_e164) : null,
    optedOut: Boolean(c && c.opted_out_at),
    notifyMessages: c ? c.notify_messages : true,
    pending: Boolean(c && !c.verified_at && c.verify_expires_at && new Date(c.verify_expires_at) > new Date()),
  };
}

async function setNotify(db, person, on) {
  const { rowCount } = await db.query(
    'UPDATE whatsapp_contacts SET notify_messages = $3, updated_at = now() WHERE person_kind = $1 AND person_id = $2',
    [person.kind, person.id, Boolean(on)]);
  return { updated: rowCount > 0 };
}

async function forget(db, person) {
  await db.query('DELETE FROM whatsapp_contacts WHERE person_kind = $1 AND person_id = $2', [person.kind, person.id]);
  return { removed: true };
}

// ── inbound (webhook) ───────────────────────────────────────────────────────────────────────────
const STOP_WORDS = new Set(['STOP', 'STOPP', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT', 'ARRET', 'ARRÊT', 'BAJA', 'ALTO', 'ABMELDEN']);
const START_WORDS = new Set(['START', 'UNSTOP', 'SUBSCRIBE', 'RESUME']);

const REPLIES = {
  verified: (practice) => `Thanks — your number is verified. ${practice} will let you know here when you have a new secure message. Messages themselves stay in AureonCare. Reply STOP at any time to stop these alerts.`,
  badCode: 'That code did not match or has expired. Ask for a new code in AureonCare and send it again.',
  stopped: 'You will no longer get WhatsApp alerts from this number. Reply START to turn them back on.',
  started: 'WhatsApp alerts are back on. Reply STOP at any time to stop them.',
  notifyOnly: (practice) => `This number only sends alerts from ${practice}; messages sent here are not read. Please use the secure messaging in AureonCare${appBase() ? ` (${appBase()})` : ''}. If this is an emergency, call your local emergency number now.`,
};

async function resolvePractice(pool, phoneNumberId) {
  const { rows: [row] } = await pool.query(
    `SELECT w.*, p.name AS practice_name, t.schema_name
       FROM public.practice_whatsapp w
       JOIN public.practices p ON p.id = w.practice_id
       JOIN control.tenants t ON t.practice_id = w.practice_id AND t.status = 'active'
      WHERE w.phone_number_id = $1`, [digits(phoneNumberId)]);
  if (!row) return null;
  try { assertSchema(row.schema_name); } catch { return null; }
  return row;
}

async function logEvent(db, ev) {
  const { rows: [row] } = await db.query(
    `INSERT INTO whatsapp_events (wa_message_id, direction, kind, status, contact_id, thread_id, peer_hash, error)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (wa_message_id) DO NOTHING RETURNING id`,
    [ev.waMessageId || null, ev.direction, ev.kind, ev.status || 'sent', ev.contactId || null, ev.threadId || null, ev.peerHash || null, ev.error || null]);
  return row || null;
}

async function reply(conn, db, to, text, kind) {
  const sent = await sendText(conn, to, text);
  await logEvent(db, { waMessageId: sent.id, direction: 'out', kind, status: sent.ok ? 'sent' : 'failed', peerHash: peerHash(to), error: sent.ok ? null : sent.error });
  return sent;
}

/**
 * A colleague's verified number is their WhatsApp number in My Preferences, with WhatsApp
 * notifications on; STOP switches them off and START back on. Patients keep their own settings.
 */
async function syncUserPreference(pool, contact, { number, on }) {
  if (!contact || contact.person_kind !== 'user' || !contact.person_id) return;
  try {
    const patch = { whatsappNotifications: !!on, ...(number ? { whatsappNumber: number } : {}) };
    await pool.query("UPDATE public.users SET preferences = COALESCE(preferences, '{}'::jsonb) || $2::jsonb WHERE id = $1",
      [contact.person_id, JSON.stringify(patch)]);
  } catch (e) { console.error('[whatsapp] could not update the colleague\'s preferences:', e.message); }
}

async function handleInbound(pool, conn, db, msg) {
  const from = digits(msg.from);
  if (!from) return 'ignored';
  const peer = peerHash(from);
  const first = await logEvent(db, { waMessageId: msg.id, direction: 'in', kind: 'inbound', status: 'received', peerHash: peer });
  if (!first) return 'duplicate'; // Meta retries deliveries

  const phone = `+${from}`;
  await db.query('UPDATE whatsapp_contacts SET last_inbound_at = now(), updated_at = now() WHERE phone_e164 = $1', [phone]);
  const text = msg.type === 'text' && msg.text ? String(msg.text.body || '').trim() : '';
  const word = text.toUpperCase().replace(/[.!]+$/, '');

  const verify = /^VERIFY\s+(\d{6})$/.exec(word);
  if (verify) {
    const { rows: [c] } = await db.query(
      `UPDATE whatsapp_contacts SET phone_e164 = $2, verified_at = now(), opted_in_at = now(), opted_out_at = NULL,
              last_inbound_at = now(), verify_code_hash = NULL, verify_expires_at = NULL, updated_at = now()
        WHERE verify_code_hash = $1 AND verify_expires_at > now() RETURNING id, person_kind, person_id`,
      [codeHash(conn.practice_id, verify[1]), phone]);
    if (c) {
      await syncUserPreference(pool, c, { number: phone, on: true });
      await reply(conn, db, from, REPLIES.verified(conn.practice_name), 'verify_ok');
      return 'verified';
    }
    await reply(conn, db, from, REPLIES.badCode, 'verify_failed');
    return 'verify_failed';
  }
  if (STOP_WORDS.has(word)) {
    const { rows: stopped } = await db.query('UPDATE whatsapp_contacts SET opted_out_at = now(), updated_at = now() WHERE phone_e164 = $1 RETURNING person_kind, person_id', [phone]);
    for (const c of stopped) await syncUserPreference(pool, c, { on: false });
    await reply(conn, db, from, REPLIES.stopped, 'opt_out');
    return 'opted_out';
  }
  if (START_WORDS.has(word)) {
    const { rows: started } = await db.query(
      'UPDATE whatsapp_contacts SET opted_out_at = NULL, opted_in_at = now(), updated_at = now() WHERE phone_e164 = $1 AND verified_at IS NOT NULL RETURNING person_kind, person_id', [phone]);
    for (const c of started) await syncUserPreference(pool, c, { number: phone, on: true });
    if (started.length) { await reply(conn, db, from, REPLIES.started, 'opt_in'); return 'opted_in'; }
  }
  // Anything else: notify-only — point them back to the app, at most once per AUTO_REPLY_EVERY_HOURS.
  const recent = await db.query(
    `SELECT 1 FROM whatsapp_events WHERE peer_hash = $1 AND kind = 'auto_reply' AND created_at > now() - make_interval(hours => $2) LIMIT 1`,
    [peer, AUTO_REPLY_EVERY_HOURS]);
  if (!recent.rowCount) await reply(conn, db, from, REPLIES.notifyOnly(conn.practice_name), 'auto_reply');
  return 'auto_reply';
}

const STATUS_ORDER = { sent: 1, delivered: 2, read: 3, failed: 4 };
async function handleStatus(db, st) {
  if (!st || !st.id || !STATUS_ORDER[st.status]) return;
  const err = st.status === 'failed' && Array.isArray(st.errors) && st.errors[0] ? String(st.errors[0].title || st.errors[0].message || st.errors[0].code).slice(0, 300) : null;
  await db.query(
    `UPDATE whatsapp_events SET status = $2, error = COALESCE($3, error), updated_at = now()
      WHERE wa_message_id = $1 AND (CASE status WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 WHEN 'read' THEN 3 WHEN 'failed' THEN 4 ELSE 0 END) < $4`,
    [st.id, st.status, err, STATUS_ORDER[st.status]]);
}

/**
 * Which numbers a delivery may speak for. Signed with AureonCare's app secret: any connected number.
 * Signed with a practice's own app secret (a practice on its own Meta app): only that practice's
 * number. Anything else: nothing (null → reject).
 */
async function authorisedNumbers(pool, rawBody, header, payload) {
  if (verifySignature(rawBody, header)) return 'all';
  const ids = new Set();
  for (const entry of (payload && Array.isArray(payload.entry) ? payload.entry : [])) {
    for (const change of (entry && entry.changes) || []) {
      const id = change && change.value && change.value.metadata && digits(change.value.metadata.phone_number_id);
      if (id) ids.add(id);
    }
  }
  if (!ids.size) return null;
  const { rows } = await pool.query(
    `SELECT phone_number_id, app_secret_ciphertext, app_secret_iv, app_secret_tag FROM public.practice_whatsapp
      WHERE phone_number_id = ANY($1::text[]) AND app_secret_ciphertext IS NOT NULL`, [[...ids]]);
  const ok = new Set();
  for (const r of rows) {
    const secret = decrypt({ ciphertext: r.app_secret_ciphertext, iv: r.app_secret_iv, tag: r.app_secret_tag });
    if (secret && verifySignature(rawBody, header, secret)) ok.add(r.phone_number_id);
  }
  return ok.size ? ok : null;
}

/** Meta's subscription check: AureonCare's verify token, or a practice's own (own-app practices). */
async function verifyTokenMatches(pool, token) {
  const t = String(token || '');
  if (!t) return false;
  const platform = process.env.AC_WA_WEBHOOK_VERIFY_TOKEN;
  if (platform) {
    const a = Buffer.from(t); const b = Buffer.from(platform);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
  }
  if (!/^[0-9a-f]{48}$/.test(t)) return false;
  try {
    return (await pool.query('SELECT 1 FROM public.practice_whatsapp WHERE webhook_verify_token = $1', [t])).rowCount > 0;
  } catch { return false; }
}

/** A verified webhook delivery from Meta. Routes each change to the practice whose number it names. */
async function handleWebhook(pool, payload, allowed = 'all') {
  const out = { processed: 0, ignored: 0 };
  if (!payload || payload.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) return out;
  for (const entry of payload.entry) {
    for (const change of (entry && entry.changes) || []) {
      const value = change && change.value;
      if (!value || change.field !== 'messages' || !value.metadata) { out.ignored += 1; continue; }
      if (allowed !== 'all' && !(allowed && allowed.has(digits(value.metadata.phone_number_id)))) { out.ignored += 1; continue; }
      // Appointment buttons (Confirm / Reschedule / Cancel) carry their own token, which names the
      // practice; they arrive on AureonCare's number (reminders are sent from it) or a practice's.
      const actions = require('./whatsappAppointmentActions');
      const buttonMsgs = (value.messages || []).filter(actions.isAppointmentButton);
      if (buttonMsgs.length) {
        const own = await resolvePractice(pool, value.metadata.phone_number_id);
        const send = own ? practiceReplier(own) : await platformReplier(pool);
        for (const msg of buttonMsgs) { await actions.handleButton(pool, msg, send); out.processed += 1; }
        value.messages = (value.messages || []).filter((m) => !actions.isAppointmentButton(m));
        if (!value.messages.length && !(value.statuses || []).length) continue;
      }
      const conn = await resolvePractice(pool, value.metadata.phone_number_id);
      if (!conn) { out.ignored += 1; continue; }
      await withTenant(pool, conn.schema_name, async (db) => {
        for (const st of value.statuses || []) { await handleStatus(db, st); out.processed += 1; }
        for (const msg of value.messages || []) { await handleInbound(pool, conn, db, msg); out.processed += 1; }
      });
    }
  }
  return out;
}

/** Answers sent from a practice's own number. */
const practiceReplier = (conn) => ({
  text: (to, body) => sendText(conn, to, body),
  buttons: (to, body, buttons) => sendRaw(conn, { to: digits(to), type: 'interactive',
    interactive: { type: 'button', body: { text: body },
      action: { buttons: buttons.map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title } })) } } }),
});
/** Answers sent from AureonCare's own number (AC_WA_* settings). */
async function platformReplier(pool) {
  const WhatsAppService = require('./whatsappService');
  const config = await WhatsAppService.getConfig(pool).catch(() => null);
  const svc = config && config.enabled !== false ? new WhatsAppService(config) : null;
  const none = async () => ({ ok: false, error: 'WhatsApp is not configured' });
  return svc
    ? { text: (to, body) => svc.sendMessage(to, body), buttons: (to, body, buttons) => svc.sendReplyButtons(to, body, buttons) }
    : { text: none, buttons: none };
}

/** Meta signs each delivery with the app secret: X-Hub-Signature-256: sha256=<hex HMAC of the raw body>. */
function verifySignature(rawBody, header, secret = process.env.AC_META_APP_SECRET) {
  if (!secret || !header || !/^sha256=[0-9a-f]{64}$/i.test(String(header))) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest();
  const given = Buffer.from(String(header).slice(7), 'hex');
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

// ── alerts for new secure messages ──────────────────────────────────────────────────────────────
/**
 * After a secure message is saved: alert the thread's other participants on WhatsApp — only those
 * verified, opted in and with alerts on; staff only while active members of the practice; at most
 * one alert per thread and person every ALERT_DEBOUNCE_MIN. No content: just the practice name and
 * a link. Inside Meta's 24-hour window a plain text is sent; outside it, the practice's approved
 * template (or nothing, if it has none). Never throws.
 */
async function notifyNewMessage(pool, { practiceId, schemaName, threadId, sender }) {
  try {
    if (!practiceId || !schemaName) return { sent: 0 };
    const conn = await loadConnection(pool, practiceId);
    if (!conn || conn.mode !== 'notify_only') return { sent: 0 };
    const { rows: [pr] } = await pool.query('SELECT name FROM public.practices WHERE id = $1', [practiceId]);
    const practiceName = (pr && pr.name) || 'Your practice';
    let sent = 0;
    await withTenant(pool, schemaName, async (db) => {
      const { rows } = await db.query(
        `SELECT c.*, p.participant_kind
           FROM message_thread_participants p
           JOIN whatsapp_contacts c ON c.person_kind = p.participant_kind AND c.person_id = p.participant_id
          WHERE p.thread_id = $1 AND COALESCE(p.is_active, true)
            AND NOT (p.participant_kind = $2 AND p.participant_id = $3)
            AND c.verified_at IS NOT NULL AND c.opted_out_at IS NULL AND c.notify_messages AND c.phone_e164 IS NOT NULL
            AND (c.person_kind = 'patient' OR EXISTS (
                  SELECT 1 FROM public.memberships m WHERE m.user_id = c.person_id AND m.practice_id = $4 AND m.status = 'active'))
            AND NOT EXISTS (SELECT 1 FROM whatsapp_events e WHERE e.contact_id = c.id AND e.thread_id = $1 AND e.kind = 'message_alert'
                             AND e.created_at > now() - make_interval(mins => $5))`,
        [threadId, sender.kind, sender.id, practiceId, ALERT_DEBOUNCE_MIN]);
      for (const c of rows) {
        const link = appBase() || 'AureonCare';
        const inWindow = c.last_inbound_at && Date.now() - new Date(c.last_inbound_at).getTime() < WINDOW_HOURS * 3600 * 1000;
        let result;
        if (inWindow) {
          result = await sendText(conn, c.phone_e164, `You have a new secure message from ${practiceName}. Sign in to AureonCare to read it: ${link}`);
        } else if (conn.template_name) {
          result = await sendTemplate(conn, c.phone_e164, [practiceName, link]);
        } else {
          result = { ok: false, skipped: true, error: 'Outside the 24-hour window and no approved template is set' };
        }
        await logEvent(db, { waMessageId: result.id, direction: 'out', kind: 'message_alert', status: result.ok ? 'sent' : (result.skipped ? 'skipped' : 'failed'),
          contactId: c.id, threadId, error: result.ok ? null : result.error });
        if (result.ok) {
          sent += 1;
          await db.query('UPDATE whatsapp_contacts SET last_notified_at = now() WHERE id = $1', [c.id]);
        }
      }
    });
    return { sent };
  } catch (e) {
    console.error('[whatsapp] alert failed:', e.message);
    return { sent: 0, error: e.message };
  }
}

/**
 * Send one approved template with no variables (Meta's "hello_world", or a welcome template the
 * practice made) to a number an admin types in. Used to check a connection, and for Meta's App
 * Review video. A template is required because the recipient has not written in the last 24 hours.
 */
async function sendTestMessage(pool, practiceId, { to, templateName, language }) {
  const conn = await loadConnection(pool, practiceId);
  if (!conn) throw new WhatsAppError('Connect a WhatsApp number first.', 409, 'not_connected');
  const num = digits(to);
  if (num.length < 8 || num.length > 15) throw new WhatsAppError('Enter the phone number in international format, e.g. +49 176 1234567.', 400, 'bad_number');
  // No template named: AureonCare's own check message, created in the practice's account on connecting.
  const name = String(templateName || PRACTICE_TEMPLATES.test.name).trim();
  if (!/^[a-z0-9_]{1,512}$/.test(name)) throw new WhatsAppError('Template names use lower-case letters, digits and underscores only.', 400, 'bad_template');
  const lang = String(language || (templateName ? 'en_US' : PRACTICE_TEMPLATE_LANG)).trim();
  if (!/^[a-z]{2,3}(_[A-Z]{2})?$/.test(lang)) throw new WhatsAppError('The language code looks like en_US or de.', 400, 'bad_language');
  const r = await sendRaw(conn, { to: num, type: 'template', template: { name, language: { code: lang } } });
  if (!r.ok) throw new WhatsAppError(friendlySendError(r.error, { name, language: lang }), 502, 'send_failed');
  return { sent: true, messageId: r.id, to: `+${num.slice(0, -4).replace(/\d/g, '•')}${num.slice(-4)}`, template: name, language: lang };
}

module.exports = {
  WhatsAppError, setTransport, embeddedSignupConfig, webhookConfigured, publicView,
  loadConnection, connect, connectEmbedded, exchangeEmbedded, updateSettings, disconnect, sendTestMessage,
  startVerification, contactStatus, setNotify, forget,
  handleWebhook, verifySignature, authorisedNumbers, verifyTokenMatches, notifyNewMessage,
  setupTemplates, templateStatus, friendlySendError, PRACTICE_TEMPLATES, ALERT_NAMES,
  getSelection, setSelection, syncAllPractices, sendCatalogue, practiceUses, catalogueName,
  NOTICE_VERSION,
  _internal: { codeHash, peerHash, digits, REPLIES },
};
