/**
 * AureonCare Integration API v1 (/api/v1) — the stable API for other apps.
 *
 * Reference: https://app.aureoncare.tech/docs/api/ (OpenAPI 3.1: /api/v1/openapi.json).
 * Authentication, scopes, errors and paging: routes/v1/auth.js. FHIR R4 read API: routes/v1/fhir.js.
 *
 * Deliberately narrow: demographics, scheduling and billing. Clinical notes, prescriptions,
 * psychotherapy notes and anything under 42 CFR Part 2 are not exposed — patients marked
 * Part 2-protected, and their appointments, are left out entirely.
 *
 * Every read or change of patient data is written to the practice's audit log against the key.
 * Changes trigger the same follow-ups as the app (notifications, fees, recalls) and webhooks.
 */
const express = require('express');
const { requireKey, keyLimiter, scope, problem, ApiError, bad, notFound, handle, page, sendPage, audit, since } = require('./auth');
const { enforceActiveBilling, enforcePatientQuota } = require('../../middleware/planEnforcement');
const webhooks = require('../../services/webhooks');
const avail = require('../../services/appointmentAvailability');

const router = express.Router();

// ── Published reference (no key needed) ──────────────────────────────────────────────────
router.get('/openapi.json', (req, res) => {
  res.set('Cache-Control', 'public, max-age=300');
  res.json(require('../../openapi/v1'));
});
router.use('/fhir', require('./fhir'));

router.use(requireKey);
router.use(keyLimiter);
router.use(express.json({ limit: '200kb', type: ['application/json', 'application/merge-patch+json'] }));
router.use(enforceActiveBilling);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const needUuid = (v, what) => { if (!UUID.test(String(v || ''))) throw notFound(what); return String(v); };
const iso = (v) => (v ? new Date(v).toISOString() : null);
const num = (v) => (v == null ? null : Number(v));
const str = (v, max = 200) => (v == null ? null : String(v).trim().slice(0, max) || null);
const WALL = (col) => `to_char(${col}, 'YYYY-MM-DD"T"HH24:MI:SS')`;
const practiceOf = async (req) => {
  const { rows: [p] } = await req.app.locals.pool.query(
    'SELECT id, name, country, timezone, currency, phone, email, website, address FROM public.practices WHERE id = $1', [req.tenant.practiceId]);
  return p;
};
// Patients protected under 42 CFR Part 2 never leave through the API.
const NOT_PART2 = (alias = 'p') => `COALESCE(${alias}.part2_protected, false) = false`;

// ── Practice, providers, locations, services ─────────────────────────────────────────────
router.get('/practice', scope('practice:read'), handle(async (req, res) => {
  const p = await practiceOf(req);
  const a = p.address && typeof p.address === 'object' ? p.address : {};
  res.json({
    id: p.id, object: 'practice', name: p.name, country: p.country || null, timezone: p.timezone || null,
    currency: (p.currency || 'USD').toUpperCase(), phone: p.phone || null, email: p.email || null, website: p.website || null,
    address: { line: a.street || a.line1 || a.address || null, city: a.city || null, state: a.state || null, postal_code: a.zip || a.postalCode || a.postal_code || null, country: a.country || p.country || null },
  });
}));

const presentProvider = (r) => ({
  id: r.id, object: 'provider', first_name: r.first_name, last_name: r.last_name,
  specialty: r.specialization || null, specialty_code: r.specialty_code || null,
});
const PROVIDERS = `SELECT p.id, p.first_name, p.last_name, p.specialization, p.specialty_code
  FROM providers p JOIN public.users u ON u.id = p.id
 WHERE COALESCE(u.status, 'active') = 'active'
   AND EXISTS (SELECT 1 FROM public.memberships m WHERE m.user_id = u.id AND m.practice_id = $1 AND m.status = 'active')`;
router.get('/providers', scope('practice:read'), handle(async (req, res) => {
  const pg = page(req);
  const { rows } = await req.db.query(`${PROVIDERS} ORDER BY p.last_name, p.first_name, p.id LIMIT $2 OFFSET $3`, [req.tenant.practiceId, pg.limit + 1, pg.offset]);
  sendPage(req, res, rows, pg, presentProvider);
}));
router.get('/providers/:id', scope('practice:read'), handle(async (req, res) => {
  const { rows: [r] } = await req.db.query(`${PROVIDERS} AND p.id = $2`, [req.tenant.practiceId, needUuid(req.params.id, 'provider')]);
  if (!r) throw notFound('provider');
  res.json(presentProvider(r));
}));

const presentLocation = (r) => ({
  id: r.id, object: 'location', name: r.name, type: r.location_type || null, is_primary: !!r.is_primary,
  address: { line: r.address || null, city: r.city || null, state: r.state || null, postal_code: r.postal_code || null, country: r.country || null },
  phone: r.phone || null, email: r.email || null, timezone: r.timezone || null,
});
router.get('/locations', scope('practice:read'), handle(async (req, res) => {
  const pg = page(req);
  const { rows } = await req.db.query('SELECT * FROM locations WHERE COALESCE(is_active, true) ORDER BY is_primary DESC, name, id LIMIT $1 OFFSET $2', [pg.limit + 1, pg.offset]);
  sendPage(req, res, rows, pg, presentLocation);
}));

