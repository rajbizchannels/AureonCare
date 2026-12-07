// One person, one identity: name, date of birth, gender, phone, email and address stay the
// same on the account (public.users), the patient chart in every practice (patients.id =
// users.id) and the provider record (providers.id = users.id), whichever side is edited.
// Also: the email rules (unique, never moved by a practice that does not own the account)
// and the one-off reconciliation script.

const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4914';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
process.env.AC_RL_TEST_BYPASS = '1';
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const notify = require(path.join(BACKEND, 'services/notificationService.js'));
notify.sendEmail = async () => ({ sent: false, reason: 'test' });

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const identity = require(path.join(BACKEND, 'services/identitySync.js'));
const { reconcile, decide } = require(path.join(BACKEND, 'scripts/reconcile-identities.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (method, url, token, body) => {
  const r = await fetch(BASE + url, { method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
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
const d = (v) => identity.dateOnly(v);

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const mkUser = async (email, role, practiceId) => (await pool.query(
    `INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
     VALUES (gen_random_uuid(),$1,'Sam','Staff',$2,'active',$3,$4,NOW()) RETURNING id`, [email, role, await bcrypt.hash(PW, 12), practiceId])).rows[0].id;
  const login = async (email) => (await call('POST', '/api/auth/login', null, { email, password: PW })).body.token;
  const user = async (id) => (await pool.query('SELECT * FROM public.users WHERE id = $1', [id])).rows[0];

  const A = await provisionTenant(pool, { name: `IdA ${RUN}` });
  const B = await provisionTenant(pool, { name: `IdB ${RUN}` });
  const sA = A.tenant.schema_name; const sB = B.tenant.schema_name;
  const chart = async (schema, id) => (await pool.query(`SELECT * FROM ${schema}.patients WHERE id = $1`, [id])).rows[0];

  const adminAEmail = `adm_a_${RUN}@example.com`;
  const adminAId = await mkUser(adminAEmail, 'admin', A.practiceId);
  const adminA = await login(adminAEmail);
  const nurseEmail = `nurse_${RUN}@example.com`;
  await mkUser(nurseEmail, 'nurse', A.practiceId);
  const nurse = await login(nurseEmail);
  check('admin and nurse of practice A can sign in', Boolean(adminA && nurse));

  // ── Chart created by staff: the account takes the chart's identity ─────────
  const pEmail = `pat_${RUN}@example.com`;
  const created = await call('POST', '/api/patients', adminA, {
    first_name: 'Paula', last_name: 'Patient', mrn: `MRN-A-${RUN}`, date_of_birth: '1985-04-12', gender: 'Female',
    phone: '555-0100', email: pEmail, address: '1 Main St', city: 'Springfield', state: 'IL', zip: '62701' });
  check('a patient with an email is created with a linked account', created.status === 201 && created.body.id);
  const pid = created.body.id;
  let u = await user(pid);
  check('the new account carries date of birth, gender and address from the chart',
    u && d(u.date_of_birth) === '1985-04-12' && u.gender === 'Female' && u.address === '1 Main St' && u.city === 'Springfield' && u.zip === '62701');

  // ── Chart edited by staff: the account follows ──────────────────────────────
  const edit = await call('PUT', `/api/patients/${pid}`, adminA, {
    first_name: 'Paola', last_name: 'Patiente', dob: '1985-04-13', gender: 'Other', phone: '555-0199', address: '2 Side St', zip: '62702' });
  check('staff can edit the chart', edit.status === 200);
  u = await user(pid);
  check('the account gets the new name', u.first_name === 'Paola' && u.last_name === 'Patiente');
  check('...date of birth, gender, phone and address', d(u.date_of_birth) === '1985-04-13' && u.gender === 'Other' && u.phone === '555-0199' && u.address === '2 Side St' && u.zip === '62702');

  // Email: changeable by the practice for its own patient-only account, and kept unique.
  const newEmail = `pat_new_${RUN}@example.com`;
  const moved = await call('PUT', `/api/patients/${pid}`, adminA, { email: newEmail.toUpperCase() });
  check('the practice can change its own patient\'s email', moved.status === 200);
  u = await user(pid);
  check('...and the account\'s sign-in email follows (lower-cased)', u.email === newEmail);
  const clash = await call('PUT', `/api/patients/${pid}`, adminA, { email: adminAEmail });
  check('an email used by another account is refused', clash.status === 409);
  check('...and nothing changed', (await user(pid)).email === newEmail && (await chart(sA, pid)).email === newEmail);

  // ── The same person is also a patient at practice B ─────────────────────────
  await pool.query(`INSERT INTO ${sB}.patients (id, first_name, last_name, mrn, date_of_birth, email, status)
                    VALUES ($1, 'Old', 'Name', $2, '1970-01-01', $3, 'active')`, [pid, `MRN-B-${RUN}`, newEmail]);
  await pool.query(`INSERT INTO public.memberships (user_id, practice_id, role) VALUES ($1, $2, 'patient')`, [pid, B.practiceId]);
  const linked = await identity.linkedPractices(pool, pid, newEmail);
  check('both practices are found for the account', linked.some((t) => t.schema_name === sA) && linked.some((t) => t.schema_name === sB));

  const edit2 = await call('PUT', `/api/patients/${pid}`, adminA, { last_name: 'Synced', phone: '555-0222' });
  check('a chart edit in A succeeds', edit2.status === 200);
  const cb = await chart(sB, pid);
  check('the chart in practice B follows the edit made in A', cb.last_name === 'Synced' && cb.phone === '555-0222');
  const shared = await call('PUT', `/api/patients/${pid}`, adminA, { email: `pat_other_${RUN}@example.com` });
  check('A cannot move the sign-in email of a person who is also a patient at B', shared.status === 409 && shared.body.code === 'identity_shared');
  check('...and the email is unchanged everywhere', (await user(pid)).email === newEmail && (await chart(sA, pid)).email === newEmail);

  // The portal / mobile path (and any other caller) through the service directly.
  await identity.propagateIdentity(pool, pid, { phone: '555-0333', address: '3 Portal Rd' }, { originSchema: sB });
  check('a portal profile change reaches the account and the other chart',
    (await user(pid)).phone === '555-0333' && (await chart(sA, pid)).address === '3 Portal Rd');

  // ── Provider and account ────────────────────────────────────────────────────
  const docEmail = `doc_${RUN}@example.com`;
  const doc = await call('POST', '/api/users', adminA, { firstName: 'Dora', lastName: 'Doctor', role: 'doctor', email: docEmail, phone: '555-0400', password: PW });
  check('a doctor user is created with a provider record', doc.status === 201);
  const docId = doc.body.id;
  const pEdit = await call('PUT', `/api/providers/${docId}`, adminA, { firstName: 'Dorothy', phone: '555-0401' });
  check('the provider record can be edited', pEdit.status === 200);
  u = await user(docId);
  check('a provider edit reaches the account', u.first_name === 'Dorothy' && u.phone === '555-0401');
  const uEdit = await call('PUT', `/api/users/${docId}`, adminA, { lastName: 'Physician', phone: '555-0402', gender: 'Female', date_of_birth: '1975-02-03' });
  check('the account can be edited in user management', uEdit.status === 200);
  const { rows: [prov] } = await pool.query('SELECT * FROM public.providers WHERE id = $1', [docId]);
  check('an account edit reaches the provider record', prov.last_name === 'Physician' && prov.phone === '555-0402');
  u = await user(docId);
  check('...and the account stores date of birth and gender', d(u.date_of_birth) === '1975-02-03' && u.gender === 'Female');
  const nurseMove = await call('PUT', `/api/providers/${docId}`, nurse, { email: `doc_x_${RUN}@example.com` });
  check('a nurse cannot change a clinician\'s sign-in email', nurseMove.status === 403 || nurseMove.status === 409);
  check('...it is unchanged', (await user(docId)).email === docEmail);

  // The doctor is also a patient here: their chart follows the account.
  await pool.query(`INSERT INTO ${sA}.patients (id, first_name, last_name, mrn, date_of_birth, email, status)
                    VALUES ($1, 'Dora', 'Doctor', $2, '1999-09-09', $3, 'active')`, [docId, `MRN-D-${RUN}`, docEmail]);
  await call('PUT', `/api/users/${docId}`, adminA, { firstName: 'Dot' });
  const dc = await chart(sA, docId);
  check('an account edit reaches the person\'s own patient chart', dc.first_name === 'Dot');

  // ── Reconciliation script ───────────────────────────────────────────────────
  const dd = decide(['phone', 'email', 'gender'], { phone: '1', email: 'a@x.test', gender: null, updated_at: new Date(2020, 0, 1) },
    { phone: '2', email: 'A@X.test', gender: 'Male', updated_at: new Date(2024, 0, 1) });
  check('reconcile: emails differing only in case are not a mismatch', !dd.differences.some((x) => x.field === 'email'));
  check('reconcile: the newer side wins a real difference, a blank side is filled',
    dd.toRecord.phone === '2' && dd.toRecord.gender === 'Male' && !('phone' in dd.toAccount));

  await pool.query(`UPDATE public.users SET phone = 'drifted', date_of_birth = NULL, updated_at = now() - interval '1 day' WHERE id = $1`, [pid]);
  await pool.query(`UPDATE ${sA}.patients SET updated_at = now() WHERE id = $1`, [pid]);
  const dry = await reconcile(pool, { schema: sA });
  const mine = dry.rows.find((r) => r.id === pid);
  check('dry run reports the drifted account', mine && mine.differences.some((x) => x.field === 'phone') && mine.differences.some((x) => x.field === 'date_of_birth'));
  check('dry run changes nothing', (await user(pid)).phone === 'drifted');
  const fixed = await reconcile(pool, { schema: sA, fix: true });
  u = await user(pid);
  check('--fix applies the chart\'s values', fixed.fixed >= 1 && u.phone === '555-0333' && d(u.date_of_birth) === '1985-04-13');
  const again = await reconcile(pool, { schema: sA });
  check('a second run finds nothing for that person', !again.rows.some((r) => r.id === pid));

  report();
})().catch(report);
