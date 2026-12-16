const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireModuleAccess } = require('../middleware/modulePermissions');
const { requireFeature } = require('../services/clinicalFeatures');
const { encrypt, decryptToBuffer } = require('../utils/messageCrypto');
const { sanitizeImage, ImageRejected } = require('../utils/imageSanitize');
const { auditPhiRead } = require('../middleware/phiAccessLog');

/**
 * /api/imaging — X-rays, intra-oral images, scans and clinical photos on the patient's record.
 *   GET    /meta                       modalities
 *   GET    /patients/:patientId        images (no image data), newest first (?tooth=36 ?region=lumbar)
 *   POST   /patients/:patientId        { contentBase64 (JPEG/PNG), taken_on, modality, title, body_site, tooth, region_code,
 *                                        source_format: image|dicom, dicom_meta, pixel_spacing_mm }
 *   PUT    /:id                        { taken_on, modality, title, body_site, tooth, region_code, report }
 *   GET    /:id/image                  the image (audited read)
 *   DELETE /:id                        void
 * A DICOM file is decoded in the browser into a viewing copy (PNG/JPEG); only that copy and a few
 * non-identifying DICOM fields (modality, study date, pixel spacing, window) are stored. The original
 * stays in the practice's imaging system. Encrypted at rest; never shown in the patient portal.
 */
const router = express.Router();
router.use(authenticate);
router.use(requireModuleAccess('clinical', 'imaging'));
router.use(requireFeature('imaging', 'Imaging is switched on for dental, chiropractic, osteopathy, physiotherapy and musculoskeletal practices (Practice Setup).'));
router.use(require('../middleware/planEnforcement').enforceActiveBilling);

const MODALITIES = {
  xray: 'X-ray', intraoral_xray: 'Intra-oral X-ray (bitewing / periapical)', panoramic: 'Panoramic (OPG)', cephalometric: 'Cephalometric',
  cbct: 'CBCT slice', intraoral_photo: 'Intra-oral photo', photo: 'Clinical photo', ct: 'CT slice', mri: 'MRI slice', ultrasound: 'Ultrasound', other: 'Other',
};
const DICOM_KEYS = ['Modality', 'StudyDate', 'BodyPartExamined', 'ViewPosition', 'Manufacturer', 'ManufacturerModelName', 'Rows', 'Columns',
  'PixelSpacing', 'ImagerPixelSpacing', 'WindowCenter', 'WindowWidth', 'PhotometricInterpretation', 'BitsStored', 'TransferSyntaxUID', 'SeriesDescription', 'StudyDescription'];
const IMAGE_MAX = 8 * 1024 * 1024;
const TOOTH = /^[1-8][1-8](\s*,\s*[1-8][1-8]){0,15}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const fail = (res, e, what) => (e instanceof ImageRejected ? res.status(400).json({ error: e.message })
  : e.statusCode ? res.status(e.statusCode).json({ error: e.message })
    : e.code === '42P01' ? res.status(503).json({ error: 'Imaging is not set up on this server yet (database migration 119).' })
      : e.code === '22P02' ? res.status(400).json({ error: 'Invalid id.' })
        : (console.error(`[imaging] ${what}:`, e.message), res.status(500).json({ error: `Failed to ${what}` })));
const bad = (m) => Object.assign(new Error(m), { statusCode: 400 });
const COLS = `i.id, i.patient_id, i.taken_on, i.modality, i.title, i.body_site, i.tooth, i.region_code, i.report, i.reported_at,
  i.source_format, i.dicom_meta, i.pixel_spacing_mm, i.mime_type, i.width, i.height, i.size_bytes, i.created_at,
  CONCAT(u.first_name, ' ', u.last_name) AS uploaded_by, CONCAT(r.first_name, ' ', r.last_name) AS reported_by_name`;
const label = (row) => (row ? { ...row, modality_label: MODALITIES[row.modality] || row.modality, pixel_spacing_mm: row.pixel_spacing_mm == null ? null : Number(row.pixel_spacing_mm) } : row);

function fields(b, { partial = false } = {}) {
  const out = {};
  if (!partial || b.modality !== undefined) { if (!MODALITIES[b.modality || 'xray']) throw bad('Unknown modality.'); out.modality = b.modality || 'xray'; }
  if (!partial || b.taken_on !== undefined) {
    const d = b.taken_on || new Date().toISOString().slice(0, 10);
    if (!DATE.test(String(d)) || new Date(d) > new Date(Date.now() + 864e5)) throw bad('The date taken must be a date, not in the future.');
    out.taken_on = d;
  }
  for (const [k, n] of [['title', 200], ['body_site', 120], ['region_code', 60]]) {
    if (!partial || b[k] !== undefined) out[k] = b[k] ? String(b[k]).trim().slice(0, n) || null : null;
  }
  if (!partial || b.tooth !== undefined) {
    const t = b.tooth ? String(b.tooth).trim() : '';
    if (t && !TOOTH.test(t)) throw bad('Teeth are FDI numbers such as 36, or a list such as 36, 37.');
    out.tooth = t ? t.split(/\s*,\s*/).join(',') : null;
  }
  return out;
}

router.get('/meta', (req, res) => res.json({ modalities: MODALITIES }));