const presentType = (r) => ({
  id: String(r.id), object: 'appointment_type', name: r.name, description: r.description || null,
  duration_minutes: num(r.duration_minutes), max_participants: num(r.max_participants) || 1,
  deposit_amount: num(r.deposit_amount) || 0, no_show_fee: num(r.no_show_fee) || 0, late_cancel_fee: num(r.late_cancel_fee) || 0,
});
router.get('/appointment-types', scope('practice:read'), handle(async (req, res) => {
  const pg = page(req);
  const { rows } = await req.db.query(
    'SELECT * FROM appointment_types WHERE is_active AND deleted_at IS NULL ORDER BY display_order NULLS LAST, name, id LIMIT $1 OFFSET $2', [pg.limit + 1, pg.offset]);
  sendPage(req, res, rows, pg, presentType);
}));
async function typeById(req, id) {
  if (id == null || id === '') return null;
  const { rows: [t] } = await req.db.query('SELECT * FROM appointment_types WHERE id::text = $1 AND is_active AND deleted_at IS NULL', [String(id)]);
  if (!t) throw bad('No active appointment type with that id.', 'appointment_type_id');
  return t;
}

// ── Patients ─────────────────────────────────────────────────────────────────────────────
const presentPatient = (r) => ({
  id: r.id, object: 'patient', mrn: r.mrn || null, first_name: r.first_name, last_name: r.last_name,
  date_of_birth: r.dob || null, gender: r.gender || null, email: r.email || null, phone: r.phone || null,
  address: { line: r.address || null, city: r.city || null, state: r.state || null, postal_code: r.zip || null, country: r.country || null },
  status: r.status || 'active', created_at: iso(r.created_at), updated_at: iso(r.updated_at),
});
const PATIENT_COLS = `p.id, p.mrn, p.first_name, p.last_name, to_char(p.date_of_birth, 'YYYY-MM-DD') AS dob, p.gender, p.email, p.phone,
  p.address, p.city, p.state, p.zip, p.country, p.status, p.created_at, p.updated_at`;

