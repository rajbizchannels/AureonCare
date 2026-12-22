/**
 * Recall lists (migration 117).
 *
 * A recall rule says "patients who had <appointment type / service> come back every N months"
 * (e.g. scale and polish every 6 months, annual skin check). When a matching visit is completed, the
 * patient's open recall for that rule is closed and a new one falls due N months later. Booking a
 * matching appointment marks the open recall as booked; cancelling that booking makes it due again.
 * Due recalls can be reminded by email — one at a time, in bulk, or by the daily scheduled job.
 * Recall emails name only the practice and the rule's label (e.g. "check-up"), never clinical detail.
 */
const { withTenant, assertSchema } = require('../db/tenantClient');

const err = (status, message) => Object.assign(new Error(message), { statusCode: status });
const addInterval = (date, months, days) => {
  const d = new Date(date);
  const day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + Number(months || 0), 1);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  d.setUTCDate(d.getUTCDate() + Number(days || 0));
  return d.toISOString().slice(0, 10);
};

function validateRule(b, cur = {}) {
  const v = { ...cur };
  for (const k of ['name', 'appointment_type', 'offering_id', 'interval_months', 'interval_days', 'remind_days_before', 'notify_patient', 'is_active']) if (b[k] !== undefined) v[k] = b[k];
  v.name = String(v.name || '').trim().slice(0, 120);
  if (!v.name) throw err(400, 'Give the recall a name (e.g. "Six-month check-up").');
  v.appointment_type = v.appointment_type ? String(v.appointment_type).trim().slice(0, 120) : null;
  v.offering_id = v.offering_id || null;
  if (!v.appointment_type && !v.offering_id) throw err(400, 'Choose the appointment type or service that starts the recall.');
  v.interval_months = Number(v.interval_months ?? 6); v.interval_days = Number(v.interval_days ?? 0);
  if (!Number.isInteger(v.interval_months) || v.interval_months < 0 || v.interval_months > 120) throw err(400, 'Months is 0 to 120.');
  if (!Number.isInteger(v.interval_days) || v.interval_days < 0 || v.interval_days > 365) throw err(400, 'Days is 0 to 365.');
  if (!(v.interval_months > 0 || v.interval_days > 0)) throw err(400, 'The recall interval must be more than zero.');
  v.remind_days_before = Number(v.remind_days_before ?? 14);
  if (!Number.isInteger(v.remind_days_before) || v.remind_days_before < 0 || v.remind_days_before > 120) throw err(400, 'Remind 0 to 120 days before.');
  v.notify_patient = v.notify_patient !== false; v.is_active = v.is_active !== false;
  return v;
}

async function rulesFor(db, appt) {
  const { rows } = await db.query(
    `SELECT * FROM recall_rules WHERE is_active AND (
       (offering_id IS NOT NULL AND offering_id = $1::uuid) OR (appointment_type IS NOT NULL AND lower(appointment_type) = lower($2)))`,
    [appt.offering_id || null, String(appt.appointment_type || '')]);
  return rows;
}

/**
 * Keeps recalls in step with an appointment. `event`: 'created' | 'status'. Never throws.
 */
async function onAppointment(db, appt, event) {
  try {
    if (!appt || !appt.patient_id) return null;
    const status = String(appt.status || '');
    if (event === 'status' && ['cancelled', 'canceled', 'no_show', 'no-show'].includes(status)) {
      await db.query(`UPDATE patient_recalls SET status = 'due', booked_appointment_id = NULL, updated_at = now() WHERE booked_appointment_id = $1 AND status = 'booked'`, [appt.id]);
      return null;
    }
    const rules = await rulesFor(db, appt);
    if (!rules.length) return null;
    const out = [];
    for (const r of rules) {
      if (event === 'status' && status === 'completed') {
        await db.query(`UPDATE patient_recalls SET status = 'done', updated_at = now() WHERE patient_id = $1 AND rule_id = $2 AND status IN ('due', 'booked')`, [appt.patient_id, r.id]);
        const due = addInterval(appt.start_time || new Date(), r.interval_months, r.interval_days);
        const { rows: [rc] } = await db.query(
          `INSERT INTO patient_recalls (patient_id, rule_id, label, due_date, source_appointment_id) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT DO NOTHING RETURNING id, due_date`, [appt.patient_id, r.id, r.name, due, appt.id]);
        if (rc) out.push(rc);
      } else if (event === 'created' && !['cancelled', 'canceled'].includes(status)) {
        await db.query(
          `UPDATE patient_recalls SET status = 'booked', booked_appointment_id = $3, updated_at = now()
            WHERE patient_id = $1 AND rule_id = $2 AND status = 'due'`, [appt.patient_id, r.id, appt.id]);
      }
    }
    return out;
  } catch (e) {
    console.error('[recalls] appointment follow-up failed:', e.message);
    return null;
  }
}

