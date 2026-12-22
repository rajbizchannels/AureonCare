// The practice Business Associate Agreement (frontend/public/baa.html; version in
// data/legal/subprocessors.json → baaVersion). US practices accept it at sign-up or under Settings;
// every acceptance is kept in public.baa_acceptances.

const LIST = require('../data/legal/subprocessors.json');
const { isUSCountry } = require('./whatsappPolicy');

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const clip = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
const err = (status, message, code) => Object.assign(new Error(message), { statusCode: status, code });

const VERSION = LIST.baaVersion;
const EFFECTIVE = LIST.baaEffective;

/** Required for practices in the United States (covered entities under HIPAA). */
const requiredFor = (country) => isUSCountry(country);

/**
 * What the signer typed, checked. Throws 400 with a message the form can show.
 * { entity_name, entity_address, signer_name, signer_title, notice_email, part2_program, confirm, baa_version }
 * (camelCase accepted too).
 */
function validate(b = {}, defaults = {}) {
  const g = (snake, camel) => (b[snake] !== undefined ? b[snake] : b[camel]);
  const version = g('baa_version', 'baaVersion');
  if (version && version !== VERSION) throw err(409, `The Business Associate Agreement has been updated to version ${VERSION}. Reload the page and read it before accepting.`, 'baa_version');
  const row = {
    entity_name: clip(g('entity_name', 'entityName') || defaults.entity_name, 200),
    entity_address: clip(g('entity_address', 'entityAddress'), 1000),
    signer_name: clip(g('signer_name', 'signerName') || defaults.signer_name, 160),
    signer_title: clip(g('signer_title', 'signerTitle'), 160),
    notice_email: clip(g('notice_email', 'noticeEmail') || defaults.notice_email, 254).toLowerCase(),
    part2_program: g('part2_program', 'part2Program') === true,
  };
  if (!row.entity_name || !row.entity_address) throw err(400, 'Enter the legal name and address of the practice for the Business Associate Agreement.', 'baa_entity');
  if (!row.signer_name || !row.signer_title) throw err(400, 'Enter the name and title of the person signing the Business Associate Agreement.', 'baa_signer');
  if (!EMAIL.test(row.notice_email)) throw err(400, 'Enter a valid email address for notices under the Business Associate Agreement.', 'baa_email');
  if (g('confirm', 'confirm') !== true) throw err(400, 'Confirm that you accept the Business Associate Agreement and are authorised to sign it for the practice.', 'baa_confirm');
  return row;
}

async function record(pool, practiceId, row, { userId = null, ip = null, userAgent = null, source = 'settings' } = {}) {
  const { rows: [saved] } = await pool.query(
    `INSERT INTO public.baa_acceptances (practice_id, baa_version, entity_name, entity_address, signer_name, signer_title,
                                         notice_email, part2_program, source, accepted_by, ip_address, user_agent)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [practiceId, VERSION, row.entity_name, row.entity_address, row.signer_name, row.signer_title, row.notice_email,
      Boolean(row.part2_program), source, userId, clip(ip, 64) || null, clip(userAgent, 400) || null]);
  return saved;
}

/** At provisioning: the acceptance typed at sign-up, recorded for the new practice and its first admin. */
async function recordFromSignup(pool, intent, practiceId, adminUserId) {
  if (!intent || !intent.baa) return null;
  const b = typeof intent.baa === 'string' ? JSON.parse(intent.baa) : intent.baa;
  try {
    return await record(pool, practiceId, b, { userId: adminUserId, ip: b.ip_address, userAgent: b.user_agent, source: 'signup' });
  } catch (e) {
    console.error('[baa] could not record the sign-up acceptance (the practice can accept again in Settings):', e.message);
    return null;
  }
}

async function status(pool, practiceId) {
  const { rows: [p] } = await pool.query('SELECT country FROM public.practices WHERE id::text = $1::text', [practiceId]);
  const { rows } = await pool.query(
    `SELECT a.id, a.baa_version, a.entity_name, a.entity_address, a.signer_name, a.signer_title, a.notice_email, a.part2_program,
            a.source, a.accepted_at, CONCAT(u.first_name, ' ', u.last_name) AS accepted_by_name
       FROM public.baa_acceptances a LEFT JOIN public.users u ON u.id = a.accepted_by
      WHERE a.practice_id::text = $1 ORDER BY a.accepted_at DESC LIMIT 20`, [practiceId]);
  return {
    baaVersion: VERSION, baaEffective: EFFECTIVE, required: requiredFor(p && p.country),
    current: rows.find((r) => r.baa_version === VERSION) || null, history: rows,
  };
}

module.exports = { VERSION, EFFECTIVE, requiredFor, validate, record, recordFromSignup, status };