router.get('/patients', scope('patients:read'), handle(async (req, res) => {
  const pg = page(req);
  const where = [NOT_PART2()]; const params = [];
  const add = (sql, v) => { params.push(v); where.push(sql.replace('$?', `$${params.length}`)); };
  if (req.query.email) add('lower(p.email) = lower($?)', String(req.query.email).trim());
  if (req.query.phone) add(`regexp_replace(coalesce(p.phone, ''), '[^0-9]', '', 'g') LIKE '%' || $?`, String(req.query.phone).replace(/\D/g, '').slice(-9) || '-');
  if (req.query.last_name) add('lower(p.last_name) = lower($?)', String(req.query.last_name).trim());
  if (req.query.date_of_birth) add("p.date_of_birth = $?::date", String(req.query.date_of_birth));
  if (req.query.mrn) add('p.mrn = $?', String(req.query.mrn));
  const s = since(req.query.updated_since); if (s) add('p.updated_at >= $?::timestamptz', s);
  params.push(pg.limit + 1, pg.offset);
  const { rows } = await req.db.query(
    `SELECT ${PATIENT_COLS} FROM patients p WHERE ${where.join(' AND ')} ORDER BY p.updated_at DESC NULLS LAST, p.id
      LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  sendPage(req, res, rows, pg, presentPatient);
  audit(req, 'patient', { action: 'list' });
}));
async function loadPatient(req, id) {
  const { rows: [r] } = await req.db.query(`SELECT ${PATIENT_COLS} FROM patients p WHERE p.id = $1 AND ${NOT_PART2()}`, [needUuid(id, 'patient')]);
  if (!r) throw notFound('patient');
  return r;
}
router.get('/patients/:id', scope('patients:read'), handle(async (req, res) => {
  const r = await loadPatient(req, req.params.id);
  res.json(presentPatient(r));
  audit(req, 'patient', { resourceId: r.id });
}));

const GENDERS = ['male', 'female', 'other', 'unknown'];
/** The patient fields a request may set (JSON Merge Patch semantics on PATCH: null clears). */
function patientFields(b, { creating }) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw bad('The body must be a JSON object.');
  const out = {};
  const set = (col, v) => { if (v !== undefined) out[col] = v; };
  if (creating || b.first_name !== undefined) { const v = str(b.first_name, 100); if (!v) throw bad('first_name is required.', 'first_name'); out.first_name = v; }
  if (creating || b.last_name !== undefined) { const v = str(b.last_name, 100); if (!v) throw bad('last_name is required.', 'last_name'); out.last_name = v; }
  if (creating && (b.date_of_birth === undefined || b.date_of_birth === null)) throw bad('date_of_birth is required (YYYY-MM-DD).', 'date_of_birth');
  if (b.date_of_birth !== undefined) {
    if (b.date_of_birth === null) throw bad('date_of_birth cannot be cleared.', 'date_of_birth');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.date_of_birth)) || Number.isNaN(new Date(b.date_of_birth).getTime())) throw bad('date_of_birth must be YYYY-MM-DD.', 'date_of_birth');
    if (b.date_of_birth && new Date(b.date_of_birth) > new Date()) throw bad('date_of_birth cannot be in the future.', 'date_of_birth');
    out.date_of_birth = b.date_of_birth;
  }
  if (b.gender !== undefined) {
    if (b.gender !== null && !GENDERS.includes(String(b.gender).toLowerCase())) throw bad(`gender must be one of ${GENDERS.join(', ')}.`, 'gender');
    out.gender = b.gender && String(b.gender).toLowerCase();
  }
  if (b.email !== undefined) {
    if (b.email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(b.email))) throw bad('email is not a valid address.', 'email');
    out.email = b.email && String(b.email).trim().toLowerCase().slice(0, 200);
  }
  if (b.phone !== undefined) {
    if (b.phone !== null && String(b.phone).replace(/\D/g, '').length < 6) throw bad('phone is not a valid number. Use E.164, e.g. +4915123456789.', 'phone');
    out.phone = b.phone && String(b.phone).trim().slice(0, 30);
  }
  if (b.mrn !== undefined) {
    if (!creating && !str(b.mrn, 50)) throw bad('mrn cannot be cleared.', 'mrn');
    out.mrn = str(b.mrn, 50);
  }
  const a = b.address;
  if (a !== undefined) {
    if (a !== null && typeof a !== 'object') throw bad('address must be an object.', 'address');
    const x = a || {};
    for (const [k, col, n] of [['line', 'address', 300], ['city', 'city', 100], ['state', 'state', 50], ['postal_code', 'zip', 20], ['country', 'country', 2]]) {
      if (a === null || x[k] !== undefined) out[col] = x[k] == null ? null : String(x[k]).trim().slice(0, n) || null;
    }
    if (out.country && !/^[A-Za-z]{2}$/.test(out.country)) throw bad('address.country must be an ISO 3166-1 alpha-2 code, e.g. DE.', 'address.country');
    if (out.country) out.country = out.country.toUpperCase();
  }
  if (b.status !== undefined) {
    if (!['active', 'inactive'].includes(b.status)) throw bad('status must be active or inactive.', 'status');
    out.status = b.status;
  }
  return out;
}

router.post('/patients', scope('patients:write'), enforcePatientQuota, handle(async (req, res) => {
  const f = patientFields(req.body, { creating: true });
  await req.db.query('BEGIN');
  let r;
  try {
    // MRNs continue the practice's MRN-<n> series unless the caller sends its own.
    await req.db.query("SELECT pg_advisory_xact_lock(hashtext('mrn:' || current_schema()))");
    if (!f.mrn) {
      const { rows: [m] } = await req.db.query("SELECT MAX(CAST(SUBSTRING(mrn FROM 5) AS INTEGER)) AS n FROM patients WHERE mrn ~ '^MRN-[0-9]+$'");
      f.mrn = `MRN-${(m.n || 0) + 1}`;
    } else if ((await req.db.query('SELECT 1 FROM patients WHERE mrn = $1', [f.mrn])).rows.length) {
      throw new ApiError(409, 'mrn_taken', 'Another patient already has that MRN.');
    }
    const cols = Object.keys(f);
    ({ rows: [r] } = await req.db.query(
    `INSERT INTO patients (id, ${cols.join(', ')}, status, created_at, updated_at)
     VALUES (gen_random_uuid(), ${cols.map((_, i) => `$${i + 1}`).join(', ')}, $${cols.length + 1}, now(), now()) RETURNING id`,
    [...cols.map((c) => f[c]), f.status || 'active']));
    await req.db.query('COMMIT');
  } catch (e) { await req.db.query('ROLLBACK').catch(() => {}); throw e; }
  const p = await loadPatient(req, r.id);
  res.status(201).set('Location', `/api/v1/patients/${p.id}`).json(presentPatient(p));
  audit(req, 'patient', { resourceId: p.id, action: 'create' });
  webhooks.emit(req.app.locals.pool, req.tenant.practiceId, 'patient.created', { object: 'patient', id: p.id });
}));

router.patch('/patients/:id', scope('patients:write'), handle(async (req, res) => {
  const cur = await loadPatient(req, req.params.id);
  const f = patientFields(req.body, { creating: false });
  const cols = Object.keys(f);
  if (!cols.length) throw bad('Nothing to change: send at least one field.');
  await req.db.query(`UPDATE patients SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`,
    [cur.id, ...cols.map((c) => f[c])]);
  const p = await loadPatient(req, cur.id);
  res.json(presentPatient(p));
  audit(req, 'patient', { resourceId: p.id, action: 'update', description: `Integration API changed: ${cols.join(', ')}` });
  webhooks.emit(req.app.locals.pool, req.tenant.practiceId, 'patient.updated', { object: 'patient', id: p.id });
}));

// ── Appointments ─────────────────────────────────────────────────────────────────────────
const STATUSES = ['scheduled', 'confirmed', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show'];
const normStatus = (s) => ({ canceled: 'cancelled', 'no-show': 'no_show', booked: 'scheduled', pending: 'scheduled', rescheduled: 'scheduled' }[s] || s);
const APPT_COLS = `a.id, a.patient_id, a.provider_id, a.location_id, a.appointment_type, a.status, a.reason, a.duration_minutes,
  ${WALL('a.start_time')} AS start_wall, ${WALL('a.end_time')} AS end_wall, a.timezone, a.booking_source, a.meeting_url,
  a.cancelled_at, a.cancellation_reason, a.created_at, a.updated_at,
  (SELECT t.id::text FROM appointment_types t WHERE lower(t.name) = lower(a.appointment_type) AND t.deleted_at IS NULL ORDER BY t.is_active DESC LIMIT 1) AS type_id`;
const presentAppt = (tz) => (r) => ({
  id: r.id, object: 'appointment', patient_id: r.patient_id, provider_id: r.provider_id, location_id: r.location_id || null,
  appointment_type_id: r.type_id || null, appointment_type: r.appointment_type || null,
  start: r.start_wall, end: r.end_wall, timezone: r.timezone || tz || null, duration_minutes: num(r.duration_minutes),
  status: normStatus(r.status), reason: r.reason || null, booking_source: r.booking_source || null, meeting_url: r.meeting_url || null,
  cancelled_at: iso(r.cancelled_at), cancellation_reason: r.cancellation_reason || null, created_at: iso(r.created_at), updated_at: iso(r.updated_at),
});
async function loadAppt(req, id) {
  const { rows: [r] } = await req.db.query(
    `SELECT ${APPT_COLS} FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = $1 AND ${NOT_PART2()}`, [needUuid(id, 'appointment')]);
  if (!r) throw notFound('appointment');
  return r;
}
const tzOf = async (req) => ((await practiceOf(req)) || {}).timezone || null;
const wallParam = (v, name) => {
  if (v === undefined) return null;
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/.test(String(v))) throw bad(`${name} must be YYYY-MM-DD or YYYY-MM-DDTHH:MM:SS (practice local time).`, name);
  return String(v).replace('T', ' ');
};

router.get('/appointments', scope('appointments:read'), handle(async (req, res) => {
  const pg = page(req);
  const where = [NOT_PART2()]; const params = [];
  const add = (sql, v) => { params.push(v); where.push(sql.replace('$?', `$${params.length}`)); };
  if (req.query.patient_id) add('a.patient_id::text = $?', String(req.query.patient_id));
  if (req.query.provider_id) add('a.provider_id::text = $?', String(req.query.provider_id));
  if (req.query.location_id) add('a.location_id::text = $?', String(req.query.location_id));
  if (req.query.status) {
    const st = String(req.query.status).split(',').map((x) => x.trim());
    if (st.some((x) => !STATUSES.includes(x))) throw bad(`status must be one of ${STATUSES.join(', ')} (comma-separate several).`, 'status');
    const raw = st.flatMap((x) => (x === 'cancelled' ? ['cancelled', 'canceled'] : x === 'no_show' ? ['no_show', 'no-show'] : x === 'scheduled' ? ['scheduled', 'booked', 'pending', 'rescheduled'] : [x]));
    add('a.status = ANY($?::text[])', raw);
  }
  const from = wallParam(req.query.start_from, 'start_from'); if (from) add('a.start_time >= $?::timestamp', from);
  const to = wallParam(req.query.start_to, 'start_to'); if (to) add('a.start_time < $?::timestamp', to.length === 10 ? `${to} 23:59:59.999` : to);
  const s = since(req.query.updated_since); if (s) add('a.updated_at >= $?::timestamptz', s);
  params.push(pg.limit + 1, pg.offset);
  const { rows } = await req.db.query(
    `SELECT ${APPT_COLS} FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE ${where.join(' AND ')}
      ORDER BY a.start_time, a.id LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  sendPage(req, res, rows, pg, presentAppt(await tzOf(req)));
  audit(req, 'appointment', { action: 'list' });
}));
router.get('/appointments/:id', scope('appointments:read'), handle(async (req, res) => {
  const r = await loadAppt(req, req.params.id);
  res.json(presentAppt(await tzOf(req))(r));
  audit(req, 'appointment', { resourceId: r.id, patientId: r.patient_id });
}));

/** Free start times: ?provider_id&date (YYYY-MM-DD) [&appointment_type_id | &duration_minutes] [&days=1..14]. */
router.get('/availability', scope('appointments:read'), handle(async (req, res) => {
  const providerId = needUuid(req.query.provider_id, 'provider');
  if (!(await avail.providerAtPractice(req.db, providerId, req.tenant.practiceId))) throw notFound('provider');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || ''))) throw bad('date is required, as YYYY-MM-DD.', 'date');
  const t = await typeById(req, req.query.appointment_type_id);
  const duration = t ? Number(t.duration_minutes) || 30 : Math.min(480, Math.max(5, parseInt(req.query.duration_minutes, 10) || 30));
  const days = Math.min(14, Math.max(1, parseInt(req.query.days, 10) || 1));
  const tz = await tzOf(req);
  const slots = [];
  for (let i = 0; i < days; i += 1) {
    const d = new Date(`${req.query.date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + i);
    const out = await avail.slotsFor(req.db, { providerId, patientId: null, date: d.toISOString().slice(0, 10), durationMinutes: duration, tz });
    for (const s of out || []) slots.push({ start: s.startTime, end: s.endTime });
  }
  res.json({ provider_id: providerId, timezone: tz, duration_minutes: duration, data: slots });
}));

async function followUps(req, before, after) {
  const pool = req.app.locals.pool;
  try { if (after.status === 'completed') await require('../../services/memberships').recordUse(req.db, after); } catch (e) { console.error('[api v1] membership follow-up:', e.message); }
  try { await require('../../services/appointmentFees').onStatusChange(pool, req.db, req.tenant.practiceId, before, after); } catch (e) { console.error('[api v1] fee follow-up:', e.message); }
  try { await require('../../services/recalls').onAppointment(req.db, after, 'status'); } catch (_) { /* best effort */ }
}
const dispatch = (req, event, data) => require('../../services/notificationService').dispatch(req.db, event, data).catch(() => {});

router.post('/appointments', scope('appointments:write'), handle(async (req, res) => {
  const b = req.body || {};
  const patient = await loadPatient(req, b.patient_id);
  const providerId = needUuid(b.provider_id, 'provider');
  if (!(await avail.providerAtPractice(req.db, providerId, req.tenant.practiceId))) throw bad('provider_id is not an active provider at this practice.', 'provider_id');
  const t = await typeById(req, b.appointment_type_id);
  const duration = t ? Number(t.duration_minutes) || 30 : parseInt(b.duration_minutes, 10);
  if (!(duration >= 5 && duration <= 480)) throw bad('Send appointment_type_id, or duration_minutes between 5 and 480.', 'duration_minutes');
  const tz = await tzOf(req);
  const start = avail.normalizeStart(b.start, tz);
  if (!start) throw bad('start must be a date-time: practice local time (2026-03-02T09:30:00) or with an offset.', 'start');
  if (start <= avail.nowWall(tz)) throw bad('start must be in the future.', 'start');
  const end = start.replace(/^(.{10}) (.{8})$/, '$1 $2') && (await req.db.query(`SELECT to_char($1::timestamp + ($2 || ' minutes')::interval, 'YYYY-MM-DD HH24:MI:SS') AS e`, [start, String(duration)])).rows[0].e;
  const status = b.status === undefined ? 'scheduled' : b.status;
  if (!['scheduled', 'confirmed'].includes(status)) throw bad('status for a new appointment must be scheduled or confirmed.', 'status');
  let locationId = null;
  if (b.location_id) {
    const { rows } = await req.db.query('SELECT id FROM locations WHERE id::text = $1 AND COALESCE(is_active, true)', [String(b.location_id)]);
    if (!rows.length) throw bad('No active location with that id.', 'location_id');
    locationId = rows[0].id;
  }
  await req.db.query('BEGIN');
  let row;
  try {
    await req.db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`appt:${providerId}`]);
    const clash = await avail.checkSlot(req.db, { providerId, patientId: patient.id, start, end });
    if (clash) throw new ApiError(409, 'slot_unavailable', clash.error || 'That time is not available.', { conflict: clash.conflictType || null });
    ({ rows: [row] } = await req.db.query(
      `INSERT INTO appointments (patient_id, provider_id, practice_id, appointment_type, start_time, end_time, duration_minutes,
                                 reason, status, location_id, timezone, booking_source, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5::timestamp, $6::timestamp, $7, $8, $9, $10, $11, 'api', now(), now()) RETURNING *`,
      [patient.id, providerId, req.tenant.practiceId, t ? t.name : (str(b.appointment_type, 100) || 'Appointment'), start, end, duration,
        str(b.reason, 1000), status, locationId, tz]));
    await req.db.query('COMMIT');
  } catch (e) { await req.db.query('ROLLBACK').catch(() => {}); throw e; }
  const r = await loadAppt(req, row.id);
  res.status(201).set('Location', `/api/v1/appointments/${r.id}`).json(presentAppt(tz)(r));
  audit(req, 'appointment', { resourceId: r.id, patientId: r.patient_id, action: 'create' });
  try { await require('../../services/recalls').onAppointment(req.db, row, 'created'); } catch (_) { /* best effort */ }
  dispatch(req, 'appointment.created', { appointment: row });
}));

/** Reschedule (start / provider), change status, or edit reason/location. Cancelling has its own endpoint. */
router.patch('/appointments/:id', scope('appointments:write'), handle(async (req, res) => {
  const b = req.body || {};
  const cur = await loadAppt(req, req.params.id);
  const { rows: [before] } = await req.db.query('SELECT * FROM appointments WHERE id = $1', [cur.id]);
  const tz = await tzOf(req);
  const known = ['start', 'provider_id', 'status', 'reason', 'location_id'];
  const extra = Object.keys(b).filter((k) => !known.includes(k));
  if (extra.length) throw bad(`These fields cannot be changed: ${extra.join(', ')}. Changeable: ${known.join(', ')}.`, extra[0]);
  if (!Object.keys(b).length) throw bad('Nothing to change: send at least one field.');
  if (b.status === 'cancelled') throw bad('Cancel with POST /appointments/{id}/cancel, which applies the practice\'s cancellation rules.', 'status');
  if (b.status !== undefined && !STATUSES.includes(b.status)) throw bad(`status must be one of ${STATUSES.filter((x) => x !== 'cancelled').join(', ')}.`, 'status');
  if (normStatus(before.status) === 'cancelled') throw new ApiError(409, 'appointment_cancelled', 'This appointment is cancelled and cannot be changed. Book a new one.');

  const sets = []; const vals = [cur.id];
  const put = (sql, v) => { vals.push(v); sets.push(sql.replace('$?', `$${vals.length}`)); };
  let moved = false;
  const newProvider = b.provider_id !== undefined ? needUuid(b.provider_id, 'provider') : before.provider_id;
  if (b.provider_id !== undefined && !(await avail.providerAtPractice(req.db, newProvider, req.tenant.practiceId))) throw bad('provider_id is not an active provider at this practice.', 'provider_id');
  let start = cur.start_wall.replace('T', ' ');
  if (b.start !== undefined) {
    start = avail.normalizeStart(b.start, tz);
    if (!start) throw bad('start must be a date-time: practice local time (2026-03-02T09:30:00) or with an offset.', 'start');
    if (start <= avail.nowWall(tz)) throw bad('start must be in the future.', 'start');
  }
  if (b.start !== undefined || b.provider_id !== undefined) {
    moved = start !== cur.start_wall.replace('T', ' ') || String(newProvider) !== String(before.provider_id);
  }
  if (b.reason !== undefined) put('reason = $?', str(b.reason, 1000));
  if (b.location_id !== undefined) {
    if (b.location_id !== null) {
      const { rows } = await req.db.query('SELECT id FROM locations WHERE id::text = $1 AND COALESCE(is_active, true)', [String(b.location_id)]);
      if (!rows.length) throw bad('No active location with that id.', 'location_id');
    }
    put('location_id = $?', b.location_id);
  }
  if (b.status !== undefined) put('status = $?', b.status);

  await req.db.query('BEGIN');
  try {
    if (moved) {
      await req.db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`appt:${newProvider}`]);
      const duration = Number(before.duration_minutes) > 0 ? Number(before.duration_minutes) : 30;
      const { rows: [{ e }] } = await req.db.query(`SELECT to_char($1::timestamp + ($2 || ' minutes')::interval, 'YYYY-MM-DD HH24:MI:SS') AS e`, [start, String(duration)]);
      const clash = await avail.checkSlot(req.db, { providerId: newProvider, patientId: before.patient_id, start, end: e, excludeAppointmentId: before.id });
      if (clash) throw new ApiError(409, 'slot_unavailable', clash.error || 'That time is not available.', { conflict: clash.conflictType || null });
      put('start_time = $?::timestamp', start); put('end_time = $?::timestamp', e); put('provider_id = $?', newProvider);
      sets.push('previous_start_time = start_time', 'rescheduled_at = now()', 'reschedule_count = COALESCE(reschedule_count, 0) + 1', 'reminder_sent_at = NULL');
    }
    if (sets.length) await req.db.query(`UPDATE appointments SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, vals);
    if (moved) {
      await req.db.query('SAVEPOINT rd');
      try { await req.db.query('DELETE FROM reminder_deliveries WHERE appointment_id = $1', [before.id]); await req.db.query('RELEASE SAVEPOINT rd'); }
      catch (_) { await req.db.query('ROLLBACK TO SAVEPOINT rd'); }
    }
    await req.db.query('COMMIT');
  } catch (e) { await req.db.query('ROLLBACK').catch(() => {}); throw e; }

  const { rows: [after] } = await req.db.query('SELECT * FROM appointments WHERE id = $1', [before.id]);
  const r = await loadAppt(req, before.id);
  res.json(presentAppt(tz)(r));
  audit(req, 'appointment', { resourceId: r.id, patientId: r.patient_id, action: 'update', description: `Integration API changed: ${Object.keys(b).join(', ')}` });
  if (b.status !== undefined && b.status !== before.status) await followUps(req, before, after);
  if (moved) dispatch(req, 'appointment.rescheduled', { appointment: after, previousStartTime: cur.start_wall.replace('T', ' ') });
  else if (b.status !== undefined && b.status !== before.status) dispatch(req, 'appointment.status_changed', { appointment: after, old_status: before.status });
  else webhooks.emit(req.app.locals.pool, req.tenant.practiceId, 'appointment.updated', { object: 'appointment', id: after.id, patient_id: after.patient_id });
}));

