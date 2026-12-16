/**
 * Speech-to-text for the AI scribe: a recorded visit (sent in short segments) becomes a transcript
 * the clinician reviews before the scribe drafts the note.
 *
 * The practice brings its own account (Settings → Speech-to-text), stored in
 * vendor_integration_settings (vendor_type 'speech_to_text'), key sealed:
 *   deepgram  Deepgram (nova-3-medical for English, nova-3 for other languages), speaker labels.
 *             Signs a HIPAA BAA; EU data residency through its EU host.
 *   openai    Any OpenAI-compatible /audio/transcriptions endpoint: OpenAI, Azure-style gateways,
 *             or a self-hosted Whisper server (faster-whisper, whisper.cpp). No speaker labels.
 *
 * Audio is never stored: it is passed to the provider in memory and dropped. Only a usage row
 * (size, length, provider) is kept, in scribe_transcriptions. The transcript goes back to the
 * clinician's screen and is kept only if they put it in the note.
 *
 *   status(db)                       { configured, provider, diarization, label }
 *   publicView(db) / saveConfig(db, body)
 *   transcribe(db, { audio, mimeType, language }) → { text, utterances[{ speaker, text, start, end }], seconds, diarization }
 *   recordConsent(req, body) / withdrawConsent(req, id) / validConsent(db, consentId, patientId)
 */
const { seal, open } = require('../utils/secretBox');

const VENDOR = 'speech_to_text';
const PROVIDERS = {
  deepgram: {
    label: 'Deepgram',
    diarization: true,
    fields: [
      { key: 'api_key', label: 'API key', column: 'client_secret', secret: true, required: true },
      { key: 'host', label: 'API host', placeholder: 'api.deepgram.com (or api.eu.deepgram.com)', pattern: '^[a-z0-9.-]+\\.[a-z]{2,}$' },
    ],
  },
  openai: {
    label: 'OpenAI-compatible (Whisper)',
    diarization: false,
    fields: [
      { key: 'api_key', label: 'API key', column: 'client_secret', secret: true },
      { key: 'base_url', label: 'Base URL', placeholder: 'https://api.openai.com/v1', pattern: '^https://[^\\s]+$', required: true },
      { key: 'model', label: 'Model', placeholder: 'whisper-1', required: true, pattern: '^[A-Za-z0-9._:/-]{1,80}$' },
    ],
  },
};
const MAX_BYTES = 4 * 1024 * 1024; // one segment (a few minutes at 32 kbit/s); serverless request limit is ~4.5 MB
const AUDIO_TYPES = /^audio\/(webm|ogg|mp4|m4a|x-m4a|mpeg|mp3|wav|x-wav|aac|3gpp)(;.*)?$/i;
const CONSENT_HOURS = 12;

const bad = (msg, status = 400, extra = {}) => Object.assign(new Error(msg), { statusCode: status, ...extra });

let transport = null; // tests: async ({ url, headers, body }) => { status, json }
const _setTransport = (fn) => { transport = fn; };
async function post(url, headers, body) {
  if (transport) return transport({ url, headers, body });
  const r = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(110000) });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 300) }; }
  return { status: r.status, json };
}

async function loadConfig(db) {
  const { rows: [r] } = await db.query('SELECT * FROM vendor_integration_settings WHERE vendor_type = $1', [VENDOR])
    .catch((e) => { if (e.code === '42P01') return { rows: [] }; throw e; });
  const s = (r && r.settings) || {};
  const p = PROVIDERS[s.provider];
  if (!r || !p) return null;
  const values = { ...(s.values || {}) };
  for (const f of p.fields) if (f.column) values[f.key] = f.secret ? open(r[f.column]) : r[f.column];
  return { provider: s.provider, enabled: !!r.is_enabled, values };
}

function usable(c) {
  if (!c || !c.enabled) return false;
  return PROVIDERS[c.provider].fields.every((f) => !f.required || c.values[f.key]);
}

async function status(db) {
  const c = await loadConfig(db);
  const ok = usable(c);
  return { configured: ok, provider: ok ? c.provider : null, label: ok ? PROVIDERS[c.provider].label : null, diarization: ok ? PROVIDERS[c.provider].diarization : false };
}

async function publicView(db) {
  const c = await loadConfig(db);
  const values = {}; const secretsSet = {};
  if (c) for (const f of PROVIDERS[c.provider].fields) { if (f.secret) secretsSet[f.key] = !!c.values[f.key]; else values[f.key] = c.values[f.key] || ''; }
  return {
    provider: c ? c.provider : 'deepgram', enabled: c ? c.enabled : false, values, secretsSet, active: usable(c),
    providers: Object.fromEntries(Object.entries(PROVIDERS).map(([k, v]) => [k, { label: v.label, diarization: v.diarization, fields: v.fields.map(({ column, ...f }) => f) }])),
  };
}

