const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireModuleAccess } = require('../middleware/modulePermissions');
const C = require('../services/clinicalCharts');

/**
 * /api/body-chart — findings placed on a front/back body map (dermatology lesions and moles,
 * chiropractic subluxations and restrictions, pain, trigger points, acupuncture points ...).
 *   GET    /meta                     regions per view, finding types
 *   GET    /patients/:patientId      findings (?status=active|resolved|all, ?region=)
 *   POST   /patients/:patientId      { body_view, region, x, y, finding_type, label, size_mm, severity, observed_on, notes, appointment_id }
 *   PUT    /findings/:id             same fields (a new observation of the same finding)
 *   POST   /findings/:id/resolve     { resolved_on }
 *   DELETE /findings/:id             void
 */
const router = express.Router();
router.use(authenticate);
router.use(requireModuleAccess('clinical', 'body_chart'));
// Specialty-specific: on only when the practice’s specialties include it (services/clinicalFeatures.js).
router.use(require('../services/clinicalFeatures').requireFeature('bodyChart', 'The body chart is switched on by the practice’s specialties (Practice Setup).'));
router.use(require('../middleware/planEnforcement').enforceActiveBilling);

const label = (r) => ({ ...r, region_label: (C.REGIONS[r.body_view] || {})[r.region] || r.region, finding_label: C.FINDING_TYPES[r.finding_type] || r.finding_type });
const nn = (v) => (v === '' || v == null ? null : Number(v));

router.get('/meta', (req, res) => res.json({ regions: C.REGIONS, findingTypes: C.FINDING_TYPES }));

router.get('/patients/:patientId', async (req, res) => {
  try {
    const status = ['active', 'resolved'].includes(req.query.status) ? req.query.status : null;
    const q = (photos) => req.db.query(
      `SELECT f.*, CONCAT(u.first_name, ' ', u.last_name) AS provider_name
              ${photos ? ', (SELECT count(*)::int FROM body_chart_photos ph WHERE ph.finding_id = f.id AND ph.voided_at IS NULL) AS photo_count' : ''}
         FROM body_chart_findings f LEFT JOIN users u ON u.id = f.provider_id
        WHERE f.patient_id::text = $1::text AND f.voided_at IS NULL AND ($2::text IS NULL OR f.status = $2) AND ($3::text IS NULL OR f.region = $3)
        ORDER BY f.observed_on DESC, f.created_at DESC`, [req.params.patientId, status, req.query.region || null]);
    // Photo counts once migration 117 is in; the chart works without them before that.
    const { rows } = await q(true).catch((e) => (e.code === '42P01' ? q(false) : Promise.reject(e)));
    const findings = rows.map(label);
    const byRegion = {};
    for (const f of findings) (byRegion[`${f.body_view}:${f.region}`] = byRegion[`${f.body_view}:${f.region}`] || { view: f.body_view, region: f.region, label: f.region_label, active: 0, resolved: 0 })[f.status] += 1;
    res.json({ findings, regions: Object.values(byRegion) });
  } catch (e) { console.error('[body-chart] list:', e.message); res.status(500).json({ error: 'Failed to load the body chart' }); }
});

router.post('/patients/:patientId', async (req, res) => {
  try {
    const b = req.body || {};
    const bad = C.validateBody(b);
    if (bad) return res.status(400).json({ error: bad });
    if (!(await req.db.query('SELECT 1 FROM patients WHERE id::text = $1::text', [req.params.patientId])).rowCount) return res.status(404).json({ error: 'Patient not found' });
    const { rows: [row] } = await req.db.query(
      `INSERT INTO body_chart_findings (patient_id, body_view, region, x, y, finding_type, label, size_mm, severity, observed_on, notes, provider_id, appointment_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, COALESCE($10::date, CURRENT_DATE), $11, $12, $13, $12) RETURNING *`,
      [req.params.patientId, b.body_view || b.bodyView, b.region, nn(b.x), nn(b.y), b.finding_type || b.findingType, b.label || null,
        nn(b.size_mm), nn(b.severity), b.observed_on || null, b.notes || null, req.user.id, b.appointment_id || null]);
    res.status(201).json(label(row));
  } catch (e) { console.error('[body-chart] add:', e.message); res.status(500).json({ error: 'Failed to save the finding' }); }
});

router.put('/findings/:id', async (req, res) => {
  try {
    const { rows: [cur] } = await req.db.query('SELECT * FROM body_chart_findings WHERE id::text = $1 AND voided_at IS NULL', [req.params.id]);
    if (!cur) return res.status(404).json({ error: 'Finding not found' });
    const b = { ...cur, ...(req.body || {}) };
    const bad = C.validateBody(b);
    if (bad) return res.status(400).json({ error: bad });
    const { rows: [row] } = await req.db.query(
      `UPDATE body_chart_findings SET body_view = $2, region = $3, x = $4, y = $5, finding_type = $6, label = $7, size_mm = $8, severity = $9,
              observed_on = COALESCE($10::date, observed_on), notes = $11, updated_at = now() WHERE id = $1 RETURNING *`,
      [cur.id, b.body_view, b.region, nn(b.x), nn(b.y), b.finding_type, b.label || null, nn(b.size_mm), nn(b.severity), req.body && req.body.observed_on || null, b.notes || null]);
    res.json(label(row));
  } catch (e) { console.error('[body-chart] update:', e.message); res.status(500).json({ error: 'Failed to update the finding' }); }
});

