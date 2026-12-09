/**
 * SSI Group claims clearinghouse, per practice — CONFIGURATION ONLY.
 *
 * SSI connectivity is account based: under an enrolment agreement SSI issues the practice a
 * submitter (customer) ID, a receiver ID for the 837 envelope (SSI's companion guide), and SFTP
 * credentials. There is no public REST API. What this client does:
 *   - holds the account details (environment, submitter ID, receiver ID, username, password —
 *     sealed at rest by utils/secretBox — and an optional SFTP host, port and upload folder);
 *   - validates them (validate()); with an SFTP host, testConnection() signs in and lists the
 *     upload folder;
 *   - supplies the submitter and receiver IDs to the 837 generator (routes/edi.js);
 *   - with an SFTP host, uploads the claim's 837 file (uploadClaimFile); without one the practice
 *     downloads the file and uploads it to SSI itself.
 *
 * Storage: username/password in the vendor_integration_settings columns of the same name;
 * submitter_id, receiver_id, sftp_host, sftp_port, sftp_dir in `settings`. `sandbox_mode` is the
 * test/production switch.
 */

const SUBMITTER_ID = /^[A-Za-z0-9]{2,15}$/;           // X12 ISA06/GS02: up to 15 characters
const SFTP_DIR = /^[A-Za-z0-9._/ -]{1,200}$/;
const HOSTNAME = /^(?=.{1,253}$)([A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

/**
 * Problems with SSI fields, as a list of human-readable strings ([] = fine).
 * `requireComplete` also reports what is missing (the connection test); without it only values
 * that are present are checked (a partial save).
 */
function validateSsiFields({ submitterId, receiverId, username, password, sftpHost, sftpPort, sftpDir }, { requireComplete = false } = {}) {
  const problems = [];
  const has = (v) => v !== undefined && v !== null && String(v).trim() !== '';
  if (has(submitterId) && !SUBMITTER_ID.test(String(submitterId).trim())) {
    problems.push('Submitter ID must be 2–15 letters or digits (as issued by SSI).');
  }
  if (has(receiverId) && !SUBMITTER_ID.test(String(receiverId).trim())) {
    problems.push('Receiver ID must be 2–15 letters or digits (from SSI\'s companion guide).');
  }
  if (has(sftpDir) && (!SFTP_DIR.test(String(sftpDir).trim()) || String(sftpDir).includes('..'))) {
    problems.push('Upload folder must be a plain path such as /inbound.');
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
    this.sftpDir = this.settings.sftp_dir || '';
    this.username = config.username || '';
    this.password = config.password || '';
    this.isEnabled = Boolean(config.is_enabled);
  }

  fields() {
    return { submitterId: this.submitterId, receiverId: this.receiverId, username: this.username, password: this.password, sftpHost: this.sftpHost, sftpPort: this.sftpPort, sftpDir: this.sftpDir };
  }

  validate() { return validateSsiFields(this.fields(), { requireComplete: true }); }

  isConfigured() { return this.isEnabled && this.validate().length === 0; }

  /** Whether claims can go to SSI directly (an SFTP host is set) rather than as a download. */
  canUpload() { return Boolean(this.sftpHost); }

  async _sftp(fn) {
    const SftpClient = SsiGroupService._SftpClient || require('ssh2-sftp-client');
    const sftp = new SftpClient();
    try {
      await sftp.connect({
        host: this.sftpHost, port: Number(this.sftpPort) || 22,
        username: this.username, password: this.password, readyTimeout: 15000, retries: 0,
      });
      return await fn(sftp);
    } finally {
      try { await sftp.end(); } catch { /* already closed */ }
    }
  }

  /** The folder files go to: the configured one, else the SFTP home folder. */
  uploadDir() { return (this.sftpDir || '').trim().replace(/\/+$/, '') || '.'; }

  /**
   * Field check; with an SFTP host, also signs in and lists the upload folder.
   * Without a host AureonCare makes no connection: claims are downloaded and uploaded by hand.
   */
  async testConnection() {
    const problems = this.validate();
    if (problems.length) return { success: false, message: problems.join(' '), problems };
    if (!this.canUpload()) {
      return {
        success: true,
        message: `SSI Group account details are complete (${this.environment}). No SFTP host is set, so claims `
          + 'are exported as 837 files for you to upload to SSI.',
        fieldCheckOnly: true,
      };
    }
    try {
      await this._sftp((c) => c.list(this.uploadDir()));
      return { success: true, message: `Signed in to SSI's SFTP server and reached the upload folder (${this.environment}). Claims will be uploaded directly.` };
    } catch (e) {
      return { success: false, message: `Could not reach SSI's SFTP server: ${e.message}` };
    }
  }

  /**
   * Uploads one claim file. `fileName` is made safe; the file is written under a temporary name and
   * renamed, so SSI never picks up a half-written file. Returns { success, remotePath } or { success: false, error }.
   */
  async uploadClaimFile(fileName, content) {
    if (!this.isEnabled) return { success: false, error: 'SSI Group is not enabled' };
    if (!this.canUpload()) return { success: false, error: 'No SFTP host is set for SSI Group' };
    const problems = this.validate();
    if (problems.length) return { success: false, error: problems.join(' ') };
    const safe = String(fileName || `837_${Date.now()}.txt`).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120);
    const dir = this.uploadDir();
    const remotePath = dir === '.' ? safe : `${dir}/${safe}`;
    try {
      await this._sftp(async (c) => {
        await c.put(Buffer.from(String(content), 'utf8'), `${remotePath}.part`);
        await c.rename(`${remotePath}.part`, remotePath);
      });
      return { success: true, remotePath };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }
}

SsiGroupService.CAPABILITIES = { eligibility: false, claimStatus: false, claimSubmission: 'file' };
SsiGroupService.DISPLAY_NAME = 'SSI Group';

module.exports = SsiGroupService;
module.exports.validateSsiFields = validateSsiFields;
