// /api/payments records money received elsewhere and never takes card data.
const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4961';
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
    const A = await mk('PayGuard', ['admin', 'nurse']);
    const { rows: [pt] } = await pool.query(`INSERT INTO ${A.T}.patients (id, first_name, last_name, date_of_birth, mrn) VALUES (gen_random_uuid(),'Pay','Guard','1980-01-01',$1) RETURNING id`, [`MRN-PG-${RUN}`]);
    const base = { payment_number: `PAY-T-${RUN}`, patient_id: pt.id, amount: 25, payment_status: 'completed', payment_date: new Date().toISOString() };

    let r = await api('POST', '/payments', A.admin.token, { ...base, payment_method: 'credit_card', card_number: '4242424242424242', cvv: '123', transaction_id: 'AUTH1234' });
    check('a full card number and CVV are refused', r.status === 400 && /never accepted/.test(r.body.error || ''));
    r = await api('POST', '/payments', A.admin.token, { ...base, payment_method: 'credit_card' });
    check('a card payment recorded without the terminal reference is refused', r.status === 400 && /reference/.test(r.body.error || ''));
    r = await api('POST', '/payments', A.admin.token, { ...base, payment_method: 'credit_card', transaction_id: 'AUTH1234', card_last_four: '42424242' });
    check('card_last_four must be 4 digits', r.status === 400);
    r = await api('POST', '/payments', A.admin.token, { ...base, payment_method: 'credit_card', transaction_id: 'AUTH1234', card_last_four: '4242' });
    check('a card payment taken on another terminal, with its reference, is recorded', r.status === 201 && r.body.transaction_id === 'AUTH1234');
    r = await api('POST', '/payments', A.admin.token, { ...base, payment_number: `PAY-C-${RUN}`, payment_method: 'cash' });
    check('a cash payment needs no reference', r.status === 201);
    const id = r.body.id;
    r = await api('PUT', `/payments/${id}`, A.admin.token, { cvv: '999' });
    check('editing refuses card data too', r.status === 400);
    r = await api('POST', '/payments', A.nurse.token, { ...base, payment_number: `PAY-N-${RUN}`, payment_method: 'cash' });
    check('a nurse (no Payments permission) cannot record payments', r.status === 403);
    r = await api('GET', '/payments', A.nurse.token);
    check('a nurse cannot list payments', r.status === 403);
    r = await api('GET', '/payments', A.admin.token);
    check('an admin can list payments', r.status === 200);
    report();
  } catch (e) { report(e); }
})();
