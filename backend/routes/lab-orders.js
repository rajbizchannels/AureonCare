const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireModuleAccess } = require('../middleware/modulePermissions');
const router = express.Router();
const { auditPhiRead } = require('../middleware/phiAccessLog');
router.use(authenticate);
// Fine-grained permissions, enforced. The method decides the action (GET=view,
// POST=create, PUT/PATCH=edit, DELETE=delete); an administrator edits this under
// Admin Panel -> Roles & Permissions. Absent grants fall back to the role defaults in
// utils/permissionRegistry.js, so this changes nothing until somebody edits something.
router.use(requireModuleAccess('clinical', 'lab_orders'));
router.use(require('../middleware/planEnforcement').enforceActiveBilling); // SEC-05 S11: read-only when subscription past_due/canceled
// SEC-37: vendor clients are per practice — resolved from this request's tenant.
const { vendorsFor } = require('../services/vendorIntegrations');
const fhirTrackingIntegration = require('../services/fhirTrackingIntegration');
const notificationService = require('../services/notificationService');
const { insertNumbered } = require('../utils/recordNumbers');
const { sendDbError } = require('../utils/dbErrors');

/**
 * Lab Orders API
 * Manages laboratory test orders with Labcorp integration
 */

// Get all lab orders with optional filters
router.get('/', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const { patient_id, provider_id, status } = req.query;

    let query = 'SELECT * FROM lab_orders WHERE 1=1';
    const params = [];
    let paramCount = 1;

    if (patient_id) {
      query += ` AND patient_id = $${paramCount}`;
      params.push(patient_id);
      paramCount++;
    }

    if (provider_id) {
      query += ` AND provider_id = $${paramCount}`;
      params.push(provider_id);
      paramCount++;
    }

    if (status) {
      query += ` AND status = $${paramCount}`;
      params.push(status);
      paramCount++;
    }

    query += ' ORDER BY created_at DESC';

    const result = await pool.query(query, params);

    // Fetch patient and provider names for each order
    for (const order of result.rows) {
      const patientResult = await pool.query(
        'SELECT first_name, last_name FROM users WHERE id = $1',
        [order.patient_id]
      );
      const providerResult = await pool.query(
        'SELECT first_name, last_name FROM users WHERE id = $1',
        [order.provider_id]
      );

      if (patientResult.rows.length > 0) {
        order.patient_name = `${patientResult.rows[0].first_name} ${patientResult.rows[0].last_name}`;
      }
      if (providerResult.rows.length > 0) {
        order.provider_name = `${providerResult.rows[0].first_name} ${providerResult.rows[0].last_name}`;
      }
    }

    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching lab orders:', error);
    res.status(500).json({ error: 'Failed to fetch lab orders' });
  }
});

// Get single lab order
// GET /api/lab-orders/:id/print — the lab request as a locked PDF, for a practice with no laboratory
// connected or to hand to the patient (services/labOrderPdf.js).
router.get('/:id/print', auditPhiRead('lab_order'), async (req, res) => {
  try {
    const practiceId = (req.tenant && req.tenant.practiceId) || (req.user && req.user.practice_id);
    const buf = await require('../services/labOrderPdf').pdf(req.app.locals.pool, req.db || req.app.locals.pool, practiceId, req.params.id);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="lab-request.pdf"', 'Cache-Control': 'no-store' });
    res.send(buf);
  } catch (e) {
    if (e.statusCode) return res.status(e.statusCode).json({ error: e.message });
    console.error('Error printing lab order:', e.message);
    res.status(500).json({ error: 'Failed to print the lab request' });
  }
});

router.get('/:id', auditPhiRead('lab_order'), async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const { id } = req.params;

    const result = await pool.query(
      'SELECT * FROM lab_orders WHERE id = $1',
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Lab order not found' });
    }

    const order = result.rows[0];

    // Fetch patient and provider details
    const patientResult = await pool.query(
      'SELECT first_name, last_name, email, phone FROM users WHERE id = $1',
      [order.patient_id]
    );
    const providerResult = await pool.query(
      'SELECT first_name, last_name, email FROM users WHERE id = $1',
      [order.provider_id]
    );

    if (patientResult.rows.length > 0) {
      order.patient = patientResult.rows[0];
    }
    if (providerResult.rows.length > 0) {
      order.provider = providerResult.rows[0];
    }

    res.json(order);
  } catch (error) {
    console.error('Error fetching lab order:', error);
    res.status(500).json({ error: 'Failed to fetch lab order' });
  }
});

