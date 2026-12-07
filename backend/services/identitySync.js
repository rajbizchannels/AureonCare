// One person, one identity: keep name, date of birth, gender, phone, email and address the
// same on the account (public.users) and on every record that IS that account —
//   * the patient chart in each practice (<practice schema>.patients, patients.id = users.id),
//   * the provider record (public.providers, providers.id = users.id; it has no date of birth,
//     gender or address columns, so for a provider those live on the account).
//
// Every write path that changes one of these fields calls propagateIdentity() after its own
// write, so editing either side updates the other: staff editing a chart, the patient portal
// and mobile profile, user management and a person's own profile, the provider screen, and
// invitation acceptance.
//
// Which practices: the account's default practice (users.practice_id), every practice it has
// a membership in, and every practice its portal identity is registered at. A chart for the
// same person in another practice is updated too — that is the point: the person is one
// person, and before this the copies drifted apart.
//
// Email is the sign-in identifier, so it gets stricter rules (checkEmailChange):
//   * unique across accounts (case-insensitive) — a clash is refused, never merged;
//   * the person may always change their own;
//   * anyone else may change it only when the account belongs to their practice alone (no
//     other practice, no chart elsewhere) and is a patient-only account, or the editor is
//     that practice's administrator. Otherwise one practice could move the sign-in address
//     of somebody who also works or is treated elsewhere, then reset their password — the
//     same reasoning as the shared-account rule in routes/users.js.
//   There is no email-change verification flow in the application today, so none is added
//   here; the portal identity index is re-registered for the new address so portal sign-in
//   keeps working (services/portalRouting.js).

const { assertSchema } = require('../db/tenantClient');

/** Field -> accepted request aliases. */
const ALIASES = {
  first_name: ['first_name', 'firstName'],
  last_name: ['last_name', 'lastName'],
  date_of_birth: ['date_of_birth', 'dateOfBirth', 'dob'],
  gender: ['gender'],
  phone: ['phone'],
  email: ['email'],
  address: ['address'],
  city: ['city'],
  state: ['state'],
  zip: ['zip'],
};
const FIELDS = Object.keys(ALIASES);
const PROVIDER_FIELDS = ['first_name', 'last_name', 'phone', 'email'];
// Never cleared by a blank value: a chart and an account always have a name, and an empty
// sign-in address would lock the person out.
const NOT_BLANKABLE = new Set(['first_name', 'last_name', 'email', 'date_of_birth']);

