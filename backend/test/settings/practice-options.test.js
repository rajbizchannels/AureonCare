// Region and practice options.
//
// Proves: the US-only vendors (clearinghouse, Surescripts, Labcorp) and European e-prescribing follow
// the practice's country; the subprocessor list a practice sees names Availity / SSI / Surescripts /
// Labcorp only for a US practice that set them up; practice options (memberships, Part 2,
// insurance) have sensible defaults and only an admin changes them; a lab order saves without a
// laboratory and prints as a PDF.

const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4894';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (method, url, token, body) => {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const type = r.headers.get('content-type') || '';
  if (type.includes('pdf')) return { status: r.status, pdf: Buffer.from(await r.arrayBuffer()) };
  const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, body: b };
};

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const mk = async (label, country) => {
    const t = await provisionTenant(pool, { name: `${label} ${RUN}` });
    await pool.query('UPDATE public.practices SET country = $2 WHERE id = $1', [t.practiceId, country]);
    const staff = {};
    for (const role of ['admin', 'doctor']) {
      const email = `po_${role}_${label.toLowerCase()}_${RUN}@example.com`;
      const { rows: [u] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
        VALUES (gen_random_uuid(),$1,'Sam',$2,$3,'active',$4,$5,NOW()) RETURNING id`, [email, label, role, await bcrypt.hash(PW, 12), t.practiceId]);
      staff[role] = { id: u.id, token: (await call('POST', '/api/auth/login', null, { email, password: PW })).body.token };
    }
    return { ...t, schema: t.tenant.schema_name, ...staff };
  };
  const US = await mk('Usa', 'US');
  const DE = await mk('Deu', 'DE');

  const rUS = await call('GET', '/api/vendor-integration-settings/region', US.admin.token);
  const rDE = await call('GET', '/api/vendor-integration-settings/region', DE.admin.token);
  check(`a US practice gets the US vendors, not European e-prescribing (${JSON.stringify(rUS.body)})`, rUS.status === 200 && rUS.body.us === true && rUS.body.europe === false);
  check(`a German practice gets European e-prescribing, not the US vendors (${JSON.stringify(rDE.body)})`, rDE.status === 200 && rDE.body.us === false && rDE.body.europe === true);

  const names = (b) => (b.optional || []).map((s) => s.name).join(' | ');
  const s0 = await call('GET', '/api/legal/subprocessors/practice', US.admin.token);
  check('a US practice with nothing set up sees no Availity, SSI, Surescripts or Labcorp', s0.status === 200 && !/Availity|SSI Group|Surescripts|Labcorp/.test(names(s0.body)));
  await pool.query(`INSERT INTO ${US.schema}.vendor_integration_settings (vendor_type, is_enabled, username) VALUES ('availity', true, 'u'), ('labcorp', false, 'u')`);
  const s1 = await call('GET', '/api/legal/subprocessors/practice', US.admin.token);
  check(`...after setting up Availity and Labcorp, both are listed and SSI and Surescripts still are not (${names(s1.body)})`,
    /Availity/.test(names(s1.body)) && /Labcorp/.test(names(s1.body)) && !/SSI Group|Surescripts/.test(names(s1.body)));
  await pool.query(`INSERT INTO ${DE.schema}.vendor_integration_settings (vendor_type, is_enabled, username) VALUES ('availity', true, 'u')`);
  const s2 = await call('GET', '/api/legal/subprocessors/practice', DE.admin.token);
  check('a German practice never sees the US vendors, even with a row set up', s2.status === 200 && !/Availity|Labcorp/.test(names(s2.body)));
  check('the doctor cannot read the practice list (admin only)', (await call('GET', '/api/legal/subprocessors/practice', US.doctor.token)).status === 403);

  const st = await call('GET', '/api/practice-setup/state', US.doctor.token);
  check(`defaults: insurance on, memberships and Part 2 off (${JSON.stringify(st.body.practiceOptions)})`, st.status === 200
    && st.body.practiceOptions.insurance === true && st.body.practiceOptions.memberships === false && st.body.practiceOptions.part2 === false);
  check('a doctor cannot change practice options', (await call('PUT', '/api/practice-setup/options', US.doctor.token, { insurance: false })).status === 403);
  check('a non-boolean is refused', (await call('PUT', '/api/practice-setup/options', US.admin.token, { insurance: 'no' })).status === 400);
  const set = await call('PUT', '/api/practice-setup/options', US.admin.token, { insurance: false, part2: true, memberships: true });
  check('the admin switches insurance off and Part 2 and memberships on', set.status === 200 && set.body.practiceOptions.insurance === false
    && set.body.practiceOptions.part2 === true && set.body.practiceOptions.memberships === true);
  const st2 = await call('GET', '/api/practice-setup/state', US.doctor.token);
  check('...and everyone in the practice sees it', st2.body.practiceOptions.insurance === false && st2.body.practiceOptions.part2 === true);
  check('...another practice is unaffected', (await call('GET', '/api/practice-setup/state', DE.admin.token)).body.practiceOptions.insurance === true);

  const pat = crypto.randomUUID();
  await pool.query(`INSERT INTO ${US.schema}.patients (id, first_name, last_name, mrn, date_of_birth) VALUES ($1,'Pat','Lab',$2,'1980-01-01')`, [pat, `MRN-PO-${RUN}`]);
  const { rows: [prov] } = await pool.query(`SELECT id FROM ${US.schema}.providers LIMIT 1`).catch(() => ({ rows: [] }));
  const lo = await call('POST', '/api/lab-orders', US.doctor.token, { patient_id: pat, provider_id: (prov && prov.id) || US.doctor.id, laboratory_id: null,
    test_codes: ['80053'], diagnosis_codes: ['E11.9'], priority: 'routine', order_status: 'one-time', order_status_date: '2026-12-30', special_instructions: 'Fast 8 hours' });
  check(`a lab order saves with no laboratory (got ${lo.status} ${lo.body && lo.body.error})`, lo.status === 201 && lo.body.id && !lo.body.laboratory_id);
  if (lo.body && lo.body.id) {
    const pr = await call('GET', `/api/lab-orders/${lo.body.id}/print`, US.doctor.token);
    check('...and prints as a PDF', pr.status === 200 && pr.pdf && pr.pdf.slice(0, 5).toString() === '%PDF-');
    check("...but not from another practice", (await call('GET', `/api/lab-orders/${lo.body.id}/print`, DE.doctor.token)).status === 404);
  }
  check('a bad id is refused', (await call('GET', '/api/lab-orders/not-an-id/print', US.doctor.token)).status === 400);

  let failed = 0;
  for (const [n, c] of results) { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}`); if (!c) failed += 1; }
  console.log(`\n${results.length - failed}/${results.length} checks passed.`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('STOPPED:', e); process.exit(1); });
