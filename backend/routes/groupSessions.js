const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireModuleAccess } = require('../middleware/modulePermissions');
const G = require('../services/groupSessions');
const notificationService = require('../services/notificationService');

/**
 * /api/group-sessions — group sessions with a capacity and waitlist.
 *   GET    /?from=&to=                      sessions with booked / waitlisted / places left
 *   POST   /                                { title, appointment_type, provider_id, location_id, offering_id, start_time, duration_minutes,
 *                                             capacity (default: the appointment type's max_participants), allow_waitlist, bookable_online, notes,
 *                                             rule? (repeat, as for appointment series) }
 *   GET    /:id                             session + roster
 *   PUT    /:id                             { capacity, title, allow_waitlist, bookable_online, notes, provider_id } — more places book the waitlist
 *   POST   /:id/cancel                      { reason } — cancels every place
 *   POST   /:id/attendees                   { patient_id } — booked, or waitlisted when full
 *   POST   /:id/attendees/:patientId/cancel cancels the place; the waitlist moves up
 *   PUT    /attendees/:attendeeId           { status: attended | no_show | booked }
 *   PUT    /types/:typeName/capacity        { max_participants, allow_waitlist } — default capacity for an appointment type
 */
const router = express.Router();
router.use(authenticate);
router.use(requireModuleAccess('appointments', 'group_sessions'));
router.use(require('../middleware/planEnforcement').enforceActiveBilling);
// Classes and groups belong to the specialties that run them (services/clinicalFeatures.js).
router.use(require('../services/clinicalFeatures').requireFeature('groupClasses', 'Group sessions are not enabled for your practice\'s specialty.'));

const schemaOf = (req) => {
  const s = req.tenant && req.tenant.schemaName;
  if (!s || !/^[a-z_][a-z0-9_]*$/.test(s)) throw Object.assign(new Error('No practice selected.'), { statusCode: 400 });
  return s;
};
const fail = (res, e, what) => (e.statusCode ? res.status(e.statusCode).json({ error: e.message, ...(e.conflicts ? { conflicts: e.conflicts } : {}), ...(e.full ? { full: true } : {}) })
  : (console.error(`[group-sessions] ${what}:`, e.message), res.status(500).json({ error: `Failed to ${what}` })));
const notifyBooked = (req, appointment) => { if (appointment) notificationService.dispatch(req.db, 'appointment.created', { appointment }).catch(() => {}); };

// ── Shared group notes (specialties in clinicalFeatures.groupNotes) ──
//   GET  /:id/note        the note (or an empty draft) with a row per member
//   PUT  /:id/note        { format, shared, clients: [{ patient_id, attendance, individual, part2_protected }] }
//   POST /:id/note/sign   lock it and file each attending member's part in their chart
const GN = require('../services/groupNotes');
const notesFeature = require('../services/clinicalFeatures').requireFeature('groupNotes', 'Group notes are not enabled for your practice\'s specialty.');
const NOTE_WRITERS = ['doctor', 'nurse', 'admin', 'owner', 'therapist', 'psychologist', 'counsellor', 'provider', 'dietitian', 'physiotherapist'];
const noteWriter = (req, res, next) => (NOTE_WRITERS.includes(req.user && req.user.role)
  ? next() : res.status(403).json({ error: 'Only clinicians write group notes.' }));
async function auditNote(req, action, description) {
  try {
    await req.db.query(
      `INSERT INTO audit_logs (user_id, user_email, user_role, ip_address, user_agent, action_type, resource_type, resource_name, resource_id,
                               action_description, module, status, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, 'group_note', 'Group note', $7, $8, 'Group sessions', 'success', '{}'::jsonb)`,
      [req.user.id, req.user.email || null, req.user.role, req.ip, req.get('user-agent') || null, action, req.params.id, description]);
  } catch (e) { console.error('[group-notes] audit write failed:', e.message); }
}
router.get('/:id/note', notesFeature, noteWriter, async (req, res) => {
  try { const out = await GN.getNote(req.db, req.params.id); await auditNote(req, 'view', 'Viewed group note'); res.json(out); } catch (e) { fail(res, e, 'load the group note'); }
});
router.put('/:id/note', notesFeature, noteWriter, async (req, res) => {
  try { const out = await GN.saveNote(req.app.locals.pool, schemaOf(req), req.params.id, req.body || {}, req.user.id); await auditNote(req, 'update', 'Saved group note draft'); res.json(out); } catch (e) { fail(res, e, 'save the group note'); }
});
router.post('/:id/note/sign', notesFeature, noteWriter, async (req, res) => {
  try {
    const out = await GN.signNote(req.app.locals.pool, schemaOf(req), req.params.id, req.user);
    await auditNote(req, 'sign', `Signed group note; filed in ${out.filed.length} chart(s)`);
    res.json(out);
  } catch (e) { fail(res, e, 'sign the group note'); }
});