async function list(db, { status = 'due', window = 'all', sort = 'due' } = {}) {
  const days = { overdue: 0, '30': 30, '60': 60, '90': 90 }[window];
  const { rows } = await db.query(
    `SELECT r.*, p.first_name, p.last_name, p.email, p.phone, rr.notify_patient,
            a.start_time AS booked_for
       FROM patient_recalls r JOIN patients p ON p.id = r.patient_id
       LEFT JOIN recall_rules rr ON rr.id = r.rule_id
       LEFT JOIN appointments a ON a.id = r.booked_appointment_id
      WHERE ($1::text = 'all' OR r.status = $1)
        AND ($2::int IS NULL OR r.due_date <= CURRENT_DATE + $2::int)
      ORDER BY r.due_date, p.last_name LIMIT 1000`, [status, days == null ? null : days]);
  const P = require('./recallPriority');
  // Each due recall carries a contact priority with its reasons (services/recallPriority.js).
  const out = (await P.annotate(db, rows.map((r) => ({ ...r, overdue: r.status === 'due' && String(r.due_date).slice(0, 10) < new Date().toISOString().slice(0, 10) }))))
    .map((r) => (r.priority ? { ...r, ai_summary: P.describe(r) } : r));
  if (sort === 'priority') out.sort((a, b) => ((b.priority ? b.priority.score : -1) - (a.priority ? a.priority.score : -1)) || String(a.due_date).localeCompare(String(b.due_date)));
  return out;
}

const CHANNELS = ['phone', 'email', 'whatsapp', 'sms', 'letter', 'in_person'];
const OUTCOMES = ['booked', 'call_back', 'no_answer', 'left_message', 'declined', 'wrong_number', 'sent'];
/**
 * Record a contact about a recall (a call, a WhatsApp message, a letter…) and its outcome. Counts as a
 * reminder; 'declined' dismisses the recall; 'call_back' sets the call-back date.
 */
