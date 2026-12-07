const express = require('express');
const identity = require('../services/identitySync');
const router = express.Router();
const { authenticate, authorize } = require('../middleware/auth');
const { sendDbError } = require('../utils/dbErrors');

// Helper function to convert snake_case to camelCase
const toCamelCase = (obj) => {
  const newObj = {};
  for (const key in obj) {
    const camelKey = key.replace(/_([a-z])/g, (g) => g[1].toUpperCase());
    newObj[camelKey] = obj[key];
  }
  return newObj;
};

// SEC-05: `providers` and `users` are identity-plane tables in `public`, scoped by
// practice_id rather than by tenant schema — which is why this file is on the
// RAW_POOL_ALLOWLIST in scripts/check-tenant-scoping.js and must NOT be routed through
// req.db. (req.db would pin search_path to the tenant schema first, so a shadow copy of
// `providers` there would be read instead of the real table — the migration-071 bug.)
//
// The scoping itself is only meaningful when the caller has a practice. `practice_id = NULL`
// is never true in SQL, so an unbound account used to match zero rows and receive an empty
// list — indistinguishable from a practice that genuinely has no providers. Say which it is.
const requirePractice = (req, res) => {
  const practiceId = req.user.practiceId ?? null;
  if (!practiceId) {
    res.status(409).json({
      error: 'Account is not linked to a practice',
      message:
        'This account is not attached to a practice, so its providers cannot be listed. ' +
        'An administrator can link it, or check /api/auth/tenant-status for details.'
    });
    return null;
  }
  return practiceId;
};

// Get all providers (requires authentication)
// Admin/receptionist can see all, doctors can only see themselves
router.get('/', authenticate, async (req, res) => {
  try {
    const pool = req.app.locals.pool;
    const userRole = req.user.role;
    const userId = req.user.id;

    let result;

    // providers.id = users.id in current schema (migration 025)
    if (userRole === 'admin' || userRole === 'receptionist' || userRole === 'nurse' || userRole === 'patient') {
      // SEC-05: providers are staff — scope to the caller's practice via users.practice_id
      // (providers.id = users.id).
      const practiceId = requirePractice(req, res);
      if (!practiceId) return;

      result = await pool.query(`
        SELECT p.*, u.status, u.role
        FROM providers p
        JOIN users u ON p.id = u.id
        WHERE EXISTS (SELECT 1 FROM public.memberships mem WHERE mem.user_id = u.id AND mem.practice_id = $1 AND mem.status = 'active')
        ORDER BY p.last_name, p.first_name ASC
      `, [practiceId]);
    } else if (userRole === 'doctor') {
      result = await pool.query(`
        SELECT p.*, u.status, u.role
        FROM providers p
        LEFT JOIN users u ON p.id = u.id
        WHERE p.id::text = $1::text
        ORDER BY p.last_name, p.first_name ASC
      `, [userId]);
    } else {
      // Other roles cannot access provider management
      return res.status(403).json({
        error: 'Access denied',
        message: 'You do not have permission to access provider management'
      });
    }

    const providers = result.rows.map(toCamelCase);
    res.json(providers);
  } catch (error) {
    console.error('Error fetching providers:', error);
    res.status(500).json({ error: 'Failed to fetch providers' });
  }
});

/**
 * The providers a booking screen may offer — every active provider in the caller's
 * practice, name and specialization only.
 *
 * WHY THIS IS SEPARATE from GET /. That route is provider MANAGEMENT, and it restricts a
 * caller whose role is `doctor` to their own record. For managing provider profiles that
 * is a defensible rule. For scheduling it is not: it meant a doctor opening the
 * appointment form saw exactly one provider in the dropdown — themselves — and could not
 * book a colleague's clinic at all. (A patient of the same practice, meanwhile, already
 * receives the full list with licence numbers and phone numbers through GET /, so the
 * restriction was never protecting provider details from the practice's own clinicians.)
 *
 * Rather than widen a permission someone may have set deliberately, this adds the narrow
 * listing scheduling actually needs. It returns FEWER fields than GET / — no licence
 * number, no contact details — so a doctor gains a colleague's name and specialty and
 * nothing else.
 *
 * Declared before GET /:id, or Express would route /bookable into it as an id.
 */
