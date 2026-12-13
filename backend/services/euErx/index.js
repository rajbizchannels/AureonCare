/**
 * European e-prescribing: configuration, the FHIR prescription bundle, and sending.
 *
 * Settings live in the practice's vendor_integration_settings row with vendor_type 'eu_erx'
 * (secrets in its sealed columns, the rest in `settings`). One connector per practice.
 *
 * Sending:
 *   - Sandbox with no service URL: nothing leaves the server; a simulated reference in the
 *     country's format comes back, marked simulated, so a practice can try the flow.
 *   - Otherwise: an OAuth client-credentials token (if a token URL is set), mutual TLS (if a
 *     certificate is set), and a FHIR R4 request to the gateway:
 *       Germany (E-Rezept)  POST Task/$create (flowType 160), then POST Task/{id}/$activate with
 *                           the prescription bundle; the gateway has it signed with the
 *                           prescriber's eHBA. The patient's token is Task/{id}/$accept?ac=….
 *       Everyone else       POST the prescription Bundle (FHIR document) to the base URL; the
 *                           prescription number is read from the response.
 * The prescription is identified by product code when one was entered, else by active
 * ingredient, strength and form as text (prescribing by active ingredient is accepted or
 * required in DE, FR, IT, ES and PT).
 */
const https = require('https');
const http = require('http');
const crypto = require('crypto');
const { seal, open } = require('../../utils/secretBox');
const { CONNECTORS, EUROPE, defaultFor } = require('./connectors');

const VENDOR = 'eu_erx';
const SECRET_COLUMNS = ['client_secret', 'password', 'api_key', 'api_secret'];
const bad = (msg, extra = {}) => Object.assign(new Error(msg), { statusCode: 400, ...extra });

async function practiceCountry(db) {
  try {
    const { rows: [s] } = await db.query('SELECT current_schema() AS schema');
    const { rows: [p] } = await db.query(
      `SELECT p.country FROM control.tenants t JOIN public.practices p ON p.id::text = t.practice_id::text
        WHERE t.schema_name = $1 LIMIT 1`, [s.schema]);
    return p && p.country ? String(p.country).trim().toUpperCase() : null;
  } catch (_) { return null; }
}

async function loadRow(db) {
  const { rows: [r] } = await db.query('SELECT * FROM vendor_integration_settings WHERE vendor_type = $1', [VENDOR]);
  return r || null;
}

/** The practice's configuration with secrets opened (server use only). */
async function loadConfig(db) {
  const r = await loadRow(db);
  if (!r) return null;
  const s = r.settings || {};
  const c = CONNECTORS[s.connector];
  if (!c) return null;
  const values = { ...s.values };
  for (const f of c.fields) if (f.column) values[f.key] = SECRET_COLUMNS.includes(f.column) ? open(r[f.column]) : r[f.column];
  return { connector: c, enabled: !!r.is_enabled, sandbox: r.sandbox_mode !== false, values, row: r };
}

/** For the settings screen: secrets reported as set / not set, never returned. */
function publicView(cfg) {
  if (!cfg) return null;
  const values = {}; const secretsSet = {};
  for (const f of cfg.connector.fields) {
    if (f.kind === 'secret' || f.kind === 'pemSecret') secretsSet[f.key] = !!cfg.values[f.key];
    else values[f.key] = cfg.values[f.key] || '';
  }
  return {
    connector: cfg.connector.country, enabled: cfg.enabled, environment: cfg.sandbox ? 'sandbox' : 'production',
    values, secretsSet, lastTestedAt: cfg.row.last_tested_at, testStatus: cfg.row.test_status, testMessage: cfg.row.test_message,
  };
}

