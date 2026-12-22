// Domain-based self-service joining.
//
// Every decision about whether an email address grants access to a practice lives here, so
// there is one place to audit rather than a rule re-implemented per signup route.
//
// The rule, in full: an address grants nothing unless the practice has PROVEN control of
// the domain (a DNS TXT record we placed and verified) AND the signup has PROVEN control
// of the address (a verified OAuth email, or a clicked verification link). Either one
// alone is worthless — a domain claim without address proof lets anyone type
// "ceo@theclinic.com", and address proof without a domain claim tells us nothing about
// which practice the person belongs to.

const dns = require('dns').promises;
const crypto = require('crypto');

// Logged once, not per request: a missing table is a deployment state, not an event.
let warnedMissingTable = false;

const TXT_PREFIX = 'aureoncare-domain-verification=';

/** Domains nobody may claim: control of a mailbox here says nothing about an employer. */
const PUBLIC_EMAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com',
  'yahoo.com', 'yahoo.co.uk', 'yahoo.co.in', 'icloud.com', 'me.com', 'mac.com',
  'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'gmx.net', 'mail.com',
  'yandex.com', 'zoho.com', 'fastmail.com', 'tutanota.com', 'hey.com', 'qq.com',
  '163.com', '126.com', 'naver.com', 'rediffmail.com',
]);

/** The domain part of an address, lowercased. Null when the input is not an address. */
function domainOf(email) {
  const m = /^[^@\s]+@([^@\s]+\.[^@\s]+)$/.exec(String(email || '').trim().toLowerCase());
  return m ? m[1] : null;
}

/**
 * Is this something a practice may claim at all?
 *
 * Rejecting the public mailbox providers is the single most important check here. Without
 * it, one practice claiming gmail.com would capture the signup of every Gmail user on the
 * platform — and because a Google OAuth email IS provider-verified, they would sail
 * straight through the address-proof half of the rule too.
 */
function isClaimable(domain) {
  const d = String(domain || '').trim().toLowerCase();
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d)) {
    return { ok: false, reason: 'That does not look like a domain name.' };
  }
  if (d.length > 253) return { ok: false, reason: 'That domain name is too long.' };
  if (PUBLIC_EMAIL_DOMAINS.has(d)) {
    return {
      ok: false,
      reason: 'Public email providers cannot be claimed — an address there does not show '
        + 'who someone works for. Use a domain your practice controls.',
    };
  }
  // A bare TLD has no apex to publish a record at, and claiming one would be absurd.
  if (d.split('.').length < 2) return { ok: false, reason: 'Claim a full domain, e.g. clinic.com.' };
  return { ok: true, domain: d };
}

const newToken = () => TXT_PREFIX + crypto.randomBytes(24).toString('base64url');

/**
 * Look for the claim token in the domain's TXT records.
 *
 * Checks the apex and the _aureoncare subdomain, because plenty of DNS setups already have
 * an apex TXT record they would rather not touch.
 */
async function checkDnsToken(domain, token) {
  const names = [domain, `_aureoncare.${domain}`];
  const seen = [];
  for (const name of names) {
    let records;
    try {
      records = await dns.resolveTxt(name);
    } catch (err) {
      // NXDOMAIN/ENODATA on the subdomain is entirely normal; keep looking.
      seen.push(`${name}: ${err.code || 'lookup failed'}`);
      continue;
    }
    // Long TXT values arrive split into chunks; join before comparing.
    const values = records.map((chunks) => chunks.join(''));
    if (values.includes(token)) return { verified: true, foundAt: name };
    seen.push(`${name}: ${values.length} record(s), none matching`);
  }
  return { verified: false, detail: seen.join('; ') };
}

/**
 * Which practice, if any, should a signup at this address join — and on what terms?
 *
 * Returns null when nothing matches, which is the common case and must stay cheap.
 * `verified_at IS NOT NULL` is in the WHERE clause rather than checked afterwards: an
 * unverified claim must never be able to influence a signup, so it should not be able to
 * reach the caller at all.
 */