router.get('/bookable', authenticate, async (req, res) => {
  try {
    const pool = req.app.locals.pool;
    const practiceId = requirePractice(req, res);
    if (!practiceId) return;

    // providers.id = users.id (migration 025), so the join is the practice scope.
    // Inactive users are excluded: a departed clinician must not be bookable, which is the
    // one thing this list has to get right.
    const result = await pool.query(`
      SELECT p.id, p.first_name, p.last_name, p.specialization, u.role
        FROM providers p
        JOIN users u ON p.id = u.id
       WHERE EXISTS (SELECT 1 FROM public.memberships mem WHERE mem.user_id = u.id AND mem.practice_id = $1 AND mem.status = 'active')
         AND u.status = 'active'
       ORDER BY p.last_name, p.first_name ASC
    `, [practiceId]);

    res.json(result.rows.map(toCamelCase));
  } catch (error) {
    console.error('Error fetching bookable providers:', error);
    res.status(500).json({ error: 'Failed to fetch bookable providers' });
  }
});

// Get single provider (requires authentication)
router.get('/:id', authenticate, async (req, res) => {
  try {
    const pool = req.app.locals.pool;
    const userRole = req.user.role;
    const userId = req.user.id;
    const providerId = req.params.id;

    // SEC-05: only providers in the caller's practice (self always allowed). No
    // requirePractice guard here: a null practice makes the second clause never match,
    // which correctly narrows this to self-only rather than matching nothing at all.
    const result = await pool.query(
      `SELECT p.*, u.status, u.role
       FROM providers p
       JOIN users u ON p.id = u.id
       WHERE p.id::text = $1::text
         AND (p.id::text = $2::text OR EXISTS (SELECT 1 FROM public.memberships mem WHERE mem.user_id = u.id AND mem.practice_id = $3 AND mem.status = 'active'))`,
      [providerId, userId, req.user.practiceId ?? null]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Provider not found' });
    }

    const provider = result.rows[0];

    // providers.id = users.id in current schema
    if (userRole === 'doctor') {
      if (provider.id && provider.id.toString() !== userId.toString()) {
        return res.status(403).json({
          error: 'Access denied',
          message: 'You can only view your own provider information'
        });
      }
    } else if (userRole !== 'admin' && userRole !== 'receptionist' && userRole !== 'nurse') {
      // Other roles cannot access provider details
      return res.status(403).json({
        error: 'Access denied',
        message: 'You do not have permission to view provider information'
      });
    }

    res.json(toCamelCase(provider));
  } catch (error) {
    console.error('Error fetching provider:', error);
    res.status(500).json({ error: 'Failed to fetch provider' });
  }
});

// Create new provider (admin/receptionist only)
// userId / user_id in the request body is the linked users.id — becomes providers.id
router.post('/', authenticate, authorize('admin', 'receptionist'), async (req, res) => {
  const { firstName, first_name, lastName, last_name, specialization, email, phone, userId, user_id } = req.body;

  try {
    const pool = req.app.locals.pool;

    // Accept both camelCase and snake_case
    const finalFirstName = first_name || firstName || '';
    const finalLastName = last_name || lastName || '';
    const finalUserId = user_id || userId;

    if (!finalUserId) {
      return res.status(400).json({ error: 'userId is required — providers.id must equal users.id' });
    }

    // providers.id = users.id (migration 025 schema)
    const result = await pool.query(
      `INSERT INTO providers (id, first_name, last_name, specialization, email, phone, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW())
       RETURNING *`,
      [finalUserId, finalFirstName, finalLastName, specialization, email, phone]
    );
    res.status(201).json(toCamelCase(result.rows[0]));
  } catch (error) {
    console.error('Error creating provider:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to create provider')) return;
    res.status(500).json({ error: 'Failed to create provider' });
  }
});