router.get('/', async (req, res) => {
  try {
    const list = await G.listSessions(req.db, { from: req.query.from, to: req.query.to });
    // Note status per session (migration 153); absent until the migration is applied.
    if (list.length) {
      try {
        const { rows } = await req.db.query('SELECT session_id, status FROM group_session_notes WHERE session_id = ANY($1::uuid[])', [list.map((s) => s.id)]);
        const by = new Map(rows.map((r) => [String(r.session_id), r.status]));
        for (const s of list) s.note_status = by.get(String(s.id)) || null;
      } catch { /* group notes not installed yet */ }
    }
    res.json(list);
  } catch (e) { fail(res, e, 'load group sessions'); }
});
router.post('/', async (req, res) => {
  try { res.status(201).json(await G.createSessions(req.app.locals.pool, schemaOf(req), req.body || {}, req.user.id)); } catch (e) { fail(res, e, 'create the session'); }
});
router.put('/types/:typeName/capacity', async (req, res) => {
  try {
    const n = req.body && req.body.max_participants;
    const v = n === null || n === '' || n === undefined ? null : Number(n);
    if (v !== null && (!Number.isInteger(v) || v < 1 || v > 500)) return res.status(400).json({ error: 'max_participants is 1 to 500, or empty for one-to-one.' });
    const { rows: [t] } = await req.db.query(
      'UPDATE appointment_types SET max_participants = $2, allow_waitlist = COALESCE($3, allow_waitlist), updated_at = now() WHERE name = $1 RETURNING name, max_participants, allow_waitlist',
      [req.params.typeName, v, req.body.allow_waitlist == null ? null : Boolean(req.body.allow_waitlist)]);
    if (!t) return res.status(404).json({ error: 'Appointment type not found' });
    res.json(t);
  } catch (e) { fail(res, e, 'set the capacity'); }
});
router.get('/:id', async (req, res) => {
  try { const s = await G.getSession(req.db, req.params.id); if (!s) return res.status(404).json({ error: 'Session not found' }); res.json(s); } catch (e) { fail(res, e, 'load the session'); }
});
router.put('/:id', async (req, res) => {
  try {
    const out = await G.updateSession(req.app.locals.pool, schemaOf(req), req.params.id, req.body || {});
    out.promoted.forEach((p) => notifyBooked(req, p.appointment));
    res.json(out);
  } catch (e) { fail(res, e, 'update the session'); }
});
router.post('/:id/cancel', async (req, res) => {
  try { res.json(await G.cancelSession(req.app.locals.pool, schemaOf(req), req.params.id, req.body || {}, req.user.id)); } catch (e) { fail(res, e, 'cancel the session'); }
});
router.post('/:id/attendees', async (req, res) => {
  try {
    const out = await G.addAttendee(req.app.locals.pool, schemaOf(req), req.params.id, req.body && req.body.patient_id, { via: 'staff' });
    notifyBooked(req, out.appointment);
    res.status(201).json(out);
  } catch (e) { fail(res, e, 'add the attendee'); }
});
// Taking someone off the roster edits the session (POST), it does not delete anything.
router.post('/:id/attendees/:patientId/cancel', async (req, res) => {
  try {
    const out = await G.cancelAttendee(req.app.locals.pool, schemaOf(req), req.params.id, req.params.patientId, req.body || {}, req.user.id);
    out.promoted.forEach((p) => notifyBooked(req, p.appointment));
    res.json(out);
  } catch (e) { fail(res, e, 'cancel the place'); }
});
router.put('/attendees/:attendeeId', async (req, res) => {
  try { res.json(await G.markAttendance(req.db, req.params.attendeeId, req.body && req.body.status)); } catch (e) { fail(res, e, 'record attendance'); }
});

module.exports = router;
