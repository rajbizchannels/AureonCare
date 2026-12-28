// /api/internal/cron — scheduled jobs. Called by Vercel Cron (vercel.json "crons"), which sends
// `Authorization: Bearer <CRON_SECRET>` when the CRON_SECRET environment variable is set; any
// other scheduler (GitHub Actions, Supabase pg_cron, an uptime monitor) can send the same header.
// Without CRON_SECRET the jobs refuse to run, so nobody can trigger them from outside.
//
//   GET /reminders     appointment reminders and daily summaries (services/appointmentReminders.js)
//   GET /memberships   membership renewals for invoice-billed memberships (services/memberships.js)
//   GET /recalls       recall reminders that have fallen due (services/recalls.js)
//   GET /eligibility  next-day insurance eligibility checks (services/eligibility/batch.js; also run by /reminders)
//   GET /era           fetch new 835s from each practice's clearinghouse and post them (services/era; also run by /reminders)
//   GET /claim-status  ask payers about submitted claims still open (services/claimStatus; also run by /memberships)
//   GET /autopay       automatic card payments for due invoices (services/autopay.js; also run by /memberships)
//   (/memberships also applies scheduled plan changes — services/planSwitch.js)
//   GET /archive       each practice's archive rules that have fallen due (services/archiveScheduler.js; also run by /memberships)
//   (/reminders also emails prescribers about overdue medication monitoring — services/medMonitoring.js)

const express = require('express');
const crypto = require('crypto');

const router = express.Router();

function cronAuth(req, res, next) {
  const secret = process.env.CRON_SECRET || process.env.AC_CRON_S || '';
  if (secret.length < 16) return res.status(503).json({ error: 'Scheduled jobs are not configured (set CRON_SECRET, 16+ characters).' });
  const given = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const a = Buffer.from(given); const b = Buffer.from(secret);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'Unauthorized' });
  return next();
}

router.get('/reminders', cronAuth, async (req, res) => {
  const started = Date.now();
  try {
    const out = await require('../services/appointmentReminders').runReminders(req.app.locals.pool);
    // Recall reminders ride on this daily job (Vercel's Hobby plan allows two crons); /recalls runs them alone.
    try { out.recalls = await require('../services/recalls').runReminders(req.app.locals.pool); } catch (e) { console.error('[cron] recalls failed:', e.message); }
    // Seal any integration secret still stored in plain text (idempotent; nothing to do once all are sealed).
    try { out.sealedSecrets = (await require('../services/sealIntegrationSecrets').sealAll(req.app.locals.pool)).rows; } catch (e) { console.error('[cron] sealing secrets failed:', e.message); }
    // Next-day eligibility checks (US practices with a clearinghouse); /eligibility runs them alone.
    try { out.eligibility = await require('../services/eligibility/batch').runAll(req.app.locals.pool, { budgetMs: 40000 }); } catch (e) { console.error('[cron] eligibility failed:', e.message); }
    // New ERAs (835s) from each practice's clearinghouse mailbox, posted as payments; /era runs it alone.
    try { out.era = await require('../services/era').runAll(req.app.locals.pool, { budgetMs: 25000 }); } catch (e) { console.error('[cron] ERA fetch failed:', e.message); }
    // Known-malware fingerprint list, on each practice's own schedule, and the check of stored files against new entries.
    try { out.fileSecurity = await require('../services/fileSecurity/fingerprints').runAll(req.app.locals.pool, { budgetMs: 15000 }); } catch (e) { console.error('[cron] file security failed:', e.message); }
    // AureonCare's WhatsApp messages in each connected practice's own account: create any missing.
    try { out.whatsappTemplates = await require('../services/practiceWhatsApp').syncAllPractices(req.app.locals.pool); } catch (e) { console.error('[cron] WhatsApp template sync failed:', e.message); }
    // Webhook deliveries still waiting for a retry; /webhooks runs them alone (as often as an outside scheduler likes).
    try { out.webhooks = await require('../services/webhooks').runDue(req.app.locals.pool, { limit: 500 }); } catch (e) { console.error('[cron] webhooks failed:', e.message); }
    // So do medication-monitoring notices to prescribers (overdue checks, red results).
    try { out.medMonitoring = await require('../services/medMonitoring').runReminders(req.app.locals.pool); } catch (e) { console.error('[cron] med monitoring failed:', e.message); }
    console.log('[cron] reminders:', JSON.stringify(out), `${Date.now() - started} ms`);
    res.json({ ok: true, ...out, ms: Date.now() - started });
  } catch (e) {
    console.error('[cron] reminders failed:', e);
    res.status(500).json({ error: 'The reminder job failed.' });
  }
});

router.get('/webhooks', cronAuth, async (req, res) => {
  try { res.json({ ok: true, webhooks: await require('../services/webhooks').runDue(req.app.locals.pool, { limit: 500 }) }); }
  catch (e) { console.error('[cron] webhooks failed:', e.message); res.status(500).json({ ok: false, error: e.message }); }
});