// Update provider (admin/receptionist or own record for doctors)
router.put('/:id', authenticate, async (req, res) => {
  const { firstName, first_name, lastName, last_name, specialization, email, phone } = req.body;

  try {
    const pool = req.app.locals.pool;
    const userRole = req.user.role;
    const userId = req.user.id;
    const providerId = req.params.id;

    // Check if provider exists and get user_id — SEC-05: scope to caller's practice
    // (self always allowed). providers.id = users.id. As in GET /:id, a null practice
    // narrows this to self-only, which is the safe reading.
    const providerCheck = await pool.query(
      `SELECT p.* FROM providers p
       JOIN users u ON p.id = u.id
       WHERE p.id::text = $1::text
         AND (p.id::text = $2::text OR EXISTS (SELECT 1 FROM public.memberships mem WHERE mem.user_id = u.id AND mem.practice_id = $3 AND mem.status = 'active'))`,
      [providerId, userId, req.user.practiceId ?? null]
    );

    if (providerCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Provider not found' });
    }

    const provider = providerCheck.rows[0];

    // Check access permissions
    if (userRole === 'doctor' || userRole === 'provider') {
      // Clinicians can only update their own provider record. providers.id IS the user's id —
      // the old check compared a user_id column that does not exist, so it never refused.
      if (String(provider.id) !== String(userId)) {
        return res.status(403).json({
          error: 'Access denied',
          message: 'You can only update your own provider information'
        });
      }
    } else if (userRole !== 'admin' && userRole !== 'receptionist') {
      // Only admin, receptionist, and doctors can update provider records
      return res.status(403).json({
        error: 'Access denied',
        message: 'You do not have permission to update provider information'
      });
    }

    // Accept both camelCase and snake_case
    const finalFirstName = first_name || firstName;
    const finalLastName = last_name || lastName;

    // providers.email is the account's sign-in email (providers.id = users.id).
    if (email) {
      const refusal = await identity.checkEmailChange(pool, providerId, email,
        { id: req.user.id, role: req.user.role, practiceId: req.user.practiceId });
      if (refusal) return identity.sendIdentityError(res, refusal);
    }

    const result = await pool.query(
      `UPDATE providers
       SET first_name = COALESCE($1, first_name),
           last_name = COALESCE($2, last_name),
           specialization = COALESCE($3, specialization),
           email = COALESCE($4, email),
           phone = COALESCE($5, phone),
           updated_at = NOW()
       WHERE id::text = $6::text
       RETURNING *`,
      [
        finalFirstName,
        finalLastName,
        specialization,
        email,
        phone,
        providerId
      ]
    );

    // The provider IS the user: name, phone and email go to the account and to any chart
    // this person has as a patient.
    await identity.propagateIdentity(pool, providerId,
      { first_name: finalFirstName, last_name: finalLastName, phone, email });
    if (email) result.rows[0].email = String(email).trim().toLowerCase();

    res.json(toCamelCase(result.rows[0]));
  } catch (error) {
    if (identity.sendIdentityError(res, error.statusCode ? error : null)) return;
    console.error('Error updating provider:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to update provider')) return;
    res.status(500).json({ error: 'Failed to update provider' });
  }
});

// Delete provider (admin only)
router.delete('/:id', authenticate, authorize('admin'), async (req, res) => {
  try {
    const pool = req.app.locals.pool;
    // SEC-05: only delete a provider whose linked user is in the caller's practice.
    // Without a practice the subquery is empty and the delete quietly removes nothing,
    // reporting "not found" for what is really an unlinked account.
    const practiceId = requirePractice(req, res);
    if (!practiceId) return;

    const result = await pool.query(
      `DELETE FROM providers WHERE id::text = $1::text
         AND id IN (SELECT user_id FROM public.memberships WHERE practice_id = $2 AND status = 'active') RETURNING *`,
      [req.params.id, practiceId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Provider not found' });
    }

    res.json({ message: 'Provider deleted successfully' });
  } catch (error) {
    console.error('Error deleting provider:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to delete provider')) return;
    res.status(500).json({ error: 'Failed to delete provider' });
  }
});

module.exports = router;