router.post('/findings/:id/resolve', async (req, res) => {
  try {
    const { rows: [row] } = await req.db.query(
      `UPDATE body_chart_findings SET status = 'resolved', resolved_on = COALESCE($2::date, CURRENT_DATE), updated_at = now()
        WHERE id::text = $1 AND voided_at IS NULL RETURNING *`, [req.params.id, (req.body && req.body.resolved_on) || null]);
    if (!row) return res.status(404).json({ error: 'Finding not found' });
    res.json(label(row));
  } catch (e) { console.error('[body-chart] resolve:', e.message); res.status(500).json({ error: 'Failed to resolve the finding' }); }
});

router.delete('/findings/:id', async (req, res) => {
  try {
    const { rowCount } = await req.db.query('UPDATE body_chart_findings SET voided_at = now() WHERE id::text = $1 AND voided_at IS NULL', [req.params.id]);
    if (!rowCount) return res.status(404).json({ error: 'Finding not found' });
    res.json({ success: true });
  } catch (e) { console.error('[body-chart] void:', e.message); res.status(500).json({ error: 'Failed to remove the finding' }); }
});

// ── Clinical photos on a finding (migration 117) ────────────────────────────────────────────────
//   GET    /findings/:id/photos      photo list (no image data), oldest first — for comparison over time
//   POST   /findings/:id/photos      { contentBase64, taken_on, caption } JPEG or PNG; metadata (EXIF, GPS) stripped
//   GET    /photos/:id               the image (audited read)
//   DELETE /photos/:id               void
// Encrypted at rest with the message key; never shown in the patient portal.
const { encrypt, decryptToBuffer } = require('../utils/messageCrypto');
const { sanitizeImage, ImageRejected } = require('../utils/imageSanitize');
const { auditPhiRead } = require('../middleware/phiAccessLog');
const PHOTO_MAX = 10 * 1024 * 1024;
const photoFail = (res, e, what) => (e instanceof ImageRejected ? res.status(400).json({ error: e.message })
  : e.code === '42P01' ? res.status(503).json({ error: 'Photos on findings are not set up on this server yet (database migration 117).' })
    : e.code === '22P02' ? res.status(400).json({ error: 'Invalid id.' })
      : (console.error(`[body-chart] ${what}:`, e.message), res.status(500).json({ error: `Failed to ${what}` })));

router.get('/findings/:id/photos', async (req, res) => {
  try {
    const { rows } = await req.db.query(
      `SELECT p.id, p.finding_id, p.taken_on, p.caption, p.mime_type, p.width, p.height, p.size_bytes, p.created_at,
              CONCAT(u.first_name, ' ', u.last_name) AS taken_by
         FROM body_chart_photos p LEFT JOIN users u ON u.id = p.created_by
        WHERE p.finding_id::text = $1 AND p.voided_at IS NULL ORDER BY p.taken_on, p.created_at`, [req.params.id]);
    res.json(rows);
  } catch (e) { photoFail(res, e, 'load photos'); }
});

router.post('/findings/:id/photos', async (req, res) => {
  try {
    const { rows: [f] } = await req.db.query('SELECT id, patient_id FROM body_chart_findings WHERE id::text = $1 AND voided_at IS NULL', [req.params.id]);
    if (!f) return res.status(404).json({ error: 'Finding not found' });
    const b = req.body || {};
    const raw = Buffer.from(String(b.contentBase64 || '').replace(/^data:[^,]*,/, ''), 'base64');
    await require('../services/fileSecurity').screenImage({ db: req.db, bytes: raw, fileName: b.file_name || 'body-chart-photo', actor: req.user });
    const img = sanitizeImage(raw, { maxBytes: PHOTO_MAX });
    const takenOn = b.taken_on || new Date().toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(takenOn)) || new Date(takenOn) > new Date(Date.now() + 864e5)) return res.status(400).json({ error: 'The date taken must be a date, not in the future.' });
    const practiceId = req.tenant && req.tenant.practiceId;
    if (practiceId) {
      const full = await require('../services/planAddons').storageRoom(req.app.locals.pool, req.db, practiceId, img.bytes.length);
      if (full) return res.status(402).json({ error: 'StorageLimitReached', message: full });
    }
    const enc = encrypt(img.bytes);
    const { rows: [p] } = await req.db.query(
      `INSERT INTO body_chart_photos (finding_id, patient_id, taken_on, caption, mime_type, width, height, size_bytes,
                                      content_ciphertext, content_iv, content_tag, key_version, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING id, finding_id, taken_on, caption, mime_type, width, height, size_bytes, created_at`,
      [f.id, f.patient_id, takenOn, b.caption ? String(b.caption).slice(0, 200) : null, img.mime, img.width || null, img.height || null,
        img.bytes.length, enc.ciphertext, enc.iv, enc.tag, enc.keyVersion, req.user.id]);
    res.status(201).json(p);
  } catch (e) { photoFail(res, e, 'save the photo'); }
});

router.get('/photos/:id', auditPhiRead('body_chart_photo'), async (req, res) => {
  try {
    const { rows: [p] } = await req.db.query('SELECT * FROM body_chart_photos WHERE id::text = $1 AND voided_at IS NULL', [req.params.id]);
    if (!p) return res.status(404).json({ error: 'Photo not found' });
    const bytes = decryptToBuffer({ ciphertext: p.content_ciphertext, iv: p.content_iv, tag: p.content_tag });
    res.set({ 'Content-Type': p.mime_type, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline' });
    res.send(bytes);
  } catch (e) { photoFail(res, e, 'load the photo'); }
});

router.delete('/photos/:id', async (req, res) => {
  try {
    const { rowCount } = await req.db.query('UPDATE body_chart_photos SET voided_at = now() WHERE id::text = $1 AND voided_at IS NULL', [req.params.id]);
    if (!rowCount) return res.status(404).json({ error: 'Photo not found' });
    res.json({ success: true });
  } catch (e) { photoFail(res, e, 'remove the photo'); }
});

module.exports = router;
