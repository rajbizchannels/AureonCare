const express = require('express');
const { authenticate, authorize } = require('../middleware/auth');
const { redactRow, redactRows } = require('../utils/redactSecrets');
// API keys, secrets and passwords are sealed at rest (utils/secretBox); opened only on the server.
const { seal, sealSettings, openRow } = require('../utils/secretBox');
const V = 'vendor_integration_settings';

// SEC-36: the reads returned SELECT * — vendor API secrets, client secrets and passwords —
// to any signed-in user, and delete/toggle were open to any role. Reads are redacted,
// every write is admin-only, and a blank secret on save keeps the stored one.
const adminOnly = authorize('admin');
// Vendor transaction history holds the raw request/response payloads of lab orders,
// prescriptions and claims — PHI. Staff only; a patient never needs it.
const staffOnly = (req, res, next) => (req.user && req.user.role !== 'patient'
  ? next()
  : res.status(403).json({ error: 'Staff access required' }));

const { assertSafeExternalUrl } = require('../utils/safeUrl');
const router = express.Router();
router.use(authenticate);
router.use(require('../middleware/planEnforcement').enforceActiveBilling); // SEC-05 S11: read-only when subscription past_due/canceled
// SEC-37: vendor clients are per practice and pick up saved settings on the next request
// (they are keyed by a fingerprint of the row), so a save needs no reload step.
const { vendorsFor, VENDOR_TYPES, CLEARINGHOUSE_VENDORS } = require('../services/vendorIntegrations');
const { validateSsiFields } = require('../services/vendorIntegrations/ssiGroupService');
const { sendDbError } = require('../utils/dbErrors');

// Writes name a known vendor; anything else would only create a row no client ever reads.
const knownVendor = (req, res, next) => (VENDOR_TYPES.includes(req.params.vendorType)
  ? next()
  : res.status(400).json({ error: `Unknown vendor type. Expected one of: ${VENDOR_TYPES.join(', ')}` }));

// One clearinghouse per practice (Optum, Availity or SSI Group): switching one on switches the
// others off, so eligibility and claims always know which one to use.
async function switchOffOtherClearinghouses(pool, vendorType) {
  if (!CLEARINGHOUSE_VENDORS.includes(vendorType)) return;
  await pool.query(
    `UPDATE vendor_integration_settings SET is_enabled = false, updated_at = CURRENT_TIMESTAMP
      WHERE vendor_type = ANY($1::text[]) AND vendor_type <> $2 AND is_enabled`,
    [CLEARINGHOUSE_VENDORS, vendorType]);
}

/**
 * Vendor Integration Settings API
 * Manages configuration for Surescripts, Labcorp and the clearinghouse (Optum, Availity, SSI Group)
 */

// Get all vendor integration settings
router.get('/', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const result = await pool.query(`
      SELECT * FROM vendor_integration_settings
      WHERE vendor_type <> 'eu_erx' -- European e-prescribing has its own screen (routes/euErx.js)
      ORDER BY vendor_type
    `);

    res.json(redactRows(result.rows.map((r) => openRow(V, r))));
  } catch (error) {
    console.error('Error fetching vendor integration settings:', error);
    // Check if the error is due to missing table
    if (error.code === '42P01') {
      return res.status(503).json({
        error: 'Vendor integration settings table does not exist. Please run database migration.',
        hint: 'Run migration: 033_add_vendor_integrations.sql'
      });
    }
    res.status(500).json({ error: 'Failed to fetch vendor integration settings' });
  }
});

// Which vendor groups apply to this practice: the US ones (clearinghouse, Surescripts, Labcorp)
// only in the US and its territories; European e-prescribing only in the EU, EEA, CH or UK.
router.get('/region', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool;
    const practiceId = (req.tenant && req.tenant.practiceId) || (req.user && req.user.practice_id) || null;
    const { usIdentifiersApplyFor } = require('../utils/practiceRegion');
    const E = require('../services/euErx');
    const country = await E.practiceCountry(pool);
    res.json({ us: await usIdentifiersApplyFor(req.app.locals.pool, practiceId), europe: !!country && E.EUROPE.has(country), country });
  } catch (e) {
    console.error('[vendors] region:', e.message);
    res.json({ us: false, europe: false, country: null });
  }
});

// Get single vendor settings
router.get('/:vendorType', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const { vendorType } = req.params;

    const result = await pool.query(
      'SELECT * FROM vendor_integration_settings WHERE vendor_type = $1',
      [vendorType]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Vendor settings not found' });
    }

    res.json(redactRow(openRow(V, result.rows[0])));
  } catch (error) {
    console.error('Error fetching vendor settings:', error);
    res.status(500).json({ error: 'Failed to fetch vendor settings' });
  }
});

