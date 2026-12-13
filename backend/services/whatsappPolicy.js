// WhatsApp is not offered to US practices: Meta signs no HIPAA Business Associate Agreement, so
// appointment, prescription and message notices (which reveal that someone is a patient) must not
// go over WhatsApp for them. The server refuses to send; the apps hide every WhatsApp option.
//
// The practice is found from the connection's schema (each practice has its own), so any sender
// holding the practice's tenant connection can ask. Cached for a few minutes per schema.

const US = /^(us|usa|u\.s\.a?\.?|united states( of america)?)$/i;
const isUSCountry = (c) => US.test(String(c || '').trim());

const TTL_MS = 5 * 60 * 1000;
const cache = new Map(); // schema or practice id → { allowed, at }

function remember(key, allowed) {
  cache.set(key, { allowed, at: Date.now() });
  return allowed;
}
function cached(key) {
  const c = cache.get(key);
  return c && Date.now() - c.at < TTL_MS ? c.allowed : undefined;
}

/** True unless the practice is in the United States. Unknown practice: allowed. */
async function whatsappAllowedForPractice(pool, practiceId) {
  if (!pool || !practiceId) return true;
  const key = `p:${practiceId}`;
  const hit = cached(key);
  if (hit !== undefined) return hit;
  try {
    const { rows: [p] } = await pool.query('SELECT country FROM public.practices WHERE id::text = $1::text', [practiceId]);
    return remember(key, !(p && isUSCountry(p.country)));
  } catch (_) { return true; }
}

/** The same, for a practice's tenant connection (req.db, or a job's per-tenant client). */
async function whatsappAllowed(db) {
  if (!db || typeof db.query !== 'function') return true;
  try {
    const { rows: [s] } = await db.query('SELECT current_schema() AS schema');
    const schema = s && s.schema;
    if (!schema || schema === 'public') return true;
    const key = `s:${schema}`;
    const hit = cached(key);
    if (hit !== undefined) return hit;
    const { rows: [p] } = await db.query(
      `SELECT p.country FROM control.tenants t JOIN public.practices p ON p.id::text = t.practice_id::text
        WHERE t.schema_name = $1 LIMIT 1`, [schema]);
    return remember(key, !(p && isUSCountry(p.country)));
  } catch (_) { return true; }
}

/** After a practice changes country. */
function forget() { cache.clear(); }

module.exports = { isUSCountry, whatsappAllowed, whatsappAllowedForPractice, forget };
