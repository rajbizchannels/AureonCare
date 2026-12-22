/**
 * 42 CFR Part 2 — confidentiality of substance use disorder (SUD) patient records
 * (as amended by the 2024 final rule; compliance date 16 February 2026).
 *
 * A patient marked part2_protected has records from a Part 2 program. Inside the practice they are
 * used like any chart (role permissions and audit apply). They may LEAVE the practice — FHIR
 * export/sync, claims, lab orders, e-prescriptions, documents sent to third parties — only when:
 *   - an active written consent covers it (2.31): a single TPO consent covers treatment, payment and
 *     health care operations; a "specific" consent covers its named recipient and purpose, chosen by
 *     the user at the time; or
 *   - a bona fide medical emergency (2.51): the user records why, and the disclosure is logged.
 * Every disclosure is logged in part2_disclosures (the patient's accounting, 2.24) and the audit
 * trail, and disclosed documents carry the redisclosure notice (2.32).
 *
 * Single entries can be protected too (migration 137: part2_protected on medical_records, diagnosis,
 * prescriptions, lab_orders and claims) when only part of a chart comes from a Part 2 program. A
 * disclosure is then restricted when it carries a protected entry: the entry itself (a prescription
 * sent, a lab order, a claim), a claim whose diagnosis codes match a protected diagnosis, or an export
 * of the whole record (FHIR) when the patient has any protected entry.
 *
 * Patients' own access to their records is not a disclosure and is not restricted here.
 */

/** 42 CFR 2.32(a)(2): the short-form notice that must accompany each disclosure made with consent. */
const REDISCLOSURE_NOTICE = '42 CFR part 2 prohibits unauthorized use or disclosure of these records.';

/** 42 CFR 2.32(a)(1): the full statement, for documents with room for it. */
const REDISCLOSURE_STATEMENT = 'This record which has been disclosed to you is protected by Federal confidentiality rules (42 CFR part 2). '
  + 'These rules prohibit you from using or disclosing this record, or testimony that describes the information contained in this record, '
  + 'in any civil, criminal, administrative, or legislative proceedings by any Federal, State, or local authority, against the patient, '
  + 'unless authorized by the consent of the patient, except as provided at 42 CFR 2.12(c)(5) or as authorized by a court in accordance '
  + 'with 42 CFR 2.64 or 2.65. In addition, the Federal rules prohibit you from making any other use or disclosure of this record unless '
  + 'at least one of the following applies: (1) Further use or disclosure is expressly permitted by the written consent of the individual '
  + 'whose information is being disclosed in this record or as otherwise permitted by 42 CFR part 2. (2) You are a covered entity or '
  + 'business associate and have received the record for treatment, payment, or health care operations, or (3) You have received the '
  + 'record from a covered entity or business associate as permitted by 45 CFR part 164, subparts A and E. A general authorization for the '
  + 'release of medical or other information is NOT sufficient to meet the required elements of written consent to further use or '
  + 'redisclose the record (see 42 CFR 2.31).';

const TPO = ['treatment', 'payment', 'operations'];
const PURPOSES = [...TPO, 'other'];

const isActive = (c, now = new Date()) => !c.revoked_at
  && (!c.expires_on || new Date(`${String(c.expires_on instanceof Date ? c.expires_on.toISOString() : c.expires_on).slice(0, 10)}T23:59:59Z`) >= now);

/** Tables whose rows can be marked Part 2 one by one (migration 137). */
const ENTRY_TABLES = ['medical_records', 'diagnosis', 'prescriptions', 'lab_orders', 'claims'];

const ignoreMissing = (e) => { if (e.code === '42703' || e.code === '42P01') return null; throw e; };

/**
 * Whether a disclosure is covered by Part 2.
 * @param scope  undefined: the whole record (any protected entry counts).
 *               { flagged: true }: a new entry marked Part 2 as it is created.
 *               { entries: [{ table, id }], diagnosisCodes: [...] }: only what is sent.
 */
async function isProtected(db, patientId, scope) {
  if (scope && scope.flagged) return true; // a new entry the clinician marked as it was created
  try {
    const { rows: [p] } = await db.query('SELECT part2_protected FROM patients WHERE id::text = $1::text', [patientId]);
    if (p && p.part2_protected) return true;
  } catch (e) {
    if (e.code === '42703') return false; // migration 136 not applied yet: nothing is marked
    throw e;
  }
  if (!scope) {
    for (const t of ENTRY_TABLES) {
      const r = await db.query(`SELECT 1 FROM ${t} WHERE patient_id::text = $1::text AND part2_protected LIMIT 1`, [patientId]).catch(ignoreMissing);
      if (r && r.rowCount) return true;
    }
    return false;
  }
  for (const e of scope.entries || []) {
    if (!e || !ENTRY_TABLES.includes(e.table) || !e.id) continue;
    const r = await db.query(`SELECT 1 FROM ${e.table} WHERE id::text = $1::text AND part2_protected`, [e.id]).catch(ignoreMissing);
    if (r && r.rowCount) return true;
  }
  const codes = (scope.diagnosisCodes || []).map((c) => String(c && c.code ? c.code : c).toUpperCase().replace(/\./g, '')).filter(Boolean);
  if (codes.length) {
    const r = await db.query(
      `SELECT 1 FROM diagnosis WHERE patient_id::text = $1::text AND part2_protected
          AND upper(replace(COALESCE(diagnosis_code, ''), '.', '')) = ANY($2::text[]) LIMIT 1`, [patientId, codes]).catch(ignoreMissing);
    if (r && r.rowCount) return true;
  }
  return false;
}

