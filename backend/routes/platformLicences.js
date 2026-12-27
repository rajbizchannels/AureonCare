/**
 * Self-hosted licences, in the platform console (Licences tab).
 * Mounted inside routes/platform.js after requirePlatformAdmin. Reading needs any operator;
 * issuing and revoking need the billing role (owner includes it).
 */
const express = require('express');
const lic = require('../services/selfHostedLicence');
const { requireOperatorRole } = require('../middleware/platformAuth');
const { logPlatformAction } = require('../services/platformAudit');

const router = express.Router();
const READ = requireOperatorRole('readonly');
const WRITE = requireOperatorRole('billing');
const by = (req) => ({ id: req.operator.id, label: req.operator.email });
const ip = (req) => req.ip || null;
const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) {
    if (e instanceof lic.LicenceError) return res.status(e.status).json({ error: e.message });
    if (e.code === '42P01') return res.status(503).json({ error: 'Licences are not set up yet: apply migration 158.' });
    console.error('[platform licences]', e.message);
    res.status(500).json({ error: 'Something went wrong with licences.' });
  }
};
const view = (r) => ({
  id: r.id, number: r.licence_number, licensee: r.licensee, contactEmail: r.contact_email, country: r.country,
  maxProviders: r.max_providers, maxLocations: r.max_locations, validFrom: r.valid_from, validUntil: r.valid_until,
  notes: r.notes, tenantId: r.tenant_id, tenantName: r.tenant_name || null, status: r.status,
  revokedAt: r.revoked_at, revokeReason: r.revoke_reason, issuedBy: r.issued_by_label, createdAt: r.created_at,
});

router.get('/', READ, wrap(async (req, res) => res.json((await lic.list(req.app.locals.pool)).map(view))));

router.post('/', WRITE, wrap(async (req, res) => {
  const pool = req.app.locals.pool;
  const row = await lic.issue(pool, req.body || {}, by(req));
  await logPlatformAction(pool, { operatorId: req.operator.id, action: 'licence.issue', targetType: 'licence', targetId: row.id,
    tenantId: row.tenant_id, detail: { number: row.licence_number, licensee: row.licensee, validUntil: row.valid_until, maxProviders: row.max_providers }, ip: ip(req) });
  res.status(201).json({ ...view(row), licenceText: row.licence_text });
}));

// AureonCare Connect: installations relaying WhatsApp and Zoom through the cloud (migration 159).
// What waits for them is sealed to their key, so only counts are shown.
router.get('/connect', READ, wrap(async (req, res) => {
  try { res.json(await require('../services/connectRelay').listRelays(req.app.locals.pool)); }
  catch (e) { if (e.code === '42P01') return res.json([]); throw e; }
}));

router.get('/:id', READ, wrap(async (req, res) => {
  const row = await lic.get(req.app.locals.pool, req.params.id);
  res.json({ ...view(row), licenceText: row.licence_text });
}));

// The licence as a file to email to the practice.
router.get('/:id/download', READ, wrap(async (req, res) => {
  const pool = req.app.locals.pool;
  const row = await lic.get(pool, req.params.id);
  await logPlatformAction(pool, { operatorId: req.operator.id, action: 'licence.download', targetType: 'licence', targetId: row.id, ip: ip(req) });
  res.set('Content-Type', 'text/plain; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="AureonCare-${row.licence_number}.aclicence"`);
  res.set('Cache-Control', 'no-store');
  res.send(row.licence_text);
}));

router.post('/:id/revoke', WRITE, wrap(async (req, res) => {
  const pool = req.app.locals.pool;
  const row = await lic.revoke(pool, req.params.id, req.body && req.body.reason, by(req));
  await logPlatformAction(pool, { operatorId: req.operator.id, action: 'licence.revoke', targetType: 'licence', targetId: row.id,
    detail: { number: row.licence_number, reason: row.revoke_reason }, ip: ip(req) });
  res.json(view(row));
}));

module.exports = router;
