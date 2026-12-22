/**
 * Claim status (X12 276/277): ask the payer, through the practice's clearinghouse, where a
 * submitted claim stands — received, pending, paid, denied, rejected — and keep the answer.
 *
 *   buildRequest(input)           → { body, missing }   the 276 as JSON (Optum "Medical Network Claim Status v2")
 *   parseMedicalNetwork(json)     → summary             the 277 for the billing desk
 *   parseAvaility(json)           → summary
 *   categorise(categoryCode)      → received | accepted | pending | info_requested | paid | denied | finalized | rejected | not_found | error
 *   runCheck(req, claimId, opts)  → { status, check } | { status, error, missing? }
 *   runAll(pool, { now })         the nightly sweep of submitted claims still waiting on the payer
 *   history(db, claimId)
 *
 * A denial (F2) opens a denial record on the Denials tab (one per claim) so it is worked, not missed.
 * Field names follow the published Optum and Availity schemas; they have not yet been run against a
 * live account from here (the request path is configurable as settings.claim_status_path).
 */
const CF = require('../claimFiles');
const { vendorsFor } = require('../vendorIntegrations');
const { usIdentifiersApplyFor } = require('../../utils/practiceRegion');
const { isValidNpi } = require('../eligibility/medicalNetwork');

const FINAL = new Set(['paid', 'denied', 'finalized', 'rejected']);
const RECHECK_DAYS = 3;     // nightly sweep: ask again when the last answer is this old
const FIRST_CHECK_DAYS = 2; // ...and not before the claim has been with the payer this long
const PER_PRACTICE = 100;

