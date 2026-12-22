/**
 * Shared group notes: one note per group session.
 *
 * The clinician writes the shared part once (what the group did) and a short part for each member
 * (that person's own data, response and plan). Signing files one chart entry per member who attended
 * (medical_records, record_type 'group_note'): the shared part plus that member's own part. No chart
 * entry names another member, and a member's own part is never shown in anyone else's chart.
 * Signed notes are locked. Attendance recorded on the note is copied to the session's roster.
 */

const FORMATS = {
  dap: {
    label: 'DAP',
    individual: [['data', 'Data'], ['assessment', 'Assessment'], ['plan', 'Plan']],
  },
  birp: {
    label: 'BIRP',
    individual: [['behaviour', 'Behaviour'], ['response', 'Response'], ['plan', 'Plan']],
  },
  soap: {
    label: 'SOAP',
    individual: [['subjective', 'Subjective'], ['objective', 'Objective'], ['assessment', 'Assessment'], ['plan', 'Plan']],
  },
  free: { label: 'Free text', individual: [['note', 'Note']] },
};
// The shared part is the same for every format; BIRP's "Intervention" is the group's interventions.
const SHARED = [['topic', 'Topic and goals'], ['interventions', 'Interventions and activities'], ['process', 'Group process']];
const ATTENDANCE = ['attended', 'no_show', 'left_early'];
const MAX = 20000;