/** The patient's entries marked Part 2 one by one, for the chart panel. */
async function protectedEntries(db, patientId) {
  const out = {};
  for (const t of ENTRY_TABLES) {
    const r = await db.query(`SELECT id FROM ${t} WHERE patient_id::text = $1::text AND part2_protected`, [patientId]).catch(ignoreMissing);
    out[t] = r ? r.rows.map((x) => String(x.id)) : [];
  }
  return out;
}

async function consents(db, patientId) {
  const { rows } = await db.query('SELECT * FROM part2_consents WHERE patient_id::text = $1::text ORDER BY signed_at DESC', [patientId]);
  return rows.map((c) => ({ ...c, active: isActive(c) }));
}

async function audit(req, patientId, description, metadata) {
  try {
    await req.db.query(
      `INSERT INTO audit_logs (user_id, user_email, user_role, ip_address, user_agent, action_type, resource_type, resource_name, resource_id,
                               action_description, module, patient_id, status, metadata)
       VALUES ($1, $2, $3, $4, $5, 'disclose', 'part2_record', '42 CFR Part 2 record', $6, $7, 'Part 2', $8, 'success', $9::jsonb)`,
      [req.user && req.user.id, req.user && req.user.email, req.user && req.user.role, req.ip, req.get ? req.get('user-agent') : null,
        String(patientId), description, patientId, JSON.stringify(metadata || {})]);
  } catch (e) { console.error('[part2] audit write failed:', e.message); }
}

class Part2Error extends Error {
  constructor(message, extra = {}) { super(message); this.status = 403; this.code = 'part2_consent_required'; Object.assign(this, extra); }
}

/**
 * Decide and log one disclosure. Returns { protected: false } for an unprotected patient (nothing
 * logged), or { protected: true, basis, consentId, notice } after logging. Throws Part2Error (403)
 * when nothing permits it.
 *
 * @param {object} req  express request (req.db, req.user, req.body.part2_emergency_reason, req.body.part2_consent_id)
 * @param {object} d    { patientId, purpose: treatment|payment|operations|other, recipient, description,
 *                        scope (optional, see isProtected: what is sent, when not the whole record) }
 */
async function authorizeDisclosure(req, { patientId, purpose, recipient, description, scope }) {
  if (!(await isProtected(req.db, patientId, scope))) return { protected: false };
  const p = PURPOSES.includes(purpose) ? purpose : 'other';
  const body = req.body || {};
  const list = (await consents(req.db, patientId)).filter((c) => c.active);
  let consent = null;
  if (body.part2_consent_id) {
    consent = list.find((c) => String(c.id) === String(body.part2_consent_id)) || null;
    if (!consent) throw new Part2Error('That Part 2 consent is not active for this patient (revoked, expired or not theirs).');
  } else if (TPO.includes(p)) {
    consent = list.find((c) => c.consent_type === 'tpo') || null;
  }
  let basis = consent ? 'consent' : null;
  const emergency = String(body.part2_emergency_reason || '').trim();
  if (!basis && emergency && p === 'treatment') basis = 'medical_emergency';
  if (!basis) {
    throw new Part2Error(
      'This patient\'s records are protected by 42 CFR Part 2 (substance use disorder treatment). They can leave the practice only with the patient\'s '
      + `written Part 2 consent${TPO.includes(p) ? ' for treatment, payment and operations' : ' naming this recipient and purpose'}`
      + `${p === 'treatment' ? ', or in a medical emergency (give the reason)' : ''}. Record the consent in the patient's chart → Part 2.`,
      { purpose: p, specificConsents: list.filter((c) => c.consent_type === 'specific').map((c) => ({ id: c.id, recipient: c.recipient, purpose: c.purpose })) });
  }
  await req.db.query(
    `INSERT INTO part2_disclosures (patient_id, consent_id, basis, purpose, recipient, description, emergency_reason, disclosed_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [patientId, consent ? consent.id : null, basis, p, String(recipient || 'Unknown recipient').slice(0, 500),
      String(description || '').slice(0, 1000), basis === 'medical_emergency' ? emergency.slice(0, 1000) : null, req.user && req.user.id]);
  await audit(req, patientId, `Part 2 disclosure to ${recipient} (${basis}${consent ? `, consent ${consent.id}` : ''}): ${description}`,
    { basis, purpose: p, recipient, consentId: consent ? consent.id : null });
  return { protected: true, basis, consentId: consent ? consent.id : null, notice: REDISCLOSURE_NOTICE };
}

/** Express handler wrapper: answer the Part2Error itself, pass anything else on. */
function respondPart2(res, e) {
  if (!(e instanceof Part2Error)) return false;
  res.status(403).json({ error: e.message, code: e.code, purpose: e.purpose, specificConsents: e.specificConsents });
  return true;
}

/** Whether a document about this patient needs the redisclosure notice. */
async function noticeFor(db, patientId, scope) {
  return (await isProtected(db, patientId, scope)) ? REDISCLOSURE_NOTICE : null;
}

module.exports = {
  REDISCLOSURE_NOTICE, REDISCLOSURE_STATEMENT, TPO, PURPOSES,
  isActive, isProtected, protectedEntries, ENTRY_TABLES, consents, authorizeDisclosure, respondPart2, noticeFor, Part2Error,
};
