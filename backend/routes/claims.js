const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireModuleAccess } = require('../middleware/modulePermissions');
const router = express.Router();
router.use(authenticate);
// Fine-grained permissions, enforced. The method decides the action (GET=view,
// POST=create, PUT/PATCH=edit, DELETE=delete); an administrator edits this under
// Admin Panel -> Roles & Permissions. Absent grants fall back to the role defaults in
// utils/permissionRegistry.js, so this changes nothing until somebody edits something.
router.use(requireModuleAccess('rcm', 'claims'));
router.use(require('../middleware/planEnforcement').enforceActiveBilling); // SEC-05 S11: read-only when subscription past_due/canceled
// SEC-37: vendor clients are per practice — resolved from this request's tenant.
const { vendorsFor } = require('../services/vendorIntegrations');
const notificationService = require('../services/notificationService');
const { insertNumbered } = require('../utils/recordNumbers');
const { sendDbError } = require('../utils/dbErrors');
const scrubber = require('../services/claimScrubber'); // pre-submission checks (rules + AI review)

// ── Pre-submission check ("scrubbing") ──────────────────────────────────────────────────────
// POST /scrub            a claim not saved yet (the claim form, before saving): { ...claim, ai? }
// POST /:id/scrub        a saved claim; the result is stored and gates submission
// POST /:id/scrub/override { reason } — admin / billing manager accept a failed check, recorded
router.post('/scrub', async (req, res) => {
  try {
    const body = req.body || {};
    res.json({ scrub: await scrubber.scrub(req, { ...body, id: body.id || null }, { ai: body.ai !== false }) });
  } catch (error) {
    console.error('Error checking claim:', error);
    res.status(500).json({ error: 'The claim could not be checked.' });
  }
});

router.post('/:id/scrub', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool;
    const { rows: [claim] } = await pool.query('SELECT * FROM claims WHERE id::text = $1::text', [req.params.id]);
    if (!claim) return res.status(404).json({ error: 'Claim not found' });
    const result = await scrubber.scrub(req, { ...claim, payer_id: (req.body && req.body.payer_id) || null }, { ai: !(req.body && req.body.ai === false) });
    await scrubber.record(pool, claim.id, result);
    res.json({ scrub: result });
  } catch (error) {
    console.error('Error checking claim:', error);
    res.status(500).json({ error: 'The claim could not be checked.' });
  }
});

router.post('/:id/scrub/override', async (req, res) => {
  try {
    const role = req.user && req.user.role;
    if (!['admin', 'billing_manager'].includes(role)) return res.status(403).json({ error: 'Only an admin or billing manager can override a failed claim check.' });
    const reason = String((req.body && req.body.reason) || '').trim();
    if (reason.length < 10) return res.status(400).json({ error: 'Give a reason (at least 10 characters) — it is kept with the claim.' });
    const pool = req.db || req.app.locals.pool;
    const { rows: [c] } = await pool.query('SELECT scrub_status, scrubbed_at, updated_at FROM claims WHERE id::text = $1::text', [req.params.id]);
    if (!c) return res.status(404).json({ error: 'Claim not found' });
    if (!c.scrubbed_at || (c.updated_at && new Date(c.updated_at) > new Date(c.scrubbed_at))) {
      return res.status(409).json({ error: 'Check the claim first — it has changed since its last check.' });
    }
    if (c.scrub_status !== 'failed') return res.status(409).json({ error: 'Only a failed check needs an override.' });
    await pool.query('UPDATE claims SET scrub_override_by = $1, scrub_override_reason = $2 WHERE id::text = $3::text',
      [req.user.id, reason.slice(0, 1000), req.params.id]);
    res.json({ success: true });
  } catch (error) {
    console.error('Error overriding claim check:', error);
    res.status(500).json({ error: 'Could not record the override.' });
  }
});

// Get all claims
router.get('/', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const { patientId } = req.query;

    let query = `
      SELECT c.*,
             CONCAT(p.first_name, ' ', p.last_name) as patient
      FROM claims c
      LEFT JOIN patients p ON c.patient_id::text = p.id::text
    `;

    const params = [];
    if (patientId) {
      query += ` WHERE c.patient_id::text = $1::text`;
      params.push(patientId);
    }

    query += ` ORDER BY c.service_date DESC NULLS LAST, c.created_at DESC`;

    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching claims:', error);
    res.status(500).json({ error: 'Failed to fetch claims' });
  }
});