async function resolveDomainClaim(pool, email) {
  const domain = domainOf(email);
  if (!domain || PUBLIC_EMAIL_DOMAINS.has(domain)) return null;

  let rows;
  try {
    ({ rows } = await pool.query(
      `SELECT d.id, d.practice_id, d.domain, d.join_policy, d.default_role, p.name AS practice_name
         FROM public.practice_domains d
         JOIN public.practices p ON p.id = d.practice_id
        WHERE LOWER(d.domain) = $1
          AND d.verified_at IS NOT NULL
          AND d.join_policy <> 'disabled'
        LIMIT 1`,
      [domain]
    ));
  } catch (err) {
    // Migration 080 has not been applied here. This lookup runs on the SOCIAL SIGN-IN
    // path, so letting 42P01 escape turned "no domain claims exist" into a 500 on every
    // Google and Microsoft login that had no invite — the feature is additive and must
    // never be able to break authentication on a database that predates it.
    if (err.code === '42P01') {
      if (!warnedMissingTable) {
        warnedMissingTable = true;
        console.warn(
          '[domainJoin] public.practice_domains is missing — treating every address as '
          + 'unclaimed. Apply migration 080_domain_join_requests.sql to enable '
          + 'domain-verified self-service joining.'
        );
      }
      return null;
    }
    throw err;
  }
  return rows[0] || null;
}

/**
 * Which practice, if any, has VERIFIED this domain — whatever its join policy.
 *
 * Used where the question is ownership rather than admission: a new practice may not be
 * signed up with an address at a domain another practice has proven it controls (the person
 * belongs with that practice, and should be invited or ask to join), and a domain cannot be
 * verified by a second practice. An unverified claim is not ownership, so it never appears
 * here: several practices may register the same domain until one of them verifies it
 * (migration 127 makes verified domains unique).
 *
 * Returns { practiceId, practiceName, joinPolicy, domain } or null.
 */
async function verifiedDomainOwner(pool, domainOrEmail, { excludePracticeId = null } = {}) {
  const raw = String(domainOrEmail || '').trim().toLowerCase();
  const domain = raw.includes('@') ? domainOf(raw) : raw;
  if (!domain || PUBLIC_EMAIL_DOMAINS.has(domain)) return null;
  try {
    const { rows } = await pool.query(
      `SELECT d.practice_id, d.domain, d.join_policy, p.name AS practice_name
         FROM public.practice_domains d
         JOIN public.practices p ON p.id = d.practice_id
        WHERE LOWER(d.domain) = $1 AND d.verified_at IS NOT NULL
          AND ($2::uuid IS NULL OR d.practice_id <> $2::uuid)
        LIMIT 1`,
      [domain, excludePracticeId]
    );
    if (!rows[0]) return null;
    return {
      practiceId: rows[0].practice_id,
      practiceName: rows[0].practice_name,
      joinPolicy: rows[0].join_policy,
      domain: rows[0].domain,
    };
  } catch (err) {
    if (err.code === '42P01') return null; // migration 080 not applied: nothing is claimed
    throw err;
  }
}

/**
 * The refusal a sign-up gets when its email domain is verified by an existing practice.
 * The practice name is included only when that practice accepts join requests — the same
 * thing GET /api/team-access/lookup already discloses — so a domain held with joining
 * disabled reveals nothing about who holds it.
 */
function domainTakenBody(owner) {
  const canJoin = owner.joinPolicy !== 'disabled';
  const who = canJoin && owner.practiceName ? `${owner.practiceName}` : 'an existing practice';
  return {
    error: `The email domain ${owner.domain} is already verified by ${who} on AureonCare, so a new `
      + 'practice cannot be registered with it. Ask that practice\'s administrator to invite you'
      + (canJoin ? ', or use "Ask to join".' : '.'),
    code: 'domain_verified_elsewhere',
    domain: owner.domain,
    practiceName: canJoin ? owner.practiceName : undefined,
    canRequestJoin: canJoin,
  };
}

module.exports = {
  verifiedDomainOwner,
  domainTakenBody,
  domainOf,
  isClaimable,
  newToken,
  checkDnsToken,
  resolveDomainClaim,
  PUBLIC_EMAIL_DOMAINS,
  TXT_PREFIX,
};
