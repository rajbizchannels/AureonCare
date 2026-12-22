const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireFeature } = require('../services/clinicalFeatures');
const { encrypt, decrypt, CURRENT_KEY_VERSION } = require('../utils/messageCrypto');

/**
 * /api/psychotherapy-notes — the therapist's own process notes, kept apart from the chart.
 *
 * Psychotherapy notes (HIPAA 45 CFR 164.501; the "process notes" most professional codes keep
 * separate) are not part of the medical record:
 *   - stored in their own table, never in medical_records, so the patient portal, chart views,
 *     exports, archive copies and the AI chart summary never see them;
 *   - encrypted at rest (AES-256-GCM, the messaging key);
 *   - readable and editable by their AUTHOR only — not by other clinicians, not by admins;
 *   - available only to practices set up as mental health (behavioural health / psychiatry).
 * Every read and write is audited (who, which patient, which note — never the content).
 *
 *   GET    /patients/:patientId     the caller's own notes about the patient
 *   POST   /patients/:patientId     { session_date, body, appointment_id }
 *   PUT    /:id                     { body, session_date }   (author only)
 *   DELETE /:id                     (author only; soft delete)
 */
const router = express.Router();
router.use(authenticate);
router.use(requireFeature('psychotherapyNotes', 'Psychotherapy notes are available to practices set up for mental health (Practice Setup → behavioural health or psychiatry).'));

const CLINICIANS = ['doctor', 'nurse', 'admin', 'therapist', 'psychologist', 'counsellor'];
router.use((req, res, next) => (CLINICIANS.includes(req.user && req.user.role)
  ? next() : res.status(403).json({ error: 'Only clinicians keep psychotherapy notes.' })));
router.use(require('../middleware/planEnforcement').enforceActiveBilling);

const MAX = 50000;
async function audit(req, action, { patientId, noteId, description }) {
  try {
    await req.db.query(
      `INSERT INTO audit_logs (user_id, user_email, user_role, ip_address, user_agent, action_type, resource_type, resource_name, resource_id,
                               action_description, module, patient_id, status, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, 'psychotherapy_note', 'Psychotherapy note', $7, $8, 'Psychotherapy notes', $9, 'success', '{}'::jsonb)`,
      [req.user.id, req.user.email || null, req.user.role, req.ip, req.get('user-agent') || null, action, noteId || null, description, patientId]);
  } catch (e) { console.error('[psychotherapy-notes] audit write failed:', e.message); }
}
const view = (r) => ({
  id: r.id, patientId: r.patient_id, appointmentId: r.appointment_id, sessionDate: r.session_date,
  body: decrypt({ ciphertext: r.body_ciphertext, iv: r.body_iv, tag: r.body_tag }), createdAt: r.created_at, updatedAt: r.updated_at,
});
const own = async (req) => {
  const { rows: [r] } = await req.db.query('SELECT * FROM psychotherapy_notes WHERE id::text = $1 AND deleted_at IS NULL', [req.params.id]);
  // Someone else's note answers exactly like a missing one: its existence is not disclosed.
  return r && String(r.author_id) === String(req.user.id) ? r : null;
};

router.get('/patients/:patientId', async (req, res) => {
  try {
    if (!(await req.db.query('SELECT 1 FROM patients WHERE id::text = $1::text', [req.params.patientId])).rowCount) return res.status(404).json({ error: 'Patient not found' });
    const { rows } = await req.db.query(
      `SELECT * FROM psychotherapy_notes WHERE patient_id::text = $1 AND author_id = $2 AND deleted_at IS NULL ORDER BY session_date DESC, created_at DESC`,
      [req.params.patientId, req.user.id]);
    await audit(req, 'view', { patientId: req.params.patientId, description: `Viewed own psychotherapy notes (${rows.length})` });
    res.json(rows.map(view));
  } catch (e) { console.error('[psychotherapy-notes] list:', e.message); res.status(500).json({ error: 'Failed to load notes' }); }
});

router.post('/patients/:patientId', async (req, res) => {
  try {
    const body = String((req.body && req.body.body) || '').trim();
    if (!body) return res.status(400).json({ error: 'The note is empty.' });
    if (body.length > MAX) return res.status(400).json({ error: `A note holds up to ${MAX} characters.` });
    const date = req.body.session_date || null;
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'session_date must be YYYY-MM-DD.' });
    if (!(await req.db.query('SELECT 1 FROM patients WHERE id::text = $1::text', [req.params.patientId])).rowCount) return res.status(404).json({ error: 'Patient not found' });
    const c = encrypt(body);
    const { rows: [r] } = await req.db.query(
      `INSERT INTO psychotherapy_notes (patient_id, author_id, appointment_id, session_date, body_ciphertext, body_iv, body_tag, key_version)
       VALUES ($1, $2, $3, COALESCE($4::date, CURRENT_DATE), $5, $6, $7, $8) RETURNING *`,
      [req.params.patientId, req.user.id, req.body.appointment_id || null, date, c.ciphertext, c.iv, c.tag, c.keyVersion || CURRENT_KEY_VERSION]);
    await audit(req, 'create', { patientId: r.patient_id, noteId: r.id, description: 'Wrote a psychotherapy note' });
    res.status(201).json(view(r));
  } catch (e) { console.error('[psychotherapy-notes] create:', e.message); res.status(500).json({ error: 'Failed to save the note' }); }
});

router.put('/:id', async (req, res) => {
  try {
    const r = await own(req);
    if (!r) return res.status(404).json({ error: 'Note not found' });
    const body = req.body && req.body.body != null ? String(req.body.body).trim() : null;
    if (body === '') return res.status(400).json({ error: 'The note is empty.' });
    if (body && body.length > MAX) return res.status(400).json({ error: `A note holds up to ${MAX} characters.` });
    const date = req.body && req.body.session_date;
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'session_date must be YYYY-MM-DD.' });
    const c = body ? encrypt(body) : null;
    const { rows: [u] } = await req.db.query(
      `UPDATE psychotherapy_notes SET body_ciphertext = COALESCE($2, body_ciphertext), body_iv = COALESCE($3, body_iv), body_tag = COALESCE($4, body_tag),
              session_date = COALESCE($5::date, session_date), updated_at = now() WHERE id = $1 RETURNING *`,
      [r.id, c && c.ciphertext, c && c.iv, c && c.tag, date || null]);
    await audit(req, 'update', { patientId: r.patient_id, noteId: r.id, description: 'Edited a psychotherapy note' });
    res.json(view(u));
  } catch (e) { console.error('[psychotherapy-notes] update:', e.message); res.status(500).json({ error: 'Failed to update the note' }); }
});

router.delete('/:id', async (req, res) => {
  try {
    const r = await own(req);
    if (!r) return res.status(404).json({ error: 'Note not found' });
    await req.db.query('UPDATE psychotherapy_notes SET deleted_at = now() WHERE id = $1', [r.id]);
    await audit(req, 'delete', { patientId: r.patient_id, noteId: r.id, description: 'Deleted a psychotherapy note' });
    res.json({ success: true });
  } catch (e) { console.error('[psychotherapy-notes] delete:', e.message); res.status(500).json({ error: 'Failed to delete the note' }); }
});

module.exports = router;
