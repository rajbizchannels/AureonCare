// Recall screening: who to contact first (services/recallPriority.js), the contact log (migration 128),
// and the AI outreach feature entry.
const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4920';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
const BASE = `http://127.0.0.1:${process.env.PORT}`;
const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const P = require(path.join(BACKEND, 'services/recallPriority.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (method, url, token, body) => {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, body: b };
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

  // ── 1. The scoring rules on their own ───────────────────────────────────────────────────────
  const base = { due_date: daysAgo(40), contact_count: 0, last_contacted_at: null, email: 'a@x.test', phone: '+491701234567' };
  const none = { completed: 0, no_shows: 0, cancellations: 0, upcoming: 0, answered: 0, dismissed: 0, last_visit: null };
  const overdueNew = P.scoreRecall(base, { ...none, completed: 3 });
  const fresh = P.scoreRecall({ ...base, due_date: daysAgo(-30) }, { ...none, completed: 3 });
  check('an overdue, never-contacted recall ranks above one not yet due', overdueNew.score > fresh.score && overdueNew.reasons.some((r) => /Overdue by 40 days/.test(r)) && overdueNew.reasons.includes('Not contacted yet'));
  const loyal = P.scoreRecall(base, { ...none, completed: 6, answered: 2 });
  const lapsing = P.scoreRecall(base, { ...none, completed: 1, no_shows: 3, dismissed: 2 });
  check('a patient who answered earlier recalls is "likely to rebook"; one who misses visits is "unlikely"', loyal.rebook === 'likely' && lapsing.rebook === 'unlikely'
    && lapsing.reasons.some((r) => /3 missed appointments/.test(r)));
  const justCalled = P.scoreRecall({ ...base, contact_count: 1, last_contacted_at: new Date().toISOString() }, { ...none, completed: 3 });
  check('someone contacted today drops down the list', justCalled.score < overdueNew.score && justCalled.reasons.some((r) => /Contacted today/.test(r)));
  const booked = P.scoreRecall(base, { ...none, completed: 3, upcoming: 1 });
  check('a patient with an upcoming appointment is low priority', booked.level === 'low' && booked.reasons.includes('Has an upcoming appointment'));
  check('a patient with no phone or email is flagged', P.scoreRecall({ ...base, email: null, phone: null }, none).channel === 'none');

  // ── 2. Through the API ──────────────────────────────────────────────────────────────────────
  const t = await provisionTenant(pool, { name: `Recall ${RUN}` });
  const S = t.tenant.schema_name;
  const email = `recall_${RUN}@example.com`; const PW = 'A-Strong-Passphrase!23';
  await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
    VALUES (gen_random_uuid(),$1,'Rea','Ception','receptionist','active',$2,$3,NOW())`, [email, await bcrypt.hash(PW, 10), t.practiceId]);
  const tok = (await call('POST', '/api/auth/login', null, { email, password: PW })).body.token;
  const mk = async (name, opts = {}) => {
    const id = crypto.randomUUID();
    await pool.query(`INSERT INTO ${S}.patients (id, first_name, last_name, mrn, date_of_birth, email, phone) VALUES ($1,$2,'Test',$3,'1980-01-01',$4,$5)`,
      [id, name, `MRN-${name}-${RUN}`, opts.noContact ? null : `${name.toLowerCase()}.${RUN}@example.com`, opts.noContact ? null : '+4917000000']);
    for (let i = 0; i < (opts.noShows || 0); i += 1) {
      await pool.query(`INSERT INTO ${S}.appointments (patient_id, start_time, end_time, status, appointment_type) VALUES ($1, now() - ($2 || ' days')::interval, now() - ($2 || ' days')::interval + interval '30 min', 'no_show', 'Check-up')`, [id, 30 + i * 40]);
    }
    for (let i = 0; i < (opts.visits || 0); i += 1) {
      await pool.query(`INSERT INTO ${S}.appointments (patient_id, start_time, end_time, status, appointment_type) VALUES ($1, now() - ($2 || ' days')::interval, now() - ($2 || ' days')::interval + interval '30 min', 'completed', 'Check-up')`, [id, 200 + i * 60]);
    }
    const r = await call('POST', '/api/recalls', tok, { patient_id: id, label: 'Six-month check-up', due_date: opts.due || daysAgo(45) });
    return { id, recall: r.body };
  };
  const a = await mk('Alma', { visits: 4 });
  const b = await mk('Bodo', { noShows: 3, visits: 1, due: daysAgo(5) });
  const c = await mk('Cleo', { due: daysAgo(-60) });
  const list = await call('GET', '/api/recalls?status=due&window=all&sort=priority', tok);
  const ids = (list.body || []).map((r) => r.id);
  check(`the due list carries a priority with reasons (got ${list.status})`, list.status === 200 && list.body.every((r) => r.priority && r.priority.reasons.length && ['high', 'medium', 'low'].includes(r.priority.level)));
  check('"contact first" puts the long-overdue reliable patient before the one not due for two months', ids.indexOf(a.recall.id) < ids.indexOf(c.recall.id));
  const brow = list.body.find((r) => r.id === b.recall.id);
  check('the patient who missed three appointments is "unlikely to rebook"', brow && brow.priority.rebook === 'unlikely');
  check('each due recall has a name-free summary for the AI suggestion', brow && brow.ai_summary && !brow.ai_summary.includes('Bodo') && /Contact attempts so far: 0/.test(brow.ai_summary));

  const bad = await call('POST', `/api/recalls/${a.recall.id}/contacts`, tok, { channel: 'pigeon', outcome: 'no_answer' });
  check('an unknown channel is refused', bad.status === 400);
  check('"call back" needs a date', (await call('POST', `/api/recalls/${a.recall.id}/contacts`, tok, { channel: 'phone', outcome: 'call_back' })).status === 400);
  const logged = await call('POST', `/api/recalls/${a.recall.id}/contacts`, tok, { channel: 'phone', outcome: 'call_back', call_back_on: daysAgo(-3), note: 'Prefers mornings' });
  check(`a phone call is logged (got ${logged.status})`, logged.status === 201 && logged.body.outcome === 'call_back');
  const after = (await call('GET', '/api/recalls?status=due&window=all&sort=priority', tok)).body.find((r) => r.id === a.recall.id);
  check('...it counts as a contact, sets the call-back date and lowers the priority', after.contact_count === 1 && String(after.call_back_on).startsWith(daysAgo(-3)) && after.priority.reasons.some((r) => /Contacted today/.test(r)));
  const hist = await call('GET', `/api/recalls/${a.recall.id}/contacts`, tok);
  check('the contact history shows who called and the note', hist.status === 200 && hist.body.length === 1 && hist.body[0].note === 'Prefers mornings' && /Rea/.test(hist.body[0].contacted_by_name));
  await call('POST', `/api/recalls/${b.recall.id}/contacts`, tok, { channel: 'phone', outcome: 'declined', note: 'Moved away' });
  const bAfter = (await pool.query(`SELECT status FROM ${S}.patient_recalls WHERE id = $1`, [b.recall.id])).rows[0];
  check('"declined" dismisses the recall', bAfter.status === 'dismissed');

  // ── 3. The AI feature is in the catalogue and off until an admin turns it on ───────────────
  const cat = require(path.join(BACKEND, 'services/ai/featureCatalog.js'));
  const feats = cat.FEATURES || cat.features || Object.values(cat).find((v) => Array.isArray(v)) || [];
  const f = feats.find((x) => x.key === 'recall_outreach');
  check('a "recall outreach" AI feature exists, low risk, reviewed by reception', f && f.risk === 'low' && f.reviewerRoles.includes('receptionist') && /No clinical details/.test(f.system));
  const run = await call('POST', '/api/ai/features/recall_outreach/run', tok, { input: 'x', entityType: 'recall' });
  check(`running it before an admin switches it on is refused (got ${run.status})`, run.status >= 400 && run.status < 500);
})().then(() => report(), report);
