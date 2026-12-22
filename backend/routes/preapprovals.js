const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireModuleAccess } = require('../middleware/modulePermissions');
const router = express.Router();
router.use(authenticate);
// Fine-grained permissions, enforced. The method decides the action (GET=view,
// POST=create, PUT/PATCH=edit, DELETE=delete); an administrator edits this under
// Admin Panel -> Roles & Permissions. Absent grants fall back to the role defaults in
// utils/permissionRegistry.js, so this changes nothing until somebody edits something.
router.use(requireModuleAccess('rcm', 'preapprovals'));
router.use(require('../middleware/planEnforcement').enforceActiveBilling); // SEC-05 S11: read-only when subscription past_due/canceled
// SEC-37: vendor clients are per practice — resolved from this request's tenant.
const { vendorsFor } = require('../services/vendorIntegrations');
const { insertNumbered } = require('../utils/recordNumbers');
const { sendDbError } = require('../utils/dbErrors');

// Get all preapprovals
router.get('/', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const { patientId } = req.query;

    let query = `
      SELECT p.*,
             CONCAT(pat.first_name, ' ', pat.last_name) as patient_name,
             ip.name as insurance_payer_name,
             ip.payer_id as insurance_payer_code
      FROM preapprovals p
      LEFT JOIN patients pat ON p.patient_id::text = pat.id::text
      LEFT JOIN insurance_payers ip ON p.insurance_payer_id::text = ip.id::text
    `;

    const params = [];
    if (patientId) {
      query += ` WHERE p.patient_id::text = $1::text`;
      params.push(patientId);
    }

    query += ` ORDER BY p.created_at DESC`;

    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching preapprovals:', error);
    res.status(500).json({ error: 'Failed to fetch preapprovals' });
  }
});

// Get single preapproval
router.get('/:id', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const result = await pool.query(
      `SELECT p.*,
              CONCAT(pat.first_name, ' ', pat.last_name) as patient_name,
              ip.name as insurance_payer_name,
              ip.payer_id as insurance_payer_code
       FROM preapprovals p
       LEFT JOIN patients pat ON p.patient_id::text = pat.id::text
       LEFT JOIN insurance_payers ip ON p.insurance_payer_id::text = ip.id::text
       WHERE p.id::text = $1::text`,
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Preapproval not found' });
    }
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error fetching preapproval:', error);
    res.status(500).json({ error: 'Failed to fetch preapproval' });
  }
});

// Check clearinghouse integration status
router.get('/check-clearinghouse/status', async (req, res) => {
  try {
    const isOptumEnabled = (await vendorsFor(req)).isVendorEnabled('optum');
    res.json({
      hasClearinghouse: isOptumEnabled,
      clearinghouseName: isOptumEnabled ? 'Optum' : null
    });
  } catch (error) {
    console.error('Error checking clearinghouse status:', error);
    res.status(500).json({ error: 'Failed to check clearinghouse status' });
  }
});

