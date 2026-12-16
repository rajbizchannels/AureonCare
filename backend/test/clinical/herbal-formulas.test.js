// Herbal formula builder (migration 151): materia medica, practice herbs, stock links, templates,
// patient formulas with safety checks, dispensing from stock and labels. Complementary medicine only.
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4917';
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
      const email = `herb_${role}_${label.toLowerCase()}_${RUN}@example.com`;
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


  const Cx = await mk('Herbs', ['complementary_medicine']);
  const Hm = await mk('Homeo', ['homeopathy']);
  const D = Cx.doctor.token;
  const S = Cx.schema;
  const P = Cx.patient;

  // ── Gating ─────────────────────────────────────────────────────────────────────
  check('homeopathy practice: builder refused (403)', (await call('GET', '/api/herbal/herbs', Hm.doctor.token)).status === 403);
  check('receptionist refused by role (403)', (await call('GET', '/api/herbal/herbs', Cx.receptionist.token)).status === 403);
  check('no sign-in: 401', (await call('GET', '/api/herbal/herbs')).status === 401);

  // ── Library ────────────────────────────────────────────────────────────────────
  const lib = await call('GET', '/api/herbal/library', D);
  check('library: forms and safety note', lib.status === 200 && lib.body.forms.granules.defaultRatio === 5 && /review/.test(lib.body.note));
  const all = await call('GET', '/api/herbal/herbs', D);
  check(`library: TCM and Western herbs (${all.body.length})`, all.body.length > 100 && all.body.some((h) => h.system === 'western'));
  check('search by pinyin', (await call('GET', '/api/herbal/herbs?q=huang qi', D)).body[0].key === 'huang_qi');
  check('search by English name', (await call('GET', '/api/herbal/herbs?q=licorice', D)).body.some((h) => h.key === 'gan_cao'));
  check('search by Latin name', (await call('GET', '/api/herbal/herbs?q=Astragali', D)).body[0].key === 'huang_qi');
  check('system filter', (await call('GET', '/api/herbal/herbs?system=western', D)).body.every((h) => h.system === 'western'));
  const tpl = await call('GET', '/api/herbal/templates', D);
  check('classical formulas to start from', tpl.body.some((t) => t.id === 'lib:si_jun_zi_tang' && t.items.length === 4));

  // ── Practice herbs ─────────────────────────────────────────────────────────────
  check('a built-in name is refused', (await call('POST', '/api/herbal/herbs', D, { name: 'Huang Qi' })).status === 409);
  const ph = await call('POST', '/api/herbal/herbs', D, { name: 'Bai Hua She She Cao', latin: 'Hedyotis diffusa', system: 'tcm', dose_min: 15, dose_max: 30, dose_unit: 'g', pregnancy: 'caution' });
  check('add a practice herb', ph.status === 201 && ph.body.ref.startsWith('p:'));
  check('practice herb is searchable', (await call('GET', '/api/herbal/herbs?q=hedyotis', D)).body.some((h) => h.ref === ph.body.ref));
  const Cx2 = await mk('Herbs2', ['complementary_medicine']);
  check('practice herb not visible to another practice', (await call('GET', `/api/herbal/herbs/${encodeURIComponent(ph.body.ref)}`, Cx2.doctor.token)).status === 404);

  // ── Checks ─────────────────────────────────────────────────────────────────────
  await pool.query(`INSERT INTO ${S}.prescriptions (patient_id, medication_name, dosage, frequency, status) VALUES ($1, 'Warfarin 3 mg', '3 mg', 'daily', 'active')`, [P]);
  const ck = await call('POST', '/api/herbal/check', D, { form: 'decoction', patientId: P, items: [
    { herb: 'dan_shen', amount: 12 }, { herb: 'gan_cao', amount: 25 }, { herb: 'hai_zao', amount: 9 }, { herb: 'fu_zi', amount: 6 }, { herb: 'huang_qi', amount: 5 }] });
  const W = ck.body.warnings || [];
  const has = (code, herb) => W.some((w) => w.code === code && (!herb || w.herb === herb));
  check(`warfarin interaction is flagged for Dan Shen (${ck.status})`, has('interaction', 'Dan Shen') && W.find((w) => w.code === 'interaction').text.includes('warfarin'));
  check('Gan Cao and Hai Zao flagged as a classical incompatibility (stop)', W.some((w) => w.code === 'incompatible' && w.level === 'stop' && /Hai Zao/.test(w.text)));
  check('25 g of Gan Cao is more than twice the usual maximum (stop)', W.some((w) => w.code === 'dose_high' && w.herb === 'Gan Cao' && w.level === 'stop'));
  check('5 g of Huang Qi is below the usual range (info)', W.some((w) => w.code === 'dose_low' && w.herb === 'Huang Qi' && w.level === 'info'));
  check('aconite flagged as toxic and to avoid in pregnancy', has('toxic', 'Fu Zi') && has('pregnancy', 'Fu Zi'));
  check('serious warnings come first', W[0].level === 'stop');
  const gr = await call('POST', '/api/herbal/check', D, { form: 'granules', granule_ratio: 5, items: [{ herb: 'huang_qi', amount: 7 }] });
  check('granules compared as raw equivalent (7 g × 5 = 35 g > 30 g)', gr.body.warnings.some((w) => w.code === 'dose_high' && /35 g raw/.test(w.text)));
  const lq = await call('POST', '/api/herbal/check', D, { form: 'liquid', items: [{ herb: 'st_johns_wort', amount: 3 }, { herb: 'huang_qi', amount: 5 }] });
  check('liquid extract in range has no dose warning; TCM dose range not applied to liquids', !lq.body.warnings.some((w) => w.code === 'dose_high' || w.code === 'dose_low') && lq.body.warnings.some((w) => w.code === 'dose_unknown'));
  check('restricted herb (kava) is a serious warning', (await call('POST', '/api/herbal/check', D, { form: 'liquid', items: [{ herb: 'kava', amount: 3 }] })).body.warnings.some((w) => w.code === 'restricted' && w.level === 'stop'));
  check('unknown herb refused', (await call('POST', '/api/herbal/check', D, { form: 'decoction', items: [{ herb: 'zzz', amount: 3 }] })).status === 400);
  check('zero amount refused', (await call('POST', '/api/herbal/check', D, { form: 'decoction', items: [{ herb: 'huang_qi', amount: 0 }] })).status === 400);

  // ── Patient formulas ───────────────────────────────────────────────────────────
  const risky = await call('POST', `/api/herbal/patients/${P}`, D, { name: 'Risky', form: 'decoction', days: 7, finalise: true, items: [{ herb: 'gan_cao', amount: 6 }, { herb: 'hai_zao', amount: 9 }] });
  check('finalising with a serious warning needs acknowledgement (409 with warnings)', risky.status === 409 && Array.isArray(risky.body.warnings) && risky.body.warnings.some((w) => w.level === 'stop'));
  const draft = await call('POST', `/api/herbal/patients/${P}`, D, { name: 'Si Jun Zi Tang', form: 'decoction', days: 7, directions: 'Decoct and take twice daily', items: [{ herb: 'dang_shen', amount: 12 }, { herb: 'bai_zhu', amount: 9 }, { herb: 'fu_ling', amount: 9 }, { herb: 'zhi_gan_cao', amount: 6 }] });
  check('save a draft', draft.status === 201 && draft.body.status === 'draft' && draft.body.items.length === 4 && draft.body.prescribed_by === Cx.doctor.id);
  const ed = await call('PUT', `/api/herbal/formulas/${draft.body.id}`, D, { days: 5, items: [{ herb: 'dang_shen', amount: 12 }, { herb: 'bai_zhu', amount: 9 }, { herb: 'fu_ling', amount: 9 }, { herb: 'zhi_gan_cao', amount: 6 }, { herb: ph.body.ref, amount: 15 }] });
  check('edit a draft (practice herb added)', ed.status === 200 && ed.body.days === 5 && ed.body.items.length === 5);
  check('a draft has no label', (await call('GET', `/api/herbal/formulas/${draft.body.id}/label.pdf`, D)).status === 409);
  check('a draft cannot be dispensed', (await call('POST', `/api/herbal/formulas/${draft.body.id}/dispense`, D)).status === 409);
  const fin = await call('PUT', `/api/herbal/formulas/${draft.body.id}`, D, { finalise: true });
  check('finalise', fin.status === 200 && fin.body.status === 'final' && fin.body.finalised_at);
  check('a final formula cannot be edited', (await call('PUT', `/api/herbal/formulas/${draft.body.id}`, D, { days: 9 })).status === 409);

  // ── Stock ──────────────────────────────────────────────────────────────────────
  const mkItem = async (name, unit, qty) => (await pool.query(
    `INSERT INTO ${S}.inventory_items (item_number, name, unit_of_measure, item_type, unit_cost, quantity_on_hand) VALUES ($1,$2,$3,'medication',0.05,$4) RETURNING id`,
    [`HB-${crypto.randomBytes(3).toString('hex').toUpperCase()}`, name, unit, qty])).rows[0].id;
  const dangShen = await mkItem('Dang Shen raw', 'g', 1000);
  const baiZhuKg = await mkItem('Bai Zhu raw', 'kg', 2);
  const fuLing = await mkItem('Fu Ling raw', 'g', 20);
  const tablets = await mkItem('Tablets', 'pack', 10);
  const items = await call('GET', '/api/herbal/stock-items', D);
  check('stock items in g, kg, ml or l are offered', items.body.some((i) => i.id === baiZhuKg) && !items.body.some((i) => i.id === tablets));
  check('a stock item counted in packs cannot be linked', (await call('PUT', '/api/herbal/stock-links', D, { herb_ref: 'dang_shen', stock_kind: 'raw', inventory_item_id: tablets })).status === 400);
  check('a liquid cannot be linked to grams', (await call('PUT', '/api/herbal/stock-links', D, { herb_ref: 'dang_shen', stock_kind: 'liquid', inventory_item_id: dangShen })).status === 400);
  for (const [ref, id] of [['dang_shen', dangShen], ['bai_zhu', baiZhuKg], ['fu_ling', fuLing]]) await call('PUT', '/api/herbal/stock-links', D, { herb_ref: ref, stock_kind: 'raw', inventory_item_id: id });
  check('links listed', (await call('GET', '/api/herbal/stock-links', D)).body.length === 3);
  const shortRes = await call('POST', `/api/herbal/formulas/${draft.body.id}/dispense`, D);
  check(`not enough Fu Ling: dispensing refused and nothing deducted (${shortRes.status})`, shortRes.status === 409 && /Fu Ling/.test(shortRes.body.error)
    && Number((await pool.query(`SELECT quantity_on_hand q FROM ${S}.inventory_items WHERE id = $1`, [dangShen])).rows[0].q) === 1000);
  await pool.query(`UPDATE ${S}.inventory_items SET quantity_on_hand = 500 WHERE id = $1`, [fuLing]);
  const disp = await call('POST', `/api/herbal/formulas/${draft.body.id}/dispense`, D);
  check(`dispense (${disp.status})`, disp.status === 200 && disp.body.formula.status === 'dispensed');
  const q = async (id) => Number((await pool.query(`SELECT quantity_on_hand q FROM ${S}.inventory_items WHERE id = $1`, [id])).rows[0].q);
  check('12 g × 5 days deducted from Dang Shen', (await q(dangShen)) === 940);
  check('9 g × 5 days deducted from Bai Zhu stocked in kg (2 kg → 1.955 kg)', (await q(baiZhuKg)) === 1.955);
  check('unstocked herbs are listed, not deducted', disp.body.notStocked.some((n) => n.ref === 'zhi_gan_cao' && n.qty === 30));
  const mv = await pool.query(`SELECT * FROM ${S}.inventory_stock_movements WHERE reference_type = 'patient' AND reference_id = $1`, [P]);
  check('stock movements recorded against the patient', mv.rows.length === 3 && mv.rows.every((m) => m.movement_type === 'issue' && Number(m.quantity) < 0));
  check('cannot dispense twice', (await call('POST', `/api/herbal/formulas/${draft.body.id}/dispense`, D)).status === 409);

  // ── Label, templates, void ─────────────────────────────────────────────────────
  const lbl = await call('GET', `/api/herbal/formulas/${draft.body.id}/label.pdf`, D);
  check('label PDF', lbl.status === 200 && lbl.headers.get('content-type') === 'application/pdf' && lbl.raw.slice(0, 5).toString() === '%PDF-');
  const own = await call('POST', '/api/herbal/templates', D, { name: 'Clinic qi tonic', form: 'decoction', items: [{ herb: 'huang_qi', amount: 15 }, { herb: 'dang_shen', amount: 12 }] });
  check('save a practice formula', own.status === 201 && own.body.items.length === 2);
  check('practice formulas listed first', (await call('GET', '/api/herbal/templates', D)).body[0].id === own.body.id);
  check('remove a practice formula', (await call('DELETE', `/api/herbal/templates/${own.body.id}`, D)).status === 200);
  const v = await call('POST', `/api/herbal/formulas/${draft.body.id}/void`, D, { reason: 'Wrong patient' });
  check('void a formula', v.status === 200 && v.body.status === 'voided' && v.body.void_reason === 'Wrong patient');
  check('voided hidden; kept with ?all=1', (await call('GET', `/api/herbal/patients/${P}`, D)).body.every((f) => f.id !== draft.body.id)
    && (await call('GET', `/api/herbal/patients/${P}?all=1`, D)).body.some((f) => f.id === draft.body.id));
  const ack = await call('POST', `/api/herbal/patients/${P}`, D, { name: 'Acknowledged', form: 'decoction', days: 3, finalise: true, acknowledge: true, items: [{ herb: 'gan_cao', amount: 6 }, { herb: 'hai_zao', amount: 9 }] });
  check('finalising with acknowledgement keeps the warnings on the record', ack.status === 201 && ack.body.status === 'final' && ack.body.warnings.some((w) => w.code === 'incompatible'));
  check('archive the practice herb', (await call('DELETE', `/api/herbal/herbs/${ph.body.id}`, D)).status === 200);
  check('the formula keeps the archived herb name', (await call('GET', `/api/herbal/patients/${P}?all=1`, D)).body.some((f) => f.items.some((i) => i.name === 'Bai Hua She She Cao')));

  report();
})().catch(report);
