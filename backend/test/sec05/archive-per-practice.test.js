// Archives are kept per practice: each practice's archive is its own schema in the archive
// database, rows are encrypted there, and no practice can list, read, restore or delete
// another's. Rules run from the daily cron into the right practice.
const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4973';
process.env.AC_ARCH_H = process.env.AC_ARCH_H || process.env.AC_DB_H || 'localhost';
process.env.AC_ARCH_P = process.env.AC_ARCH_P || process.env.AC_DB_P || '5432';
process.env.AC_ARCH_N = process.env.AC_ARCH_TEST_DB || 'aureoncare_archive';
process.env.AC_ARCH_U = process.env.AC_ARCH_U || process.env.AC_DB_U;
process.env.AC_ARCH_W = process.env.AC_ARCH_W || process.env.AC_DB_W;
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_IDX_K = process.env.AC_IDX_K || crypto.randomBytes(32).toString('base64');
process.env.AC_PW_BREACH_CHECK = 'false';
process.env.AC_FE_URL = 'https://app.example.test';
delete process.env.AC_ADMIN_EMAIL; delete process.env.AC_ADMIN_PHONE;
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const notify = require(path.join(BACKEND, 'services/notificationService.js'));
const mails = [];
notify.sendEmail = async (to, subject, html) => { mails.push({ to, subject, html }); return { sent: true }; };
const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (method, url, token, body) => {
  const r = await fetch(`${BASE}/api${url}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, body: b || {} };
};
const report = (err) => {
  let failed = 0;
  for (const [n, c] of results) { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}`); if (!c) failed += 1; }
  if (err) { console.error(`\nSTOPPED: ${err.message || err}`); console.error(err); }
  else console.log(`\n${results.length - failed}/${results.length} checks passed.`);
  process.exit(err || failed ? 1 : 0);
};

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await sleep(250); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const mk = async (label, roles) => {
    const t = await provisionTenant(pool, { name: `${label} ${RUN}` });
    const people = {};
    for (const role of roles) {
      const email = `${role}_${label}_${RUN}@example.com`.toLowerCase();
      const { rows: [u] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
        VALUES (gen_random_uuid(),$1,$2,'Tester',$3,'active',$4,$5,NOW()) RETURNING id`, [email, role === 'admin2' ? 'Second' : role, role === 'admin2' ? 'admin' : role, await bcrypt.hash(PW, 12), t.practiceId]);
      await pool.query(`INSERT INTO public.memberships (user_id, practice_id, role, status) VALUES ($1,$2,$3,'active') ON CONFLICT DO NOTHING`, [u.id, t.practiceId, role === 'admin2' ? 'admin' : role]);
      const login = await api('POST', '/auth/login', null, { email, password: PW });
      people[role] = { id: u.id, email, token: login.body.token };
    }
    return { P: t.practiceId, T: t.tenant.schema_name, ...people };
  };
  try {
    const A = await mk('ArchA', ['admin', 'doctor']);
    const B = await mk('ArchB', ['admin']);
    const { archivePool } = require(path.join(BACKEND, 'archiveDb.js'));
    const mark = `ARCH-${RUN}`;
    await pool.query(`INSERT INTO ${A.T}.tasks (title, description) VALUES ($1, 'practice A secret'), ($2, 'practice A second')`, [`${mark}-A1`, `${mark}-A2`]);
    await pool.query(`INSERT INTO ${A.T}.tasks (title, description, created_at) VALUES ($1, 'old one', now() - interval '400 days')`, [`${mark}-A-old`]);
    await pool.query(`INSERT INTO ${B.T}.tasks (title, description) VALUES ($1, 'practice B')`, [`${mark}-B1`]);

    let r = await api('POST', '/archive/create', A.doctor.token, { archiveName: 'nope', selectedModules: ['tasks'] });
    check('non-admin staff cannot create an archive', r.status === 403);
    r = await api('POST', '/archive/create', A.admin.token, { archiveName: `A ${RUN}`, selectedModules: ['tasks'] });
    check('practice A creates an archive', r.status === 200 && r.body.archive && r.body.archive.record_count >= 3);
    const archA = r.body.archive;
    r = await api('POST', '/archive/create', B.admin.token, { archiveName: `B ${RUN}`, selectedModules: ['tasks'] });
    check('practice B creates an archive', r.status === 200);
    const archB = r.body.archive;

    const { rows: schemas } = await archivePool.query(`SELECT nspname FROM pg_namespace WHERE nspname = ANY($1)`, [[`arch_${A.T}`, `arch_${B.T}`]]);
    check('each practice has its own schema in the archive database', schemas.length === 2);
    const { rows: [rawA] } = await archivePool.query(`SELECT payload::text AS p FROM "arch_${A.T}".archived_rows WHERE archive_id = $1 LIMIT 1`, [archA.id]);
    check('archived rows are encrypted (no readable text in the archive database)', rawA && !rawA.p.includes(mark) && !rawA.p.includes('practice A'));
    const { rows: [inB] } = await archivePool.query(`SELECT count(*)::int n FROM "arch_${B.T}".archived_rows WHERE archive_id = $1`, [archA.id]);
    check("practice A's rows are not in practice B's archive", inB.n === 0);

    r = await api('GET', '/archive/list', A.admin.token);
    check('practice A lists only its own archives', r.status === 200 && r.body.archives.some((a) => a.id === archA.id) && !r.body.archives.some((a) => a.id === archB.id));
    r = await api('GET', '/archive/list', B.admin.token);
    check('practice B lists only its own archives', r.status === 200 && !r.body.archives.some((a) => a.id === archA.id));
    r = await api('GET', `/archive/${archA.id}`, B.admin.token);
    check("practice B cannot open practice A's archive", r.status === 404);
    r = await api('GET', `/archive/${archA.id}/browse?table=tasks`, B.admin.token);
    check("practice B cannot browse practice A's archive", r.status === 404);
    r = await api('POST', `/archive/${archA.id}/restore`, B.admin.token, {});
    check("practice B cannot restore practice A's archive", r.status === 404);
    r = await api('DELETE', `/archive/${archA.id}`, B.admin.token);
    check("practice B cannot delete practice A's archive", r.status === 404);

    r = await api('GET', `/archive/${archA.id}/browse?table=tasks&limit=500`, A.admin.token);
    const titles = (r.body.data || []).map((x) => x.title);
    check('practice A browses its archive, decrypted', r.status === 200 && titles.includes(`${mark}-A1`) && !titles.includes(`${mark}-B1`));
    r = await api('GET', `/archive/${archA.id}/browse`, A.admin.token);
    check('the archive summary lists its tables with a preview', r.status === 200 && r.body.tables.some((t) => t.table === 'tasks' && t.preview.length));

    await pool.query(`DELETE FROM ${A.T}.tasks WHERE title = $1`, [`${mark}-A1`]);
    r = await api('POST', `/archive/${archA.id}/restore`, A.admin.token, {});
    check('restore puts the missing row back', r.status === 200 && r.body.addedRecords && r.body.addedRecords.tasks === 1);
    const { rows: [back] } = await pool.query(`SELECT description FROM ${A.T}.tasks WHERE title = $1`, [`${mark}-A1`]);
    check('the restored row is whole', back && back.description === 'practice A secret');
    const { rows: [notB] } = await pool.query(`SELECT count(*)::int n FROM ${B.T}.tasks WHERE title LIKE $1`, [`${mark}-A%`]);
    check("nothing was restored into practice B", notB.n === 0);

    r = await api('POST', '/archive/create', A.admin.token, { archiveName: `A old ${RUN}`, selectedModules: ['tasks'], retentionDays: 365 });
    check('a retention period archives only older records', r.status === 200 && r.body.archive.record_count >= 1);
    const oldId = r.body.archive.id;
    r = await api('GET', `/archive/${oldId}/browse?table=tasks&limit=500`, A.admin.token);
    const oldTitles = (r.body.data || []).map((x) => x.title);
    check('…the old task is in it, the new ones are not', oldTitles.includes(`${mark}-A-old`) && !oldTitles.includes(`${mark}-A2`));

    r = await api('POST', '/archive-rules', A.admin.token, { ruleName: `Rule ${RUN}`, selectedModules: ['tasks'], scheduleType: 'daily', enabled: true });
    const { rows: [rule] } = await pool.query(`SELECT id FROM ${A.T}.archive_rules WHERE rule_name = $1`, [`Rule ${RUN}`]);
    r = await api('POST', `/archive-rules/${rule.id}/trigger`, A.admin.token);
    check('running a rule now creates an archive', r.status === 200 && r.body.archive && r.body.archive.record_count >= 1);
    const { rows: [after] } = await pool.query(`SELECT last_run_status, next_run_at FROM ${A.T}.archive_rules WHERE id = $1`, [rule.id]);
    check('the rule records success and its next run', after.last_run_status === 'success' && after.next_run_at);

    await pool.query(`UPDATE ${A.T}.archive_rules SET next_run_at = now() - interval '1 minute' WHERE id = $1`, [rule.id]);
    const sched = require(path.join(BACKEND, 'services/archiveScheduler.js'));
    const out = await sched.runAll(pool, { practiceId: A.P });
    check('the daily job runs a due rule', out.ran === 1 && out.failed === 0);
    r = await api('GET', '/archive/list', A.admin.token);
    check('…into practice A', r.body.archives.filter((a) => a.source === 'rule').length === 2);
    r = await api('GET', '/archive/list', B.admin.token);
    check('…and not into practice B', !r.body.archives.some((a) => a.source === 'rule'));

    r = await api('DELETE', `/archive/${oldId}`, A.admin.token);
    check('practice A deletes its archive', r.status === 200 && r.body.rowsDeleted >= 1);
    const { rows: [gone] } = await archivePool.query(`SELECT count(*)::int n FROM "arch_${A.T}".archived_rows WHERE archive_id = $1`, [oldId]);
    check('…and its records are gone', gone.n === 0);
    const { rows: [bStill] } = await archivePool.query(`SELECT count(*)::int n FROM "arch_${B.T}".archived_rows WHERE archive_id = $1`, [archB.id]);
    check("practice B's archive is untouched", bStill.n >= 1);
    const { rows: [aud] } = await pool.query(`SELECT count(*)::int n FROM ${A.T}.audit_logs WHERE resource_type = 'archive'`);
    check('create, restore and delete are in the audit log', aud.n >= 4);

    report();
  } catch (e) { report(e); }
})();
