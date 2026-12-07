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
router.use(requireModuleAccess('patients', 'patients'));
router.use(require('../middleware/planEnforcement').enforceActiveBilling); // SEC-05 S11: read-only when subscription past_due/canceled
const { getTimezoneFromCountry } = require('../utils/timezoneUtils');
const { enforcePatientQuota } = require('../middleware/planEnforcement');
const { sendDbError } = require('../utils/dbErrors');
const identity = require('../services/identitySync');
const tenantSchema = (req) => (req.tenant && /^[a-z_][a-z0-9_]*$/.test(req.tenant.schemaName || '') ? req.tenant.schemaName : null);

// Get all patients
router.get('/', auditPhiRead('patient'), async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const result = await pool.query(`
      SELECT *,
             date_of_birth as dob
      FROM patients
      ORDER BY last_name, first_name
    `);
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching patients:', error);
    res.status(500).json({ error: 'Failed to fetch patients' });
  }
});

// Get single patient
router.get('/:id', auditPhiRead('patient'), async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const result = await pool.query(
      'SELECT * FROM patients WHERE id = $1',
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Patient not found' });
    }
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error fetching patient:', error);
    res.status(500).json({ error: 'Failed to fetch patient' });
  }
});

// Create new patient  (patient quota check runs first)
router.post('/', enforcePatientQuota, async (req, res) => {
  const {
    first_name, last_name, mrn, dob, date_of_birth, gender, phone, email,
    address, city, state, zip, insurance, insurance_id, insurance_payer_id,
    allergies, past_history, family_history, status, createUserAccount
  } = req.body;

  const client = await req.app.locals.pool.connect();

  try {
    await client.query('BEGIN');
    // SEC-05: scope this transaction to the caller's tenant schema. SET LOCAL is
    // transaction-scoped and auto-reverts on COMMIT/ROLLBACK, so the pooled
    // connection returns to the pool without leaking the tenant search_path.
    const _schema = (req.tenant && /^[a-z_][a-z0-9_]*$/.test(req.tenant.schemaName || ''))
      ? req.tenant.schemaName : 'public';
    await client.query(`SET LOCAL search_path TO ${_schema}, public, control`);

    // Use date_of_birth (database column name), fall back to dob for compatibility
    const birthDate = date_of_birth || dob;

    let userId;

    // IMPORTANT: With new schema, patient.id = user.id
    // So we must create the user FIRST to get the ID

    // Auto-create a linked user account when all required fields are present.
    // Skip silently when first_name or last_name is missing — inserting an
    // unnamed user row is the root cause of phantom unnamed patient accounts
    // showing up in GET /api/users.
    const hasName = first_name && first_name.trim() && last_name && last_name.trim();

    if (email && hasName && createUserAccount !== false) {
      // Check if user with this email already exists
      const existingUser = await client.query(
        'SELECT id FROM users WHERE email = $1',
        [email]
      );

      if (existingUser.rows.length > 0) {
        userId = existingUser.rows[0].id;
      } else {
        // No password. This used to set a random 8-character one (Math.random, not a
        // CSPRNG) that was never sent to anyone, so it could not be used and only weakened
        // the account. The patient gets access through a portal invitation instead
        // (routes/portalInvites.js), where they choose their own password.
        const passwordHash = null;

        const userResult = await client.query(
          `INSERT INTO users
           (id, email, password_hash, first_name, last_name, role, phone, status, practice_id, created_at, updated_at)
           VALUES (gen_random_uuid(), $1, $2, $3, $4, 'patient', $5, 'active', $6, NOW(), NOW())
           RETURNING id`,
          [email, passwordHash, first_name.trim(), last_name.trim(), phone, req.user && req.user.practiceId ? req.user.practiceId : null]
        );

        userId = userResult.rows[0].id;
      }
    }

    // Create patient record with user ID (patient.id = user.id)
    const patientInsertQuery = userId
      ? `INSERT INTO patients
         (id, first_name, last_name, mrn, date_of_birth, gender, phone, email,
          address, city, state, zip, insurance, insurance_id, insurance_payer_id,
          allergies, past_history, family_history, status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, NOW(), NOW())
         RETURNING *`
      // gen_random_uuid() for the id, because patients.id has NO column default and this
      // branch — a patient with no portal account — supplied none. Every attempt to add a
      // patient without an email address therefore failed with a NOT NULL violation on
      // `id` and a 500: walk-ins, children, and anyone who simply has no email, which is
      // a large share of the patients a clinic registers. The branch above works only
      // because it reuses the new portal user's id (patients.id = users.id).
      : `INSERT INTO patients
         (id, first_name, last_name, mrn, date_of_birth, gender, phone, email,
          address, city, state, zip, insurance, insurance_id, insurance_payer_id,
          allergies, past_history, family_history, status, created_at, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, NOW(), NOW())
         RETURNING *`;

    const patientInsertParams = userId
      ? [userId, first_name, last_name, mrn, birthDate, gender, phone, email,
         address, city, state, zip, insurance, insurance_id, insurance_payer_id || null,
         allergies, past_history, family_history, status || 'active']
      : [first_name, last_name, mrn, birthDate, gender, phone, email,
         address, city, state, zip, insurance, insurance_id, insurance_payer_id || null,
         allergies, past_history, family_history, status || 'active'];

    const patientResult = await client.query(patientInsertQuery, patientInsertParams);
    const newPatient = patientResult.rows[0];

    await client.query('COMMIT');
    // The chart and its account are one person: the account takes the chart's identity
    // (date of birth, gender, address… which the account row above was created without),
    // and any other practice's chart for the same account follows.
    if (userId) {
      await identity.propagateIdentity(req.app.locals.pool, userId, { ...req.body, date_of_birth: birthDate, email: undefined },
        { originSchema: tenantSchema(req) })
        .catch((e) => console.error('[patients] identity sync after create failed:', e.message));
    }
    res.status(201).json(newPatient);
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error creating patient:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to create patient')) return;
    res.status(500).json({ error: 'Failed to create patient' });
  } finally {
    client.release();
  }
});

