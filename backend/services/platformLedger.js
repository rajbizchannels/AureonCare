/**
 * AureonCare's own books: a double-entry general ledger for the platform (migration 157).
 *
 * Everything that changes what a practice owes AureonCare, or what AureonCare holds, posts a
 * balanced journal entry here:
 *
 *   invoice issued         Dr 1100 Receivable          Cr 4000/4010/4090 Revenue, Cr 2100 Tax
 *   payment received       Dr 1000 Bank (or other)     Cr 1100 Receivable
 *   credit note            Dr 4900 Credits, Dr 2100    Cr 1100 Receivable
 *   write-off              Dr 5100 Bad debts           Cr 1100 Receivable
 *   Stripe invoice paid    Dr 1010 Stripe balance      Cr 4000 Revenue (Cr 2100 tax when known)
 *   Stripe refund          Dr 4900 Credits             Cr 1010 Stripe balance
 *   proration charge       Dr 1100                     Cr 4000        (operator plan changes)
 *   proration credit       Dr 4900                     Cr 1100
 *   goodwill credit        Dr 4900                     Cr 1100        (Billing → adjustment)
 *   money recorded in      Dr 1000                     Cr 4090        (Billing → adjustment)
 *   manual journal         whatever the operator enters, balanced
 *
 * The books are append-only (database triggers): a mistake is corrected by a reversing
 * entry. Every entry balances (checked by the database at commit), sits in one currency and
 * in an open month. (source, source_ref) is unique, so posting the same thing twice is a
 * no-op. Amounts are integer minor units.
 *
 * A practice's balance is the sum of its lines on 1100. Payments and credit notes are
 * allocated to invoices only to show which invoices are settled; the ledger does not depend
 * on the allocation.
 */
const pool = require('../db');

class LedgerError extends Error {
  constructor(status, message) { super(message); this.statusCode = status; }
}
const err = (s, m) => new LedgerError(s, m);

const ACC = {
  BANK: '1000', STRIPE: '1010', AR: '1100', TAX: '2100',
  SUBS: '4000', ADDON: '4010', OTHER_REV: '4090', CONTRA: '4900',
  FEES: '5000', BAD_DEBT: '5100',
};

// ── small helpers ─────────────────────────────────────────────────────────────────────────
const toMinor = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return NaN;
  return Math.round(n * 100);
};
const cur = (c) => String(c || '').trim().toLowerCase();
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && !Number.isNaN(Date.parse(d));
const today = () => new Date().toISOString().slice(0, 10);
const firstOfMonth = (d) => `${String(d).slice(0, 7)}-01`;
function addMonths(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, d.getUTCDate())).toISOString().slice(0, 10);
}
function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const monthsFor = (cycle) => ({ yearly: 12, annual: 12, annually: 12, quarterly: 3 }[String(cycle || 'monthly').toLowerCase()] || 1);
const actor = (by) => ({ id: (by && by.id) || null, label: (by && (by.label || by.email)) || 'system' });

async function withTx(fn, db = pool) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    if (e && e.code === 'P0001' && !(e instanceof LedgerError)) throw err(409, e.message);
    throw e;
  } finally {
    client.release();
  }
}

// ── periods ───────────────────────────────────────────────────────────────────────────────
async function isClosed(q, date) {
  const { rows } = await q.query(
    `SELECT 1 FROM control.gl_periods WHERE period_start = date_trunc('month', $1::date)::date AND status = 'closed'`, [date]);
  return rows.length > 0;
}
/** The first open date on or after `date`: an automatic posting dated in a closed month lands at the start of the next open one. */
async function openDateFrom(q, date) {
  let d = date;
  for (let i = 0; i < 240 && await isClosed(q, d); i++) d = addMonths(firstOfMonth(d), 1);
  return d;
}

// ── posting ───────────────────────────────────────────────────────────────────────────────
/**
 * Post one balanced entry inside the caller's transaction. Returns the entry (existing one
 * when (source, sourceRef) was already posted). `redate` moves an automatic posting out of a
 * closed month instead of failing; manual postings into a closed month are refused.
 */
async function post(client, { date, currency, memo, source, sourceRef, tenantId = null, lines, by, reverses = null, redate = false }) {
  const existing = await client.query(
    'SELECT * FROM control.gl_journal_entries WHERE source = $1 AND source_ref = $2', [source, String(sourceRef)]);
  if (existing.rows.length) return { ...existing.rows[0], duplicate: true };
  if (!isDate(date)) throw err(400, 'A valid entry date (YYYY-MM-DD) is required.');
  const c = cur(currency);
  if (!/^[a-z]{3}$/.test(c)) throw err(400, 'A three-letter currency is required.');
  const clean = (lines || []).map((l) => ({
    account: String(l.account || '').trim(),
    debit: Math.round(Number(l.debit) || 0),
    credit: Math.round(Number(l.credit) || 0),
    tenantId: l.tenantId === undefined ? tenantId : l.tenantId,
    description: l.description ? String(l.description).slice(0, 500) : null,
  })).filter((l) => l.debit !== 0 || l.credit !== 0);
  // A negative amount on one side is the same as a positive amount on the other.
  for (const l of clean) {
    if (l.debit < 0) { l.credit += -l.debit; l.debit = 0; }
    if (l.credit < 0) { l.debit += -l.credit; l.credit = 0; }
    if (l.debit && l.credit) { const net = l.debit - l.credit; l.debit = Math.max(net, 0); l.credit = Math.max(-net, 0); }
  }
  const lines2 = clean.filter((l) => l.debit || l.credit);
  if (lines2.length < 2) throw err(400, 'An entry needs at least two lines.');
  const dr = lines2.reduce((a, l) => a + l.debit, 0);
  const cr = lines2.reduce((a, l) => a + l.credit, 0);
  if (dr !== cr) throw err(400, `The entry does not balance: debits ${(dr / 100).toFixed(2)}, credits ${(cr / 100).toFixed(2)}.`);
  const codes = [...new Set(lines2.map((l) => l.account))];
  const { rows: accs } = await client.query('SELECT code, active FROM control.gl_accounts WHERE code = ANY($1)', [codes]);
  for (const code of codes) {
    const a = accs.find((x) => x.code === code);
    if (!a) throw err(400, `Unknown account ${code}.`);
    if (!a.active) throw err(400, `Account ${code} is inactive.`);
  }
  let entryDate = date;
  let memo2 = String(memo || '').trim();
  if (!memo2) throw err(400, 'A description is required.');
  if (await isClosed(client, date)) {
    if (!redate) throw err(409, `${date.slice(0, 7)} is closed. Date the entry in an open month, or reopen the month.`);
    entryDate = await openDateFrom(client, date);
    memo2 += ` (dated ${date}; that month was closed)`;
  }
  const who = actor(by);
  const { rows: [e] } = await client.query(
    `INSERT INTO control.gl_journal_entries
       (entry_date, currency, memo, source, source_ref, tenant_id, reverses_entry_id, created_by, created_by_label)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [entryDate, c, memo2.slice(0, 1000), source, String(sourceRef), tenantId, reverses, who.id, who.label]);
  let n = 0;
  for (const l of lines2) {
    n += 1;
    await client.query(
      `INSERT INTO control.gl_journal_lines (entry_id, line_no, account_code, debit_minor, credit_minor, tenant_id, description)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`, [e.id, n, l.account, l.debit, l.credit, l.tenantId || null, l.description]);
  }
  return e;
}

async function linesOf(q, entryId) {
  const { rows } = await q.query(
    `SELECT l.line_no, l.account_code, a.name AS account_name, l.debit_minor, l.credit_minor, l.tenant_id, l.description
       FROM control.gl_journal_lines l JOIN control.gl_accounts a ON a.code = l.account_code
      WHERE l.entry_id = $1 ORDER BY l.line_no`, [entryId]);
  return rows.map((r) => ({ ...r, debit_minor: Number(r.debit_minor), credit_minor: Number(r.credit_minor) }));
}

/** Reverse an entry with a mirror-image entry. An entry can be reversed once. */
async function reverseIn(client, entryId, { date, reason, by, source = 'reversal' }) {
  const { rows: [e] } = await client.query('SELECT * FROM control.gl_journal_entries WHERE id = $1', [entryId]);
  if (!e) throw err(404, 'Entry not found.');
  if (e.reverses_entry_id) throw err(409, 'A reversing entry cannot itself be reversed; post a new entry instead.');
  const { rows: done } = await client.query('SELECT id FROM control.gl_journal_entries WHERE reverses_entry_id = $1', [entryId]);
  if (done.length) throw err(409, 'This entry has already been reversed.');
  const lines = await linesOf(client, entryId);
  return post(client, {
    date: date || today(), currency: e.currency, tenantId: e.tenant_id, by, reverses: e.id, redate: !date,
    memo: `Reversal of #${e.entry_number}: ${reason}`, source, sourceRef: e.id,
    lines: lines.map((l) => ({ account: l.account_code, debit: l.credit_minor, credit: l.debit_minor, tenantId: l.tenant_id, description: l.description })),
  });
}

async function postManual({ date, currency, memo, lines, by }) {
  if (!String(memo || '').trim() || String(memo).trim().length < 5) throw err(400, 'A description of at least 5 characters is required.');
  const minorLines = (lines || []).map((l) => ({
    account: l.account, tenantId: l.tenantId || null, description: l.description,
    debit: l.debit != null && l.debit !== '' ? toMinor(l.debit) : 0,
    credit: l.credit != null && l.credit !== '' ? toMinor(l.credit) : 0,
  }));
  if (minorLines.some((l) => Number.isNaN(l.debit) || Number.isNaN(l.credit) || l.debit < 0 || l.credit < 0)) {
    throw err(400, 'Amounts must be positive numbers.');
  }
  const e = await withTx((c) => post(c, { date, currency, memo, lines: minorLines, by, source: 'manual', sourceRef: require('crypto').randomUUID() }));
  return entry(e.id);
}

async function reverse(entryId, { date, reason, by }) {
  if (!reason || String(reason).trim().length < 5) throw err(400, 'A reason of at least 5 characters is required.');
  const { rows: [src] } = await pool.query('SELECT source FROM control.gl_journal_entries WHERE id = $1', [entryId]);
  if (!src) throw err(404, 'Entry not found.');
  if (['invoice', 'payment', 'credit_note', 'write_off'].includes(src.source)) {
    throw err(409, 'This entry belongs to a document. Void the invoice or payment, or issue a credit note, instead.');
  }
  const e = await withTx((c) => reverseIn(c, entryId, { date, reason: String(reason).trim(), by }));
  return entry(e.id);
}

