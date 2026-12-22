const express = require('express');
const { authenticate, requireAdmin } = require('../middleware/auth');
const LIST = require('../data/legal/subprocessors.json');

/**
 * /api/legal — the self-serve Data Processing Agreement (frontend/public/dpa.html) and the
 * subprocessor list (frontend/public/subprocessors.html, built from data/legal/subprocessors.json).
 *   GET  /subprocessors     the list (public: anyone may read it)
 *   GET  /dpa               the practice's acceptance history and whether the current version is accepted (admin)
 *   POST /dpa/accept        { entity_name, entity_address, signer_name, signer_title, notice_email, dpa_version } (admin)
 *   GET  /baa               the practice's Business Associate Agreement acceptances (admin; required for US practices)
 *   POST /baa/accept        { entity_name, entity_address, signer_name, signer_title, notice_email, part2_program, confirm, baa_version } (admin)
 */
const router = express.Router();

router.get('/subprocessors', (req, res) => {
  res.set('Cache-Control', 'public, max-age=3600');
  res.json(LIST);
});

// The list as it applies to the signed-in practice (Settings → Data processing). The US-only
// connections (Availity, SSI Group, Surescripts, Labcorp) are listed only for a US practice that has
// set them up; nobody else sends them anything.
const US_VENDORS = [
  { vendor: 'availity', match: /^Availity/ },
  { vendor: 'ssi_group', match: /^The SSI Group/ },
];
const US_NOT_IN_USE = [
  { vendor: 'surescripts', name: 'Surescripts, LLC', service: 'US e-prescribing network: prescriptions sent to pharmacies.', location: 'United States.' },
  { vendor: 'labcorp', name: 'Laboratory Corporation of America (Labcorp)', service: 'US laboratory orders and results.', location: 'United States.' },
];
router.get('/subprocessors/practice', authenticate, requireAdmin, async (req, res) => {
  try {
    const practiceId = practiceOf(req);
    const us = await require('../utils/practiceRegion').usIdentifiersApplyFor(req.app.locals.pool, practiceId);
    let configured = new Set();
    if (us && req.db) {
      try {
        const { rows } = await req.db.query(
          `SELECT vendor_type FROM vendor_integration_settings
            WHERE is_enabled IS TRUE OR client_id IS NOT NULL OR api_key IS NOT NULL OR username IS NOT NULL
               OR (settings IS NOT NULL AND settings::text NOT IN ('{}', 'null'))`);
        configured = new Set(rows.map((r) => r.vendor_type));
      } catch (e) { if (e.code !== '42P01') throw e; }
    }
    const optional = LIST.optional.filter((s) => {
      const v = US_VENDORS.find((x) => x.match.test(s.name));
      return !v || configured.has(v.vendor);
    });
    for (const v of US_NOT_IN_USE) {
      if (configured.has(v.vendor)) optional.push({ name: v.name, service: v.service, location: v.location, when: 'Set up by your practice (Settings → Integrations).' });
    }
    res.json({ ...LIST, optional, us });
  } catch (e) {
    console.error('[legal] practice subprocessors:', e.message);
    res.status(500).json({ error: 'Failed to load the subprocessor list' });
  }
});

const practiceOf = (req) => (req.tenant && req.tenant.practiceId) || (req.user && req.user.practice_id) || null;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const clip = (v, n) => String(v == null ? '' : v).trim().slice(0, n);

router.get('/dpa', authenticate, requireAdmin, async (req, res) => {
  try {
    const practiceId = practiceOf(req);
    if (!practiceId) return res.status(400).json({ error: 'No practice selected.' });
    const { rows } = await req.app.locals.pool.query(
      `SELECT a.id, a.dpa_version, a.subprocessors_version, a.entity_name, a.entity_address, a.signer_name, a.signer_title,
              a.notice_email, a.accepted_at, CONCAT(u.first_name, ' ', u.last_name) AS accepted_by_name
         FROM public.dpa_acceptances a LEFT JOIN public.users u ON u.id = a.accepted_by
        WHERE a.practice_id::text = $1 ORDER BY a.accepted_at DESC LIMIT 20`, [practiceId]);
    res.json({
      dpaVersion: LIST.dpaVersion, dpaEffective: LIST.dpaEffective, subprocessorsVersion: LIST.version,
      current: rows.find((r) => r.dpa_version === LIST.dpaVersion) || null, history: rows,
    });
  } catch (e) {
    if (e.code === '42P01') return res.status(503).json({ error: 'The DPA record is not set up on this server yet (database migration 121).' });
    console.error('[legal] dpa:', e.message); res.status(500).json({ error: 'Failed to load the agreement status' });
  }
});