function validate(connector, values, { requireComplete }) {
  const problems = [];
  for (const f of connector.fields) {
    const v = values[f.key];
    const has = v !== undefined && v !== null && String(v).trim() !== '';
    if (has && f.kind === 'url') {
      try { const u = new URL(String(v)); if (u.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) problems.push(`${f.label} must start with https://.`); } catch { problems.push(`${f.label} is not a valid address.`); }
    }
    if (has && (f.kind === 'pem' || f.kind === 'pemSecret') && !/-----BEGIN [A-Z ]+-----[\s\S]+-----END [A-Z ]+-----/.test(String(v))) problems.push(`${f.label} must be PEM text with its BEGIN/END lines.`);
    if (has && f.pattern && !new RegExp(f.pattern).test(String(v).trim())) problems.push(`${f.label} has the wrong format.`);
    if (requireComplete && f.required && !has) problems.push(`${f.label} is missing.`);
  }
  if (requireComplete && values.client_id && !values.client_secret) problems.push('Client secret is missing.');
  if (requireComplete && (values.client_cert ? !values.client_key : !!values.client_key)) problems.push('Enter both the client certificate and its private key.');
  return problems;
}

/** Save from the settings screen. Empty secret fields keep the stored value. */
async function saveConfig(db, body) {
  const country = String(body.connector || '').toUpperCase();
  const c = CONNECTORS[country];
  if (!c) throw bad('Choose a country.');
  const prev = await loadConfig(db);
  const keep = prev && prev.connector.country === country ? prev.values : {};
  const incoming = body.values || {};
  const values = {};
  for (const f of c.fields) {
    const v = incoming[f.key];
    const secret = f.kind === 'secret' || f.kind === 'pemSecret';
    values[f.key] = secret && (v === undefined || v === '') ? keep[f.key] : (v == null ? '' : String(v).trim());
  }
  const enabled = !!body.enabled;
  const sandbox = body.environment !== 'production';
  const problems = validate(c, values, { requireComplete: enabled && !(sandbox && !values.endpoint) });
  if (problems.length) throw bad(problems.join(' '), { problems });

  const cols = { client_id: null, client_secret: null, username: null, password: null, api_key: null, api_secret: null };
  const plain = {};
  for (const f of c.fields) {
    if (f.column) cols[f.column] = values[f.key] ? (SECRET_COLUMNS.includes(f.column) ? seal(values[f.key]) : values[f.key]) : null;
    else plain[f.key] = values[f.key];
  }
  await db.query(
    `INSERT INTO vendor_integration_settings (id, vendor_type, is_enabled, sandbox_mode, base_url, client_id, client_secret, username, password, api_key, api_secret, settings, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, now(), now())
     ON CONFLICT (vendor_type) DO UPDATE SET is_enabled = EXCLUDED.is_enabled, sandbox_mode = EXCLUDED.sandbox_mode, base_url = EXCLUDED.base_url,
       client_id = EXCLUDED.client_id, client_secret = EXCLUDED.client_secret, username = EXCLUDED.username, password = EXCLUDED.password,
       api_key = EXCLUDED.api_key, api_secret = EXCLUDED.api_secret, settings = EXCLUDED.settings, updated_at = now()`,
    [VENDOR, enabled, sandbox, values.endpoint || null, cols.client_id, cols.client_secret, cols.username, cols.password, cols.api_key, cols.api_secret,
      JSON.stringify({ connector: country, values: plain })]);
  return publicView(await loadConfig(db));
}

// ── Transport ────────────────────────────────────────────────────────────────────────────
let transport = null; // tests replace it: async ({ method, url, headers, body }) => { status, json }

