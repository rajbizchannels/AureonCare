// 42 CFR Part 2: protected SUD records leave the practice only with consent or in an emergency.
//
// Proves: an unprotected patient's FHIR export is untouched and logs nothing; only clinicians mark a
// patient as Part 2; then FHIR export, 837 claims and logged manual disclosures are refused without
// a consent; a consent missing 2.31 elements is refused; an emergency covers treatment but not
// payment; with a TPO consent they go through, each logged with its basis and audited; exported FHIR
// carries the 42CFRPart2 security label; documents get the 2.32 notice; the patient sees the
// disclosure list in the portal and revokes the consent there, after which claims are refused again.

const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4895';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const P2 = require(path.join(BACKEND, 'services/part2.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const MOBILE = { 'X-AureonCare-Client': 'mobile' };
const call = async (method, url, { token, body } = {}) => {
  const r = await fetch(BASE + url, { method,
    headers: { 'Content-Type': 'application/json', ...MOBILE, ...(token ? { Authorization: 'Bearer ' + token } : {}) },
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
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const t = await provisionTenant(pool, { name: `Part2 ${RUN}` });
  const S = t.tenant.schema_name;
  const hash = await bcrypt.hash(PW, 12);
  const login = async (role) => {
    const email = `${role}_${RUN}@example.com`;
    await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
      VALUES (gen_random_uuid(),$1,'S',$2,$2,'active',$3,$4,NOW())`, [email, role, hash, t.practiceId]);
    const r = await call('POST', '/api/auth/login', { body: { email, password: PW } });
    if (!r.body.token) throw new Error(`login ${role}: ${JSON.stringify(r.body)}`);
    return r.body.token;
  };
  const admin = await login('admin');
  const doctor = await login('doctor');
  const desk = await login('receptionist');
  const pid = crypto.randomUUID();
  const pemail = `pat_${RUN}@example.com`;
  await pool.query(`INSERT INTO ${S}.patients (id, first_name, last_name, mrn, date_of_birth, email, portal_password_hash, portal_enabled)
    VALUES ($1,'Sam','Recovery',$2,'1985-03-03',$3,$4,true)`, [pid, `P2-${RUN}`, pemail, hash]);
  await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,practice_id,created_at)
    VALUES ($1,$2,'Sam','Recovery','patient','active',$3,NOW())`, [pid, pemail, t.practiceId]);
  const logCount = async () => Number((await pool.query(`SELECT count(*) FROM ${S}.part2_disclosures WHERE patient_id = $1`, [pid])).rows[0].count);

  // ── not protected: nothing changes ───────────────────────────────────────────────
  const free = await call('GET', `/api/fhir/bundle/${pid}`, { token: admin });
  check(`an unprotected patient's FHIR export works as before and logs nothing (got ${free.status})`, free.status === 200 && (await logCount()) === 0);
  check('...and documents carry no Part 2 notice', (await P2.noticeFor(pool.forTenant ? pool : { query: (q, v) => pool.query(q.replace('FROM patients', `FROM ${S}.patients`), v) }, pid)) === null);

  // ── marking the patient ──────────────────────────────────────────────────────────
  check('reception cannot mark a patient as Part 2', (await call('PUT', `/api/part2/patients/${pid}/protection`, { token: desk, body: { protected: true } })).status === 403);
  const mark = await call('PUT', `/api/part2/patients/${pid}/protection`, { token: doctor, body: { protected: true } });
  check(`a clinician marks the patient as Part 2 (got ${mark.status})`, mark.status === 200 && mark.body.protected === true);

  await require('../claimReady')(pool, { schema: S, practiceId: t.practiceId, patientId: pid, payer: 'Test Health Plan' });

  // ── without consent, records do not leave ────────────────────────────────────────
  const blocked = await call('GET', `/api/fhir/bundle/${pid}`, { token: admin });
  check(`FHIR export is refused without a Part 2 consent (got ${blocked.status})`, blocked.status === 403 && blocked.body.code === 'part2_consent_required' && /42 CFR Part 2/.test(blocked.body.error));
  const claim = await call('POST', '/api/claims', { token: admin, body: { patient_id: pid, payer: 'Test Health Plan', amount: 150, service_date: '2026-12-01', diagnosis_codes: ['F11.20'], procedure_codes: ['H0020'] } });
  check(`a claim can still be recorded inside the practice (got ${claim.status})`, claim.status === 201 || claim.status === 200);
  const claimId = claim.body.id || (claim.body.claim && claim.body.claim.id);
  const edi = await call('POST', `/api/edi/837/generate/${claimId}`, { token: admin, body: {} });
  check(`...but the 837 to the payer is refused (got ${edi.status})`, edi.status === 403 && edi.body.code === 'part2_consent_required');
  const emergency = await call('POST', `/api/part2/patients/${pid}/disclosures`, { token: doctor,
    body: { purpose: 'treatment', recipient: 'County ER', description: 'Medication list by phone', part2_emergency_reason: 'Unconscious on arrival, overdose suspected' } });
  check(`a medical emergency permits a treatment disclosure, logged as such (got ${emergency.status})`, emergency.status === 201 && emergency.body.basis === 'medical_emergency');
  check('...but not a payment disclosure', (await call('POST', `/api/part2/patients/${pid}/disclosures`, { token: doctor,
    body: { purpose: 'payment', recipient: 'Insurer', description: 'Claim', part2_emergency_reason: 'urgent' } })).status === 403);

  // ── consent ──────────────────────────────────────────────────────────────────────
  check('a consent without scope or expiry is refused (42 CFR 2.31)', (await call('POST', `/api/part2/patients/${pid}/consents`, { token: desk,
    body: { consent_type: 'tpo', signed_by_name: 'Sam Recovery' } })).status === 400);
  const consent = await call('POST', `/api/part2/patients/${pid}/consents`, { token: desk,
    body: { consent_type: 'tpo', information_scope: 'All SUD treatment records, diagnoses and medications', expiry_event: 'End of treatment', signed_by_name: 'Sam Recovery', signature_method: 'paper' } });
  check(`reception records a single TPO consent (got ${consent.status})`, consent.status === 201 && consent.body.active === true);
  const ok = await call('GET', `/api/fhir/bundle/${pid}`, { token: admin });
  const okEdi = await call('POST', `/api/edi/837/generate/${claimId}`, { token: admin, body: {} });
  check(`with the TPO consent, the FHIR export and the 837 go through (got ${ok.status}, ${okEdi.status})`, ok.status === 200 && okEdi.status === 200);
  const { rows: log } = await pool.query(`SELECT basis, purpose, consent_id FROM ${S}.part2_disclosures WHERE patient_id = $1 ORDER BY disclosed_at`, [pid]);
  check(`each disclosure is logged with its basis (got ${log.map((l) => `${l.basis}/${l.purpose}`).join(', ')})`, log.length === 3
    && log[0].basis === 'medical_emergency' && log.slice(1).every((l) => l.basis === 'consent' && String(l.consent_id) === String(consent.body.id))
    && log.some((l) => l.purpose === 'payment'));
  const { rows: [aud] } = await pool.query(`SELECT count(*)::int n FROM ${S}.audit_logs WHERE resource_type = 'part2_record' AND action_type = 'disclose' AND patient_id::text = $1`, [pid]);
  check('...and in the audit trail', aud.n === 3);
  const fp = await call('GET', `/api/fhir/patient/${pid}`, { token: admin });
  check('the FHIR Patient carries the 42CFRPart2 and restricted security labels', fp.status === 200
    && JSON.stringify(fp.body).includes('"42CFRPart2"') && JSON.stringify(fp.body).includes('"NORDSCLCD"'));
  check('documents for the patient carry the 2.32 redisclosure notice', (await P2.noticeFor({ query: (q, v) => pool.query(q.replace('FROM patients', `FROM ${S}.patients`), v) }, pid)) === P2.REDISCLOSURE_NOTICE);

  // ── the patient's view ───────────────────────────────────────────────────────────
  const plog = await call('POST', '/api/patient-portal/login', { body: { email: pemail, password: PW } });
  const ptok = plog.body.sessionToken;
  const mine = await call('GET', `/api/patient-portal/${pid}/part2`, { token: ptok });
  check(`the patient sees their consent and every disclosure (got ${mine.status})`, mine.status === 200 && mine.body.protected === true
    && mine.body.consents.length === 1 && mine.body.disclosures.length === 3 && mine.body.disclosures.some((d) => d.recipient === 'County ER'));
  const rev = await call('POST', `/api/patient-portal/${pid}/part2/consents/${consent.body.id}/revoke`, { token: ptok, body: {} });
  check(`the patient revokes the consent in the portal (got ${rev.status})`, rev.status === 200 && rev.body.active === false);
  check('...after which the 837 is refused again', (await call('POST', `/api/edi/837/generate/${claimId}`, { token: admin, body: {} })).status === 403);
  const view = await call('GET', `/api/part2/patients/${pid}`, { token: desk });
  check('staff see the revoked consent and the disclosure log', view.status === 200 && view.body.consents[0].active === false && view.body.disclosures.length === 3);

  // ── the patient signs a consent in the portal ───────────────────────────────────
  const unsigned = await call('POST', `/api/patient-portal/${pid}/part2/consents`, { token: ptok,
    body: { consent_type: 'tpo', information_scope: 'My SUD treatment records', expiry_event: 'End of treatment', signed_by_name: 'Someone Else', agree: true } });
  check(`a consent signed with a name that is not the patient's is refused (got ${unsigned.status})`, unsigned.status === 400 && /full name/.test(unsigned.body.error));
  check('...and one without the agreement box', (await call('POST', `/api/patient-portal/${pid}/part2/consents`, { token: ptok,
    body: { consent_type: 'tpo', information_scope: 'x', expiry_event: 'End of treatment', signed_by_name: 'Sam Recovery' } })).status === 400);
  const signed = await call('POST', `/api/patient-portal/${pid}/part2/consents`, { token: ptok,
    body: { consent_type: 'tpo', information_scope: 'My SUD treatment records', expiry_event: 'End of treatment', signed_by_name: '  sam  recovery ', agree: true } });
  const { rows: [sc] } = await pool.query(`SELECT signature_method, recorded_by FROM ${S}.part2_consents WHERE id = $1`, [signed.body.id || null]);
  check(`the patient signs a TPO consent themselves (got ${signed.status} ${JSON.stringify(signed.body).slice(0, 120)})`, signed.status === 201 && signed.body.active === true
    && sc && sc.signature_method === 'portal' && sc.recorded_by === null);
  check('...and with it the 837 goes through again', (await call('POST', `/api/edi/837/generate/${claimId}`, { token: admin, body: {} })).status === 200);
  check('another patient cannot sign on their behalf', (await call('POST', `/api/patient-portal/${crypto.randomUUID()}/part2/consents`, { token: ptok,
    body: { consent_type: 'tpo', information_scope: 'x', expiry_event: 'y', signed_by_name: 'Sam Recovery', agree: true } })).status >= 400);

  // ── single entries (migration 137) ──────────────────────────────────────────────
  const qid = crypto.randomUUID();
  await pool.query(`INSERT INTO ${S}.patients (id, first_name, last_name, mrn, date_of_birth, email) VALUES ($1,'Quinn','Mixed',$2,'1980-01-01',$3)`,
    [qid, `P2Q-${RUN}`, `q_${RUN}@example.com`]);
  await require('../claimReady')(pool, { schema: S, practiceId: t.practiceId, patientId: qid, payer: 'Test Health Plan' });
  const { rows: [dxSud] } = await pool.query(`INSERT INTO ${S}.diagnosis (patient_id, diagnosis_code, diagnosis_name, diagnosed_date) VALUES ($1,'F11.20','Opioid use disorder','2026-12-01') RETURNING id`, [qid]);
  await pool.query(`INSERT INTO ${S}.diagnosis (patient_id, diagnosis_code, diagnosis_name, diagnosed_date) VALUES ($1,'J06.9','Upper respiratory infection','2026-12-01')`, [qid]);
  const mk = async (dx) => (await call('POST', '/api/claims', { token: admin, body: { patient_id: qid, payer: 'Test Health Plan', amount: 90, service_date: '2026-12-01', diagnosis_codes: [dx], procedure_codes: ['99213'] } })).body.id;
  const cFlu = await mk('J06.9');
  const cSud = await mk('F11.20');
  check('nothing marked: both claims go out', (await call('POST', `/api/edi/837/generate/${cFlu}`, { token: admin, body: {} })).status === 200
    && (await call('POST', `/api/edi/837/generate/${cSud}`, { token: admin, body: {} })).status === 200);
  const ent = await call('GET', `/api/part2/patients/${qid}/entries`, { token: doctor });
  check(`staff list the patient's entries to mark (got ${ent.status})`, ent.status === 200 && ent.body.diagnosis.length === 2 && ent.body.claims.length === 2);
  check('reception cannot mark an entry', (await call('PUT', `/api/part2/entries/diagnosis/${dxSud.id}`, { token: desk, body: { protected: true } })).status === 403);
  check('an unknown kind of record is refused', (await call('PUT', `/api/part2/entries/users/${dxSud.id}`, { token: doctor, body: { protected: true } })).status === 400);
  const markDx = await call('PUT', `/api/part2/entries/diagnosis/${dxSud.id}`, { token: doctor, body: { protected: true } });
  check(`a clinician marks only the SUD diagnosis (got ${markDx.status})`, markDx.status === 200 && markDx.body.protected === true);
  const sudOut = await call('POST', `/api/edi/837/generate/${cSud}`, { token: admin, body: {} });
  check(`a claim with the marked diagnosis now needs a consent (got ${sudOut.status})`, sudOut.status === 403 && sudOut.body.code === 'part2_consent_required');
  check('...but the flu claim still goes out', (await call('POST', `/api/edi/837/generate/${cFlu}`, { token: admin, body: {} })).status === 200);
  check('the whole-record FHIR export needs a consent once any entry is marked', (await call('GET', `/api/fhir/bundle/${qid}`, { token: admin })).status === 403);
  const markClaim = await call('PUT', `/api/part2/entries/claims/${cFlu}`, { token: doctor, body: { protected: true } });
  check('marking the flu claim itself protects it too', markClaim.status === 200 && (await call('POST', `/api/edi/837/generate/${cFlu}`, { token: admin, body: {} })).status === 403);
  await call('PUT', `/api/part2/entries/claims/${cFlu}`, { token: doctor, body: { protected: false } });
  check('...and unmarking it lets it go again', (await call('POST', `/api/edi/837/generate/${cFlu}`, { token: admin, body: {} })).status === 200);
  const qview = await call('GET', `/api/part2/patients/${qid}`, { token: desk });
  check('the Part 2 panel counts the marked entries', qview.status === 200 && qview.body.protected === false && qview.body.protectedEntryCount === 1);

  report();
})().catch(report);
