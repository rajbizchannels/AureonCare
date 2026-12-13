// /api/eligibility — real-time insurance eligibility checks (X12 270/271 through the practice's
// clearinghouse connection).
//
//   POST /check            { patientId, payerId?, serviceDate?, serviceType?, appointmentId?, claimId? }
//                          → 200 { check } | 422 { error, missing[] } | 409 (no clearinghouse) | 404
//   GET  /?patientId=      the patient's checks, newest first
//   GET  /latest?patientId=&payerId=&serviceDate=   the check that applies to a visit or claim
//   GET  /service-types    the X12 service type codes offered
//   GET  /batch?date=      the day's appointments with their latest check, and the last run for that day
//   POST /batch            { date? } check that day's insured patients now (default: tomorrow); skips fresh results
//
// Staff who book, see or bill patients may run them: admin, front desk, billing, clinicians.

const express = require('express');
const { authenticate, authorize } = require('../middleware/auth');
const { auditPhiRead } = require('../middleware/phiAccessLog');
const E = require('../services/eligibility');

const router = express.Router();
router.use(authenticate);
router.use(require('../middleware/planEnforcement').enforceActiveBilling);
const staff = authorize('admin', 'receptionist', 'billing_manager', 'doctor', 'provider', 'nurse', 'staff');
const dbOf = (req) => req.db || req.app.locals.pool;

router.get('/service-types', staff, (req, res) => {
  res.json(Object.entries(E.SERVICE_TYPES).map(([code, name]) => ({ code, name })));
});

router.post('/check', staff, async (req, res) => {
  try {
    const out = await E.runCheck(req, req.body || {});
    if (out.status !== 200) return res.status(out.status).json({ error: out.error, missing: out.missing });
    res.status(200).json({ check: out.check });
  } catch (err) {
    console.error('Eligibility check failed:', err);
    res.status(500).json({ error: 'The eligibility check could not be completed.' });
  }
});

router.get('/latest', staff, auditPhiRead('eligibility', (req) => req.query.patientId), async (req, res) => {
  try {
    if (!req.query.patientId) return res.status(400).json({ error: 'patientId is required.' });
    const practiceId = (req.tenant && req.tenant.practiceId) || (req.user && req.user.practiceId);
    // applicable:false tells the screens to hide eligibility for a practice outside the US.
    if (!(await E.usIdentifiersApplyFor(dbOf(req), practiceId))) return res.json({ check: null, applicable: false });
    res.json({ applicable: true, check: await E.latestFor(dbOf(req), req.query.patientId, {
      payerId: req.query.payerId || null, serviceDate: req.query.serviceDate || null,
    }) });
  } catch (err) {
    console.error('Error reading eligibility:', err);
    res.status(500).json({ error: 'Could not read eligibility checks.' });
  }
});

router.get('/', staff, auditPhiRead('eligibility', (req) => req.query.patientId), async (req, res) => {
  try {
    if (!req.query.patientId) return res.status(400).json({ error: 'patientId is required.' });
    res.json(await E.history(dbOf(req), req.query.patientId));
  } catch (err) {
    console.error('Error reading eligibility history:', err);
    res.status(500).json({ error: 'Could not read eligibility checks.' });
  }
});

const B = require('../services/eligibility/batch');
const dayOr = (v, fallback) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : fallback);
async function practiceTomorrow(req) {
  const pid = (req.tenant && req.tenant.practiceId) || (req.user && req.user.practiceId);
  const { rows: [p] } = await req.app.locals.pool.query('SELECT timezone FROM public.practices WHERE id::text = $1::text', [pid]).catch(() => ({ rows: [] }));
  return B.tomorrowIn(p && p.timezone);
}

router.get('/batch', staff, async (req, res) => {
  try {
    const date = dayOr(req.query.date, await practiceTomorrow(req));
    const practiceId = (req.tenant && req.tenant.practiceId) || (req.user && req.user.practiceId);
    const applicable = await E.usIdentifiersApplyFor(dbOf(req), practiceId);
    if (!applicable) return res.json({ date, applicable: false, run: null, appointments: [] });
    const ch = (await require('../services/vendorIntegrations').vendorsFor(req)).clearinghouse();
    const run = await B.latestRun(dbOf(req), date); // one after the other: the tenant handle pins one connection
    const rows = await B.listForDate(dbOf(req), date);
    res.json({ date, applicable: true, clearinghouse: ch && ch.capabilities.eligibility ? ch.name : null, run, appointments: rows });
  } catch (e) {
    console.error('[eligibility] batch list failed:', e.code, e.message);
    if (e.code === '42P01') return res.status(503).json({ error: 'Overnight eligibility checks need migration 144.' });
    res.status(500).json({ error: 'Could not load the eligibility list.' });
  }
});

router.post('/batch', authorize('admin', 'receptionist', 'billing_manager', 'staff'), async (req, res) => {
  try {
    const date = dayOr(req.body && req.body.date, await practiceTomorrow(req));
    const r = await B.runBatch(
      { db: dbOf(req), pool: req.app.locals.pool, practiceId: req.tenant && req.tenant.practiceId, schemaName: req.tenant && req.tenant.schemaName },
      { serviceDate: date, trigger: 'manual', runBy: req.user && req.user.id, deadline: Date.now() + 50000 });
    if (r.skipped === 'not_us') return res.status(422).json({ error: 'Insurance eligibility checks (X12 270/271) are for US payers; they are not available for this practice.' });
    if (r.skipped === 'no_clearinghouse') return res.status(409).json({ error: 'Eligibility checks need your clearinghouse connection (Optum or Availity). An admin can switch it on under Settings → Integrations → Clearinghouse.' });
    res.json({ date, run: r.run, totals: r.totals, error: r.error || null });
  } catch (e) {
    if (e.code === '42P01') return res.status(503).json({ error: 'Overnight eligibility checks need migration 144.' });
    console.error('[eligibility] batch run failed:', e.message);
    res.status(500).json({ error: 'The eligibility run failed.' });
  }
});

module.exports = router;