router.post('/dpa/accept', authenticate, requireAdmin, async (req, res) => {
  try {
    const practiceId = practiceOf(req);
    if (!practiceId) return res.status(400).json({ error: 'No practice selected.' });
    const b = req.body || {};
    if (b.dpa_version !== LIST.dpaVersion) return res.status(409).json({ error: `The agreement has been updated to version ${LIST.dpaVersion}. Reload the page and read it before accepting.` });
    const row = {
      entity_name: clip(b.entity_name, 200), entity_address: clip(b.entity_address, 1000),
      signer_name: clip(b.signer_name, 160), signer_title: clip(b.signer_title, 160) || null, notice_email: clip(b.notice_email, 254),
    };
    if (!row.entity_name || !row.entity_address || !row.signer_name) return res.status(400).json({ error: 'Enter the legal name and address of the practice and the name of the person accepting.' });
    if (!EMAIL.test(row.notice_email)) return res.status(400).json({ error: 'Enter a valid email address for notices about subprocessor changes.' });
    if (b.confirm !== true) return res.status(400).json({ error: 'Confirm that you are authorised to accept the agreement for the practice.' });
    const { rows: [saved] } = await req.app.locals.pool.query(
      `INSERT INTO public.dpa_acceptances (practice_id, dpa_version, subprocessors_version, entity_name, entity_address, signer_name, signer_title,
                                           notice_email, accepted_by, ip_address, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
      [practiceId, LIST.dpaVersion, LIST.version, row.entity_name, row.entity_address, row.signer_name, row.signer_title, row.notice_email,
        req.user.id, clip(req.ip, 64) || null, clip(req.headers['user-agent'], 400) || null]);
    res.status(201).json(saved);
  } catch (e) {
    if (e.code === '42P01') return res.status(503).json({ error: 'The DPA record is not set up on this server yet (database migration 121).' });
    console.error('[legal] accept:', e.message); res.status(500).json({ error: 'Failed to record the acceptance' });
  }
});

// ── Business Associate Agreement (frontend/public/baa.html) ──────────────────────────────────────
const BAA = require('../services/baa');
const migrationMissing = (e, res) => {
  if (e.code === '42P01') { res.status(503).json({ error: 'The BAA record is not set up on this server yet (database migration 139).' }); return true; }
  return false;
};
router.get('/baa', authenticate, requireAdmin, async (req, res) => {
  try {
    const practiceId = practiceOf(req);
    if (!practiceId) return res.status(400).json({ error: 'No practice selected.' });
    res.json(await BAA.status(req.app.locals.pool, practiceId));
  } catch (e) {
    if (migrationMissing(e, res)) return;
    console.error('[legal] baa:', e.message); res.status(500).json({ error: 'Failed to load the agreement status' });
  }
});
router.post('/baa/accept', authenticate, requireAdmin, async (req, res) => {
  try {
    const practiceId = practiceOf(req);
    if (!practiceId) return res.status(400).json({ error: 'No practice selected.' });
    const b = req.body || {};
    if (b.baa_version !== BAA.VERSION) return res.status(409).json({ error: `The agreement has been updated to version ${BAA.VERSION}. Reload the page and read it before accepting.` });
    const row = BAA.validate(b);
    res.status(201).json(await BAA.record(req.app.locals.pool, practiceId, row,
      { userId: req.user.id, ip: req.ip, userAgent: req.headers['user-agent'], source: 'settings' }));
  } catch (e) {
    if (e.statusCode) return res.status(e.statusCode).json({ error: e.message, code: e.code });
    if (migrationMissing(e, res)) return;
    console.error('[legal] baa accept:', e.message); res.status(500).json({ error: 'Failed to record the acceptance' });
  }
});

module.exports = router;
