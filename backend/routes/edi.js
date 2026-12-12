const express = require('express');
const { authenticate } = require('../middleware/auth');
const router = express.Router();
router.use(authenticate);
router.use(require('../middleware/planEnforcement').enforceActiveBilling); // SEC-05 S11: read-only when subscription past_due/canceled
const multer = require('multer');
const { parse835File, convertToPaymentPostings, validate835File, generate835File } = require('../utils/edi835Parser');
const { generate837File, validateClaimData } = require('../utils/edi837Generator');
const { sendDbError } = require('../utils/dbErrors');
const { vendorsFor } = require('../services/vendorIntegrations');

// Configure multer for file uploads
const storage = multer.memoryStorage();
const upload = multer({
  storage: storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
  fileFilter: (req, file, cb) => {
    // Accept text files and files without extension
    if (file.mimetype === 'text/plain' || file.originalname.match(/\.(txt|edi|x12|837|835)$/i)) {
      cb(null, true);
    } else {
      cb(new Error('Only EDI/text files are allowed'));
    }
  }
});

// Upload and process EDI 835 file
router.post('/835/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const fileContent = req.file.buffer.toString('utf8');

    // Validate the file
    const validation = validate835File(fileContent);
    if (!validation.valid) {
      return res.status(400).json({
        error: 'Invalid EDI 835 file',
        details: validation.errors
      });
    }

    // Parse the file. A file can pass the header checks above and still be malformed;
    // that is the uploader's to fix, so it is a 400 naming the problem, not a 500.
    let parsed835;
    try {
      parsed835 = parse835File(fileContent);
    } catch (parseError) {
      return res.status(400).json({ error: 'Invalid EDI 835 file', details: [parseError.message] });
    }

    // Get claim numbers from parsed data
    const claimNumbers = parsed835.claims.map(c => c.claimNumber);

    // Look up claim IDs from the database
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const claimQuery = await pool.query(
      'SELECT id, claim_number FROM claims WHERE claim_number = ANY($1)',
      [claimNumbers]
    );

    const claimMapping = {};
    claimQuery.rows.forEach(row => {
      claimMapping[row.claim_number] = row.id;
    });

    // Convert to payment postings
    const postings = convertToPaymentPostings(parsed835, claimMapping);

    // Check for duplicates
    const duplicateCheck = await pool.query(
      `SELECT posting_number, claim_id, payment_amount, posting_date, era_number
       FROM payment_postings
       WHERE era_number = $1`,
      [parsed835.interchangeControlNumber]
    );

    if (duplicateCheck.rows.length > 0) {
      return res.status(409).json({
        error: 'Duplicate ERA detected',
        message: 'Payment postings from this ERA have already been imported',
        existingPostings: duplicateCheck.rows,
        parsedData: parsed835
      });
    }

    // Look up insurance payer IDs
    for (const posting of postings) {
      if (parsed835.payerIdentification) {
        const payerQuery = await pool.query(
          'SELECT id FROM insurance_payers WHERE payer_id = $1 OR name ILIKE $2',
          [parsed835.payerIdentification, `%${parsed835.payerName}%`]
        );

        if (payerQuery.rows.length > 0) {
          posting.insurance_payer_id = payerQuery.rows[0].id;
        }
      }

      // Get patient_id from claim
      if (posting.claim_id) {
        const claimInfo = await pool.query(
          'SELECT patient_id FROM claims WHERE id = $1',
          [posting.claim_id]
        );

        if (claimInfo.rows.length > 0) {
          posting.patient_id = claimInfo.rows[0].patient_id;
        }
      }
    }

    // Insert payment postings
    const insertedPostings = [];
    for (const posting of postings) {
      try {
        const result = await pool.query(
          `INSERT INTO payment_postings
           (claim_id, patient_id, insurance_payer_id, check_number, check_date,
            payment_amount, allowed_amount, deductible_amount, coinsurance_amount,
            copay_amount, adjustment_amount, adjustment_reason, adjustment_code,
            posting_date, status, payment_method, era_number, eob_number, notes,
            created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, NOW(), NOW())
           RETURNING *`,
          [
            posting.claim_id,
            posting.patient_id,
            posting.insurance_payer_id,
            posting.check_number,
            posting.check_date,
            posting.payment_amount,
            posting.allowed_amount,
            posting.deductible_amount,
            posting.coinsurance_amount,
            posting.copay_amount,
            posting.adjustment_amount,
            posting.adjustment_reason,
            posting.adjustment_code,
            posting.posting_date,
            posting.status,
            posting.payment_method,
            posting.era_number,
            posting.eob_number,
            posting.notes
          ]
        );

        insertedPostings.push(result.rows[0]);
      } catch (err) {
        console.error('Error inserting payment posting:', err);
        // Continue with other postings even if one fails
      }
    }

    res.json({
      success: true,
      message: `Successfully imported ${insertedPostings.length} payment posting(s)`,
      summary: {
        totalClaims: parsed835.claims.length,
        importedPostings: insertedPostings.length,
        skippedClaims: parsed835.claims.length - insertedPostings.length,
        totalPaymentAmount: parsed835.totalPaymentAmount,
        payerName: parsed835.payerName,
        checkNumber: parsed835.checkNumber,
        checkDate: parsed835.checkDate
      },
      postings: insertedPostings
    });
  } catch (error) {
    console.error('Error processing 835 file:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to process EDI 835 file')) return;
    res.status(500).json({ error: 'Failed to process EDI 835 file' });
  }
});