router.post('/appointments/:id/cancel', scope('appointments:write'), handle(async (req, res) => {
  const cur = await loadAppt(req, req.params.id);
  const { cancelAppointment } = require('../../services/appointmentCancellation');
  try {
    await cancelAppointment(req.app.locals.pool, req.db, {
      appointmentId: cur.id, practiceId: req.tenant.practiceId, schemaName: req.tenant.schemaName,
      actorId: null, actorRole: 'api_key', reason: req.body && req.body.reason, source: 'api', ip: req.ip, userAgent: req.headers['user-agent'],
    });
  } catch (e) {
    if (e.statusCode === 400 || e.statusCode === 409) throw new ApiError(409, 'appointment_cancelled', 'This appointment is already cancelled.');
    throw e;
  }
  const r = await loadAppt(req, cur.id);
  res.json(presentAppt(await tzOf(req))(r));
  audit(req, 'appointment', { resourceId: r.id, patientId: r.patient_id, action: 'cancel' });
}));

// ── Billing (read) ───────────────────────────────────────────────────────────────────────
const presentInvoice = (cur) => (r) => ({
  id: r.id, object: 'invoice', number: r.invoice_number, patient_id: r.patient_id, provider_id: r.provider_id || null,
  status: r.status, currency: cur, issue_date: r.issue_date || null, due_date: r.due_date || null,
  subtotal: num(r.subtotal), discount: num(r.discount_amount) || 0, tax: num(r.tax_amount) || 0, total: num(r.total_amount),
  amount_paid: num(r.amount_paid) || 0, balance_due: num(r.balance_due), created_at: iso(r.created_at), updated_at: iso(r.updated_at),
  ...(r.items ? { items: r.items.map((i) => ({ description: i.description, quantity: num(i.quantity), unit_price: num(i.unit_price), discount_percent: num(i.discount_percent) || 0, total: num(i.total), procedure_code: i.cpt_code || null, diagnosis_code: i.icd_code || null })) } : {}),
});
const INVOICE_COLS = `i.id, i.invoice_number, i.patient_id, i.provider_id, i.status, to_char(i.issue_date, 'YYYY-MM-DD') AS issue_date,
  to_char(i.due_date, 'YYYY-MM-DD') AS due_date, i.subtotal, i.discount_amount, i.tax_amount, i.total_amount, i.amount_paid, i.balance_due, i.created_at, i.updated_at`;
