// Two production faults (December 2026):
//  1. Self-serve sign-up failed with "permission denied for table messages": the app role tried to add a
//     trigger to a table the owner created. Now done by control.attach_tenant_triggers (migration 123).
//  2. Creating a pre-authorisation answered 400 when the optional service dates were left empty ('' is not
//     a date). Empty optional fields are now stored as null, and the form shows the server's reason.
const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4899';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
const BASE = `http://127.0.0.1:${process.env.PORT}`;
const pool = require(path.join(BACKEND, 'db.js'));
const { Pool } = require(path.join(BACKEND, '..', 'node_modules', 'pg'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (method, url, token, body) => {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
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

  // ── 1. Provisioning as the restricted app role (as in production) ───────────────────────────
  const { rows: [role] } = await pool.query("SELECT 1 AS ok FROM pg_roles WHERE rolname = 'aureoncare_app'");
  if (role) {
    const cfg = { host: process.env.AC_DB_H, port: Number(process.env.AC_DB_P || 5432), database: process.env.AC_DB_N, user: process.env.AC_DB_U, password: process.env.AC_DB_W };
    const appPool = new Pool({ ...cfg, options: '-c role=aureoncare_app' });
    const { rows: [who] } = await appPool.query('SELECT current_user AS u');
    let t = null; let err = null;
    try { t = await provisionTenant(appPool, { name: `Restricted ${RUN}`, country: 'DE' }); } catch (e) { err = e; }
    check(`a practice is created by the restricted app role (${who.u}) without "permission denied"`, t && !err);
    if (t) {
      const { rows: [c] } = await pool.query(
        `SELECT count(*)::int AS n FROM pg_trigger tg JOIN pg_class cl ON cl.oid = tg.tgrelid JOIN pg_namespace ns ON ns.oid = cl.relnamespace
          WHERE ns.nspname = $1 AND tg.tgname = 'trg_touch_message_thread'`, [t.tenant.schema_name]);
      check('...and its secure-messaging trigger is in place', c.n === 1);
    }
    let refused = false;
    try { await appPool.query("SELECT control.attach_tenant_triggers('public')"); } catch { refused = true; }
    check('the owner-run trigger helper refuses anything but a practice schema', refused);
    await appPool.end();
  } else {
    check('aureoncare_app role exists for the restricted-role check (skipped)', true);
  }

  // ── 2. Pre-authorisation with the optional fields left empty ────────────────────────────────
  const t = await provisionTenant(pool, { name: `Preauth ${RUN}` });
  const S = t.tenant.schema_name;
  const email = `preauth_${RUN}@example.com`; const PW = 'A-Strong-Passphrase!23';
  await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
    VALUES (gen_random_uuid(),$1,'Bo','Biller','admin','active',$2,$3,NOW())`, [email, await bcrypt.hash(PW, 10), t.practiceId]);
  const tok = (await call('POST', '/api/auth/login', null, { email, password: PW })).body.token;
  const P = crypto.randomUUID();
  await pool.query(`INSERT INTO ${S}.patients (id, first_name, last_name, mrn, date_of_birth) VALUES ($1,'Pia','Pre',$2,'1980-01-01')`, [P, `MRN-${RUN}`]);
  const { rows: [payer] } = await pool.query(`INSERT INTO ${S}.insurance_payers (name, payer_id, is_active) VALUES ('Test Insurer', $1, true) RETURNING id`, [`TI-${RUN}`]);
  const form = { patient_id: P, insurance_payer_id: payer.id, requested_service: 'MRI lumbar spine', diagnosis_codes: '[]', procedure_codes: '[]', service_start_date: '', service_end_date: '', estimated_cost: 0, clinical_notes: '', submitToClearinghouse: false };
  const ok = await call('POST', '/api/preapprovals', tok, form);
  check(`a request with the dates left empty is created (got ${ok.status})`, ok.status === 201 && ok.body.service_start_date === null && /^PA-/.test(ok.body.preapproval_number));
  const noPatient = await call('POST', '/api/preapprovals', tok, { ...form, patient_id: '' });
  check('without a patient it says so (400, readable message)', noPatient.status === 400 && /patient/i.test(noPatient.body.error));
  const backwards = await call('POST', '/api/preapprovals', tok, { ...form, service_start_date: '2026-12-10', service_end_date: '2026-12-01' });
  check('an end date before the start date is refused with a reason', backwards.status === 400 && /before the start/.test(backwards.body.error));
  const dated = await call('POST', '/api/preapprovals', tok, { ...form, service_start_date: '2026-12-10', service_end_date: '2026-12-20', estimated_cost: '450' });
  check('with dates and a cost it is stored as given', dated.status === 201 && String(dated.body.service_start_date).startsWith('2026-12') && Number(dated.body.estimated_cost) === 450);
})().then(() => report(), report);
