// Visit recording for the AI scribe: consent, speech-to-text settings, transcription.
//
// The provider is stubbed in-process. Proves: nothing is sent without the patient's consent;
// consent covers one patient, one sitting, one practice, and stops when withdrawn; keys are sealed
// and never returned; Deepgram gets the medical model with speaker labels, other languages the
// general model; an OpenAI-compatible (self-hosted Whisper) endpoint works without a key; audio
// and text are not stored, only a usage row; oversized and non-audio uploads are refused.

const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4896';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_IDX_K = process.env.AC_IDX_K || crypto.randomBytes(32).toString('base64');
process.env.AC_PW_BREACH_CHECK = 'false';
process.env.FRONTEND_URL = 'https://app.example.test';
delete process.env.AC_ADMIN_EMAIL; delete process.env.AC_ADMIN_PHONE;
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const outbox = [];
const notify = require(path.join(BACKEND, 'services/notificationService.js'));
notify.sendEmail = async (to, subject, html) => { outbox.push({ to, subject, html }); return { sent: true }; };
const waSent = [];
notify.sendWhatsAppTo = async (phone, text) => { waSent.push({ phone, text }); };
const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const obj = (v) => v || {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (method, url, token, body) => {
  const r = await fetch(BASE + '/api' + url, { method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, body: b };
};
const report = (err) => {
  let failed = 0;
  for (const [n, c] of results) { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}`); if (!c) failed += 1; }
  if (err) { console.error(`\nSTOPPED: ${err.message || err}`); console.error(err); }
  else console.log(`\n${results.length - failed}/${results.length} checks passed.`);
  process.exit(err || failed ? 1 : 0);
};

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await sleep(250); } }
  const STT = require(path.join(BACKEND, 'services/speechToText.js'));
  const calls = [];
  let reply = null;
  STT._setTransport(async ({ url, headers, body }) => {
    const entry = { url, headers, body };
    if (body instanceof FormData) entry.form = Object.fromEntries([...body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : { size: v.size, type: v.type, name: v.name }]));
    calls.push(entry);
    return reply || { status: 200, json: { metadata: { duration: 42.5 }, results: { utterances: [
      { speaker: 0, transcript: 'What brings you in today?', start: 0, end: 2 },
      { speaker: 1, transcript: 'My lower back has hurt for two weeks.', start: 2.5, end: 5 }] } } };
  });
  const raw = async (url, token, buf, type = 'audio/webm') => {
    const r = await fetch(BASE + '/api' + url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': type }, body: buf });
    const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch { b = t; }
    return { status: r.status, body: b };
  };

  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const mk = async (label, roles) => {
    const t = await provisionTenant(pool, { name: `${label} ${RUN}` });
    const out = { t, T: t.tenant.schema_name };
    for (const role of roles) {
      const email = `${role}_${label}_${RUN}@example.com`.toLowerCase();
      const { rows: [u] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
        VALUES (gen_random_uuid(),$1,'Rec','Order',$2,'active',$3,$4,NOW()) RETURNING id`, [email, role, await bcrypt.hash(PW, 12), t.practiceId]);
      await pool.query(`INSERT INTO public.memberships (user_id, practice_id, role, status) VALUES ($1,$2,$3,'active') ON CONFLICT DO NOTHING`, [u.id, t.practiceId, role]);
      out[role] = { id: u.id, token: obj((await api('POST', '/auth/login', null, { email, password: PW })).body).token };
    }
    return out;
  };
  const A = await mk('Rec', ['admin', 'doctor', 'receptionist']);
  const O = await mk('RecOther', ['admin', 'doctor']);
  const pid = (await pool.query(`INSERT INTO ${A.T}.patients (id, first_name, last_name, mrn, date_of_birth, gender) VALUES (gen_random_uuid(), 'Ann', 'Audio', $1, '1970-01-01', 'female') RETURNING id`, [`REC-${RUN}`])).rows[0].id;
  // A WebM header followed by filler: the server checks the first bytes are really audio.
  const audio = Buffer.concat([Buffer.from('1a45dfa3', 'hex'), Buffer.alloc(2044, 7)]);

  // ── not set up ──
  const s0 = await api('GET', '/scribe/status', A.doctor.token);
  check('status: not configured yet', s0.status === 200 && s0.body.configured === false);
  check('front desk cannot use visit recording', (await api('GET', '/scribe/status', A.receptionist.token)).status === 403);
  const noConsent = await raw(`/scribe/transcribe?patientId=${pid}&consentId=${crypto.randomUUID()}`, A.doctor.token, audio);
  check(`no consent → 403, nothing sent (got ${noConsent.status})`, noConsent.status === 403 && /consent/.test(noConsent.body.error) && calls.length === 0);
  check('consent needs how the patient agreed', (await api('POST', '/scribe/consents', A.doctor.token, { patientId: pid })).status === 400);
  const con = await api('POST', '/scribe/consents', A.doctor.token, { patientId: pid, method: 'verbal' });
  check('consent recorded with who recorded it', con.status === 201 && con.body.method === 'verbal' && con.body.givenBy === 'patient' && con.body.recordedBy === A.doctor.id);
  const cid = con.body.id;
  const nc = await raw(`/scribe/transcribe?patientId=${pid}&consentId=${cid}`, A.doctor.token, audio);
  check(`consent but no speech-to-text account → 409 saying where to add one (got ${nc.status})`, nc.status === 409 && /Settings → Speech-to-text/.test(nc.body.error));

  // ── settings ──
  check('only admins see the settings', (await api('GET', '/scribe/config', A.doctor.token)).status === 403);
  const bad1 = await api('PUT', '/scribe/config', A.admin.token, { provider: 'deepgram', enabled: true, values: {} });
  check('switching on without a key is refused, naming it', bad1.status === 400 && /API key is missing/.test(bad1.body.error));
  const sv = await api('PUT', '/scribe/config', A.admin.token, { provider: 'deepgram', enabled: true, values: { api_key: 'dg-secret-123' } });
  check('saved; the key is reported as set, never returned', sv.status === 200 && sv.body.active && sv.body.secretsSet.api_key === true && !JSON.stringify(sv.body).includes('dg-secret-123'));
  const { rows: [vr] } = await pool.query(`SELECT client_secret FROM ${A.T}.vendor_integration_settings WHERE vendor_type = 'speech_to_text'`);
  check('the key is sealed at rest', vr.client_secret && !vr.client_secret.includes('dg-secret-123'));
  const sv2 = await api('PUT', '/scribe/config', A.admin.token, { provider: 'deepgram', enabled: true, values: { api_key: '' } });
  check('saving again without the key keeps it', sv2.status === 200 && sv2.body.secretsSet.api_key === true);

  // ── transcribe (Deepgram) ──
  const t1 = await raw(`/scribe/transcribe?patientId=${pid}&consentId=${cid}&segment=0`, A.doctor.token, audio, 'audio/webm;codecs=opus');
  const c1 = calls[calls.length - 1];
  check(`transcript with speaker turns (got ${t1.status} ${JSON.stringify(t1.body).slice(0, 120)})`, t1.status === 200 && t1.body.diarization === true && t1.body.utterances.length === 2
    && t1.body.utterances[1].speaker === 1 && /lower back/.test(t1.body.text) && t1.body.seconds === 42.5);
  check('sent to Deepgram: medical model, speaker labels, key as Token, the audio as is', /^https:\/\/api\.deepgram\.com\/v1\/listen\?/.test(c1.url) && /model=nova-3-medical/.test(c1.url)
    && /diarize=true/.test(c1.url) && c1.headers.Authorization === 'Token dg-secret-123' && c1.headers['Content-Type'] === 'audio/webm' && Buffer.isBuffer(c1.body) && c1.body.length === 2048);
  await raw(`/scribe/transcribe?patientId=${pid}&consentId=${cid}&segment=1&language=de`, A.doctor.token, audio);
  check('another language uses the general model with that language', /model=nova-3&/.test(calls[calls.length - 1].url) && /language=de/.test(calls[calls.length - 1].url));
  const { rows: logs } = await pool.query(`SELECT * FROM ${A.T}.scribe_transcriptions WHERE consent_id = $1 ORDER BY segment`, [cid]);
  check('each segment logged (provider, size, length) — no audio or text kept', logs.length === 2 && logs[0].provider === 'deepgram' && logs[0].bytes === 2048
    && Number(logs[0].seconds) === 42.5 && !Object.keys(logs[0]).some((k) => /text|audio|transcript/.test(k)));
  reply = { status: 401, json: { err_msg: 'Invalid credentials' } };
  const t401 = await raw(`/scribe/transcribe?patientId=${pid}&consentId=${cid}&segment=2`, A.doctor.token, audio);
  check('a refused key is explained, and the failure logged', t401.status === 502 && /refused the API key/.test(t401.body.error)
    && (await pool.query(`SELECT status FROM ${A.T}.scribe_transcriptions WHERE consent_id = $1 AND segment = 2`, [cid])).rows[0].status === 'failed');
  reply = null;

  // ── limits ──
  check('a PDF declared as audio is refused by its content', (await raw(`/scribe/transcribe?patientId=${pid}&consentId=${cid}`, A.doctor.token, Buffer.from('%PDF-1.7 not a recording at all'), 'audio/webm')).status === 415);
  check('non-audio refused', (await raw(`/scribe/transcribe?patientId=${pid}&consentId=${cid}`, A.doctor.token, audio, 'application/octet-stream')).status === 415);
  check('a segment over 4 MB refused', (await raw(`/scribe/transcribe?patientId=${pid}&consentId=${cid}`, A.doctor.token, Buffer.alloc(4 * 1024 * 1024 + 4096, 1))).status === 413);
  const otherPid = (await pool.query(`INSERT INTO ${A.T}.patients (id, first_name, last_name, mrn, date_of_birth, gender) VALUES (gen_random_uuid(), 'Bo', 'Other', $1, '1970-01-01', 'male') RETURNING id`, [`REC2-${RUN}`])).rows[0].id;
  check("a consent covers only its own patient", (await raw(`/scribe/transcribe?patientId=${otherPid}&consentId=${cid}`, A.doctor.token, audio)).status === 403);
  check("another practice cannot use this practice's consent", (await raw(`/scribe/transcribe?patientId=${pid}&consentId=${cid}`, O.doctor.token, audio)).status === 403);
  await pool.query(`UPDATE ${A.T}.recording_consents SET created_at = now() - interval '13 hours' WHERE id = $1`, [cid]);
  check('consent lasts one sitting (12 hours)', (await raw(`/scribe/transcribe?patientId=${pid}&consentId=${cid}`, A.doctor.token, audio)).status === 403);
  const con2 = (await api('POST', '/scribe/consents', A.doctor.token, { patientId: pid, method: 'written', givenBy: 'guardian' })).body;
  const wd = await api('POST', `/scribe/consents/${con2.id}/withdraw`, A.doctor.token);
  check('withdrawn consent stops recording at once', wd.status === 200 && wd.body.withdrawnAt && (await raw(`/scribe/transcribe?patientId=${pid}&consentId=${con2.id}`, A.doctor.token, audio)).status === 403);

  // ── OpenAI-compatible (self-hosted Whisper) ──
  const sv3 = await api('PUT', '/scribe/config', A.admin.token, { provider: 'openai', enabled: true, values: { base_url: 'https://whisper.example.eu/v1/', model: 'whisper-large-v3' } });
  check('OpenAI-compatible endpoint without a key (self-hosted) is allowed', sv3.status === 200 && sv3.body.active && sv3.body.provider === 'openai');
  check('...and status says there are no speaker labels', (await api('GET', '/scribe/status', A.doctor.token)).body.diarization === false);
  const con3 = (await api('POST', '/scribe/consents', A.doctor.token, { patientId: pid, method: 'verbal' })).body;
  reply = { status: 200, json: { text: 'Patient reports knee pain.', duration: 12 } };
  const t3 = await raw(`/scribe/transcribe?patientId=${pid}&consentId=${con3.id}&language=fr`, A.doctor.token, audio, 'audio/mp4');
  const c3 = calls[calls.length - 1];
  check(`Whisper: multipart upload to {base}/audio/transcriptions with model and language (got ${t3.status})`, t3.status === 200 && t3.body.text === 'Patient reports knee pain.' && t3.body.diarization === false
    && c3.url === 'https://whisper.example.eu/v1/audio/transcriptions' && c3.form.model === 'whisper-large-v3' && c3.form.language === 'fr' && c3.form.file.name === 'segment.m4a' && !c3.headers.Authorization);
  check('bad base URL refused', (await api('PUT', '/scribe/config', A.admin.token, { provider: 'openai', enabled: true, values: { base_url: 'http://insecure', model: 'w' } })).status === 400);

  report();
})().catch((e) => report(e));