function request({ method, url, headers = {}, body, cert, key }) {
  if (transport) return transport({ method, url, headers, body });
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'http:' ? http : https;
    const req = lib.request(u, { method, headers, timeout: 20000, ...(cert && key ? { cert, key } : {}) }, (res) => {
      let data = ''; res.setEncoding('utf8');
      res.on('data', (d) => { data += d; if (data.length > 2e6) req.destroy(new Error('Response too large')); });
      res.on('end', () => { let json = null; try { json = data ? JSON.parse(data) : null; } catch { json = { raw: data.slice(0, 500) }; } resolve({ status: res.statusCode, json }); });
    });
    req.on('timeout', () => req.destroy(new Error('The service did not answer within 20 seconds.')));
    req.on('error', reject);
    if (body !== undefined) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

async function accessToken(cfg) {
  const v = cfg.values;
  if (!v.token_url) return null;
  const form = new URLSearchParams({ grant_type: 'client_credentials', client_id: v.client_id || '', client_secret: v.client_secret || '' }).toString();
  const r = await request({ method: 'POST', url: v.token_url, headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: form, cert: v.client_cert, key: v.client_key });
  if (r.status >= 300 || !r.json || !r.json.access_token) throw bad(`The token service refused the client ID and secret (HTTP ${r.status}).`, { statusCode: 502 });
  return r.json.access_token;
}

function headersFor(cfg, token) {
  const v = cfg.values;
  const h = { 'Content-Type': 'application/fhir+json', Accept: 'application/fhir+json' };
  if (token) h.Authorization = `Bearer ${token}`;
  else if (v.username && v.password) h.Authorization = `Basic ${Buffer.from(`${v.username}:${v.password}`).toString('base64')}`;
  if (cfg.connector.country === 'DE') {
    if (v.telematik_id) h['X-Telematik-Id'] = v.telematik_id;
    if (v.mandant_id) h['X-Mandant-Id'] = v.mandant_id;
    if (v.client_system_id) h['X-Client-System-Id'] = v.client_system_id;
    if (v.workplace_id) h['X-Workplace-Id'] = v.workplace_id;
  }
  if (cfg.connector.country === 'IT' && v.pincode) h['X-Pincode'] = v.pincode;
  return h;
}

const base = (cfg) => String(cfg.values.endpoint).replace(/\/+$/, '');

/** Connection test: token (if any), then the FHIR capability statement. */
async function testConnection(db) {
  const cfg = await loadConfig(db);
  if (!cfg) throw bad('Save the settings first.');
  let ok; let message;
  if (cfg.sandbox && !cfg.values.endpoint) {
    ok = true; message = 'Sandbox without a service URL: sends are simulated and nothing leaves AureonCare.';
  } else {
    const problems = validate(cfg.connector, cfg.values, { requireComplete: true });
    if (problems.length) { ok = false; message = problems.join(' '); } else {
      try {
        const token = await accessToken(cfg);
        const r = await request({ method: 'GET', url: `${base(cfg)}/metadata`, headers: headersFor(cfg, token), cert: cfg.values.client_cert, key: cfg.values.client_key });
        ok = r.status < 300; message = ok ? `Connected (FHIR ${r.json && r.json.fhirVersion ? r.json.fhirVersion : 'server'} answered).` : `The service answered HTTP ${r.status}.`;
      } catch (e) { ok = false; message = e.message; }
    }
  }
  await db.query('UPDATE vendor_integration_settings SET last_tested_at = now(), test_status = $2, test_message = $3 WHERE vendor_type = $1', [VENDOR, ok ? 'success' : 'failed', message]);
  return { ok, message };
}

// ── The prescription ─────────────────────────────────────────────────────────────────────
function buildBundle(cfg, { rx, patient, prescriber, prescriberId, patientId }) {
  const c = cfg.connector; const v = cfg.values;
  const id = (p) => `urn:uuid:${p}`;
  const pid = crypto.randomUUID(); const prid = crypto.randomUUID(); const oid = crypto.randomUUID(); const mid = crypto.randomUUID();
  const medText = [rx.medication_name, rx.drug_strength, rx.drug_form].filter(Boolean).join(' ');
  const coding = rx.national_product_code ? [{ system: c.productCode.system, code: rx.national_product_code, display: medText }] : undefined;
  const quantity = Number(rx.quantity) || null;
  const orgIds = ['telematik_id', 'bsnr', 'finess', 'local_prescricao', 'hsa_id', 'organisation_id', 'centre_code']
    .filter((k) => v[k]).map((k) => ({ system: `urn:aureoncare:eu-erx:${c.country.toLowerCase()}:${k}`, value: v[k] }));
  return {
    resourceType: 'Bundle', id: crypto.randomUUID(), type: 'document', timestamp: new Date().toISOString(),
    meta: { tag: [{ system: 'urn:aureoncare:eu-erx', code: c.country }] },
    entry: [
      { fullUrl: id(mid), resource: {
        resourceType: 'MedicationRequest', status: 'active', intent: 'order',
        identifier: [{ system: 'urn:aureoncare:prescription', value: rx.id }],
        medicationCodeableConcept: { ...(coding ? { coding } : {}), text: medText },
        subject: { reference: id(pid) }, requester: { reference: id(prid) }, authoredOn: (rx.prescribed_date ? new Date(rx.prescribed_date) : new Date()).toISOString().slice(0, 10),
        dosageInstruction: [{ text: [rx.dosage, rx.frequency, rx.duration, rx.instructions].filter(Boolean).join('; ') || undefined }],
        dispenseRequest: { ...(quantity ? { quantity: { value: quantity } } : {}), numberOfRepeatsAllowed: Number(rx.refills) || 0 },
        substitution: { allowedBoolean: rx.substitution_allowed !== false },
        ...(rx.notes_to_pharmacist ? { note: [{ text: rx.notes_to_pharmacist }] } : {}),
      } },
      { fullUrl: id(pid), resource: {
        resourceType: 'Patient', identifier: [{ system: `urn:aureoncare:eu-erx:${c.country.toLowerCase()}:patient`, value: patientId }],
        name: [{ family: patient.last_name, given: [patient.first_name].filter(Boolean) }],
        birthDate: patient.date_of_birth ? new Date(patient.date_of_birth).toISOString().slice(0, 10) : undefined,
        gender: ['male', 'female', 'other'].includes(String(patient.gender || '').toLowerCase()) ? String(patient.gender).toLowerCase() : 'unknown',
      } },
      { fullUrl: id(prid), resource: {
        resourceType: 'Practitioner', identifier: [{ system: `urn:aureoncare:eu-erx:${c.country.toLowerCase()}:prescriber`, value: prescriberId }],
        name: [{ family: prescriber.last_name, given: [prescriber.first_name].filter(Boolean) }],
      } },
      { fullUrl: id(oid), resource: { resourceType: 'Organization', identifier: orgIds, name: prescriber.practice_name || undefined } },
    ],
  };
}

const DIGITS = (n) => Array.from(crypto.randomBytes(n), (b) => b % 10).join('');
function simulated(c) {
  switch (c.country) {
    case 'DE': { const task = `160.${DIGITS(3)}.${DIGITS(3)}.${DIGITS(3)}.${DIGITS(3)}.${DIGITS(2)}`; const ac = crypto.randomBytes(32).toString('hex'); return { reference: task, accessCode: ac, patientCode: `Task/${task}/$accept?ac=${ac}` }; }
    case 'IT': return { reference: `${DIGITS(5)}A${DIGITS(9)}` };
    case 'PT': { const n = `1${DIGITS(18)}`; return { reference: n, accessCode: DIGITS(6), optionCode: DIGITS(4) }; }
    case 'FR': return { reference: `ON${DIGITS(16)}` };
    case 'SE': return { reference: `SE${DIGITS(14)}` };
    case 'GB': return { reference: epsPrescriptionId('A00000') };
    default: return { reference: `RX-${crypto.randomBytes(6).toString('hex').toUpperCase()}` };
  }
}

/** NHS number check digit (modulus 11). */
function nhsNumberValid(n) {
  if (!/^[0-9]{10}$/.test(n)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(n[i]) * (10 - i);
  const check = 11 - (sum % 11);
  if (check === 10) return false;
  return (check === 11 ? 0 : check) === Number(n[9]);
}

/**
 * EPS short-form prescription ID: 6 random hex, the prescriber's ODS code (6, zero-padded), 5 random
 * hex and an ISO 7064 Mod 37-2 check character, as XXXXXX-XXXXXX-XXXXXC.
 */
function epsPrescriptionId(ods) {
  const hex = (n) => crypto.randomBytes(n).toString('hex').slice(0, n).toUpperCase();
  const raw = hex(6) + String(ods || '').toUpperCase().padStart(6, '0').slice(-6) + hex(5);
  const A = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ+';
  let total = 0;
  for (const ch of raw) total = ((total + A.indexOf(ch)) * 2) % 37;
  const check = A[(38 - total) % 37];
  const id = raw + check;
  return `${id.slice(0, 6)}-${id.slice(6, 12)}-${id.slice(12)}`;
}

/**
 * NHS EPS: $prepare returns the digest to sign; the signing service (prescriber's smartcard / CIS2)
 * signs it; $process-message submits the bundle with the signature as a Provenance resource.
 */
async function sendNhsEps(cfg, bundle, h, tls) {
  const v = cfg.values;
  const rxId = epsPrescriptionId(v.ods_code);
  const mr = bundle.entry.find((e) => e.resource.resourceType === 'MedicationRequest').resource;
  mr.groupIdentifier = { system: 'https://fhir.nhs.uk/Id/prescription-order-number', value: rxId };
  bundle.type = 'message';
  const headers = { ...h, 'X-Request-ID': crypto.randomUUID(), 'X-Correlation-ID': crypto.randomUUID(), ...(v.session_urid ? { 'NHSD-Session-URID': v.session_urid } : {}) };
  const prep = await request({ method: 'POST', url: `${base(cfg)}/$prepare`, headers, body: bundle, ...tls });
  if (prep.status >= 300 || !prep.json) throw bad(`NHS EPS: $prepare was refused (HTTP ${prep.status})${prep.json && prep.json.issue ? `: ${(prep.json.issue[0] || {}).diagnostics || ''}` : ''}.`, { statusCode: 502 });
  const param = (n) => ((prep.json.parameter || []).find((p) => p.name === n) || {}).valueString;
  const digest = param('digest');
  if (digest && v.signing_service_url) {
    const sig = await request({ method: 'POST', url: v.signing_service_url, headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(h.Authorization ? { Authorization: h.Authorization } : {}) },
      body: { digest, algorithm: param('algorithm') || 'RS1', timestamp: param('timestamp') || new Date().toISOString(), prescriptionId: rxId } });
    if (sig.status >= 300 || !sig.json || !sig.json.signature) throw bad(`NHS EPS: the signing service did not return a signature (HTTP ${sig.status}). The prescriber must sign with their smartcard or CIS2.`, { statusCode: 502 });
    bundle.entry.push({ fullUrl: `urn:uuid:${crypto.randomUUID()}`, resource: { resourceType: 'Provenance', recorded: param('timestamp') || new Date().toISOString(),
      target: [{ reference: bundle.entry[0].fullUrl }], agent: [{ who: { reference: bundle.entry.find((e) => e.resource.resourceType === 'Practitioner').fullUrl } }],
      signature: [{ type: [{ system: 'urn:iso-astm:E1762-95:2013', code: '1.2.840.10065.1.12.1.1' }], when: param('timestamp') || new Date().toISOString(),
        who: { reference: bundle.entry.find((e) => e.resource.resourceType === 'Practitioner').fullUrl }, data: sig.json.signature }] } });
  }
  const sub = await request({ method: 'POST', url: `${base(cfg)}/$process-message`, headers: { ...headers, 'X-Request-ID': crypto.randomUUID() }, body: bundle, ...tls });
  if (sub.status >= 300) throw bad(`NHS EPS: the prescription was refused (HTTP ${sub.status})${sub.json && sub.json.issue ? `: ${(sub.json.issue[0] || {}).diagnostics || ''}` : ''}.`, { statusCode: 502 });
  return { reference: rxId };
}

function pick(json, keys) {
  if (!json) return null;
  for (const k of keys) if (json[k]) return String(json[k]);
  const idf = Array.isArray(json.identifier) ? json.identifier[0] : json.identifier;
  return idf && idf.value ? String(idf.value) : json.id ? String(json.id) : null;
}

/**
 * Send one prescription. Throws 422 with `code` when something the prescriber can fix is
 * missing: patient_id_missing / patient_id_invalid, prescriber_id_missing / prescriber_id_invalid,
 * product_code_missing / product_code_invalid (England: dm+d). Numbers already given are saved first.
 */
async function send(req, prescriptionId, body = {}) {
  const db = req.db;
  const cfg = await loadConfig(db);
  if (!cfg || !cfg.enabled) throw Object.assign(new Error('E-prescribing (Europe) is not switched on for this practice.'), { statusCode: 409, code: 'not_configured' });
  const c = cfg.connector;
  const { rows: [rx] } = await db.query('SELECT * FROM prescriptions WHERE id = $1', [prescriptionId]);
  if (!rx) throw Object.assign(new Error('Prescription not found.'), { statusCode: 404 });
  if (rx.erx_reference && rx.erx_status === 'sent') throw Object.assign(new Error(`Already sent (${rx.erx_reference}).`), { statusCode: 409, code: 'already_sent' });
  const { rows: [patient] } = await db.query('SELECT * FROM patients WHERE id = $1', [rx.patient_id]);

  const unfixable = (code, msg, label, example) => Object.assign(new Error(msg), { statusCode: 422, code, label, example });
  let patientId = String(body.patientNationalId || patient.national_health_id || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!patientId) throw unfixable('patient_id_missing', `Enter the patient's ${c.patientId.label}.`, c.patientId.label, c.patientId.example);
  if (!new RegExp(c.patientId.pattern).test(patientId)) throw unfixable('patient_id_invalid', `${c.patientId.label} has the wrong format${c.patientId.example ? ` (e.g. ${c.patientId.example})` : ''}.`, c.patientId.label, c.patientId.example);
  if (c.patientId.checksum === 'nhs' && !nhsNumberValid(patientId)) throw unfixable('patient_id_invalid', 'That NHS number fails its check digit.', c.patientId.label, c.patientId.example);
  const prescriberUser = rx.provider_id || req.user.id;
  const { rows: [prov] } = await db.query('SELECT id, first_name, last_name, prescriber_registration_id FROM public.providers WHERE id::text = $1::text', [prescriberUser]);
  const { rows: [usr] } = await db.query('SELECT first_name, last_name FROM public.users WHERE id::text = $1::text', [prescriberUser]);
  const prescriber = prov || usr || { first_name: req.user.first_name, last_name: req.user.last_name };
  let prescriberId = String(body.prescriberId || (prov && prov.prescriber_registration_id) || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!prescriberId) throw unfixable('prescriber_id_missing', `Enter the prescriber's ${c.prescriberId.label}.`, c.prescriberId.label, c.prescriberId.example);
  if (!new RegExp(c.prescriberId.pattern).test(prescriberId)) throw unfixable('prescriber_id_invalid', `${c.prescriberId.label} has the wrong format${c.prescriberId.example ? ` (e.g. ${c.prescriberId.example})` : ''}.`, c.prescriberId.label, c.prescriberId.example);
  if (body.patientNationalId && patientId !== patient.national_health_id) await db.query('UPDATE patients SET national_health_id = $2 WHERE id = $1', [patient.id, patientId]);
  if (body.prescriberId && prov && prescriberId !== prov.prescriber_registration_id) await db.query('UPDATE public.providers SET prescriber_registration_id = $2 WHERE id = $1', [prov.id, prescriberId]);
  let productCode = String(body.productCode || rx.national_product_code || '').trim().replace(/\s+/g, '');
  if (c.productCode.required && !productCode) throw unfixable('product_code_missing', `Enter the ${c.productCode.label} for ${rx.medication_name}.`, c.productCode.label, c.productCode.example);
  if (productCode && c.productCode.pattern && !new RegExp(c.productCode.pattern).test(productCode)) throw unfixable('product_code_invalid', `${c.productCode.label} has the wrong format.`, c.productCode.label, c.productCode.example);
  if (body.productCode && productCode !== rx.national_product_code) { await db.query('UPDATE prescriptions SET national_product_code = $2 WHERE id = $1', [rx.id, productCode]); rx.national_product_code = productCode; }

  const bundle = buildBundle(cfg, { rx, patient, prescriber, prescriberId, patientId });
  let result; let isSimulated = false;
  try {
    if (cfg.sandbox && !cfg.values.endpoint) {
      result = simulated(c); isSimulated = true;
    } else {
      const token = await accessToken(cfg);
      const h = headersFor(cfg, token); const tls = { cert: cfg.values.client_cert, key: cfg.values.client_key };
      if (c.flow === 'nhs-eps') {
        result = await sendNhsEps(cfg, bundle, h, tls);
      } else if (c.flow === 'erezept-task') {
        const created = await request({ method: 'POST', url: `${base(cfg)}/Task/$create`, headers: h, body: { resourceType: 'Parameters', parameter: [{ name: 'workflowType', valueCoding: { system: 'https://gematik.de/fhir/erp/CodeSystem/GEM_ERP_CS_FlowType', code: '160' } }] }, ...tls });
        if (created.status >= 300 || !created.json) throw bad(`E-Rezept: the gateway refused to create the task (HTTP ${created.status}).`, { statusCode: 502 });
        const task = created.json;
        const prescriptionRef = ((task.identifier || []).find((i) => /PrescriptionId/i.test(i.system || '')) || {}).value || task.id;
        const ac = ((task.identifier || []).find((i) => /AccessCode/i.test(i.system || '')) || {}).value || null;
        const act = await request({ method: 'POST', url: `${base(cfg)}/Task/${encodeURIComponent(task.id)}/$activate`, headers: h, body: { resourceType: 'Parameters', parameter: [{ name: 'ePrescription', resource: bundle }] }, ...tls });
        if (act.status >= 300) throw bad(`E-Rezept: the prescription was not activated (HTTP ${act.status})${act.json && act.json.issue ? `: ${(act.json.issue[0] || {}).diagnostics || ''}` : ''}.`, { statusCode: 502 });
        result = { reference: prescriptionRef, accessCode: ac, patientCode: ac ? `Task/${task.id}/$accept?ac=${ac}` : null };
      } else {
        const r = await request({ method: 'POST', url: base(cfg), headers: h, body: bundle, ...tls });
        if (r.status >= 300) throw bad(`${c.network}: the service refused the prescription (HTTP ${r.status})${r.json && r.json.issue ? `: ${(r.json.issue[0] || {}).diagnostics || ''}` : ''}.`, { statusCode: 502 });
        result = { reference: pick(r.json, ['prescriptionNumber', 'nre', 'reference', 'receptreferens']), accessCode: r.json && r.json.accessCode ? String(r.json.accessCode) : null, optionCode: r.json && r.json.optionCode ? String(r.json.optionCode) : null };
        if (!result.reference) throw bad(`${c.network}: the service accepted the request but returned no prescription number.`, { statusCode: 502 });
      }
    }
  } catch (e) {
    await db.query(`UPDATE prescriptions SET erx_status = 'error', erx_error_message = $2, erx_network = $3, updated_at = now() WHERE id = $1`, [rx.id, String(e.message).slice(0, 500), c.network]);
    throw e;
  }
  await db.query(
    `UPDATE prescriptions SET erx_status = 'sent', erx_sent_date = now(), erx_error_message = NULL, erx_message_id = $2::varchar, erx_network = $3,
            erx_reference = $2::text, erx_access_code = $4, erx_simulated = $5, updated_at = now() WHERE id = $1`,
    [rx.id, result.reference, c.network, result.accessCode || result.optionCode ? seal(JSON.stringify({ accessCode: result.accessCode || null, optionCode: result.optionCode || null, patientCode: result.patientCode || null })) : null, isSimulated]);
  return { network: c.network, country: c.country, reference: result.reference, accessCode: result.accessCode || null, optionCode: result.optionCode || null, patientCode: result.patientCode || null, simulated: isSimulated };
}

async function status(db, prescriptionId) {
  const { rows: [rx] } = await db.query('SELECT id, erx_status, erx_network, erx_reference, erx_access_code, erx_sent_date, erx_error_message, erx_simulated FROM prescriptions WHERE id = $1', [prescriptionId]);
  if (!rx) throw Object.assign(new Error('Prescription not found.'), { statusCode: 404 });
  let codes = {};
  try { codes = rx.erx_access_code ? JSON.parse(open(rx.erx_access_code)) : {}; } catch (_) { codes = {}; }
  return { status: rx.erx_status, network: rx.erx_network, reference: rx.erx_reference, sentAt: rx.erx_sent_date, error: rx.erx_error_message, simulated: !!rx.erx_simulated, ...codes };
}

module.exports = {
  VENDOR, CONNECTORS, EUROPE, defaultFor, practiceCountry, loadConfig, publicView, saveConfig, validate, testConnection,
  buildBundle, send, status, nhsNumberValid, epsPrescriptionId, _setTransport: (fn) => { transport = fn; },
};