// Create new preapproval request
router.post('/', async (req, res) => {
  let {
    preapproval_number,
    patient_id,
    insurance_payer_id,
    requested_service,
    diagnosis_codes,
    procedure_codes,
    service_start_date,
    service_end_date,
    estimated_cost,
    clinical_notes,
    submitToClearinghouse
  } = req.body;

  // Optional fields left empty in the form arrive as '' — store them as "not given" (an empty
  // string is not a date or a number to Postgres, which answered 400 and nothing was saved).
  const blank = (v) => (v === '' || v === undefined ? null : v);
  service_start_date = blank(service_start_date);
  service_end_date = blank(service_end_date);
  insurance_payer_id = blank(insurance_payer_id);
  clinical_notes = blank(clinical_notes);
  estimated_cost = blank(estimated_cost) === null || Number.isNaN(Number(estimated_cost)) ? null : Number(estimated_cost);
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const UUID = /^[0-9a-f-]{36}$/i;
  if (!patient_id || !UUID.test(String(patient_id))) return res.status(400).json({ error: 'Choose the patient.' });
  if (insurance_payer_id && !UUID.test(String(insurance_payer_id))) return res.status(400).json({ error: 'Choose the insurer from the list.' });
  if (!String(requested_service || '').trim()) return res.status(400).json({ error: 'Describe the service that needs authorisation.' });
  for (const [label, d] of [['start', service_start_date], ['end', service_end_date]]) {
    if (d && !DATE.test(String(d).slice(0, 10))) return res.status(400).json({ error: `The service ${label} date must be a date.` });
  }
  if (service_start_date && service_end_date && String(service_end_date) < String(service_start_date)) {
    return res.status(400).json({ error: 'The service end date is before the start date.' });
  }
  if (estimated_cost !== null && estimated_cost < 0) return res.status(400).json({ error: 'The estimated cost cannot be negative.' });

  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request

    // Create the preapproval record. Numbered here, as PA-YYYY-NNNNNN — the form used to
    // send `PA-<epoch ms>` (see utils/recordNumbers.js). An explicit number is honoured.
    const insertPreapproval = (q, number) => q.query(
      `INSERT INTO preapprovals
       (preapproval_number, patient_id, insurance_payer_id, requested_service,
        diagnosis_codes, procedure_codes, service_start_date, service_end_date,
        estimated_cost, clinical_notes, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'Pending', NOW(), NOW())
       RETURNING *`,
      [
        number,
        patient_id,
        insurance_payer_id,
        requested_service,
        // jsonb: an array or object from a JSON body must be serialised (pg would send an array literal).
        diagnosis_codes != null && typeof diagnosis_codes === 'object' ? JSON.stringify(diagnosis_codes) : diagnosis_codes,
        procedure_codes != null && typeof procedure_codes === 'object' ? JSON.stringify(procedure_codes) : procedure_codes,
        service_start_date,
        service_end_date,
        estimated_cost,
        clinical_notes
      ]
    );
    const result = preapproval_number
      ? await insertPreapproval(pool, preapproval_number)
      : await insertNumbered(
        pool, { table: 'preapprovals', column: 'preapproval_number', prefix: 'PA' }, insertPreapproval
      );

    const preapproval = result.rows[0];

    // Submit to the practice's clearinghouse when asked: Availity sends a 278 service review;
    // Optum is the original path below. SSI Group takes no prior-authorisation requests.
    const chForPa = submitToClearinghouse ? (await vendorsFor(req)).clearinghouse() : null;
    if (submitToClearinghouse && !(chForPa && chForPa.capabilities.priorAuth)) {
      preapproval.clearinghouse_error = chForPa
        ? `${chForPa.name} does not take prior-authorisation requests from AureonCare. Request it on the payer's or ${chForPa.name}'s portal.`
        : 'No clearinghouse is set up (Settings → Integrations → Clearinghouse).';
    }
    if (chForPa && chForPa.type === 'availity' && chForPa.capabilities.priorAuth) {
      try {
        const one = async (sql, v) => (v ? (await pool.query(sql, [v])).rows[0] || null : null);
        const patient = (await one('SELECT * FROM patients WHERE id::text = $1::text', patient_id))
          || (await one('SELECT * FROM users WHERE id::text = $1::text', patient_id));
        const provider = await one('SELECT * FROM users WHERE id::text = $1::text', req.body.provider_id || req.userId);
        const payer = await one('SELECT * FROM insurance_payers WHERE id::text = $1::text', insurance_payer_id);
        const practiceId = (req.tenant && req.tenant.practiceId) || (req.user && (req.user.practiceId || req.user.practice_id));
        const practiceNpi = practiceId
          ? ((await req.app.locals.pool.query('SELECT npi FROM public.practices WHERE id::text = $1::text', [practiceId])).rows[0] || {}).npi
          : null;
        const asList = (v) => (typeof v === 'string' ? (() => { try { return JSON.parse(v); } catch { return []; } })() : (v || []));
        const paData = {
          ...preapproval, patient, provider, payer, practice_npi: practiceNpi, service_start_date, service_end_date, clinical_notes: req.body.clinical_notes,
          diagnosis_codes: asList(diagnosis_codes).map((c) => ({ code: typeof c === 'string' ? c : c.code })),
          procedure_codes: asList(procedure_codes).map((c) => ({ code: typeof c === 'string' ? c : c.code, quantity: (c && c.quantity) || 1 })),
        };
        const r = await chForPa.client.submitServiceReview(paData);
        const vendors = await vendorsFor(req);
        if (r.success) {
          const newStatus = r.decision === 'approved' ? 'Approved' : r.decision === 'denied' ? 'Denied' : 'Submitted';
          await pool.query(`
            UPDATE preapprovals
               SET clearinghouse_request_id = $1, clearinghouse_status = $2, submitted_to_clearinghouse_at = NOW(),
                   clearinghouse_response = $3, status = $4,
                   authorization_number = COALESCE($5, authorization_number)
             WHERE id = $6`,
          [r.requestId || preapproval.preapproval_number, r.decision, JSON.stringify(r.response || {}), newStatus, r.authorizationNumber, preapproval.id]);
          Object.assign(preapproval, {
            clearinghouse_request_id: r.requestId, clearinghouse_status: r.decision, status: newStatus,
            authorization_number: r.authorizationNumber || preapproval.authorization_number,
          });
          await vendors.logTransaction('availity', 'prior_authorization', {
            request: { preapprovalId: preapproval.id }, response: r.response, status: 'success',
            externalId: r.requestId, internalReferenceId: preapproval.id, patientId: patient_id,
          });
        } else {
          preapproval.clearinghouse_error = r.error;
          await vendors.logTransaction('availity', 'prior_authorization', {
            request: { preapprovalId: preapproval.id }, response: r.response, status: 'failed', error: r.error,
            internalReferenceId: preapproval.id, patientId: patient_id,
          });
        }
      } catch (vendorError) {
        console.error('Error submitting preapproval to Availity:', vendorError.message);
        preapproval.clearinghouse_error = vendorError.message;
      }
    }

    if (chForPa && chForPa.type === 'optum' && chForPa.capabilities.priorAuth) {
      try {
        // Get patient, provider, and payer details
        const patientResult = await pool.query(
          'SELECT * FROM users WHERE id = $1',
          [patient_id]
        );
        const providerResult = await pool.query(
          'SELECT * FROM users WHERE id = $1',
          [req.body.provider_id || req.userId]
        );
        const payerResult = await pool.query(
          'SELECT * FROM insurance_payers WHERE id = $1',
          [insurance_payer_id]
        );

        // Parse diagnosis and procedure codes if they're strings
        const parsedDiagnosisCodes = typeof diagnosis_codes === 'string'
          ? JSON.parse(diagnosis_codes)
          : (diagnosis_codes || []);
        const parsedProcedureCodes = typeof procedure_codes === 'string'
          ? JSON.parse(procedure_codes)
          : (procedure_codes || []);

        const optum = (await vendorsFor(req)).getOptum();

        // Build preapproval request data
        const preapprovalData = {
          ...preapproval,
          patient_id: patient_id,
          provider_id: req.body.provider_id || req.userId,
          payer_id: insurance_payer_id,
          patient: patientResult.rows[0],
          provider: providerResult.rows[0],
          payer: payerResult.rows.length > 0 ? payerResult.rows[0] : null,
          request_type: 'prior_authorization',
          service_start_date: service_start_date,
          service_end_date: service_end_date,
          diagnosis_codes: parsedDiagnosisCodes.map(code => ({
            code: typeof code === 'string' ? code : code.code,
            display: typeof code === 'object' ? code.display : ''
          })),
          procedure_codes: parsedProcedureCodes.map(code => ({
            code: typeof code === 'string' ? code : code.code,
            display: typeof code === 'object' ? code.display : '',
            charge: typeof code === 'object' ? code.charge : estimated_cost,
            quantity: typeof code === 'object' ? code.quantity : 1
          }))
        };

        // Submit preapproval request to clearinghouse
        // Note: Using eligibility endpoint as proxy for authorization request
        // In production, you would use a dedicated prior authorization endpoint
        const vendorResponse = await optum.verifyEligibility({
          patientId: patient_id,
          payerId: payerResult.rows[0]?.payer_id,
          serviceDate: service_start_date,
          serviceCodes: parsedProcedureCodes.map(code =>
            typeof code === 'string' ? code : code.code
          )
        });

        if (vendorResponse.success) {
          // Update preapproval with clearinghouse information
          await pool.query(`
            UPDATE preapprovals
            SET
              clearinghouse_request_id = $1,
              clearinghouse_status = $2,
              submitted_to_clearinghouse_at = $3,
              clearinghouse_response = $4,
              status = 'Submitted'
            WHERE id = $5
          `, [
            vendorResponse.requestId || preapproval_number,
            vendorResponse.status || 'submitted',
            new Date(),
            JSON.stringify(vendorResponse.response),
            preapproval.id
          ]);

          preapproval.clearinghouse_request_id = vendorResponse.requestId;
          preapproval.clearinghouse_status = vendorResponse.status;
          preapproval.status = 'Submitted';

          // Log transaction
          await (await vendorsFor(req)).logTransaction('optum', 'prior_authorization', {
            request: preapprovalData,
            response: vendorResponse.response,
            status: 'success',
            externalId: vendorResponse.requestId,
            internalReferenceId: preapproval.id,
            patientId: patient_id
          });
        } else {
          // Log failed transaction
          await (await vendorsFor(req)).logTransaction('optum', 'prior_authorization', {
            request: preapprovalData,
            response: vendorResponse.response,
            status: 'failed',
            error: vendorResponse.error,
            internalReferenceId: preapproval.id,
            patientId: patient_id
          });

          preapproval.clearinghouse_error = vendorResponse.error;
        }
      } catch (vendorError) {
        console.error('Error submitting preapproval to clearinghouse:', vendorError);
        preapproval.clearinghouse_error = vendorError.message;
        // Don't fail the request if clearinghouse submission fails
      }
    }

    res.status(201).json(preapproval);
  } catch (error) {
    console.error('Error creating preapproval:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to create preapproval')) return;
    res.status(500).json({ error: 'Failed to create preapproval' });
  }
});

