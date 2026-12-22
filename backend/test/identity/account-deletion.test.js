// Self-service account deletion: GET/DELETE /api/account (staff) and the portal twin
// GET /api/patient-portal/:pid/account/deletion, POST …/account/delete. Demo data only.

const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4895';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_IDX_K = process.env.AC_IDX_K || crypto.randomBytes(32).toString('base64');
process.env.AC_PW_BREACH_CHECK = 'false';
process.env.FRONTEND_URL = 'https://app.example.test';
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const outbox = [];
const notify = require(path.join(BACKEND, 'services/notificationService.js'));
notify.sendEmail = async (to, subject, html) => { outbox.push({ to, subject, html }); return { sent: true }; };
const pool = require(path.join(BACKEND, 'db.js'));
const { expandLink, firstLinkIn, tokenOf } = require(path.join(__dirname, '..', 'helpers', 'links.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const obj = (v) => v || {};
const app = async (method, url, token, body) => {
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
const PHRASE = 'DELETE MY ACCOUNT';

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const t = await provisionTenant(pool, { name: `Lakeside Health ${RUN}` });
  const T = t.tenant.schema_name;
  const mk = async (role, last, { provider = false } = {}) => {
    const email = `${role}_${last.toLowerCase()}_${RUN}@example.com`;
    const { rows: [u] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
      VALUES (gen_random_uuid(),$1,'Jamie',$2,$3,'active',$4,$5,NOW()) RETURNING id`, [email, last, role, await bcrypt.hash(PW, 12), t.practiceId]);
    await pool.query(`INSERT INTO public.memberships (user_id, practice_id, role, status) VALUES ($1,$2,$3,'active') ON CONFLICT DO NOTHING`, [u.id, t.practiceId, role]);
    if (provider) await pool.query(`INSERT INTO public.providers (id, first_name, last_name, specialization, license_number) VALUES ($1,'Jamie',$2,'General Practice','GMC 9')`, [u.id, last]);
    return { id: u.id, email, token: obj((await app('POST', '/auth/login', null, { email, password: PW })).body).token };
  };
  const admin = await mk('admin', 'Founder');
  const doctor = await mk('doctor', 'Achebe', { provider: true });
  const mkPatient = async (first, accountPw = null) => {
    const pid = crypto.randomUUID(); const email = `pt_${first.toLowerCase()}_${RUN}@example.com`;
    await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,practice_id,password_hash,created_at) VALUES ($1,$2,$3,'Demo','patient','active',$4,$5,NOW())`,
      [pid, email, first, t.practiceId, accountPw ? await bcrypt.hash(accountPw, 12) : null]);
    await pool.query(`INSERT INTO ${T}.patients (id, first_name, last_name, status, mrn, date_of_birth, email) VALUES ($1,$2,'Demo','Active',$3,'1988-08-08',$4)`,
      [pid, first, `MRN-${first}-${RUN}`, email]);
    await app('POST', '/portal-invites', admin.token, { patientId: pid });
    const mail = outbox.filter((m) => m.to === email).pop();
    await app('POST', '/portal-invites/accept', null, { token: tokenOf(await expandLink(firstLinkIn(mail.html), BASE)), password: PW });
    const pl = await app('POST', '/patient-portal/login', null, { email, password: PW });
    return { id: pid, email, token: obj(pl.body).sessionToken };
  };

  // ── a patient deletes their account ─────────────────────────────────────────────
  const pat = await mkPatient('Mina');
  check('the demo patient signs in to the portal', Boolean(pat.token));
  const P = `/patient-portal/${pat.id}`;
  await pool.query(`INSERT INTO ${T}.appointments (patient_id, provider_id, practice_id, start_time, end_time, duration_minutes, status, reason)
    VALUES ($1,$2,$3, now() + interval '3 days', now() + interval '3 days 30 minutes', 30, 'scheduled', 'Annual review')`, [pat.id, doctor.id, t.practiceId]);
  await pool.query(`INSERT INTO ${T}.notification_preferences (patient_id, channel_type, is_enabled, contact_info) VALUES ($1,'whatsapp',true,'+447700900111')`, [pat.id]);
  await pool.query(`INSERT INTO ${T}.whatsapp_contacts (person_kind, person_id, phone_e164) VALUES ('patient',$1,'+447700900111')`, [pat.id]);

  const prev = await app('GET', `${P}/account/deletion`, pat.token);
  check(`the patient sees what is deleted and kept (got ${prev.status})`, prev.status === 200 && prev.body.canDelete === true
    && prev.body.confirmPhrase === PHRASE && prev.body.deletes.length > 0 && prev.body.keeps.length > 0 && Array.isArray(prev.body.blockers));
  const noPhrase = await app('POST', `${P}/account/delete`, pat.token, { confirm: 'delete it', password: PW });
  check(`a WRONG PHRASE -> 400 field confirm (got ${noPhrase.status})`, noPhrase.status === 400 && noPhrase.body.field === 'confirm');
  const noPw = await app('POST', `${P}/account/delete`, pat.token, { confirm: PHRASE });
  check(`no password -> 400 field password (got ${noPw.status})`, noPw.status === 400 && noPw.body.field === 'password');
  const badPw = await app('POST', `${P}/account/delete`, pat.token, { confirm: PHRASE, password: 'not-it' });
  check(`a wrong password -> 401 (got ${badPw.status})`, badPw.status === 401);
  outbox.length = 0;
  const del = await app('POST', `${P}/account/delete`, pat.token, { confirm: PHRASE, password: PW });
  check(`the patient deletes their account (got ${del.status})`, del.status === 200 && del.body.deleted === true && del.body.message);
  check('...a confirmation goes to the OLD address', outbox.some((m) => m.to === pat.email && /deleted/i.test(m.subject)));
  check('...the old portal session is refused at once', (await app('GET', `${P}/profile`, pat.token)).status === 401);
  check('...portal sign-in fails', (await app('POST', '/patient-portal/login', null, { email: pat.email, password: PW })).status >= 400);
  check('...staff sign-in fails', (await app('POST', '/auth/login', null, { email: pat.email, password: PW })).status === 401);
  const u = (await pool.query('SELECT * FROM public.users WHERE id = $1', [pat.id])).rows[0];
  check('...the account is emptied and marked deleted', u.email === `deleted+${pat.id}@deleted.invalid` && u.status === 'deleted' && u.deleted_at
    && !u.password_hash && !u.mfa_secret && (u.mfa_backup_codes || []).length === 0);
  check('...and a patient-only account\'s name is cleared', u.first_name === '' && u.last_name === '');
  const chart = (await pool.query(`SELECT * FROM ${T}.patients WHERE id = $1`, [pat.id])).rows[0];
  check('THE CHART STAYS, with portal access off', chart && chart.first_name === 'Mina' && chart.portal_enabled === false && !chart.portal_password_hash);
  check('...appointments stay', (await pool.query(`SELECT 1 FROM ${T}.appointments WHERE patient_id = $1`, [pat.id])).rows.length === 1);
  check('...sessions, notification preferences and WhatsApp numbers are gone',
    (await pool.query(`SELECT 1 FROM ${T}.patient_portal_sessions WHERE patient_id = $1`, [pat.id])).rows.length === 0
    && (await pool.query(`SELECT 1 FROM ${T}.notification_preferences WHERE patient_id = $1`, [pat.id])).rows.length === 0
    && (await pool.query(`SELECT 1 FROM ${T}.whatsapp_contacts WHERE person_id = $1`, [pat.id])).rows.length === 0);
  check('...memberships are removed', (await pool.query('SELECT 1 FROM public.memberships WHERE user_id = $1', [pat.id])).rows.length === 0);
  check('...audited in the practice', (await pool.query(`SELECT 1 FROM ${T}.audit_logs WHERE user_id = $1 AND resource_type = 'user_account' AND action_type = 'delete'`, [pat.id])).rows.length === 1);
  check('...and on the platform', (await pool.query(`SELECT 1 FROM control.audit_log WHERE action = 'account.self_deleted' AND target_id = $1`, [String(pat.id)])).rows.length === 1);

  // A patient may confirm with the account password instead of the portal password.
  const pat2 = await mkPatient('Theo', 'Account-Passphrase!77');
  const del2 = await app('POST', `/patient-portal/${pat2.id}/account/delete`, pat2.token, { confirm: PHRASE, password: 'Account-Passphrase!77' });
  check(`a patient may confirm with their ACCOUNT password (got ${del2.status})`, del2.status === 200);

  // ── staff ───────────────────────────────────────────────────────────────────────
  await pool.query(`INSERT INTO ${T}.appointments (patient_id, provider_id, practice_id, start_time, end_time, duration_minutes, status, reason)
    VALUES ($1,$2,$3, now() - interval '3 days', now() - interval '3 days' + interval '30 minutes', 30, 'completed', 'Seen')`, [pat.id, doctor.id, t.practiceId]);
  const sp = await app('GET', '/account/deletion', doctor.token);
  check(`staff see the same summary (got ${sp.status})`, sp.status === 200 && sp.body.canDelete === true && sp.body.confirmPhrase === PHRASE);
  const sd = await app('DELETE', '/account', doctor.token, { confirm: PHRASE, password: PW });
  check(`a doctor deletes their account (got ${sd.status})`, sd.status === 200 && sd.body.deleted === true);
  check('...their old JWT is refused at once', (await app('GET', '/auth/me', doctor.token)).status === 401);
  check('...they cannot sign in', (await app('POST', '/auth/login', null, { email: doctor.email, password: PW })).status === 401);
  const du = (await pool.query('SELECT * FROM public.users WHERE id = $1', [doctor.id])).rows[0];
  check('STAFF DELETION KEEPS THEIR NAME on the records they wrote', du.first_name === 'Jamie' && du.last_name === 'Achebe' && du.status === 'deleted');
  check('...the provider row and their appointments stay',
    (await pool.query('SELECT 1 FROM public.providers WHERE id = $1', [doctor.id])).rows.length === 1
    && (await pool.query(`SELECT 1 FROM ${T}.appointments WHERE provider_id = $1`, [doctor.id])).rows.length === 2);

  // ── blockers ─────────────────────────────────────────────────────────────────────
  const ap = await app('GET', '/account/deletion', admin.token);
  check(`the LAST ADMIN is shown the blocker (got ${ap.status})`, ap.status === 200 && ap.body.canDelete === false
    && ap.body.blockers.some((b) => b.code === 'last_admin' && b.practiceId === t.practiceId && b.practiceName && b.message));
  const ad = await app('DELETE', '/account', admin.token, { confirm: PHRASE, password: PW });
  check(`...and refused with 409 blockers (got ${ad.status})`, ad.status === 409 && ad.body.blockers.some((b) => b.code === 'last_admin'));
  check('...the admin account is untouched', (await pool.query('SELECT status FROM public.users WHERE id = $1', [admin.id])).rows[0].status === 'active');
  const admin2 = await mk('admin', 'Second');
  const { rows: [plan] } = await pool.query('SELECT id FROM public.subscription_plans WHERE COALESCE(price,0) > 0 OR COALESCE(base_price_per_provider,0) > 0 ORDER BY id LIMIT 1');
  if (plan) {
    await pool.query(`DELETE FROM control.subscriptions WHERE practice_id = $1`, [t.practiceId]);
    await pool.query(`INSERT INTO control.subscriptions (tenant_id, practice_id, plan_id, status) VALUES ($1,$2,$3,'active')`, [t.tenant.id, t.practiceId, plan.id]);
    const own = await app('GET', '/account/deletion', admin.token);
    check(`with a second admin, the OWNER of a paid practice is still blocked (got ${own.status})`, own.body.canDelete === false
      && own.body.blockers.length === 1 && own.body.blockers[0].code === 'owner_subscription');
    check('...while the second admin may go', (await app('GET', '/account/deletion', admin2.token)).body.canDelete === true);
  } else {
    check('a paid plan exists for the owner check', false);
  }

  // ── wrong passwords and lockout ──────────────────────────────────────────────────
  const rec = await mk('receptionist', 'Okoro');
  const tries = [];
  for (let i = 0; i < 4; i++) tries.push((await app('DELETE', '/account', rec.token, { confirm: PHRASE, password: `wrong-${i}` })).status);
  check(`wrong passwords give 401, then LOCKOUT 423 (got ${tries.join(',')})`, tries[0] === 401 && tries[tries.length - 1] === 423);
  const locked = await app('DELETE', '/account', rec.token, { confirm: PHRASE, password: PW });
  check(`...and even the right password is refused while locked (got ${locked.status})`, locked.status === 423);
  check('...the account is still there', (await pool.query('SELECT status FROM public.users WHERE id = $1', [rec.id])).rows[0].status === 'active');

  report();
})().catch(report);
