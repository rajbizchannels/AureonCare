/**
 * Self-hosted installations.
 *
 *   GET  /api/self-hosted              public: is this an installed server? (the web app hides
 *                                      sign-up, plans and other cloud-only pages when it is)
 *   GET  /api/self-hosted/licence      signed-in staff: the licence and where it stands
 *   PUT  /api/self-hosted/licence      practice admin: add or replace the licence
 *   GET  /api/self-hosted/public-key   cloud only: AureonCare's licence public key, which the
 *                                      installer build bundles so installed servers can check
 *                                      licences offline
 */
const express = require('express');
const { authenticate, authorize } = require('../middleware/auth');
const lic = require('../services/selfHostedLicence');

const router = express.Router();

router.get('/', async (req, res) => {
  if (!lic.selfHosted()) return res.json({ selfHosted: false });
  const s = lic.cachedStatus();
  res.json({ selfHosted: true, licenceState: s ? s.state : 'unknown', version: process.env.AC_APP_VERSION || null, oauth: require('../services/nativeOAuth').available(), connect: require('../services/connectClient').publicStatus() });
});

router.get('/public-key', async (req, res) => {
  if (lic.selfHosted()) return res.status(404).json({ error: 'Not available on an installed server.' });
  try {
    res.set('Cache-Control', 'public, max-age=3600');
    res.type('text/plain').send(await lic.publicKeyPem(req.app.locals.pool));
  } catch (e) {
    if (e.code === '42P01') return res.status(503).json({ error: 'Licences are not set up yet (apply migration 158).' });
    console.error('[self-hosted] public key failed:', e.message);
    res.status(500).json({ error: 'Could not read the licence key.' });
  }
});

const onlyInstalled = (req, res, next) => (lic.selfHosted() ? next() : res.status(404).json({ error: 'Only on an installed AureonCare server.' }));

router.get('/licence', onlyInstalled, authenticate, async (req, res) => {
  try {
    const s = await lic.installationStatus(req.app.locals.pool);
    const l = s.licence || null;
    res.json({
      state: s.state, message: s.message, installationId: s.installationId,
      licence: l && { number: l.number, licensee: l.licensee, validFrom: l.validFrom, validUntil: l.validUntil,
        maxProviders: l.maxProviders, maxLocations: l.maxLocations, issuedAt: l.issuedAt },
    });
  } catch (e) {
    console.error('[self-hosted] licence status failed:', e.message);
    res.status(500).json({ error: 'Could not read the licence.' });
  }
});

// Allowed even when the workspace is read-only: adding a licence is how it is unlocked.
router.put('/licence', onlyInstalled, authenticate, authorize('admin'), express.text({ type: '*/*', limit: '20kb' }), async (req, res) => {
  const pool = req.app.locals.pool;
  const text = typeof req.body === 'string' ? req.body : (req.body && req.body.licence) || '';
  try {
    const s = await lic.install(pool, text);
    await pool.query(
      `INSERT INTO control.audit_log (operator_id, action, target_type, target_id, detail)
       VALUES (NULL, 'selfhosted.licence_added', 'licence', $1, $2)`,
      [s.licence ? s.licence.number : null, JSON.stringify({ by: req.user && req.user.id, validUntil: s.licence && s.licence.validUntil })]).catch(() => {});
    res.json({ state: s.state, message: s.message, licence: s.licence && { number: s.licence.number, licensee: s.licence.licensee, validUntil: s.licence.validUntil, maxProviders: s.licence.maxProviders, maxLocations: s.licence.maxLocations } });
  } catch (e) {
    if (e instanceof lic.LicenceError) return res.status(e.status).json({ error: e.message });
    console.error('[self-hosted] licence install failed:', e.message);
    res.status(500).json({ error: 'Could not save the licence.' });
  }
});

// ── AureonCare Connect (services/connectClient.js) ────────────────────────────

const connect = require('../services/connectClient');
const connectFail = (res, e, what) => {
  if (e instanceof connect.ConnectError) return res.status(e.status).json({ error: e.message });
  if (e && e.code === '42703') return res.status(503).json({ error: 'Update this server first (database step 159 is missing).' });
  console.error(`[connect] ${what}:`, e.message);
  return res.status(500).json({ error: `Could not ${what}.` });
};
const connectAdmin = [onlyInstalled, authenticate, authorize('admin')];

router.get('/connect', connectAdmin, async (req, res) => {
  try { res.json(await connect.status(req.app.locals.pool)); } catch (e) { connectFail(res, e, 'read AureonCare Connect'); }
});

router.post('/connect/enable', connectAdmin, async (req, res) => {
  const b = req.body || {};
  if (b.accept !== true) return res.status(400).json({ error: 'Read and accept how AureonCare Connect handles your messages first.' });
  try {
    const who = req.user && [req.user.first_name, req.user.last_name].filter(Boolean).join(' ');
    const s = await connect.enable(req.app.locals.pool, { services: b.services, acceptedBy: `${who || 'Administrator'} <${(req.user && req.user.email) || req.user.id}>` });
    await req.app.locals.pool.query(
      `INSERT INTO control.audit_log (operator_id, action, target_type, target_id, detail) VALUES (NULL, 'selfhosted.connect_on', 'connect', NULL, $1)`,
      [JSON.stringify({ by: req.user && req.user.id, services: s.services })]).catch(() => {});
    res.json(s);
  } catch (e) { connectFail(res, e, 'switch AureonCare Connect on'); }
});

router.put('/connect/services', connectAdmin, async (req, res) => {
  try { res.json(await connect.setServices(req.app.locals.pool, (req.body || {}).services)); } catch (e) { connectFail(res, e, 'save the services'); }
});

router.post('/connect/disable', connectAdmin, async (req, res) => {
  try {
    const s = await connect.disable(req.app.locals.pool);
    await req.app.locals.pool.query(
      `INSERT INTO control.audit_log (operator_id, action, target_type, target_id, detail) VALUES (NULL, 'selfhosted.connect_off', 'connect', NULL, $1)`,
      [JSON.stringify({ by: req.user && req.user.id })]).catch(() => {});
    res.json(s);
  } catch (e) { connectFail(res, e, 'switch AureonCare Connect off'); }
});

router.post('/connect/session', connectAdmin, async (req, res) => {
  try { res.json(await connect.startSession(req.app.locals.pool, String((req.body || {}).kind || ''))); } catch (e) { connectFail(res, e, 'start the connection'); }
});

module.exports = router;