// Update preapproval
router.put('/:id', async (req, res) => {
  const {
    status,
    authorization_number,
    approved_by,
    approval_valid_until,
    denied_reason,
    clinical_notes
  } = req.body;

  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request

    // Build dynamic update query
    const updates = [];
    const values = [];
    let paramCount = 1;

    if (status !== undefined) {
      updates.push(`status = $${paramCount}`);
      values.push(status);
      paramCount++;
    }
    if (authorization_number !== undefined) {
      updates.push(`authorization_number = $${paramCount}`);
      values.push(authorization_number);
      paramCount++;
    }
    if (approved_by !== undefined) {
      updates.push(`approved_by = $${paramCount}`, `approved_at = NOW()`);
      values.push(approved_by);
      paramCount++;
    }
    if (approval_valid_until !== undefined) {
      updates.push(`approval_valid_until = $${paramCount}`);
      values.push(approval_valid_until);
      paramCount++;
    }
    if (denied_reason !== undefined) {
      updates.push(`denied_reason = $${paramCount}`);
      values.push(denied_reason);
      paramCount++;
    }
    if (clinical_notes !== undefined) {
      updates.push(`clinical_notes = $${paramCount}`);
      values.push(clinical_notes);
      paramCount++;
    }

    updates.push('updated_at = NOW()');
    values.push(req.params.id);

    const result = await pool.query(
      `UPDATE preapprovals
       SET ${updates.join(', ')}
       WHERE id::text = $${paramCount}::text
       RETURNING *`,
      values
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Preapproval not found' });
    }
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error updating preapproval:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to update preapproval')) return;
    res.status(500).json({ error: 'Failed to update preapproval' });
  }
});

// Delete preapproval
router.delete('/:id', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const result = await pool.query(
      'DELETE FROM preapprovals WHERE id::text = $1::text RETURNING *',
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Preapproval not found' });
    }
    res.json({ message: 'Preapproval deleted successfully' });
  } catch (error) {
    console.error('Error deleting preapproval:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to delete preapproval')) return;
    res.status(500).json({ error: 'Failed to delete preapproval' });
  }
});

module.exports = router;
