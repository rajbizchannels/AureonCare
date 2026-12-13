/**
 * SMS for one practice: appointment reminders (and a test message from Settings).
 *
 * Providers (Settings → Integrations → SMS, one dropdown):
 *   twilio   Account SID + Auth Token, and a sender: a phone number (+E.164) or a Messaging Service SID (MG…)
 *   vonage   API key + API secret, and a sender (phone number or alphanumeric sender ID where the country allows)
 * Saved in vendor_integration_settings (vendor_type 'sms'): client_id = SID / API key, client_secret sealed.
 * A practice with nothing saved falls back to the platform account when the server has
 * AC_SMS_TWILIO_SID, AC_SMS_TWILIO_TOKEN and AC_SMS_TWILIO_FROM set.
 *
 * Texts are opt-in only (the patient switches SMS on in the portal or app) and carry the minimum:
 * who and when, never the reason for the visit. "Reply STOP to opt out" is added to every text.
 * A carrier opt-out (Twilio error 21610, Vonage status 6/29 style refusals) turns the patient's SMS
 * preference off so the next run does not try again.
 */
const { seal, open } = require('../utils/secretBox');

const VENDOR = 'sms';
const PROVIDERS = {
  twilio: {
    label: 'Twilio',
    fields: [
      { key: 'account_sid', label: 'Account SID', column: 'client_id', required: true, pattern: '^AC[0-9a-fA-F]{32}$' },
      { key: 'auth_token', label: 'Auth Token', column: 'client_secret', secret: true, required: true },
      { key: 'from', label: 'Sender: phone number (+E.164) or Messaging Service SID (MG…)', required: true, pattern: '^(\\+[1-9][0-9]{6,14}|MG[0-9a-fA-F]{32})$' },
    ],
  },
  vonage: {
    label: 'Vonage',
    fields: [
      { key: 'api_key', label: 'API key', column: 'client_id', required: true, pattern: '^[0-9a-zA-Z]{6,16}$' },
      { key: 'api_secret', label: 'API secret', column: 'client_secret', secret: true, required: true },
      { key: 'from', label: 'Sender: phone number (+E.164) or sender ID (up to 11 letters)', required: true, pattern: '^(\\+[1-9][0-9]{6,14}|[A-Za-z0-9 ]{1,11})$' },
    ],
  },
};

const bad = (msg, extra = {}) => Object.assign(new Error(msg), { statusCode: 400, ...extra });