router.get('/memberships', cronAuth, async (req, res) => {
  const started = Date.now();
  try {
    const out = await require('../services/memberships').runBilling(req.app.locals.pool);
    // Autopay rides on this daily job (Vercel's Hobby plan allows two crons); /autopay runs it alone.
    try { out.autopay = await require('../services/autopay').runAutopay(req.app.locals.pool); } catch (e) { console.error('[cron] autopay failed:', e.message); }
    // Claim status for submitted claims still open (US practices with a clearinghouse); /claim-status runs it alone.
    try { out.claimStatus = await require('../services/claimStatus').runAll(req.app.locals.pool, { budgetMs: 35000 }); } catch (e) { console.error('[cron] claim status failed:', e.message); }
    // Plan downgrades practices scheduled for the start of their next billing period.
    try { out.planChanges = await require('../services/planSwitch').applyDue(req.app.locals.pool); } catch (e) { console.error('[cron] plan changes failed:', e.message); }
    // AureonCare's books: post new Stripe/billing events, then (if switched on in the console)
    // invoice the practices AureonCare bills itself for the current month. Runs after the plan
    // switches above so the right plan is billed.
    try {
      const L = require('../services/platformLedger');
      out.ledger = await L.syncBillingEvents();
      if ((await L.settings()).auto_invoice) {
        const run = await L.runSubscriptionInvoicing({ dryRun: false, by: { label: 'Monthly invoicing' } });
        out.ledger.invoiced = run.results.filter((r) => r.invoiceId).length;
      }
      // Payment reminders before and after the due date (switched in the ledger settings).
      out.ledger.reminders = await require('../services/platformBillingEmails').runReminders();
    } catch (e) { console.error('[cron] ledger failed:', e.message); }
    // Archive rules that have fallen due, each into its own practice's archive; /archive runs them alone.
    try { out.archive = await require('../services/archiveScheduler').runAll(req.app.locals.pool, { budgetMs: 20000 }); } catch (e) { console.error('[cron] archive rules failed:', e.message); }
    console.log('[cron] memberships:', JSON.stringify(out), `${Date.now() - started} ms`);
    res.json({ ok: true, ...out, ms: Date.now() - started });
  } catch (e) {
    console.error('[cron] memberships failed:', e);
    res.status(500).json({ error: 'The membership billing job failed.' });
  }
});

router.get('/archive', cronAuth, async (req, res) => {
  try { res.json({ ok: true, archive: await require('../services/archiveScheduler').runAll(req.app.locals.pool, { budgetMs: 50000 }) }); }
  catch (e) { console.error('[cron] archive rules failed:', e.message); res.status(500).json({ ok: false, error: e.message }); }
});

router.get('/autopay', cronAuth, async (req, res) => {
  const started = Date.now();
  try {
    const out = await require('../services/autopay').runAutopay(req.app.locals.pool);
    console.log('[cron] autopay:', JSON.stringify(out), `${Date.now() - started} ms`);
    res.json({ ok: true, ...out, ms: Date.now() - started });
  } catch (e) {
    console.error('[cron] autopay failed:', e);
    res.status(500).json({ error: 'The autopay job failed.' });
  }
});

router.get('/eligibility', cronAuth, async (req, res) => {
  const started = Date.now();
  try {
    const out = await require('../services/eligibility/batch').runAll(req.app.locals.pool);
    console.log('[cron] eligibility:', JSON.stringify(out), `${Date.now() - started} ms`);
    res.json({ ok: true, ...out, ms: Date.now() - started });
  } catch (e) {
    console.error('[cron] eligibility failed:', e);
    res.status(500).json({ error: 'The eligibility job failed.' });
  }
});

router.get('/claim-status', cronAuth, async (req, res) => {
  const started = Date.now();
  try {
    const out = await require('../services/claimStatus').runAll(req.app.locals.pool);
    console.log('[cron] claim status:', JSON.stringify(out), `${Date.now() - started} ms`);
    res.json({ ok: true, ...out, ms: Date.now() - started });
  } catch (e) {
    console.error('[cron] claim status failed:', e);
    res.status(500).json({ error: 'The claim status job failed.' });
  }
});

router.get('/era', cronAuth, async (req, res) => {
  const started = Date.now();
  try {
    const out = await require('../services/era').runAll(req.app.locals.pool, { budgetMs: 50000 });
    console.log('[cron] ERA fetch:', JSON.stringify(out), `${Date.now() - started} ms`);
    res.json({ ok: true, ...out, ms: Date.now() - started });
  } catch (e) {
    console.error('[cron] ERA fetch failed:', e);
    res.status(500).json({ error: 'The ERA fetch job failed.' });
  }
});

router.get('/file-security', cronAuth, async (req, res) => {
  const started = Date.now();
  try {
    const out = await require('../services/fileSecurity/fingerprints').runAll(req.app.locals.pool, { budgetMs: 50000 });
    console.log('[cron] file security:', JSON.stringify(out), `${Date.now() - started} ms`);
    res.json({ ok: true, ...out, ms: Date.now() - started });
  } catch (e) {
    console.error('[cron] file security failed:', e);
    res.status(500).json({ error: 'The file security job failed.' });
  }
});

router.get('/recalls', cronAuth, async (req, res) => {
  const started = Date.now();
  try {
    const out = await require('../services/recalls').runReminders(req.app.locals.pool);
    console.log('[cron] recalls:', JSON.stringify(out), `${Date.now() - started} ms`);
    res.json({ ok: true, ...out, ms: Date.now() - started });
  } catch (e) {
    console.error('[cron] recalls failed:', e);
    res.status(500).json({ error: 'The recall reminder job failed.' });
  }
});

module.exports = router;