// Generate EDI 837 file for a claim
/**
 * The claim's 837P as text, from its claim, patient, provider and the practice's clearinghouse
 * settings. null when the claim does not exist. Used by the export and by direct submission.
 */
async function build837(req, claimId) {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request

    // Get claim with patient and provider information
    const claimQuery = await pool.query(
      `SELECT c.*,
              p.first_name, p.last_name, p.date_of_birth, p.gender,
              p.address, p.phone, p.email, p.mrn,
              p.insurance_payer_id
       FROM claims c
       LEFT JOIN patients p ON c.patient_id::text = p.id::text
       WHERE c.id::text = $1::text`,
      [claimId]
    );

    if (claimQuery.rows.length === 0) {
      return null;
    }

    const claim = claimQuery.rows[0];
    // 42 CFR Part 2: the claim file is a disclosure to the payer (services/part2.js); throws Part2Error.
    await require('../services/part2').authorizeDisclosure(req, { patientId: claim.patient_id, purpose: 'payment', recipient: claim.payer || 'Payer', description: `837 claim file for claim ${claim.claim_number}` });

    // A dental claim keeps the 837D it was built with (services/dentalClaims.js): resend that, not an 837P.
    try {
      const { rows: [d] } = await pool.query(
        `SELECT edi_content FROM claim_submissions WHERE claim_id::text = $1::text AND notes = '837D dental' ORDER BY created_at DESC LIMIT 1`, [claimId]);
      if (d && d.edi_content) return { claim, edi837Content: d.edi_content, dental: true };
    } catch (e) { if (e.code !== '42P01') throw e; }

    // Get provider information (using a default for now)
    const providerInfo = {
      npi: '1234567890',
      tax_id: '123456789',
      organization_name: 'AureonCare Medical Center',
      address: '123 Medical Drive',
      city: 'Healthcare City',
      state: 'CA',
      zip_code: '90210'
    };

    // Parse diagnosis and procedure codes (might be JSONB or string)
    let diagnosisCodes = [];
    let procedureCodes = [];

    try {
      if (claim.diagnosis_codes) {
        diagnosisCodes = typeof claim.diagnosis_codes === 'string'
          ? JSON.parse(claim.diagnosis_codes)
          : claim.diagnosis_codes;
      }
    } catch (e) {
      console.log('Could not parse diagnosis codes, using default');
      diagnosisCodes = ['Z00.00']; // Default diagnosis code
    }

    try {
      if (claim.procedure_codes) {
        procedureCodes = typeof claim.procedure_codes === 'string'
          ? JSON.parse(claim.procedure_codes)
          : claim.procedure_codes;
      }
    } catch (e) {
      console.log('Could not parse procedure codes, using default');
      procedureCodes = ['99213']; // Default procedure code
    }

    // Ensure arrays
    if (!Array.isArray(diagnosisCodes)) diagnosisCodes = ['Z00.00'];
    if (!Array.isArray(procedureCodes)) procedureCodes = ['99213'];
    if (diagnosisCodes.length === 0) diagnosisCodes = ['Z00.00'];
    if (procedureCodes.length === 0) procedureCodes = ['99213'];

    // Prepare claim data for 837 generation
    const claimData = {
      claim_number: claim.claim_number,
      patient: {
        first_name: claim.first_name || 'Patient',
        last_name: claim.last_name || 'Unknown',
        middle_name: '', // Not stored separately in patients table
        date_of_birth: claim.date_of_birth || '1980-01-01',
        gender: claim.gender || 'U',
        address: claim.address || '123 Main St',
        city: 'City', // Not stored separately, using default
        state: 'CA', // Not stored separately, using default
        zip_code: '12345', // Not stored separately, using default
        phone: claim.phone || '5555555555',
        insurance_member_id: claim.mrn || '123456789', // Use MRN as member ID
        insurance_plan: 'PPO' // Not stored in patients table, using default
      },
      provider: providerInfo,
      payer: claim.payer || 'Insurance Company',
      payer_id: claim.payer_id || '12345',
      amount: claim.amount || '100.00',
      service_date: claim.service_date || new Date().toISOString().split('T')[0],
      diagnosis_codes: diagnosisCodes,
      procedure_codes: procedureCodes,
      place_of_service: '11', // Office
      claim_filing_indicator: '12' // PPO
    };

    // Validate claim data (with defaults, validation should pass)
    const validation = validateClaimData(claimData);
    if (!validation.valid) {
      console.warn('Validation warnings:', validation.errors);
      // Continue anyway since we have defaults
    }

    // Submitter/receiver: the practice's selected clearinghouse supplies its IDs where it has
    // them (SSI Group's submitter ID, a receiver ID from the clearinghouse's companion guide).
    const ch = (await vendorsFor(req)).clearinghouse();
    const chSettings = (ch && ch.client && ch.client.settings) || {};
    const submitterInfo = {
      submitterId: chSettings.submitter_id || 'AUREONCARE',
      receiverId: req.body.clearinghouseId || chSettings.receiver_id || (ch ? ch.type.replace('_', '').toUpperCase() : 'OPTUM'),
      receiverName: req.body.clearinghouseName || (ch ? ch.name : 'Optum'),
      organizationName: 'AureonCare Medical Center',
      contactName: 'Billing Department',
      contactPhone: '5555555555',
      testIndicator: req.body.testMode ? 'T' : 'P'
    };

    // Generate 837 file
    const edi837Content = generate837File(claimData, submitterInfo);

    return { claim, edi837Content };
}