async function saveConfig(db, body = {}) {
  const provider = String(body.provider || '');
  const p = PROVIDERS[provider];
  if (!p) throw bad('Choose a speech-to-text provider.');
  const prev = await loadConfig(db);
  const keep = prev && prev.provider === provider ? prev.values : {};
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
    if (has && f.pattern && !f.secret && !new RegExp(f.pattern).test(values[f.key])) problems.push(`${f.label} has the wrong format.`);
    if (enabled && f.required && !has) problems.push(`${f.label} is missing.`);
  }
  if (problems.length) throw bad(problems.join(' '), 400, { problems });
  const plain = {}; let secret = null;
  for (const f of p.fields) { if (f.column) secret = values[f.key] ? seal(values[f.key]) : null; else plain[f.key] = values[f.key]; }
  await db.query(
    `INSERT INTO vendor_integration_settings (id, vendor_type, is_enabled, sandbox_mode, client_id, client_secret, settings, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, false, NULL, $3, $4::jsonb, now(), now())
     ON CONFLICT (vendor_type) DO UPDATE SET is_enabled = EXCLUDED.is_enabled, client_secret = EXCLUDED.client_secret,
       settings = EXCLUDED.settings, updated_at = now()`,
    [VENDOR, enabled, secret, JSON.stringify({ provider, values: plain })]);
  return publicView(db);
}

/** Deepgram's answer → utterances with speaker numbers (0, 1 …). */
function parseDeepgram(json) {
  const r = (json && json.results) || {};
  const utt = Array.isArray(r.utterances) ? r.utterances : [];
  const utterances = utt.map((u) => ({ speaker: Number.isInteger(u.speaker) ? u.speaker : null, text: String(u.transcript || '').trim(), start: u.start, end: u.end }))
    .filter((u) => u.text);
  const alt = r.channels && r.channels[0] && r.channels[0].alternatives && r.channels[0].alternatives[0];
  const text = utterances.length ? utterances.map((u) => u.text).join(' ') : String((alt && alt.transcript) || '').trim();
  return { text, utterances, seconds: json && json.metadata && Number(json.metadata.duration) || null, diarization: utterances.some((u) => u.speaker !== null) };
}

/**
 * Is this really audio? The declared type is the client's say-so; these are the first bytes
 * of the containers recorders produce (WebM/Matroska, Ogg, MP4/M4A/3GP, WAV, MP3, AAC).
 */
function looksLikeAudio(b) {
  if (!Buffer.isBuffer(b) || b.length < 12) return false;
  const at = (i, hex) => b.slice(i, i + hex.length / 2).toString('hex') === hex;
  if (at(0, '1a45dfa3')) return true; // WebM / Matroska
  if (b.slice(0, 4).toString('latin1') === 'OggS') return true;
  if (b.slice(4, 8).toString('latin1') === 'ftyp') return true; // MP4, M4A, 3GP
  if (b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WAVE') return true;
  if (b.slice(0, 3).toString('latin1') === 'ID3') return true; // MP3 with tags
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return true; // MPEG audio / ADTS AAC frame sync
  return false;
}

async function transcribe(db, { audio, mimeType, language = '' }) {
  const c = await loadConfig(db);
  if (!usable(c)) throw bad('Visit recording needs a speech-to-text account. An admin can add one under Settings → Speech-to-text.', 409);
  if (!Buffer.isBuffer(audio) || !audio.length) throw bad('No audio received.');
  if (audio.length > MAX_BYTES) throw bad('This recording segment is too large (over 4 MB).', 413);
  const mime = String(mimeType || '').split(';')[0];
  if (!AUDIO_TYPES.test(mime)) throw bad('Unsupported audio format.', 415);
  if (!looksLikeAudio(audio)) throw bad('This is not an audio recording.', 415);
  const lang = /^[a-z]{2}(-[A-Z]{2})?$/.test(String(language || '')) ? language : '';

  if (c.provider === 'deepgram') {
    const host = c.values.host || 'api.deepgram.com';
    const english = !lang || /^en/.test(lang);
    const q = new URLSearchParams({ model: english ? 'nova-3-medical' : 'nova-3', diarize: 'true', utterances: 'true', smart_format: 'true', punctuate: 'true' });
    if (lang) q.set('language', lang); else q.set('language', 'en');
    const r = await post(`https://${host}/v1/listen?${q}`, { Authorization: `Token ${c.values.api_key}`, 'Content-Type': mime }, audio);
    if (r.status === 401 || r.status === 403) throw bad('Deepgram refused the API key. Check it under Settings → Speech-to-text.', 502);
    if (r.status >= 400) throw bad(`Deepgram could not transcribe this segment (${(r.json && (r.json.err_msg || r.json.message)) || r.status}).`, 502);
    return { ...parseDeepgram(r.json), provider: 'deepgram' };
  }

  // OpenAI-compatible: multipart upload.
  const ext = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/m4a': 'm4a', 'audio/x-m4a': 'm4a', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/aac': 'aac', 'audio/3gpp': '3gp' }[mime.toLowerCase()] || 'webm';
  const form = new FormData();
  form.append('file', new Blob([audio], { type: mime }), `segment.${ext}`);
  form.append('model', c.values.model);
  form.append('response_format', 'verbose_json');
  if (lang) form.append('language', lang.slice(0, 2));
  const headers = c.values.api_key ? { Authorization: `Bearer ${c.values.api_key}` } : {};
  const r = await post(`${c.values.base_url.replace(/\/+$/, '')}/audio/transcriptions`, headers, form);
  if (r.status === 401 || r.status === 403) throw bad('The speech-to-text service refused the API key. Check it under Settings → Speech-to-text.', 502);
  if (r.status >= 400) throw bad(`The speech-to-text service could not transcribe this segment (${(r.json && r.json.error && r.json.error.message) || r.status}).`, 502);
  const text = String((r.json && r.json.text) || '').trim();
  return { text, utterances: text ? [{ speaker: null, text }] : [], seconds: r.json && Number(r.json.duration) || null, diarization: false, provider: 'openai' };
}