async function entry(id) {
  const { rows: [e] } = await pool.query(
    `SELECT e.*, t.name AS tenant_name, r.id AS reversed_by_id, r.entry_number AS reversed_by_number
       FROM control.gl_journal_entries e
       LEFT JOIN control.tenants t ON t.id = e.tenant_id
       LEFT JOIN control.gl_journal_entries r ON r.reverses_entry_id = e.id
      WHERE e.id = $1`, [id]);
  if (!e) throw err(404, 'Entry not found.');
  return { ...e, lines: await linesOf(pool, id) };
}

async function journal({ from, to, source, tenantId, account, q, limit = 50, offset = 0 } = {}) {
  const where = []; const args = [];
  const add = (sql, v) => { args.push(v); where.push(sql.replace('?', `$${args.length}`)); };
  if (isDate(from)) add('e.entry_date >= ?', from);
  if (isDate(to)) add('e.entry_date <= ?', to);
  if (source) add('e.source = ?', source);
  if (tenantId) add('e.tenant_id = ?', tenantId);
  if (account) add('EXISTS (SELECT 1 FROM control.gl_journal_lines x WHERE x.entry_id = e.id AND x.account_code = ?)', account);
  if (q) add("e.memo ILIKE '%' || ? || '%'", String(q).slice(0, 100));
  args.push(Math.min(Math.max(Number(limit) || 50, 1), 500), Math.max(Number(offset) || 0, 0));
  const { rows } = await pool.query(
    `SELECT e.id, e.entry_number, e.entry_date, e.currency, e.memo, e.source, e.source_ref, e.tenant_id,
            t.name AS tenant_name, e.reverses_entry_id, e.created_by_label, e.created_at,
            (SELECT SUM(debit_minor) FROM control.gl_journal_lines l WHERE l.entry_id = e.id)::bigint AS amount_minor,
            EXISTS (SELECT 1 FROM control.gl_journal_entries r WHERE r.reverses_entry_id = e.id) AS reversed
       FROM control.gl_journal_entries e LEFT JOIN control.tenants t ON t.id = e.tenant_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY e.entry_date DESC, e.entry_number DESC
      LIMIT $${args.length - 1} OFFSET $${args.length}`, args);
  return rows.map((r) => ({ ...r, amount_minor: Number(r.amount_minor || 0) }));
}

// ── settings, accounts, periods ───────────────────────────────────────────────────────────
const T = require('./invoiceTexts');
async function settings(q = pool) {
  const { rows: [s] } = await q.query('SELECT * FROM control.gl_settings WHERE id');
  return s;
}
const SETTING_FIELDS = ['company_name', 'company_address', 'company_tax_id', 'company_email', 'bank_details',
  'invoice_prefix', 'credit_note_prefix', 'payment_terms_days', 'tax_label', 'default_tax_rate', 'auto_invoice', 'invoice_footer',
  // Migration 160: structured seller details for XRechnung, and the billing email switches.
  'company_street', 'company_postcode', 'company_city', 'company_country', 'company_vat_id', 'company_registration',
  'company_contact_name', 'company_phone', 'iban', 'bic', 'bank_name', 'small_business',
  'email_invoices', 'email_credit_notes', 'email_receipts', 'email_reminders', 'reminder_days_before', 'email_bcc'];
