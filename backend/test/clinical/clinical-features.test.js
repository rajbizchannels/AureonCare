// Clinical features (migration 112): recurring appointments, dental charting + CDT codes,
// psychotherapy notes, superbill + patient statement, scored PHQ-9 / GAD-7, the chiropractic and
// complementary-medicine packs, body-region charting, vitals and trends.

const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4891';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
process.env.AC_MSG_KEY = process.env.AC_MSG_KEY || crypto.randomBytes(32).toString('base64');
process.env.FRONTEND_URL = 'https://app.example.test';
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const OM = require(path.join(BACKEND, 'services/outcomeMeasures.js'));
const series = require(path.join(BACKEND, 'services/appointmentSeries.js'));
const { validatePack } = require(path.join(BACKEND, 'utils/specialtyPackSchema.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (method, url, token, body, headers = {}) => {
  const r = await fetch(BASE + url, { method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const buf = Buffer.from(await r.arrayBuffer());
  let b = null; try { b = JSON.parse(buf.toString('utf8')); } catch { b = buf.toString('utf8'); }
  return { status: r.status, body: b, raw: buf, type: r.headers.get('content-type') || '' };
};
const report = (err) => {
  let failed = 0;
  for (const [n, c] of results) { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}`); if (!c) failed += 1; }
  if (err) { console.error(`\nSTOPPED: ${err.message || err}`); console.error(err); }
  else console.log(`\n${results.length - failed}/${results.length} checks passed.`);
  process.exit(err || failed ? 1 : 0);
};
const day = (offset) => { const d = new Date(Date.now() + offset * 864e5); return d.toISOString().slice(0, 10); };
const nextWeekday = (wd, minDays = 3) => { for (let i = minDays; i < minDays + 8; i += 1) { const d = new Date(Date.now() + i * 864e5); if (d.getUTCDay() === wd) return d.toISOString().slice(0, 10); } return null; };

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const t = await provisionTenant(pool, { name: `Clinical ${RUN}` });
  const S = t.tenant.schema_name;
  await pool.query("UPDATE public.practices SET currency = 'eur', country = 'IE', npi = '1234567893', tax_id = 'IE1234567T' WHERE id::text = $1", [t.practiceId]);
  const mk = async (role, first) => {
    const email = `${role}_${first}_${RUN}@example.com`.toLowerCase();
    const { rows: [u] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,npi,license_number,created_at)
      VALUES (gen_random_uuid(),$1,$2,'Test',$3,'active',$4,$5,$6,$7,NOW()) RETURNING id`,
      [email, first, role, await bcrypt.hash(PW, 12), t.practiceId, role === 'doctor' ? '1245319599' : null, role === 'doctor' ? 'LIC-77' : null]);
    if (role === 'doctor') await pool.query(`INSERT INTO public.providers (id, first_name, last_name, specialization) VALUES ($1,$2,'Test','Therapy') ON CONFLICT (id) DO NOTHING`, [u.id, first]);
    return { id: u.id, token: (await call('POST', '/api/auth/login', null, { email, password: PW })).body.token };
  };
  const admin = await mk('admin', 'Ada');
  const doc = await mk('doctor', 'Dana');
  const doc2 = await mk('doctor', 'Drew');
  const desk = await mk('receptionist', 'Rae');
  // Specialty charts are switched on by the practice's specialties (Practice Setup).
  const CF = require(path.join(BACKEND, 'services/clinicalFeatures.js'));
  check('meal plans and the food diary are for nutrition practices only', CF.featuresFor(['nutrition']).mealPlans && CF.featuresFor(['nutrition']).foodDiary
    && !['general_practice', 'internal_medicine', 'endocrinology', 'complementary_medicine', 'paediatrics', 'fertility'].some((c) => CF.featuresFor([c]).mealPlans || CF.featuresFor([c]).foodDiary));
  const SPECIALTIES = ['dentistry', 'dermatology', 'general_practice'];
  await call('PUT', '/api/practice-setup/state', admin.token, { specialtyCodes: SPECIALTIES });
  const P = crypto.randomUUID();
  await pool.query(`INSERT INTO ${S}.patients (id, first_name, last_name, mrn, date_of_birth, email, address) VALUES ($1,'Pat','Lee',$2,'1985-04-03',$3,'1 Main St, Dublin')`,
    [P, `MRN-C${RUN}`, `pat_${RUN}@example.com`]);

  // ── 1. recurring appointments ────────────────────────────────────────────────────
  const mon = nextWeekday(1);
  const exp = series.expand(`${mon} 10:00`, 50, { frequency: 'weekly', weekdays: [1, 4], occurrences: 6 });
  check('a weekly Mon+Thu rule gives 6 sessions on Mondays and Thursdays at 10:00',
    exp.occurrences.length === 6 && exp.occurrences.every((o) => [1, 4].includes(new Date(`${o.start.slice(0, 10)}T00:00:00Z`).getUTCDay()) && o.start.slice(11, 16) === '10:00' && o.end.slice(11, 16) === '10:50'));
  check('...every 2 weeks until a date stops at that date', series.expand(`${mon} 09:00`, 30, { frequency: 'weekly', interval: 2, untilDate: day(60) }).occurrences.every((o) => o.start.slice(0, 10) <= day(60)));
  check('...monthly on the 31st skips months without one', series.expand('2027-01-31 09:00', 30, { frequency: 'monthly', occurrences: 3 }).occurrences.map((o) => o.start.slice(5, 10)).join(',') === '01-31,03-31,05-31');
  check('...an empty rule is refused', (() => { try { series.expand(`${mon} 09:00`, 30, { frequency: 'weekly' }); return false; } catch (e) { return e.statusCode === 400; } })());
  // a clash on the third session
  const clashDay = exp.occurrences[2].start.slice(0, 10);
  await pool.query(`INSERT INTO ${S}.appointments (patient_id, provider_id, start_time, end_time, duration_minutes, status) VALUES ($1,$2,$3,$4,30,'scheduled')`,
    [P, doc.id, `${clashDay} 10:15:00`, `${clashDay} 10:45:00`]);
  const body = { patient_id: P, provider_id: doc.id, start_time: `${mon} 10:00`, duration_minutes: 50, appointment_type: 'Therapy session', rule: { frequency: 'weekly', weekdays: [1, 4], occurrences: 6 } };
  const prev = await call('POST', '/api/appointment-series/preview', desk.token, body);
  check(`preview lists the sessions and marks the clash (got ${prev.status})`, prev.status === 200 && prev.body.sessions.length === 6 && prev.body.sessions.filter((s) => s.conflict).length === 1 && /FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TH;COUNT=6/.test(prev.body.rrule));
  check('a series needs a provider (clear 400, not a database error)', (await call('POST', '/api/appointment-series', desk.token, { ...body, provider_id: null, skip_conflicts: true })).status === 400);
  const refused = await call('POST', '/api/appointment-series', desk.token, body);
  check(`a series with a clash is refused unless clashes are skipped (got ${refused.status})`, refused.status === 409 && refused.body.conflicts.length === 1);
  const made = await call('POST', '/api/appointment-series', desk.token, { ...body, skip_conflicts: true });
  check(`...with skip_conflicts, 5 sessions are booked and the clash reported (got ${made.status})`, made.status === 201 && made.body.appointments.length === 5 && made.body.skipped.length === 1);
  const sid = made.body.series && made.body.series.id;
  check('...returning every session in the appointment-list shape (names included), so a calendar can show them at once', made.body.appointments.every((a) => a.patient === 'Pat Lee' && typeof a.doctor === 'string' && a.recurring_appointment_id === sid));
  const { rows: appts } = await pool.query(`SELECT * FROM ${S}.appointments WHERE recurring_appointment_id = $1 ORDER BY start_time`, [sid]);
  check('...each an ordinary appointment linked to the series, numbered in order', appts.length === 5 && appts[0].series_index === 1 && appts[4].series_index === 6 && appts.every((a) => a.status === 'scheduled'));
  check('...and they appear in the appointments list', (await call('GET', '/api/appointments', desk.token)).body.filter((a) => a.recurring_appointment_id === sid).length === 5);
  const third = appts[2];
  const moved = await call('PUT', `/api/appointment-series/${sid}`, desk.token, { from_appointment_id: third.id, start_time: '14:00' });
  const { rows: after } = await pool.query(`SELECT start_time, series_index FROM ${S}.appointments WHERE recurring_appointment_id = $1 ORDER BY series_index`, [sid]);
  const hh = (d) => `${String(new Date(d).getHours()).padStart(2, '0')}:${String(new Date(d).getMinutes()).padStart(2, '0')}`;
  check(`"this and following" moves sessions 4-6 to 14:00, earlier ones stay (got ${moved.status} ${JSON.stringify(moved.body)})`, moved.status === 200
    && moved.body.updated === 3 && after.filter((a) => a.series_index >= 4).every((a) => hh(a.start_time) === '14:00') && after.filter((a) => a.series_index < 4).every((a) => hh(a.start_time) === '10:00'));
  const cancel = await call('POST', `/api/appointment-series/${sid}/cancel`, desk.token, { from_appointment_id: appts[3].id, reason: 'Course finished early' });
  const { rows: st } = await pool.query(`SELECT status, series_index FROM ${S}.appointments WHERE recurring_appointment_id = $1 ORDER BY series_index`, [sid]);
  check(`cancelling from session 5 cancels 5 and 6 only (got ${cancel.status})`, cancel.status === 200 && cancel.body.cancelled === 2
    && st.filter((a) => a.series_index >= 5).every((a) => a.status === 'cancelled') && st.filter((a) => a.series_index < 5).every((a) => a.status === 'scheduled'));
  check('the series and its sessions can be read', (await call('GET', `/api/appointment-series/${sid}`, desk.token)).body.appointments.length === 5);

  // ── 2. dental charting + CDT ─────────────────────────────────────────────────────
  const meta = (await call('GET', '/api/dental-chart/meta', doc.token)).body;
  const uni = Object.fromEntries([...meta.permanent, ...meta.primary].map((x) => [x.fdi, x.universal]));
  check('FDI ↔ Universal numbering (18→1, 11→8, 21→9, 48→32, 38→17, 55→A, 51→E, 61→F, 85→T)', uni['18'] === '1' && uni['11'] === '8' && uni['21'] === '9' && uni['48'] === '32' && uni['38'] === '17' && uni['55'] === 'A' && uni['51'] === 'E' && uni['61'] === 'F' && uni['85'] === 'T');
  const codes = (await call('GET', '/api/dental-chart/codes?q=D239', doc.token)).body;
  check('CDT codes are searchable', Array.isArray(codes) && codes.some((c) => c.code === 'D2391'));
  const caries = await call('POST', `/api/dental-chart/patients/${P}`, doc.token, { tooth: '16', surfaces: ['m', 'O'], entry_type: 'condition', condition: 'caries' });
  check(`a condition is charted on a tooth and surfaces (got ${caries.status})`, caries.status === 201 && caries.body.surfaces.join('') === 'MO' && caries.body.universal === '3');
  check('an invalid tooth is refused', (await call('POST', `/api/dental-chart/patients/${P}`, doc.token, { tooth: '19', entry_type: 'condition', condition: 'caries' })).status === 400);
  check('an unknown CDT code is refused', (await call('POST', `/api/dental-chart/patients/${P}`, doc.token, { tooth: '16', entry_type: 'planned', cdt_code: 'D0000' })).status === 400);
  const plan = await call('POST', `/api/dental-chart/patients/${P}`, doc.token, { tooth: '16', surfaces: ['M', 'O'], entry_type: 'planned', cdt_code: 'd2392', fee: 120 });
  check('a planned procedure takes the CDT code and its label', plan.status === 201 && plan.body.cdt_code === 'D2392' && /composite/i.test(plan.body.description));
  const done = await call('PUT', `/api/dental-chart/entries/${plan.body.id}`, doc.token, { entry_type: 'completed' });
  check('...completing it records the date', done.status === 200 && done.body.entry_type === 'completed' && done.body.performed_on);
  const chart = (await call('GET', `/api/dental-chart/patients/${P}`, doc.token)).body;
  check('the chart shows the tooth\'s current state', chart.teeth.find((x) => x.tooth === '16').state.cdtCode === 'D2392');
  const dinv = await call('POST', `/api/dental-chart/patients/${P}/invoice`, doc.token, { entry_ids: [plan.body.id] });
  const { rows: [ditem] } = await pool.query(`SELECT * FROM ${S}.billing_invoice_items WHERE invoice_id = $1`, [dinv.body.invoiceId]);
  check(`completed procedures become a draft invoice with the CDT code on the line (got ${dinv.status})`, dinv.status === 201 && Number(dinv.body.total) === 120 && ditem.cpt_code === 'D2392');
  // 837D dental claim from the completed procedure.
  { const D = require(path.join(BACKEND, 'utils/edi837dGenerator.js'));
    check('837D tooth numbers: FDI 16→3, 11→8, 48→32, 55→A, 85→T; buccal on a front tooth is facial',
      D.universalTooth('16') === '3' && D.universalTooth('11') === '8' && D.universalTooth('48') === '32' && D.universalTooth('55') === 'A' && D.universalTooth('85') === 'T'
      && D.surfaceCodes('11', ['B', 'M']).join('') === 'FM' && D.surfaceCodes('16', ['B']).join('') === 'B');
    const first = await call('POST', `/api/dental-chart/patients/${P}/claim-837d`, admin.token, { entry_ids: [plan.body.id] });
    check(`a dental claim with details missing lists them and saves nothing (got ${first.status} ${JSON.stringify(first.body.missing || first.body).slice(0, 200)})`,
      first.status === 422 && first.body.missing.some((m) => /tax ID/.test(m)) && first.body.missing.some((m) => /member ID/.test(m))
      && first.body.missing.some((m) => /Payer/.test(m)) && !first.body.missing.some((m) => /NPI/.test(m) && /dentist/.test(m)));
    const { rows: [before] } = await pool.query('SELECT tax_id, address FROM public.practices WHERE id::text = $1', [t.practiceId]);
    await pool.query(`UPDATE public.practices SET tax_id = '12-3456789', address = $2 WHERE id::text = $1`,
      [t.practiceId, JSON.stringify({ street: '1 Smile Way', city: 'Austin', state: 'TX', zip: '78701-1234' })]);
    await pool.query(`UPDATE ${S}.patients SET insurance = 'Delta Test Dental', insurance_id = 'DDX123', insurance_info = '{"payer_id":"94276","group_number":"G-77"}',
      address = '5 Oak St', city = 'Austin', state = 'TX', zip = '78702', date_of_birth = '1990-04-02', gender = 'female' WHERE id = $1`, [P]);
    const ok = await call('POST', `/api/dental-chart/patients/${P}/claim-837d`, admin.token, { entry_ids: [plan.body.id], test_mode: true });
    const edi = String(ok.body.ediContent || '');
    const segs = edi.split('~').filter(Boolean);
    const seg = (id) => segs.find((x) => x.startsWith(`${id}*`)) || '';
    check(`...once filled in, the 837D is built (got ${ok.status} ${ok.status !== 201 ? JSON.stringify(ok.body).slice(0, 200) : ''})`, ok.status === 201 && /^CLM/.test(ok.body.claimNumber));
    check('837D envelope: 5010 dental (005010X224A2), test flag, segment count matches',
      seg('GS').endsWith('*005010X224A2') && seg('ST') === 'ST*837*0001*005010X224A2' && seg('ISA').split('*')[15] === 'T'
      && Number(seg('SE').split('*')[1]) === segs.indexOf(seg('SE')) - segs.indexOf(seg('ST')) + 1);
    check('837D billing provider: NPI, EIN, ZIP+4; dentist NPI on the rendering provider',
      segs.includes('REF*EI*123456789') && /^NM1\*85\*2\*.+\*XX\*1234567893$/.test(seg('NM1*85')) && segs.includes('N4*AUSTIN*TX*787011234')
      && /\*XX\*1245319599$/.test(seg('NM1*82')));
    check('837D patient, member ID, group and payer ID', segs.includes('SBR*P*18*G-77******CI') && /^NM1\*IL\*1\*.+\*MI\*DDX123$/.test(seg('NM1*IL'))
      && segs.includes('DMG*D8*19900402*F') && seg('NM1*PR') === 'NM1*PR*2*DELTA TEST DENTAL*****PI*94276');
    check('837D line: CDT D2392 $120, tooth 3 (FDI 16), surfaces M:O, service date',
      seg('CLM').startsWith(`CLM*${ok.body.claimNumber}*120***11:B:1*`) && segs.includes('SV3*AD:D2392*120****1')
      && segs.includes('TOO*JP*3*M:O') && /^DTP\*472\*D8\*\d{8}$/.test(seg('DTP*472')));
    const { rows: [cl] } = await pool.query(`SELECT procedure_codes, amount FROM ${S}.claims WHERE id = $1`, [ok.body.claimId]);
    const { rows: [sub] } = await pool.query(`SELECT submission_type, notes FROM ${S}.claim_submissions WHERE claim_id = $1`, [ok.body.claimId]);
    check('...saved as a claim with the CDT codes and the file kept', cl && cl.procedure_codes.join() === 'D2392' && Number(cl.amount) === 120 && sub && sub.notes === '837D dental');
    check('a clinician without claims permission cannot build one', (await call('POST', `/api/dental-chart/patients/${P}/claim-837d`, doc.token, { entry_ids: [plan.body.id] })).status === 403);
    check('a planned (not completed) procedure cannot be claimed', (await call('POST', `/api/dental-chart/patients/${P}/claim-837d`, admin.token, { entry_ids: [caries.body.id] })).status === 400);
    check('reception cannot build a dental claim', (await call('POST', `/api/dental-chart/patients/${P}/claim-837d`, desk.token, { entry_ids: [plan.body.id] })).status === 403);
    await pool.query('UPDATE public.practices SET tax_id = $2, address = $3 WHERE id::text = $1', [t.practiceId, before.tax_id, before.address == null ? null : JSON.stringify(before.address)]);
  }
  check('reception cannot open the dental chart (clinical records)', (await call('GET', `/api/dental-chart/patients/${P}`, desk.token)).status === 403);

  // ── 3. psychotherapy notes ───────────────────────────────────────────────────────
  { const gs = await call('GET', '/api/group-sessions', admin.token);
    check(`staff Group Sessions are off for a dental/dermatology/GP practice (got ${gs.status})`, gs.status === 403 && gs.body.code === 'feature_not_enabled'); }
  check('psychotherapy notes are off for a practice not set up for mental health', (await call('GET', `/api/psychotherapy-notes/patients/${P}`, doc.token)).status === 403);
  const applied = await call('POST', '/api/practice-setup/apply', admin.token, { specialtyCodes: ['behavioral_health'], mode: 'seed', acknowledgeUnreviewed: true });
  check(`the practice is set up for behavioural health (got ${applied.status} ${applied.status !== 200 ? JSON.stringify(applied.body).slice(0, 300) : ""})`, applied.status === 200);
  await call('PUT', '/api/practice-setup/state', admin.token, { specialtyCodes: ['behavioral_health', ...SPECIALTIES] });
  const SECRET = `Explored the patient's relationship with their father ${RUN}`;
  const note = await call('POST', `/api/psychotherapy-notes/patients/${P}`, doc.token, { body: SECRET, session_date: day(0) });
  check(`a therapist writes a psychotherapy note (got ${note.status})`, note.status === 201 && note.body.body === SECRET);
  const { rows: [stored] } = await pool.query(`SELECT * FROM ${S}.psychotherapy_notes WHERE id = $1`, [note.body.id]);
  check('...stored encrypted, not in the medical record', stored && !stored.body_ciphertext.includes('father')
    && (await pool.query(`SELECT count(*)::int n FROM ${S}.medical_records WHERE description ILIKE '%father%' OR title ILIKE '%father%'`)).rows[0].n === 0);
  check('the author reads it back', (await call('GET', `/api/psychotherapy-notes/patients/${P}`, doc.token)).body.some((n) => n.body === SECRET));
  check('another clinician sees none of it', (await call('GET', `/api/psychotherapy-notes/patients/${P}`, doc2.token)).body.length === 0);
  check('...nor can edit or delete it (answers as if it did not exist)', (await call('PUT', `/api/psychotherapy-notes/${note.body.id}`, doc2.token, { body: 'x' })).status === 404
    && (await call('DELETE', `/api/psychotherapy-notes/${note.body.id}`, doc2.token)).status === 404);
  check('an admin sees only their own notes', (await call('GET', `/api/psychotherapy-notes/patients/${P}`, admin.token)).body.length === 0);
  check('reception cannot use them', (await call('GET', `/api/psychotherapy-notes/patients/${P}`, desk.token)).status === 403);
  const { rows: auditRows } = await pool.query(`SELECT action_type, action_description, metadata::text AS m FROM ${S}.audit_logs WHERE resource_type = 'psychotherapy_note' AND patient_id = $1`, [P]);
  check('reads and writes are audited, without the content', auditRows.some((a) => a.action_type === 'create') && auditRows.some((a) => a.action_type === 'view')
    && auditRows.every((a) => !`${a.action_description}${a.m}`.includes('father')));

  // ── 5. outcome measures ──────────────────────────────────────────────────────────
  check('item answers parse ("2 – More than half the days" → 2)', OM.itemValue('2 – More than half the days') === 2 && OM.itemValue('3') === 3 && OM.itemValue('x') === null);
  const s1 = OM.score('PHQ-9', { phq1: '1 – Several days', phq2: '2 – x', phq3: '1', phq4: '2', phq5: '1', phq6: '1', phq7: '1', phq8: '1', phq9: '1 – Several days' });
  check('PHQ-9 total 11 is Moderate, with the item-9 risk flag', s1.total === 11 && s1.severity === 'Moderate' && s1.riskFlag === true);
  check('GAD-7 bands (15 = Severe) and a missing item gives no total', OM.score('GAD-7', { gad1: 3, gad2: 3, gad3: 3, gad4: 2, gad5: 2, gad6: 1, gad7: 1 }).severity === 'Severe'
    && OM.score('GAD-7', { gad1: 1 }).total === null);
  const submit = (slug, data) => call('POST', '/api/form-management/submissions', doc.token, { template_slug: slug, patient_id: P, status: 'submitted', form_data: { patient_name: 'Pat Lee', visit_date: day(0), ...data } });
  const opts = ['0 – Not at all', '1 – Several days', '2 – More than half the days', '3 – Nearly every day'];
  const phqA = await submit('phq9-depression-screening', Object.fromEntries([2, 2, 1, 2, 1, 1, 1, 1, 1].map((v, i) => [`phq${i + 1}`, opts[v]])));
  check(`a submitted PHQ-9 is scored at once (got ${phqA.status} ${JSON.stringify(phqA.body).slice(0, 120)})`, phqA.status === 201
    && Number((await pool.query(`SELECT total FROM ${S}.outcome_scores WHERE submission_id = $1`, [phqA.body.id])).rows[0]?.total) === 12);
  await pool.query(`UPDATE ${S}.form_submissions SET submitted_at = now() - interval '6 weeks' WHERE id = $1`, [phqA.body.id]);
  await pool.query(`UPDATE ${S}.outcome_scores SET administered_at = now() - interval '6 weeks' WHERE submission_id = $1`, [phqA.body.id]);
  const phqB = await submit('phq9-depression-screening', Object.fromEntries([1, 0, 1, 1, 0, 0, 1, 0, 0].map((v, i) => [`phq${i + 1}`, opts[v]])));
  await submit('gad7-anxiety-screening', Object.fromEntries([2, 2, 1, 1, 1, 1, 1].map((v, i) => [`gad${i + 1}`, opts[v]])));
  const om = (await call('GET', `/api/outcome-measures/patients/${P}`, doc.token)).body;
  const phq = om.find((m) => m.measure === 'PHQ-9'); const gad = om.find((m) => m.measure === 'GAD-7');
  check(`PHQ-9 history: 12 → 4, change -8, response and remission (got ${phq && JSON.stringify({ c: phq.change, r: phq.response, m: phq.remission, n: phq.points.length })})`,
    phqB.status === 201 && phq.points.length === 2 && phq.change === -8 && phq.response === true && phq.remission === true && phq.riskFlag === true && phq.latestRiskFlag === false);
  check('GAD-7 scored (9, Mild)', gad.latest && gad.latest.total === 9 && gad.latest.severity === 'Mild');
  check('reception cannot see outcome measures', (await call('GET', `/api/outcome-measures/patients/${P}`, desk.token)).status === 403);

  // ── quick clinical note from the phone app: signed by whoever saves it ──
  { const qn = await call('POST', '/api/medical-records', doc.token, { patientId: P, recordType: 'clinical_note', title: 'SOAP note', description: 'Subjective:\nBetter today' });
    check(`a quick clinical note is saved, signed by the clinician (got ${qn.status})`, qn.status === 201 && qn.body.provider_id === doc.id && qn.body.record_type === 'clinical_note' && Boolean(qn.body.record_date));
    check('a note with no patient is refused', (await call('POST', '/api/medical-records', doc.token, { recordType: 'clinical_note', description: 'x' })).status === 400); }

  // ── 4. superbill + statement ─────────────────────────────────────────────────────
  const { rows: [dx] } = await pool.query(`INSERT INTO ${S}.diagnosis (patient_id, provider_id, diagnosis_code, diagnosis_name, status, diagnosed_date) VALUES ($1,$2,'F32.1','Moderate depressive episode','active',CURRENT_DATE) RETURNING id`, [P, doc.id]);
  const inv = await call('POST', '/api/billing/invoices', doc.token, { patientId: P, providerId: doc.id, status: 'sent', issueDate: day(-40), dueDate: day(-35), subtotal: 150, totalAmount: 150, diagnosisIds: [dx.id],
    items: [{ description: 'Psychotherapy, 53 minutes', quantity: 1, unitPrice: 150, total: 150, cptCode: '90837', icdCode: 'F32.1' }] });
  // Recording a payment needs payment permission (front desk / billing / admin), not a clinician's.
  await call('POST', '/api/billing/payments', admin.token, { invoiceId: inv.body.id, patientId: P, amount: 100, paymentMethod: 'credit_card', paymentDate: day(-30) });
  const sb = await call('GET', `/api/billing/invoices/${inv.body.id}/superbill?format=json`, doc.token);
  check(`a superbill carries the practice and provider identifiers, codes and payments (got ${sb.status})`, sb.status === 200
    && sb.body.practice.npi === '1234567893' && sb.body.practice.tax_id === 'IE1234567T' && sb.body.provider.npi === '1245319599'
    && sb.body.diagnoses.some((d) => d.code === 'F32.1') && sb.body.items[0].cpt_code === '90837' && sb.body.paid === 100);
  const sbPdf = await call('GET', `/api/billing/invoices/${inv.body.id}/superbill`, doc.token);
  check('...as a PDF', sbPdf.status === 200 && /pdf/.test(sbPdf.type) && sbPdf.raw.slice(0, 4).toString() === '%PDF');
  const draft = await call('POST', '/api/billing/invoices', doc.token, { patientId: P, status: 'draft', totalAmount: 10 });
  check('a draft invoice has no superbill', (await call('GET', `/api/billing/invoices/${draft.body.id}/superbill`, doc.token)).status === 409);
  const stm = await call('GET', `/api/billing/patients/${P}/statement?format=json&from=${day(-60)}&to=${day(0)}`, doc.token);
  check(`a statement lists charges and payments with a running balance and ageing (got ${stm.status} ${JSON.stringify(stm.body && { o: stm.body.openingBalance, c: stm.body.closingBalance, d: stm.body.amountDue, a: stm.body.ageing })})`,
    stm.status === 200 && stm.body.openingBalance === 0 && stm.body.lines.some((l) => l.kind === 'charge' && l.amount === 150) && stm.body.lines.some((l) => l.kind === 'payment' && l.amount === -100)
    // the dental invoice is still a draft: not on the statement
    && stm.body.closingBalance === 50 && stm.body.amountDue === 50 && stm.body.ageing.days30 === 50);
  const stPdf = await call('GET', `/api/billing/patients/${P}/statement`, doc.token);
  check('...as a PDF', stPdf.status === 200 && stPdf.raw.slice(0, 4).toString() === '%PDF');
  const raw = crypto.randomBytes(32).toString('hex'); const hash = crypto.createHash('sha256').update(raw).digest('hex');
  await pool.query(`INSERT INTO ${S}.patient_portal_sessions (patient_id, session_token, expires_at) VALUES ($1, $2, now() + interval '1 hour')`, [P, hash]);
  await pool.query("SELECT control.register_portal_session($1, $2, now() + interval '1 hour')", [hash, t.tenant.id]);
  check('the patient downloads their own superbill and statement from the portal',
    (await call('GET', `/api/patient-portal/${P}/invoices/${inv.body.id}/superbill`, raw)).raw.slice(0, 4).toString() === '%PDF'
    && (await call('GET', `/api/patient-portal/${P}/statement`, raw)).raw.slice(0, 4).toString() === '%PDF');
  const invPdf = await call('GET', `/api/billing/invoices/${inv.body.id}/pdf`, doc.token);
  check(`staff download the plain invoice as a PDF (got ${invPdf.status})`, invPdf.status === 200 && /pdf/.test(invPdf.type) && invPdf.raw.slice(0, 4).toString() === '%PDF');
  check('...but not for a draft', (await call('GET', `/api/billing/invoices/${draft.body.id}/pdf`, doc.token)).status === 409);
  check('the patient downloads their own plain invoice from the portal',
    (await call('GET', `/api/patient-portal/${P}/invoices/${inv.body.id}/pdf`, raw)).raw.slice(0, 4).toString() === '%PDF');
  const otherPt = crypto.randomUUID();
  await pool.query(`INSERT INTO ${S}.patients (id, first_name, last_name, mrn, date_of_birth) VALUES ($1,'Oth','Er',$2,'1970-01-01')`, [otherPt, `MRN-OI-${crypto.randomBytes(3).toString('hex')}`]);
  const otherInv = await call('POST', '/api/billing/invoices', admin.token, { patientId: otherPt, status: 'sent', totalAmount: 10 });
  check("...but not another patient's", (await call('GET', `/api/patient-portal/${P}/invoices/${otherInv.body.id}/pdf`, raw)).status === 404);
  check('the portal never shows psychotherapy notes', !JSON.stringify((await call('GET', `/api/patient-portal/${P}/medical-records`, raw)).body).includes('father'));

  // ── 6. specialty packs ───────────────────────────────────────────────────────────
  const chiroPack = require(path.join(BACKEND, 'data/specialty-packs/chiropractic.v1.json'));
  const compPack = require(path.join(BACKEND, 'data/specialty-packs/complementary_medicine.v1.json'));
  check('the chiropractic and complementary-medicine packs validate', validatePack(chiroPack).valid && validatePack(compPack).valid);
  const t2 = await provisionTenant(pool, { name: `Chiro ${RUN}` });
  const { rows: [a2] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
    VALUES (gen_random_uuid(),$1,'Cy','Chiro','admin','active',$2,$3,NOW()) RETURNING email`, [`chiro_${RUN}@example.com`, await bcrypt.hash(PW, 12), t2.practiceId]);
  const t2tok = (await call('POST', '/api/auth/login', null, { email: a2.email, password: PW })).body.token;
  const ap2 = await call('POST', '/api/practice-setup/apply', t2tok, { specialtyCodes: ['chiropractic', 'complementary_medicine'], mode: 'seed', acknowledgeUnreviewed: true });
  const S2 = t2.tenant.schema_name;
  const types = (await pool.query(`SELECT name FROM ${S2}.appointment_types`)).rows.map((r) => r.name);
  const forms = (await pool.query(`SELECT slug FROM ${S2}.form_templates`)).rows.map((r) => r.slug);
  check(`applying both packs adds their appointment types and forms (got ${ap2.status})`, ap2.status === 200 && types.includes('Adjustment') && types.includes('Acupuncture')
    && forms.includes('chiropractic-new-patient') && forms.includes('acupuncture-consent'));
  check('...and turns on the body chart, not psychotherapy notes',
    (await call('GET', '/api/psychotherapy-notes/patients/' + crypto.randomUUID(), t2tok)).status === 403);

  // ── 7. body-region charting ──────────────────────────────────────────────────────
  const bmeta = (await call('GET', '/api/body-chart/meta', doc.token)).body;
  check('the body map has front and back regions and finding types', bmeta.regions.front.left_forearm && bmeta.regions.back.lumbar_spine && bmeta.findingTypes.subluxation);
  const mole = await call('POST', `/api/body-chart/patients/${P}`, doc.token, { body_view: 'front', region: 'left_forearm', x: 31.5, y: 44, finding_type: 'mole', label: 'Irregular border', size_mm: 6 });
  const sublux = await call('POST', `/api/body-chart/patients/${P}`, doc.token, { body_view: 'back', region: 'lumbar_spine', finding_type: 'subluxation', severity: 6, label: 'L4/L5' });
  check(`findings are charted on regions (got ${mole.status}/${sublux.status})`, mole.status === 201 && mole.body.region_label === 'Left forearm' && sublux.body.finding_label.startsWith('Subluxation'));
  check('an unknown region or a severity over 10 is refused', (await call('POST', `/api/body-chart/patients/${P}`, doc.token, { body_view: 'front', region: 'lumbar_spine', finding_type: 'pain' })).status === 400
    && (await call('POST', `/api/body-chart/patients/${P}`, doc.token, { body_view: 'back', region: 'sacrum', finding_type: 'pain', severity: 11 })).status === 400);
  await call('POST', `/api/body-chart/findings/${sublux.body.id}/resolve`, doc.token, {});
  const active = (await call('GET', `/api/body-chart/patients/${P}?status=active`, doc.token)).body;
  check('a resolved finding drops out of the active list', active.findings.length === 1 && active.findings[0].id === mole.body.id);

  // ── 8. vitals + trends ───────────────────────────────────────────────────────────
  const v1 = await call('POST', `/api/vitals/patients/${P}`, doc.token, { measured_at: new Date(Date.now() - 60 * 864e5).toISOString(), weight: 176, height: 70, units: { weight: 'lb', height: 'in' }, systolic: 150, diastolic: 95 });
  check(`imperial input is stored metric (got ${v1.status} ${JSON.stringify(v1.body).slice(0, 80)})`, v1.status === 201 && Number(v1.body.weight_kg) === 79.83 && Number(v1.body.height_cm) === 177.8);
  const v1t = await call('POST', `/api/vitals/patients/${P}`, doc.token, { measured_at: new Date(Date.now() - 59 * 864e5).toISOString(), temperature: 98.6, units: { temperature: 'F' } });
  check('Fahrenheit becomes Celsius', Number(v1t.body.temperature_c) === 37);
  await call('POST', `/api/vitals/patients/${P}`, doc.token, { measured_at: new Date(Date.now() - 30 * 864e5).toISOString(), weight_kg: 77.5, systolic: 138, diastolic: 88 });
  await call('POST', `/api/vitals/patients/${P}`, doc.token, { weight_kg: 75, systolic: 128, diastolic: 82, waist_cm: 90, hip_cm: 100 });
  check('diastolic above systolic is refused', (await call('POST', `/api/vitals/patients/${P}`, doc.token, { systolic: 80, diastolic: 90 })).status === 400);
  check('an implausible value is refused', (await call('POST', `/api/vitals/patients/${P}`, doc.token, { weight_kg: 900 })).status === 400);
  check('a measurement in the future is refused', (await call('POST', `/api/vitals/patients/${P}`, doc.token, { weight_kg: 70, measured_at: new Date(Date.now() + 864e5).toISOString() })).status === 400);
  const tr = (await call('GET', `/api/vitals/patients/${P}/trends?metrics=weight_kg,bmi,systolic,waist_hip_ratio`, doc.token)).body;
  check(`weight trend: 79.8 → 75, change -4.8 (got ${JSON.stringify(tr.metrics && tr.metrics.weight_kg && { f: tr.metrics.weight_kg.first.value, l: tr.metrics.weight_kg.latest.value, c: tr.metrics.weight_kg.change })})`,
    tr.metrics.weight_kg.count === 3 && tr.metrics.weight_kg.first.value === 79.8 && tr.metrics.weight_kg.latest.value === 75 && tr.metrics.weight_kg.change === -4.8);
  check('BMI uses the earlier height (75 kg, 177.8 cm → 23.7, healthy weight)', tr.metrics.bmi.latest.value === 23.7 && tr.categories.bmi === 'Healthy weight');
  check('blood pressure trend and category (128/82 → Stage 1 hypertension)', tr.metrics.systolic.change === -22 && tr.categories.bloodPressure === 'Stage 1 hypertension');
  check('waist-to-hip ratio is derived', tr.metrics.waist_hip_ratio.latest.value === 0.9);
  const windowed = (await call('GET', `/api/vitals/patients/${P}/trends?metrics=weight_kg&from=${new Date(Date.now() - 45 * 864e5).toISOString()}`, doc.token)).body;
  check('a date window narrows the trend', windowed.metrics.weight_kg.count === 2);

  report();
})().catch(report);
