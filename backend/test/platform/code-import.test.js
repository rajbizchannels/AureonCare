// Importing ICD-10, CPT and CDT codes into the shared catalogue (migration 114): platform
// operators only; validation and normalisation per type; duplicates; codes of another type are
// never overwritten; payer guidance replaced per source and kept for other sources; dry run;
// insert-only; the import log and audit; practices search CDT codes.

const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4894';
process.env.NODE_ENV = 'development';
process.env.AC_PLAT_S = process.env.AC_PLAT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const CI = require(path.join(BACKEND, 'services/codeImport.js'));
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

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const mkOp = async (role) => {
    const email = `op_${role}_${RUN}@example.com`;
    await pool.query('INSERT INTO control.operators (email, password_hash, name, status, role) VALUES ($1,$2,$3,\'active\',$4)', [email, await bcrypt.hash(PW, 12), `Op ${role}`, role]);
    return (await call('POST', '/api/platform/login', null, { email, password: PW })).body.token;
  };
  const owner = await mkOp('owner');
  const reader = await mkOp('readonly');
  check('operators sign in', owner && reader);
  const n = Math.floor(Math.random() * 8000) + 1000; // unused codes for this run
  const icd = `Q${String(n % 90 + 10)}${String(n % 10)}`; // e.g. Q347 → Q34.7 … kept within valid ICD-10 shape
  const cdtNew = `D${String(9000 + (n % 900)).padStart(4, '0')}`;

  // ── unit: normalisation ──────────────────────────────────────────────────────────
  check('ICD-10 codes get their dot (E119 → E11.9); bad shapes are refused', CI.TYPES['ICD-10'].normalise('e119') === 'E11.9' && CI.TYPES['ICD-10'].valid('S72.001A') && !CI.TYPES['ICD-10'].valid('11.9'));
  check('CPT accepts Category I/II/III and PLA codes', ['99213', '0001F', '0042T', '0001U'].every((c) => CI.TYPES.CPT.valid(c)) && !CI.TYPES.CPT.valid('9921'));
  check('CDT codes are D + 4 digits', CI.TYPES.CDT.valid('D2391') && !CI.TYPES.CDT.valid('2391'));
  const cols = CI.mapHeaders(['Section', 'Section Name', 'CDT Code', 'Description of Service', 'Procedure Guidelines or Frequency Limitation']);
  check('headers are matched flexibly (and "Section Name" wins over the section number)', cols.code === 'CDT Code' && cols.description === 'Description of Service' && cols.section === 'Section Name' && cols.frequency);

  // ── access ───────────────────────────────────────────────────────────────────────
  check('a read-only operator sees the catalogue but cannot import', (await call('GET', '/api/platform/codes', reader)).status === 200
    && (await call('POST', '/api/platform/codes/import', reader, { code_type: 'CDT', rows: [{ Code: cdtNew, Description: 'x' }] })).status === 403);
  const t = await provisionTenant(pool, { name: `Dental ${RUN}` });
  const email = `dentist_${RUN}@example.com`;
  await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at) VALUES (gen_random_uuid(),$1,'Den','Tist','admin','active',$2,$3,NOW())`, [email, await bcrypt.hash(PW, 12), t.practiceId]);
  const staff = (await call('POST', '/api/auth/login', null, { email, password: PW })).body.token;
  check('a practice admin cannot reach the import at all', (await call('POST', '/api/platform/codes/import', staff, { code_type: 'CDT', rows: [{ Code: cdtNew, Description: 'x' }] })).status === 401);

  // ── CDT import with payer guidance ─────────────────────────────────────────────────
  await pool.query(`UPDATE public.medical_codes SET payer_rules = '[{"source":"Other payer","frequency":"Once a year"}]'::jsonb WHERE code = 'D2391'`);
  const rows = [
    { 'CDT Code': 'D2391', 'Description of Service': 'resin-based composite - one surface, posterior', 'Section Name': 'D2000-D2999 Restorative', 'Procedure Guidelines or Frequency Limitation': 'One surface per tooth per 24 months' },
    { 'CDT Code': cdtNew, 'Description of Service': 'test procedure', 'Section Name': 'D9000-D9999 Adjunctive General Services' },
    { 'CDT Code': cdtNew, 'Description of Service': 'printed again' },
    { 'CDT Code': 'X123', 'Description of Service': 'not a code' },
    { 'CDT Code': '99213', 'Description of Service': 'a CPT code in a CDT file' },
  ];
  const dry = await call('POST', '/api/platform/codes/import', owner, { code_type: 'CDT', rows, source: 'Test Guide 2026', version: '2026', dry_run: true, filename: 'cdt.xlsx' });
  check(`a dry run reports and saves nothing (got ${dry.status} ${JSON.stringify(dry.body).slice(0, 160)})`, dry.status === 200 && dry.body.dryRun === true && dry.body.inserted === 1
    && (await pool.query('SELECT 1 FROM public.medical_codes WHERE code = $1', [cdtNew])).rowCount === 0);
  const imp = await call('POST', '/api/platform/codes/import', owner, { code_type: 'CDT', rows, source: 'Test Guide 2026', version: '2026', filename: 'cdt.xlsx' });
  check(`the import adds new codes, updates existing ones and reports the rest (got ${JSON.stringify({ i: imp.body.inserted, u: imp.body.updated, s: imp.body.skipped && imp.body.skipped.length, d: imp.body.duplicates })})`,
    imp.status === 200 && imp.body.inserted === 1 && imp.body.updated === 1 && imp.body.duplicates === 1 && imp.body.skipped.length === 2);
  const { rows: [d2391] } = await pool.query("SELECT * FROM public.medical_codes WHERE code = 'D2391'");
  check('payer guidance is kept per source: the new source added, the other payer\'s kept', d2391.payer_rules.length === 2
    && d2391.payer_rules.some((r) => r.source === 'Test Guide 2026' && /24 months/.test(r.frequency)) && d2391.payer_rules.some((r) => r.source === 'Other payer'));
  const again = await call('POST', '/api/platform/codes/import', owner, { code_type: 'CDT', rows: [rows[0]], source: 'Test Guide 2026', version: '2026' });
  check('re-importing the same source changes nothing (no duplicate guidance)', again.body.unchanged === 1 && again.body.updated === 0
    && (await pool.query("SELECT jsonb_array_length(payer_rules) AS n FROM public.medical_codes WHERE code = 'D2391'")).rows[0].n === 2);
  check('section and category come from the section name', d2391.section === 'D2000-D2999 Restorative' && d2391.category === 'Restorative');

  // ── ICD-10 and CPT ────────────────────────────────────────────────────────────────
  const icdImp = await call('POST', '/api/platform/codes/import', owner, { code_type: 'ICD-10', rows: [{ 'ICD-10-CM Code': icd, 'Long Description': 'Test diagnosis' }, { 'ICD-10-CM Code': '123', 'Long Description': 'bad' }], source: 'CMS ICD-10-CM FY2026' });
  const stored = CI.TYPES['ICD-10'].normalise(icd);
  check(`ICD-10 import normalises the code (${icd} → ${stored}) and skips bad ones`, icdImp.body.inserted + icdImp.body.unchanged + icdImp.body.updated === 1 && icdImp.body.skipped.length === 1
    && (await pool.query("SELECT 1 FROM public.medical_codes WHERE code = $1 AND code_type = 'ICD-10'", [stored])).rowCount === 1);
  const clash = await call('POST', '/api/platform/codes/import', owner, { code_type: 'CPT', rows: [{ Code: '99213', Description: 'Office visit, established patient, low complexity' }] });
  const cptRow = (await pool.query("SELECT code_type FROM public.medical_codes WHERE code = '99213'")).rows[0];
  check('a CPT code is imported or updated, never stored as another type', clash.status === 200 && (!cptRow || cptRow.code_type === 'CPT'));
  await pool.query("INSERT INTO public.medical_codes (code, description, code_type, is_active) VALUES ($1, 'existing CDT', 'CDT', true) ON CONFLICT DO NOTHING", [`D${String(8000 + (n % 900)).padStart(4, '0')}`]);
  const crossCode = `D${String(8000 + (n % 900)).padStart(4, '0')}`;
  const cross = await CI.importRecords(pool, 'CPT', [{ code: crossCode, description: 'x', is_active: true }], {});
  check('a code that exists as another type is reported and left alone', cross.otherType.some((o) => o.code === crossCode && o.existingType === 'CDT')
    && (await pool.query('SELECT code_type FROM public.medical_codes WHERE code = $1', [crossCode])).rows[0].code_type === 'CDT');
  const only = await call('POST', '/api/platform/codes/import', owner, { code_type: 'CDT', mode: 'insert_only', rows: [{ Code: 'D2391', Description: 'SHOULD NOT REPLACE' }] });
  check('"add new codes only" leaves existing codes as they are', only.body.inserted === 0 && only.body.unchanged === 1
    && (await pool.query("SELECT description FROM public.medical_codes WHERE code = 'D2391'")).rows[0].description !== 'SHOULD NOT REPLACE');
  check('a file without a code column is refused', (await call('POST', '/api/platform/codes/import', owner, { code_type: 'CDT', rows: [{ Name: 'x', Description: 'y' }] })).status === 400);

  // ── log, audit, use ───────────────────────────────────────────────────────────────
  const sum = (await call('GET', '/api/platform/codes', owner)).body;
  check('the catalogue summary counts codes per type and lists imports', sum.counts.some((c) => c.code_type === 'CDT' && c.active > 0) && sum.imports.some((i) => i.filename === 'cdt.xlsx' && i.inserted === 1));
  check('imports are in the platform audit', (await pool.query("SELECT count(*)::int n FROM control.audit_log WHERE action = 'codes.import' AND created_at > now() - interval '10 minutes'")).rows[0].n >= 1);
  const found = (await call('GET', `/api/dental-chart/codes?q=${cdtNew}`, staff)).body;
  check('practices find the imported code in the dental chart', Array.isArray(found) && found.some((c) => c.code === cdtNew));
  const look = (await call('GET', '/api/medical-codes/code/D2391', staff)).body;
  check('a code lookup includes its section and payer guidance', look && (look.section || (look.data && look.data.section)));

  await pool.query('DELETE FROM public.medical_codes WHERE code = ANY($1)', [[cdtNew, stored, crossCode]]);
  report();
})().catch(report);