async function logContact(db, id, b, userId) {
  const { rows: [cur] } = await db.query('SELECT * FROM patient_recalls WHERE id::text = $1', [id]);
  if (!cur) throw err(404, 'Recall not found');
  if (!CHANNELS.includes(b.channel)) throw err(400, `channel is one of ${CHANNELS.join(', ')}.`);
  if (!OUTCOMES.includes(b.outcome)) throw err(400, `outcome is one of ${OUTCOMES.join(', ')}.`);
  if (b.call_back_on && !/^\d{4}-\d{2}-\d{2}$/.test(String(b.call_back_on))) throw err(400, 'The call-back date must be YYYY-MM-DD.');
  if (b.outcome === 'call_back' && !b.call_back_on) throw err(400, 'Give the date to call back.');
  const { rows: [c] } = await db.query(
    `INSERT INTO recall_contacts (recall_id, channel, outcome, note, call_back_on, contacted_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [cur.id, b.channel, b.outcome, b.note ? String(b.note).slice(0, 2000) : null, b.call_back_on || null, userId || null]);
  await db.query(
    `UPDATE patient_recalls SET contact_count = contact_count + 1, last_contacted_at = now(),
            call_back_on = $2, status = CASE WHEN $3 THEN 'dismissed' ELSE status END, updated_at = now() WHERE id = $1`,
    [cur.id, b.outcome === 'call_back' ? b.call_back_on : null, b.outcome === 'declined']);
  return c;
}

async function contacts(db, id) {
  const { rows } = await db.query(
    `SELECT c.*, CONCAT(u.first_name, ' ', u.last_name) AS contacted_by_name
       FROM recall_contacts c LEFT JOIN users u ON u.id = c.contacted_by WHERE c.recall_id::text = $1 ORDER BY c.contacted_at DESC`, [id]);
  return rows;
}

async function add(db, b, userId) {
  const { rows: [p] } = await db.query('SELECT id FROM patients WHERE id::text = $1', [b.patient_id || '']);
  if (!p) throw err(404, 'Patient not found');
  let rule = null;
  if (b.rule_id) {
    rule = (await db.query('SELECT * FROM recall_rules WHERE id::text = $1', [b.rule_id])).rows[0];
    if (!rule) throw err(404, 'Recall rule not found');
  }
  const label = String(b.label || (rule && rule.name) || '').trim().slice(0, 120);
  if (!label) throw err(400, 'Say what the recall is for.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.due_date || ''))) throw err(400, 'The due date must be YYYY-MM-DD.');
  if (rule) await db.query(`UPDATE patient_recalls SET status = 'done', updated_at = now() WHERE patient_id = $1 AND rule_id = $2 AND status IN ('due', 'booked')`, [p.id, rule.id]);
  const { rows: [r] } = await db.query(
    'INSERT INTO patient_recalls (patient_id, rule_id, label, due_date, notes, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
    [p.id, rule ? rule.id : null, label, b.due_date, b.notes || null, userId || null]);
  return r;
}

async function update(db, id, b) {
  const { rows: [cur] } = await db.query('SELECT * FROM patient_recalls WHERE id::text = $1', [id]);
  if (!cur) throw err(404, 'Recall not found');
  if (b.status !== undefined && !['due', 'booked', 'done', 'dismissed'].includes(b.status)) throw err(400, 'Unknown status.');
  if (b.due_date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(b.due_date))) throw err(400, 'The due date must be YYYY-MM-DD.');
  const { rows: [r] } = await db.query(
    `UPDATE patient_recalls SET status = COALESCE($2, status), due_date = COALESCE($3::date, due_date), notes = COALESCE($4, notes), updated_at = now()
      WHERE id = $1 RETURNING *`, [cur.id, b.status || null, b.due_date || null, b.notes !== undefined ? String(b.notes) : null]);
  return r;
}

/** Emails one recall reminder. Returns { sent, reason }. */
async function remind(pool, db, practiceId, id) {
  const { rows: [r] } = await db.query(
    `SELECT r.*, p.first_name, p.email FROM patient_recalls r JOIN patients p ON p.id = r.patient_id WHERE r.id::text = $1`, [id]);
  if (!r) throw err(404, 'Recall not found');
  if (r.status !== 'due') throw err(409, 'Only due recalls are reminded.');
  if (!r.email) return { sent: false, reason: 'The patient has no email address.' };
  const { rows: [pr] } = await pool.query('SELECT name FROM public.practices WHERE id = $1', [practiceId]);
  const practice = (pr && pr.name) || 'Your practice';
  const N = require('./notificationService');
  const base = (process.env.FRONTEND_URL || '').split(',')[0].trim().replace(/\/+$/, '');
  const html = N.buildEmailHtml(`Time to book your ${r.label}`, '#0f766e', `Hello ${N.escapeHtml(r.first_name || '')},`,
    `${N.escapeHtml(practice)} recommends booking your ${N.escapeHtml(r.label.toLowerCase())} around ${new Date(r.due_date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}.`,
    [], base ? N.emailButton('Book an appointment', `${base}/`) : '');
  const out = await N.sendEmail(r.email, `${practice}: time to book your ${r.label.toLowerCase()}`, html);
  if (out && out.sent === false) return { sent: false, reason: out.reason === 'smtp_not_configured' ? 'Email is not set up on this server.' : (out.reason || 'Not sent') };
  await db.query('UPDATE patient_recalls SET contact_count = contact_count + 1, last_contacted_at = now(), updated_at = now() WHERE id = $1', [r.id]);
  return { sent: true };
}

/** Recalls that should be reminded now: due within the rule's notice, not contacted in the last 14 days, at most 3 times. */
async function dueForReminder(db) {
  const { rows } = await db.query(
    `SELECT r.id FROM patient_recalls r JOIN recall_rules rr ON rr.id = r.rule_id
      WHERE r.status = 'due' AND rr.notify_patient AND rr.is_active
        AND r.due_date <= CURRENT_DATE + rr.remind_days_before
        AND (r.last_contacted_at IS NULL OR r.last_contacted_at < now() - interval '14 days') AND r.contact_count < 3
      ORDER BY r.due_date LIMIT 200`);
  return rows.map((x) => x.id);
}

async function remindDue(pool, db, practiceId) {
  let sent = 0; let skipped = 0;
  for (const id of await dueForReminder(db)) {
    const out = await remind(pool, db, practiceId, id).catch(() => ({ sent: false }));
    if (out.sent) sent += 1; else skipped += 1;
  }
  return { sent, skipped };
}

/** The daily job: every active practice. */
async function runReminders(pool) {
  const { rows } = await pool.query("SELECT practice_id, schema_name FROM control.tenants WHERE status = 'active'");
  let practices = 0; let sent = 0;
  for (const t of rows) {
    try { assertSchema(t.schema_name); } catch { continue; }
    try {
      const out = await withTenant(pool, t.schema_name, (db) => remindDue(pool, db, t.practice_id));
      practices += 1; sent += out.sent;
    } catch (e) { if (e.code !== '42P01') console.error('[recalls] practice failed:', e.message); }
  }
  return { practices, sent };
}

module.exports = { addInterval, validateRule, onAppointment, list, add, update, remind, remindDue, runReminders, dueForReminder, logContact, contacts, CHANNELS, OUTCOMES };