router.get('/patients/:patientId', async (req, res) => {
  try {
    const tooth = req.query.tooth && /^[1-8][1-8]$/.test(req.query.tooth) ? req.query.tooth : null;
    const { rows } = await req.db.query(
      `SELECT ${COLS} FROM clinical_images i LEFT JOIN users u ON u.id = i.created_by LEFT JOIN users r ON r.id = i.reported_by
        WHERE i.patient_id::text = $1 AND i.voided_at IS NULL
          AND ($2::text IS NULL OR $2 = ANY(string_to_array(i.tooth, ',')))
          AND ($3::text IS NULL OR i.region_code = $3)
        ORDER BY i.taken_on DESC, i.created_at DESC`, [req.params.patientId, tooth, req.query.region || null]);
    res.json(rows.map(label));
  } catch (e) { fail(res, e, 'load images'); }
});

router.post('/patients/:patientId', async (req, res) => {
  try {
    if (!(await req.db.query('SELECT 1 FROM patients WHERE id::text = $1', [req.params.patientId])).rowCount) return res.status(404).json({ error: 'Patient not found' });
    const b = req.body || {};
    const f = fields(b);
    const raw = Buffer.from(String(b.contentBase64 || '').replace(/^data:[^,]*,/, ''), 'base64');
    await require('../services/fileSecurity').screenImage({ db: req.db, bytes: raw, fileName: b.file_name || b.title || 'imaging', actor: req.user });
    const img = sanitizeImage(raw, { maxBytes: IMAGE_MAX });
    const sourceFormat = b.source_format === 'dicom' ? 'dicom' : 'image';
    let meta = null;
    if (sourceFormat === 'dicom' && b.dicom_meta && typeof b.dicom_meta === 'object') {
      meta = {};
      for (const k of DICOM_KEYS) if (b.dicom_meta[k] != null) meta[k] = typeof b.dicom_meta[k] === 'object' ? b.dicom_meta[k] : String(b.dicom_meta[k]).slice(0, 120);
    }
    let spacing = null;
    if (b.pixel_spacing_mm != null && b.pixel_spacing_mm !== '') {
      spacing = Number(b.pixel_spacing_mm);
      if (!(spacing > 0 && spacing < 10)) throw bad('Pixel spacing must be between 0 and 10 mm.');
    }
    const practiceId = req.tenant && req.tenant.practiceId;
    if (practiceId) {
      const full = await require('../services/planAddons').storageRoom(req.app.locals.pool, req.db, practiceId, img.bytes.length);
      if (full) return res.status(402).json({ error: 'StorageLimitReached', message: full });
    }
    const enc = encrypt(img.bytes);
    const { rows: [row] } = await req.db.query(
      `INSERT INTO clinical_images (patient_id, taken_on, modality, title, body_site, tooth, region_code, source_format, dicom_meta, pixel_spacing_mm,
                                    mime_type, width, height, size_bytes, content_ciphertext, content_iv, content_tag, key_version, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id`,
      [req.params.patientId, f.taken_on, f.modality, f.title, f.body_site, f.tooth, f.region_code, sourceFormat, meta ? JSON.stringify(meta) : null, spacing,
        img.mime, img.width || null, img.height || null, img.bytes.length, enc.ciphertext, enc.iv, enc.tag, enc.keyVersion, req.user.id]);
    const { rows: [out] } = await req.db.query(`SELECT ${COLS} FROM clinical_images i LEFT JOIN users u ON u.id = i.created_by LEFT JOIN users r ON r.id = i.reported_by WHERE i.id = $1`, [row.id]);
    res.status(201).json(label(out));
  } catch (e) { fail(res, e, 'save the image'); }
});

router.put('/:id', async (req, res) => {
  try {
    const b = req.body || {};
    const f = fields(b, { partial: true });
    const sets = []; const vals = [req.params.id];
    for (const [k, v] of Object.entries(f)) { vals.push(v); sets.push(`${k} = $${vals.length}`); }
    if (b.report !== undefined) {
      vals.push(b.report ? String(b.report).slice(0, 20000) : null); sets.push(`report = $${vals.length}`);
      vals.push(req.user.id); sets.push(`reported_by = $${vals.length}`, 'reported_at = now()');
    }
    if (!sets.length) return res.status(400).json({ error: 'Nothing to change.' });
    const { rowCount } = await req.db.query(`UPDATE clinical_images SET ${sets.join(', ')}, updated_at = now() WHERE id::text = $1 AND voided_at IS NULL`, vals);
    if (!rowCount) return res.status(404).json({ error: 'Image not found' });
    const { rows: [out] } = await req.db.query(`SELECT ${COLS} FROM clinical_images i LEFT JOIN users u ON u.id = i.created_by LEFT JOIN users r ON r.id = i.reported_by WHERE i.id::text = $1`, [req.params.id]);
    res.json(label(out));
  } catch (e) { fail(res, e, 'update the image'); }
});

router.get('/:id/image', auditPhiRead('clinical_image'), async (req, res) => {
  try {
    const { rows: [p] } = await req.db.query('SELECT mime_type, content_ciphertext, content_iv, content_tag FROM clinical_images WHERE id::text = $1 AND voided_at IS NULL', [req.params.id]);
    if (!p) return res.status(404).json({ error: 'Image not found' });
    const bytes = decryptToBuffer({ ciphertext: p.content_ciphertext, iv: p.content_iv, tag: p.content_tag });
    res.set({ 'Content-Type': p.mime_type, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline' });
    res.send(bytes);
  } catch (e) { fail(res, e, 'load the image'); }
});

router.delete('/:id', async (req, res) => {
  try {
    const { rowCount } = await req.db.query('UPDATE clinical_images SET voided_at = now() WHERE id::text = $1 AND voided_at IS NULL', [req.params.id]);
    if (!rowCount) return res.status(404).json({ error: 'Image not found' });
    res.json({ success: true });
  } catch (e) { fail(res, e, 'remove the image'); }
});

module.exports = router;