// Create or update vendor settings
// SSRF/RBAC: writing these settings decides where the server sends requests — and it
// sends the integration's credentials with them — so it is admin-only. Previously any
// authenticated user (a patient included) could point base_url anywhere.
router.post('/:vendorType', adminOnly, knownVendor, async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const { vendorType } = req.params;
    const {
      is_enabled,
      api_key,
      api_secret,
      client_id,
      client_secret,
      username,
      password,
      base_url,
      sandbox_mode,
      settings
    } = req.body;

    // SSRF: an operator-supplied endpoint must be a public https address. Without this
    // check base_url could name cloud metadata (169.254.169.254), loopback or a private
    // range, and the vendor client would send its client id/secret there and return the
    // response through /test.
    if (base_url) {
      try {
        await assertSafeExternalUrl(base_url, { label: 'base_url' });
      } catch (e) {
        return res.status(e.statusCode || 400).json({ error: e.message });
      }
    }

    if (settings !== undefined && settings !== null && (typeof settings !== 'object' || Array.isArray(settings))) {
      return res.status(400).json({ error: 'settings must be an object' });
    }
    // SSI Group: the account fields SSI issues. Values given are checked here; completeness is
    // checked by the connection test (a partial save is allowed).
    if (vendorType === 'ssi_group') {
      const s = settings || {};
      const problems = validateSsiFields({ submitterId: s.submitter_id, receiverId: s.receiver_id, sftpHost: s.sftp_host, sftpPort: s.sftp_port, sftpDir: s.sftp_dir });
      if (problems.length) return res.status(400).json({ error: problems.join(' '), problems });
    }
    // ERA mailbox (services/era): the folder 835s are read from, and for Availity an optional SFTP host/port.
    if (vendorType === 'ssi_group' || vendorType === 'availity') {
      const s = settings || {};
      const problems = validateSsiFields({ sftpDir: s.era_dir, sftpHost: vendorType === 'availity' ? s.sftp_host : undefined, sftpPort: vendorType === 'availity' ? s.sftp_port : undefined })
        .map((m) => m.replace('Upload folder', 'ERA folder'));
      if (problems.length) return res.status(400).json({ error: problems.join(' '), problems });
    }

    // Check if vendor settings already exist
    const existing = await pool.query(
      'SELECT id FROM vendor_integration_settings WHERE vendor_type = $1',
      [vendorType]
    );

    if (is_enabled === true) await switchOffOtherClearinghouses(pool, vendorType);

    let result;
    if (existing.rows.length > 0) {
      // Update existing
      result = await pool.query(`
        UPDATE vendor_integration_settings
        SET
          is_enabled = COALESCE($1, is_enabled),
          api_key = COALESCE($2, api_key),
          api_secret = COALESCE(NULLIF($3, ''), api_secret),
          client_id = COALESCE($4, client_id),
          client_secret = COALESCE(NULLIF($5, ''), client_secret),
          username = COALESCE($6, username),
          password = COALESCE(NULLIF($7, ''), password),
          base_url = COALESCE($8, base_url),
          sandbox_mode = COALESCE($9, sandbox_mode),
          -- Merged, so a form that sends only its own keys keeps the rest (Optum's paths).
          settings = CASE WHEN $10::jsonb IS NULL THEN settings ELSE COALESCE(settings, '{}'::jsonb) || $10::jsonb END,
          updated_at = CURRENT_TIMESTAMP
        WHERE vendor_type = $11
        RETURNING *
      `, [is_enabled, seal(api_key), seal(api_secret), client_id, seal(client_secret), username, seal(password),
          base_url, sandbox_mode, settings === undefined ? null : JSON.stringify(sealSettings(settings)), vendorType]);
    } else {
      // Insert new
      result = await pool.query(`
        INSERT INTO vendor_integration_settings (
          vendor_type,
          is_enabled,
          api_key,
          api_secret,
          client_id,
          client_secret,
          username,
          password,
          base_url,
          sandbox_mode,
          settings
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        RETURNING *
      `, [vendorType, is_enabled || false, seal(api_key), seal(api_secret),
          client_id, seal(client_secret), username, seal(password), base_url,
          sandbox_mode !== undefined ? sandbox_mode : true,
          JSON.stringify(sealSettings(settings || {}))]);
    }

    res.json(redactRow(openRow(V, result.rows[0])));
  } catch (error) {
    console.error('Error saving vendor settings:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to save vendor settings')) return;
    res.status(500).json({ error: 'Failed to save vendor settings' });
  }
});