const currencyOf = async (req) => (((await practiceOf(req)) || {}).currency || 'USD').toUpperCase();

router.get('/invoices', scope('billing:read'), handle(async (req, res) => {
  const pg = page(req);
  const where = [NOT_PART2()]; const params = [];
  const add = (sql, v) => { params.push(v); where.push(sql.replace('$?', `$${params.length}`)); };
  if (req.query.patient_id) add('i.patient_id::text = $?', String(req.query.patient_id));
  if (req.query.status) add('i.status = $?', String(req.query.status));
  const s = since(req.query.updated_since); if (s) add('i.updated_at >= $?::timestamptz', s);
  params.push(pg.limit + 1, pg.offset);
  const { rows } = await req.db.query(
    `SELECT ${INVOICE_COLS} FROM billing_invoices i JOIN patients p ON p.id = i.patient_id WHERE ${where.join(' AND ')}
      ORDER BY i.created_at DESC, i.id LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  sendPage(req, res, rows, pg, presentInvoice(await currencyOf(req)));
  audit(req, 'invoice', { action: 'list' });
}));
router.get('/invoices/:id', scope('billing:read'), handle(async (req, res) => {
  const { rows: [r] } = await req.db.query(
    `SELECT ${INVOICE_COLS} FROM billing_invoices i JOIN patients p ON p.id = i.patient_id WHERE i.id = $1 AND ${NOT_PART2()}`, [needUuid(req.params.id, 'invoice')]);
  if (!r) throw notFound('invoice');
  r.items = (await req.db.query('SELECT * FROM billing_invoice_items WHERE invoice_id = $1 ORDER BY sort_order NULLS LAST, created_at', [r.id])).rows;
  res.json(presentInvoice(await currencyOf(req))(r));
  audit(req, 'invoice', { resourceId: r.id, patientId: r.patient_id });
}));

const presentPayment = (cur) => (r) => ({
  id: r.id, object: 'payment', number: r.payment_number, invoice_id: r.invoice_id || null, patient_id: r.patient_id,
  amount: num(r.amount), refunded_amount: num(r.refunded_amount) || 0, currency: cur, method: r.payment_method || null,
  status: r.voided_at ? 'voided' : (r.status || 'completed'), reference: r.reference_number || null,
  paid_at: iso(r.payment_date || r.created_at), created_at: iso(r.created_at),
});
router.get('/payments', scope('billing:read'), handle(async (req, res) => {
  const pg = page(req);
  const where = [NOT_PART2()]; const params = [];
  const add = (sql, v) => { params.push(v); where.push(sql.replace('$?', `$${params.length}`)); };
  if (req.query.patient_id) add('bp.patient_id::text = $?', String(req.query.patient_id));
  if (req.query.invoice_id) add('bp.invoice_id::text = $?', String(req.query.invoice_id));
  const f = since(req.query.paid_from, 'paid_from'); if (f) add('COALESCE(bp.payment_date, bp.created_at) >= $?::timestamptz', f);
  const t = since(req.query.paid_to, 'paid_to'); if (t) add('COALESCE(bp.payment_date, bp.created_at) < $?::timestamptz', t);
  params.push(pg.limit + 1, pg.offset);
  const { rows } = await req.db.query(
    `SELECT bp.* FROM billing_payments bp JOIN patients p ON p.id = bp.patient_id WHERE ${where.join(' AND ')}
      ORDER BY COALESCE(bp.payment_date, bp.created_at) DESC, bp.id LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  sendPage(req, res, rows, pg, presentPayment(await currencyOf(req)));
  audit(req, 'payment', { action: 'list' });
}));
router.get('/payments/:id', scope('billing:read'), handle(async (req, res) => {
  const { rows: [r] } = await req.db.query(
    `SELECT bp.* FROM billing_payments bp JOIN patients p ON p.id = bp.patient_id WHERE bp.id = $1 AND ${NOT_PART2()}`, [needUuid(req.params.id, 'payment')]);
  if (!r) throw notFound('payment');
  res.json(presentPayment(await currencyOf(req))(r));
  audit(req, 'payment', { resourceId: r.id, patientId: r.patient_id });
}));

// ── Webhooks ─────────────────────────────────────────────────────────────────────────────
const pool = (req) => req.app.locals.pool;
router.get('/webhooks/event-types', scope('webhooks:manage'), (req, res) => {
  res.json({ data: Object.entries(webhooks.EVENTS).map(([type, description]) => ({ type, description })) });
});
router.get('/webhooks', scope('webhooks:manage'), handle(async (req, res) => {
  res.json({ data: await webhooks.list(pool(req), req.tenant.practiceId), next_cursor: null });
}));
router.post('/webhooks', scope('webhooks:manage'), handle(async (req, res) => {
  const b = req.body || {};
  const out = await webhooks.create(pool(req), req.tenant.practiceId, { url: b.url, events: b.events, description: b.description, expiresInDays: b.expires_in_days }, { keyId: req.apiKey.id, keyExpiresAt: req.apiKey.expiresAt })
    .catch((e) => { throw e.statusCode === 400 ? bad(e.message, /event/i.test(e.message) ? 'events' : 'url') : e; });
  res.status(201).set('Location', `/api/v1/webhooks/${out.id}`).json({ ...out, object: 'webhook_endpoint' });
}));
router.get('/webhooks/:id', scope('webhooks:manage'), handle(async (req, res) => {
  const r = await webhooks.get(pool(req), req.tenant.practiceId, needUuid(req.params.id, 'webhook endpoint'));
  if (!r) throw notFound('webhook endpoint');
  res.json({ ...webhooks.present(r), object: 'webhook_endpoint' });
}));
router.patch('/webhooks/:id', scope('webhooks:manage'), handle(async (req, res) => {
  const b = req.body || {};
  const out = await webhooks.update(pool(req), req.tenant.practiceId, needUuid(req.params.id, 'webhook endpoint'), { url: b.url, events: b.events, description: b.description, enabled: b.enabled })
    .catch((e) => { throw e.statusCode === 400 ? bad(e.message, /event/i.test(e.message) ? 'events' : 'url') : e; });
  if (!out) throw notFound('webhook endpoint');
  res.json({ ...out, object: 'webhook_endpoint' });
}));
router.delete('/webhooks/:id', scope('webhooks:manage'), handle(async (req, res) => {
  if (!(await webhooks.remove(pool(req), req.tenant.practiceId, needUuid(req.params.id, 'webhook endpoint')))) throw notFound('webhook endpoint');
  res.status(204).end();
}));
router.post('/webhooks/:id/test', scope('webhooks:manage'), handle(async (req, res) => {
  const r = await webhooks.test(pool(req), req.tenant.practiceId, needUuid(req.params.id, 'webhook endpoint'));
  if (!r) throw notFound('webhook endpoint');
  res.json({ delivered: r.ok, status_code: r.status, error: r.error });
}));
router.get('/webhooks/:id/deliveries', scope('webhooks:manage'), handle(async (req, res) => {
  const id = needUuid(req.params.id, 'webhook endpoint');
  if (!(await webhooks.get(pool(req), req.tenant.practiceId, id))) throw notFound('webhook endpoint');
  const rows = await webhooks.deliveries(pool(req), req.tenant.practiceId, id, req.query.limit);
  res.json({ data: rows.map((d) => ({ id: d.id, event_id: d.event_id, event_type: d.event_type, status: d.status, attempts: d.attempts,
    last_status_code: d.last_status_code, last_error: d.last_error, next_attempt_at: d.status === 'pending' ? iso(d.next_attempt_at) : null,
    delivered_at: iso(d.delivered_at), created_at: iso(d.created_at) })), next_cursor: null });
}));

// Anything else under /api/v1 is a 404 problem, not the app's HTML.
router.use((req, res) => problem(res, 404, 'not_found', `There is no ${req.method} ${req.baseUrl}${req.path}. See https://app.aureoncare.tech/docs/api/.`));
// Malformed JSON bodies.
// eslint-disable-next-line no-unused-vars
router.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') return problem(res, 400, 'invalid_json', 'The request body is not valid JSON.');
  if (err && err.type === 'entity.too.large') return problem(res, 413, 'body_too_large', 'The request body is too large (200 KB at most).');
  console.error('[api v1] unhandled:', err && err.message);
  return problem(res, 500, 'server_error', 'Something went wrong on our side.');
});

module.exports = router;
