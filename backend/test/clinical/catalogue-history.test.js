// Turning off or deleting an appointment type, form template, service or service category
// keeps the records that already use it (migration 124): appointments, form submissions and
// invoice lines keep showing the original name, marked, while pickers leave the entry out.
const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4911';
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
N.sendEmail = async () => ({ sent: true });
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (method, url, token, body) => {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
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
const hoursFromNow = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const names = (rows) => (Array.isArray(rows) ? rows : []).map((r) => r.name);

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const T = await provisionTenant(pool, { name: `Catalogue ${RUN}` });
  const S = T.tenant.schema_name;
  const u = {};
  for (const role of ['admin', 'doctor']) {
    const email = `cat_${role}_${RUN}@example.com`;
    const { rows: [r] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
      VALUES (gen_random_uuid(),$1,'Sam','Cat',$2,'active',$3,$4,NOW()) RETURNING id`, [email, role, await bcrypt.hash(PW, 10), T.practiceId]);
    if (role === 'doctor') await pool.query('INSERT INTO public.providers (id, first_name, last_name, email, created_at, updated_at) VALUES ($1,$2,$3,$4,now(),now())', [r.id, 'Sam', 'Cat', email]);
    u[role] = { id: r.id, token: (await call('POST', '/api/auth/login', null, { email, password: PW })).body.token };
  }
  const A = u.admin.token;
  const patient = crypto.randomUUID();
  await pool.query(`INSERT INTO ${S}.patients (id, first_name, last_name, mrn, date_of_birth, email) VALUES ($1,'Ola','Cat',$2,'1980-01-01',$3)`,
    [patient, `MRN-CAT-${RUN}`, `ola.cat.${RUN}@example.com`]);

  // ── 1. Appointment types ────────────────────────────────────────────────────────────────────
  const typeName = `Ortho Review ${RUN}`;
  const ty = await call('POST', '/api/appointment-types', A, { name: typeName, durationMinutes: 30 });
  check(`an appointment type is created (got ${ty.status})`, ty.status === 201);
  const other = await call('POST', '/api/appointment-types', A, { name: `Other ${RUN}`, durationMinutes: 30 });
  const ed = await call('PUT', `/api/appointment-types/${ty.body.id}`, A, { name: typeName, description: 'Edited', durationMinutes: 40, isActive: true });
  check('editing a type saves onto the same type (PUT)', ed.status === 200 && ed.body.id === ty.body.id && ed.body.durationMinutes === 40 && ed.body.description === 'Edited');
  const appt = await call('POST', '/api/appointments', A, { patient_id: patient, provider_id: u.doctor.id, appointment_type: typeName, start_time: hoursFromNow(48), end_time: hoursFromNow(48.5), duration_minutes: 30 });
  check(`an appointment is booked with it (got ${appt.status})`, appt.status === 201 || appt.status === 200);

  await call('PUT', `/api/appointment-types/${ty.body.id}`, A, { isActive: false });
  check('an inactive type is left out of the booking dropdown', !names((await call('GET', '/api/appointment-types', A)).body).includes(typeName));
  check('...but admins still see it to turn it back on', names((await call('GET', '/api/appointment-types/all', A)).body).includes(typeName));
  let a1 = await call('GET', `/api/appointments/${appt.body.id}`, A);
  check('the appointment keeps its type, marked inactive', a1.body.appointment_type === typeName && a1.body.appointment_type_status === 'inactive');

  const del = await call('DELETE', `/api/appointment-types/${ty.body.id}`, A);
  check(`a type in use can be deleted (got ${del.status})`, del.status === 200);
  check('the row is kept, stamped deleted', (await pool.query(`SELECT deleted_at, is_active FROM ${S}.appointment_types WHERE id = $1`, [ty.body.id])).rows[0]?.deleted_at != null);
  check('a deleted type is in neither list', !names((await call('GET', '/api/appointment-types', A)).body).includes(typeName)
    && !names((await call('GET', '/api/appointment-types/all', A)).body).includes(typeName));
  a1 = await call('GET', `/api/appointments/${appt.body.id}`, A);
  check('the appointment keeps its type, marked deleted', a1.body.appointment_type === typeName && a1.body.appointment_type_status === 'deleted');
  const list = await call('GET', `/api/appointments?patientId=${patient}`, A);
  check('...in the appointment list too', (list.body || []).some((x) => x.id === appt.body.id && x.appointment_type === typeName && x.appointment_type_status === 'deleted'));
  const again = await call('POST', '/api/appointment-types', A, { name: typeName, durationMinutes: 30 });
  check(`a new type may reuse a deleted type's name (got ${again.status})`, again.status === 201);
  check('a live name is still unique', (await call('POST', '/api/appointment-types', A, { name: `Other ${RUN}` })).status === 400 && other.status === 201);

  // ── 1b. A renamed type: older appointments keep the old name, marked with the new one ──────
  const oldName = `Follow-up ${RUN}`; const newName = `Review visit ${RUN}`;
  const rt = await call('POST', '/api/appointment-types', A, { name: oldName, durationMinutes: 20 });
  const rap = await call('POST', '/api/appointments', A, { patient_id: patient, provider_id: u.doctor.id, appointment_type: oldName, start_time: hoursFromNow(150), end_time: hoursFromNow(150.5), duration_minutes: 20 });
  const ren = await call('PUT', `/api/appointment-types/${rt.body.id}`, A, { name: newName });
  check(`a type can be renamed (got ${ren.status})`, ren.status === 200 && ren.body.name === newName && (ren.body.previousNames || []).includes(oldName));
  let ra = await call('GET', `/api/appointments/${rap.body.id}`, A);
  check(`an appointment booked before the rename keeps the old name, marked renamed (got ${ra.body.appointment_type_status} / ${ra.body.appointment_type_current_name})`,
    ra.body.appointment_type === oldName && ra.body.appointment_type_status === 'renamed' && ra.body.appointment_type_current_name === newName);
  const rlist = await call('GET', `/api/appointments?patientId=${patient}`, A);
  check('...in the appointment list too', (rlist.body || []).some((x) => x.id === rap.body.id && x.appointment_type_current_name === newName));
  await call('PUT', `/api/appointment-types/${rt.body.id}`, A, { name: oldName });
  ra = await call('GET', `/api/appointments/${rap.body.id}`, A);
  check('renaming it back clears the marker', ra.body.appointment_type_status == null && ra.body.appointment_type_current_name == null);

  // ── 2. Form templates ───────────────────────────────────────────────────────────────────────
  const tplName = `Intake ${RUN}`;
  const tpl = await call('POST', '/api/form-management/templates', A, { name: tplName, template_type: 'intake', fields: [{ id: 'q1', type: 'text', label: 'How are you?' }] });
  check(`a form template is created (got ${tpl.status})`, tpl.status === 201 || tpl.status === 200);
  const sub = await call('POST', '/api/form-management/submissions', A, { template_id: tpl.body.id, patient_id: patient, status: 'submitted', form_data: { q1: 'Fine' } });
  check(`a form is filled in with it (got ${sub.status})`, sub.status === 201 || sub.status === 200);
  const tdel = await call('DELETE', `/api/form-management/templates/${tpl.body.id}`, A);
  check(`a template with filled-in forms can be deleted (got ${tdel.status})`, tdel.status === 200);
  check('the deleted template leaves the template list', !names((await call('GET', '/api/form-management/templates', A)).body).includes(tplName)
    && !names((await call('GET', '/api/form-management/templates?is_active=true', A)).body).includes(tplName));
  const s1 = await call('GET', `/api/form-management/submissions/${sub.body.id}`, A);
  check('the filled-in form keeps its template name, questions and answers, marked deleted', s1.status === 200 && s1.body.template_name === tplName
    && s1.body.template_name_ref === tplName && s1.body.template_deleted_at && Array.isArray(s1.body.template_fields) && s1.body.template_fields.length === 1
    && s1.body.form_data && s1.body.form_data.q1 === 'Fine');
  check('...and is still in the submissions list', ((await call('GET', `/api/form-management/submissions?patient_id=${patient}`, A)).body || []).some((x) => x.id === sub.body.id && x.template_deleted_at));

  // ── 3. Services and service categories ──────────────────────────────────────────────────────
  const catName = `Physio ${RUN}`;
  const cat = await call('POST', '/api/offerings/categories', A, { name: catName });
  const offName = `Sports Massage ${RUN}`;
  const off = await call('POST', '/api/offerings', A, { name: offName, category_id: cat.body.id, duration_minutes: 45 });
  const off2 = await call('POST', '/api/offerings', A, { name: `Dry Needling ${RUN}`, category_id: cat.body.id, duration_minutes: 30 });
  check(`a category and services are created (got ${cat.status}, ${off.status})`, cat.status === 201 && off.status === 201 && off2.status === 201);
  const appt2 = await call('POST', '/api/appointments', A, { patient_id: patient, provider_id: u.doctor.id, appointment_type: `Other ${RUN}`, offering_id: off.body.id, start_time: hoursFromNow(72), end_time: hoursFromNow(72.75), duration_minutes: 45 });
  const inv = await call('POST', '/api/billing/invoices', A, { patientId: patient, status: 'draft', subtotal: 60, totalAmount: 60,
    items: [{ description: offName, quantity: 1, unitPrice: 60, total: 60, offeringId: off.body.id }] });
  check(`an appointment and an invoice use the service (got ${appt2.status}, ${inv.status})`, [200, 201].includes(appt2.status) && [200, 201].includes(inv.status));

  await call('PUT', `/api/offerings/${off2.body.id}`, A, { is_active: false });
  const activeOff = names((await call('GET', '/api/offerings?is_active=true', A)).body);
  check('an inactive service is left out of the service pickers', !activeOff.includes(`Dry Needling ${RUN}`) && activeOff.includes(offName));
  check('the body cannot write a column name the server did not expect', (await call('PUT', `/api/offerings/${off2.body.id}`, A, { 'name = name, is_active': true })).status === 400);

  const odel = await call('DELETE', `/api/offerings/${off.body.id}`, A);
  check(`a service with appointments can be deleted (got ${odel.status})`, odel.status === 200);
  check('the deleted service leaves every service list', !names((await call('GET', '/api/offerings', A)).body).includes(offName)
    && !names((await call('GET', '/api/offerings?is_active=true', A)).body).includes(offName));
  check('its pricing and links are not cascaded away (row kept)', (await pool.query(`SELECT 1 FROM ${S}.healthcare_offerings WHERE id = $1 AND deleted_at IS NOT NULL`, [off.body.id])).rowCount === 1);
  const a2 = await call('GET', `/api/appointments/${appt2.body.id}`, A);
  check('the appointment keeps its service by name, marked deleted', a2.body.offering_id === off.body.id && a2.body.offering_name === offName && a2.body.offering_status === 'deleted');
  const inv1 = await call('GET', `/api/billing/invoices/${inv.body.id}`, A);
  const line = ((inv1.body && inv1.body.items) || [])[0] || {};
  check('the invoice line keeps its description and amount, marked deleted', line.description === offName && Number(line.total) === 60 && line.offeringId === off.body.id && line.offeringStatus === 'deleted');

  const cdel = await call('DELETE', `/api/offerings/categories/${cat.body.id}`, A);
  check(`a category with services can be deleted (got ${cdel.status})`, cdel.status === 200);
  check('the deleted category leaves the category list', !names((await call('GET', '/api/offerings/categories', A)).body).includes(catName));
  const o2 = await call('GET', `/api/offerings/${off2.body.id}`, A);
  check('a service in it keeps its category name, marked deleted', o2.body.category_id === cat.body.id && o2.body.category_name === catName && o2.body.category_deleted_at);
})().then(() => report(), report);