// Create new lab order
router.post('/', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const {
      patient_id,
      provider_id,
      laboratory_id,
      linked_diagnosis_id,
      order_type,
      priority,
      diagnosis_codes,
      test_codes,
      clinical_notes,
      special_instructions,
      specimen_type,
      collection_date,
      order_status,
      order_status_date,
      frequency,
      collection_class,
      result_recipients,
      send_to_vendor
    } = req.body;
    if (send_to_vendor) {
      try { await require('../services/part2').authorizeDisclosure(req, { patientId: patient_id, purpose: 'treatment', recipient: 'Laboratory (Labcorp)', description: `Lab order${test_codes ? ` (${[].concat(test_codes).join(', ')})` : ''} with diagnosis codes`,
        scope: { flagged: req.body.part2_protected === true, entries: linked_diagnosis_id ? [{ table: 'diagnosis', id: linked_diagnosis_id }] : [],
          diagnosisCodes: Array.isArray(diagnosis_codes) ? diagnosis_codes : String(diagnosis_codes || '').split(/[\s,]+/).filter(Boolean) } }); }
      catch (e) { if (require('../services/part2').respondPart2(res, e)) return; throw e; }
    }

    // Numbered as LAB-YYYY-NNNNNN by insertNumbered below. It used to be
    // LO-<epoch ms>-<random>: unique, but not a number anyone can read out to a lab.

    // Check if new columns exist, if not add them
    try {
      // SEC-05: table/column creation moved to migrations (see migrations/tenant/001 and 072).
    } catch (err) {
      // Column might already exist, continue
      console.log('Lab orders table columns already exist or error:', err.message);
    }

    // Also update existing VARCHAR result_recipients column to JSONB if it exists
    try {
      // SEC-05: table/column creation moved to migrations (see migrations/tenant/001 and 072).
    } catch (err) {
      console.log('Could not convert result_recipients to JSONB:', err.message);
    }

    // Insert lab order
    const insertLabOrder = (q, orderNumber) => q.query(`
      INSERT INTO lab_orders (
        patient_id,
        provider_id,
        laboratory_id,
        linked_diagnosis_id,
        order_number,
        order_type,
        priority,
        status,
        diagnosis_codes,
        test_codes,
        clinical_notes,
        special_instructions,
        specimen_type,
        collection_date,
        order_status,
        order_status_date,
        frequency,
        collection_class,
        result_recipients
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
      RETURNING *
    `, [
      patient_id,
      provider_id,
      laboratory_id || null,
      linked_diagnosis_id || null,
      orderNumber,
      order_type || 'lab_test',
      priority || 'routine',
      'pending',
      JSON.stringify(diagnosis_codes || []),
      JSON.stringify(test_codes || []),
      clinical_notes,
      special_instructions,
      specimen_type,
      collection_date,
      order_status || 'one-time',
      order_status_date || null,
      frequency || null,
      collection_class || 'clinic-collect',
      result_recipients || '[]'
    ]);
    const result = await insertNumbered(
      pool, { table: 'lab_orders', column: 'order_number', prefix: 'LAB' }, insertLabOrder
    );

    const labOrder = result.rows[0];
    // 42 CFR Part 2: a lab order from the SUD program, marked as it is placed.
    if (req.body.part2_protected === true) {
      await pool.query('UPDATE lab_orders SET part2_protected = true WHERE id = $1', [labOrder.id]).catch(() => {});
      labOrder.part2_protected = true;
    }

    // Initialize FHIR tracking for lab order
    try {
      await fhirTrackingIntegration.initializeLabOrderTracking({ db: req.db,
        labOrderId: labOrder.id,
        labOrder,
        vendorName: send_to_vendor ? 'labcorp' : null,
        userId: provider_id
      });
    } catch (trackingError) {
      console.error('Error initializing lab order tracking:', trackingError);
      // Don't fail the request if tracking fails
    }

    // Send to Labcorp if requested and integration is enabled
    if (send_to_vendor && (await vendorsFor(req)).isVendorEnabled('labcorp')) {
      try {
        // Fetch full patient and provider details
        // The chart lives in `patients` (users holds staff and portal logins) — reading users
        // here sent the order with no patient name or date of birth.
        const patientResult = await pool.query(
          'SELECT id, first_name, last_name, date_of_birth, gender, mrn, phone, address FROM patients WHERE id::text = $1::text',
          [patient_id]
        );
        const providerResult = await pool.query(
          'SELECT * FROM users WHERE id = $1',
          [provider_id]
        );

        const labcorp = (await vendorsFor(req)).getLabcorp();

        const vendorOrder = {
          ...labOrder,
          patient: patientResult.rows[0],
          provider: providerResult.rows[0]
        };

        const vendorResponse = await labcorp.submitLabOrder(vendorOrder);

        if (vendorResponse.success) {
          // Update order with vendor information
          await pool.query(`
            UPDATE lab_orders
            SET
              vendor_order_id = $1,
              vendor_status = $2,
              sent_to_vendor_at = $3,
              vendor_response = $4,
              status = 'sent_to_lab'
            WHERE id = $5
          `, [
            vendorResponse.vendorOrderId,
            vendorResponse.status,
            vendorResponse.submittedAt,
            JSON.stringify(vendorResponse.response),
            labOrder.id
          ]);

          labOrder.vendor_order_id = vendorResponse.vendorOrderId;
          labOrder.vendor_status = vendorResponse.status;
          labOrder.status = 'sent_to_lab';

          // Log transaction
          await (await vendorsFor(req)).logTransaction('labcorp', 'lab_order_submit', {
            request: vendorOrder,
            response: vendorResponse.response,
            status: 'success',
            externalId: vendorResponse.vendorOrderId,
            internalReferenceId: labOrder.id,
            patientId: patient_id
          });

          // Record vendor interaction in FHIR tracking
          try {
            await fhirTrackingIntegration.recordLabOrderVendorInteraction({ db: req.db,
              labOrderId: labOrder.id,
              vendorName: 'labcorp',
              vendorTrackingId: vendorResponse.vendorOrderId,
              vendorStatus: vendorResponse.status,
              vendorResponse: vendorResponse.response,
              success: true,
              userId: provider_id
            });

            // Update tracking status to sent_to_lab
            await fhirTrackingIntegration.updateLabOrderTracking({ db: req.db,
              labOrderId: labOrder.id,
              status: 'sent_to_lab',
              statusReason: 'Sent to Labcorp',
              vendorStatus: vendorResponse.status,
              vendorTrackingId: vendorResponse.vendorOrderId,
              userId: provider_id
            });
          } catch (trackingError) {
            console.error('Error recording lab order vendor interaction in tracking:', trackingError);
          }
        } else {
          // Log failed transaction
          await (await vendorsFor(req)).logTransaction('labcorp', 'lab_order_submit', {
            request: vendorOrder,
            response: vendorResponse.response,
            status: 'failed',
            error: vendorResponse.error,
            internalReferenceId: labOrder.id,
            patientId: patient_id
          });

          labOrder.vendor_error = vendorResponse.error;

          // Record error in FHIR tracking
          try {
            await fhirTrackingIntegration.recordLabOrderError({ db: req.db,
              labOrderId: labOrder.id,
              errorMessage: vendorResponse.error,
              errorDetails: { response: vendorResponse.response },
              vendorName: 'labcorp',
              vendorResponse: vendorResponse.response,
              userId: provider_id
            });
          } catch (trackingError) {
            console.error('Error recording lab order error in tracking:', trackingError);
          }
        }
      } catch (vendorError) {
        console.error('Error sending to Labcorp:', vendorError);
        labOrder.vendor_error = vendorError.message;

        // Record error in FHIR tracking
        try {
          await fhirTrackingIntegration.recordLabOrderError({ db: req.db,
            labOrderId: labOrder.id,
            errorMessage: vendorError.message,
            errorDetails: { stack: vendorError.stack },
            vendorName: 'labcorp',
            userId: provider_id
          });
        } catch (trackingError) {
          console.error('Error recording lab order error in tracking:', trackingError);
        }
      }
    }

    res.status(201).json(labOrder);

    // Send notifications (non-blocking)
    notificationService.dispatch(pool, 'lab_order.created', {
      order: labOrder,
      patient_id,
      provider_id,
    }).catch(() => {});
  } catch (error) {
    console.error('Error creating lab order:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to create lab order')) return;
    res.status(500).json({ error: 'Failed to create lab order' });
  }
});

