/**
 * /api/platform/ledger — AureonCare's own books (services/platformLedger.js).
 *
 * Mounted inside routes/platform.js after requirePlatformAdmin, so every route has an
 * authenticated operator (and the console's CSRF check). Reading needs any operator role;
 * changing the books needs 'billing'; reopening a closed month needs 'owner'. Every change
 * is written to the platform audit log.
 */
const express = require('express');
const L = require('../services/platformLedger');
const { requireOperatorRole } = require('../middleware/platformAuth');
const { logPlatformAction } = require('../services/platformAudit');

const router = express.Router();
const clientIp = (req) => req.ip || null;
const by = (req) => ({ id: req.operator.id, label: req.operator.email });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const READ = requireOperatorRole('readonly');
const WRITE = requireOperatorRole('billing');

const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (e) {
    if (e instanceof L.LedgerError || e.statusCode) return res.status(e.statusCode || 400).json({ error: e.message });
    console.error('[platform ledger]', e.message);
    res.status(500).json({ error: 'The ledger could not complete that request.' });
  }
};
const audit = (req, action, targetType, targetId, tenantId, detail) => logPlatformAction(req.app.locals.pool, {
  operatorId: req.operator.id, action: `ledger.${action}`, targetType, targetId: targetId ? String(targetId) : null,
  tenantId: tenantId || null, detail: detail || null, ip: clientIp(req),
}).catch(() => {});
const idParam = (req, res, next) => (UUID.test(req.params.id) ? next() : res.status(400).json({ error: 'Invalid id.' }));
const html = (res, body) => {
  res.set('Content-Type', 'text/html; charset=utf-8');
  res.set('Cache-Control', 'no-store');
  res.send(body);
};

// Bring Stripe and billing events into the books before reading them, so the console is never behind.
const synced = (fn) => wrap(async (req, res) => { await L.syncBillingEvents(); return fn(req, res); });

// ── overview and reports ──────────────────────────────────────────────────────────────────
router.get('/currencies', READ, wrap(async (req, res) => res.json(await L.currencies())));
router.get('/overview', READ, synced(async (req, res) => res.json(await L.overview({ currency: req.query.currency || 'usd' }))));
router.get('/reports/trial-balance', READ, synced(async (req, res) => res.json(await L.trialBalance({ asOf: req.query.asOf, currency: req.query.currency || 'usd' }))));
router.get('/reports/profit-and-loss', READ, synced(async (req, res) => res.json(await L.profitAndLoss({ from: req.query.from, to: req.query.to, currency: req.query.currency || 'usd' }))));
router.get('/reports/balance-sheet', READ, synced(async (req, res) => res.json(await L.balanceSheet({ asOf: req.query.asOf, currency: req.query.currency || 'usd' }))));
router.get('/reports/account/:code', READ, synced(async (req, res) => res.json(await L.accountLedger({
  code: req.params.code, from: req.query.from, to: req.query.to, currency: req.query.currency || 'usd',
  tenantId: UUID.test(req.query.tenantId || '') ? req.query.tenantId : null }))));