// Delete vendor settings
router.delete('/:vendorType', adminOnly, async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const { vendorType } = req.params;

    const result = await pool.query(
      'DELETE FROM vendor_integration_settings WHERE vendor_type = $1 RETURNING id',
      [vendorType]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Vendor settings not found' });
    }

    res.json({ message: 'Vendor settings deleted successfully' });
  } catch (error) {
    console.error('Error deleting vendor settings:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to delete vendor settings')) return;
    res.status(500).json({ error: 'Failed to delete vendor settings' });
  }
});

// Toggle vendor enabled status
router.patch('/:vendorType/toggle', adminOnly, knownVendor, async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const { vendorType } = req.params;
    const { is_enabled } = req.body;
    if (is_enabled === true) await switchOffOtherClearinghouses(pool, vendorType);

    // Check if vendor settings exist
    const existing = await pool.query(
      'SELECT id FROM vendor_integration_settings WHERE vendor_type = $1',
      [vendorType]
    );

    let result;
    if (existing.rows.length > 0) {
      // Update existing record
      result = await pool.query(`
        UPDATE vendor_integration_settings
        SET is_enabled = $1, updated_at = CURRENT_TIMESTAMP
        WHERE vendor_type = $2
        RETURNING *
      `, [is_enabled, vendorType]);
    } else {
      // Create new record with just is_enabled set
      result = await pool.query(`
        INSERT INTO vendor_integration_settings (vendor_type, is_enabled)
        VALUES ($1, $2)
        RETURNING *
      `, [vendorType, is_enabled]);
    }

    res.json(redactRow(openRow(V, result.rows[0])));
  } catch (error) {
    console.error('Error toggling vendor status:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to toggle vendor status')) return;
    res.status(500).json({ error: 'Failed to toggle vendor status' });
  }
});

// Get all vendor statuses
router.get('/status/all', async (req, res) => {
  try {
    const statuses = (await vendorsFor(req)).getVendorStatuses();
    res.json(statuses);
  } catch (error) {
    console.error('Error fetching vendor statuses:', error);
    res.status(500).json({ error: 'Failed to fetch vendor statuses' });
  }
});

// Test vendor connection
// The test endpoint performs the outbound request, so it is the SSRF trigger and is
// admin-only too. It also re-validates the stored base_url: a value written before
// this guard existed must not be reachable simply because it is already in the table.
router.post('/:vendorType/test', authorize('admin'), async (req, res) => {
  try {
    const { vendorType } = req.params;
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request

    // Get vendor settings
    const settingsResult = await pool.query(
      'SELECT * FROM vendor_integration_settings WHERE vendor_type = $1',
      [vendorType]
    );

    if (settingsResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Vendor settings not found'
      });
    }

    const storedBaseUrl = settingsResult.rows[0].base_url;
    if (storedBaseUrl) {
      try {
        await assertSafeExternalUrl(storedBaseUrl, { label: 'stored base_url' });
      } catch (e) {
        return res.status(e.statusCode || 400).json({
          success: false,
          error: `${e.message}. Update the endpoint before testing this integration.`,
        });
      }
    }

    // This practice's client, enabled or not: credentials are tested before switching on.
    const vendor = (await vendorsFor(req)).clientForTest(vendorType);
    if (!vendor) {
      return res.status(404).json({ success: false, error: 'Unknown vendor type' });
    }

    // Test connection
    const testResult = await vendor.testConnection();

    // Update test status in database
    await pool.query(`
      UPDATE vendor_integration_settings
      SET
        last_tested_at = CURRENT_TIMESTAMP,
        test_status = $1,
        test_message = $2
      WHERE vendor_type = $3
    `, [
      testResult.success ? 'success' : 'failed',
      testResult.message,
      vendorType
    ]);

    res.json(testResult);
  } catch (error) {
    console.error('Error testing vendor connection:', error);

    // Update test status in database
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    await pool.query(`
      UPDATE vendor_integration_settings
      SET
        last_tested_at = CURRENT_TIMESTAMP,
        test_status = 'failed',
        test_message = $1
      WHERE vendor_type = $2
    `, [error.message, req.params.vendorType]);

    res.status(400).json({
      success: false,
      error: error.message
    });
  }
});

// Get transaction history for a reference
router.get('/transactions/:internalReferenceId', staffOnly, async (req, res) => {
  try {
    const { internalReferenceId } = req.params;
    const transactions = await (await vendorsFor(req)).getTransactionHistory(internalReferenceId);
    res.json(transactions);
  } catch (error) {
    console.error('Error fetching transaction history:', error);
    res.status(500).json({ error: 'Failed to fetch transaction history' });
  }
});

module.exports = router;
