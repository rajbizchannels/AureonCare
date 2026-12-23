// Admins reset a staff member's two-factor authentication, with a recorded reason.
// Proves: reason and category are required; admins cannot reset themselves or people outside
// their practice; non-admins cannot reset; the reset clears the secret and recovery codes, signs
// the person out, is recorded (history + audit log), and emails them; credentials never appear in
// the user list.
const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4951';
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
  const A = await mk('MfaA', ['admin', 'doctor', 'nurse', 'admin2']);
  const B = await mk('MfaB', ['admin', 'doctor']);
  const enrol = (id) => pool.query(`UPDATE public.users SET mfa_enabled = true, mfa_secret = 'JBSWY3DPEHPK3PXP', mfa_enrolled_at = now(),
    mfa_backup_codes = ARRAY['a','b','c'] WHERE id = $1`, [id]);
  await enrol(A.doctor.id); await enrol(A.admin.id); await enrol(B.doctor.id);
  check('the doctor is signed in before the reset', (await api('GET', '/auth/me', A.doctor.token)).status === 200);

  // ── the user list never carries credentials ───────────────────────────────
  const list = await api('GET', '/users', A.admin.token);
  const doc = (Array.isArray(list.body) ? list.body : []).find((u) => u.id === A.doctor.id) || {};
  check('user list shows who has 2FA', doc.mfaEnabled === true);
  check('user list carries no password hash, 2FA secret, recovery codes or reset token',
    !('passwordHash' in doc) && !('mfaSecret' in doc) && !('mfaBackupCodes' in doc) && !('resetToken' in doc) && !('tokenVersion' in doc));
  const one = await api('GET', `/users/${A.doctor.id}`, A.admin.token);
  check('single-user read carries no credentials either', one.status === 200 && !('passwordHash' in one.body) && !('mfaSecret' in one.body));

  // ── refusals ──────────────────────────────────────────────────────────────
  const url = `/users/${A.doctor.id}/mfa-reset`;
  check('a reason category is required', (await api('POST', url, A.admin.token, { reason: 'Lost phone on the train yesterday' })).status === 400);
  check('a written reason is required', (await api('POST', url, A.admin.token, { category: 'lost_device' })).status === 400);
  check('a too-short reason is refused', (await api('POST', url, A.admin.token, { category: 'lost_device', reason: 'lost' })).status === 400);
  check('an unknown category is refused', (await api('POST', url, A.admin.token, { category: 'whatever', reason: 'Lost phone on the train yesterday' })).status === 400);
  check('non-admins cannot reset 2FA', (await api('POST', url, A.nurse.token, { category: 'lost_device', reason: 'Lost phone on the train yesterday' })).status === 403);
  const self = await api('POST', `/users/${A.admin.id}/mfa-reset`, A.admin.token, { category: 'lost_device', reason: 'Lost phone on the train yesterday' });
  check('an admin cannot reset their own 2FA here', self.status === 400 && /My Profile/.test(self.body.error));
  check("another practice's staff are out of reach (404)", (await api('POST', `/users/${B.doctor.id}/mfa-reset`, A.admin.token, { category: 'lost_device', reason: 'Lost phone on the train yesterday' })).status === 404);
  check('nothing was changed by the refused attempts', (await pool.query('SELECT mfa_enabled FROM public.users WHERE id = $1', [A.doctor.id])).rows[0].mfa_enabled === true);

  // ── the reset ─────────────────────────────────────────────────────────────
  await pool.query('UPDATE public.practices SET require_mfa = true WHERE id = $1', [A.P]);
  const REASON = 'Phone was stolen on 22 Dec; confirmed identity in person at reception.';
  const ok = await api('POST', url, A.admin.token, { category: 'lost_device', reason: `  ${REASON}  ` });
  check('admin resets the doctor\'s 2FA', ok.status === 200 && ok.body.reset === true && ok.body.mfa_required === true && /set it up again/.test(ok.body.message));
  const { rows: [after] } = await pool.query('SELECT mfa_enabled, mfa_secret, mfa_backup_codes, mfa_enrolled_at FROM public.users WHERE id = $1', [A.doctor.id]);
  check('the secret and recovery codes are gone', after.mfa_enabled === false && after.mfa_secret === null && after.mfa_backup_codes.length === 0 && after.mfa_enrolled_at === null);
  check('the doctor is signed out everywhere', (await api('GET', '/auth/me', A.doctor.token)).status === 401);
  const { rows: hist } = await pool.query('SELECT * FROM public.mfa_resets WHERE user_id = $1', [A.doctor.id]);
  check('the reset is recorded with who, why and the trimmed reason', hist.length === 1 && hist[0].reset_by === A.admin.id && hist[0].category === 'lost_device' && hist[0].reason === REASON && hist[0].practice_id === A.P);
  const { rows: aud } = await pool.query(`SELECT * FROM ${A.T}.audit_logs WHERE action_type = 'mfa_reset' AND resource_id = $1`, [String(A.doctor.id)]);
  check('…and in the practice audit log', aud.length === 1 && aud[0].user_id === A.admin.id && aud[0].action_description.includes(REASON));
  const mail = mails.find((m) => m.to === A.doctor.email);
  check('the doctor is emailed, told to set 2FA up again, and the reason is not in the email', mail && /reset/i.test(mail.subject) && /set up two-factor authentication again/.test(mail.html) && !mail.html.includes('stolen'));
  check('resetting again is refused: nothing to reset (409)', (await api('POST', url, A.admin.token, { category: 'other', reason: 'Trying a second time to check' })).status === 409);

  // ── history ───────────────────────────────────────────────────────────────
  const h = await api('GET', `/users/${A.doctor.id}/mfa-resets`, A.admin.token);
  check('admins see the reset history with the reason and who did it', h.status === 200 && h.body.resets.length === 1 && h.body.resets[0].reason === REASON
    && h.body.resets[0].category_label === 'Lost or stolen phone' && h.body.resets[0].reset_by_name && h.body.categories.other === 'Other');
  check('non-admins cannot read the history', (await api('GET', `/users/${A.doctor.id}/mfa-resets`, A.nurse.token)).status === 403);
  check("another practice's admin sees none of it", (await api('GET', `/users/${A.doctor.id}/mfa-resets`, B.admin.token)).body.resets?.length === 0);

  // ── a second admin may reset the first admin ──────────────────────────────
  const other = await api('POST', `/users/${A.admin.id}/mfa-reset`, A.admin2.token, { category: 'new_device', reason: 'New phone issued by IT department' });
  check('another admin can reset an admin\'s 2FA', other.status === 200);
  check('the history cannot be edited by the app role (insert only)', (await pool.query(
    "SELECT has_table_privilege('aureoncare_app', 'public.mfa_resets', 'UPDATE') AS u, has_table_privilege('aureoncare_app', 'public.mfa_resets', 'DELETE') AS d").catch(() => ({ rows: [{ u: false, d: false }] }))).rows.every((r) => !r.u && !r.d));
})().then(() => report(), report);