// Update lab order
router.put('/:id', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const { id } = req.params;
    const {
      status,
      priority,
      laboratory_id,
      linked_diagnosis_id,
      diagnosis_codes,
      test_codes,
      clinical_notes,
      special_instructions,
      order_status,
      order_status_date,
      frequency,
      collection_class,
      result_recipients,
      results_data,
      results_reviewed_by
    } = req.body;

    const result = await pool.query(`
      UPDATE lab_orders
      SET
        status = COALESCE($1, status),
        priority = COALESCE($2, priority),
        laboratory_id = COALESCE($3, laboratory_id),
        linked_diagnosis_id = COALESCE($4, linked_diagnosis_id),
        diagnosis_codes = COALESCE($5, diagnosis_codes),
        test_codes = COALESCE($6, test_codes),
        clinical_notes = COALESCE($7, clinical_notes),
        special_instructions = COALESCE($8, special_instructions),
        order_status = COALESCE($9, order_status),
        order_status_date = COALESCE($10, order_status_date),
        frequency = COALESCE($11, frequency),
        collection_class = COALESCE($12, collection_class),
        result_recipients = COALESCE($13, result_recipients),
        results_data = COALESCE($14, results_data),
        results_received_at = CASE WHEN $14 IS NOT NULL THEN CURRENT_TIMESTAMP ELSE results_received_at END,
        results_reviewed_by = COALESCE($15, results_reviewed_by),
        results_reviewed_at = CASE WHEN $15 IS NOT NULL THEN CURRENT_TIMESTAMP ELSE results_reviewed_at END,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $16
      RETURNING *
    `, [
      status,
      priority,
      laboratory_id,
      linked_diagnosis_id,
      diagnosis_codes ? JSON.stringify(diagnosis_codes) : null,
      test_codes ? JSON.stringify(test_codes) : null,
      clinical_notes,
      special_instructions,
      order_status,
      order_status_date,
      frequency,
      collection_class,
      result_recipients,
      results_data ? JSON.stringify(results_data) : null,
      results_reviewed_by,
      id
    ]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Lab order not found' });
    }

    const updatedLabOrder = result.rows[0];

    // Update FHIR tracking status if status changed
    if (status) {
      try {
        await fhirTrackingIntegration.updateLabOrderTracking({ db: req.db,
          labOrderId: id,
          status,
          statusReason: 'Manual update',
          userId: req.user?.id || null
        });
      } catch (trackingError) {
        console.error('Error updating lab order tracking:', trackingError);
        // Don't fail the request if tracking update fails
      }
    }

    res.json(updatedLabOrder);

    // Send status change notification (non-blocking)
    if (status) {
      notificationService.dispatch(pool, 'lab_order.status_changed', {
        order: updatedLabOrder,
        patient_id: updatedLabOrder.patient_id,
        provider_id: updatedLabOrder.provider_id,
        old_status: 'previous',
      }).catch(() => {});
    }
  } catch (error) {
    console.error('Error updating lab order:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to update lab order')) return;
    res.status(500).json({ error: 'Failed to update lab order' });
  }
});