router.get('/reports/receivables', READ, synced(async (req, res) => res.json(await L.receivables({ asOf: req.query.asOf, currency: req.query.currency || 'usd' }))));
router.get('/export.csv', READ, synced(async (req, res) => {
  const csv = await L.exportJournalCsv({ from: req.query.from, to: req.query.to, currency: req.query.currency });
  await audit(req, 'export', 'ledger', null, null, { from: req.query.from || null, to: req.query.to || null });
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="aureoncare-journal-${req.query.from || 'all'}-${req.query.to || 'now'}.csv"`);
  res.send(csv);
}));
router.post('/sync', WRITE, wrap(async (req, res) => res.json(await L.syncBillingEvents())));

// ── journal ───────────────────────────────────────────────────────────────────────────────
router.get('/journal', READ, synced(async (req, res) => res.json(await L.journal({
  from: req.query.from, to: req.query.to, source: req.query.source, account: req.query.account, q: req.query.q,
  tenantId: UUID.test(req.query.tenantId || '') ? req.query.tenantId : null, limit: req.query.limit, offset: req.query.offset }))));
router.get('/journal/:id', READ, idParam, wrap(async (req, res) => res.json(await L.entry(req.params.id))));
router.post('/journal', WRITE, wrap(async (req, res) => {
  const b = req.body || {};
  const e = await L.postManual({ date: b.date, currency: b.currency, memo: b.memo, lines: b.lines, by: by(req) });
  await audit(req, 'journal.posted', 'journal_entry', e.id, null, { number: e.entry_number, memo: e.memo });
  res.status(201).json(e);
}));
router.post('/journal/:id/reverse', WRITE, idParam, wrap(async (req, res) => {
  const e = await L.reverse(req.params.id, { date: (req.body || {}).date, reason: (req.body || {}).reason, by: by(req) });
  await audit(req, 'journal.reversed', 'journal_entry', req.params.id, e.tenant_id, { reversal: e.entry_number, reason: (req.body || {}).reason });
  res.status(201).json(e);
}));

// ── chart of accounts ─────────────────────────────────────────────────────────────────────
router.get('/accounts', READ, wrap(async (req, res) => res.json(await L.accounts())));
router.post('/accounts', WRITE, wrap(async (req, res) => {
  const a = await L.createAccount(req.body || {});
  await audit(req, 'account.created', 'gl_account', a.code, null, { name: a.name, type: a.type });
  res.status(201).json(a);
}));
router.put('/accounts/:code', WRITE, wrap(async (req, res) => {
  const a = await L.updateAccount(req.params.code, req.body || {});
  await audit(req, 'account.updated', 'gl_account', a.code, null, req.body || {});
  res.json(a);
}));

// ── periods ───────────────────────────────────────────────────────────────────────────────
router.get('/periods', READ, wrap(async (req, res) => res.json(await L.periods())));
router.post('/periods/:period/close', WRITE, synced(async (req, res) => {
  const out = await L.closePeriod(req.params.period, by(req));
  await audit(req, 'period.closed', 'gl_period', req.params.period, null, null);
  res.json(out);
}));
router.post('/periods/:period/reopen', requireOperatorRole('owner'), wrap(async (req, res) => {
  const out = await L.reopenPeriod(req.params.period, (req.body || {}).reason, by(req));
  await audit(req, 'period.reopened', 'gl_period', req.params.period, null, { reason: (req.body || {}).reason });
  res.json(out);
}));

// ── settings and practice billing details ─────────────────────────────────────────────────
const TEXTS = require('../services/invoiceTexts');
const withDefaults = (s) => ({ ...s, text_defaults: TEXTS.DEFAULTS, text_placeholders: TEXTS.PLACEHOLDERS });
router.get('/settings', READ, wrap(async (req, res) => res.json(withDefaults(await L.settings()))));
router.put('/settings', WRITE, wrap(async (req, res) => {
  const s = await L.updateSettings(req.body || {}, by(req));
  await audit(req, 'settings.updated', 'ledger', null, null, Object.keys(req.body || {}));
  res.json(withDefaults(s));
}));
router.get('/practices/:id/billing', READ, idParam, wrap(async (req, res) => res.json(await L.billingProfile(req.params.id))));
router.put('/practices/:id/billing', WRITE, idParam, wrap(async (req, res) => {
  const p = await L.updateBillingProfile(req.params.id, req.body || {}, by(req));
  await audit(req, 'practice_billing.updated', 'tenant', req.params.id, req.params.id, Object.keys(req.body || {}));
  res.json(p);
}));
router.get('/practices/:id/statement', READ, idParam, synced(async (req, res) => res.json(await L.statement({
  tenantId: req.params.id, from: req.query.from, to: req.query.to, currency: req.query.currency || 'usd' }))));
router.get('/practices/:id/statement.html', READ, idParam, synced(async (req, res) => html(res, await L.statementHtml({
  tenantId: req.params.id, from: req.query.from, to: req.query.to, currency: req.query.currency || 'usd' }))));

// ── invoices ──────────────────────────────────────────────────────────────────────────────
router.get('/invoices', READ, wrap(async (req, res) => res.json(await L.invoices({
  tenantId: UUID.test(req.query.tenantId || '') ? req.query.tenantId : null, status: req.query.status,
  from: req.query.from, to: req.query.to, limit: req.query.limit, offset: req.query.offset }))));
router.get('/invoices/:id', READ, idParam, wrap(async (req, res) => res.json(await L.invoice(req.params.id))));
router.get('/invoices/:id/print', READ, idParam, wrap(async (req, res) => html(res, await L.invoiceHtml(req.params.id))));
router.post('/invoices', WRITE, wrap(async (req, res) => {
  const b = req.body || {};
  if (!UUID.test(b.tenantId || '')) return res.status(400).json({ error: 'Choose a practice.' });
  const i = await L.createInvoice({ tenantId: b.tenantId, issueDate: b.issueDate, dueDate: b.dueDate, currency: b.currency,
    lines: b.lines, taxRate: b.taxRate, notes: b.notes, email: b.sendEmail !== false, by: by(req) });
  await audit(req, 'invoice.issued', 'platform_invoice', i.id, i.tenant_id, { number: i.invoice_number, total: Number(i.total_minor) / 100, currency: i.currency });
  res.status(201).json(i);
}));
router.post('/invoices/run', WRITE, wrap(async (req, res) => {
  const b = req.body || {};
  const out = await L.runSubscriptionInvoicing({ period: b.period, dryRun: b.dryRun !== false, by: by(req),
    tenantIds: Array.isArray(b.tenantIds) ? b.tenantIds.filter((x) => UUID.test(x)) : null });
  if (!out.dryRun) {
    await audit(req, 'invoices.run', 'ledger', out.period, null,
      { issued: out.results.filter((r) => r.invoiceId).map((r) => r.invoiceNumber) });
  }
  res.json(out);
}));
router.post('/invoices/:id/void', WRITE, idParam, wrap(async (req, res) => {
  const i = await L.voidInvoice(req.params.id, (req.body || {}).reason, by(req));
  await audit(req, 'invoice.voided', 'platform_invoice', i.id, i.tenant_id, { number: i.invoice_number, reason: (req.body || {}).reason });
  res.json(i);
}));
router.post('/invoices/:id/write-off', WRITE, idParam, wrap(async (req, res) => {
  const i = await L.writeOffInvoice(req.params.id, (req.body || {}).reason, by(req));
  await audit(req, 'invoice.written_off', 'platform_invoice', i.id, i.tenant_id, { number: i.invoice_number, amount: Number(i.written_off_minor) / 100, reason: (req.body || {}).reason });
  res.json(i);
}));

// ── e-invoices (XRechnung) and billing emails ─────────────────────────────────────────────
const BE = () => require('../services/platformBillingEmails');
const file = (res, name, type, body) => {
  res.set('Content-Type', type);
  res.set('Content-Disposition', `attachment; filename="${String(name).replace(/[^A-Za-z0-9._-]/g, '_')}"`);
  res.set('Cache-Control', 'no-store');
  res.send(body);
};
router.get('/invoices/:id/xrechnung.xml', READ, idParam, wrap(async (req, res) => {
  const i = await L.invoice(req.params.id);
  file(res, `${i.invoice_number}.xml`, 'application/xml; charset=utf-8', await BE().invoiceXml(req.params.id));
}));
router.get('/invoices/:id/pdf', READ, idParam, wrap(async (req, res) => {
  const i = await L.invoice(req.params.id);
  file(res, `${i.invoice_number}.pdf`, 'application/pdf', await BE().invoicePdf(req.params.id));
}));
router.post('/invoices/:id/email', WRITE, idParam, wrap(async (req, res) => {
  const r = await BE().sendInvoice(req.params.id, { stage: 'resend', by: by(req) });
  await audit(req, 'invoice.emailed', 'platform_invoice', req.params.id, null, { status: r.status, to: r.recipient });
  res.status(r.status === 'sent' ? 200 : 409).json({ ...r, error: r.status === 'sent' ? undefined : (r.detail || 'Not sent.') });
}));
router.get('/credit-notes/:id/xrechnung.xml', READ, idParam, wrap(async (req, res) => {
  const c = await L.creditNote(req.params.id);
  file(res, `${c.credit_note_number}.xml`, 'application/xml; charset=utf-8', await BE().creditNoteXml(req.params.id));
}));
router.get('/credit-notes/:id/pdf', READ, idParam, wrap(async (req, res) => {
  const c = await L.creditNote(req.params.id);
  file(res, `${c.credit_note_number}.pdf`, 'application/pdf', await BE().creditNotePdf(req.params.id));
}));
router.post('/credit-notes/:id/email', WRITE, idParam, wrap(async (req, res) => {
  const r = await BE().sendCreditNote(req.params.id, { stage: 'resend', by: by(req) });
  await audit(req, 'credit_note.emailed', 'platform_credit_note', req.params.id, null, { status: r.status, to: r.recipient });
  res.status(r.status === 'sent' ? 200 : 409).json({ ...r, error: r.status === 'sent' ? undefined : (r.detail || 'Not sent.') });
}));
router.post('/payments/:id/email', WRITE, idParam, wrap(async (req, res) => {
  const r = await BE().sendReceipt(req.params.id, { stage: 'resend', by: by(req) });
  res.status(r.status === 'sent' ? 200 : 409).json({ ...r, error: r.status === 'sent' ? undefined : (r.detail || 'Not sent.') });
}));
router.get('/emails', READ, wrap(async (req, res) => res.json(await BE().emailLog({
  tenantId: UUID.test(req.query.tenantId || '') ? req.query.tenantId : null,
  docId: UUID.test(req.query.docId || '') ? req.query.docId : null, limit: req.query.limit }))));
router.get('/einvoice/readiness', READ, wrap(async (req, res) => res.json(await BE().readiness(UUID.test(req.query.tenantId || '') ? req.query.tenantId : null))));

// ── payments ──────────────────────────────────────────────────────────────────────────────
router.get('/payments', READ, wrap(async (req, res) => res.json(await L.payments({
  tenantId: UUID.test(req.query.tenantId || '') ? req.query.tenantId : null, limit: req.query.limit, offset: req.query.offset }))));
router.get('/payments/:id', READ, idParam, wrap(async (req, res) => res.json(await L.payment(req.params.id))));
router.post('/payments', WRITE, wrap(async (req, res) => {
  const b = req.body || {};
  if (!UUID.test(b.tenantId || '')) return res.status(400).json({ error: 'Choose a practice.' });
  const p = await L.recordPayment({ tenantId: b.tenantId, receivedOn: b.receivedOn, amount: b.amount, currency: b.currency,
    method: b.method, depositAccount: b.depositAccount || '1000', reference: b.reference, note: b.note,
    invoiceId: UUID.test(b.invoiceId || '') ? b.invoiceId : null, by: by(req) });
  await audit(req, 'payment.recorded', 'platform_payment', p.id, p.tenant_id, { amount: Number(p.amount_minor) / 100, currency: p.currency, method: p.method, reference: p.reference });
  res.status(201).json(p);
}));
router.post('/payments/:id/void', WRITE, idParam, wrap(async (req, res) => {
  const p = await L.voidPayment(req.params.id, (req.body || {}).reason, by(req));
  await audit(req, 'payment.voided', 'platform_payment', p.id, p.tenant_id, { reason: (req.body || {}).reason });
  res.json(p);
}));

// ── credit notes ──────────────────────────────────────────────────────────────────────────
router.get('/credit-notes', READ, wrap(async (req, res) => res.json(await L.creditNotes({
  tenantId: UUID.test(req.query.tenantId || '') ? req.query.tenantId : null, limit: req.query.limit }))));
router.get('/credit-notes/:id/print', READ, idParam, wrap(async (req, res) => html(res, await L.creditNoteHtml(req.params.id))));
router.post('/credit-notes', WRITE, wrap(async (req, res) => {
  const b = req.body || {};
  const invoiceId = UUID.test(b.invoiceId || '') ? b.invoiceId : null;
  if (!invoiceId && !UUID.test(b.tenantId || '')) return res.status(400).json({ error: 'Choose a practice or an invoice.' });
  const c = await L.createCreditNote({ tenantId: b.tenantId, invoiceId, amount: b.amount, taxRate: b.taxRate, reason: b.reason,
    issueDate: b.issueDate, currency: b.currency, by: by(req) });
  await audit(req, 'credit_note.issued', 'platform_credit_note', c.id, c.tenant_id, { number: c.credit_note_number, total: Number(c.total_minor) / 100, reason: c.reason });
  res.status(201).json(c);
}));

module.exports = router;