const BOOL_SETTINGS = ['auto_invoice', 'small_business', 'email_invoices', 'email_credit_notes', 'email_receipts', 'email_reminders'];
async function updateSettings(patch, by) {
  const sets = []; const args = [];
  for (const f of SETTING_FIELDS) {
    if (patch[f] === undefined) continue;
    let v = patch[f];
    if (['invoice_prefix', 'credit_note_prefix'].includes(f)) {
      v = String(v).trim().toUpperCase();
      if (!/^[A-Z0-9]{1,10}$/.test(v)) throw err(400, 'Prefixes are 1-10 letters or digits.');
    }
    if (f === 'company_name' && !String(v).trim()) throw err(400, 'Company name is required.');
    if (BOOL_SETTINGS.includes(f)) v = Boolean(v);
    if (['company_country'].includes(f) && v) { v = String(v).trim().toUpperCase(); if (!/^[A-Z]{2}$/.test(v)) throw err(400, 'Country is a two-letter code, e.g. DE.'); }
    if (f === 'iban' && v) { v = String(v).replace(/\s+/g, '').toUpperCase(); if (!require('./eInvoice').ibanOk(v)) throw err(400, 'That IBAN is not valid.'); }
    if (f === 'bic' && v) { v = String(v).replace(/\s+/g, '').toUpperCase(); if (!/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(v)) throw err(400, 'That BIC is not valid.'); }
    if (f === 'company_vat_id' && v) v = String(v).replace(/\s+/g, '').toUpperCase();
    if (['company_email', 'email_bcc'].includes(f) && v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw err(400, 'That email address does not look right.');
    if (f === 'reminder_days_before') v = Number(v);
    args.push(v === '' ? null : v); sets.push(`${f} = $${args.length}`);
  }
  if (!sets.length) return settings();
  args.push((by && by.id) || null);
  try {
    await pool.query(`UPDATE control.gl_settings SET ${sets.join(', ')}, updated_at = now(), updated_by = $${args.length} WHERE id`, args);
  } catch (e) {
    if (e.code === '23514' || e.code === '22P02' || e.code === '23502') throw err(400, 'One of the values is out of range.');
    throw e;
  }
  return settings();
}

async function accounts() {
  const { rows } = await pool.query(
    `SELECT a.*, EXISTS (SELECT 1 FROM control.gl_journal_lines l WHERE l.account_code = a.code) AS used
       FROM control.gl_accounts a ORDER BY a.code`);
  return rows;
}
async function createAccount({ code, name, type, subtype, description }) {
  code = String(code || '').trim();
  if (!/^\d{4,6}$/.test(code)) throw err(400, 'Account codes are 4-6 digits.');
  if (!String(name || '').trim()) throw err(400, 'A name is required.');
  if (!['asset', 'liability', 'equity', 'revenue', 'expense'].includes(type)) throw err(400, 'Type must be asset, liability, equity, revenue or expense.');
  const expected = { 1: 'asset', 2: 'liability', 3: 'equity', 4: 'revenue', 5: 'expense', 6: 'expense', 7: 'expense', 8: 'expense', 9: 'expense' }[code[0]];
  if (expected && expected !== type) throw err(400, `Codes starting with ${code[0]} are ${expected} accounts.`);
  try {
    const { rows: [a] } = await pool.query(
      `INSERT INTO control.gl_accounts (code, name, type, subtype, description) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [code, String(name).trim().slice(0, 120), type, subtype || null, description || null]);
    return a;
  } catch (e) {
    if (e.code === '23505') throw err(409, `Account ${code} already exists.`);
    throw e;
  }
}
async function updateAccount(code, { name, description, active }) {
  const { rows: [a] } = await pool.query('SELECT * FROM control.gl_accounts WHERE code = $1', [code]);
  if (!a) throw err(404, 'Account not found.');
  if (active === false && a.is_system) throw err(409, 'System accounts cannot be deactivated; postings depend on them.');
  const { rows: [u] } = await pool.query(
    `UPDATE control.gl_accounts SET name = COALESCE($2, name), description = COALESCE($3, description),
            active = COALESCE($4, active) WHERE code = $1 RETURNING *`,
    [code, name ? String(name).trim().slice(0, 120) : null, description ?? null, typeof active === 'boolean' ? active : null]);
  return u;
}

async function periods() {
  const { rows } = await pool.query(
    `WITH months AS (
       SELECT DISTINCT date_trunc('month', entry_date)::date AS m FROM control.gl_journal_entries
       UNION SELECT date_trunc('month', current_date)::date
       UNION SELECT period_start FROM control.gl_periods)
     SELECT m.m AS period_start, COALESCE(p.status, 'open') AS status, p.closed_at, p.reopened_at, p.note,
            (SELECT COUNT(*) FROM control.gl_journal_entries e WHERE date_trunc('month', e.entry_date)::date = m.m)::int AS entries
       FROM months m LEFT JOIN control.gl_periods p ON p.period_start = m.m
      ORDER BY m.m DESC`);
  return rows.map((r) => ({ ...r, period_start: toYmd(r.period_start) }));
}
function toYmd(d) {
  if (!d) return null;
  if (typeof d === 'string') return d.slice(0, 10);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
async function closePeriod(period, by) {
  if (!/^\d{4}-\d{2}$/.test(String(period || ''))) throw err(400, 'Give the month as YYYY-MM.');
  const start = `${period}-01`;
  if (start >= firstOfMonth(today())) throw err(409, 'Only a month that has ended can be closed.');
  await pool.query(
    `INSERT INTO control.gl_periods (period_start, status, closed_at, closed_by) VALUES ($1,'closed',now(),$2)
     ON CONFLICT (period_start) DO UPDATE SET status = 'closed', closed_at = now(), closed_by = $2`, [start, (by && by.id) || null]);
  return { period, status: 'closed' };
}
async function reopenPeriod(period, reason, by) {
  if (!/^\d{4}-\d{2}$/.test(String(period || ''))) throw err(400, 'Give the month as YYYY-MM.');
  if (!reason || String(reason).trim().length < 10) throw err(400, 'A reason of at least 10 characters is required.');
  const { rowCount } = await pool.query(
    `UPDATE control.gl_periods SET status = 'open', reopened_at = now(), reopened_by = $2, note = $3
      WHERE period_start = $1 AND status = 'closed'`, [`${period}-01`, (by && by.id) || null, String(reason).trim()]);
  if (!rowCount) throw err(409, 'That month is not closed.');
  return { period, status: 'open' };
}

// ── practice billing details ──────────────────────────────────────────────────────────────
async function billingProfile(q, tenantId, { stored = false } = {}) {
  const { rows: [t] } = await q.query(
    `SELECT t.id, t.name, t.practice_id, b.billing_name, b.billing_email, b.billing_address, b.tax_id, b.tax_rate,
            b.tax_note, b.payment_terms_days, COALESCE(b.no_subscription_invoices, false) AS no_subscription_invoices,
            to_jsonb(b)->>'street' AS street, to_jsonb(b)->>'postcode' AS postcode, to_jsonb(b)->>'city' AS city,
            to_jsonb(b)->>'country' AS country, to_jsonb(b)->>'vat_id' AS vat_id, to_jsonb(b)->>'buyer_reference' AS buyer_reference,
            to_jsonb(b)->>'tax_category' AS tax_category, to_jsonb(b)->>'einvoice_email' AS einvoice_email,
            COALESCE((to_jsonb(b)->>'no_billing_emails')::boolean, false) AS no_billing_emails,
            (SELECT u.email FROM public.users u WHERE u.practice_id = t.practice_id AND u.role = 'admin' AND u.status = 'active'
              ORDER BY u.created_at LIMIT 1) AS admin_email,
            pr.address AS practice_address, pr.country AS practice_country, pr.email AS practice_email
       FROM control.tenants t LEFT JOIN control.gl_tenant_billing b ON b.tenant_id = t.id
       LEFT JOIN public.practices pr ON pr.id = t.practice_id WHERE t.id = $1`, [tenantId]);
  if (!t) throw err(404, 'Practice not found.');
  if (stored) { delete t.practice_address; delete t.practice_country; delete t.practice_email; return t; }
  return withPracticeDefaults(t);
}
/**
 * Billing details left blank fall back to what the practice entered in its own Practice Settings
 * (street, postcode, city, country, email), so an invoice can be issued without typing them twice.
 * `from_practice` lists the fields that came from there; the stored billing details are unchanged.
 */
function withPracticeDefaults(t) {
  const a = t.practice_address && typeof t.practice_address === 'object' ? t.practice_address : {};
  const own = {
    street: typeof t.practice_address === 'string' ? t.practice_address : a.street,
    postcode: a.postcode || a.zip, city: a.city, country: t.practice_country, billing_email: t.practice_email,
  };
  const from = [];
  const out = { ...t };
  for (const [k, v] of Object.entries(own)) {
    if ((out[k] == null || String(out[k]).trim() === '') && v && String(v).trim()) { out[k] = String(v).trim(); from.push(k); }
  }
  if (out.country) out.country = String(out.country).toUpperCase();
  delete out.practice_address; delete out.practice_country; delete out.practice_email;
  return { ...out, from_practice: from };
}
async function updateBillingProfile(tenantId, p, by) {
  const cur0 = await billingProfile(pool, tenantId, { stored: true });
  // Only the fields given change, so a form that sends some fields leaves the rest alone.
  const has = (k) => p[k] !== undefined;
  const pick = (k) => (has(k) ? p[k] : cur0[k]);
  const rateIn = pick('tax_rate');
  const rate = rateIn === '' || rateIn == null ? null : Number(rateIn);
  if (rate != null && !(rate >= 0 && rate < 100)) throw err(400, 'Tax rate must be between 0 and 100.');
  const termsIn = pick('payment_terms_days');
  const terms = termsIn === '' || termsIn == null ? null : Number(termsIn);
  if (terms != null && !(Number.isInteger(terms) && terms >= 0 && terms <= 120)) throw err(400, 'Payment terms are 0-120 days.');
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (has('billing_email') && p.billing_email && !EMAIL.test(p.billing_email)) throw err(400, 'That billing email does not look right.');
  // Migration 160 fields.
  const extra = {};
  for (const f of ['street', 'postcode', 'city', 'country', 'vat_id', 'buyer_reference', 'tax_category', 'einvoice_email', 'no_billing_emails']) {
    if (!has(f)) continue;
    let v = p[f] === '' ? null : p[f];
    if (f === 'country' && v) { v = String(v).trim().toUpperCase(); if (!/^[A-Z]{2}$/.test(v)) throw err(400, 'Country is a two-letter code, e.g. DE.'); }
    if (f === 'vat_id' && v) v = String(v).replace(/\s+/g, '').toUpperCase();
    if (f === 'tax_category' && v && !['S', 'Z', 'E', 'AE', 'O'].includes(v)) throw err(400, 'Tax category must be S, Z, E, AE or O.');
    if (f === 'einvoice_email' && v && !EMAIL.test(v)) throw err(400, 'That e-invoice email does not look right.');
    if (f === 'no_billing_emails') v = v === true;
    extra[f] = v;
  }
  const str = (k) => { const v = pick(k); return v === '' || v == null ? null : v; };
  await pool.query(
    `INSERT INTO control.gl_tenant_billing (tenant_id, billing_name, billing_email, billing_address, tax_id, tax_rate, tax_note, payment_terms_days, updated_by, no_subscription_invoices)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (tenant_id) DO UPDATE SET billing_name=$2, billing_email=$3, billing_address=$4, tax_id=$5, tax_rate=$6,
       tax_note=$7, payment_terms_days=$8, updated_by=$9, no_subscription_invoices=$10, updated_at=now()`,
    [tenantId, str('billing_name'), str('billing_email'), str('billing_address'), str('tax_id'), rate,
     str('tax_note'), terms, (by && by.id) || null, has('no_subscription_invoices') ? p.no_subscription_invoices === true : cur0.no_subscription_invoices === true]);
  const keys = Object.keys(extra);
  if (keys.length) {
    await pool.query(`UPDATE control.gl_tenant_billing SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE tenant_id = $1`,
      [tenantId, ...keys.map((k) => extra[k])]);
  }
  return billingProfile(pool, tenantId);
}

// ── documents ─────────────────────────────────────────────────────────────────────────────
async function nextNumber(client, kind, prefix, date) {
  const year = Number(String(date).slice(0, 4));
  const { rows: [r] } = await client.query(
    `INSERT INTO control.gl_document_counters (kind, year, last_no) VALUES ($1,$2,1)
     ON CONFLICT (kind, year) DO UPDATE SET last_no = control.gl_document_counters.last_no + 1 RETURNING last_no`, [kind, year]);
  return `${prefix}-${year}-${String(r.last_no).padStart(4, '0')}`;
}

/** Recompute an invoice's paid/credited amounts and status from its live allocations. */
async function refreshInvoice(client, invoiceId) {
  const { rows: [i] } = await client.query(
    `SELECT i.*, COALESCE((SELECT SUM(a.amount_minor) FROM control.platform_payment_allocations a
                            WHERE a.invoice_id = i.id AND a.reversed_at IS NULL AND a.payment_id IS NOT NULL),0)::bigint AS paid,
                 COALESCE((SELECT SUM(a.amount_minor) FROM control.platform_payment_allocations a
                            WHERE a.invoice_id = i.id AND a.reversed_at IS NULL AND a.credit_note_id IS NOT NULL),0)::bigint AS credited
       FROM control.platform_invoices i WHERE i.id = $1 FOR UPDATE`, [invoiceId]);
  if (!i || i.status === 'void') return i;
  const paid = Number(i.paid); const credited = Number(i.credited);
  const settled = paid + credited + Number(i.written_off_minor);
  let status = i.status === 'written_off' ? 'written_off'
    : settled >= Number(i.total_minor) ? 'paid' : settled > 0 ? 'partially_paid' : 'open';
  if (i.status === 'written_off' && settled < Number(i.total_minor)) status = 'written_off';
  await client.query('UPDATE control.platform_invoices SET paid_minor = $2, credited_minor = $3, status = $4 WHERE id = $1',
    [invoiceId, paid, credited, status]);
  return { ...i, paid_minor: paid, credited_minor: credited, status };
}

const balanceOf = (i) => Number(i.total_minor) - Number(i.paid_minor) - Number(i.credited_minor) - Number(i.written_off_minor);

/**
 * Apply unallocated money (payments, credit notes) of a practice to its open invoices in the
 * same currency, oldest first. Only allocations change; the ledger already holds the money.
 */
async function applyCredits(client, tenantId, currency) {
  const { rows: invoices } = await client.query(
    `SELECT id FROM control.platform_invoices WHERE tenant_id = $1 AND currency = $2 AND status IN ('open','partially_paid')
      ORDER BY due_date, issue_date, invoice_number`, [tenantId, currency]);
  if (!invoices.length) return;
  const { rows: sources } = await client.query(
    `SELECT 'payment' AS kind, p.id, p.received_on AS d,
            p.amount_minor - COALESCE((SELECT SUM(a.amount_minor) FROM control.platform_payment_allocations a
                                        WHERE a.payment_id = p.id AND a.reversed_at IS NULL),0) AS free
       FROM control.platform_payments p WHERE p.tenant_id = $1 AND p.currency = $2 AND p.status = 'posted'
     UNION ALL
     SELECT 'credit_note', c.id, c.issue_date,
            c.total_minor - COALESCE((SELECT SUM(a.amount_minor) FROM control.platform_payment_allocations a
                                       WHERE a.credit_note_id = c.id AND a.reversed_at IS NULL),0)
       FROM control.platform_credit_notes c WHERE c.tenant_id = $1 AND c.currency = $2
     ORDER BY 3`, [tenantId, currency]);
  const pool2 = sources.map((s) => ({ ...s, free: Number(s.free) })).filter((s) => s.free > 0);
  for (const inv of invoices) {
    const i = await refreshInvoice(client, inv.id);
    let due = balanceOf(i);
    for (const s of pool2) {
      if (due <= 0) break;
      if (s.free <= 0) continue;
      const amt = Math.min(due, s.free);
      await client.query(
        `INSERT INTO control.platform_payment_allocations (payment_id, credit_note_id, invoice_id, amount_minor) VALUES ($1,$2,$3,$4)`,
        [s.kind === 'payment' ? s.id : null, s.kind === 'credit_note' ? s.id : null, inv.id, amt]);
      s.free -= amt; due -= amt;
    }
    await refreshInvoice(client, inv.id);
  }
}

/**
 * Issue an invoice and post it. lines: [{ description, quantity, unitPrice (major units) | unitMinor, account }].
 */
async function createInvoiceIn(client, { tenantId, issueDate, dueDate, currency, lines, taxRate, notes, kind = 'manual',
  periodStart = null, periodEnd = null, by }) {
  const s = await settings(client);
  const prof = await billingProfile(client, tenantId);
  const c = cur(currency);
  if (!/^[a-z]{3}$/.test(c)) throw err(400, 'A three-letter currency is required.');
  const issue = issueDate || today();
  if (!isDate(issue)) throw err(400, 'Issue date must be YYYY-MM-DD.');
  const terms = prof.payment_terms_days != null ? prof.payment_terms_days : s.payment_terms_days;
  const due = dueDate || addDays(issue, terms);
  if (!isDate(due) || due < issue) throw err(400, 'The due date must be on or after the issue date.');
  const clean = (lines || []).map((l, i) => {
    const qty = l.quantity == null || l.quantity === '' ? 1 : Number(l.quantity);
    const unit = l.unitMinor != null ? Math.round(Number(l.unitMinor)) : toMinor(l.unitPrice);
    return { no: i + 1, description: String(l.description || '').trim().slice(0, 500), qty, unit,
      amount: Math.round(qty * unit), account: String(l.account || ACC.OTHER_REV) };
  }).filter((l) => l.description || l.unit);
  if (!clean.length) throw err(400, 'An invoice needs at least one line.');
  for (const l of clean) {
    if (!l.description) throw err(400, 'Every line needs a description.');
    if (!Number.isFinite(l.qty) || l.qty <= 0 || !Number.isFinite(l.unit)) throw err(400, 'Each line needs a positive quantity and a price.');
  }
  const { rows: revAccs } = await client.query(
    `SELECT code FROM control.gl_accounts WHERE code = ANY($1) AND type = 'revenue' AND active`, [[...new Set(clean.map((l) => l.account))]]);
  for (const l of clean) if (!revAccs.find((a) => a.code === l.account)) throw err(400, `Line account ${l.account} must be an active revenue account.`);
  const subtotal = clean.reduce((a, l) => a + l.amount, 0);
  if (subtotal <= 0) throw err(400, 'The invoice total must be more than zero. Use a credit note to give money back.');
  const rate = taxRate != null && taxRate !== '' ? Number(taxRate) : (prof.tax_rate != null ? Number(prof.tax_rate) : Number(s.default_tax_rate));
  if (!(rate >= 0 && rate < 100)) throw err(400, 'Tax rate must be between 0 and 100.');
  const tax = Math.round(subtotal * rate / 100);
  const number = await nextNumber(client, 'invoice', s.invoice_prefix, issue);
  const who = actor(by);
  const E = require('./eInvoice');
  const seller = E.sellerFrom(s);
  const billTo = E.buyerFrom(prof);
  // The tax category is fixed at issue, with the seller and buyer as they were (§14 UStG).
  const tc = E.taxCategory({ seller, buyer: billTo, rate });
  const { rows: [inv] } = await client.query(
    `INSERT INTO control.platform_invoices
       (invoice_number, tenant_id, practice_id, issue_date, due_date, period_start, period_end, currency,
        subtotal_minor, tax_rate, tax_label, tax_minor, total_minor, kind, bill_to, notes, created_by, created_by_label,
        seller, tax_category, tax_exemption_reason)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING *`,
    [number, tenantId, prof.practice_id, issue, due, periodStart, periodEnd, c, subtotal, rate, s.tax_label, tax,
     subtotal + tax, kind, JSON.stringify(billTo), notes || null, who.id, who.label,
     JSON.stringify(seller), tc.category, tc.reason]);
  for (const l of clean) {
    await client.query(
      `INSERT INTO control.platform_invoice_lines (invoice_id, line_no, description, quantity, unit_minor, amount_minor, account_code)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`, [inv.id, l.no, l.description, l.qty, l.unit, l.amount, l.account]);
  }
  const byAcc = {};
  for (const l of clean) byAcc[l.account] = (byAcc[l.account] || 0) + l.amount;
  await post(client, {
    date: issue, currency: c, tenantId, by, source: 'invoice', sourceRef: inv.id,
    memo: `Invoice ${number} to ${billTo.name}`,
    lines: [
      { account: ACC.AR, debit: subtotal + tax, description: number },
      ...Object.entries(byAcc).map(([account, amt]) => ({ account, credit: amt, description: number })),
      ...(tax ? [{ account: ACC.TAX, credit: tax, description: `${s.tax_label} ${rate}% on ${number}` }] : []),
    ],
  });
  await applyCredits(client, tenantId, c);
  return inv;
}

const emails = () => require('./platformBillingEmails');

async function createInvoice(opts) {
  const inv = await withTx((c) => createInvoiceIn(c, opts));
  // Emailed after the books are written; a failed email never undoes the invoice.
  const emailed = opts.email === false ? null : await emails().quietly(() => emails().sendInvoice(inv.id, { by: opts.by }));
  return { ...(await invoice(inv.id)), email: emailed };
}

async function invoice(id) {
  const { rows: [i] } = await pool.query(
    `SELECT i.*, t.name AS tenant_name FROM control.platform_invoices i LEFT JOIN control.tenants t ON t.id = i.tenant_id WHERE i.id = $1`, [id]);
  if (!i) throw err(404, 'Invoice not found.');
  const { rows: lines } = await pool.query(
    'SELECT * FROM control.platform_invoice_lines WHERE invoice_id = $1 ORDER BY line_no', [id]);
  const { rows: allocations } = await pool.query(
    `SELECT a.*, p.received_on, p.method, p.reference, c.credit_note_number, c.issue_date AS credit_date
       FROM control.platform_payment_allocations a
       LEFT JOIN control.platform_payments p ON p.id = a.payment_id
       LEFT JOIN control.platform_credit_notes c ON c.id = a.credit_note_id
      WHERE a.invoice_id = $1 AND a.reversed_at IS NULL ORDER BY a.created_at`, [id]);
  return { ...i, balance_minor: i.status === 'void' ? 0 : balanceOf(i), lines, allocations };
}

async function invoices({ tenantId, status, from, to, limit = 100, offset = 0 } = {}) {
  const where = []; const args = [];
  const add = (sql, v) => { args.push(v); where.push(sql.replace('?', `$${args.length}`)); };
  if (tenantId) add('i.tenant_id = ?', tenantId);
  if (status === 'unpaid') where.push("i.status IN ('open','partially_paid')");
  else if (status === 'overdue') where.push("i.status IN ('open','partially_paid') AND i.due_date < current_date");
  else if (status) add('i.status = ?', status);
  if (isDate(from)) add('i.issue_date >= ?', from);
  if (isDate(to)) add('i.issue_date <= ?', to);
  args.push(Math.min(Math.max(Number(limit) || 100, 1), 500), Math.max(Number(offset) || 0, 0));
  const { rows } = await pool.query(
    `SELECT i.*, t.name AS tenant_name FROM control.platform_invoices i LEFT JOIN control.tenants t ON t.id = i.tenant_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY i.issue_date DESC, i.invoice_number DESC LIMIT $${args.length - 1} OFFSET $${args.length}`, args);
  return rows.map((i) => ({ ...i, balance_minor: i.status === 'void' ? 0 : balanceOf(i) }));
}

async function voidInvoice(id, reason, by) {
  if (!reason || String(reason).trim().length < 5) throw err(400, 'A reason of at least 5 characters is required.');
  await withTx(async (c) => {
    const { rows: [i] } = await c.query('SELECT * FROM control.platform_invoices WHERE id = $1 FOR UPDATE', [id]);
    if (!i) throw err(404, 'Invoice not found.');
    if (i.status === 'void') throw err(409, 'The invoice is already void.');
    const { rows: [a] } = await c.query(
      'SELECT COUNT(*)::int AS n FROM control.platform_payment_allocations WHERE invoice_id = $1 AND reversed_at IS NULL', [id]);
    if (a.n || Number(i.written_off_minor)) {
      throw err(409, 'Money has been applied to this invoice. Issue a credit note instead of voiding it.');
    }
    const { rows: [e] } = await c.query(`SELECT id FROM control.gl_journal_entries WHERE source = 'invoice' AND source_ref = $1`, [id]);
    if (e) await reverseIn(c, e.id, { reason: `invoice ${i.invoice_number} voided: ${String(reason).trim()}`, by, source: 'invoice_void' });
    await c.query(`UPDATE control.platform_invoices SET status = 'void', void_reason = $2, voided_at = now(), voided_by = $3 WHERE id = $1`,
      [id, String(reason).trim(), (by && by.id) || null]);
  });
  return invoice(id);
}

async function writeOffInvoice(id, reason, by) {
  if (!reason || String(reason).trim().length < 5) throw err(400, 'A reason of at least 5 characters is required.');
  await withTx(async (c) => {
    const i = await refreshInvoice(c, id);
    if (!i) throw err(404, 'Invoice not found.');
    if (!['open', 'partially_paid'].includes(i.status)) throw err(409, 'Only an unpaid invoice can be written off.');
    const bal = balanceOf(i);
    if (bal <= 0) throw err(409, 'Nothing is left to write off.');
    await post(c, {
      date: today(), currency: i.currency, tenantId: i.tenant_id, by, source: 'write_off', sourceRef: id, redate: true,
      memo: `Write-off of ${i.invoice_number}: ${String(reason).trim()}`,
      lines: [{ account: ACC.BAD_DEBT, debit: bal }, { account: ACC.AR, credit: bal, description: i.invoice_number }],
    });
    await c.query(`UPDATE control.platform_invoices SET written_off_minor = $2, status = 'written_off' WHERE id = $1`, [id, bal]);
  });
  return invoice(id);
}

// ── payments ──────────────────────────────────────────────────────────────────────────────
const METHODS = ['bank_transfer', 'card', 'direct_debit', 'cheque', 'cash', 'other'];

async function recordPayment({ tenantId, receivedOn, amount, currency, method = 'bank_transfer', depositAccount = ACC.BANK,
  reference, note, invoiceId, by }) {
  const minor = toMinor(amount);
  if (!(minor > 0)) throw err(400, 'The amount must be more than zero.');
  if (!METHODS.includes(method)) throw err(400, `Method must be one of ${METHODS.join(', ')}.`);
  const d = receivedOn || today();
  if (!isDate(d)) throw err(400, 'Received date must be YYYY-MM-DD.');
  if (d > today()) throw err(400, 'A payment cannot be dated in the future.');
  const c = cur(currency);
  const id = await withTx(async (client) => {
    await billingProfile(client, tenantId);
    const { rows: [acc] } = await client.query(`SELECT type, subtype FROM control.gl_accounts WHERE code = $1 AND active`, [depositAccount]);
    if (!acc || acc.type !== 'asset') throw err(400, 'Payments are deposited into an active asset account (e.g. 1000 Bank).');
    if (invoiceId) {
      const { rows: [i] } = await client.query('SELECT tenant_id, currency, status FROM control.platform_invoices WHERE id = $1', [invoiceId]);
      if (!i || i.tenant_id !== tenantId) throw err(400, 'That invoice belongs to another practice.');
      if (i.currency !== c) throw err(400, `That invoice is in ${i.currency.toUpperCase()}.`);
    }
    const who = actor(by);
    const { rows: [p] } = await client.query(
      `INSERT INTO control.platform_payments (tenant_id, received_on, amount_minor, currency, method, deposit_account, reference, note, created_by, created_by_label)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [tenantId, d, minor, c, method, depositAccount, reference || null, note || null, who.id, who.label]);
    const prof = await billingProfile(client, tenantId);
    await post(client, {
      date: d, currency: c, tenantId, by, source: 'payment', sourceRef: p.id,
      memo: `Payment from ${prof.billing_name || prof.name}${reference ? ` (${reference})` : ''}`,
      lines: [{ account: depositAccount, debit: minor }, { account: ACC.AR, credit: minor }],
    });
    if (invoiceId) {
      const i = await refreshInvoice(client, invoiceId);
      const amt = Math.min(balanceOf(i), minor);
      if (amt > 0 && ['open', 'partially_paid'].includes(i.status)) {
        await client.query(`INSERT INTO control.platform_payment_allocations (payment_id, invoice_id, amount_minor) VALUES ($1,$2,$3)`, [p.id, invoiceId, amt]);
        await refreshInvoice(client, invoiceId);
      }
    }
    await applyCredits(client, tenantId, c);
    return p.id;
  });
  const emailed = await emails().quietly(() => emails().sendReceipt(id, { by }));
  return { ...(await payment(id)), email: emailed };
}

