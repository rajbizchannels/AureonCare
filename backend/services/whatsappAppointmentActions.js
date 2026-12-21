/**
 * WhatsApp appointment buttons: Confirm, Reschedule and Cancel under a reminder or booking message.
 *
 * Switched on per practice ("Let patients confirm or cancel from WhatsApp", Settings → WhatsApp;
 * public.practices.setup.whatsappAppointmentButtons, off by default) and used only when Meta has
 * approved the button templates (services/whatsappTemplates.js: *_buttons). Otherwise the plain
 * messages go out exactly as before.
 *
 * Sending: each message gets a random token (public.whatsapp_appointment_actions, migration 152)
 * and every button's payload is "ac1:<action>:<token>". Nothing about the patient or the
 * appointment is in the payload.
 *
 * A tap comes back on the WhatsApp webhook as a message from the patient's number:
 *   c  Confirm     → status 'confirmed' (from scheduled/pending), confirmed_at, responded_via
 *   r  Reschedule  → a link to the portal's reschedule dialog (sign-in first). The new time is
 *                    picked there, so no open slots are sent over WhatsApp.
 *   x  Cancel      → checked against the practice's online-cancellation rules, then a
 *                    "Cancel it?" question with two reply buttons:
 *   y  Yes, cancel → the portal's own cancellation (notice period, late fee, waitlist, audit)
 *   k  Keep it     → nothing changes
 * Only the number the message was sent to may act on it, and the token expires a day after the
 * appointment. Every action is written to the practice's audit log.
 */
const crypto = require('crypto');
const { withTenant, assertSchema } = require('../db/tenantClient');
const templates = require('./whatsappTemplates');

const PREFIX = 'ac1';
const SETTING = 'whatsappAppointmentButtons';
const digits = (v) => String(v == null ? '' : v).replace(/\D/g, '');
const appBase = () => ((process.env.FRONTEND_URL || '').split(',')[0].trim().replace(/\/+$/, '')) || 'https://app.aureoncare.tech';
const portalLink = (id, action) => `${appBase()}/?type=patient&appointment=${encodeURIComponent(id)}${action ? `&action=${action}` : ''}`;

const BUTTON_KEY = { appointment_reminder: 'appointment_reminder_buttons', appointment_scheduled: 'appointment_scheduled_buttons' };

/** The tenant's practice, and whether it switched the buttons on. db: a tenant-scoped handle. */
async function practiceOf(db) {
  const { rows: [r] } = await db.query(
    `SELECT t.practice_id, t.schema_name, p.name AS practice_name, COALESCE(p.setup, '{}'::jsonb) AS setup
       FROM control.tenants t JOIN public.practices p ON p.id::text = t.practice_id::text
      WHERE t.schema_name = current_schema() AND t.status = 'active'`);
  return r || null;
}

const isOn = (setup) => !!(setup && setup[SETTING] === true);

/**
 * The template to send for an appointment message: the button version, with fresh payloads,
 * when the practice switched it on and Meta approved it; otherwise `tpl` unchanged. Never throws.
 */