// Cancel lab order
router.delete('/:id', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const { id } = req.params;

    // Get order details
    const orderResult = await pool.query(
      'SELECT * FROM lab_orders WHERE id = $1',
      [id]
    );

    if (orderResult.rows.length === 0) {
      return res.status(404).json({ error: 'Lab order not found' });
    }

    const order = orderResult.rows[0];

    // If order was sent to vendor, try to cancel it
    if (order.vendor_order_id && (await vendorsFor(req)).isVendorEnabled('labcorp')) {
      try {
        const labcorp = (await vendorsFor(req)).getLabcorp();
        await labcorp.cancelLabOrder(order.vendor_order_id, {
          reason: req.body.reason || 'Cancelled by provider'
        });
      } catch (vendorError) {
        console.error('Error cancelling with Labcorp:', vendorError);
        // Continue with local cancellation even if vendor cancellation fails
      }
    }

    // Update status to cancelled
    await pool.query(
      'UPDATE lab_orders SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
      ['cancelled', id]
    );

    res.json({ message: 'Lab order cancelled successfully' });
  } catch (error) {
    console.error('Error cancelling lab order:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to cancel lab order')) return;
    res.status(500).json({ error: 'Failed to cancel lab order' });
  }
});

// Get lab results for an order
router.get('/:id/results', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const { id } = req.params;

    // Get order
    const orderResult = await pool.query(
      'SELECT * FROM lab_orders WHERE id = $1',
      [id]
    );

    if (orderResult.rows.length === 0) {
      return res.status(404).json({ error: 'Lab order not found' });
    }

    const order = orderResult.rows[0];

    // If order has vendor ID and Labcorp is enabled, fetch latest results
    if (order.vendor_order_id && (await vendorsFor(req)).isVendorEnabled('labcorp')) {
      try {
        const labcorp = (await vendorsFor(req)).getLabcorp();
        const vendorResults = await labcorp.getLabResults(order.vendor_order_id);

        if (vendorResults.success && vendorResults.results) {
          // Update local results
          await pool.query(`
            UPDATE lab_orders
            SET
              results_data = $1,
              results_received_at = CURRENT_TIMESTAMP,
              vendor_status = $2,
              status = 'completed',
              updated_at = CURRENT_TIMESTAMP
            WHERE id = $3
          `, [
            JSON.stringify(vendorResults.results),
            vendorResults.status,
            id
          ]);

          order.results_data = vendorResults.results;
          order.status = 'completed';
        }
      } catch (vendorError) {
        console.error('Error fetching results from Labcorp:', vendorError);
      }
    }

    res.json({
      order_id: order.id,
      order_number: order.order_number,
      status: order.status,
      results: order.results_data,
      received_at: order.results_received_at,
      reviewed_by: order.results_reviewed_by,
      reviewed_at: order.results_reviewed_at
    });
  } catch (error) {
    console.error('Error fetching lab results:', error);
    res.status(500).json({ error: 'Failed to fetch lab results' });
  }
});

module.exports = router;
