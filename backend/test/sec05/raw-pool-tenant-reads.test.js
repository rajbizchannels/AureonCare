// Practice data that used to be queried on the shared pool (FHIR tracking, archive rules) now
// runs on the practice's own schema. (Per-practice archives: archive-per-practice.test.js.)
const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4971';
delete process.env.AC_ARCH_URI; delete process.env.AC_ARCH_H;
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_IDX_K = process.env.AC_IDX_K || crypto.randomBytes(32).toString('base64');
process.env.AC_PW_BREACH_CHECK = 'false';
process.env.AC_FE_URL = 'https://app.example.test';
delete process.env.AC_ADMIN_EMAIL; delete process.env.AC_ADMIN_PHONE;
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const notify = require(path.join(BACKEND, 'services/notificationService.js'));
const mails = [];
notify.sendEmail = async (to, subject, html) => { mails.push({ to, subject, html }); return { sent: true }; };
const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (method, url, token, body) => {
  const r = await fetch(`${BASE}/api${url}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, body: b || {} };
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
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const mk = async (label, roles) => {
    const t = await provisionTenant(pool, { name: `${label} ${RUN}` });
    const people = {};
    for (const role of roles) {
      const email = `${role}_${label}_${RUN}@example.com`.toLowerCase();
      const { rows: [u] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
        VALUES (gen_random_uuid(),$1,$2,'Tester',$3,'active',$4,$5,NOW()) RETURNING id`, [email, role === 'admin2' ? 'Second' : role, role === 'admin2' ? 'admin' : role, await bcrypt.hash(PW, 12), t.practiceId]);
      await pool.query(`INSERT INTO public.memberships (user_id, practice_id, role, status) VALUES ($1,$2,$3,'active') ON CONFLICT DO NOTHING`, [u.id, t.practiceId, role === 'admin2' ? 'admin' : role]);
      const login = await api('POST', '/auth/login', null, { email, password: PW });
      people[role] = { id: u.id, email, token: login.body.token };
    }
    return { P: t.practiceId, T: t.tenant.schema_name, ...people };
  };
  try {
    const A = await mk('RawPoolA', ['admin']);
    const B = await mk('RawPoolB', ['admin']);
    const { makeTenantDb } = require(path.join(BACKEND, 'db/requestTenantDb.js'));
    const fhir = require(path.join(BACKEND, 'services/fhirTrackingIntegration.js'));
    const { rows: [pt] } = await pool.query(`INSERT INTO ${A.T}.patients (id, first_name, last_name, date_of_birth, mrn) VALUES (gen_random_uuid(),'Raw','Pool','1980-01-01',$1) RETURNING id`, [`MRN-RP-${RUN}`]);
    const { rows: [lo] } = await pool.query(`INSERT INTO ${A.T}.lab_orders (id, patient_id, provider_id) VALUES (gen_random_uuid(), $1, $2) RETURNING id`, [pt.id, A.admin.id]);

    const dbA = makeTenantDb(pool, A.T);
    const tracking = await fhir.initializeLabOrderTracking({ db: dbA, labOrderId: lo.id, labOrder: { id: lo.id, patient_id: pt.id, status: 'pending', test_name: 'CBC' }, userId: A.admin.id });
    check('lab order tracking is created on the practice connection', tracking && tracking.id);
    const { rows: [linked] } = await pool.query(`SELECT fhir_tracking_id FROM ${A.T}.lab_orders WHERE id = $1`, [lo.id]);
    check('the outer and inner transaction both committed (order linked to its tracking)', linked && String(linked.fhir_tracking_id) === String(tracking.id));
    const { rows: [inA] } = await pool.query(`SELECT count(*)::int n FROM ${A.T}.fhir_tracking WHERE id = $1`, [tracking.id]);
    const { rows: [inB] } = await pool.query(`SELECT count(*)::int n FROM ${B.T}.fhir_tracking WHERE id = $1`, [tracking.id]);
    check('tracking lives in practice A only', inA.n === 1 && inB.n === 0);
    const { rows: [ev] } = await pool.query(`SELECT count(*)::int n FROM ${A.T}.fhir_tracking_events WHERE fhir_tracking_id = $1`, [tracking.id]);
    check('tracking events are written in practice A', ev.n >= 1);
    dbA.release();

    let r = await api('GET', `/fhir-tracking/resource/ServiceRequest/${lo.id}`, A.admin.token);
    check('practice A reads its tracking through the API', r.status === 200);
    r = await api('GET', `/fhir-tracking/resource/ServiceRequest/${lo.id}`, B.admin.token);
    check('practice B cannot see practice A tracking', r.status === 404 || (r.status === 200 && !(r.body && (r.body.id || (r.body.tracking && r.body.tracking.id)))));

    r = await api('POST', '/archive-rules', A.admin.token, { ruleName: `Rule ${RUN}`, selectedModules: ['tasks'], scheduleType: 'daily', enabled: true });
    check('archive rules are saved in the practice schema', r.status === 201 || r.status === 200);
    const ruleId = r.body.id || (r.body.rule && r.body.rule.id) || (r.body.data && r.body.data.id);
    const { rows: [rule] } = await pool.query(`SELECT id FROM ${A.T}.archive_rules WHERE rule_name = $1`, [`Rule ${RUN}`]);
    check('the rule is in practice A, not public', !!rule);
    r = await api('GET', '/archive-rules', B.admin.token);
    const listB = Array.isArray(r.body) ? r.body : (r.body.rules || r.body.data || []);
    check('practice B does not see practice A rules', r.status === 200 && !listB.some((x) => x.rule_name === `Rule ${RUN}`));
    r = await api('POST', `/archive-rules/${rule.id}/trigger`, A.admin.token);
    check('without archive storage, running a rule says so', r.status === 503 && r.body.code === 'ARCHIVE_NOT_CONFIGURED');
    void ruleId;
    report();
  } catch (e) { report(e); }
})();