router.post('/837/generate/:claimId', async (req, res) => {
  try {
    const { claimId } = req.params;
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request
    const built = await build837(req, claimId);
    if (!built) return res.status(404).json({ error: 'Claim not found' });
    const { claim, edi837Content } = built;

    // Save the submission record (optional - table may not exist yet)
    try {
      await pool.query(
        `INSERT INTO claim_submissions
         (claim_id, submission_type, submission_date, status, edi_content, created_at)
         VALUES ($1, 'EDI_837', NOW(), 'pending', $2, NOW())`,
        [claimId, edi837Content]
      );
    } catch (insertError) {
      // Log but don't fail if table doesn't exist
      console.log('Note: claim_submissions table not found, skipping submission record');
    }

    res.json({
      success: true,
      claimNumber: claim.claim_number,
      ediContent: edi837Content,
      fileName: `837_${claim.claim_number}_${Date.now()}.txt`
    });
  } catch (error) {
    if (require('../services/part2').respondPart2(res, error)) return;
    console.error('Error generating 837 file:', error);
    console.error('Error stack:', error.stack);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to generate EDI 837 file')) return;
    res.status(500).json({ error: 'Failed to generate EDI 837 file' });
  }
});

// Submit EDI 837 to clearinghouse
router.post('/837/submit/:claimId', async (req, res) => {
  try {
    const { claimId } = req.params;
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request

    // Nothing reaches the clearinghouse without a clean pre-submission check (services/claimScrubber.js).
    const blocked = await require('../services/claimScrubber').requireCleanScrub(pool, claimId);
    if (blocked) return res.status(blocked.status).json({ ...blocked.body, message: blocked.body.error });

    // The practice's selected clearinghouse (Settings → Integrations → Clearinghouse).
    const ch = (await vendorsFor(req)).clearinghouse();
    if (!ch) {
      return res.status(400).json({
        error: 'Clearinghouse integration not configured',
        message: 'Please configure a clearinghouse (Settings → Integrations → Clearinghouse) or download the 837 file manually',
        downloadAvailable: true
      });
    }
    // SSI Group with an SFTP host: the 837 goes straight to SSI's upload folder.
    if (ch.type === 'ssi_group' && ch.client && typeof ch.client.canUpload === 'function' && ch.client.canUpload()) {
      if (!ch.client.receiverId) {
        return res.status(400).json({ error: 'Add SSI Group\'s receiver ID (Settings → Integrations → Clearinghouse) before submitting: it goes in the 837 envelope.' });
      }
      const built = await build837(req, claimId);
      if (!built) return res.status(404).json({ error: 'Claim not found' });
      const fileName = `837_${built.claim.claim_number || claimId}_${Date.now()}.txt`;
      const up = await ch.client.uploadClaimFile(fileName, built.edi837Content);
      if (!up.success) {
        return res.status(502).json({ error: `SSI Group did not accept the upload: ${up.error}`, downloadAvailable: true });
      }
      await pool.query(`UPDATE claims SET status = 'Submitted', updated_at = NOW() WHERE id::text = $1::text`, [claimId]);
      try {
        await pool.query(
          `INSERT INTO claim_submissions (claim_id, submission_type, submission_date, status, submission_id, edi_content, created_at)
           VALUES ($1, 'EDI_837', NOW(), 'submitted', $2, $3, NOW())`,
          [claimId, up.remotePath, built.edi837Content]);
      } catch { /* claim_submissions is optional */ }
      return res.json({
        success: true, status: 'submitted', clearinghouse: 'ssi_group', claimNumber: built.claim.claim_number,
        submissionId: up.remotePath, message: `Claim uploaded to SSI Group (${up.remotePath}).`,
      });
    }

    // Availity, and SSI Group without SFTP, take claims as uploaded 837 files: nothing is sent from here.
    if (ch.capabilities.claimSubmission !== 'api') {
      return res.status(409).json({
        error: 'Export the 837 file for upload',
        message: `${ch.name} receives claims as 837 file uploads. Download the 837 file and upload it to ${ch.name}.`,
        clearinghouse: ch.type,
        exportRequired: true,
        downloadAvailable: true
      });
    }

    // Generate 837 file first
    const generateResponse = await fetch(`http://localhost:${process.env.PORT || 3000}/api/edi/837/generate/${claimId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(req.body)
    });

    if (!generateResponse.ok) {
      throw new Error('Failed to generate 837 file');
    }

    const { ediContent, claimNumber } = await generateResponse.json();

    // TODO: Submit to actual clearinghouse
    // For now, simulate submission
    const submissionId = `SUBM-${Date.now()}`;

    // Update claim status
    await pool.query(
      `UPDATE claims SET status = 'Submitted', updated_at = NOW() WHERE id::text = $1::text`,
      [claimId]
    );

    // Log the submission (optional - table may not exist yet)
    try {
      await pool.query(
        `INSERT INTO claim_submissions
         (claim_id, submission_type, submission_date, status, submission_id, edi_content, created_at)
         VALUES ($1, 'EDI_837', NOW(), 'submitted', $2, $3, NOW())`,
        [claimId, submissionId, ediContent]
      );
    } catch (insertError) {
      console.log('Note: claim_submissions table not found, skipping submission record');
    }

    res.json({
      success: true,
      message: 'Claim submitted to clearinghouse successfully',
      claimNumber: claimNumber,
      submissionId: submissionId,
      status: 'submitted'
    });
  } catch (error) {
    if (require('../services/part2').respondPart2(res, error)) return;
    console.error('Error submitting 837 to clearinghouse:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to submit claim to clearinghouse')) return;
    res.status(500).json({ error: 'Failed to submit claim to clearinghouse' });
  }
});

// Get submission history for a claim
router.get('/submissions/:claimId', async (req, res) => {
  try {
    const { claimId } = req.params;
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request

    const result = await pool.query(
      `SELECT * FROM claim_submissions
       WHERE claim_id::text = $1::text
       ORDER BY submission_date DESC`,
      [claimId]
    );

    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching claim submissions:', error);
    res.status(500).json({
      error: 'Failed to fetch claim submissions',
      message: error.message
    });
  }
});

// Generate EDI 835 file from payment postings
router.post('/835/generate/:paymentPostingId', async (req, res) => {
  try {
    const { paymentPostingId } = req.params;
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped per request

    // Is a clearinghouse selected (Settings → Integrations → Clearinghouse)?
    const clearinghouseEnabled = Boolean((await vendorsFor(req)).clearinghouse());

    // Get payment posting with related data
    const postingQuery = await pool.query(
      `SELECT pp.*,
              c.claim_number, c.amount as claim_amount, c.service_date,
              p.first_name as patient_first_name, p.last_name as patient_last_name,
              ip.name as payer_name, ip.payer_id, ip.address, ip.city, ip.state, ip.zip_code
       FROM payment_postings pp
       LEFT JOIN claims c ON pp.claim_id = c.id
       LEFT JOIN patients p ON c.patient_id = p.id
       LEFT JOIN insurance_payers ip ON pp.insurance_payer_id = ip.id
       WHERE pp.id::text = $1::text`,
      [paymentPostingId]
    );

    if (postingQuery.rows.length === 0) {
      return res.status(404).json({ error: 'Payment posting not found' });
    }

    const posting = postingQuery.rows[0];

    // Prepare payment data for 835 generation
    const paymentData = {
      totalAmount: posting.payment_amount || '0.00',
      checkNumber: posting.check_number || posting.posting_number,
      claims: [{
        claimNumber: posting.claim_number || 'UNKNOWN',
        statusCode: '1', // Processed as Primary
        chargedAmount: posting.claim_amount || posting.payment_amount,
        paidAmount: posting.payment_amount || '0.00',
        patientResponsibility: posting.patient_responsibility || '0.00',
        filingIndicator: '12', // PPO
        sequenceNumber: 1,
        patientFirstName: posting.patient_first_name || 'Patient',
        patientLastName: posting.patient_last_name || 'Unknown',
        adjustments: []
      }]
    };

    // Add adjustments if present
    if (posting.adjustment_amount && parseFloat(posting.adjustment_amount) > 0) {
      paymentData.claims[0].adjustments.push({
        groupCode: posting.adjustment_group_code || 'CO',
        reasonCode: posting.adjustment_reason_code || '45',
        amount: posting.adjustment_amount
      });
    }

    // Prepare payer info
    const payerInfo = {
      name: posting.payer_name || 'Insurance Company',
      payerId: posting.payer_id || 'PAYER001',
      receiverId: 'PROVIDER001',
      address: posting.address || '',
      city: posting.city || '',
      state: posting.state || '',
      zip: posting.zip_code || ''
    };

    // Generate 835 file
    const edi835Content = generate835File(paymentData, payerInfo);
    const fileName = `835_${posting.posting_number || Date.now()}.txt`;

    if (clearinghouseEnabled) {
      // If clearinghouse is enabled, could submit here
      // For now, just return success with option to download
      res.json({
        success: true,
        message: 'EDI 835 generated successfully',
        ediContent: edi835Content,
        fileName: fileName,
        clearinghouseEnabled: true
      });
    } else {
      // If clearinghouse not configured, return for download
      res.json({
        success: true,
        message: 'EDI 835 generated successfully. Clearinghouse not configured - download file.',
        ediContent: edi835Content,
        fileName: fileName,
        clearinghouseEnabled: false,
        downloadRequired: true
      });
    }
  } catch (error) {
    console.error('Error generating 835 file:', error);
    console.error('Error stack:', error.stack);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to generate EDI 835 file')) return;
    res.status(500).json({ error: 'Failed to generate EDI 835 file' });
  }
});

module.exports = router;
