/**
 * FHIR R4 (4.0.1) read API — /api/v1/fhir. Same keys, scopes, role permissions, plan check and
 * audit trail as the rest of v1 (routes/v1/auth.js).
 *
 *   GET metadata                       CapabilityStatement (no key needed, per the FHIR spec)
 *   GET Patient[?_id,family,given,name,birthdate,email,phone,identifier,_count,_offset]   patients:read
 *   GET Patient/{id}
 *   GET Practitioner[?_id,family,name] / Practitioner/{id}                                  practice:read
 *   GET Appointment[?_id,patient,practitioner,date,status] / Appointment/{id}               appointments:read
 *   GET Location / Location/{id}                                                            practice:read
 *
 * Responses are application/fhir+json; searches return a searchset Bundle; errors an OperationOutcome.
 * Patients protected under 42 CFR Part 2, and their appointments, are never returned.
 */
const express = require('express');
const { requireKey, keyLimiter, scope, audit } = require('./auth');

const router = express.Router();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE = 'https://app.aureoncare.tech/api/v1/fhir';
const FHIR_JSON = 'application/fhir+json; fhirVersion=4.0';

const send = (res, status, body) => res.status(status).type(FHIR_JSON).send(JSON.stringify(body));
const outcome = (res, status, code, text) => send(res, status, {
  resourceType: 'OperationOutcome', issue: [{ severity: 'error', code, diagnostics: text }],
});
const h = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) {
    if (e.fhir) return outcome(res, e.fhir, e.code, e.message);
    console.error('[fhir v1]', req.path, e.message);
    outcome(res, 500, 'exception', 'Something went wrong on our side.');
  }
};
const invalid = (msg) => Object.assign(new Error(msg), { fhir: 400, code: 'invalid' });