const ymd = (v) => {
  if (!v) return null;
  const s = String(v instanceof Date ? v.toISOString() : v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.replace(/-/g, '') : null;
};
const iso = (v) => {
  const s = String(v || '');
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return null;
};
const money = (v) => (v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const clean = (s, max = 60) => String(s || '').replace(/[^\p{L}\p{N} .'-]/gu, '').trim().slice(0, max);

/** X12 claim status category code (CSCC) → what it means for the desk. */
function categorise(code) {
  const c = String(code || '').toUpperCase();
  if (c === 'F1') return 'paid';
  if (c === 'F2') return 'denied';
  if (/^F/.test(c)) return 'finalized';           // F0 finalised, F3 revised, F3F forwarded, F4 no payment due
  if (['A3', 'A6', 'A7', 'A8'].includes(c)) return 'rejected';
  if (c === 'A4' || c === 'D0') return 'not_found';
  if (c === 'A2') return 'accepted';
  if (/^A/.test(c)) return 'received';            // A0, A1, A5
  if (c === 'P3' || /^R/.test(c)) return 'info_requested';
  if (/^P/.test(c)) return 'pending';
  if (/^E/.test(c)) return 'error';
  return 'error';
}
const LABEL = {
  received: 'Received by the payer', accepted: 'Accepted for processing', pending: 'Pending with the payer',
  info_requested: 'Payer needs more information', paid: 'Paid', denied: 'Denied', finalized: 'Finalised',
  rejected: 'Rejected', not_found: 'Payer has no record of it', error: 'Could not get a status', incomplete: 'Details missing',
};

/**
 * input: { controlNumber?, payerId, provider: { name, npi, taxId? }, subscriber: { memberId, firstName, lastName, dateOfBirth },
 *          patient? (a dependant): { firstName, lastName, dateOfBirth }, serviceDate, serviceDateTo?, amount?, claimNumber?, payerClaimNumber? }
 */
function buildRequest(input) {
  const missing = [];
  const sub = input.subscriber || {};
  if (!input.payerId) missing.push("the payer's electronic payer ID (Insurance Payers → Electronic payer ID)");
  if (!sub.memberId) missing.push("the patient's insurance member ID");
  if (!sub.firstName || !sub.lastName) missing.push("the policyholder's name");
  if (!ymd(sub.dateOfBirth)) missing.push("the policyholder's date of birth");
  if (!input.provider || !isValidNpi(input.provider.npi)) missing.push("the practice's NPI (Practice Settings → NPI, 10 digits)");
  if (!input.provider || !clean(input.provider.name)) missing.push("the practice's name");
  if (!ymd(input.serviceDate)) missing.push("the claim's date of service");
  if (missing.length) return { body: null, missing };
  const controlNumber = String(input.controlNumber || Math.floor(100000000 + Math.random() * 899999999)).slice(0, 9).padStart(9, '0');
  const body = {
    controlNumber,
    tradingPartnerServiceId: String(input.payerId).trim(),
    providers: [{
      organizationName: clean(input.provider.name, 60), npi: String(input.provider.npi), providerType: 'BillingProvider',
      ...(input.provider.taxId ? { taxId: String(input.provider.taxId).replace(/\D/g, '') } : {}),
    }],
    subscriber: {
      memberId: String(sub.memberId).trim(), firstName: clean(sub.firstName, 35), lastName: clean(sub.lastName, 60), dateOfBirth: ymd(sub.dateOfBirth),
    },
    encounter: {
      beginningDateOfService: ymd(input.serviceDate), endDateOfService: ymd(input.serviceDateTo || input.serviceDate),
      ...(money(input.amount) !== null ? { submittedAmount: Number(input.amount).toFixed(2) } : {}),
      ...(input.claimNumber ? { patientAccountNumber: String(input.claimNumber).slice(0, 38) } : {}),
      ...(input.payerClaimNumber ? { payerClaimControlNumber: String(input.payerClaimNumber).slice(0, 50) } : {}),
    },
  };
  const pt = input.patient;
  if (pt && pt.firstName && (pt.firstName !== sub.firstName || pt.lastName !== sub.lastName)) {
    body.dependent = { firstName: clean(pt.firstName, 35), lastName: clean(pt.lastName, 60), dateOfBirth: ymd(pt.dateOfBirth) };
  }
  return { body, missing: [] };
}

/** Optum's 277 (JSON): claims[].claimStatus{} — or claimStatus as a list. The most recent status wins. */
function parseMedicalNetwork(json) {
  const r = json || {};
  const errors = Array.isArray(r.errors) ? r.errors : [];
  const claims = Array.isArray(r.claims) ? r.claims : [];
  const statuses = [];
  for (const c of claims) {
    const list = Array.isArray(c.claimStatus) ? c.claimStatus : c.claimStatus ? [c.claimStatus] : [];
    for (const s of list) statuses.push({ ...s, _claim: c });
    if (Array.isArray(c.claimStatusDetails)) for (const s of c.claimStatusDetails) statuses.push({ ...s, _claim: c });
  }
  if (!statuses.length) {
    const errText = errors.map((e) => [e.description, e.followupAction].filter(Boolean).join(' — ')).filter(Boolean).join('; ');
    const notFound = errors.some((e) => /not found|no match|no record/i.test(String(e.description || '')));
    return { category: notFound ? 'not_found' : 'error', categoryCode: null, statusCode: null, statusText: errText || 'The payer did not return a status.', message: errText || null };
  }
  statuses.sort((a, b) => String(b.effectiveDate || b.statusInformationEffectiveDate || '').localeCompare(String(a.effectiveDate || a.statusInformationEffectiveDate || '')));
  const s = statuses[0];
  const cat = s.statusCategoryCode || (s.informationStatuses && s.informationStatuses[0] && s.informationStatuses[0].statusCategoryCode);
  const code = s.statusCode || (s.informationStatuses && s.informationStatuses[0] && s.informationStatuses[0].statusCode);
  const category = categorise(cat);
  const text = [s.statusCategoryCodeValue, s.statusCodeValue].filter(Boolean).join(' — ') || LABEL[category];
  return {
    category, categoryCode: cat || null, statusCode: code || null, statusText: text,
    billedAmount: money(s.totalClaimChargeAmount || s.submittedAmount),
    paidAmount: money(s.claimPaymentAmount || s.amountPaid),
    checkNumber: s.checkNumber || s.checkOrEftTraceNumber || null,
    checkDate: iso(s.checkIssueDate || s.paidDate || s.adjudicatedFinalizedDate),
    payerClaimNumber: s.tradingPartnerClaimNumber || s.payerClaimControlNumber || (s._claim && s._claim.payerClaimControlNumber) || null,
    effectiveDate: iso(s.effectiveDate || s.statusInformationEffectiveDate),
    message: null,
  };
}

/** Availity claim-statuses: claimStatuses[].statusDetails[] (newest first). */
function parseAvaility(json) {
  const r = json || {};
  const list = Array.isArray(r.claimStatuses) ? r.claimStatuses : (r.claimStatus ? [r.claimStatus] : []);
  const msgs = [...(Array.isArray(r.validationMessages) ? r.validationMessages : []), ...(Array.isArray(r.errors) ? r.errors : [])]
    .map((m) => m && (m.errorMessage || m.description || m.message)).filter(Boolean);
  if (!list.length) {
    return { category: msgs.some((m) => /not found|no match/i.test(m)) ? 'not_found' : 'error', categoryCode: null, statusCode: null,
      statusText: msgs.join('; ') || 'The payer did not return a status.', message: msgs.join('; ') || null };
  }
  const c = list[0];
  const details = (Array.isArray(c.statusDetails) ? c.statusDetails : []).slice()
    .sort((a, b) => String(b.effectiveDate || '').localeCompare(String(a.effectiveDate || '')));
  const d = details[0] || {};
  const category = categorise(d.categoryCode);
  return {
    category, categoryCode: d.categoryCode || null, statusCode: d.statusCode || null,
    statusText: [d.category, d.status].filter(Boolean).join(' — ') || LABEL[category],
    billedAmount: money(d.claimAmount || c.claimAmount), paidAmount: money(d.paymentAmount || c.paymentAmount),
    checkNumber: d.checkNumber || c.checkNumber || null, checkDate: iso(d.checkDate || d.remittanceDate || c.checkDate),
    payerClaimNumber: c.claimControlNumber || c.payerClaimNumber || null, effectiveDate: iso(d.effectiveDate), message: null,
  };
}

const present = (row) => row && ({
  id: row.id, claimId: row.claim_id, category: row.category, label: LABEL[row.category] || row.category,
  categoryCode: row.category_code, statusCode: row.status_code, statusText: row.status_text,
  billedAmount: row.billed_amount === null ? null : Number(row.billed_amount), paidAmount: row.paid_amount === null ? null : Number(row.paid_amount),
  checkNumber: row.check_number, checkDate: row.check_date ? iso(row.check_date instanceof Date ? row.check_date.toISOString() : row.check_date) : null,
  payerClaimNumber: row.payer_claim_number, effectiveDate: row.effective_date ? iso(row.effective_date instanceof Date ? row.effective_date.toISOString() : row.effective_date) : null,
  message: row.message, trigger: row.trigger, checkedBy: row.checked_by, checkedAt: row.checked_at,
});

async function store(db, claimId, s, { trigger, userId }) {
  const { rows: [row] } = await db.query(
    `INSERT INTO claim_status_checks (claim_id, category, category_code, status_code, status_text, billed_amount, paid_amount,
                                      check_number, check_date, payer_claim_number, effective_date, message, trigger, checked_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
    [claimId, s.category, s.categoryCode || null, s.statusCode || null, s.statusText ? String(s.statusText).slice(0, 1000) : null,
     s.billedAmount ?? null, s.paidAmount ?? null, s.checkNumber || null, s.checkDate || null, s.payerClaimNumber || null,
     s.effectiveDate || null, s.message ? String(s.message).slice(0, 1000) : null, trigger, userId || null]);
  if (s.category !== 'incomplete') {
    await db.query(
      `UPDATE claims SET payer_status = $2, payer_status_text = $3, payer_status_at = now(),
              payer_claim_number = COALESCE($4, payer_claim_number), updated_at = now() WHERE id = $1`,
      [claimId, s.category, s.statusText ? String(s.statusText).slice(0, 1000) : null, s.payerClaimNumber || null]);
  }
  return row;
}

/** A denied claim opens one denial record (Denials tab), with the payer's status code as the reason. */
async function openDenial(db, claim, s, userId) {
  const { rows: [exists] } = await db.query('SELECT id FROM denials WHERE claim_id = $1 LIMIT 1', [claim.id]);
  if (exists) return null;
  const n = `DEN-${String(claim.claim_number || claim.id).slice(-12)}-${Date.now().toString(36).toUpperCase().slice(-4)}`;
  const { rows: [d] } = await db.query(
    `INSERT INTO denials (denial_number, claim_id, patient_id, insurance_payer_id, denial_date, denial_amount, denied_service_date,
                          denial_reason_code, denial_reason_description, denial_category, status, priority, notes, created_by, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'Other','open','high',$10,$11,now(),now()) RETURNING id`,
    [n, claim.id, claim.patient_id, claim.insurance_payer_id, s.effectiveDate || new Date().toISOString().slice(0, 10),
     Number(claim.amount || s.billedAmount || 0), claim.service_date, s.statusCode ? `${s.categoryCode || 'F2'}:${s.statusCode}` : (s.categoryCode || 'F2'),
     s.statusText || 'Denied by the payer', 'Opened automatically from the payer\'s claim status (277).', userId ? String(userId) : 'claim-status']);
  return d.id;
}

async function runCheck(req, claimId, { trigger = 'manual' } = {}) {
  const db = req.db;
  const practiceId = (req.tenant && req.tenant.practiceId) || (req.user && req.user.practiceId) || null;
  const userId = req.user && req.user.id;
  if (!(await usIdentifiersApplyFor(db, practiceId))) return { status: 422, error: 'Claim status checks (X12 276/277) are for US payers; they are not available for this practice.' };
  const { rows: [claim] } = await db.query('SELECT * FROM claims WHERE id::text = $1::text', [claimId]);
  if (!claim) return { status: 404, error: 'Claim not found.' };
  if (!claim.patient_id) return { status: 422, error: 'The claim has no patient.' };

  const vendors = await vendorsFor(req);
  const ch = vendors.clearinghouse();
  if (!ch) return { status: 409, error: 'Claim status checks need your clearinghouse connection. An admin can switch it on under Settings → Integrations → Clearinghouse.' };
  if (!ch.capabilities.claimStatus || typeof ch.client.checkClaimStatus !== 'function') {
    return { status: 409, error: `Your clearinghouse (${ch.name}) does not offer claim status checks in AureonCare; check the claim on its portal. Settings → Integrations → Clearinghouse.` };
  }

  const p = await CF.parties(db, claim.patient_id, { payerResponsibility: claim.payer_responsibility === 'S' ? 'S' : 'P', insurancePayerId: claim.insurance_payer_id });
  const bp = await CF.billingProvider(req);
  const lines = CF.arr(claim.line_items);
  const dates = lines.map((l) => l && (l.serviceDate || l.service_date)).filter(Boolean).sort();
  const { body, missing } = buildRequest({
    payerId: p.payer.payerId, provider: bp, subscriber: p.subscriber, patient: p.patient,
    serviceDate: dates[0] || claim.service_date, serviceDateTo: dates[dates.length - 1] || claim.service_date,
    amount: claim.amount, claimNumber: claim.claim_number, payerClaimNumber: claim.payer_claim_number,
  });
  if (missing.length) {
    const row = await store(db, claim.id, { category: 'incomplete', statusText: `Missing: ${missing.join('; ')}` }, { trigger, userId });
    return { status: 422, error: 'The claim status cannot be checked yet — some details are missing.', missing, check: present(row) };
  }

  const result = await ch.client.checkClaimStatus(body);
  const s = !result.success
    ? { category: 'error', statusText: `The clearinghouse could not be reached: ${result.error || 'unknown error'}`, message: result.error || null }
    : (typeof ch.client.parseClaimStatus === 'function' ? ch.client.parseClaimStatus(result.data) : parseMedicalNetwork(result.data));
  const row = await store(db, claim.id, s, { trigger, userId });

  if (s.category === 'denied') { try { await openDenial(db, claim, s, userId); } catch (e) { console.error('[claim-status] could not open the denial:', e.message); } }
  if (s.category === 'denied' || s.category === 'rejected') {
    await db.query(`UPDATE claims SET status = $2 WHERE id = $1 AND COALESCE(lower(status), '') NOT IN ('paid', 'closed', 'void')`,
      [claim.id, s.category === 'denied' ? 'Denied' : 'Rejected']);
  }
  try {
    await vendors.logTransaction(ch.type, 'claim_status', {
      request: { controlNumber: body.controlNumber, payer: body.tradingPartnerServiceId },
      response: { category: s.category, categoryCode: s.categoryCode || null }, status: result.success ? 'success' : 'failed',
      error: result.success ? null : result.error, internalReferenceId: claim.id, patientId: claim.patient_id,
    });
  } catch { /* best-effort log */ }
  return { status: 200, check: present(row) };
}

async function history(db, claimId, limit = 20) {
  const { rows } = await db.query('SELECT * FROM claim_status_checks WHERE claim_id::text = $1::text ORDER BY checked_at DESC LIMIT $2', [claimId, limit]);
  return rows.map(present);
}

/** Claims sent to the payer that are still open and due another look. */
async function dueClaims(db, now = new Date()) {
  const { rows } = await db.query(
    `SELECT id FROM claims
      WHERE (submitted_to_clearinghouse_at IS NOT NULL OR lower(status) = 'submitted')
        AND COALESCE(submitted_to_clearinghouse_at, updated_at, created_at) <= $1::timestamptz - make_interval(days => $2)
        AND COALESCE(payer_status, '') NOT IN ('paid', 'denied', 'finalized', 'rejected')
        AND COALESCE(lower(status), '') NOT IN ('paid', 'denied', 'rejected', 'void', 'closed', 'draft')
        AND (payer_status_at IS NULL OR payer_status_at <= $1::timestamptz - make_interval(days => $3))
      ORDER BY payer_status_at NULLS FIRST, submitted_to_clearinghouse_at LIMIT $4`,
    [now, FIRST_CHECK_DAYS, RECHECK_DAYS, PER_PRACTICE]);
  return rows.map((r) => r.id);
}

async function runAll(pool, { now = new Date(), practiceId = null, budgetMs = 40000 } = {}) {
  const { makeTenantDb } = require('../../db/requestTenantDb');
  const { getTenantEntitlements } = require('../entitlements');
  const out = { practices: 0, checked: 0, paid: 0, denied: 0, rejected: 0, needsAttention: 0, skipped: 0, failed: 0 };
  const deadline = Date.now() + budgetMs;
  const { rows: tenants } = await pool.query(
    `SELECT t.practice_id, t.schema_name FROM control.tenants t
      WHERE t.status = 'active' AND t.schema_name IS NOT NULL AND t.schema_name <> 'public' AND ($1::uuid IS NULL OR t.practice_id = $1)`, [practiceId]);
  for (const t of tenants) {
    if (Date.now() > deadline) { out.skipped += 1; continue; }
    const db = makeTenantDb(pool, t.schema_name);
    try {
      const ent = await getTenantEntitlements(pool, t.practice_id).catch(() => null);
      if (ent && ent.enforcementEnabled && ent.isReadOnly) { out.skipped += 1; continue; }
      if (!(await db.query("SELECT to_regclass('claim_status_checks') AS t")).rows[0].t) { out.skipped += 1; continue; } // migration 145 not run
      const req = { db, tenant: { practiceId: t.practice_id, schemaName: t.schema_name }, user: null, app: { locals: { pool } } };
      if (!(await usIdentifiersApplyFor(db, t.practice_id))) { out.skipped += 1; continue; }
      const ch = (await vendorsFor(req)).clearinghouse();
      if (!ch || !ch.capabilities.claimStatus) { out.skipped += 1; continue; }
      const ids = await dueClaims(db, now);
      out.practices += 1;
      for (const id of ids) {
        if (Date.now() > deadline) break;
        const r = await runCheck(req, id, { trigger: 'nightly' });
        if (r.status === 409) break; // clearinghouse switched off
        if (!r.check) continue;
        out.checked += 1;
        if (r.check.category in out) out[r.check.category] += 1;
        if (['info_requested', 'not_found', 'incomplete', 'error'].includes(r.check.category)) out.needsAttention += 1;
      }
    } catch (e) {
      out.failed += 1;
      console.error(`[claim-status] practice ${t.practice_id} failed:`, e.message);
    } finally {
      db.release();
    }
  }
  return out;
}

module.exports = { buildRequest, parseMedicalNetwork, parseAvaility, categorise, runCheck, runAll, history, dueClaims, LABEL, FINAL };
