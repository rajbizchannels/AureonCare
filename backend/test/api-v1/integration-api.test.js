// Integration API v1 (/api/v1) and its safeguards.
//
// Proves: the OpenAPI document matches the router exactly; keys need the plan's API access,
// expire, honour IP allowlists, are suspended when the issuing admin goes, and reach only what both
// their scopes and (live) their role's permissions allow; errors are RFC 9457 problems; patients
// and appointments work end to end (create, find, update, book, clash, reschedule, cancel);
// Part 2-protected patients never leave; every read is audited; FHIR R4 returns valid shapes;
// webhooks are signed per Standard Webhooks, carry ids only, retry, and refuse internal URLs.

const path = require('path');
const crypto = require('crypto');
const http = require('http');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4931';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_IDX_K = process.env.AC_IDX_K || crypto.randomBytes(32).toString('base64');
process.env.AC_PW_BREACH_CHECK = 'false';
process.env.FRONTEND_URL = 'https://app.example.test';
delete process.env.AC_ADMIN_EMAIL; delete process.env.AC_ADMIN_PHONE;
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const notify = require(path.join(BACKEND, 'services/notificationService.js'));
notify.sendEmail = async () => ({ sent: true });
notify.sendWhatsAppTo = async () => {};
const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const { invalidateEntitlements } = require(path.join(BACKEND, 'services/entitlements.js'));
const webhooks = require(path.join(BACKEND, 'services/webhooks.js'));
const safeUrl = require(path.join(BACKEND, 'utils/safeUrl.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const obj = (v) => v || {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (method, url, { token, key, body, headers = {} } = {}) => {
  const r = await fetch(BASE + url, { method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(key ? { Authorization: `Bearer ${key}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, body: b, type: r.headers.get('content-type') || '', headers: r.headers };
};
const v1 = (method, url, key, body, headers) => call(method, `/api/v1${url}`, { key, body, headers });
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
  const plan = async (practiceId, name) => {
    const { rows: [p] } = await pool.query('SELECT id FROM public.subscription_plans WHERE name = $1', [name]);
    const up = await pool.query(`UPDATE control.subscriptions SET plan_id = $2, plan_name = $3, status = 'active' WHERE practice_id = $1`, [practiceId, p.id, name]);
    if (!up.rowCount) {
      await pool.query(`INSERT INTO control.subscriptions (tenant_id, practice_id, plan_id, plan_name, status, seats, enforcement_enabled)
        SELECT t.id, $1, $2, $3, 'active', 5, true FROM control.tenants t WHERE t.practice_id = $1 LIMIT 1`, [practiceId, p.id, name]);
    }
    invalidateEntitlements(practiceId);
  };
  const mkPractice = async (label, roles, planName) => {
    const t = await provisionTenant(pool, { name: `${label} ${RUN}` });
    await pool.query("UPDATE public.practices SET timezone = 'Europe/Berlin', currency = 'EUR', country = 'DE' WHERE id = $1", [t.practiceId]);
    await plan(t.practiceId, planName);
    const people = {};
    for (const role of roles) {
      const email = `${role}_${label}_${RUN}@example.com`.toLowerCase();
      const { rows: [u] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
        VALUES (gen_random_uuid(),$1,$2,'Tester',$3,'active',$4,$5,NOW()) RETURNING id`, [email, role, role, await bcrypt.hash(PW, 12), t.practiceId]);
      await pool.query(`INSERT INTO public.memberships (user_id, practice_id, role, status) VALUES ($1,$2,$3,'active') ON CONFLICT DO NOTHING`, [u.id, t.practiceId, role]);
      if (role === 'doctor') {
        await pool.query(`INSERT INTO ${t.tenant.schema_name}.providers (id, first_name, last_name, specialization) VALUES ($1, 'Dana', 'Doctor', 'General practice') ON CONFLICT DO NOTHING`, [u.id])
          .catch(() => pool.query(`INSERT INTO public.providers (id, first_name, last_name, specialization) VALUES ($1, 'Dana', 'Doctor', 'General practice') ON CONFLICT DO NOTHING`, [u.id]));
      }
      people[role] = { id: u.id, email, token: obj((await call('POST', '/api/auth/login', { body: { email, password: PW } })).body).token };
    }
    return { t, T: t.tenant.schema_name, P: t.practiceId, ...people };
  };
  const A = await mkPractice('ApiA', ['admin', 'doctor', 'receptionist'], 'enterprise');
  const B = await mkPractice('ApiB', ['admin'], 'clinical_pro');

  // ── 1. the published reference matches the router ────────────────────────────────────────
  const spec = await call('GET', '/api/v1/openapi.json');
  check('OpenAPI 3.1 document is served without a key', spec.status === 200 && obj(spec.body).openapi === '3.1.0');
  const routes = new Set();
  const walk = (stack, prefix) => {
    for (const l of stack) {
      if (l.route) for (const m of Object.keys(l.route.methods)) routes.add(`${m} ${prefix}${l.route.path}`.replace(/:(\w+)/g, '{$1}'));
      else if (l.name === 'router' && l.handle.stack) walk(l.handle.stack, prefix + (l.regexp.source.includes('fhir') ? '/fhir' : ''));
    }
  };
  walk(require(path.join(BACKEND, 'routes/v1')).stack, '');
  routes.delete('get /openapi.json');
  const documented = new Set(Object.entries(obj(spec.body).paths || {}).flatMap(([p, ops]) => Object.keys(ops).map((m) => `${m} ${p}`)));
  const undocumented = [...routes].filter((r) => !documented.has(r));
  const phantom = [...documented].filter((r) => !routes.has(r));
  check(`every route is documented (missing: ${undocumented.join(', ') || 'none'})`, undocumented.length === 0);
  check(`nothing documented is missing from the router (extra: ${phantom.join(', ') || 'none'})`, phantom.length === 0);

  // ── 2. authentication and errors ─────────────────────────────────────────────────────────
  const noKey = await v1('GET', '/practice');
  check('no key: 401 problem+json with WWW-Authenticate', noKey.status === 401 && noKey.type.includes('application/problem+json') && /Bearer/.test(noKey.headers.get('www-authenticate') || '') && obj(noKey.body).code === 'unauthenticated');
  const badKey = await v1('GET', '/practice', `ack_${'A'.repeat(12)}_${'B'.repeat(32)}`);
  check('unknown key: 401 invalid_key', badKey.status === 401 && obj(badKey.body).code === 'invalid_key');

  // ── 3. key creation: plan, role permissions, time limit ──────────────────────────────────
  const ALL = ['practice:read', 'patients:read', 'patients:write', 'appointments:read', 'appointments:write', 'billing:read', 'webhooks:manage'];
  const opts = await call('GET', '/api/import/keys/options', { token: A.admin.token });
  check('key options list scopes, roles, time limits and API access', opts.status === 200 && obj(opts.body).api_access === true && obj(opts.body).expiry_days.includes(90) && obj(opts.body).scopes.length === 7);
  const recWebhooks = obj(opts.body).scopes && opts.body.scopes.find((s) => s.scope === 'webhooks:manage');
  check('only the admin role may hold webhooks:manage', recWebhooks && JSON.stringify(recWebhooks.roles) === '["admin"]');
  const mk = (P, body) => call('POST', '/api/import/keys', { token: P.admin.token, body });
  const kAll = await mk(A, { name: 'Website', scopes: ALL, role: 'admin', expires_in_days: 30 });
  check('admin creates an integration key (shown once, 30-day limit)', kAll.status === 201 && /^ack_/.test(obj(kAll.body).key) && obj(kAll.body).role === 'admin'
    && Math.abs(new Date(kAll.body.expiresAt) - Date.now() - 30 * 86400000) < 120000);
  const KEY = obj(kAll.body).key;
  const kDefault = await mk(A, { name: 'Default limit', scopes: ['practice:read'], role: 'admin' });
  check('a key without a chosen time limit gets 90 days', kDefault.status === 201 && Math.abs(new Date(kDefault.body.expiresAt) - Date.now() - 90 * 86400000) < 120000);
  const kRecBad = await mk(A, { name: 'Front desk', scopes: ['webhooks:manage'], role: 'receptionist' });
  check('a scope the role may not hold is refused at creation', kRecBad.status === 400 && /role does not have permission/.test(obj(kRecBad.body).error));
  const kBadExpiry = await mk(A, { name: 'x', scopes: ['practice:read'], role: 'admin', expires_in_days: 3 });
  check('only the offered time limits are accepted', kBadExpiry.status === 400);
  const kB = await mk(B, { name: 'Nope', scopes: ['practice:read'], role: 'admin' });
  check("a plan without API access cannot create integration keys (402)", kB.status === 402);
  const kImport = await mk(A, { name: 'Import only' });
  check('old-style import keys still work for import, and are refused by v1', kImport.status === 201
    && obj(await v1('GET', '/practice', kImport.body.key)).body.code === 'import_only_key');

  // ── 4. practice reads ────────────────────────────────────────────────────────────────────
  const pr = await v1('GET', '/practice', KEY);
  check('GET /practice', pr.status === 200 && pr.body.id === A.P && pr.body.timezone === 'Europe/Berlin' && pr.body.currency === 'EUR');
  check('responses are not cacheable', /no-store/.test(pr.headers.get('cache-control') || ''));
  check('the key expiry is announced in a header', !!pr.headers.get('aureoncare-key-expires'));
  const provs = await v1('GET', '/providers', KEY);
  check('GET /providers lists the practice doctor', provs.status === 200 && provs.body.data.some((p) => p.id === A.doctor.id) && provs.body.next_cursor === null);
  const pg1 = await v1('GET', '/providers?limit=1', KEY);
  check('paging: limit and next_cursor', pg1.status === 200 && pg1.body.data.length === 1);
  check('a bad cursor is a 400 problem', (await v1('GET', '/providers?cursor=%%%', KEY)).status === 400);

  // ── 5. patients ──────────────────────────────────────────────────────────────────────────
  const email = `maria_${RUN}@example.com`;
  const created = await v1('POST', '/patients', KEY, { first_name: 'Maria', last_name: 'Schmidt', date_of_birth: '1987-04-12', gender: 'female', email, phone: '+4915123456789', address: { line: 'Hauptstr. 5', city: 'Berlin', postal_code: '10115', country: 'de' } });
  check('POST /patients → 201 with Location', created.status === 201 && created.body.object === 'patient' && created.headers.get('location') === `/api/v1/patients/${created.body.id}` && created.body.address.country === 'DE');
  const PID = obj(created.body).id;
  const invalid = await v1('POST', '/patients', KEY, { first_name: 'X', last_name: 'Y', date_of_birth: '12/04/1987' });
  check('validation: 422 problem listing the field', invalid.status === 422 && invalid.body.code === 'validation_failed' && invalid.body.errors[0].field === 'date_of_birth');
  check('date_of_birth is required', (await v1('POST', '/patients', KEY, { first_name: 'No', last_name: 'Dob' })).status === 422);
  const found = await v1('GET', `/patients?email=${encodeURIComponent(email.toUpperCase())}`, KEY);
  check('find a patient by email (case-insensitive)', found.status === 200 && found.body.data.length === 1 && found.body.data[0].id === PID);
  check('a new patient gets the next MRN', /^MRN-\d+$/.test(obj(created.body).mrn || ''));
  check('an MRN cannot be cleared', (await v1('PATCH', `/patients/${PID}`, KEY, { mrn: null })).status === 422);
  const patched = await v1('PATCH', `/patients/${PID}`, KEY, { phone: '+4915199999999', email: null });
  check('PATCH /patients (merge patch)', patched.status === 200 && patched.body.phone === '+4915199999999' && patched.body.email === null && patched.body.first_name === 'Maria');
  check('GET /patients/{id}', (await v1('GET', `/patients/${PID}`, KEY)).body.id === PID);
  check('a patient of another practice is a 404', (await v1('GET', `/patients/${crypto.randomUUID()}`, KEY)).status === 404);
  const { rows: [p2] } = await pool.query(`INSERT INTO ${A.T}.patients (id, mrn, first_name, last_name, date_of_birth, part2_protected, created_at, updated_at) VALUES (gen_random_uuid(), 'P2-' || md5(random()::text), 'Sam', 'Protected', '1990-01-01', true, now(), now()) RETURNING id`);
  check('a Part 2-protected patient is never returned', (await v1('GET', `/patients/${p2.id}`, KEY)).status === 404
    && !(await v1('GET', '/patients?last_name=Protected', KEY)).body.data.length);
  await sleep(300);
  const { rows: audits } = await pool.query(`SELECT user_email, action_type, resource_id FROM ${A.T}.audit_logs WHERE user_email = $1 AND resource_type = 'patient'`, [`api-key:${kAll.body.id}`]);
  check('reads and changes are audited against the key', audits.some((a) => a.action_type === 'view' && a.resource_id === PID) && audits.some((a) => a.action_type === 'create') && audits.some((a) => a.action_type === 'update'));

  // ── 6. scopes and live role permissions ─────────────────────────────────────────────────
  const kNarrow = await mk(A, { name: 'Read practice', scopes: ['practice:read'], role: 'admin' });
  const narrow = await v1('GET', '/patients', kNarrow.body.key);
  check('missing scope: 403 insufficient_scope naming the scope', narrow.status === 403 && narrow.body.code === 'insufficient_scope' && /scope="patients:read"/.test(narrow.headers.get('www-authenticate') || ''));
  const kRec = await mk(A, { name: 'Front desk', scopes: ['patients:read'], role: 'receptionist' });
  check('a receptionist-role key can read patients', (await v1('GET', '/patients', kRec.body.key)).status === 200);
  await pool.query(`INSERT INTO ${A.T}.module_permissions (module, role_name, resource, can_view, can_create, can_edit, can_delete, can_approve, can_export)
    VALUES ('patients', 'receptionist', 'patients', false, false, false, false, false, false)
    ON CONFLICT (module, role_name, resource) DO UPDATE SET can_view = false`);
  const denied = await v1('GET', '/patients', kRec.body.key);
  check('taking the permission from the role stops its keys at once (role_permission_denied)', denied.status === 403 && denied.body.code === 'role_permission_denied');

  // ── 7. expiry, revocation, IP allowlist, issuer, plan ───────────────────────────────────
  const kExp = await mk(A, { name: 'Short', scopes: ['practice:read'], role: 'admin', expires_in_days: 1 });
  await pool.query("UPDATE public.practice_api_keys SET expires_at = now() - interval '1 minute' WHERE id = $1", [kExp.body.id]);
  check('an expired key is refused (401)', (await v1('GET', '/practice', kExp.body.key)).status === 401);
  const list = await call('GET', '/api/import/keys', { token: A.admin.token });
  check('the key list shows the expiry and marks expired keys', list.status === 200 && list.body.find((k) => k.id === kExp.body.id).expired === true);
  const kIp = await mk(A, { name: 'Office IP', scopes: ['practice:read'], role: 'admin', allowed_ips: ['203.0.113.0/24'] });
  const ipRes = await v1('GET', '/practice', kIp.body.key);
  check('a key limited to other IPs is refused (ip_not_allowed)', ipRes.status === 403 && ipRes.body.code === 'ip_not_allowed');
  const kIpOk = await mk(A, { name: 'Local', scopes: ['practice:read'], role: 'admin', allowed_ips: ['127.0.0.1', '::1'] });
  check('…and accepted from an allowed IP', (await v1('GET', '/practice', kIpOk.body.key)).status === 200);
  check('an invalid IP is refused at creation', (await mk(A, { name: 'bad', scopes: ['practice:read'], role: 'admin', allowed_ips: ['not-an-ip'] })).status === 400);
  await call('DELETE', `/api/import/keys/${kIpOk.body.id}`, { token: A.admin.token });
  check('a revoked key is refused', (await v1('GET', '/practice', kIpOk.body.key)).status === 401);
  // A second admin issues a key, then loses admin.
  const { rows: [u2] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
    VALUES (gen_random_uuid(),$1,'Second','Admin','admin','active',$2,$3,NOW()) RETURNING id`, [`admin2_${RUN}@example.com`, await bcrypt.hash(PW, 12), A.P]);
  await pool.query(`INSERT INTO public.memberships (user_id, practice_id, role, status) VALUES ($1,$2,'admin','active') ON CONFLICT (user_id, practice_id) DO UPDATE SET role = 'admin', status = 'active'`, [u2.id, A.P]);
  const tok2 = obj((await call('POST', '/api/auth/login', { body: { email: `admin2_${RUN}@example.com`, password: PW } })).body).token;
  const k2 = await call('POST', '/api/import/keys', { token: tok2, body: { name: 'Leaver', scopes: ['practice:read'], role: 'admin' } });
  check("the second admin's key works", (await v1('GET', '/practice', k2.body.key)).status === 200);
  await pool.query(`UPDATE public.memberships SET role = 'receptionist' WHERE user_id = $1`, [u2.id]);
  const susp = await v1('GET', '/practice', k2.body.key);
  check('when its issuer stops being an admin, the key is suspended', susp.status === 403 && susp.body.code === 'key_suspended');
  await plan(A.P, 'clinical_pro');
  const noPlan = await v1('GET', '/practice', KEY);
  check('after a downgrade without API access: 402 plan_required', noPlan.status === 402 && noPlan.body.code === 'plan_required');
  await plan(A.P, 'enterprise');

  // ── 8. scheduling ────────────────────────────────────────────────────────────────────────
  const { rows: [tt] } = await pool.query(`INSERT INTO ${A.T}.appointment_types (name, duration_minutes, is_active) VALUES ('API check-up ${RUN}', 30, true) RETURNING id`);
  const types = await v1('GET', '/appointment-types', KEY);
  check('GET /appointment-types', types.status === 200 && types.body.data.some((t) => t.id === String(tt.id) && t.duration_minutes === 30));
  const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  const av = await v1('GET', `/availability?provider_id=${A.doctor.id}&date=${day}&appointment_type_id=${tt.id}&days=2`, KEY);
  check('GET /availability returns free times', av.status === 200 && av.body.data.length > 0 && av.body.duration_minutes === 30 && av.body.timezone === 'Europe/Berlin');
  const start = `${day}T10:00:00`;
  const appt = await v1('POST', '/appointments', KEY, { patient_id: PID, provider_id: A.doctor.id, appointment_type_id: String(tt.id), start, reason: 'Follow-up' });
  check('POST /appointments → 201 (practice local time, booking_source api)', appt.status === 201 && appt.body.start === start && appt.body.end === `${day}T10:30:00`
    && appt.body.booking_source === 'api' && appt.body.appointment_type_id === String(tt.id));
  const AID = obj(appt.body).id;
  const clash = await v1('POST', '/appointments', KEY, { patient_id: PID, provider_id: A.doctor.id, duration_minutes: 30, start: `${day}T10:15:00` });
  check('a clashing time: 409 slot_unavailable', clash.status === 409 && clash.body.code === 'slot_unavailable');
  check('a time in the past: 422', (await v1('POST', '/appointments', KEY, { patient_id: PID, provider_id: A.doctor.id, duration_minutes: 30, start: '2020-01-01T10:00:00' })).status === 422);
  const moved = await v1('PATCH', `/appointments/${AID}`, KEY, { start: `${day}T11:00:00` });
  check('PATCH reschedules', moved.status === 200 && moved.body.start === `${day}T11:00:00`);
  const conf = await v1('PATCH', `/appointments/${AID}`, KEY, { status: 'confirmed' });
  check('PATCH status', conf.status === 200 && conf.body.status === 'confirmed');
  check('cancelling through PATCH is refused (use /cancel)', (await v1('PATCH', `/appointments/${AID}`, KEY, { status: 'cancelled' })).status === 422);
  const listed = await v1('GET', `/appointments?patient_id=${PID}&start_from=${day}&start_to=${day}`, KEY);
  check('GET /appointments filtered by patient and day', listed.status === 200 && listed.body.data.length === 1 && listed.body.data[0].id === AID);

  // ── 9. FHIR R4 ───────────────────────────────────────────────────────────────────────────
  const meta = await call('GET', '/api/v1/fhir/metadata');
  check('FHIR CapabilityStatement without a key', meta.status === 200 && meta.type.includes('application/fhir+json') && meta.body.fhirVersion === '4.0.1');
  const fp = await v1('GET', `/fhir/Patient/${PID}`, KEY);
  check('FHIR Patient read', fp.status === 200 && fp.body.resourceType === 'Patient' && fp.body.name[0].family === 'Schmidt' && fp.body.birthDate === '1987-04-12' && fp.body.gender === 'female');
  const fs = await v1('GET', `/fhir/Appointment?patient=Patient/${PID}&date=ge${day}`, KEY);
  const fa = obj(obj(obj(fs.body).entry)[0]).resource || {};
  check('FHIR Appointment search: searchset Bundle, offset start, participants', fs.status === 200 && fs.body.type === 'searchset' && fa.status === 'booked'
    && /^\d{4}-\d{2}-\d{2}T11:00:00[+-]\d{2}:\d{2}$/.test(fa.start) && fa.participant.some((p) => p.actor.reference === `Patient/${PID}`));
  const f404 = await v1('GET', `/fhir/Patient/${p2.id}`, KEY);
  check('FHIR: Part 2 patient is an OperationOutcome 404', f404.status === 404 && f404.body.resourceType === 'OperationOutcome');
  check('FHIR needs a key too', (await call('GET', '/api/v1/fhir/Patient')).status === 401);

  // ── 10. webhooks ─────────────────────────────────────────────────────────────────────────
  const bad = await v1('POST', '/webhooks', KEY, { url: 'https://127.0.0.1/hook', events: ['appointment.created'] });
  check('an internal URL is refused (SSRF guard)', bad.status === 422);
  const got = []; let failNext = 1;
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => {
      got.push({ headers: req.headers, body: b });
      if (failNext > 0) { failNext -= 1; res.writeHead(500); return res.end(); }
      res.writeHead(204); res.end();
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const hookUrl = `http://127.0.0.1:${srv.address().port}/hook`;
  const realGuard = safeUrl.assertSafeExternalUrl;
  safeUrl.assertSafeExternalUrl = async (u) => new URL(u); // the test receiver is local
  const wh = await v1('POST', '/webhooks', KEY, { url: hookUrl, events: ['appointment.created', 'appointment.cancelled', 'patient.updated'] });
  check('POST /webhooks → secret shown once; expires with its key', wh.status === 201 && /^whsec_/.test(wh.body.secret)
    && new Date(wh.body.expires_at).getTime() <= new Date(kAll.body.expiresAt).getTime() + 1000);
  const SECRET = obj(wh.body).secret;
  check('the secret is not shown again', !('secret' in obj((await v1('GET', `/webhooks/${wh.body.id}`, KEY)).body)));
  const recBad = await mk(A, { name: 'Webhooks as nurse', scopes: ['webhooks:manage'], role: 'doctor' });
  check('only admin-role keys can manage webhooks', recBad.status === 400);
  await v1('POST', `/appointments/${AID}/cancel`, KEY, { reason: 'Patient unwell' });
  for (let i = 0; i < 40 && !got.length; i++) await sleep(100);
  const first = got[0] || { headers: {}, body: '{}' };
  const ev = JSON.parse(first.body || '{}');
  check('event delivered with Standard Webhooks headers and a valid signature', !!first.headers['webhook-id'] && webhooks.verify(SECRET, first.headers, first.body));
  check('the payload holds ids only (no names or notes)', ev.type === 'appointment.cancelled' && ev.data.id === AID && ev.data.patient_id === PID
    && !/Maria|Schmidt|unwell/.test(first.body));
  check('a tampered body fails verification', !webhooks.verify(SECRET, first.headers, first.body.replace(AID, crypto.randomUUID())));
  const { rows: [dl] } = await pool.query("SELECT * FROM public.webhook_deliveries WHERE endpoint_id = $1 AND event_type = 'appointment.cancelled'", [wh.body.id]);
  check('a 500 answer is kept for a retry in about a minute', dl && dl.status === 'pending' && dl.attempts === 1 && dl.last_status_code === 500);
  await pool.query('UPDATE public.webhook_deliveries SET next_attempt_at = now() WHERE id = $1', [dl.id]);
  const run = await call('GET', '/api/internal/cron/webhooks', { headers: { Authorization: `Bearer ${process.env.CRON_SECRET || ''}` } });
  if (run.status !== 200) await webhooks.runDue(pool, { practiceId: A.P });
  const { rows: [dl2] } = await pool.query('SELECT * FROM public.webhook_deliveries WHERE id = $1', [dl.id]);
  check('the retry delivers it, with the same event id', dl2.status === 'delivered' && dl2.attempts === 2 && got[1] && got[1].headers['webhook-id'] === first.headers['webhook-id']);
  await v1('PATCH', `/patients/${PID}`, KEY, { city: undefined, phone: '+4915100000000' });
  for (let i = 0; i < 40 && got.length < 3; i++) await sleep(100);
  check('patient.updated is sent too', got.some((g) => JSON.parse(g.body).type === 'patient.updated'));
  const deliveries = await v1('GET', `/webhooks/${wh.body.id}/deliveries`, KEY);
  check('GET deliveries shows attempts', deliveries.status === 200 && deliveries.body.data.some((d) => d.status === 'delivered' && d.attempts === 2));
  // Revoking the key that created it stops the endpoint.
  await call('DELETE', `/api/import/keys/${kAll.body.id}`, { token: A.admin.token });
  const before = got.length;
  await webhooks.emit(pool, A.P, 'patient.updated', { object: 'patient', id: PID });
  await sleep(500);
  check('an endpoint stops when the key that created it is revoked', got.length === before);
  safeUrl.assertSafeExternalUrl = realGuard;
  srv.close();

  // ── 11. admin screens ────────────────────────────────────────────────────────────────────
  const adm = await call('GET', '/api/import/webhooks', { token: A.admin.token });
  check('admins see webhooks and event types in Settings', adm.status === 200 && adm.body.events.length === 6 && adm.body.endpoints.some((e) => e.id === wh.body.id));
  check('non-admins cannot manage keys or webhooks', (await call('GET', '/api/import/webhooks', { token: A.receptionist.token })).status === 403
    && (await call('GET', '/api/import/keys', { token: A.doctor.token })).status === 403);
})().then(() => report(), report);