// Printing onto pre-printed ADA forms: the practice's alignment offset and a test page.
//   GET /ada-print/settings  → { offsetXmm, offsetYmm, edition }
//   PUT /ada-print/settings  { offsetXmm, offsetYmm }  (admin, billing manager)
//   GET /ada-print/alignment.pdf
router.get('/ada-print/settings', async (req, res) => {
  try { res.json(await require('../services/adaFormPrint').offsetsFor(req.app.locals.pool, req.tenant && req.tenant.practiceId)); } catch (e) {
    console.error('[claims] ADA print settings failed:', e.message); res.status(500).json({ error: 'Could not read the ADA print settings.' });
  }
});
router.put('/ada-print/settings', require('../middleware/auth').authorize('admin', 'billing_manager'), async (req, res) => {
  try { res.json(await require('../services/adaFormPrint').saveOffsets(req.app.locals.pool, req.tenant && req.tenant.practiceId, req.body || {})); } catch (e) {
    if (e.status === 400) return res.status(400).json({ error: e.message });
    console.error('[claims] ADA print settings save failed:', e.message); res.status(500).json({ error: 'Could not save the ADA print settings.' });
  }
});
router.get('/ada-print/alignment.pdf', async (req, res) => {
  try {
    const P = require('../services/adaFormPrint');
    const offsets = await P.offsetsFor(req.app.locals.pool, req.tenant && req.tenant.practiceId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="ADA_alignment.pdf"');
    P.renderAlignment(res, offsets);
  } catch (e) {
    console.error('[claims] ADA alignment page failed:', e.message);
    if (!res.headersSent) res.status(500).json({ error: 'Could not build the alignment page.' });
  }
});

// Get single claim
// ADA Dental Claim Form data sheet (services/adaClaimForm.js): the form's numbered fields for a dental claim.
router.get('/:id/ada-form.pdf', async (req, res) => {
  try {
    const ada = require('../services/adaClaimForm');
    const d = await ada.adaData(req, req.params.id);
    if (!d) return res.status(404).json({ error: 'Claim not found' });
    // A printed claim is a disclosure to the payer like the 837 (42 CFR Part 2).
    await require('../services/part2').authorizeDisclosure(req, { patientId: d.c.patient_id, purpose: 'payment', recipient: d.p.payer.name || 'Payer', description: `ADA claim form for claim ${d.c.claim_number}`,
      scope: { entries: [{ table: 'claims', id: d.c.id }], diagnosisCodes: require('../services/claimFiles').arr(d.c.diagnosis_codes) } });
    res.setHeader('Content-Type', 'application/pdf');
    if (req.query.print === 'form') {
      // Data only, placed to print onto the pre-printed red ADA form (services/adaFormPrint.js).
      const P = require('../services/adaFormPrint');
      const offsets = await P.offsetsFor(req.app.locals.pool, req.tenant && req.tenant.practiceId);
      res.setHeader('Content-Disposition', `attachment; filename="ADA_print_${d.c.claim_number}.pdf"`);
      return P.renderOnForm(d, res, offsets);
    }
    res.setHeader('Content-Disposition', `attachment; filename="ADA_${d.c.claim_number}.pdf"`);
    ada.render(d, res);
  } catch (e) {
    if (require('../services/part2').respondPart2(res, e)) return;
    console.error('ADA form', e);
    if (!res.headersSent) res.status(500).json({ error: 'Failed to build the ADA claim form' });
  }
});

// Claim status (X12 276/277) through the practice's clearinghouse — services/claimStatus.
//   POST /:id/status-check   ask the payer now → 200 { check } | 422 { error, missing } | 409 (no clearinghouse)
//   GET  /:id/status-history  the payer's answers, newest first
const CS = require('../services/claimStatus');
router.post('/:id/status-check', async (req, res) => {
  try {
    const r = await CS.runCheck(req, req.params.id, { trigger: 'manual' });
    if (r.status !== 200) return res.status(r.status).json({ error: r.error, missing: r.missing, check: r.check });
    res.json({ check: r.check });
  } catch (e) {
    if (e.code === '42P01') return res.status(503).json({ error: 'Claim status checks need migration 145.' });
    if (e.status === 404) return res.status(404).json({ error: e.message });
    console.error('[claims] status check failed:', e.message);
    res.status(500).json({ error: 'The claim status check failed.' });
  }
});
router.get('/:id/status-history', async (req, res) => {
  try { res.json(await CS.history(req.db, req.params.id)); } catch (e) {
    if (e.code === '42P01') return res.json([]);
    console.error('[claims] status history failed:', e.message);
    res.status(500).json({ error: 'Could not read the claim status history.' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const result = await pool.query(
      'SELECT * FROM claims WHERE id::text = $1::text',
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Claim not found' });
    }
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error fetching claim:', error);
    res.status(500).json({ error: 'Failed to fetch claim' });
  }
});

/**
 * Claim-file details beyond the codes (migration 137): per-line charges and units, the rendering
 * clinician, the payer record, prior authorisation, attachments (PWK) and which payer is billed
 * (P primary, S secondary with what the primary paid). Only keys present in the body are returned.
 */
function claimExtras(body) {
  const b = body || {};
  const out = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  const json = (v) => JSON.stringify(Array.isArray(v) ? v : (typeof v === 'string' ? (() => { try { return JSON.parse(v); } catch { return []; } })() : []));
  if (has('line_items')) {
    const lines = JSON.parse(json(b.line_items)).filter((l) => l && l.code).map((l) => ({
      code: String(l.code).trim().toUpperCase().slice(0, 10),
      charge: Math.round(Number(l.charge != null ? l.charge : l.fee) * 100) / 100 || 0,
      units: Math.max(1, Math.round(Number(l.units || l.quantity) || 1)),
      modifiers: (Array.isArray(l.modifiers) ? l.modifiers : String(l.modifiers || '').split(/[\s,]+/)).map((m) => String(m).trim().toUpperCase()).filter(Boolean).slice(0, 4),
      diagnosis_pointers: (Array.isArray(l.diagnosis_pointers) ? l.diagnosis_pointers : []).map(Number).filter((n) => n >= 1 && n <= 12).slice(0, 4),
      ...(l.service_date ? { service_date: String(l.service_date).slice(0, 10) } : {}),
    }));
    out.line_items = JSON.stringify(lines);
  }
  if (has('attachments')) {
    out.attachments = JSON.stringify(JSON.parse(json(b.attachments)).filter((a) => a && (a.report_type || a.reportType)).map((a) => ({
      report_type: String(a.report_type || a.reportType).toUpperCase().slice(0, 2),
      transmission: String(a.transmission || 'BM').toUpperCase().slice(0, 2),
      control_number: String(a.control_number || a.controlNumber || '').slice(0, 80),
      description: String(a.description || '').slice(0, 200),
    })));
  }
  const text = (k, n) => { if (has(k)) out[k] = b[k] ? String(b[k]).trim().slice(0, n) : null; };
  text('prior_auth_number', 50);
  if (has('rendering_provider_id')) out.rendering_provider_id = b.rendering_provider_id || null;
  if (has('insurance_payer_id')) out.insurance_payer_id = b.insurance_payer_id || null;
  if (has('payer_responsibility')) out.payer_responsibility = b.payer_responsibility === 'S' ? 'S' : 'P';
  if (has('primary_paid_amount')) out.primary_paid_amount = b.primary_paid_amount === '' || b.primary_paid_amount == null ? null : Number(b.primary_paid_amount);
  if (has('primary_paid_date')) out.primary_paid_date = b.primary_paid_date || null;
  return out;
}

async function saveExtras(db, id, extras) {
  const keys = Object.keys(extras);
  if (!keys.length) return null;
  const casts = { line_items: '::jsonb', attachments: '::jsonb' };
  const sets = keys.map((k, i) => `${k} = $${i + 1}${casts[k] || ''}`);
  const { rows: [row] } = await db.query(
    `UPDATE claims SET ${sets.join(', ')}, updated_at = NOW() WHERE id::text = $${keys.length + 1}::text RETURNING *`,
    [...keys.map((k) => extras[k]), id]);
  return row;
}

// Create new claim
router.post('/', async (req, res) => {
  const {
    claim_number, patient_id, payer, amount, status,
    service_date, diagnosis_codes, procedure_codes, notes, preapproval_id
  } = req.body;

  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request

    const insertClaim = (q, number) => q.query(
      `INSERT INTO claims
       (claim_number, patient_id, payer, amount, status,
        service_date, diagnosis_codes, procedure_codes, notes, preapproval_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW(), NOW())
       RETURNING *`,
      [number, patient_id, payer, amount, status || 'pending',
       service_date, diagnosis_codes, procedure_codes, notes, preapproval_id || null]
    );
    // The server numbers new claims (utils/recordNumbers.js explains why the browser no
    // longer does). An explicit number is still honoured, for imports and integrations.
    const result = claim_number
      ? await insertClaim(pool, claim_number)
      : await insertNumbered(pool, { table: 'claims', column: 'claim_number', prefix: 'CLM' }, insertClaim);

    let claim = result.rows[0];
    claim = (await saveExtras(pool, claim.id, claimExtras(req.body))) || claim;

    // Submitting straight away: the claim is checked first (rules; the AI review runs from the
    // claim screen), and a claim with errors is saved but NOT sent.
    let gate = null;
    if (req.body.submitToClearinghouse) {
      const result = await scrubber.scrub(req, { ...claim, payer_id: req.body.payer_id || null }, { ai: false });
      await scrubber.record(pool, claim.id, result);
      claim.scrub = result;
      if (result.status === 'failed') {
        gate = result;
        claim.clearinghouse_error = 'Not submitted: the claim check found errors. Fix them and submit again.';
      }
    }

    // Submit through the practice's clearinghouse when requested. Only an 'api' clearinghouse
    // (Optum) takes the claim directly; with Availity or SSI Group the claim is exported as an
    // 837 file (Claims → Download 837) and uploaded there, so it is saved and flagged as such.
    const clearinghouse = !gate && req.body.submitToClearinghouse ? (await vendorsFor(req)).clearinghouse() : null;
    if (clearinghouse && clearinghouse.capabilities.claimSubmission !== 'api') {
      claim.clearinghouse_export_required = true;
      claim.clearinghouse_error = `${clearinghouse.name} receives claims as 837 file uploads: download the 837 for this claim and upload it to ${clearinghouse.name}.`;
    }
    if (clearinghouse && clearinghouse.capabilities.claimSubmission === 'api') {
      try {
        // 42 CFR Part 2: claims for a protected patient need a TPO consent (services/part2.js).
        await require('../services/part2').authorizeDisclosure(req, { patientId: patient_id, purpose: 'payment', recipient: `${clearinghouse.name} / ${payer || 'payer'}`, description: `Claim ${claim.claim_number}`,
          scope: { flagged: req.body.part2_protected === true, entries: [{ table: 'claims', id: claim.id }], diagnosisCodes: require('../services/claimFiles').arr(diagnosis_codes) } });
        // Get patient, provider, and payer details
        // The chart is in `patients` (users holds staff logins) — reading users sent the claim
        // without the patient's details.
        const patientResult = await pool.query(
          'SELECT * FROM patients WHERE id::text = $1::text',
          [patient_id]
        );
        const providerResult = await pool.query(
          'SELECT id, first_name, last_name, email, phone FROM users WHERE id::text = $1::text',
          [req.body.provider_id || (req.user && req.user.id)] // Use provider from request or current user
        );
        const payerResult = await pool.query(
          'SELECT * FROM insurance_payers WHERE id = $1',
          [req.body.payer_id]
        );

        // Parse diagnosis and procedure codes if they're strings
        const parsedDiagnosisCodes = typeof diagnosis_codes === 'string'
          ? JSON.parse(diagnosis_codes)
          : (diagnosis_codes || []);
        const parsedProcedureCodes = typeof procedure_codes === 'string'
          ? JSON.parse(procedure_codes)
          : (procedure_codes || []);

        const optum = clearinghouse.client;

        const claimData = {
          ...claim,
          patient_id: patient_id,
          provider_id: req.body.provider_id || req.userId,
          payer_id: req.body.payer_id,
          line_items: claim.line_items || [],
          prior_auth_number: claim.prior_auth_number || null,
          patient: patientResult.rows[0],
          provider: providerResult.rows[0],
          payer: payerResult.rows.length > 0 ? payerResult.rows[0] : { payer_id: payer },
          claim_type: req.body.claim_type || 'professional',
          claim_amount: amount,
          service_date: service_date,
          service_date_end: req.body.service_date_end || service_date,
          diagnosis_codes: parsedDiagnosisCodes.map(code => ({
            code: typeof code === 'string' ? code : code.code,
            display: typeof code === 'object' ? code.display : ''
          })),
          procedure_codes: parsedProcedureCodes.map(code => ({
            code: typeof code === 'string' ? code : code.code,
            display: typeof code === 'object' ? code.display : '',
            charge: typeof code === 'object' ? code.charge : 0,
            quantity: typeof code === 'object' ? code.quantity : 1
          }))
        };

        const vendorResponse = await optum.submitClaim(claimData);

        if (vendorResponse.success) {
          // Update claim with clearinghouse information
          await pool.query(`
            UPDATE claims
            SET
              clearinghouse_claim_id = $1,
              clearinghouse_status = $2,
              submitted_to_clearinghouse_at = $3,
              clearinghouse_response = $4,
              status = 'submitted'
            WHERE id = $5
          `, [
            vendorResponse.clearinghouseClaimId,
            vendorResponse.status,
            vendorResponse.submittedAt,
            JSON.stringify(vendorResponse.response),
            claim.id
          ]);

          claim.clearinghouse_claim_id = vendorResponse.clearinghouseClaimId;
          claim.clearinghouse_status = vendorResponse.status;
          claim.status = 'submitted';

          // Log transaction
          await (await vendorsFor(req)).logTransaction(clearinghouse.type, 'claim_submit', {
            request: claimData,
            response: vendorResponse.response,
            status: 'success',
            externalId: vendorResponse.clearinghouseClaimId,
            internalReferenceId: claim.id,
            patientId: patient_id
          });
        } else {
          // Log failed transaction
          await (await vendorsFor(req)).logTransaction(clearinghouse.type, 'claim_submit', {
            request: claimData,
            response: vendorResponse.response,
            status: 'failed',
            error: vendorResponse.error,
            internalReferenceId: claim.id,
            patientId: patient_id
          });

          claim.clearinghouse_error = vendorResponse.error;
        }
      } catch (vendorError) {
        console.error('Error submitting claim to the clearinghouse:', vendorError);
        claim.clearinghouse_error = vendorError.message;
        // Don't fail the request if clearinghouse submission fails
      }
    }

    res.status(201).json(claim);

    // Send notifications (non-blocking)
    notificationService.dispatch(pool, 'claim.created', { claim, patient_id }).catch(() => {});
  } catch (error) {
    console.error('Error creating claim:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to create claim')) return;
    res.status(500).json({ error: 'Failed to create claim' });
  }
});

// Update claim
router.put('/:id', async (req, res) => {
  const {
    claim_number, patient_id, payer, amount, status,
    service_date, diagnosis_codes, procedure_codes, notes
  } = req.body;

  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request

    // Marking a claim Submitted needs a clean check of what is being submitted: no changes in
    // the same request, and a check since the last change with no errors (or an override).
    if (status && /^submitted$/i.test(String(status))) {
      const { rows: [cur] } = await pool.query('SELECT status FROM claims WHERE id::text = $1::text', [req.params.id]);
      if (cur && !/^submitted$/i.test(String(cur.status || ''))) {
        const changing = [patient_id, payer, amount, service_date, diagnosis_codes, procedure_codes].some((v) => v !== undefined && v !== null)
          || Object.keys(claimExtras(req.body)).length > 0;
        if (changing) return res.status(409).json({ error: 'Save the changes and check the claim before submitting it.', scrubRequired: true });
        const blocked = await scrubber.requireCleanScrub(pool, req.params.id);
        if (blocked) return res.status(blocked.status).json(blocked.body);
      }
    }

    const result = await pool.query(
      `UPDATE claims
       SET claim_number = COALESCE($1, claim_number),
           patient_id = COALESCE($2, patient_id),
           payer = COALESCE($3, payer),
           amount = COALESCE($4, amount),
           status = COALESCE($5, status),
           service_date = COALESCE($6, service_date),
           diagnosis_codes = COALESCE($7, diagnosis_codes),
           procedure_codes = COALESCE($8, procedure_codes),
           notes = COALESCE($9, notes),
           updated_at = NOW()
       WHERE id::text = $10::text
       RETURNING *`,
      [claim_number, patient_id, payer, amount, status,
       service_date, diagnosis_codes, procedure_codes, notes, req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Claim not found' });
    }
    const updatedClaim = (await saveExtras(pool, req.params.id, claimExtras(req.body))) || result.rows[0];
    res.json(updatedClaim);

    // Send status change notification (non-blocking)
    if (status) {
      notificationService.dispatch(pool, 'claim.status_changed', {
        claim: updatedClaim,
        patient_id: updatedClaim.patient_id,
        old_status: 'previous',
      }).catch(() => {});
    }
  } catch (error) {
    console.error('Error updating claim:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to update claim')) return;
    res.status(500).json({ error: 'Failed to update claim' });
  }
});

// Delete claim
router.delete('/:id', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const result = await pool.query(
      'DELETE FROM claims WHERE id::text = $1::text RETURNING *',
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Claim not found' });
    }
    res.json({ message: 'Claim deleted successfully' });
  } catch (error) {
    console.error('Error deleting claim:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to delete claim')) return;
    res.status(500).json({ error: 'Failed to delete claim' });
  }
});

module.exports = router;