async function payment(id) {
  const { rows: [p] } = await pool.query(
    `SELECT p.*, t.name AS tenant_name FROM control.platform_payments p LEFT JOIN control.tenants t ON t.id = p.tenant_id WHERE p.id = $1`, [id]);
  if (!p) throw err(404, 'Payment not found.');
  const { rows: allocations } = await pool.query(
    `SELECT a.invoice_id, a.amount_minor, i.invoice_number FROM control.platform_payment_allocations a
       JOIN control.platform_invoices i ON i.id = a.invoice_id WHERE a.payment_id = $1 AND a.reversed_at IS NULL`, [id]);
  const applied = allocations.reduce((s, a) => s + Number(a.amount_minor), 0);
  return { ...p, allocations, unapplied_minor: p.status === 'void' ? 0 : Number(p.amount_minor) - applied };
}

async function payments({ tenantId, limit = 100, offset = 0 } = {}) {
  const args = [Math.min(Math.max(Number(limit) || 100, 1), 500), Math.max(Number(offset) || 0, 0)];
  if (tenantId) args.push(tenantId);
  const { rows } = await pool.query(
    `SELECT p.*, t.name AS tenant_name,
            p.amount_minor - COALESCE((SELECT SUM(a.amount_minor) FROM control.platform_payment_allocations a
                                        WHERE a.payment_id = p.id AND a.reversed_at IS NULL),0) AS unapplied_minor
       FROM control.platform_payments p LEFT JOIN control.tenants t ON t.id = p.tenant_id
      ${tenantId ? 'WHERE p.tenant_id = $3' : ''} ORDER BY p.received_on DESC, p.created_at DESC LIMIT $1 OFFSET $2`, args);
  return rows.map((r) => ({ ...r, unapplied_minor: r.status === 'void' ? 0 : Number(r.unapplied_minor) }));
}

