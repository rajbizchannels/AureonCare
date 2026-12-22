// Homeopathic remedy library (migration 140): built-in materia medica, practice remedies, remedies
// given to a patient with the response at follow-up. Only for practices with the Homeopathy specialty.
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4911';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
process.env.FRONTEND_URL = 'https://app.example.test';
process.env.AC_MSG_KEY = process.env.AC_MSG_KEY || crypto.randomBytes(32).toString('base64');
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const N = require(path.join(BACKEND, 'services/notificationService.js'));
const mails = [];
N.sendEmail = async (to, subject, html) => { mails.push({ to, subject, html }); return { sent: true }; };
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (method, url, token, body) => {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const buf = Buffer.from(await r.arrayBuffer()); let b = null; try { b = JSON.parse(buf.toString()); } catch { b = buf.toString(); }
  return { status: r.status, body: b, raw: buf, headers: r.headers };
};
const report = (err) => {
  let failed = 0;
  for (const [n, c] of results) { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}`); if (!c) failed += 1; }
  if (err) { console.error(`\nSTOPPED: ${err.message || err}`); console.error(err); }
  else console.log(`\n${results.length - failed}/${results.length} checks passed.`);
  process.exit(err || failed ? 1 : 0);
};
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const mk = async (label, codes) => {
    const t = await provisionTenant(pool, { name: `${label} ${RUN}` });
    const u = {};
    for (const role of ['admin', 'doctor', 'receptionist']) {
      const email = `hom_${role}_${label.toLowerCase()}_${RUN}@example.com`;
      const { rows: [r] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
        VALUES (gen_random_uuid(),$1,'Sam',$2,$3,'active',$4,$5,NOW()) RETURNING id`, [email, label, role, await bcrypt.hash(PW, 10), t.practiceId]);
      if (role === 'doctor') await pool.query('INSERT INTO public.providers (id, first_name, last_name, email, created_at, updated_at) VALUES ($1,$2,$3,$4,now(),now())', [r.id, 'Sam', label, email]);
      u[role] = { id: r.id, email, token: (await call('POST', '/api/auth/login', null, { email, password: PW })).body.token };
    }
    if (codes) {
      const ap = await call('POST', '/api/practice-setup/apply', u.admin.token, { specialtyCodes: codes, mode: 'seed', acknowledgeUnreviewed: true });
      if (ap.status !== 200) throw new Error(`apply ${codes}: ${ap.status} ${JSON.stringify(ap.body).slice(0, 200)}`);
    }
    const patient = crypto.randomUUID();
    await pool.query(`INSERT INTO ${t.tenant.schema_name}.patients (id, first_name, last_name, mrn, date_of_birth, email) VALUES ($1,'Ola',$2,$3,'1980-01-01',$4)`,
      [patient, label, `MRN-${label}-${RUN}`, `ola.${label.toLowerCase()}.${RUN}@example.com`]);
    return { ...t, schema: t.tenant.schema_name, ...u, patient };
  };

  const Cm = await mk('Homeo', ['homeopathy']);
  const Cx = await mk('Compl', ['complementary_medicine']);
  const Dn = await mk('Dental', ['dentistry']);
  const D = Cm.doctor.token;

  // ── Gating ─────────────────────────────────────────────────────────────────────
  check('complementary medicine without homeopathy: library refused (403)', (await call('GET', '/api/homeopathy/remedies', Cx.doctor.token)).status === 403);
  check('dentistry practice: library refused (403)', (await call('GET', '/api/homeopathy/remedies', Dn.doctor.token)).status === 403);
  check('receptionist refused by role (403)', (await call('GET', '/api/homeopathy/remedies', Cm.receptionist.token)).status === 403);
  check('no sign-in: 401', (await call('GET', '/api/homeopathy/remedies')).status === 401);

  // ── Library ────────────────────────────────────────────────────────────────────
  const lib = await call('GET', '/api/homeopathy/library', D);
  check('library: scales and responses', lib.status === 200 && lib.body.scales.C && lib.body.responses.includes('aggravation') && /not evidence/.test(lib.body.note));
  const all = await call('GET', '/api/homeopathy/remedies', D);
  check('library: over 100 remedies', all.status === 200 && all.body.length > 100);
  const arn = await call('GET', '/api/homeopathy/remedies?q=arn', D);
  check('search "arn": Arnica first', arn.body[0] && arn.body[0].abbr === 'Arn.');
  const bruise = await call('GET', '/api/homeopathy/remedies?q=bruis', D);
  check('keynote search "bruis" finds Arnica and Bellis', ['Arn.', 'Bell-p.'].every((a) => bruise.body.some((r) => r.abbr === a)));
  const nos = await call('GET', '/api/homeopathy/remedies?kingdom=nosode', D);
  check('kingdom filter', nos.body.length > 0 && nos.body.every((r) => r.kingdom === 'nosode'));
  check('one remedy by abbreviation', (await call('GET', '/api/homeopathy/remedies/Puls.', D)).body.name === 'Pulsatilla nigricans');

  // ── Practice remedies ──────────────────────────────────────────────────────────
  const dup = await call('POST', '/api/homeopathy/remedies', D, { abbr: 'arn.', name: 'Arnica again' });
  check('adding a built-in abbreviation is refused', dup.status === 400);
  const add = await call('POST', '/api/homeopathy/remedies', D, { abbr: 'Lac-h.', name: 'Lac humanum', common: 'Human milk', kingdom: 'animal', keynotes: 'Practice note.' });
  check('add a practice remedy', add.status === 201 && add.body.source === 'practice');
  check('practice remedy is searchable', (await call('GET', '/api/homeopathy/remedies?q=lac hum', D)).body.some((r) => r.abbr === 'Lac-h.'));
  const Cm2 = await mk('Homeo2', ['homeopathy']);
  check('practice remedy not visible to another practice', (await call('GET', '/api/homeopathy/remedies/Lac-h.', Cm2.doctor.token)).status === 404);

  // ── Remedies given ─────────────────────────────────────────────────────────────
  const P = Cm.patient;
  const badPot = await call('POST', `/api/homeopathy/patients/${P}`, D, { remedy_abbr: 'Arn.', potency: '30 spoons' });
  check('bad potency refused', badPot.status === 400 && /potency/.test(badPot.body.error));
  const unknown = await call('POST', `/api/homeopathy/patients/${P}`, D, { remedy_abbr: 'Zzz.', potency: '30C' });
  check('unknown remedy refused', unknown.status === 400);
  const rx = await call('POST', `/api/homeopathy/patients/${P}`, D, { remedy_abbr: 'arn.', potency: '30 c', dose: '2 pills', frequency: 'three times a day', duration: '3 days' });
  check('record Arnica 30C', rx.status === 201 && rx.body.remedy_name === 'Arnica montana' && rx.body.potency === '30C' && rx.body.prescribed_by === Cm.doctor.id);
  const lm = await call('POST', `/api/homeopathy/patients/${P}`, D, { remedy_abbr: 'Lac-h.', potency: 'LM1', given_on: '2026-11-01' });
  check('record a practice remedy at LM1 with a date', lm.status === 201 && lm.body.potency === 'LM1');
  const mt = await call('POST', `/api/homeopathy/patients/${P}`, D, { remedy_abbr: 'Calen.', potency: 'Ø' });
  check('mother tincture accepted', mt.status === 201 && mt.body.potency === 'Ø');
  const fu = await call('PUT', `/api/homeopathy/prescriptions/${rx.body.id}`, D, { response: 'aggravation', response_notes: 'Brief aggravation then better.' });
  check('record response at follow-up', fu.status === 200 && fu.body.response === 'aggravation' && fu.body.response_on);
  check('bad response refused', (await call('PUT', `/api/homeopathy/prescriptions/${rx.body.id}`, D, { response: 'cured' })).status === 400);
  const list = await call('GET', `/api/homeopathy/patients/${P}`, D);
  check('history newest first with prescriber name', list.body.length === 3 && list.body[2].remedy_abbr === 'Lac-h.' && list.body[0].prescribed_by_name);
  check('void an entry', (await call('DELETE', `/api/homeopathy/prescriptions/${mt.body.id}`, D, { reason: 'Entered in error' })).status === 200);
  check('voided entry hidden', (await call('GET', `/api/homeopathy/patients/${P}`, D)).body.length === 2);
  check('voided entry kept with ?all=1', (await call('GET', `/api/homeopathy/patients/${P}?all=1`, D)).body.some((r) => r.id === mt.body.id && r.void_reason === 'Entered in error'));
  check('cannot edit a voided entry', (await call('PUT', `/api/homeopathy/prescriptions/${mt.body.id}`, D, { dose: 'x' })).status === 404);
  check('archive practice remedy', (await call('DELETE', `/api/homeopathy/remedies/${add.body.id}`, D)).status === 200);
  check('archived remedy gone from library', (await call('GET', '/api/homeopathy/remedies/Lac-h.', D)).status === 404);
  check('history keeps the archived remedy name', (await call('GET', `/api/homeopathy/patients/${P}`, D)).body.some((r) => r.remedy_name === 'Lac humanum'));

  // ── Repertory ─────────────────────────────────────────────────────────────────
  const rep = await call('GET', '/api/homeopathy/repertory', D);
  const reps = rep.status === 200 ? Object.fromEntries(rep.body.repertories.map((r) => [r.key, r])) : {};
  check('repertory: three repertories, Publicum by default', rep.status === 200 && rep.body.default === 'publicum' && rep.body.size === 74481
    && reps.publicum.chapters.includes('Mind') && reps['kent-de'].size === 68120 && reps.starter.size > 200 && /not evidence/.test(reps.starter.description));
  check('each full repertory names its source and licence', /Kent/.test(reps.publicum.description) && /GPL v3/.test(reps.publicum.licence) && /GPL v3/.test(reps['kent-de'].licence));
  const grief = await call('GET', '/api/homeopathy/repertory/rubrics?repertory=starter&q=grief', D);
  check('rubric search "grief"', grief.status === 200 && grief.body.rubrics.some((r) => /Grief, complaints from/.test(r.rubric)));
  const mindOnly = await call('GET', '/api/homeopathy/repertory/rubrics?repertory=starter&chapter=Mind&q=fear alone', D);
  check('search by chapter and two words', mindOnly.body.rubrics.length >= 1 && mindOnly.body.rubrics.every((r) => r.chapter === 'Mind'));
  const byRem = await call('GET', '/api/homeopathy/repertory/rubrics?repertory=starter&remedy=Puls.&limit=200', D);
  check('rubrics containing a remedy', byRem.body.total > 10 && byRem.body.rubrics.every((r) => r.remedies.some((x) => x.abbr === 'Puls.')));
  const find = async (q) => (await call('GET', `/api/homeopathy/repertory/rubrics?repertory=starter&q=${encodeURIComponent(q)}`, D)).body.rubrics[0];
  const r1 = await find('consolation ameliorates'); const r2 = await find('thirstless'); const r3 = await find('weeping easily'); const r4 = await find('better open air');
  const an = await call('POST', '/api/homeopathy/repertory/analyse', D, { rubrics: [{ id: r1.id }, { id: r2.id }, { id: r3.id }, { id: r4.id }] });
  check(`totality: Pulsatilla first for a classic picture (got ${an.body.results && an.body.results[0] && an.body.results[0].abbr})`, an.status === 200 && an.body.results[0].abbr === 'Puls.' && an.body.results[0].covered === 4 && an.body.results[0].score === 12);
  const elim = await call('POST', '/api/homeopathy/repertory/analyse', D, { rubrics: [{ id: r2.id, eliminate: true }, { id: r3.id }], method: 'coverage' });
  check('eliminating rubric keeps only its remedies', elim.body.results.every((x) => x.grades[r2.id]));
  const weighted = await call('POST', '/api/homeopathy/repertory/analyse', D, { rubrics: [{ id: r1.id, weight: 3 }] });
  check('weight multiplies the grade', weighted.body.results.find((x) => x.abbr === 'Puls.').score === 9);
  check('bad weight refused', (await call('POST', '/api/homeopathy/repertory/analyse', D, { rubrics: [{ id: r1.id, weight: 5 }] })).status === 400);
  check('unknown rubric refused', (await call('POST', '/api/homeopathy/repertory/analyse', D, { rubrics: [{ id: 'nope' }] })).status === 400);
  check('receptionist cannot analyse', (await call('POST', '/api/homeopathy/repertory/analyse', Cm.receptionist.token, { rubrics: [{ id: r1.id }] })).status === 403);
  check('another specialty cannot analyse', (await call('POST', '/api/homeopathy/repertory/analyse', Cx.doctor.token, { rubrics: [{ id: r1.id }] })).status === 403);
  const badRub = await call('POST', '/api/homeopathy/repertory/rubrics', D, { chapter: 'Mind', rubric: 'Fear, of dogs', remedies: [{ abbr: 'Zzz', grade: 2 }] });
  check('practice rubric with unknown remedy refused', badRub.status === 400);
  const pr = await call('POST', '/api/homeopathy/repertory/rubrics', D, { chapter: 'Mind', rubric: 'Fear, of dogs', remedies: [{ abbr: 'bell.', grade: 2 }, { abbr: 'Stram.', grade: 3 }] });
  check('add a practice rubric', pr.status === 201 && pr.body.id.startsWith('p:') && pr.body.remedies[0].abbr === 'Bell.');
  check('practice rubric is searchable', (await call('GET', '/api/homeopathy/repertory/rubrics?q=dogs', D)).body.rubrics.some((r) => r.id === pr.body.id));
  check('...but not by another practice', !(await call('GET', '/api/homeopathy/repertory/rubrics?q=dogs', Cm2.doctor.token)).body.rubrics.some((r) => r.id === pr.body.id || r.source === 'practice'));
  const sv = await call('POST', `/api/homeopathy/patients/${P}/repertorisations`, D, { rubrics: [{ id: r1.id }, { id: pr.body.id, weight: 2 }], notes: 'First consultation' });
  check('save a repertorisation to the patient', sv.status === 201 && sv.body.rubrics.length === 2 && sv.body.results.length > 0);
  const lst = await call('GET', `/api/homeopathy/patients/${P}/repertorisations`, D);
  check('patient repertorisations listed', lst.body.length === 1 && lst.body[0].notes === 'First consultation');
  check('remove a repertorisation', (await call('DELETE', `/api/homeopathy/repertorisations/${sv.body.id}`, D)).status === 200 && (await call('GET', `/api/homeopathy/patients/${P}/repertorisations`, D)).body.length === 0);
  check('archive the practice rubric', (await call('DELETE', `/api/homeopathy/repertory/rubrics/${pr.body.id}`, D)).status === 200);

  // ── Full repertories (Publicum, Kent German) ──────────────────────────────────
  const pub = await call('GET', `/api/homeopathy/repertory/rubrics?q=${encodeURIComponent('weeping consolation agg')}`, D);
  const cons = pub.body.rubrics && pub.body.rubrics.find((r) => r.rubric === 'weeping, consolation agg.');
  check('Publicum by default: "weeping, consolation agg." with Nat-m., Sep., Sil. in bold', pub.status === 200 && pub.body.repertory === 'publicum' && cons && cons.id.startsWith('pu:')
    && ['Nat-m.', 'Sep.', 'Sil.'].every((a) => cons.remedies.find((x) => x.abbr === a && x.grade === 3)));
  const broad = await call('GET', '/api/homeopathy/repertory/rubrics?q=fear&chapter=Mind', D);
  check(`a broad search reports the total and returns a page (total ${broad.body.total})`, broad.body.total > 200 && broad.body.rubrics.length === 50 && broad.body.rubrics.every((r) => r.chapter === 'Mind'));
  const pulsMind = await call('GET', '/api/homeopathy/repertory/rubrics?remedy=Puls.&chapter=Mind&limit=200', D);
  check(`Publicum: Mind rubrics holding Pulsatilla (${pulsMind.body.total})`, pulsMind.body.total > 300 && pulsMind.body.rubrics.every((r) => r.remedies.some((x) => x.abbr === 'Puls.')));
  const empty = await call('GET', '/api/homeopathy/repertory/rubrics', D);
  check('no words and no chapter: a hint, not 74,000 rubrics', empty.status === 200 && empty.body.rubrics.length === 0 && /symptom/.test(empty.body.hint));
  const de = await call('GET', '/api/homeopathy/repertory/rubrics?repertory=kent-de&q=Trost', D);
  check('Kent German: "Trost" finds rubrics', de.status === 200 && de.body.total > 0 && de.body.rubrics.every((r) => r.id.startsWith('kd:') && r.source === 'kent-de'));
  check('unknown repertory refused', (await call('GET', '/api/homeopathy/repertory/rubrics?repertory=boericke&q=fear', D)).status === 400);
  const thirst = (await call('GET', `/api/homeopathy/repertory/rubrics?chapter=Stomach&q=${encodeURIComponent('thirstless')}`, D)).body.rubrics[0];
  const mixed = await call('POST', '/api/homeopathy/repertory/analyse', D, { rubrics: [{ id: cons.id, weight: 2 }, { id: thirst.id }, { id: r1.id }] });
  const nat = mixed.body.results && mixed.body.results.find((x) => x.abbr === 'Nat-m.');
  const natExpected = 3 * 2 + ((thirst.remedies.find((x) => x.abbr === 'Nat-m.') || {}).grade || 0) + ((r1.remedies.find((x) => x.abbr === 'Nat-m.') || {}).grade || 0);
  check(`analyse mixes Publicum and starter rubrics; Nat-m. scores ${nat && nat.score} (expected ${natExpected})`, mixed.status === 200 && nat && nat.score === natExpected && nat.grades[cons.id] === 3);
  check('remedy names come from the repertory when not in the library', mixed.body.results.every((x) => x.name && x.name !== ''));
  const libAbbrs = new Set((await call('GET', '/api/homeopathy/remedies', D)).body.map((r) => r.abbr));
  const repOnly = require('fs').readFileSync(require('path').join(BACKEND, 'data/homeopathy/repertories/remedies.tsv'), 'utf8').split('\n').map((l) => l.split('\t')[0]).find((a) => a && !libAbbrs.has(a));
  const pr2 = await call('POST', '/api/homeopathy/repertory/rubrics', D, { chapter: 'Mind', rubric: 'Fear, of thunderstorms at night', remedies: [{ abbr: repOnly, grade: 2 }] });
  check(`practice rubric may use a repertory remedy outside the library (${repOnly})`, pr2.status === 201);
  const sv2 = await call('POST', `/api/homeopathy/patients/${P}/repertorisations`, D, { rubrics: [{ id: cons.id }, { id: de.body.rubrics[0].id }] });
  check('save a repertorisation that mixes Publicum and Kent German rubrics', sv2.status === 201 && sv2.body.rubrics.map((r) => r.id).join() === `${cons.id},${de.body.rubrics[0].id}`);

  // ── Feature map ────────────────────────────────────────────────────────────────
  const st = await call('GET', '/api/practice-setup/state', Cm.admin.token);
  check('practice setup reports the Homeopathy specialty', st.status === 200 && (st.body.specialtyCodes || []).includes('homeopathy'));
})().then(() => report(), report);
