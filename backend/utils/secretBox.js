/**
 * Integration secrets at rest: OAuth access and refresh tokens, client secrets, API keys and passwords
 * for connected services (video providers, cloud storage, calendar and social sign-in, vendor connectors).
 *
 * A sealed value is one string, so it fits the existing text columns and JSON settings:
 *   enc:v1:<iv base64>:<tag base64>:<ciphertext base64>
 * AES-256-GCM under the same server key as secure messages (utils/messageCrypto, AC_MSG_KEY).
 *
 * open() still returns a value written before encryption (plain text), so nothing breaks during the
 * change-over; `npm run secrets:encrypt` seals those, and every write from now on is sealed.
 */
const { encrypt, decrypt } = require('./messageCrypto');

const PREFIX = 'enc:v1:';
const isSealed = (v) => typeof v === 'string' && v.startsWith(PREFIX);

/** Seal a secret. null, undefined and '' are stored as they are; an already sealed value is not sealed twice. */
function seal(value) {
  if (value === null || value === undefined || value === '') return value;
  const s = String(value);
  if (isSealed(s)) return s;
  const e = encrypt(s);
  return `${PREFIX}${e.iv}:${e.tag}:${e.ciphertext}`;
}

/** The plain secret, from a sealed value or a legacy plain one. */
function open(value) {
  if (!isSealed(value)) return value;
  const [iv, tag, ciphertext] = value.slice(PREFIX.length).split(':');
  return decrypt({ ciphertext, iv, tag });
}

// Secret columns per table, and the keys inside JSON settings that hold secrets.
const COLUMNS = {
  telehealth_provider_settings: ['access_token', 'refresh_token', 'client_secret', 'api_key', 'api_secret', 'webhook_secret'],
  backup_provider_settings: ['client_secret'],
  vendor_integration_settings: ['api_key', 'api_secret', 'client_secret', 'password'],
  social_auth: ['access_token', 'refresh_token'],
};
const JSON_KEYS = ['access_token', 'refresh_token', 'client_secret', 'id_token', 'api_key', 'api_secret', 'password', 'accessToken', 'refreshToken', 'clientSecret'];

/** A copy of a JSON settings object with its secret keys sealed. */
function sealSettings(settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return settings;
  const out = { ...settings };
  for (const k of JSON_KEYS) if (out[k] !== undefined) out[k] = seal(out[k]);
  return out;
}
/** A copy of a JSON settings object with its secret keys opened. */
function openSettings(settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return settings;
  const out = { ...settings };
  for (const k of JSON_KEYS) if (out[k] !== undefined) out[k] = open(out[k]);
  return out;
}

/** A copy of a database row of `table` with its secret columns (and JSON settings) opened. */
function openRow(table, row) {
  if (!row) return row;
  const out = { ...row };
  for (const c of COLUMNS[table] || []) if (out[c] !== undefined) out[c] = open(out[c]);
  if (out.settings && typeof out.settings === 'object') out.settings = openSettings(out.settings);
  return out;
}

module.exports = { seal, open, isSealed, sealSettings, openSettings, openRow, COLUMNS, JSON_KEYS, PREFIX };
