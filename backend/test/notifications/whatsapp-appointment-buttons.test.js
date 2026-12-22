// WhatsApp appointment buttons (services/whatsappAppointmentActions.js): the button template is
// used only when the practice switched it on and Meta approved it; Confirm, Reschedule, Cancel
// (with its "Cancel it?" question) and Keep it act on the right appointment; another number,
// an expired token and a repeated delivery do nothing. Demo data only; nothing is sent.

const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.NODE_ENV = 'development';
process.env.FRONTEND_URL = 'https://app.example.test';
process.env.AC_WA_PROVIDER = 'whatsapp_business';
process.env.AC_WA_TEMPLATES = 'all';
const pool = require(path.join(BACKEND, 'db.js'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const { withTenant } = require(path.join(BACKEND, 'db/tenantClient.js'));
const actions = require(path.join(BACKEND, 'services/whatsappAppointmentActions.js'));
const templates = require(path.join(BACKEND, 'services/whatsappTemplates.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const pad = (n) => String(n).padStart(2, '0');
const wall = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00`;

(async () => {
  const RUN = crypto.randomBytes(3).toString('hex');
  const t = await provisionTenant(pool, { name: `Harbour Clinic ${RUN}` });
  const T = t.tenant.schema_name;
  await pool.query(`UPDATE public.practices SET timezone = 'UTC', country = 'DE' WHERE id = $1`, [t.practiceId]);
  const providerId = crypto.randomUUID();
  await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,practice_id,created_at) VALUES ($1,$2,'Maya','Patel','doctor','active',$3,NOW())`,
    [providerId, `dr_${RUN}@example.com`, t.practiceId]);
  await pool.query(`INSERT INTO public.providers (id, first_name, last_name, specialization, license_number, email) VALUES ($1,'Maya','Patel','General Practice','L1',$2)`,
    [providerId, `dr_${RUN}@example.com`]);
  const patientId = crypto.randomUUID();
  await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,practice_id,created_at) VALUES ($1,$2,'Ana','Demo','patient','active',$3,NOW())`,
    [patientId, `pt_${RUN}@example.com`, t.practiceId]);
  await pool.query(`INSERT INTO ${T}.patients (id, first_name, last_name, status, mrn, date_of_birth) VALUES ($1,'Ana','Demo','Active',$2,'1980-05-06')`, [patientId, `MRN-${RUN}`]);
  const mkAppt = async (hours) => {
    const s = new Date(Date.now() + hours * 3600000);
    const { rows: [a] } = await pool.query(
      `INSERT INTO ${T}.appointments (patient_id, provider_id, practice_id, appointment_type, start_time, end_time, duration_minutes, status, reason)
       VALUES ($1,$2,$3,'Consultation',$4,$5,30,'scheduled','Check-up') RETURNING *`,
      [patientId, providerId, t.practiceId, wall(s), wall(new Date(s.getTime() + 1800000))]);
    return a;
  };
  const PHONE = '+49 176 5550001';
  const FROM = '491765550001';
  const tpl = { key: 'appointment_reminder', vars: ['Ana', 'Dr. Maya Patel', 'Monday', '10:30'] };
  const sent = [];
  const send = {
    text: async (to, body) => { sent.push({ to, body }); return { ok: true }; },
    buttons: async (to, body, buttons) => { sent.push({ to, body, buttons }); return { ok: true }; },
  };
  const tap = (payload, from = FROM, id = crypto.randomUUID()) => actions.handleButton(pool, { from, id, type: 'button', button: { payload, text: 'x' } }, send);
  const reply = (payload, from = FROM, id = crypto.randomUUID()) => actions.handleButton(pool, { from, id, type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: payload, title: 'x' } } }, send);
  const statusOf = async (id) => (await pool.query(`SELECT status, confirmed_at, responded_via FROM ${T}.appointments WHERE id = $1`, [id])).rows[0];
  const last = () => sent[sent.length - 1] || {};

  // ── sending ───────────────────────────────────────────────────────────────
  const a1 = await mkAppt(72);
  let out = await withTenant(pool, T, (db) => actions.withButtons(db, tpl, { appointment: a1, phone: PHONE }));
  check('switch off (default): the plain template goes out', out === tpl);

  await actions.setSetting(pool, t.practiceId, true);
  check('setting reads back on', (await actions.getSetting(pool, t.practiceId)).enabled === true);
  out = await withTenant(pool, T, (db) => actions.withButtons(db, tpl, { appointment: a1, phone: PHONE }));
  check('switch on: the button template, same values', out.key === 'appointment_reminder_buttons' && out.vars === tpl.vars);
  check('three payloads, ac1:<c|r|x>:<token>', Array.isArray(out.buttonPayloads) && out.buttonPayloads.length === 3
    && /^ac1:c:[A-Za-z0-9_-]{22}$/.test(out.buttonPayloads[0]) && out.buttonPayloads[1].startsWith('ac1:r:') && out.buttonPayloads[2].startsWith('ac1:x:'));
  const token = out.buttonPayloads[0].split(':')[2];
  const payload = templates.metaTemplatePayload(templates.templateConfig(), out.key, out.vars, { buttonPayloads: out.buttonPayloads });
  check('Meta payload carries a quick_reply button per payload', payload.components.filter((c) => c.type === 'button' && c.sub_type === 'quick_reply').length === 3);
  check('payload names no patient or appointment', !out.buttonPayloads.join(' ').includes(a1.id) && !out.buttonPayloads.join(' ').includes(patientId));

  process.env.AC_WA_TEMPLATES = 'appointment_reminder';
  out = await withTenant(pool, T, (db) => actions.withButtons(db, tpl, { appointment: a1, phone: PHONE }));
  check('button template not approved: the plain template goes out', out === tpl);
  process.env.AC_WA_TEMPLATES = 'all';

  const sched = await withTenant(pool, T, (db) => actions.withButtons(db, { key: 'appointment_scheduled', vars: tpl.vars }, { appointment: a1, phone: PHONE }));
  check('booking message: Reschedule and Cancel only', sched.key === 'appointment_scheduled_buttons' && sched.buttonPayloads.length === 2
    && sched.buttonPayloads[0].startsWith('ac1:r:') && sched.buttonPayloads[1].startsWith('ac1:x:'));
  const other = await withTenant(pool, T, (db) => actions.withButtons(db, { key: 'appointment_cancelled', vars: tpl.vars }, { appointment: a1, phone: PHONE }));
  check('other messages never get buttons', other.key === 'appointment_cancelled' && !other.buttonPayloads);

  // ── taps ──────────────────────────────────────────────────────────────────
  check('another number: treated as expired, nothing changes', await tap(`ac1:c:${token}`, '491700000000') === 'expired'
    && (await statusOf(a1.id)).status === 'scheduled' && last().to === '491700000000' && !last().body.includes('Patel'));

  const confirmId = crypto.randomUUID();
  check('Confirm: confirmed', await tap(`ac1:c:${token}`, FROM, confirmId) === 'confirmed');
  let st = await statusOf(a1.id);
  check('…status, time and source recorded', st.status === 'confirmed' && st.confirmed_at && st.responded_via === 'whatsapp');
  check('…the patient is thanked on the number that tapped', last().to === FROM && /is confirmed/.test(last().body));
  check('…a repeated delivery is ignored', await tap(`ac1:c:${token}`, FROM, confirmId) === 'duplicate');
  check('…a second tap says it is already confirmed', await tap(`ac1:c:${token}`) === 'already_confirmed');
  const { rows: [aud] } = await pool.query(`SELECT count(*)::int AS n FROM ${T}.audit_logs WHERE appointment_id = $1 AND module = 'WhatsApp'`, [a1.id]);
  check('…written to the audit log', aud.n >= 1);

  check('Reschedule: a portal link to the reschedule dialog', await tap(`ac1:r:${token}`) === 'reschedule_link'
    && last().body.includes(`https://app.example.test/?type=patient&appointment=${a1.id}&action=reschedule`));

  check('Cancel: asks first', await tap(`ac1:x:${token}`) === 'cancel_asked' && Array.isArray(last().buttons)
    && last().buttons[0].id === `ac1:y:${token}` && last().buttons[1].id === `ac1:k:${token}`);
  check('…nothing cancelled yet', (await statusOf(a1.id)).status === 'confirmed');
  check('Keep it: unchanged', await reply(`ac1:k:${token}`) === 'kept' && (await statusOf(a1.id)).status === 'confirmed');
  check('Yes, cancel: cancelled', await reply(`ac1:y:${token}`) === 'cancelled');
  st = await statusOf(a1.id);
  check('…status cancelled, source WhatsApp', st.status === 'cancelled' && st.responded_via === 'whatsapp');
  check('…then any button says it is cancelled', await tap(`ac1:c:${token}`) === 'already_cancelled');

  // Practice rule: no online cancellation inside the notice period.
  const a2 = await mkAppt(5);
  await pool.query(`INSERT INTO ${T}.provider_booking_config (provider_id, allow_cancellation, cancellation_hours_before) VALUES ($1, true, 24)
                    ON CONFLICT (provider_id) DO UPDATE SET allow_cancellation = true, cancellation_hours_before = 24`, [providerId]).catch(() => {});
  const o2 = await withTenant(pool, T, (db) => actions.withButtons(db, tpl, { appointment: a2, phone: PHONE }));
  const tok2 = o2.buttonPayloads[0].split(':')[2];
  const r2 = await tap(`ac1:x:${tok2}`);
  check('inside the notice period: refused with the reason, not cancelled', r2 === 'cannot_cancel' && (await statusOf(a2.id)).status === 'scheduled' && /24 hours/.test(last().body));

  // Switched off after sending: buttons point to the portal instead.
  await actions.setSetting(pool, t.practiceId, false);
  check('switched off later: points to the portal', await tap(`ac1:c:${tok2}`) === 'off' && (await statusOf(a2.id)).status === 'scheduled');

  // Expired.
  await pool.query(`UPDATE public.whatsapp_appointment_actions SET expires_at = now() - interval '1 minute' WHERE token = $1`, [tok2]);
  await actions.setSetting(pool, t.practiceId, true);
  check('expired token: nothing changes', await tap(`ac1:c:${tok2}`) === 'expired' && (await statusOf(a2.id)).status === 'scheduled');
  check('unknown token: expired', await tap('ac1:c:AAAAAAAAAAAAAAAAAAAAAA') === 'expired');
  check('not one of ours: ignored', await actions.handleButton(pool, { from: FROM, type: 'button', button: { payload: 'Confirm' } }, send) === 'ignored');

  // A button template Meta refuses: the plain one goes out instead, so the reminder is not lost.
  const WhatsAppService = require(path.join(BACKEND, 'services/whatsappService.js'));
  const svc = new WhatsAppService({ provider: 'whatsapp_business', access_token: 'x', phone_number_id: '1' });
  const tried = [];
  svc.sendTemplate = async (to, cfg, t) => { tried.push(t.key); if (t.key.endsWith('_buttons')) throw new Error('132001 template not found'); return { success: true }; };
  svc.sendMessage = async () => { tried.push('text'); return { success: true }; };
  await svc.notify(PHONE, 'text', { key: 'appointment_reminder_buttons', vars: tpl.vars, buttonPayloads: ['a', 'b', 'c'] });
  check('button template refused: falls back to the plain template, not free text', tried.join(',') === 'appointment_reminder_buttons,appointment_reminder');

  // The webhook routes a tap that arrives on a number no practice owns (AureonCare's own).
  const wa = require(path.join(BACKEND, 'services/practiceWhatsApp.js'));
  const o3 = await withTenant(pool, T, (db) => actions.withButtons(db, tpl, { appointment: a2, phone: PHONE }));
  const before = sent.length;
  const res = await wa.handleWebhook(pool, { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: {
    metadata: { phone_number_id: '999000111' }, messages: [{ from: FROM, id: crypto.randomUUID(), type: 'button', button: { payload: o3.buttonPayloads[0], text: 'Confirm' } }] } }] }] }, 'all');
  check('webhook: a tap on AureonCare\'s number is processed', res.processed === 1 && (await statusOf(a2.id)).status === 'confirmed');
  check('…answered through AureonCare\'s number (not configured here, so nothing captured)', sent.length === before);

  let failed = 0;
  for (const [n, c] of results) { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}`); if (!c) failed += 1; }
  console.log(`\n${results.length - failed}/${results.length} checks passed.`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