const bad = (msg, statusCode = 400) => Object.assign(new Error(msg), { statusCode });
const clean = (fields, obj) => {
  const out = {};
  for (const [k] of fields) {
    const v = obj && obj[k];
    if (v == null || v === '') continue;
    if (typeof v !== 'string') throw bad(`${k} must be text.`);
    if (v.length > MAX) throw bad(`${k} is too long (at most ${MAX} characters).`);
    out[k] = v;
  }
  return out;
};
async function tx(pool, schema, fn) {
  if (!/^[a-z_][a-z0-9_]*$/.test(String(schema))) throw bad('No practice selected.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO ${schema}, public, control`);
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
}
const hasText = (o) => Object.values(o || {}).some((v) => String(v).trim());

async function loadSession(db, sessionId) {
  const { rows: [s] } = await db.query(
    `SELECT s.*, CONCAT(pr.first_name, ' ', pr.last_name) AS provider_name
       FROM group_sessions s LEFT JOIN providers pr ON pr.id = s.provider_id WHERE s.id::text = $1`, [sessionId]);
  if (!s) throw bad('Group session not found.', 404);
  return s;
}

/** The note for a session (or an empty draft), with one row per member on the roster. */
async function getNote(db, sessionId) {
  const s = await loadSession(db, sessionId);
  const { rows: [note] } = await db.query('SELECT * FROM group_session_notes WHERE session_id = $1', [s.id]);
  const { rows: roster } = await db.query(
    `SELECT a.id AS attendee_id, a.patient_id, a.status, p.first_name, p.last_name, p.mrn
       FROM group_session_attendees a JOIN patients p ON p.id = a.patient_id
      WHERE a.session_id = $1 AND a.status IN ('booked', 'attended', 'no_show')
      ORDER BY p.last_name, p.first_name`, [s.id]);
  const parts = note
    ? (await db.query('SELECT * FROM group_session_note_clients WHERE note_id = $1', [note.id])).rows
    : [];
  const byPatient = new Map(parts.map((c) => [String(c.patient_id), c]));
  const ids = new Set(roster.map((r) => String(r.patient_id)));
  const clients = roster.map((r) => {
    const c = byPatient.get(String(r.patient_id));
    return {
      patient_id: r.patient_id, attendee_id: r.attendee_id, name: `${r.first_name || ''} ${r.last_name || ''}`.trim(), mrn: r.mrn,
      attendance: c ? c.attendance : (r.status === 'no_show' ? 'no_show' : 'attended'),
      individual: c ? c.individual : {}, part2_protected: c ? c.part2_protected : false, record_id: c ? c.record_id : null,
    };
  });
  // A member taken off the roster after the note was signed keeps their filed part.
  for (const c of parts) {
    if (ids.has(String(c.patient_id))) continue;
    const { rows: [p] } = await db.query('SELECT first_name, last_name, mrn FROM patients WHERE id = $1', [c.patient_id]);
    clients.push({ patient_id: c.patient_id, attendee_id: c.attendee_id, name: p ? `${p.first_name || ''} ${p.last_name || ''}`.trim() : '', mrn: p && p.mrn,
      attendance: c.attendance, individual: c.individual, part2_protected: c.part2_protected, record_id: c.record_id, removed: true });
  }
  return {
    session: { id: s.id, title: s.title, start_time: s.start_time, end_time: s.end_time, status: s.status, provider_id: s.provider_id, provider_name: (s.provider_name || '').trim() || null },
    note: note
      ? { id: note.id, format: note.format, shared: note.shared, status: note.status, signed_by: note.signed_by, signed_at: note.signed_at, updated_at: note.updated_at }
      : { id: null, format: 'dap', shared: {}, status: 'draft' },
    clients,
    formats: Object.fromEntries(Object.entries(FORMATS).map(([k, f]) => [k, { label: f.label, individual: f.individual }])),
    shared_fields: SHARED,
  };
}

/** Save the draft: format, shared part, and each member's part. */
async function saveNote(pool, schema, sessionId, body, userId) {
  return tx(pool, schema, (db) => saveNoteIn(db, sessionId, body, userId));
}
async function saveNoteIn(db, sessionId, body, userId) {
  const s = await loadSession(db, sessionId);
  const format = body && body.format ? String(body.format) : 'dap';
  if (!FORMATS[format]) throw bad('Choose DAP, BIRP, SOAP or free text.');
  const shared = clean(SHARED, body && body.shared);
  const { rows: [existing] } = await db.query('SELECT * FROM group_session_notes WHERE session_id = $1 FOR UPDATE', [s.id]);
  if (existing && existing.status === 'signed') throw bad('This group note is signed and can no longer be changed.', 409);

  const { rows: roster } = await db.query(
    `SELECT id, patient_id FROM group_session_attendees WHERE session_id = $1 AND status IN ('booked', 'attended', 'no_show')`, [s.id]);
  const onRoster = new Map(roster.map((r) => [String(r.patient_id), r.id]));
  const clients = Array.isArray(body && body.clients) ? body.clients : [];
  for (const c of clients) {
    if (!onRoster.has(String(c && c.patient_id))) throw bad('A note can only be written for members of this group session.');
    if (c.attendance && !ATTENDANCE.includes(c.attendance)) throw bad('Attendance must be attended, no_show or left_early.');
  }

  const { rows: [note] } = existing
    ? await db.query(`UPDATE group_session_notes SET format = $2, shared = $3, updated_by = $4, updated_at = now() WHERE id = $1 RETURNING *`,
      [existing.id, format, JSON.stringify(shared), userId || null])
    : await db.query(`INSERT INTO group_session_notes (session_id, format, shared, created_by, updated_by) VALUES ($1, $2, $3, $4, $4) RETURNING *`,
      [s.id, format, JSON.stringify(shared), userId || null]);
  for (const c of clients) {
    const individual = clean(FORMATS[format].individual, c.individual);
    await db.query(
      `INSERT INTO group_session_note_clients (note_id, patient_id, attendee_id, attendance, individual, part2_protected, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT (note_id, patient_id) DO UPDATE SET attendance = EXCLUDED.attendance, individual = EXCLUDED.individual,
         part2_protected = EXCLUDED.part2_protected, attendee_id = EXCLUDED.attendee_id, updated_at = now()`,
      [note.id, c.patient_id, onRoster.get(String(c.patient_id)), c.attendance || 'attended', JSON.stringify(individual), Boolean(c.part2_protected)]);
  }
  return getNote(db, s.id);
}

/** The chart entry for one member: the shared part and their own part, no other member named. */
function renderEntry(session, note, client) {
  const f = FORMATS[note.format] || FORMATS.free;
  const when = new Date(session.start_time);
  const lines = [
    `Group session: ${session.title}`,
    `Date: ${when.toISOString().slice(0, 10)}${session.provider_name ? ` · Facilitator: ${session.provider_name}` : ''}`,
    `Attendance: ${client.attendance === 'left_early' ? 'left early' : 'attended'}`,
    `Format: ${f.label}`,
    '',
    'Group (shared):',
  ];
  for (const [k, label] of SHARED) if (note.shared && note.shared[k]) lines.push(`${label}: ${note.shared[k]}`);
  lines.push('', 'This member:');
  for (const [k, label] of f.individual) if (client.individual && client.individual[k]) lines.push(`${label}: ${client.individual[k]}`);
  return lines.join('\n');
}

/**
 * Sign: lock the note, file one chart entry per member who attended (or left early), and copy
 * attendance to the roster. Runs in one transaction on the request's tenant connection.
 */
async function signNote(pool, schema, sessionId, user) {
  return tx(pool, schema, (db) => signNoteIn(db, sessionId, user));
}
async function signNoteIn(db, sessionId, user) {
  const s = await loadSession(db, sessionId);
  const { rows: [note] } = await db.query('SELECT * FROM group_session_notes WHERE session_id = $1 FOR UPDATE', [s.id]);
  if (!note) throw bad('Save the group note before signing it.');
  if (note.status === 'signed') throw bad('This group note is already signed.', 409);
  if (!hasText(note.shared)) throw bad('Write the shared part (at least the topic) before signing.');
  const { rows: parts } = await db.query('SELECT * FROM group_session_note_clients WHERE note_id = $1', [note.id]);
  const present = parts.filter((c) => c.attendance !== 'no_show');
  if (!present.length) throw bad('Mark at least one member as attended before signing.');
  const missing = present.filter((c) => !hasText(c.individual));
  if (missing.length) throw bad(`Write a part for every member who attended (${missing.length} still empty), or mark them as not attended.`);

  const session = { ...s, provider_name: (s.provider_name || '').trim() || null };
  const date = new Date(s.start_time).toISOString().slice(0, 10);
  const filed = [];
  {
    for (const c of parts) {
      if (c.attendee_id) {
        await db.query(`UPDATE group_session_attendees SET status = $2 WHERE id = $1 AND status IN ('booked', 'attended', 'no_show')`,
          [c.attendee_id, c.attendance === 'no_show' ? 'no_show' : 'attended']);
      }
      if (c.attendance === 'no_show') continue;
      const { rows: [rec] } = await db.query(
        `INSERT INTO medical_records (patient_id, provider_id, record_type, record_date, title, description, source, part2_protected)
         VALUES ($1, $2, 'group_note', $3, $4, $5, 'group_note', $6) RETURNING id`,
        [c.patient_id, s.provider_id || null, date, `Group note — ${s.title}`.slice(0, 255), renderEntry(session, note, c), Boolean(c.part2_protected)]);
      await db.query('UPDATE group_session_note_clients SET record_id = $2, updated_at = now() WHERE id = $1', [c.id, rec.id]);
      filed.push({ patient_id: c.patient_id, record_id: rec.id });
    }
    await db.query(`UPDATE group_session_notes SET status = 'signed', signed_by = $2, signed_at = now(), updated_at = now() WHERE id = $1`, [note.id, user && user.id]);
  }
  return { ...(await getNote(db, s.id)), filed };
}

module.exports = { FORMATS, SHARED, getNote, saveNote, signNote, renderEntry };
