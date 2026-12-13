const express = require('express');
const { authenticate, authorize } = require('../middleware/auth');
const { requireModulePermission } = require('../middleware/modulePermissions');
const E = require('../services/euErx');

/**
 * /api/eu-erx — European e-prescribing (Germany, France, Italy, Spain, Portugal, Sweden, and a
 * generic FHIR gateway for other EU/EEA countries). Not offered to practices outside Europe.
 *   GET  /status                    { available, country, enabled, network, ... } for the prescribing screen
 *   GET  /connectors                (admin) every country's fields, requirements and setup steps
 *   GET  /config                    (admin) the saved settings; secrets only as set / not set
 *   PUT  /config                    (admin) { connector, environment, enabled, values }
 *   POST /test                      (admin) check the connection
 *   POST /prescriptions/:id/send    { patientNationalId?, prescriberId? } send to the national service
 *   GET  /prescriptions/:id         the network reference and the patient's access code
 */
const router = express.Router();
router.use(authenticate);
router.use((req, res, next) => (req.user && req.user.role === 'patient' ? res.status(403).json({ error: 'Not available' }) : next()));
router.use(require('../middleware/planEnforcement').enforceActiveBilling);
const admin = authorize('admin');

const fail = (res, e, what) => (e.statusCode ? res.status(e.statusCode).json({ error: e.message, ...(e.code ? { code: e.code } : {}), ...(e.label ? { label: e.label, example: e.example } : {}), ...(e.problems ? { problems: e.problems } : {}) })
  : e.code === '42703' ? res.status(503).json({ error: 'E-prescribing (Europe) is not set up on this server yet (database migration 141).' })
    : e.code === '22P02' ? res.status(400).json({ error: 'Invalid id.' })
      : (console.error(`[eu-erx] ${what}:`, e.message), res.status(500).json({ error: `Failed to ${what}` })));

/** Europe only: a practice elsewhere gets 403 on everything but /status. */
async function europeOnly(req, res, next) {
  req.practiceCountry = await E.practiceCountry(req.db);
  if (!E.EUROPE.has(req.practiceCountry)) return res.status(403).json({ error: 'E-prescribing (Europe) is only for practices in the EU, EEA, Switzerland or the UK (England).', code: 'not_europe' });
  return next();
}

router.get('/status', async (req, res) => {
  try {
    const country = await E.practiceCountry(req.db);
    if (!E.EUROPE.has(country)) return res.json({ available: false, country });
    const cfg = await E.loadConfig(req.db);
    const c = cfg ? cfg.connector : E.CONNECTORS[E.defaultFor(country)];
    return res.json({
      available: true, country, connector: c.country, network: c.network, enabled: !!(cfg && cfg.enabled),
      environment: cfg ? (cfg.sandbox ? 'sandbox' : 'production') : null,
      simulated: !!(cfg && cfg.sandbox && !cfg.values.endpoint),
      patientId: c.patientId, prescriberId: c.prescriberId,
    });
  } catch (e) { return fail(res, e, 'load e-prescribing status'); }
});

router.get('/connectors', admin, europeOnly, (req, res) => res.json({
  country: req.practiceCountry, suggested: E.defaultFor(req.practiceCountry),
  connectors: Object.values(E.CONNECTORS).map((c) => ({
    country: c.country, countryName: c.countryName, network: c.network, operator: c.operator,
    fields: c.fields.map(({ column, ...f }) => f), requirements: c.requirements, steps: c.steps,
    patientId: c.patientId, prescriberId: c.prescriberId, productCode: c.productCode.label,
  })),
}));

router.get('/config', admin, europeOnly, async (req, res) => {
  try { res.json(E.publicView(await E.loadConfig(req.db))); } catch (e) { fail(res, e, 'load the settings'); }
});

router.put('/config', admin, europeOnly, async (req, res) => {
  try { res.json(await E.saveConfig(req.db, req.body || {})); } catch (e) { fail(res, e, 'save the settings'); }
});

router.post('/test', admin, europeOnly, async (req, res) => {
  try { res.json(await E.testConnection(req.db)); } catch (e) { fail(res, e, 'test the connection'); }
});

router.post('/prescriptions/:id/send', europeOnly, requireModulePermission('clinical', 'prescriptions', 'create'), async (req, res) => {
  try {
    const { rows: [rx] } = await req.db.query('SELECT id, patient_id, medication_name, diagnosis_id, diagnosis_code FROM prescriptions WHERE id = $1', [req.params.id]);
    if (!rx) return res.status(404).json({ error: 'Prescription not found.' });
    const P2 = require('../services/part2');
    try {
      await P2.authorizeDisclosure(req, { patientId: rx.patient_id, purpose: 'treatment', recipient: 'Pharmacy (European e-prescription)', description: `Prescription for ${rx.medication_name || 'a medication'}`,
        scope: { entries: [{ table: 'prescriptions', id: rx.id }, ...(rx.diagnosis_id ? [{ table: 'diagnosis', id: rx.diagnosis_id }] : [])], diagnosisCodes: rx.diagnosis_code ? [rx.diagnosis_code] : [] } });
    } catch (e) { if (P2.respondPart2(res, e)) return undefined; throw e; }
    return res.json(await E.send(req, req.params.id, req.body || {}));
  } catch (e) { return fail(res, e, 'send the e-prescription'); }
});

router.get('/prescriptions/:id', europeOnly, requireModulePermission('clinical', 'prescriptions', 'view'), async (req, res) => {
  try { res.json(await E.status(req.db, req.params.id)); } catch (e) { fail(res, e, 'load the e-prescription'); }
});

module.exports = router;