// ── Transport (tests replace it) ───────────────────────────────────────────────────────────
let transport = null; // async ({ url, auth, form }) => { status, json }
async function post({ url, auth, form }) {
  if (transport) return transport({ url, auth, form });
  const axios = require('axios');
  const r = await axios.post(url, new URLSearchParams(form).toString(), {
    auth, timeout: 15000, validateStatus: () => true,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  return { status: r.status, json: r.data };
}

// ── Configuration ──────────────────────────────────────────────────────────────────────────
async function loadRow(db) {
  const { rows: [r] } = await db.query('SELECT * FROM vendor_integration_settings WHERE vendor_type = $1', [VENDOR]);
  return r || null;
}

function platformConfig() {
  const e = process.env;
  if (!e.AC_SMS_TWILIO_SID || !e.AC_SMS_TWILIO_TOKEN || !e.AC_SMS_TWILIO_FROM) return null;
  return { provider: 'twilio', enabled: true, platform: true,
    values: { account_sid: e.AC_SMS_TWILIO_SID.trim(), auth_token: e.AC_SMS_TWILIO_TOKEN.trim(), from: e.AC_SMS_TWILIO_FROM.trim() } };
}

/** The practice's own account when switched on, else the platform's, else null. Secrets opened. */
async function loadConfig(db) {
  const r = await loadRow(db).catch((e) => { if (e.code === '42P01') return null; throw e; });
  const s = (r && r.settings) || {};
  const p = PROVIDERS[s.provider];
  if (r && p) {
    const values = { ...(s.values || {}) };
    for (const f of p.fields) if (f.column) values[f.key] = f.secret ? open(r[f.column]) : r[f.column];
    const own = { provider: s.provider, enabled: !!r.is_enabled, platform: false, values, row: r };
    if (own.enabled) return own;
    return { ...own, fallback: platformConfig() };
  }
  const plat = platformConfig();
  return plat ? { ...plat, row: null } : null;
}

/** The account texts go out on, or null when SMS is off for this practice. */
async function activeConfig(db) {
  const c = await loadConfig(db);
  if (!c) return null;
  if (c.enabled) return c;
  return c.fallback || null;
}

/** For the settings screen: secrets reported as set / not set, never returned. */
async function publicView(db) {
  const c = await loadConfig(db);
  const own = c && !c.platform ? c : null;
  const values = {}; const secretsSet = {};
  if (own) {
    for (const f of PROVIDERS[own.provider].fields) {
      if (f.secret) secretsSet[f.key] = !!own.values[f.key]; else values[f.key] = own.values[f.key] || '';
    }
  }
  return {
    provider: own ? own.provider : 'twilio', enabled: own ? own.enabled : false, values, secretsSet,
    platformAvailable: !!platformConfig(),
    active: !!(await activeConfig(db)),
    providers: Object.fromEntries(Object.entries(PROVIDERS).map(([k, v]) => [k, { label: v.label, fields: v.fields.map(({ column, ...f }) => f) }])),
    lastTestedAt: own && own.row ? own.row.last_tested_at : null,
    testStatus: own && own.row ? own.row.test_status : null,
    testMessage: own && own.row ? own.row.test_message : null,
  };
}

async function saveConfig(db, body = {}) {
  const provider = String(body.provider || '');
  const p = PROVIDERS[provider];
  if (!p) throw bad('Choose an SMS provider.');
  const prev = await loadConfig(db);
  const keep = prev && !prev.platform && prev.provider === provider ? prev.values : {};
  const incoming = body.values || {};
  const values = {};
  for (const f of p.fields) {
    const v = incoming[f.key];
    values[f.key] = f.secret && (v === undefined || v === '') ? keep[f.key] : (v == null ? '' : String(v).trim());
  }
  const enabled = !!body.enabled;
  const problems = [];
  for (const f of p.fields) {
    const has = !!values[f.key];
    if (has && f.pattern && !new RegExp(f.pattern).test(values[f.key])) problems.push(`${f.label.split(':')[0]} has the wrong format.`);
    if (enabled && f.required && !has) problems.push(`${f.label.split(':')[0]} is missing.`);
  }
  if (problems.length) throw bad(problems.join(' '), { problems });
  const cols = { client_id: null, client_secret: null };
  const plain = {};
  for (const f of p.fields) {
    if (f.column) cols[f.column] = values[f.key] ? (f.secret ? seal(values[f.key]) : values[f.key]) : null;
    else plain[f.key] = values[f.key];
  }
  await db.query(
    `INSERT INTO vendor_integration_settings (id, vendor_type, is_enabled, sandbox_mode, client_id, client_secret, settings, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, false, $3, $4, $5::jsonb, now(), now())
     ON CONFLICT (vendor_type) DO UPDATE SET is_enabled = EXCLUDED.is_enabled, client_id = EXCLUDED.client_id,
       client_secret = EXCLUDED.client_secret, settings = EXCLUDED.settings, updated_at = now()`,
    [VENDOR, enabled, cols.client_id, cols.client_secret, JSON.stringify({ provider, values: plain })]);
  return publicView(db);
}

// ── Phone numbers ──────────────────────────────────────────────────────────────────────────
// Calling codes for numbers saved without a "+": the practice's country decides.
const CALLING = {
  US: '1', CA: '1', GB: '44', IE: '353', DE: '49', AT: '43', CH: '41', FR: '33', BE: '32', NL: '31', LU: '352',
  ES: '34', PT: '351', IT: '39', SE: '46', NO: '47', DK: '45', FI: '358', PL: '48', CZ: '420', GR: '30',
  AE: '971', SA: '966', QA: '974', KW: '965', BH: '973', OM: '968', EG: '20', MA: '212', IN: '91', PK: '92',
  AU: '61', NZ: '64', SG: '65', ZA: '27', NG: '234', KE: '254', MX: '52', BR: '55',
};
const KEEPS_ZERO = new Set(['IT']); // Italian landlines keep the leading 0 after +39

/** → '+15551234567', or null when the number cannot be read as an international number. */
function toE164(raw, country) {
  if (!raw) return null;
  let s = String(raw).trim().replace(/[\s().-]/g, '');
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  if (s.startsWith('+')) return /^\+[1-9][0-9]{6,14}$/.test(s) ? s : null;
  if (!/^[0-9]{6,15}$/.test(s)) return null;
  const cc = CALLING[String(country || '').toUpperCase()];
  if (!cc) return null;
  if (cc === '1' && s.length === 11 && s.startsWith('1')) s = s.slice(1);
  if (s.startsWith('0') && !KEEPS_ZERO.has(String(country).toUpperCase())) s = s.slice(1);
  const out = `+${cc}${s}`;
  return /^\+[1-9][0-9]{6,14}$/.test(out) ? out : null;
}

async function practiceCountry(db) {
  try {
    const { rows: [p] } = await db.query(
      `SELECT p.country FROM control.tenants t JOIN public.practices p ON p.id::text = t.practice_id::text
        WHERE t.schema_name = current_schema() LIMIT 1`);
    const c = String((p && p.country) || '').trim();
    if (/^(us|usa|united states( of america)?)$/i.test(c)) return 'US';
    return c.length === 2 ? c.toUpperCase() : null;
  } catch { return null; }
}

// ── Sending ────────────────────────────────────────────────────────────────────────────────
const STOP_LINE = 'Reply STOP to opt out.';
const withStop = (text) => (/\bSTOP\b/.test(text) ? text : `${text} ${STOP_LINE}`);

/**
 * Send one text. → { sent: true, id } or throws with .code:
 *   'not_configured', 'bad_number', 'opted_out' (the carrier refuses: the patient replied STOP), 'provider_error'.
 */
async function send(db, to, text, { cfg: given } = {}) {
  const cfg = given || await activeConfig(db);
  if (!cfg) throw Object.assign(new Error('SMS is not set up for this practice.'), { statusCode: 409, code: 'not_configured' });
  const number = toE164(to, await practiceCountry(db));
  if (!number) throw Object.assign(new Error('The phone number is not in international format (+country code).'), { statusCode: 422, code: 'bad_number' });
  const body = withStop(String(text).slice(0, 600));
  const v = cfg.values;
  if (cfg.provider === 'twilio') {
    const form = { To: number, Body: body };
    if (/^MG/.test(v.from)) form.MessagingServiceSid = v.from; else form.From = v.from;
    const r = await post({ url: `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(v.account_sid)}/Messages.json`,
      auth: { username: v.account_sid, password: v.auth_token }, form });
    if (r.status >= 200 && r.status < 300 && r.json && r.json.sid) return { sent: true, id: r.json.sid, to: number };
    const code = r.json && r.json.code;
    if (code === 21610) throw Object.assign(new Error('The patient has opted out of texts (replied STOP).'), { code: 'opted_out' });
    throw Object.assign(new Error(`Twilio: ${(r.json && r.json.message) || `HTTP ${r.status}`}`), { code: 'provider_error', providerCode: code });
  }
  if (cfg.provider === 'vonage') {
    const r = await post({ url: 'https://rest.nexmo.com/sms/json',
      form: { api_key: v.api_key, api_secret: v.api_secret, from: v.from.replace(/^\+/, ''), to: number.slice(1), text: body } });
    const m = r.json && Array.isArray(r.json.messages) ? r.json.messages[0] : null;
    if (m && String(m.status) === '0') return { sent: true, id: m['message-id'], to: number };
    // Vonage: 6 = unroutable, 15 = illegal sender, 29 = non-whitelisted; "opted out" shows in error-text.
    if (m && /opt(ed)?[- ]?out|unsubscrib/i.test(m['error-text'] || '')) throw Object.assign(new Error('The patient has opted out of texts.'), { code: 'opted_out' });
    throw Object.assign(new Error(`Vonage: ${(m && m['error-text']) || `HTTP ${r.status}`}`), { code: 'provider_error', providerCode: m && m.status });
  }
  throw Object.assign(new Error('Unknown SMS provider.'), { code: 'not_configured' });
}

/** After the carrier reports STOP: switch the patient's SMS off so no run tries again. */
async function markOptedOut(db, patientId) {
  await db.query(
    `UPDATE notification_preferences SET is_enabled = false, opted_out_at = now(), updated_at = CURRENT_TIMESTAMP
      WHERE patient_id = $1 AND channel_type = 'sms'`, [patientId])
    .catch(() => db.query(`UPDATE notification_preferences SET is_enabled = false WHERE patient_id = $1 AND channel_type = 'sms'`, [patientId]));
}

/** Settings → Send a test text to the admin's own phone. Records the result like other vendors. */
async function testSend(db, to) {
  const cfg = await activeConfig(db);
  try {
    const r = await send(db, to, 'AureonCare test: SMS reminders are working.', { cfg });
    await db.query(`UPDATE vendor_integration_settings SET last_tested_at = now(), test_status = 'success', test_message = $2 WHERE vendor_type = $1`,
      [VENDOR, `Sent to ${r.to}`]).catch(() => {});
    return { ok: true, to: r.to, platform: !!(cfg && cfg.platform) };
  } catch (e) {
    await db.query(`UPDATE vendor_integration_settings SET last_tested_at = now(), test_status = 'failed', test_message = $2 WHERE vendor_type = $1`,
      [VENDOR, e.message]).catch(() => {});
    throw Object.assign(e, { statusCode: e.statusCode || 502 });
  }
}

module.exports = {
  VENDOR, PROVIDERS, loadConfig, activeConfig, publicView, saveConfig, send, testSend, markOptedOut, toE164, withStop,
  _setTransport: (fn) => { transport = fn; },
};