// Update patient
router.put('/:id', async (req, res) => {
  const {
    first_name, last_name, mrn, dob, date_of_birth, gender, phone, email,
    address, city, state, zip, insurance, insurance_id, insurance_payer_id, status,
    height, weight, blood_type, allergies, past_history, family_history, current_medications,
    social_history, previous_medications, additional_current_medications, language, country,
    telehealth_preference
  } = req.body;

  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    // Use date_of_birth (database column name), fall back to dob for compatibility
    const birthDate = date_of_birth || dob;

    // A linked chart's email is its account's sign-in address: refuse a change that would
    // clash with another account or move someone else's sign-in (services/identitySync.js).
    if (email) {
      const refusal = await identity.checkEmailChange(req.app.locals.pool, req.params.id, email, req.user);
      if (refusal) return identity.sendIdentityError(res, refusal);
    }

    // Handle previous_medications - convert to JSON string if it's an array
    const previousMedsJson = previous_medications
      ? (typeof previous_medications === 'string' ? previous_medications : JSON.stringify(previous_medications))
      : null;

    // Handle additional_current_medications - convert to JSON string if it's an array
    const additionalCurrentMedsJson = additional_current_medications
      ? (typeof additional_current_medications === 'string' ? additional_current_medications : JSON.stringify(additional_current_medications))
      : null;

    // telehealth_preference: allow explicit null to clear, undefined means "don't touch"
    const telehealthPrefParam = telehealth_preference !== undefined ? (telehealth_preference || null) : undefined;

    const result = await pool.query(
      `UPDATE patients
       SET first_name = COALESCE($1, first_name),
           last_name = COALESCE($2, last_name),
           mrn = COALESCE($3, mrn),
           date_of_birth = COALESCE($4, date_of_birth),
           gender = COALESCE($5, gender),
           phone = COALESCE($6, phone),
           email = COALESCE($7, email),
           address = COALESCE($8, address),
           city = COALESCE($9, city),
           state = COALESCE($10, state),
           zip = COALESCE($11, zip),
           insurance = COALESCE($12, insurance),
           insurance_id = COALESCE($13, insurance_id),
           insurance_payer_id = COALESCE($14, insurance_payer_id),
           status = COALESCE($15, status),
           height = COALESCE($16, height),
           weight = COALESCE($17, weight),
           blood_type = COALESCE($18, blood_type),
           allergies = COALESCE($19, allergies),
           past_history = COALESCE($20, past_history),
           family_history = COALESCE($21, family_history),
           current_medications = COALESCE($22, current_medications),
           social_history = COALESCE($23, social_history),
           previous_medications = COALESCE($24::jsonb, previous_medications),
           additional_current_medications = COALESCE($25::jsonb, additional_current_medications),
           country = COALESCE($26, country),
           telehealth_preference = CASE WHEN $28::boolean THEN $27 ELSE telehealth_preference END,
           updated_at = NOW()
       WHERE id::text = $29::text
       RETURNING *`,
      [first_name, last_name, mrn, birthDate, gender, phone, email ? String(email).trim().toLowerCase() : email,
       address, city, state, zip, insurance, insurance_id, insurance_payer_id,
       status, height, weight, blood_type, allergies,
       past_history, family_history, current_medications, social_history, previousMedsJson,
       additionalCurrentMedsJson, country,
       telehealthPrefParam !== undefined ? telehealthPrefParam : null,
       telehealthPrefParam !== undefined,
       req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    const updatedPatient = result.rows[0];

    // patient.id = user.id: name, date of birth, gender, phone, email and address go to the
    // account, its provider record and this person's charts in other practices.
    await identity.propagateIdentity(req.app.locals.pool, req.params.id,
      { first_name, last_name, date_of_birth: birthDate, gender, phone, email, address, city, state, zip },
      { originSchema: tenantSchema(req) });

    // Account-only preferences that are not part of the shared identity.
    const userUpdateFields = [];
    const userUpdateValues = [];
    let paramIndex = 1;

    if (language) {
      // Convert full language name to code if needed
      const languageMap = {
        'English': 'en',
        'Spanish': 'es',
        'French': 'fr',
        'German': 'de',
        'Arabic': 'ar'
      };
      const languageCode = languageMap[language] || language;
      userUpdateFields.push(`language = $${paramIndex++}`);
      userUpdateValues.push(languageCode);
    }
    if (country) {
      userUpdateFields.push(`country = $${paramIndex++}`);
      userUpdateValues.push(country);

      // Calculate and update timezone from country
      const timezone = getTimezoneFromCountry(country);
      if (timezone) {
        userUpdateFields.push(`timezone = $${paramIndex++}`);
        userUpdateValues.push(timezone);
      }
    }

    // Execute users table update if there are fields to update
    if (userUpdateFields.length > 0) {
      userUpdateFields.push(`updated_at = NOW()`);
      userUpdateValues.push(req.params.id);

      await pool.query(
        `UPDATE users SET ${userUpdateFields.join(', ')} WHERE id = $${paramIndex}`,
        userUpdateValues
      );
    }

    res.json(updatedPatient);
  } catch (error) {
    if (identity.sendIdentityError(res, error.statusCode ? error : null)) return;
    console.error('Error updating patient:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to update patient')) return;
    res.status(500).json({ error: 'Failed to update patient' });
  }
});

// Delete patient
router.delete('/:id', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const result = await pool.query(
      'DELETE FROM patients WHERE id = $1 RETURNING *',
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Patient not found' });
    }
    res.json({ message: 'Patient deleted successfully' });
  } catch (error) {
    console.error('Error deleting patient:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to delete patient')) return;
    res.status(500).json({ error: 'Failed to delete patient' });
  }
});

module.exports = router;