// ── CapabilityStatement (public) ──────────────────────────────────────────────────────────
router.get('/metadata', (req, res) => {
  const search = (names) => names.map(([name, type]) => ({ name, type }));
  const rest = (type, params, profile) => ({
    type, profile, interaction: [{ code: 'read' }, { code: 'search-type' }], searchParam: search(params),
  });
  send(res, 200, {
    resourceType: 'CapabilityStatement', status: 'active', date: '2026-12-22', kind: 'instance', fhirVersion: '4.0.1',
    format: ['application/fhir+json'], publisher: 'AureonCare',
    implementation: { description: 'AureonCare Integration API — FHIR R4 read access', url: BASE },
    software: { name: 'AureonCare', version: '1' },
    rest: [{
      mode: 'server',
      documentation: 'Read-only. Authenticate with a practice API key (Authorization: Bearer). See https://app.aureoncare.tech/docs/api/#fhir',
      security: { cors: false, service: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/restful-security-service', code: 'OAuth' }], text: 'Bearer API key' }] },
      resource: [
        rest('Patient', [['_id', 'token'], ['family', 'string'], ['given', 'string'], ['name', 'string'], ['birthdate', 'date'], ['email', 'token'], ['phone', 'token'], ['identifier', 'token']], 'http://hl7.org/fhir/StructureDefinition/Patient'),
        rest('Practitioner', [['_id', 'token'], ['family', 'string'], ['name', 'string']], 'http://hl7.org/fhir/StructureDefinition/Practitioner'),
        rest('Appointment', [['_id', 'token'], ['patient', 'reference'], ['practitioner', 'reference'], ['date', 'date'], ['status', 'token']], 'http://hl7.org/fhir/StructureDefinition/Appointment'),
        rest('Location', [['_id', 'token']], 'http://hl7.org/fhir/StructureDefinition/Location'),
      ],
    }],
  });
});

router.use(requireKey);
router.use(keyLimiter);

const paging = (req) => ({
  count: Math.min(100, Math.max(1, parseInt(req.query._count, 10) || 25)),
  offset: Math.max(0, parseInt(req.query._offset, 10) || 0),
});
function bundle(req, type, rows, { count, offset }, toResource) {
  const more = rows.length > count;
  const entries = rows.slice(0, count).map(toResource);
  const self = new URL(req.originalUrl, 'https://app.aureoncare.tech');
  const link = [{ relation: 'self', url: `${BASE}/${type}${self.search}` }];
  if (more) {
    self.searchParams.set('_offset', String(offset + count)); self.searchParams.set('_count', String(count));
    link.push({ relation: 'next', url: `${BASE}/${type}${self.search}` });
  }
  return {
    resourceType: 'Bundle', type: 'searchset', link,
    entry: entries.map((r) => ({ fullUrl: `${BASE}/${type}/${r.id}`, resource: r, search: { mode: 'match' } })),
  };
}
const NOT_PART2 = 'COALESCE(p.part2_protected, false) = false';

// ── Patient ──────────────────────────────────────────────────────────────────────────────
const GENDER = { male: 'male', female: 'female', other: 'other', m: 'male', f: 'female' };
const toPatient = (r) => ({
  resourceType: 'Patient', id: r.id, meta: { lastUpdated: r.updated_at ? new Date(r.updated_at).toISOString() : undefined },
  identifier: r.mrn ? [{ use: 'usual', type: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0203', code: 'MR' }] }, value: r.mrn }] : undefined,
  active: (r.status || 'active') === 'active',
  name: [{ use: 'official', family: r.last_name, given: [r.first_name].filter(Boolean) }],
  telecom: [r.phone && { system: 'phone', value: r.phone }, r.email && { system: 'email', value: r.email }].filter(Boolean),
  gender: GENDER[String(r.gender || '').toLowerCase()] || (r.gender ? 'unknown' : undefined),
  birthDate: r.dob || undefined,
  address: (r.address || r.city || r.zip) ? [{ line: r.address ? [r.address] : undefined, city: r.city || undefined, state: r.state || undefined, postalCode: r.zip || undefined, country: r.country || undefined }] : undefined,
});
const PCOLS = `p.id, p.mrn, p.first_name, p.last_name, to_char(p.date_of_birth, 'YYYY-MM-DD') AS dob, p.gender, p.email, p.phone,
  p.address, p.city, p.state, p.zip, p.country, p.status, p.updated_at`;

router.get('/Patient', scope('patients:read'), h(async (req, res) => {
  const pg = paging(req);
  const where = [NOT_PART2]; const params = [];
  const add = (sql, v) => { params.push(v); where.push(sql.replace(/\$\?/g, `$${params.length}`)); };
  const q = req.query;
  if (q._id) add('p.id::text = $?', String(q._id));
  if (q.family) add('p.last_name ILIKE $? || \'%\'', String(q.family));
  if (q.given) add('p.first_name ILIKE $? || \'%\'', String(q.given));
  if (q.name) add("(p.first_name ILIKE $? || '%' OR p.last_name ILIKE $? || '%')", String(q.name));
  if (q.birthdate) { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(q.birthdate))) throw invalid('birthdate must be YYYY-MM-DD.'); add('p.date_of_birth = $?::date', String(q.birthdate)); }
  if (q.email) add('lower(p.email) = lower($?)', String(q.email));
  if (q.phone) add(`regexp_replace(coalesce(p.phone, ''), '[^0-9]', '', 'g') LIKE '%' || $?`, String(q.phone).replace(/\D/g, '').slice(-9) || '-');
  if (q.identifier) add('p.mrn = $?', String(q.identifier).split('|').pop());
  params.push(pg.count + 1, pg.offset);
  const { rows } = await req.db.query(`SELECT ${PCOLS} FROM patients p WHERE ${where.join(' AND ')} ORDER BY p.last_name, p.first_name, p.id
    LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  send(res, 200, bundle(req, 'Patient', rows, pg, toPatient));
  audit(req, 'patient', { action: 'list', description: 'Integration API (FHIR): Patient search' });
}));
router.get('/Patient/:id', scope('patients:read'), h(async (req, res) => {
  const id = String(req.params.id);
  const { rows: [r] } = UUID.test(id) ? await req.db.query(`SELECT ${PCOLS} FROM patients p WHERE p.id = $1 AND ${NOT_PART2}`, [id]) : { rows: [] };
  if (!r) return outcome(res, 404, 'not-found', `Patient/${id} is not known.`);
  send(res, 200, toPatient(r));
  audit(req, 'patient', { resourceId: r.id, description: 'Integration API (FHIR): Patient read' });
}));

// ── Practitioner ─────────────────────────────────────────────────────────────────────────
const toPractitioner = (r) => ({
  resourceType: 'Practitioner', id: r.id, active: true,
  name: [{ use: 'official', family: r.last_name, given: [r.first_name].filter(Boolean) }],
  qualification: r.specialization ? [{ code: { text: r.specialization } }] : undefined,
});
const PRACT = `SELECT p.id, p.first_name, p.last_name, p.specialization FROM providers p JOIN public.users u ON u.id = p.id
  WHERE COALESCE(u.status, 'active') = 'active'
    AND EXISTS (SELECT 1 FROM public.memberships m WHERE m.user_id = u.id AND m.practice_id = $1 AND m.status = 'active')`;
router.get('/Practitioner', scope('practice:read'), h(async (req, res) => {
  const pg = paging(req);
  const params = [req.tenant.practiceId]; let extra = '';
  if (req.query._id) { params.push(String(req.query._id)); extra += ` AND p.id::text = $${params.length}`; }
  if (req.query.family) { params.push(String(req.query.family)); extra += ` AND p.last_name ILIKE $${params.length} || '%'`; }
  if (req.query.name) { params.push(String(req.query.name)); extra += ` AND (p.first_name ILIKE $${params.length} || '%' OR p.last_name ILIKE $${params.length} || '%')`; }
  params.push(pg.count + 1, pg.offset);
  const { rows } = await req.db.query(`${PRACT}${extra} ORDER BY p.last_name, p.first_name, p.id LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  send(res, 200, bundle(req, 'Practitioner', rows, pg, toPractitioner));
}));
router.get('/Practitioner/:id', scope('practice:read'), h(async (req, res) => {
  const id = String(req.params.id);
  const { rows: [r] } = UUID.test(id) ? await req.db.query(`${PRACT} AND p.id = $2`, [req.tenant.practiceId, id]) : { rows: [] };
  if (!r) return outcome(res, 404, 'not-found', `Practitioner/${id} is not known.`);
  send(res, 200, toPractitioner(r));
}));

// ── Location ─────────────────────────────────────────────────────────────────────────────
const toLocation = (r) => ({
  resourceType: 'Location', id: r.id, status: 'active', name: r.name,
  telecom: [r.phone && { system: 'phone', value: r.phone }, r.email && { system: 'email', value: r.email }].filter(Boolean),
  address: { line: r.address ? [r.address] : undefined, city: r.city || undefined, state: r.state || undefined, postalCode: r.postal_code || undefined, country: r.country || undefined },
});
router.get('/Location', scope('practice:read'), h(async (req, res) => {
  const pg = paging(req);
  const params = []; let extra = '';
  if (req.query._id) { params.push(String(req.query._id)); extra = ` AND id::text = $1`; }
  params.push(pg.count + 1, pg.offset);
  const { rows } = await req.db.query(`SELECT * FROM locations WHERE COALESCE(is_active, true)${extra} ORDER BY is_primary DESC, name, id LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  send(res, 200, bundle(req, 'Location', rows, pg, toLocation));
}));
router.get('/Location/:id', scope('practice:read'), h(async (req, res) => {
  const id = String(req.params.id);
  const { rows: [r] } = UUID.test(id) ? await req.db.query('SELECT * FROM locations WHERE id = $1 AND COALESCE(is_active, true)', [id]) : { rows: [] };
  if (!r) return outcome(res, 404, 'not-found', `Location/${id} is not known.`);
  send(res, 200, toLocation(r));
}));

// ── Appointment ──────────────────────────────────────────────────────────────────────────
const STATUS = {
  scheduled: 'booked', booked: 'booked', confirmed: 'booked', pending: 'pending', rescheduled: 'booked', checked_in: 'checked-in',
  in_progress: 'arrived', completed: 'fulfilled', cancelled: 'cancelled', canceled: 'cancelled', no_show: 'noshow', 'no-show': 'noshow',
};
const FROM_FHIR = {
  booked: ['scheduled', 'booked', 'confirmed', 'rescheduled'], pending: ['pending'], 'checked-in': ['checked_in'], arrived: ['in_progress'],
  fulfilled: ['completed'], cancelled: ['cancelled', 'canceled'], noshow: ['no_show', 'no-show'],
};
/** Wall-clock time in the practice's zone → instant with offset (FHIR instant). */
function instant(wall, tz) {
  if (!wall) return undefined;
  try {
    const asUtc = new Date(`${wall}Z`);
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz || 'UTC', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(asUtc).filter((p) => p.type !== 'literal').map((p) => [p.type, p.value]));
    const shown = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
    const offMin = Math.round((shown - asUtc.getTime()) / 60000);
    const sign = offMin >= 0 ? '+' : '-'; const a = Math.abs(offMin);
    return `${wall}${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
  } catch { return `${wall}Z`; }
}
const toAppointment = (tz) => (r) => ({
  resourceType: 'Appointment', id: r.id, status: STATUS[String(r.status || '').toLowerCase()] || 'booked',
  cancelationReason: r.cancellation_reason ? { text: r.cancellation_reason } : undefined,
  serviceType: r.appointment_type ? [{ text: r.appointment_type }] : undefined,
  description: r.reason || undefined,
  start: instant(r.s, r.timezone || tz), end: instant(r.e, r.timezone || tz), minutesDuration: r.duration_minutes || undefined,
  created: r.created_at ? new Date(r.created_at).toISOString() : undefined,
  participant: [
    { actor: { reference: `Patient/${r.patient_id}` }, status: 'accepted' },
    r.provider_id && { actor: { reference: `Practitioner/${r.provider_id}` }, status: 'accepted' },
    r.location_id && { actor: { reference: `Location/${r.location_id}` }, status: 'accepted' },
  ].filter(Boolean),
});
const ACOLS = `a.id, a.patient_id, a.provider_id, a.location_id, a.status, a.appointment_type, a.reason, a.duration_minutes, a.timezone,
  a.cancellation_reason, a.created_at, to_char(a.start_time, 'YYYY-MM-DD"T"HH24:MI:SS') AS s, to_char(a.end_time, 'YYYY-MM-DD"T"HH24:MI:SS') AS e`;
const tzOf = async (req) => ((await req.app.locals.pool.query('SELECT timezone FROM public.practices WHERE id = $1', [req.tenant.practiceId])).rows[0] || {}).timezone;
const ref = (v, type) => String(v || '').replace(new RegExp(`^(${BASE}/)?${type}/`), '');

router.get('/Appointment', scope('appointments:read'), h(async (req, res) => {
  const pg = paging(req);
  const where = [NOT_PART2]; const params = [];
  const add = (sql, v) => { params.push(v); where.push(sql.replace('$?', `$${params.length}`)); };
  const q = req.query;
  if (q._id) add('a.id::text = $?', String(q._id));
  if (q.patient) add('a.patient_id::text = $?', ref(q.patient, 'Patient'));
  if (q.practitioner) add('a.provider_id::text = $?', ref(q.practitioner, 'Practitioner'));
  if (q.status) {
    const raw = String(q.status).split(',').flatMap((x) => FROM_FHIR[x.trim()] || []);
    if (!raw.length) throw invalid(`status must be one of ${Object.keys(FROM_FHIR).join(', ')}.`);
    add('a.status = ANY($?::text[])', raw);
  }
  for (const d of [].concat(q.date || [])) {
    const m = /^(eq|ge|gt|le|lt)?(\d{4}-\d{2}-\d{2})(T\d{2}:\d{2}(:\d{2})?)?/.exec(String(d));
    if (!m) throw invalid('date must look like ge2026-03-01 or le2026-03-31T18:00.');
    const v = `${m[2]}${(m[3] || '').replace('T', ' ')}`;
    const op = m[1] || 'eq';
    if (op === 'eq' && !m[3]) add('a.start_time::date = $?::date', m[2]);
    else add(`a.start_time ${{ eq: '=', ge: '>=', gt: '>', le: '<=', lt: '<' }[op]} $?::timestamp`, op === 'le' && !m[3] ? `${m[2]} 23:59:59.999` : v);
  }
  params.push(pg.count + 1, pg.offset);
  const { rows } = await req.db.query(`SELECT ${ACOLS} FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE ${where.join(' AND ')}
    ORDER BY a.start_time, a.id LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  send(res, 200, bundle(req, 'Appointment', rows, pg, toAppointment(await tzOf(req))));
  audit(req, 'appointment', { action: 'list', description: 'Integration API (FHIR): Appointment search' });
}));
router.get('/Appointment/:id', scope('appointments:read'), h(async (req, res) => {
  const id = String(req.params.id);
  const { rows: [r] } = UUID.test(id)
    ? await req.db.query(`SELECT ${ACOLS} FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = $1 AND ${NOT_PART2}`, [id]) : { rows: [] };
  if (!r) return outcome(res, 404, 'not-found', `Appointment/${id} is not known.`);
  send(res, 200, toAppointment(await tzOf(req))(r));
  audit(req, 'appointment', { resourceId: r.id, patientId: r.patient_id, description: 'Integration API (FHIR): Appointment read' });
}));

router.use((req, res) => outcome(res, 404, 'not-supported', `${req.method} ${req.path} is not supported. See ${BASE}/metadata.`));

module.exports = router;
