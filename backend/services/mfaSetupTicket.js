/**
 * A short-lived ticket that lets a user whose practice requires two-factor authentication set
 * it up during sign-in, after their password is proven but before any session exists.
 *
 * Signed with a key derived from the session secret, never the secret itself, so a ticket
 * fails verification anywhere a session token is expected. It names the user and their
 * token_version, so a password change voids it, and it is refused once 2FA is on.
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const TTL_SECONDS = 10 * 60;
// 'setup': set 2FA up during sign-in. 'verify': enter the code after Google/Microsoft sign-in,
// whose one-time provider code cannot be sent twice. Each kind is refused where the other is expected.
const AUDIENCES = { setup: 'mfa-setup-at-sign-in', verify: 'mfa-code-at-sign-in' };
const key = () => crypto.createHmac('sha256', String(process.env.AC_TK_S || '')).update('mfa-setup-ticket/v1').digest();

function issue(user, kind = 'setup') {
  return jwt.sign({ sub: String(user.id), tv: user.token_version ?? 0 }, key(),
    { expiresIn: TTL_SECONDS, audience: AUDIENCES[kind], algorithm: 'HS256' });
}

/** The user row for a valid ticket of this kind, or null. */
async function redeem(pool, ticket, kind = 'setup') {
  if (!ticket || typeof ticket !== 'string' || !AUDIENCES[kind]) return null;
  let payload;
  try { payload = jwt.verify(ticket, key(), { audience: AUDIENCES[kind], algorithms: ['HS256'] }); } catch { return null; }
  const { rows: [user] } = await pool.query("SELECT * FROM users WHERE id::text = $1 AND status = 'active'", [payload.sub]);
  if (!user) return null;
  // A set-up ticket is spent once 2FA is on; a code ticket needs 2FA on.
  if (kind === 'setup' ? user.mfa_enabled : !user.mfa_enabled) return null;
  if ((user.token_version ?? 0) !== payload.tv) return null;
  return user;
}

module.exports = { issue, redeem, TTL_SECONDS };
