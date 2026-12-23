const express = require('express');
const { authenticate } = require('../middleware/auth');
const router = express.Router();
router.use(authenticate);
// Same permissions as the invoice payment routes (Settings → Roles & Permissions → Accounts → Payments).
const { requireModulePermission } = require('../middleware/modulePermissions');
const canView = requireModulePermission('accounts', 'payments', 'view');
const canCreate = requireModulePermission('accounts', 'payments', 'create');
const canEdit = requireModulePermission('accounts', 'payments', 'edit');
const canDelete = requireModulePermission('accounts', 'payments', 'delete');
// Card numbers and security codes must never reach our servers (Stripe takes cards).
const refuseCardData = (req, res, next) => {
  const b = req.body || {};
  if (['card_number', 'cardNumber', 'cvv', 'cvc', 'expiry_date', 'expiryDate'].some((k) => b[k] !== undefined && b[k] !== '')) {
    return res.status(400).json({ error: 'Card numbers and security codes are never accepted. Charge cards with the card reader or a pay link.' });
  }
  next();
};
router.use(require('../middleware/planEnforcement').enforceActiveBilling); // SEC-05 S11: read-only when subscription past_due/canceled
const notificationService = require('../services/notificationService');
const { sendDbError } = require('../utils/dbErrors');

// Get all payments
router.get('/', canView, async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const { patientId, claimId, status } = req.query;

    let query = `
      SELECT p.*,
             CONCAT(pat.first_name, ' ', pat.last_name) as patient_name,
             c.claim_number
      FROM payments p
      LEFT JOIN patients pat ON p.patient_id::text = pat.id::text
      LEFT JOIN claims c ON p.claim_id::text = c.id::text
      WHERE 1=1
    `;

    const params = [];
    let paramIndex = 1;

    if (patientId) {
      query += ` AND p.patient_id::text = $${paramIndex}::text`;
      params.push(patientId);
      paramIndex++;
    }

    if (claimId) {
      query += ` AND p.claim_id::text = $${paramIndex}::text`;
      params.push(claimId);
      paramIndex++;
    }

    if (status) {
      query += ` AND p.payment_status = $${paramIndex}`;
      params.push(status);
      paramIndex++;
    }

    query += ` ORDER BY p.created_at DESC`;

    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching payments:', error);
    res.status(500).json({ error: 'Failed to fetch payments' });
  }
});

// Get single payment
router.get('/:id', canView, async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const result = await pool.query(
      `SELECT p.*,
              CONCAT(pat.first_name, ' ', pat.last_name) as patient_name,
              c.claim_number
       FROM payments p
       LEFT JOIN patients pat ON p.patient_id::text = pat.id::text
       LEFT JOIN claims c ON p.claim_id::text = c.id::text
       WHERE p.id::text = $1::text`,
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Payment not found' });
    }
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error fetching payment:', error);
    res.status(500).json({ error: 'Failed to fetch payment' });
  }
});

// Create new payment
router.post('/', canCreate, refuseCardData, async (req, res) => {
  const {
    payment_number,
    patient_id,
    claim_id,
    amount,
    payment_method,
    payment_status,
    transaction_id,
    card_last_four,
    card_brand,
    payment_date,
    description,
    notes
  } = req.body;

  // This route RECORDS money received elsewhere; it charges nothing. Card numbers and security
  // codes are refused outright (they must never reach our servers: Stripe takes cards), and a card
  // payment recorded here needs the reference from the terminal that actually charged it.
  if (card_last_four != null && card_last_four !== '' && !/^\d{4}$/.test(String(card_last_four))) {
    return res.status(400).json({ error: 'card_last_four must be the last 4 digits only.' });
  }
  const cardMethod = ['credit_card', 'debit_card'].includes(String(payment_method || ''));
  if (cardMethod && (payment_status || 'pending') === 'completed' && String(transaction_id || '').trim().length < 4) {
    return res.status(400).json({ error: 'A card payment taken on another terminal needs that terminal\'s reference (authorisation code or receipt number).' });
  }

  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request

    const result = await pool.query(
      `INSERT INTO payments
       (payment_number, patient_id, claim_id, amount, payment_method, payment_status,
        transaction_id, card_last_four, card_brand, payment_date, description, notes,
        created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW(), NOW())
       RETURNING *`,
      [
        payment_number,
        patient_id,
        claim_id,
        amount,
        payment_method,
        payment_status || 'pending',
        transaction_id,
        card_last_four,
        card_brand,
        payment_date,
        description,
        notes
      ]
    );
    const payment = result.rows[0];
    res.status(201).json(payment);

    // Send notifications (non-blocking)
    notificationService.dispatch(pool, 'payment.received', { payment, patient_id }).catch(() => {});
  } catch (error) {
    console.error('Error creating payment:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to create payment')) return;
    res.status(500).json({ error: 'Failed to create payment' });
  }
});

// Update payment
router.put('/:id', canEdit, refuseCardData, async (req, res) => {
  const {
    payment_number,
    patient_id,
    claim_id,
    amount,
    payment_method,
    payment_status,
    transaction_id,
    card_last_four,
    card_brand,
    payment_date,
    description,
    notes
  } = req.body;

  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request

    const result = await pool.query(
      `UPDATE payments
       SET payment_number = COALESCE($1, payment_number),
           patient_id = COALESCE($2, patient_id),
           claim_id = COALESCE($3, claim_id),
           amount = COALESCE($4, amount),
           payment_method = COALESCE($5, payment_method),
           payment_status = COALESCE($6, payment_status),
           transaction_id = COALESCE($7, transaction_id),
           card_last_four = COALESCE($8, card_last_four),
           card_brand = COALESCE($9, card_brand),
           payment_date = COALESCE($10, payment_date),
           description = COALESCE($11, description),
           notes = COALESCE($12, notes),
           updated_at = NOW()
       WHERE id::text = $13::text
       RETURNING *`,
      [
        payment_number,
        patient_id,
        claim_id,
        amount,
        payment_method,
        payment_status,
        transaction_id,
        card_last_four,
        card_brand,
        payment_date,
        description,
        notes,
        req.params.id
      ]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Payment not found' });
    }
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error updating payment:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to update payment')) return;
    res.status(500).json({ error: 'Failed to update payment' });
  }
});

// Delete payment
router.delete('/:id', canDelete, async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const result = await pool.query(
      'DELETE FROM payments WHERE id::text = $1::text RETURNING *',
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Payment not found' });
    }
    res.json({ message: 'Payment deleted successfully' });
  } catch (error) {
    console.error('Error deleting payment:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to delete payment')) return;
    res.status(500).json({ error: 'Failed to delete payment' });
  }
});

module.exports = router;
