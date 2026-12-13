// European e-prescribing (migration 141): per-country settings, validation, sealed secrets, the FHIR
// bundle, the German E-Rezept task flow and the generic bundle flow (national services stubbed),
// sandbox simulation, and the Europe-only rule.
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4912';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
process.env.FRONTEND_URL = 'https://app.example.test';
process.env.AC_MSG_KEY = process.env.AC_MSG_KEY || crypto.randomBytes(32).toString('base64');
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const N = require(path.join(BACKEND, 'services/notificationService.js'));
const mails = [];
N.sendEmail = async (to, subject, html) => { mails.push({ to, subject, html }); return { sent: true }; };
const E = require(path.join(BACKEND, 'services/euErx'));
const calls = [];
let reply = null; // (req) => { status, json }
E._setTransport(async (r) => { calls.push(r); return reply(r); });
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (method, url, token, body) => {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const buf = Buffer.from(await r.arrayBuffer()); let b = null; try { b = JSON.parse(buf.toString()); } catch { b = buf.toString(); }
  return { status: r.status, body: b, raw: buf, headers: r.headers };
};
const report = (err) => {
  let failed = 0;
  for (const [n, c] of results) { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}`); if (!c) failed += 1; }
  if (err) { console.error(`\nSTOPPED: ${err.message || err}`); console.error(err); }
  else console.log(`\n${results.length - failed}/${results.length} checks passed.`);
  process.exit(err || failed ? 1 : 0);
};
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const mk = async (label, country) => {
    const t = await provisionTenant(pool, { name: `${label} ${RUN}`, country });
    const u = {};
    for (const role of ['admin', 'doctor', 'receptionist']) {
      const email = `eux_${role}_${label.toLowerCase()}_${RUN}@example.com`;
      const { rows: [r] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
        VALUES (gen_random_uuid(),$1,'Sam',$2,$3,'active',$4,$5,NOW()) RETURNING id`, [email, label, role, await bcrypt.hash(PW, 10), t.practiceId]);
      if (role === 'doctor') await pool.query('INSERT INTO public.providers (id, first_name, last_name, email, created_at, updated_at) VALUES ($1,$2,$3,$4,now(),now())', [r.id, 'Sam', label, email]);
      u[role] = { id: r.id, email, token: (await call('POST', '/api/auth/login', null, { email, password: PW })).body.token };
    }
    const schema = t.tenant.schema_name;
    const patient = crypto.randomUUID();
    await pool.query(`INSERT INTO ${schema}.patients (id, first_name, last_name, mrn, date_of_birth, email, gender) VALUES ($1,'Ola',$2,$3,'1980-01-01',$4,'female')`,
      [patient, label, `MRN-${label}-${RUN}`, `ola.${label.toLowerCase()}.${RUN}@example.com`]);
    const rx = async () => (await pool.query(`INSERT INTO ${schema}.prescriptions (id, patient_id, provider_id, medication_name, drug_strength, drug_form, dosage, frequency, duration, quantity, refills, status, prescribed_date, created_at, updated_at)
      VALUES (gen_random_uuid(), $1, $2, 'Ibuprofen', '400 mg', 'tablet', '1 tablet', 'three times a day', '5 days', 15, 0, 'active', CURRENT_DATE, now(), now()) RETURNING id`, [patient, u.doctor.id])).rows[0].id;
    return { ...t, schema, ...u, patient, rx };
  };

  // ── Europe only ────────────────────────────────────────────────────────────────
  const Us = await mk('Usa', 'US');
  const us = await call('GET', '/api/eu-erx/status', Us.doctor.token);
  check('US practice: not available', us.status === 200 && us.body.available === false);
  check('US practice: settings refused', (await call('GET', '/api/eu-erx/connectors', Us.admin.token)).status === 403);

  // ── Germany: settings ──────────────────────────────────────────────────────────
  const De = await mk('Deutsch', 'DE');
  const st0 = await call('GET', '/api/eu-erx/status', De.doctor.token);
  check('DE: available, E-Rezept suggested, off', st0.body.available && st0.body.connector === 'DE' && st0.body.network === 'E-Rezept' && !st0.body.enabled);
  const con = await call('GET', '/api/eu-erx/connectors', De.admin.token);
  check('connectors: DE FR IT ES PT SE + generic, with steps and requirements',
    ['DE', 'FR', 'IT', 'ES', 'PT', 'SE', 'EU'].every((c) => con.body.connectors.some((x) => x.country === c && x.steps.length && x.requirements.length)) && con.body.suggested === 'DE');
  check('connectors: storage columns not exposed', !JSON.stringify(con.body).includes('"column"'));
  check('doctor cannot open settings', (await call('GET', '/api/eu-erx/config', De.doctor.token)).status === 403);
  const badProd = await call('PUT', '/api/eu-erx/config', De.admin.token, { connector: 'DE', environment: 'production', enabled: true, values: { endpoint: 'http://ti.example.test', bsnr: '12' } });
  check('production with missing / bad fields refused, problems listed', badProd.status === 400 && badProd.body.problems.some((p) => /https/.test(p)) && badProd.body.problems.some((p) => /Telematik/.test(p)) && badProd.body.problems.some((p) => /BSNR/.test(p)));
  const sb = await call('PUT', '/api/eu-erx/config', De.admin.token, { connector: 'DE', environment: 'sandbox', enabled: true, values: {} });
  check('sandbox with no URL saves (simulation)', sb.status === 200 && sb.body.enabled && sb.body.environment === 'sandbox');
  const t1 = await call('POST', '/api/eu-erx/test', De.admin.token);
  check('test: sandbox simulation reported', t1.body.ok && /simulated/.test(t1.body.message));

  // ── Germany: send (simulated) ──────────────────────────────────────────────────
  const r1 = await De.rx();
  check('receptionist cannot send', (await call('POST', `/api/eu-erx/prescriptions/${r1}/send`, De.receptionist.token, {})).status === 403);
  const s1 = await call('POST', `/api/eu-erx/prescriptions/${r1}/send`, De.doctor.token, {});
  check('no KVNR: 422 patient_id_missing with label', s1.status === 422 && s1.body.code === 'patient_id_missing' && /KVNR/.test(s1.body.label));
  const s2 = await call('POST', `/api/eu-erx/prescriptions/${r1}/send`, De.doctor.token, { patientNationalId: '12345' });
  check('bad KVNR: 422 patient_id_invalid', s2.status === 422 && s2.body.code === 'patient_id_invalid');
  const s3 = await call('POST', `/api/eu-erx/prescriptions/${r1}/send`, De.doctor.token, { patientNationalId: 'a123456789' });
  check('no LANR: 422 prescriber_id_missing', s3.status === 422 && s3.body.code === 'prescriber_id_missing' && /LANR/.test(s3.body.label));
  const s4 = await call('POST', `/api/eu-erx/prescriptions/${r1}/send`, De.doctor.token, { patientNationalId: 'a123456789', prescriberId: '123456789' });
  check('simulated E-Rezept: task id and access code', s4.status === 200 && s4.body.simulated && /^160\.\d{3}\.\d{3}\.\d{3}\.\d{3}\.\d{2}$/.test(s4.body.reference) && /^[0-9a-f]{64}$/.test(s4.body.accessCode) && /\$accept\?ac=/.test(s4.body.patientCode));
  check('nothing left the server', calls.length === 0);
  const { rows: [pt] } = await pool.query(`SELECT national_health_id FROM ${De.schema}.patients WHERE id = $1`, [De.patient]);
  check('KVNR saved on the patient (upper case)', pt.national_health_id === 'A123456789');
  const { rows: [pv] } = await pool.query('SELECT prescriber_registration_id FROM public.providers WHERE id = $1', [De.doctor.id]);
  check('LANR saved on the prescriber', pv.prescriber_registration_id === '123456789');
  const { rows: [rrow] } = await pool.query(`SELECT erx_status, erx_reference, erx_access_code, erx_simulated FROM ${De.schema}.prescriptions WHERE id = $1`, [r1]);
  check('prescription marked sent; access code sealed', rrow.erx_status === 'sent' && rrow.erx_reference === s4.body.reference && rrow.erx_simulated && !rrow.erx_access_code.includes(s4.body.accessCode));
  const stx = await call('GET', `/api/eu-erx/prescriptions/${r1}`, De.doctor.token);
  check('status returns the code for the patient', stx.body.status === 'sent' && stx.body.accessCode === s4.body.accessCode);
  const pdfR = await fetch(`${BASE}/api/prescriptions/print?ids=${r1}`, { headers: { Authorization: `Bearer ${De.doctor.token}` } });
  const pdfB = Buffer.from(await pdfR.arrayBuffer());
  check('printout: PDF with the QR image', pdfR.status === 200 && pdfB.slice(0, 4).toString() === '%PDF' && pdfB.includes(Buffer.from('/Subtype /Image')));
  check('second send refused (409)', (await call('POST', `/api/eu-erx/prescriptions/${r1}/send`, De.doctor.token, {})).status === 409);
  const r2 = await De.rx();
  check('next prescription uses the saved KVNR and LANR', (await call('POST', `/api/eu-erx/prescriptions/${r2}/send`, De.doctor.token, {})).status === 200);

  // ── Germany: real flow against a stubbed TI gateway ───────────────────────────
  const CERT = '-----BEGIN CERTIFICATE-----\nMIIBfake\n-----END CERTIFICATE-----';
  const KEY = '-----BEGIN PRIVATE KEY-----\nMIIBfakekey\n-----END PRIVATE KEY-----';
  const prod = await call('PUT', '/api/eu-erx/config', De.admin.token, { connector: 'DE', environment: 'production', enabled: true,
    values: { endpoint: 'https://ti.example.test/fhir/', token_url: 'https://ti.example.test/token', client_id: 'cid', client_secret: 'top-secret-1', telematik_id: '1-2-ARZTPRAXIS-01', bsnr: '123456789', mandant_id: 'm1', client_system_id: 'cs1', workplace_id: 'wp1', client_cert: CERT, client_key: KEY } });
  check('production settings saved', prod.status === 200 && prod.body.environment === 'production');
  check('secrets reported as set, never returned', prod.body.secretsSet.client_secret && prod.body.secretsSet.client_key && !JSON.stringify(prod.body).includes('top-secret-1') && !JSON.stringify(prod.body).includes('fakekey'));
  const { rows: [vrow] } = await pool.query(`SELECT client_secret, api_secret FROM ${De.schema}.vendor_integration_settings WHERE vendor_type = 'eu_erx'`);
  check('secrets sealed at rest', !vrow.client_secret.includes('top-secret-1') && !vrow.api_secret.includes('fakekey'));
  const keep = await call('PUT', '/api/eu-erx/config', De.admin.token, { connector: 'DE', environment: 'production', enabled: true,
    values: { endpoint: 'https://ti.example.test/fhir', token_url: 'https://ti.example.test/token', client_id: 'cid', client_secret: '', telematik_id: '1-2-ARZTPRAXIS-01', bsnr: '123456789', client_cert: CERT } });
  check('saving with empty secret fields keeps them', keep.status === 200 && keep.body.secretsSet.client_secret && keep.body.secretsSet.client_key);
  check('vendor list screen does not show eu_erx', !JSON.stringify((await call('GET', '/api/vendor-integration-settings', De.admin.token)).body || '').includes('eu_erx'));
  reply = (r) => {
    if (r.url.endsWith('/token')) return { status: 200, json: { access_token: 'tok-1' } };
    if (r.url.endsWith('/Task/$create')) return { status: 201, json: { resourceType: 'Task', id: '160.000.111.222.333.44', identifier: [{ system: 'https://gematik.de/fhir/erp/NamingSystem/GEM_ERP_NS_PrescriptionId', value: '160.000.111.222.333.44' }, { system: 'https://gematik.de/fhir/erp/NamingSystem/GEM_ERP_NS_AccessCode', value: 'ac'.repeat(32) }] } };
    if (r.url.includes('/$activate')) return { status: 200, json: { resourceType: 'Task', status: 'ready' } };
    if (r.url.endsWith('/metadata')) return { status: 200, json: { resourceType: 'CapabilityStatement', fhirVersion: '4.0.1' } };
    return { status: 404, json: {} };
  };
  calls.length = 0;
  const t2 = await call('POST', '/api/eu-erx/test', De.admin.token);
  check('test: token then metadata', t2.body.ok && /4\.0\.1/.test(t2.body.message) && calls[1].headers.Authorization === 'Bearer tok-1');
  calls.length = 0;
  const r3 = await De.rx();
  const s5 = await call('POST', `/api/eu-erx/prescriptions/${r3}/send`, De.doctor.token, {});
  const act = calls.find((c) => c.url.includes('$activate'));
  check('E-Rezept: create, then activate with the bundle', s5.status === 200 && !s5.body.simulated && s5.body.reference === '160.000.111.222.333.44' && s5.body.accessCode === 'ac'.repeat(32) && act);
  check('E-Rezept: Konnektor context and Telematik-ID headers', act.headers['X-Telematik-Id'] === '1-2-ARZTPRAXIS-01' && act.headers['X-Mandant-Id'] === undefined && calls.some((c) => c.url.endsWith('/Task/$create')));
  const bundle = act.body.parameter[0].resource;
  const mr = bundle.entry.find((e) => e.resource.resourceType === 'MedicationRequest').resource;
  const pat = bundle.entry.find((e) => e.resource.resourceType === 'Patient').resource;
  check('bundle: medication by active ingredient, dosage, quantity', mr.medicationCodeableConcept.text === 'Ibuprofen 400 mg tablet' && /three times a day/.test(mr.dosageInstruction[0].text) && mr.dispenseRequest.quantity.value === 15);
  check('bundle: patient KVNR, prescriber LANR, BSNR on the organisation', pat.identifier[0].value === 'A123456789' && JSON.stringify(bundle).includes('123456789') && JSON.stringify(bundle).includes('bsnr'));
  reply = (r) => (r.url.endsWith('/token') ? { status: 200, json: { access_token: 't' } } : r.url.endsWith('/Task/$create') ? { status: 201, json: { id: 'x', identifier: [] } } : { status: 400, json: { resourceType: 'OperationOutcome', issue: [{ diagnostics: 'Signature missing' }] } });
  const r4 = await De.rx();
  const s6 = await call('POST', `/api/eu-erx/prescriptions/${r4}/send`, De.doctor.token, {});
  check('gateway refusal: 502 with its reason', s6.status === 502 && /Signature missing/.test(s6.body.error));
  const { rows: [erow] } = await pool.query(`SELECT erx_status, erx_error_message FROM ${De.schema}.prescriptions WHERE id = $1`, [r4]);
  check('refused prescription marked error, not sent', erow.erx_status === 'error' && /Signature missing/.test(erow.erx_error_message));

  // ── France: generic bundle flow ────────────────────────────────────────────────
  const Fr = await mk('France', 'FR');
  check('FR: Ordonnance numérique suggested', (await call('GET', '/api/eu-erx/status', Fr.doctor.token)).body.network === 'Ordonnance numérique');
  const frBad = await call('PUT', '/api/eu-erx/config', Fr.admin.token, { connector: 'FR', environment: 'production', enabled: true, values: { endpoint: 'https://erx.example.test/api' } });
  check('FR production needs Pro Santé Connect and FINESS', frBad.status === 400 && frBad.body.problems.some((p) => /Pro Santé Connect/.test(p)) && frBad.body.problems.some((p) => /FINESS/.test(p)));
  await call('PUT', '/api/eu-erx/config', Fr.admin.token, { connector: 'FR', environment: 'production', enabled: true, values: { endpoint: 'https://erx.example.test/api', token_url: 'https://psc.example.test/token', client_id: 'psc', client_secret: 's3cret', finess: '750000001' } });
  calls.length = 0;
  reply = (r) => (r.url.endsWith('/token') ? { status: 200, json: { access_token: 'psc-tok' } } : { status: 201, json: { resourceType: 'Bundle', prescriptionNumber: 'ON1234567890123456' } });
  const r5 = await Fr.rx();
  const s7 = await call('POST', `/api/eu-erx/prescriptions/${r5}/send`, Fr.doctor.token, { patientNationalId: '2 85 05 78 006 084 36', prescriberId: '10001234567' });
  check('FR: bundle posted, prescription number returned', s7.status === 200 && s7.body.reference === 'ON1234567890123456' && calls[1].url === 'https://erx.example.test/api' && calls[1].body.resourceType === 'Bundle');
  check('FR: NIR spaces removed', JSON.stringify(calls[1].body).includes('285057800608436'));

  // ── Switching country resets secrets ───────────────────────────────────────────
  const sw = await call('PUT', '/api/eu-erx/config', Fr.admin.token, { connector: 'IT', environment: 'sandbox', enabled: true, values: {} });
  check('switching connector does not carry secrets over', sw.status === 200 && sw.body.connector === 'IT' && !sw.body.secretsSet.password);

  // ── England: NHS EPS ───────────────────────────────────────────────────────────
  const Gb = await mk('England', 'GB');
  const gst = await call('GET', '/api/eu-erx/status', Gb.doctor.token);
  check('GB: available, NHS EPS suggested', gst.body.available && gst.body.connector === 'GB' && gst.body.network === 'NHS EPS');
  check('EPS id: format and Mod 37-2 check character', /^[0-9A-F]{6}-A83008-[0-9A-F]{5}[0-9A-Z+]$/.test(E.epsPrescriptionId('A83008')));
  check('NHS number check digit', E.nhsNumberValid('9449304130') && !E.nhsNumberValid('9449304131'));
  await call('PUT', '/api/eu-erx/config', Gb.admin.token, { connector: 'GB', environment: 'sandbox', enabled: true, values: {} });
  const g1 = await Gb.rx();
  const gBad = await call('POST', `/api/eu-erx/prescriptions/${g1}/send`, Gb.doctor.token, { patientNationalId: '9449304131', prescriberId: 'G1234567' });
  check('NHS number with a wrong check digit refused', gBad.status === 422 && gBad.body.code === 'patient_id_invalid' && /check digit/.test(gBad.body.error));
  const gNoDmd = await call('POST', `/api/eu-erx/prescriptions/${g1}/send`, Gb.doctor.token, { patientNationalId: '944 930 4130', prescriberId: 'G1234567' });
  check('EPS needs a dm+d code: 422 product_code_missing', gNoDmd.status === 422 && gNoDmd.body.code === 'product_code_missing' && /dm\+d/.test(gNoDmd.body.label));
  const gSim = await call('POST', `/api/eu-erx/prescriptions/${g1}/send`, Gb.doctor.token, { productCode: '39732311000001104' });
  check(`simulated EPS prescription ID (got ${gSim.status} ${JSON.stringify(gSim.body).slice(0,200)})`, gSim.status === 200 && gSim.body.simulated && /^[0-9A-F]{6}-A00000-[0-9A-F]{5}[0-9A-Z+]$/.test(gSim.body.reference));
  const { rows: [gRow] } = await pool.query(`SELECT national_product_code FROM ${Gb.schema}.prescriptions WHERE id = $1`, [g1]);
  check('dm+d code saved on the prescription', gRow.national_product_code === '39732311000001104');
  check('GB production needs the ODS code', (await call('PUT', '/api/eu-erx/config', Gb.admin.token, { connector: 'GB', environment: 'production', enabled: true, values: { endpoint: 'https://int.api.service.nhs.uk/electronic-prescriptions/FHIR/R4', client_id: 'k', client_secret: 's' } })).body.problems.some((p) => /ODS/.test(p)));
  await call('PUT', '/api/eu-erx/config', Gb.admin.token, { connector: 'GB', environment: 'production', enabled: true, values: { endpoint: 'https://int.api.service.nhs.uk/electronic-prescriptions/FHIR/R4', token_url: 'https://int.api.service.nhs.uk/oauth2/token', client_id: 'k', client_secret: 's', ods_code: 'A83008', session_urid: '555254242106', signing_service_url: 'https://sign.example.test/sign' } });
  calls.length = 0;
  reply = (r) => {
    if (r.url.endsWith('/token')) return { status: 200, json: { access_token: 'nhs-tok' } };
    if (r.url.endsWith('/$prepare')) return { status: 200, json: { resourceType: 'Parameters', parameter: [{ name: 'digest', valueString: 'ZGlnZXN0' }, { name: 'timestamp', valueString: '2026-12-13T10:00:00+00:00' }, { name: 'algorithm', valueString: 'RS1' }] } };
    if (r.url.endsWith('/sign')) return { status: 200, json: { signature: 'c2lnbmF0dXJl' } };
    if (r.url.endsWith('/$process-message')) return { status: 200, json: { resourceType: 'OperationOutcome', issue: [{ severity: 'information', code: 'informational' }] } };
    return { status: 404, json: {} };
  };
  const g2 = await Gb.rx();
  const gReal = await call('POST', `/api/eu-erx/prescriptions/${g2}/send`, Gb.doctor.token, { productCode: '39732311000001104' });
  const sub = calls.find((c) => c.url.endsWith('/$process-message'));
  check('EPS: prepare, sign, process-message', gReal.status === 200 && !gReal.body.simulated && /-A83008-/.test(gReal.body.reference) && calls.some((c) => c.url.endsWith('/$prepare')) && calls.some((c) => c.url.endsWith('/sign')) && sub);
  check('EPS: session URID and request IDs sent; signature in a Provenance; dm+d coded', sub.headers['NHSD-Session-URID'] === '555254242106' && sub.headers['X-Request-ID'] && sub.body.entry.some((e) => e.resource.resourceType === 'Provenance' && e.resource.signature[0].data === 'c2lnbmF0dXJl')
    && sub.body.entry[0].resource.medicationCodeableConcept.coding[0].code === '39732311000001104' && sub.body.entry[0].resource.groupIdentifier.value === gReal.body.reference);
})().then(() => report(), report);