async function withButtons(db, tpl, { appointment, phone }) {
  try {
    const key = tpl && BUTTON_KEY[tpl.key];
    if (!key || !appointment || !appointment.id || !appointment.patient_id || !digits(phone)) return tpl;
    // Approved in AureonCare's account, or chosen by the practice for its own number.
    if (!templates.isReady(templates.templateConfig(), key) && !(await require('./practiceWhatsApp').practiceUses(db, key))) return tpl;
    const practice = await practiceOf(db);
    if (!practice || !isOn(practice.setup)) return tpl;
    assertSchema(practice.schema_name);
    const token = crypto.randomBytes(16).toString('base64url');
    const start = appointment.start_time ? new Date(appointment.start_time) : null;
    const expires = start && !Number.isNaN(start.getTime()) ? new Date(start.getTime() + 24 * 3600 * 1000) : new Date(Date.now() + 30 * 24 * 3600 * 1000);
    await db.query(
      `INSERT INTO public.whatsapp_appointment_actions (token, practice_id, schema_name, appointment_id, patient_id, phone_digits, template_key, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [token, practice.practice_id, practice.schema_name, appointment.id, appointment.patient_id, digits(phone), key, expires]);
    const buttonPayloads = templates.CATALOGUE[key].buttons.map((b) => `${PREFIX}:${b.action}:${token}`);
    return { key, vars: tpl.vars, buttonPayloads };
  } catch (e) {
    console.error('[whatsapp-buttons] could not add buttons:', e.message);
    return tpl;
  }
}

/** "ac1:<action>:<token>" from a tapped template button or reply button, or null. */
function parsePayload(msg) {
  if (!msg) return null;
  const raw = msg.type === 'button' && msg.button ? msg.button.payload
    : msg.type === 'interactive' && msg.interactive && msg.interactive.button_reply ? msg.interactive.button_reply.id
      : null;
  const m = /^ac1:([crxyk]):([A-Za-z0-9_-]{16,64})$/.exec(String(raw || ''));
  return m ? { action: m[1], token: m[2] } : null;
}
const isAppointmentButton = (msg) => !!parsePayload(msg);

/** "Monday 7 December at 10:30" from a wall-clock "YYYY-MM-DD HH:MM:SS". */
function when(wall) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(wall || ''));
  if (!m) return 'your appointment time';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  const day = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  return `${day} at ${m[4]}:${m[5]}`;
}

async function audit(db, appt, action, description) {
  try {
    await db.query(
      `INSERT INTO audit_logs (user_id, user_role, action_type, resource_type, resource_name, resource_id,
                               action_description, module, new_values, patient_id, appointment_id, status, metadata)
       VALUES ($1, 'patient', 'update', 'appointment', 'Appointment', $2, $3, 'WhatsApp', $4::jsonb, $1, $5::uuid, 'success', $6::jsonb)`,
      [appt.patient_id, String(appt.id), description, JSON.stringify({ whatsapp_action: action }), appt.id, JSON.stringify({ source: 'whatsapp' })]);
  } catch (e) { console.error('[whatsapp-buttons] audit write failed:', e.message); }
}

const REPLY = {
  expired: 'This button has expired. Please sign in to AureonCare to manage your appointments: ',
  off: 'Please sign in to AureonCare to manage this appointment: ',
  confirmed: (w) => `Thank you, your appointment on ${w} is confirmed. See you then.`,
  alreadyConfirmed: (w) => `Your appointment on ${w} is already confirmed.`,
  isCancelled: 'This appointment has already been cancelled. To book a new time, sign in to AureonCare: ',
  isPast: 'This appointment has already taken place or started.',
  reschedule: (w, link) => `To move your appointment on ${w}, choose a new time here (sign in first): ${link}`,
  askCancel: (w) => `Cancel your appointment on ${w}?`,
  cancelled: (w) => `Your appointment on ${w} is cancelled. To book a new time, sign in to AureonCare: ${appBase()}`,
  kept: (w) => `OK, your appointment on ${w} stays booked.`,
  cannotCancel: (msg, link) => `${msg} You can also see the appointment here: ${link}`,
  failed: 'Sorry, that did not work. Please contact the practice or sign in to AureonCare: ',
};

/**
 * Handle one tapped button. `send` answers the person on the number they wrote to:
 *   send.text(to, body) and send.buttons(to, body, [{ id, title }]).
 * Returns what happened ('confirmed', 'cancelled', 'duplicate', 'expired', …). Never throws.
 */
async function handleButton(pool, msg, send) {
  const parsed = parsePayload(msg);
  if (!parsed) return 'ignored';
  const from = digits(msg.from);
  const say = (body) => send.text(from, body).catch((e) => console.error('[whatsapp-buttons] reply failed:', e.message));
  try {
    const { rows: [row] } = await pool.query('SELECT * FROM public.whatsapp_appointment_actions WHERE token = $1', [parsed.token]);
    // Someone else's button (a forwarded message) reads as expired: nothing is revealed.
    if (!row || row.phone_digits !== from || new Date(row.expires_at) < new Date()) { await say(REPLY.expired + appBase()); return 'expired'; }
    if (msg.id && row.last_wa_message_id === msg.id) return 'duplicate'; // Meta retries deliveries
    await pool.query('UPDATE public.whatsapp_appointment_actions SET last_wa_message_id = $2 WHERE id = $1', [row.id, msg.id || null]);
    assertSchema(row.schema_name);

    return await withTenant(pool, row.schema_name, async (db) => {
      const practice = await practiceOf(db);
      const link = portalLink(row.appointment_id, parsed.action === 'r' ? 'reschedule' : null);
      if (!practice || !isOn(practice.setup)) { await say(REPLY.off + link); return 'off'; }
      const Cancel = require('./appointmentCancellation');
      const appt = await Cancel.load(db, row.appointment_id, row.patient_id);
      if (!appt) { await say(REPLY.expired + appBase()); return 'expired'; }
      const w = when(appt.start_wall);
      const status = String(appt.status || '').toLowerCase();
      const mark = (action) => pool.query('UPDATE public.whatsapp_appointment_actions SET last_action = $2, last_action_at = now() WHERE id = $1', [row.id, action]);

      if (['cancelled', 'canceled'].includes(status)) { await say(REPLY.isCancelled + appBase()); return 'already_cancelled'; }
      if (['completed', 'no_show', 'no-show', 'in_progress', 'checked_in'].includes(status)) { await say(REPLY.isPast); return 'closed'; }

      if (parsed.action === 'c') {
        if (status === 'confirmed') { await say(REPLY.alreadyConfirmed(w)); return 'already_confirmed'; }
        const { rowCount } = await db.query(
          `UPDATE appointments SET status = 'confirmed', confirmed_at = now(), responded_via = 'whatsapp', updated_at = now()
            WHERE id = $1 AND patient_id::text = $2::text AND lower(COALESCE(status, 'scheduled')) IN ('scheduled', 'pending')`,
          [appt.id, String(row.patient_id)]);
        if (!rowCount) { await say(REPLY.off + link); return 'not_confirmable'; }
        await audit(db, appt, 'confirm', `Patient confirmed the appointment on ${appt.start_wall} from WhatsApp`);
        await mark('confirm');
        await say(REPLY.confirmed(w));
        return 'confirmed';
      }

      if (parsed.action === 'r') {
        await audit(db, appt, 'reschedule_link', `Patient asked to reschedule the appointment on ${appt.start_wall} from WhatsApp (sent the portal link)`);
        await mark('reschedule');
        await say(REPLY.reschedule(w, link));
        return 'reschedule_link';
      }

      if (parsed.action === 'x' || parsed.action === 'y') {
        try {
          await Cancel.checkPatientMayCancel(db, appt, row.practice_id);
        } catch (e) {
          const why = (e.body && e.body.error) || 'This appointment cannot be cancelled online.';
          await say(REPLY.cannotCancel(why, portalLink(appt.id)));
          return 'cannot_cancel';
        }
        if (parsed.action === 'x') {
          await send.buttons(from, REPLY.askCancel(w), [
            { id: `${PREFIX}:y:${row.token}`, title: 'Yes, cancel' },
            { id: `${PREFIX}:k:${row.token}`, title: 'Keep it' },
          ]);
          await mark('cancel_asked');
          return 'cancel_asked';
        }
        const out = await Cancel.cancelAppointment(pool, db, {
          appointmentId: appt.id, patientId: row.patient_id, practiceId: row.practice_id, schemaName: row.schema_name,
          actorId: row.patient_id, actorRole: 'patient', reason: 'Cancelled by the patient on WhatsApp', source: 'whatsapp',
        });
        await db.query(`UPDATE appointments SET responded_via = 'whatsapp' WHERE id = $1`, [appt.id]);
        await mark('cancel');
        let text = REPLY.cancelled(w);
        if (out.fee && out.fee.amount) text += ` A late-cancellation fee of ${Number(out.fee.amount).toFixed(2)} applies; you can see it in your account.`;
        await say(text);
        return 'cancelled';
      }

      if (parsed.action === 'k') { await mark('kept'); await say(REPLY.kept(w)); return 'kept'; }
      return 'ignored';
    });
  } catch (e) {
    console.error('[whatsapp-buttons] failed:', e.message);
    await say(REPLY.failed + appBase());
    return 'failed';
  }
}

/** Read and change the practice's switch (Settings → WhatsApp). pool: the shared pool. */
async function getSetting(pool, practiceId) {
  const { rows: [p] } = await pool.query('SELECT setup FROM public.practices WHERE id::text = $1::text', [practiceId]);
  return { enabled: isOn(p && p.setup), templatesApproved: Object.values(BUTTON_KEY).filter((k) => templates.isReady(templates.templateConfig(), k)).length };
}
async function setSetting(pool, practiceId, enabled) {
  await pool.query(
    `UPDATE public.practices SET setup = jsonb_set(COALESCE(setup, '{}'::jsonb), '{${SETTING}}', to_jsonb($2::boolean), true) WHERE id::text = $1::text`,
    [practiceId, !!enabled]);
  return getSetting(pool, practiceId);
}

module.exports = { withButtons, handleButton, isAppointmentButton, parsePayload, getSetting, setSetting, _internal: { when, BUTTON_KEY, SETTING } };