async function voidPayment(id, reason, by) {
  if (!reason || String(reason).trim().length < 5) throw err(400, 'A reason of at least 5 characters is required.');
  await withTx(async (c) => {
    const { rows: [p] } = await c.query('SELECT * FROM control.platform_payments WHERE id = $1 FOR UPDATE', [id]);
    if (!p) throw err(404, 'Payment not found.');
    if (p.status === 'void') throw err(409, 'The payment is already void.');
    const { rows: [e] } = await c.query(`SELECT id FROM control.gl_journal_entries WHERE source = 'payment' AND source_ref = $1`, [id]);
    if (e) await reverseIn(c, e.id, { reason: `payment voided: ${String(reason).trim()}`, by, source: 'payment_void' });
    const { rows: allocs } = await c.query(
      `UPDATE control.platform_payment_allocations SET reversed_at = now() WHERE payment_id = $1 AND reversed_at IS NULL RETURNING invoice_id`, [id]);
    await c.query(`UPDATE control.platform_payments SET status = 'void', void_reason = $2, voided_at = now(), voided_by = $3 WHERE id = $1`,
      [id, String(reason).trim(), (by && by.id) || null]);
    for (const a of allocs) await refreshInvoice(c, a.invoice_id);
  });
  return payment(id);
}

// ── credit notes ──────────────────────────────────────────────────────────────────────────
async function createCreditNote({ tenantId, invoiceId, amount, taxRate, reason, issueDate, currency, by }) {
  if (!reason || String(reason).trim().length < 5) throw err(400, 'A reason of at least 5 characters is required.');
  const net = toMinor(amount);
  if (!(net > 0)) throw err(400, 'The amount must be more than zero.');
  const d = issueDate || today();
  if (!isDate(d)) throw err(400, 'Issue date must be YYYY-MM-DD.');
  const id = await withTx(async (client) => {
    const s = await settings(client);
    let inv = null;
    if (invoiceId) {
      inv = await refreshInvoice(client, invoiceId);
      if (!inv) throw err(404, 'Invoice not found.');
      if (inv.status === 'void') throw err(409, 'That invoice is void.');
      tenantId = inv.tenant_id;
    }
    const prof = await billingProfile(client, tenantId);
    const c = inv ? inv.currency : cur(currency);
    if (!/^[a-z]{3}$/.test(c)) throw err(400, 'A three-letter currency is required.');
    const rate = taxRate != null && taxRate !== '' ? Number(taxRate)
      : inv ? Number(inv.tax_rate) : (prof.tax_rate != null ? Number(prof.tax_rate) : Number(s.default_tax_rate));
    if (!(rate >= 0 && rate < 100)) throw err(400, 'Tax rate must be between 0 and 100.');
    const tax = Math.round(net * rate / 100);
    if (inv && net + tax > Number(inv.total_minor) - Number(inv.credited_minor)) {
      throw err(400, `A credit note cannot exceed what is left of the invoice (${((Number(inv.total_minor) - Number(inv.credited_minor)) / 100).toFixed(2)} incl. tax).`);
    }
    const number = await nextNumber(client, 'credit_note', s.credit_note_prefix, d);
    const who = actor(by);
    const E = require('./eInvoice');
    const seller = E.sellerFrom(s);
    const buyer = (inv && inv.bill_to && inv.bill_to.country !== undefined) ? inv.bill_to : E.buyerFrom(prof);
    // A credit against an invoice keeps that invoice's tax treatment.
    const tc = inv && inv.tax_category ? { category: inv.tax_category, reason: inv.tax_exemption_reason } : E.taxCategory({ seller, buyer, rate });
    const { rows: [cn] } = await client.query(
      `INSERT INTO control.platform_credit_notes (credit_note_number, tenant_id, invoice_id, issue_date, currency, subtotal_minor,
         tax_rate, tax_minor, total_minor, reason, created_by, created_by_label, seller, bill_to, tax_category, tax_exemption_reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
      [number, tenantId, invoiceId || null, d, c, net, rate, tax, net + tax, String(reason).trim(), who.id, who.label,
       JSON.stringify(seller), JSON.stringify(buyer), tc.category, tc.reason]);
    await post(client, {
      date: d, currency: c, tenantId, by, source: 'credit_note', sourceRef: cn.id,
      memo: `Credit note ${number}${inv ? ` against ${inv.invoice_number}` : ''}: ${String(reason).trim()}`,
      lines: [
        { account: ACC.CONTRA, debit: net, description: number },
        ...(tax ? [{ account: ACC.TAX, debit: tax, description: number }] : []),
        { account: ACC.AR, credit: net + tax, description: number },
      ],
    });
    if (inv && ['open', 'partially_paid'].includes(inv.status)) {
      const amt = Math.min(balanceOf(inv), net + tax);
      if (amt > 0) {
        await client.query(`INSERT INTO control.platform_payment_allocations (credit_note_id, invoice_id, amount_minor) VALUES ($1,$2,$3)`, [cn.id, inv.id, amt]);
        await refreshInvoice(client, inv.id);
      }
    }
    await applyCredits(client, tenantId, c);
    return cn.id;
  });
  const emailed = await emails().quietly(() => emails().sendCreditNote(id, { by }));
  return { ...(await creditNote(id)), email: emailed };
}

async function creditNote(id) {
  const { rows: [c] } = await pool.query(
    `SELECT c.*, t.name AS tenant_name, i.invoice_number FROM control.platform_credit_notes c
       LEFT JOIN control.tenants t ON t.id = c.tenant_id LEFT JOIN control.platform_invoices i ON i.id = c.invoice_id WHERE c.id = $1`, [id]);
  if (!c) throw err(404, 'Credit note not found.');
  return c;
}
async function creditNotes({ tenantId, limit = 100 } = {}) {
  const args = [Math.min(Math.max(Number(limit) || 100, 1), 500)];
  if (tenantId) args.push(tenantId);
  const { rows } = await pool.query(
    `SELECT c.*, t.name AS tenant_name, i.invoice_number FROM control.platform_credit_notes c
       LEFT JOIN control.tenants t ON t.id = c.tenant_id LEFT JOIN control.platform_invoices i ON i.id = c.invoice_id
      ${tenantId ? 'WHERE c.tenant_id = $2' : ''} ORDER BY c.issue_date DESC, c.credit_note_number DESC LIMIT $1`, args);
  return rows;
}

// ── subscription invoicing (practices AureonCare bills itself) ────────────────────────────
/**
 * What a practice is owed an invoice for in the billing period starting `periodStart`
 * (a 1st of the month). Returns { draft } or { skip: reason }.
 *
 * Practices billed by Stripe are skipped (Stripe invoices them; payments arrive as events).
 * A plan switch takes effect on billing from the next period (services/planSwitch.js), and the
 * daily job applies due switches before invoicing, so the plan on the subscription is the one
 * to bill. A trial that ends inside the period is billed for the days after it ends.
 */
async function subscriptionDraft(q, sub, periodStart) {
  if (sub.stripe_subscription_id) return { skip: 'Billed by Stripe' };
  if (!sub.plan_id) return { skip: 'No plan' };
  if (['canceled', 'cancelled', 'suspended', 'trial_expired', 'incomplete_expired'].includes(sub.status)) return { skip: `Subscription ${sub.status}` };
  const price = toMinor(sub.price);
  if (!(price > 0)) return { skip: 'Free plan' };
  const months = monthsFor(sub.billing_cycle);
  const periodEnd = addDays(addMonths(periodStart, months), -1);
  // Already invoiced: a subscription invoice whose period covers this one.
  const { rows: covered } = await q.query(
    `SELECT invoice_number FROM control.platform_invoices
      WHERE tenant_id = $1 AND kind = 'subscription' AND status <> 'void' AND period_start <= $2 AND period_end >= $2`,
    [sub.tenant_id, periodStart]);
  if (covered.length) return { skip: `Already invoiced (${covered[0].invoice_number})` };
  if (sub.created_at && toYmd(sub.created_at) > periodEnd) return { skip: 'Not yet subscribed in this period' };
  let from = periodStart;
  const trialEnd = sub.trial_end ? new Date(sub.trial_end).toISOString().slice(0, 10) : null;
  if (sub.status === 'trialing' || (trialEnd && trialEnd > periodStart)) {
    if (!trialEnd) return { skip: 'On a trial with no end date' };
    if (trialEnd > periodEnd) return { skip: `On a trial until ${trialEnd}` };
    if (trialEnd > periodStart) from = trialEnd;
  }
  const total = daysBetween(periodStart, periodEnd) + 1;
  const billed = daysBetween(from, periodEnd) + 1;
  const factor = billed / total;
  const part = from !== periodStart ? ` (${from} to ${periodEnd}, ${billed} of ${total} days)` : ` (${periodStart} to ${periodEnd})`;
  const name = sub.display_name || sub.plan_name || 'Plan';
  const lines = [{ description: `${name} plan${part}`, quantity: 1, unitMinor: Math.round(price * factor), account: ACC.SUBS }];
  const extraP = Number(sub.seats || 0); const extraL = Number(sub.extra_locations || 0);
  if (extraP > 0 && toMinor(sub.extra_provider_price) > 0) {
    lines.push({ description: `Extra provider places${part}`, quantity: extraP, unitMinor: Math.round(toMinor(sub.extra_provider_price) * factor), account: ACC.ADDON });
  }
  if (extraL > 0 && toMinor(sub.extra_location_price) > 0) {
    lines.push({ description: `Extra locations${part}`, quantity: extraL, unitMinor: Math.round(toMinor(sub.extra_location_price) * factor), account: ACC.ADDON });
  }
  return { draft: { tenantId: sub.tenant_id, tenantName: sub.tenant_name, currency: cur(sub.currency || 'usd'), periodStart, periodEnd,
    lines, subtotalMinor: lines.reduce((a, l) => a + Math.round(l.quantity * l.unitMinor), 0) } };
}

async function runSubscriptionInvoicing({ period, dryRun = false, tenantIds = null, by } = {}) {
  const periodStart = period ? `${String(period).slice(0, 7)}-01` : firstOfMonth(today());
  if (!isDate(periodStart)) throw err(400, 'Give the period as YYYY-MM.');
  // Next month can be previewed (to check it before the 1st), but only issued once it has begun.
  const thisMonth = firstOfMonth(today());
  if (periodStart > (dryRun ? addMonths(thisMonth, 1) : thisMonth)) {
    throw err(400, dryRun ? 'Only this month and next month can be previewed.' : 'A future month cannot be invoiced yet. You can preview next month.');
  }
  if (!dryRun) {
    // Scheduled plan switches due by now must be applied first, so the right plan is billed.
    try { await require('./planSwitch').applyDue(pool); } catch (e) { /* best effort; reported by the cron */ }
  }
  const { rows: subs } = await pool.query(
    `SELECT s.tenant_id, s.practice_id, s.plan_id, s.plan_name, s.status, s.seats, s.trial_end, s.created_at,
            COALESCE((to_jsonb(s)->>'extra_locations')::int, 0) AS extra_locations, s.stripe_subscription_id,
            p.display_name, p.price, p.billing_cycle, p.currency,
            (to_jsonb(p)->>'extra_provider_price') AS extra_provider_price, (to_jsonb(p)->>'extra_location_price') AS extra_location_price,
            t.name AS tenant_name, t.status AS tenant_status, COALESCE(gb.no_subscription_invoices, false) AS no_invoices
       FROM control.subscriptions s JOIN control.tenants t ON t.id = s.tenant_id
       LEFT JOIN control.gl_tenant_billing gb ON gb.tenant_id = s.tenant_id
       LEFT JOIN public.subscription_plans p ON p.id = s.plan_id
      ${tenantIds && tenantIds.length ? 'WHERE s.tenant_id = ANY($1)' : ''}
      ORDER BY t.name`, tenantIds && tenantIds.length ? [tenantIds] : []);
  const out = [];
  for (const sub of subs) {
    if (sub.tenant_status && sub.tenant_status !== 'active') { out.push({ tenantId: sub.tenant_id, tenantName: sub.tenant_name, skipped: `Practice ${sub.tenant_status}` }); continue; }
    if (sub.no_invoices) { out.push({ tenantId: sub.tenant_id, tenantName: sub.tenant_name, skipped: 'Set not to be invoiced' }); continue; }
    const r = await subscriptionDraft(pool, sub, periodStart);
    if (r.skip) { out.push({ tenantId: sub.tenant_id, tenantName: sub.tenant_name, skipped: r.skip }); continue; }
    if (dryRun) { out.push({ tenantId: sub.tenant_id, tenantName: sub.tenant_name, draft: r.draft }); continue; }
    try {
      const inv = await withTx((c) => createInvoiceIn(c, {
        tenantId: sub.tenant_id, currency: r.draft.currency, lines: r.draft.lines, kind: 'subscription',
        issueDate: today(),
        periodStart: r.draft.periodStart, periodEnd: r.draft.periodEnd, by,
      }));
      const emailed = await emails().quietly(() => emails().sendInvoice(inv.id, { by }));
      out.push({ tenantId: sub.tenant_id, tenantName: sub.tenant_name, invoiceId: inv.id, invoiceNumber: inv.invoice_number, totalMinor: Number(inv.total_minor), currency: inv.currency,
        email: emailed && emailed.status });
    } catch (e) {
      if (e.code === '23505') { out.push({ tenantId: sub.tenant_id, tenantName: sub.tenant_name, skipped: 'Already invoiced' }); continue; }
      out.push({ tenantId: sub.tenant_id, tenantName: sub.tenant_name, error: e.message });
    }
  }
  return { period: periodStart.slice(0, 7), dryRun, results: out };
}

// ── Stripe and billing events → ledger ────────────────────────────────────────────────────
/** How a control.billing_events row posts. Returns null when it has nothing to post. */
function mapBillingEvent(b) {
  const amt = Number(b.amount_minor || 0);
  if (!amt || !b.currency) return null;
  const abs = Math.abs(amt);
  const d = b.detail || {};
  const t = b.event_type;
  if (t === 'invoice.paid') {
    const tax = Math.max(0, Math.min(abs, Number(d.tax || 0)));
    return [{ account: ACC.STRIPE, debit: abs }, { account: ACC.SUBS, credit: abs - tax }, ...(tax ? [{ account: ACC.TAX, credit: tax }] : [])];
  }
  if (t === 'charge.refunded') return [{ account: ACC.CONTRA, debit: abs }, { account: ACC.STRIPE, credit: abs }];
  if (t === 'subscription.proration_charge') return amt > 0
    ? [{ account: ACC.AR, debit: abs }, { account: ACC.SUBS, credit: abs }]
    : [{ account: ACC.CONTRA, debit: abs }, { account: ACC.AR, credit: abs }];
  if (t === 'subscription.proration_credit') return amt < 0
    ? [{ account: ACC.CONTRA, debit: abs }, { account: ACC.AR, credit: abs }]
    : [{ account: ACC.AR, debit: abs }, { account: ACC.SUBS, credit: abs }];
  if (t === 'adjustment.credit') return [{ account: ACC.CONTRA, debit: abs }, { account: ACC.AR, credit: abs }];
  if (t === 'adjustment.debit') return [{ account: ACC.BANK, debit: abs }, { account: ACC.OTHER_REV, credit: abs }];
  // Anything else with money: cash in or out of the Stripe balance, as other revenue.
  return amt > 0
    ? [{ account: ACC.STRIPE, debit: abs }, { account: ACC.OTHER_REV, credit: abs }]
    : [{ account: ACC.CONTRA, debit: abs }, { account: ACC.STRIPE, credit: abs }];
}

/** Post every billing event not yet in the books. Idempotent; safe to run any time. */
async function syncBillingEvents({ limit = 2000 } = {}) {
  const { rows } = await pool.query(
    `SELECT b.* FROM control.billing_events b
      WHERE b.amount_minor <> 0 AND b.currency IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM control.gl_journal_entries e WHERE e.source = 'billing_event' AND e.source_ref = b.id::text)
      ORDER BY b.occurred_at, b.id LIMIT $1`, [limit]);
  let posted = 0; const failed = [];
  for (const b of rows) {
    const lines = mapBillingEvent(b);
    if (!lines) continue;
    try {
      await withTx((c) => post(c, {
        date: new Date(b.occurred_at).toISOString().slice(0, 10), currency: b.currency, tenantId: b.tenant_id,
        source: 'billing_event', sourceRef: b.id, redate: true, by: { label: 'Stripe / billing' },
        memo: `${b.description || b.event_type} [${b.event_type}]`,
        lines: lines.map((l) => ({ ...l, tenantId: b.tenant_id })),
      }));
      posted += 1;
    } catch (e) {
      failed.push({ id: b.id, error: e.message });
    }
  }
  return { posted, failed };
}

// ── reports ───────────────────────────────────────────────────────────────────────────────
const SIGN = { asset: 1, expense: 1, liability: -1, equity: -1, revenue: -1 };

/** Currencies to offer: those of the plans AureonCare sells, plus any already in the books. */
async function currencies() {
  const { rows } = await pool.query(
    `SELECT lower(currency) AS currency FROM public.subscription_plans WHERE currency IS NOT NULL
     UNION SELECT currency FROM control.gl_journal_entries
     UNION SELECT currency FROM control.platform_invoices
     UNION SELECT lower(currency) FROM control.billing_events WHERE currency IS NOT NULL
     ORDER BY 1`);
  return rows.map((r) => r.currency).filter((c) => /^[a-z]{3}$/.test(c));
}

async function balances({ from = null, to = null, currency }) {
  const { rows } = await pool.query(
    `SELECT a.code, a.name, a.type, a.subtype,
            COALESCE(SUM(l.debit_minor),0)::bigint AS debit, COALESCE(SUM(l.credit_minor),0)::bigint AS credit
       FROM control.gl_accounts a
       LEFT JOIN control.gl_journal_lines l ON l.account_code = a.code
        AND EXISTS (SELECT 1 FROM control.gl_journal_entries e WHERE e.id = l.entry_id AND e.currency = $1
                     AND ($2::date IS NULL OR e.entry_date >= $2) AND ($3::date IS NULL OR e.entry_date <= $3))
      GROUP BY a.code, a.name, a.type, a.subtype ORDER BY a.code`, [cur(currency), from, to]);
  return rows.map((r) => {
    const debit = Number(r.debit); const credit = Number(r.credit);
    return { code: r.code, name: r.name, type: r.type, subtype: r.subtype, debit, credit, balance: (debit - credit) * SIGN[r.type] };
  });
}

async function trialBalance({ asOf, currency }) {
  const rows = (await balances({ to: isDate(asOf) ? asOf : today(), currency })).filter((r) => r.debit || r.credit);
  const lines = rows.map((r) => {
    const net = r.debit - r.credit;
    return { ...r, debitBalance: net > 0 ? net : 0, creditBalance: net < 0 ? -net : 0 };
  });
  const td = lines.reduce((a, l) => a + l.debitBalance, 0);
  const tc = lines.reduce((a, l) => a + l.creditBalance, 0);
  return { asOf: isDate(asOf) ? asOf : today(), currency: cur(currency), lines, totals: { debit: td, credit: tc }, balanced: td === tc };
}

async function profitAndLoss({ from, to, currency }) {
  const f = isDate(from) ? from : `${today().slice(0, 4)}-01-01`;
  const t = isDate(to) ? to : today();
  const rows = (await balances({ from: f, to: t, currency })).filter((r) => (r.type === 'revenue' || r.type === 'expense') && (r.debit || r.credit));
  const revenue = rows.filter((r) => r.type === 'revenue' && r.subtype !== 'contra');
  const contra = rows.filter((r) => r.type === 'revenue' && r.subtype === 'contra');
  const expenses = rows.filter((r) => r.type === 'expense');
  const sum = (xs) => xs.reduce((a, r) => a + r.balance, 0);
  const gross = sum(revenue); const less = sum(contra); // contra balance is negative (debit-normal in a revenue account)
  const netRevenue = gross + less;
  const totalExpenses = sum(expenses);
  return { from: f, to: t, currency: cur(currency), revenue, contra, expenses,
    totals: { grossRevenue: gross, reductions: less, netRevenue, expenses: totalExpenses, netIncome: netRevenue - totalExpenses } };
}

async function balanceSheet({ asOf, currency }) {
  const t = isDate(asOf) ? asOf : today();
  const yearStart = `${t.slice(0, 4)}-01-01`;
  const all = await balances({ to: t, currency });
  const pick = (type) => all.filter((r) => r.type === type && (r.debit || r.credit));
  const assets = pick('asset'); const liabilities = pick('liability'); const equity = pick('equity');
  const sum = (xs) => xs.reduce((a, r) => a + r.balance, 0);
  const lifetime = all.filter((r) => r.type === 'revenue').reduce((a, r) => a + r.balance, 0)
    - all.filter((r) => r.type === 'expense').reduce((a, r) => a + r.balance, 0);
  const ytd = (await profitAndLoss({ from: yearStart, to: t, currency })).totals.netIncome;
  const earlier = lifetime - ytd;
  const totalAssets = sum(assets); const totalLiab = sum(liabilities);
  const totalEquity = sum(equity) + lifetime;
  return { asOf: t, currency: cur(currency), assets, liabilities, equity,
    earnings: { priorYears: earlier, currentYear: ytd },
    totals: { assets: totalAssets, liabilities: totalLiab, equity: totalEquity, liabilitiesAndEquity: totalLiab + totalEquity },
    balanced: totalAssets === totalLiab + totalEquity };
}

async function accountLedger({ code, from, to, currency, tenantId }) {
  const { rows: [a] } = await pool.query('SELECT * FROM control.gl_accounts WHERE code = $1', [code]);
  if (!a) throw err(404, 'Account not found.');
  const f = isDate(from) ? from : `${today().slice(0, 4)}-01-01`;
  const t = isDate(to) ? to : today();
  const c = cur(currency);
  const tf = tenantId ? 'AND l.tenant_id = $4' : '';
  const args = [code, c, f]; if (tenantId) args.push(tenantId);
  const { rows: [o] } = await pool.query(
    `SELECT COALESCE(SUM(l.debit_minor - l.credit_minor),0)::bigint AS net FROM control.gl_journal_lines l
       JOIN control.gl_journal_entries e ON e.id = l.entry_id
      WHERE l.account_code = $1 AND e.currency = $2 AND e.entry_date < $3 ${tf}`, args);
  const args2 = [code, c, f, t]; if (tenantId) args2.push(tenantId);
  const { rows } = await pool.query(
    `SELECT e.id AS entry_id, e.entry_number, e.entry_date, e.memo, e.source, l.description, l.debit_minor, l.credit_minor,
            l.tenant_id, tn.name AS tenant_name
       FROM control.gl_journal_lines l JOIN control.gl_journal_entries e ON e.id = l.entry_id
       LEFT JOIN control.tenants tn ON tn.id = l.tenant_id
      WHERE l.account_code = $1 AND e.currency = $2 AND e.entry_date BETWEEN $3 AND $4 ${tenantId ? 'AND l.tenant_id = $5' : ''}
      ORDER BY e.entry_date, e.entry_number, l.line_no`, args2);
  const sign = SIGN[a.type];
  let run = Number(o.net) * sign;
  const opening = run;
  const lines = rows.map((r) => {
    const d = Number(r.debit_minor); const cr = Number(r.credit_minor);
    run += (d - cr) * sign;
    return { ...r, debit_minor: d, credit_minor: cr, balance: run };
  });
  return { account: a, from: f, to: t, currency: c, opening, closing: run, lines };
}

/** Per practice: balance on 1100 (from the books) and invoice aging (from open invoices). */
async function receivables({ asOf, currency }) {
  const t = isDate(asOf) ? asOf : today();
  const c = cur(currency);
  const { rows: bal } = await pool.query(
    `SELECT l.tenant_id, tn.name AS tenant_name, SUM(l.debit_minor - l.credit_minor)::bigint AS balance
       FROM control.gl_journal_lines l JOIN control.gl_journal_entries e ON e.id = l.entry_id
       LEFT JOIN control.tenants tn ON tn.id = l.tenant_id
      WHERE l.account_code = '1100' AND e.currency = $1 AND e.entry_date <= $2
      GROUP BY l.tenant_id, tn.name`, [c, t]);
  const { rows: inv } = await pool.query(
    `SELECT tenant_id, due_date, total_minor - paid_minor - credited_minor - written_off_minor AS open
       FROM control.platform_invoices WHERE currency = $1 AND status IN ('open','partially_paid') AND issue_date <= $2`, [c, t]);
  const map = new Map();
  for (const b of bal) map.set(b.tenant_id || 'none', { tenantId: b.tenant_id, tenantName: b.tenant_name || '(no practice)', balance: Number(b.balance),
    current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90: 0, openInvoices: 0 });
  for (const i of inv) {
    const key = i.tenant_id;
    if (!map.has(key)) map.set(key, { tenantId: key, tenantName: '', balance: 0, current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90: 0, openInvoices: 0 });
    const r = map.get(key);
    const late = daysBetween(toYmd(i.due_date), t);
    const amt = Number(i.open);
    r.openInvoices += 1;
    if (late <= 0) r.current += amt; else if (late <= 30) r.d1_30 += amt; else if (late <= 60) r.d31_60 += amt;
    else if (late <= 90) r.d61_90 += amt; else r.d90 += amt;
  }
  const rows = [...map.values()].filter((r) => r.balance || r.openInvoices).sort((a, b) => b.balance - a.balance);
  const totals = rows.reduce((a, r) => { for (const k of ['balance', 'current', 'd1_30', 'd31_60', 'd61_90', 'd90']) a[k] += r[k]; return a; },
    { balance: 0, current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90: 0 });
  return { asOf: t, currency: c, rows, totals };
}

/** A practice's statement: everything on its receivable, with a running balance. */
async function statement({ tenantId, from, to, currency }) {
  const prof = await billingProfile(pool, tenantId);
  const led = await accountLedger({ code: ACC.AR, from, to, currency, tenantId });
  const { rows: open } = await pool.query(
    `SELECT id, invoice_number, issue_date, due_date, total_minor, total_minor - paid_minor - credited_minor - written_off_minor AS balance_minor
       FROM control.platform_invoices WHERE tenant_id = $1 AND currency = $2 AND status IN ('open','partially_paid') ORDER BY due_date`,
    [tenantId, cur(currency)]);
  return { practice: prof, from: led.from, to: led.to, currency: led.currency, opening: led.opening, closing: led.closing,
    lines: led.lines.map((l) => ({ date: l.entry_date, entryNumber: l.entry_number, memo: l.memo, description: l.description,
      charge: l.debit_minor, credit: l.credit_minor, balance: l.balance, source: l.source })),
    openInvoices: open.map((o) => ({ ...o, total_minor: Number(o.total_minor), balance_minor: Number(o.balance_minor) })) };
}

async function overview({ currency }) {
  const c = cur(currency);
  const t = today();
  const monthStart = firstOfMonth(t);
  const tb = await balances({ to: t, currency: c });
  const val = (code) => (tb.find((r) => r.code === code) || { balance: 0 }).balance;
  const mtd = await profitAndLoss({ from: monthStart, to: t, currency: c });
  const ytd = await profitAndLoss({ from: `${t.slice(0, 4)}-01-01`, to: t, currency: c });
  const { rows: [o] } = await pool.query(
    `SELECT COUNT(*) FILTER (WHERE status IN ('open','partially_paid'))::int AS open_count,
            COUNT(*) FILTER (WHERE status IN ('open','partially_paid') AND due_date < current_date)::int AS overdue_count,
            COALESCE(SUM(total_minor - paid_minor - credited_minor - written_off_minor) FILTER (WHERE status IN ('open','partially_paid') AND due_date < current_date),0)::bigint AS overdue_minor
       FROM control.platform_invoices WHERE currency = $1`, [c]);
  const { rows: [u] } = await pool.query(
    `SELECT COUNT(*)::int AS n FROM control.billing_events b WHERE b.amount_minor <> 0 AND b.currency IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM control.gl_journal_entries e WHERE e.source = 'billing_event' AND e.source_ref = b.id::text)`);
  return { currency: c, asOf: t,
    cash: val(ACC.BANK) + val(ACC.STRIPE), bank: val(ACC.BANK), stripe: val(ACC.STRIPE),
    receivable: val(ACC.AR), taxPayable: val(ACC.TAX),
    revenueMonth: mtd.totals.netRevenue, netIncomeMonth: mtd.totals.netIncome,
    revenueYear: ytd.totals.netRevenue, netIncomeYear: ytd.totals.netIncome,
    openInvoices: o.open_count, overdueInvoices: o.overdue_count, overdueMinor: Number(o.overdue_minor),
    unpostedEvents: u.n };
}

async function exportJournalCsv({ from, to, currency }) {
  const args = []; const where = [];
  if (isDate(from)) { args.push(from); where.push(`e.entry_date >= $${args.length}`); }
  if (isDate(to)) { args.push(to); where.push(`e.entry_date <= $${args.length}`); }
  if (currency) { args.push(cur(currency)); where.push(`e.currency = $${args.length}`); }
  const { rows } = await pool.query(
    `SELECT e.entry_number, e.entry_date, e.currency, e.memo, e.source, e.source_ref, l.line_no, l.account_code, a.name AS account_name,
            a.type AS account_type, l.debit_minor, l.credit_minor, tn.name AS practice, l.description, e.created_by_label, e.created_at
       FROM control.gl_journal_lines l JOIN control.gl_journal_entries e ON e.id = l.entry_id
       JOIN control.gl_accounts a ON a.code = l.account_code LEFT JOIN control.tenants tn ON tn.id = l.tenant_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY e.entry_date, e.entry_number, l.line_no`, args);
  // Spreadsheet formula injection: a cell starting with = + - @ is prefixed with '.
  const esc = (v) => {
    let s = v == null ? '' : String(v instanceof Date ? v.toISOString() : v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const head = ['entry_number', 'date', 'currency', 'description', 'source', 'source_ref', 'line', 'account', 'account_name', 'account_type',
    'debit', 'credit', 'practice', 'line_description', 'posted_by', 'posted_at'];
  const body = rows.map((r) => [r.entry_number, toYmd(r.entry_date), r.currency.toUpperCase(), r.memo, r.source, r.source_ref, r.line_no,
    r.account_code, r.account_name, r.account_type, (Number(r.debit_minor) / 100).toFixed(2), (Number(r.credit_minor) / 100).toFixed(2),
    r.practice, r.description, r.created_by_label, r.created_at].map(esc).join(','));
  return [head.join(','), ...body].join('\n') + '\n';
}

// ── printable documents ───────────────────────────────────────────────────────────────────
const h = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (minor, c) => {
  try { return new Intl.NumberFormat('en-GB', { style: 'currency', currency: String(c).toUpperCase() }).format(Number(minor) / 100); }
  catch { return `${(Number(minor) / 100).toFixed(2)} ${String(c).toUpperCase()}`; }
};
const nl = (s) => h(s).replace(/\n/g, '<br>');
function page(title, body) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${h(title)}</title><style>
body{font:13px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:#111827;max-width:800px;margin:32px auto;padding:0 24px}
h1{font-size:22px;margin:0}table{width:100%;border-collapse:collapse;margin-top:16px}
th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #e5e7eb;vertical-align:top}th{color:#6b7280;font-weight:600}
td.n,th.n{text-align:right;white-space:nowrap}.grid{display:flex;justify-content:space-between;gap:24px;margin-top:20px}
.muted{color:#6b7280}.tot td{font-weight:600}.stamp{display:inline-block;border:2px solid;padding:2px 10px;border-radius:4px;font-weight:700;margin-top:8px}
.void{color:#b91c1c}.paid{color:#047857}@media print{.noprint{display:none}body{margin:0}}
</style></head><body><p class="noprint muted">Use your browser's Print command (Ctrl+P or ⌘P) to print or save as PDF.</p>${body}</body></html>`;
}
function header(s, docTitle, number) {
  const addr = s.company_street || s.company_city
    ? [s.company_street, [s.company_postcode, s.company_city].filter(Boolean).join(' '), s.company_country].filter(Boolean).map(h).join('<br>')
    : nl(s.company_address);
  return `<div class="grid"><div><h1>${h(s.company_name)}</h1><div class="muted">${addr}${s.company_vat_id ? `<br>USt-IdNr. ${h(s.company_vat_id)}` : ''}${s.company_tax_id ? `<br>Steuernummer ${h(s.company_tax_id)}` : ''}${s.company_registration ? `<br>${h(s.company_registration)}` : ''}${s.company_email ? `<br>${h(s.company_email)}` : ''}</div></div>
<div style="text-align:right"><h1>${h(docTitle)}</h1><div>${h(number)}</div></div></div>`;
}
function billTo(b) {
  b = b || {};
  const addr = b.street || b.city ? [b.street, [b.postcode, b.city].filter(Boolean).join(' '), b.country].filter(Boolean).map(h).join('<br>') : nl(b.address);
  return `<div><div class="muted">Bill to</div><strong>${h(b.name)}</strong><br>${addr}${b.vatId ? `<br>USt-IdNr. / VAT ID ${h(b.vatId)}` : ''}${b.taxId ? `<br>Tax ID ${h(b.taxId)}` : ''}${b.email ? `<br>${h(b.email)}` : ''}${b.taxNote ? `<br><em>${h(b.taxNote)}</em>` : ''}</div>`;
}

async function invoiceHtml(id) {
  const i = await invoice(id);
  const s = await settings();
  const stamp = i.status === 'void' ? '<div class="stamp void">VOID</div>' : i.status === 'paid' ? '<div class="stamp paid">PAID</div>' : '';
  const rows = i.lines.map((l) => `<tr><td>${h(l.description)}</td><td class="n">${Number(l.quantity)}</td><td class="n">${money(l.unit_minor, i.currency)}</td><td class="n">${money(l.amount_minor, i.currency)}</td></tr>`).join('');
  const tv = { amount: money(i.balance_minor, i.currency), due: toYmd(i.due_date), number: i.invoice_number };
  const body = `${header(s, 'Invoice', i.invoice_number)}
<div class="grid">${billTo(i.bill_to)}<div style="text-align:right"><div><span class="muted">Issued</span> ${h(toYmd(i.issue_date))}</div><div><span class="muted">Due</span> ${h(toYmd(i.due_date))}</div>${i.period_start ? `<div><span class="muted">Period</span> ${h(toYmd(i.period_start))} to ${h(toYmd(i.period_end))}</div>` : `<div><span class="muted">Service date</span> ${h(toYmd(i.issue_date))}</div>`}${stamp}</div></div>
<table><thead><tr><th>Description</th><th class="n">Qty</th><th class="n">Unit price</th><th class="n">Amount</th></tr></thead><tbody>${rows}</tbody>
<tfoot><tr><td colspan="3" class="n">Subtotal</td><td class="n">${money(i.subtotal_minor, i.currency)}</td></tr>
<tr><td colspan="3" class="n">${h(i.tax_label || 'Tax')} ${Number(i.tax_rate)}%</td><td class="n">${money(i.tax_minor, i.currency)}</td></tr>
<tr class="tot"><td colspan="3" class="n">Total</td><td class="n">${money(i.total_minor, i.currency)}</td></tr>
${Number(i.paid_minor) ? `<tr><td colspan="3" class="n">Paid</td><td class="n">−${money(i.paid_minor, i.currency)}</td></tr>` : ''}
${Number(i.credited_minor) ? `<tr><td colspan="3" class="n">Credited</td><td class="n">−${money(i.credited_minor, i.currency)}</td></tr>` : ''}
${Number(i.written_off_minor) ? `<tr><td colspan="3" class="n">Written off</td><td class="n">−${money(i.written_off_minor, i.currency)}</td></tr>` : ''}
<tr class="tot"><td colspan="3" class="n">Amount due</td><td class="n">${money(i.balance_minor, i.currency)}</td></tr></tfoot></table>
${i.tax_exemption_reason ? `<p><em>${h(i.tax_exemption_reason)}</em></p>` : ''}${i.notes ? `<p>${nl(i.notes)}</p>` : ''}${Number(i.balance_minor) > 0 ? `<p><strong>Zahlung / How to pay</strong><br>${nl(T.howToPay(s, tv))}</p>` : ''}
<p class="muted">${nl(T.footer(s, tv))}</p>${T.account(s) ? `<p class="muted" style="text-align:center;font-size:12px">${h(T.account(s))}</p>` : ''}`;
  return page(`Invoice ${i.invoice_number}`, body);
}

async function creditNoteHtml(id) {
  const c = await creditNote(id);
  const s = await settings();
  const prof = await billingProfile(pool, c.tenant_id);
  const b = c.bill_to || require('./eInvoice').buyerFrom(prof);
  const body = `${header(s, 'Credit note', c.credit_note_number)}
<div class="grid">${billTo(b)}<div style="text-align:right"><div><span class="muted">Issued</span> ${h(toYmd(c.issue_date))}</div>${c.invoice_number ? `<div><span class="muted">Against invoice</span> ${h(c.invoice_number)}</div>` : ''}</div></div>
<table><tbody><tr><td>${h(c.reason)}</td><td class="n">${money(c.subtotal_minor, c.currency)}</td></tr>
<tr><td class="n">${h(s.tax_label)} ${Number(c.tax_rate)}%</td><td class="n">${money(c.tax_minor, c.currency)}</td></tr>
<tr class="tot"><td class="n">Total credited</td><td class="n">${money(c.total_minor, c.currency)}</td></tr></tbody></table>
${c.tax_exemption_reason ? `<p><em>${h(c.tax_exemption_reason)}</em></p>` : ''}`;
  return page(`Credit note ${c.credit_note_number}`, body);
}

async function statementHtml(opts) {
  const st = await statement(opts);
  const s = await settings();
  const p = st.practice;
  const b = { name: p.billing_name || p.name, address: p.billing_address, taxId: p.tax_id, email: p.billing_email || p.admin_email };
  const rows = st.lines.map((l) => `<tr><td>${h(toYmd(l.date))}</td><td>${h(l.memo)}</td><td class="n">${l.charge ? money(l.charge, st.currency) : ''}</td><td class="n">${l.credit ? money(l.credit, st.currency) : ''}</td><td class="n">${money(l.balance, st.currency)}</td></tr>`).join('');
  const body = `${header(s, 'Statement', `${st.from} to ${st.to}`)}<div class="grid">${billTo(b)}<div></div></div>
<table><thead><tr><th>Date</th><th>Description</th><th class="n">Charges</th><th class="n">Payments and credits</th><th class="n">Balance</th></tr></thead>
<tbody><tr><td>${h(st.from)}</td><td>Opening balance</td><td></td><td></td><td class="n">${money(st.opening, st.currency)}</td></tr>${rows}
<tr class="tot"><td>${h(st.to)}</td><td>Closing balance${st.closing < 0 ? ' (in your favour)' : ''}</td><td></td><td></td><td class="n">${money(st.closing, st.currency)}</td></tr></tbody></table>
${st.closing > 0 && T.account(s) ? `<p><strong>Zahlung / How to pay</strong><br>${h(T.account(s))}</p>` : ''}`;
  return page('Statement', body);
}

module.exports = {
  LedgerError, ACC, post, withTx, reverse, postManual, entry, journal,
  settings, updateSettings, accounts, createAccount, updateAccount, periods, closePeriod, reopenPeriod,
  billingProfile: (tenantId) => billingProfile(pool, tenantId), updateBillingProfile,
  createInvoice, invoice, invoices, voidInvoice, writeOffInvoice,
  recordPayment, payment, payments, voidPayment, createCreditNote, creditNote, creditNotes,
  runSubscriptionInvoicing, subscriptionDraft, syncBillingEvents, mapBillingEvent,
  currencies, trialBalance, profitAndLoss, balanceSheet, accountLedger, receivables, statement, overview, exportJournalCsv,
  invoiceHtml, creditNoteHtml, statementHtml, METHODS,
};