/** Dates as YYYY-MM-DD, so the same day compares equal whether it came from pg or JSON. */
function dateOnly(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) {
    const y = v.getFullYear(); const m = String(v.getMonth() + 1).padStart(2, '0'); const d = String(v.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const s = String(v).trim();
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : s;
}

function normalise(field, v) {
  if (v === undefined || v === null) return undefined;
  if (field === 'date_of_birth') return dateOnly(v) || undefined;
  if (typeof v === 'object') return undefined; // e.g. a structured address object: the route flattens it first
  let s = String(v).trim();
  if (field === 'email') s = s.toLowerCase();
  if (s === '' && NOT_BLANKABLE.has(field)) return undefined;
  return s;
}

/** The identity fields present in a request body or row, under their canonical names. */
function pickIdentity(src) {
  const out = {};
  if (!src) return out;
  for (const f of FIELDS) {
    for (const alias of ALIASES[f]) {
      if (src[alias] !== undefined) {
        const v = normalise(f, src[alias]);
        if (v !== undefined) out[f] = v;
        break;
      }
    }
  }
  return out;
}

/** Comparable value of a field, for mismatch reports. */
function comparable(field, v) {
  if (v == null) return '';
  if (field === 'date_of_birth') return dateOnly(v) || '';
  const s = String(v).trim();
  return field === 'email' ? s.toLowerCase() : s;
}

// Columns of public.users / providers, read once: a database without migration 127 has no
// date_of_birth/gender/address on users, and must keep working (those fields then stay on
// the chart only).
let columnCache = null;
async function columns(pool) {
  if (columnCache) return columnCache;
  const { rows } = await pool.query(
    `SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name IN ('users', 'providers')`);
  const users = new Set(); const providers = new Set();
  for (const r of rows) (r.table_name === 'users' ? users : providers).add(r.column_name);
  columnCache = { users, providers };
  return columnCache;
}

/**
 * Practices (with their schema) where this account may have a chart: its default practice,
 * its memberships, and the practices its portal identity is registered at.
 */
async function linkedPractices(pool, userId, email) {
  const ids = new Set();
  const { rows } = await pool.query(
    `SELECT practice_id FROM public.users WHERE id = $1 AND practice_id IS NOT NULL
     UNION SELECT practice_id FROM public.memberships WHERE user_id = $1`, [userId]);
  rows.forEach((r) => ids.add(String(r.practice_id)));
  const out = [];
  if (ids.size) {
    const { rows: t } = await pool.query(
      `SELECT id AS tenant_id, practice_id, schema_name FROM control.tenants
        WHERE practice_id = ANY($1::uuid[]) AND schema_name IS NOT NULL`, [[...ids]]);
    out.push(...t);
  }
  if (email) {
    try {
      const { emailHmac, isConfigured } = require('../utils/blindIndex');
      if (isConfigured()) {
        const { rows: r2 } = await pool.query(
          `SELECT t.id AS tenant_id, t.practice_id, t.schema_name
             FROM control.resolve_portal_tenants($1) x JOIN control.tenants t ON t.id = x.tenant_id
            WHERE t.schema_name IS NOT NULL`, [emailHmac(email)]);
        for (const r of r2) if (!out.some((o) => o.schema_name === r.schema_name)) out.push(r);
      }
    } catch (_) { /* no portal index here: the account's own practices are enough */ }
  }
  return out.filter((t) => { try { assertSchema(t.schema_name); return true; } catch { return false; } });
}

/** Schemas among `practices` that hold a chart with this id. */
async function practicesWithChart(pool, userId, practices) {
  const found = [];
  for (const t of practices) {
    try {
      const { rows } = await pool.query(`SELECT 1 FROM ${assertSchema(t.schema_name)}.patients WHERE id = $1`, [userId]);
      if (rows.length) found.push(t);
    } catch (err) {
      if (err.code !== '42P01') throw err; // a practice without a patients table holds no chart
    }
  }
  return found;
}

/**
 * May `actor` change the sign-in email of account `userId` to `newEmail`?
 * Returns null when allowed (or nothing changes), else { status, error }.
 *   actor: { id, role, practiceId }   (req.user)
 */
async function checkEmailChange(pool, userId, newEmail, actor = {}) {
  const email = normalise('email', newEmail);
  if (!email || !userId) return null;
  const { rows: [u] } = await pool.query('SELECT id, email, role FROM public.users WHERE id::text = $1::text', [String(userId)]);
  if (!u) return null; // a chart with no account: nothing to sign in with
  if (String(u.email || '').toLowerCase() === email) return null;
  const { rows: clash } = await pool.query(
    'SELECT 1 FROM public.users WHERE LOWER(email) = $1 AND id <> $2 LIMIT 1', [email, u.id]);
  if (clash.length) {
    return { status: 409, error: 'That email address is already used by another account. Each person needs their own sign-in email.' };
  }
  if (actor.id && String(actor.id) === String(u.id)) return null;

  const practices = await linkedPractices(pool, u.id, u.email);
  const withChart = await practicesWithChart(pool, u.id, practices);
  const all = new Set([...practices, ...withChart].map((t) => String(t.practice_id)));
  const onlyHere = actor.practiceId && [...all].every((p) => p === String(actor.practiceId));
  if (!onlyHere) {
    return { status: 409, code: 'identity_shared',
      error: 'This person\'s account is also used at another practice, so its sign-in email can only be changed by the person themselves.' };
  }
  const { rows: staffRoles } = await pool.query(
    `SELECT 1 FROM public.memberships WHERE user_id = $1 AND role <> 'patient' AND status = 'active' LIMIT 1`, [u.id]);
  const staffAccount = (u.role && u.role !== 'patient') || staffRoles.length > 0;
  if (staffAccount && actor.role !== 'admin') {
    return { status: 403, code: 'identity_staff',
      error: 'This email is a staff member\'s sign-in. Only an administrator or the person themselves can change it.' };
  }
  return null;
}

/** UPDATE <table> SET only the given fields; returns the row count. */
async function updateRow(client, table, idCol, id, values) {
  const keys = Object.keys(values);
  if (!keys.length) return 0;
  const sets = keys.map((k, i) => `${k} = $${i + 2}`);
  const res = await client.query(
    `UPDATE ${table} SET ${sets.join(', ')}, updated_at = NOW() WHERE ${idCol}::text = $1::text`,
    [String(id), ...keys.map((k) => values[k])]);
  return res.rowCount;
}

/**
 * Copy identity changes to every record of this person.
 *
 * @param pool      the shared pool (NOT a tenant-scoped handle: this crosses practices)
 * @param userId    users.id = patients.id = providers.id
 * @param changes   a request body or row; only identity fields are used (pickIdentity)
 * @param opts.originSchema   the practice schema whose chart was just written (skipped)
 * @param opts.skip           { user, provider } — the record the caller already wrote
 * @returns { updated: [{ table, schema? }], emailChanged }
 *
 * Call checkEmailChange() first when an email may change: this function enforces only
 * uniqueness (the database's), not who may change it.
 */
async function propagateIdentity(pool, userId, changes, opts = {}) {
  const fields = pickIdentity(changes);
  const out = { updated: [], emailChanged: false };
  if (!userId || !Object.keys(fields).length) return out;
  const skip = opts.skip || {};
  const cols = await columns(pool);

  const { rows: [before] } = await pool.query('SELECT id, email FROM public.users WHERE id::text = $1::text', [String(userId)]);
  // A chart with no account (a walk-in without email) has nothing to sync with.
  if (!before) return out;
  const oldEmail = String(before.email || '').toLowerCase();

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (!skip.user) {
      const userValues = {};
      for (const f of FIELDS) if (f in fields && cols.users.has(f)) userValues[f] = fields[f];
      if (await updateRow(client, 'public.users', 'id', userId, userValues)) out.updated.push({ table: 'users' });
    }
    if (!skip.provider) {
      const provValues = {};
      for (const f of PROVIDER_FIELDS) if (f in fields && cols.providers.has(f)) provValues[f] = fields[f];
      if (await updateRow(client, 'public.providers', 'id', userId, provValues)) out.updated.push({ table: 'providers' });
    }
    const practices = await linkedPractices(client, userId, oldEmail);
    for (const t of practices) {
      if (opts.originSchema && t.schema_name === opts.originSchema) continue;
      await client.query('SAVEPOINT chart');
      try {
        if (await updateRow(client, `${assertSchema(t.schema_name)}.patients`, 'id', userId, fields)) {
          out.updated.push({ table: 'patients', schema: t.schema_name, tenantId: t.tenant_id });
        }
        await client.query('RELEASE SAVEPOINT chart');
      } catch (err) {
        await client.query('ROLLBACK TO SAVEPOINT chart');
        if (err.code !== '42P01') throw err;
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.code === '23505') {
      const e = new Error('That email address is already used by another account.');
      e.statusCode = 409; e.code = '23505';
      throw e;
    }
    throw err;
  } finally {
    client.release();
  }

  if (fields.email && fields.email !== oldEmail) {
    out.emailChanged = true;
    // Portal sign-in finds the practice by a keyed hash of the email: register the new address
    // for every practice where this person has a chart, so the change does not lock them out.
    try {
      const { registerIdentity } = require('./portalRouting');
      const practices = await linkedPractices(pool, userId, oldEmail);
      for (const t of await practicesWithChart(pool, userId, practices)) {
        await registerIdentity(pool, fields.email, t.tenant_id);
      }
    } catch (err) {
      console.warn('[identitySync] could not re-register the portal identity:', err.message);
    }
  }
  return out;
}

/** Turn a refusal from checkEmailChange or a 409 from propagateIdentity into a response. */
function sendIdentityError(res, err) {
  if (!err) return false;
  const status = err.status || err.statusCode;
  if (!status) return false;
  res.status(status).json({ error: err.error || err.message, code: err.code && err.code !== '23505' ? err.code : 'email_taken' });
  return true;
}

module.exports = {
  FIELDS, PROVIDER_FIELDS, pickIdentity, comparable, dateOnly,
  linkedPractices, practicesWithChart, checkEmailChange, propagateIdentity, sendIdentityError,
  _resetColumnCache: () => { columnCache = null; },
};