// ── consent ──────────────────────────────────────────────────────────────────────────────────
async function recordConsent(req, body = {}) {
  const patientId = String(body.patientId || '');
  if (!/^[0-9a-f-]{36}$/i.test(patientId)) throw bad('patientId is required.');
  const method = ['verbal', 'written', 'portal'].includes(body.method) ? body.method : null;
  if (!method) throw bad('Say how the patient agreed: verbal, written or portal.');
  const givenBy = ['patient', 'guardian', 'representative'].includes(body.givenBy) ? body.givenBy : 'patient';
  const { rows: [p] } = await req.db.query('SELECT id FROM patients WHERE id::text = $1', [patientId]);
  if (!p) throw bad('Patient not found.', 404);
  const appt = /^[0-9a-f-]{36}$/i.test(String(body.appointmentId || '')) ? body.appointmentId : null;
  const { rows: [row] } = await req.db.query(
    `INSERT INTO recording_consents (patient_id, appointment_id, method, given_by, recorded_by) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [patientId, appt, method, givenBy, req.user && req.user.id]);
  return presentConsent(row);
}

async function withdrawConsent(req, id) {
  const { rows: [row] } = await req.db.query(
    'UPDATE recording_consents SET withdrawn_at = COALESCE(withdrawn_at, now()) WHERE id::text = $1 RETURNING *', [id]);
  if (!row) throw bad('Consent not found.', 404);
  return presentConsent(row);
}

/** A consent counts for one sitting: same patient, not withdrawn, recorded in the last 12 hours. */
async function validConsent(db, consentId, patientId) {
  if (!/^[0-9a-f-]{36}$/i.test(String(consentId || ''))) return null;
  const { rows: [row] } = await db.query(
    `SELECT * FROM recording_consents WHERE id::text = $1 AND patient_id::text = $2 AND withdrawn_at IS NULL
        AND created_at > now() - make_interval(hours => $3)`, [consentId, patientId, CONSENT_HOURS]);
  return row || null;
}

const presentConsent = (r) => r && ({
  id: r.id, patientId: r.patient_id, appointmentId: r.appointment_id, method: r.method, givenBy: r.given_by,
  recordedBy: r.recorded_by, createdAt: r.created_at, withdrawnAt: r.withdrawn_at,
});

async function logUse(db, row) {
  await db.query(
    `INSERT INTO scribe_transcriptions (consent_id, patient_id, user_id, provider, segment, bytes, seconds, status, error)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [row.consentId, row.patientId, row.userId || null, row.provider, row.segment || 0, row.bytes || null, row.seconds || null, row.status, row.error ? String(row.error).slice(0, 300) : null])
    .catch((e) => console.error('[scribe] usage log failed:', e.message));
}

module.exports = {
  status, publicView, saveConfig, transcribe, parseDeepgram, recordConsent, withdrawConsent, validConsent, logUse,
  PROVIDERS, MAX_BYTES, AUDIO_TYPES, looksLikeAudio, _setTransport,
};
