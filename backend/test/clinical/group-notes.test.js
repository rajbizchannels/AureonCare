// Shared group notes (migration 153): one note per group session, each attending member's part filed
// in their own chart on signing, no other member named, gated by specialty and clinician role.

const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4893';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const { featuresFor } = require(path.join(BACKEND, 'services/clinicalFeatures.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (method, url, token, body) => {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  let b = null; try { b = await r.json(); } catch { b = null; }
  return { status: r.status, body: b };
};
const report = (err) => {
  let failed = 0;
  for (const [n, c] of results) { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}`); if (!c) failed += 1; }
  if (err) { console.error(`\nSTOPPED: ${err.message || err}`); console.error(err); }
  else console.log(`\n${results.length - failed}/${results.length} checks passed.`);
  process.exit(err || failed ? 1 : 0);
};
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }

  // The gate itself.
  check('group notes on for behavioural health, psychiatry, nutrition, physiotherapy', ['behavioral_health', 'psychiatry', 'nutrition', 'physiotherapy'].every((c) => featuresFor([c]).groupNotes));
  check('...off for antenatal / fertility classes and for dentistry', !featuresFor(['obstetrics_gynae']).groupNotes && !featuresFor(['fertility']).groupNotes && !featuresFor(['dentistry']).groupNotes);

  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const t = await provisionTenant(pool, { name: `Groups ${RUN}` });
  const S = t.tenant.schema_name;
  const mk = async (role, first) => {
    const email = `${role}_${first}_${RUN}@example.com`.toLowerCase();
    const { rows: [u] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
      VALUES (gen_random_uuid(),$1,$2,'Test',$3,'active',$4,$5,NOW()) RETURNING id`, [email, first, role, await bcrypt.hash(PW, 12), t.practiceId]);
    if (role === 'doctor') await pool.query('INSERT INTO public.providers (id, first_name, last_name, specialization) VALUES ($1,$2,\'Test\',\'Therapy\') ON CONFLICT (id) DO NOTHING', [u.id, first]);
    return { id: u.id, token: (await call('POST', '/api/auth/login', null, { email, password: PW })).body.token };
  };
  const doc = await mk('doctor', 'Tess');
  const admin = await mk('admin', 'Ada');
  const desk = await mk('receptionist', 'Ray');

  const pts = [];
  for (const n of ['Ann', 'Ben', 'Cal']) {
    const id = crypto.randomUUID();
    await pool.query(`INSERT INTO ${S}.patients (id, first_name, last_name, mrn, date_of_birth, email) VALUES ($1,$2,'Lee',$3,'1980-01-01',$4)`,
      [id, n, `MRN-${n}-${RUN}`, `${n.toLowerCase()}_${RUN}@example.com`]);
    pts.push(id);
  }
  const [A, B, C] = pts;

  // Antenatal classes: sessions run, but group notes stay off.
  await call('PUT', '/api/practice-setup/state', admin.token, { specialtyCodes: ['obstetrics_gynae'] });
  const ante = await call('POST', '/api/group-sessions', desk.token, { title: 'Antenatal class', provider_id: doc.id, start_time: `${day(3)} 10:00`, duration_minutes: 60, capacity: 6 });
  const anteId = ante.body && ante.body.sessions && ante.body.sessions[0].id;
  check('antenatal practice can run a class', ante.status === 201 && anteId);
  const off = await call('GET', `/api/group-sessions/${anteId}/note`, doc.token);
  check('...but group notes are refused for that specialty (403 feature_not_enabled)', off.status === 403 && off.body.code === 'feature_not_enabled');

  await call('PUT', '/api/practice-setup/state', admin.token, { specialtyCodes: ['behavioral_health'] });
  const state = (await call('GET', '/api/practice-setup/state', admin.token)).body;
  check('practice setup state carries the specialty the gate reads', (state.specialtyCodes || []).includes('behavioral_health') && featuresFor(state.specialtyCodes).groupNotes);

  const gs = await call('POST', '/api/group-sessions', desk.token, { title: 'Anxiety skills group', provider_id: doc.id, start_time: `${day(4)} 18:00`, duration_minutes: 90, capacity: 6 });
  const G = gs.body.sessions[0].id;
  for (const p of pts) await call('POST', `/api/group-sessions/${G}/attendees`, desk.token, { patient_id: p });

  check('reception cannot open group notes', (await call('GET', `/api/group-sessions/${G}/note`, desk.token)).status === 403);
  const empty = await call('GET', `/api/group-sessions/${G}/note`, doc.token);
  check('a new note is an empty DAP draft with every member on the roster', empty.status === 200 && empty.body.note.status === 'draft' && empty.body.note.format === 'dap' && empty.body.clients.length === 3);
  check('...formats offered: DAP, BIRP, SOAP, free text', ['dap', 'birp', 'soap', 'free'].every((k) => empty.body.formats[k]));

  const stranger = crypto.randomUUID();
  await pool.query(`INSERT INTO ${S}.patients (id, first_name, last_name, mrn, date_of_birth) VALUES ($1,'Zed','Out',$2,'1990-01-01')`, [stranger, `MRN-Z-${RUN}`]);
  check('a part for someone not in the group is refused', (await call('PUT', `/api/group-sessions/${G}/note`, doc.token, { format: 'dap', shared: { topic: 'x' }, clients: [{ patient_id: stranger, individual: { data: 'x' } }] })).status === 400);
  check('an unknown format is refused', (await call('PUT', `/api/group-sessions/${G}/note`, doc.token, { format: 'xyz', shared: {} })).status === 400);

  const draft = await call('PUT', `/api/group-sessions/${G}/note`, doc.token, {
    format: 'birp',
    shared: { topic: 'Grounding techniques', interventions: '5-4-3-2-1 exercise, paced breathing', process: 'Good engagement' },
    clients: [
      { patient_id: A, attendance: 'attended', individual: { behaviour: 'Ann tearful at start', response: 'Calmer after breathing', plan: 'Practise daily' }, part2_protected: true },
      { patient_id: B, attendance: 'left_early', individual: { behaviour: 'Ben quiet', plan: 'Follow up by phone' } },
      { patient_id: C, attendance: 'no_show' },
    ],
  });
  check('the draft saves', draft.status === 200 && draft.body.note.format === 'birp' && draft.body.note.id);

  // Signing rules.
  await call('PUT', `/api/group-sessions/${G}/note`, doc.token, { format: 'birp', shared: { topic: 'Grounding techniques' },
    clients: [{ patient_id: A, attendance: 'attended', individual: {} }, { patient_id: B, attendance: 'left_early', individual: { behaviour: 'Ben quiet' } }, { patient_id: C, attendance: 'no_show' }] });
  const blank = await call('POST', `/api/group-sessions/${G}/note/sign`, doc.token);
  check('signing is refused while an attending member has no part', blank.status === 400 && /still empty/.test(blank.body.error));
  await call('PUT', `/api/group-sessions/${G}/note`, doc.token, draft.body && {
    format: 'birp',
    shared: { topic: 'Grounding techniques', interventions: '5-4-3-2-1 exercise, paced breathing', process: 'Good engagement' },
    clients: [
      { patient_id: A, attendance: 'attended', individual: { behaviour: 'Ann tearful at start', response: 'Calmer after breathing', plan: 'Practise daily' }, part2_protected: true },
      { patient_id: B, attendance: 'left_early', individual: { behaviour: 'Ben quiet', plan: 'Follow up by phone' } },
      { patient_id: C, attendance: 'no_show' },
    ],
  });

  const signed = await call('POST', `/api/group-sessions/${G}/note/sign`, doc.token);
  check('the note signs', signed.status === 200 && signed.body.note.status === 'signed' && signed.body.note.signed_at);
  check('...filing two chart entries (attended and left early, not the no-show)', signed.body.filed && signed.body.filed.length === 2);

  const { rows: recs } = await pool.query(`SELECT patient_id, record_type, title, description, part2_protected FROM ${S}.medical_records WHERE record_type = 'group_note' ORDER BY title`);
  const recA = recs.find((r) => r.patient_id === A);
  const recB = recs.find((r) => r.patient_id === B);
  check('Ann\'s chart entry has the shared part and her own part', recA && /Grounding techniques/.test(recA.description) && /Calmer after breathing/.test(recA.description));
  check('...and is Part 2 protected as chosen', recA && recA.part2_protected === true);
  check('Ben\'s entry records he left early, with his own part', recB && /left early/.test(recB.description) && /Ben quiet/.test(recB.description) && recB.part2_protected === false);
  check('no chart entry names another member or carries their part', recA && !/\b(Ben|Cal)\b/.test(recA.description) && recB && !/\b(Ann|Cal)\b|Calmer/.test(recB.description));
  check('the no-show gets no chart entry', !recs.some((r) => r.patient_id === C));

  const roster = (await call('GET', `/api/group-sessions/${G}`, desk.token)).body.roster;
  check('attendance is copied to the roster', roster.find((r) => r.patient_id === A).status === 'attended' && roster.find((r) => r.patient_id === C).status === 'no_show');

  check('a signed note cannot be edited', (await call('PUT', `/api/group-sessions/${G}/note`, doc.token, { format: 'dap', shared: { topic: 'changed' } })).status === 409);
  check('...or signed twice', (await call('POST', `/api/group-sessions/${G}/note/sign`, doc.token)).status === 409);
  const after = (await call('GET', `/api/group-sessions/${G}/note`, doc.token)).body;
  check('the signed note links each filed chart entry', after.clients.filter((c) => c.record_id).length === 2);

  const { rows: audit } = await pool.query(`SELECT action_type FROM ${S}.audit_logs WHERE resource_type = 'group_note'`).catch(() => ({ rows: [] }));
  check('views, saves and the signing are audited', ['view', 'update', 'sign'].every((a) => audit.some((r) => r.action_type === a)));

  report();
})().catch(report);
