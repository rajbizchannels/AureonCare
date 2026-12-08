/**
 * SSI Group claims clearinghouse, per practice — CONFIGURATION ONLY.
 *
 * SSI connectivity is account based: under an enrolment agreement SSI issues the practice a
 * submitter (customer) ID and SFTP or web-service credentials. There is no public self-serve
 * API, and this build has no SFTP client library, so AureonCare does not connect to SSI. What
 * this client does:
 *   - holds the account details (environment, submitter ID, username, password — sealed at rest
 *     by utils/secretBox — and an optional SFTP host/port);
 *   - validates them (validate(), testConnection());
 *   - supplies the submitter ID to the 837 generator (routes/edi.js), so the exported file
 *     carries it. The practice uploads that file to SSI itself.
 *
 * Storage: username/password in the vendor_integration_settings columns of the same name;
 * submitter_id, sftp_host, sftp_port (and an optional receiver_id from SSI's companion guide)
 * in `settings`. `sandbox_mode` is the test/production switch.
 */

const SUBMITTER_ID = /^[A-Za-z0-9]{2,15}$/;           // X12 ISA06/GS02: up to 15 characters
const HOSTNAME = /^(?=.{1,253}$)([A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

/**
 * Problems with SSI fields, as a list of human-readable strings ([] = fine).
 * `requireComplete` also reports what is missing (the connection test); without it only values
 * that are present are checked (a partial save).
 */
function validateSsiFields({ submitterId, username, password, sftpHost, sftpPort }, { requireComplete = false } = {}) {
  const problems = [];
  const has = (v) => v !== undefined && v !== null && String(v).trim() !== '';
  if (has(submitterId) && !SUBMITTER_ID.test(String(submitterId).trim())) {
    problems.push('Submitter ID must be 2–15 letters or digits (as issued by SSI).');
  }
  if (has(sftpHost) && !HOSTNAME.test(String(sftpHost).trim())) {
    problems.push('SFTP host must be a host name such as sftp.example.com (no scheme or path).');
  }
  if (has(sftpPort)) {
    const n = Number(sftpPort);
    if (!Number.isInteger(n) || n < 1 || n > 65535) problems.push('SFTP port must be a whole number from 1 to 65535.');
  }
  if (requireComplete) {
    if (!has(submitterId)) problems.push('Submitter ID is missing.');
    if (!has(username)) problems.push('Username is missing.');
    if (!has(password)) problems.push('Password is missing.');
  }
  return problems;
}

class SsiGroupService {
  constructor(config = {}) {
    this.config = config;
    this.environment = config.sandbox_mode === false ? 'production' : 'test';
    this.settings = config.settings || {};
    this.submitterId = this.settings.submitter_id || '';
    this.receiverId = this.settings.receiver_id || '';
    this.sftpHost = this.settings.sftp_host || '';
    this.sftpPort = this.settings.sftp_port || '';
    this.username = config.username || '';
    this.password = config.password || '';
    this.isEnabled = Boolean(config.is_enabled);
  }

  fields() {
    return { submitterId: this.submitterId, username: this.username, password: this.password, sftpHost: this.sftpHost, sftpPort: this.sftpPort };
  }

  validate() { return validateSsiFields(this.fields(), { requireComplete: true }); }

  isConfigured() { return this.isEnabled && this.validate().length === 0; }

  /** Field check only: AureonCare makes no network connection to SSI (see header). */
  async testConnection() {
    const problems = this.validate();
    if (problems.length) return { success: false, message: problems.join(' '), problems };
    return {
      success: true,
      message: `SSI Group account details are complete (${this.environment}). AureonCare does not connect to SSI directly: `
        + 'export each claim as an 837 file and upload it to SSI.',
      fieldCheckOnly: true,
    };
  }
}

SsiGroupService.CAPABILITIES = { eligibility: false, claimStatus: false, claimSubmission: 'file' };
SsiGroupService.DISPLAY_NAME = 'SSI Group';

module.exports = SsiGroupService;
module.exports.validateSsiFields = validateSsiFields;
