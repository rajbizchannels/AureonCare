// Choosing a new specialty when one was already applied — "add to what I have" or "replace
// what the earlier specialty added" — and applying packs in the practice's language.
//
// What matters:
//   * ADD keeps everything, and the practice's specialties become the union
//   * REPLACE never deletes: it deactivates what earlier packs created and the new one does
//     not include, takes over what both include, and never touches what the practice
//     created or edited — nor a category something active still uses
//   * preview shows the counts for both choices and writes nothing
//   * replacing back reactivates the earlier rows instead of duplicating them
//   * a pack applied in German is written in German, keeps its English key (source_key), and
//     re-applying it in English finds the same rows rather than creating new ones
//   * the translation checker rejects keys the English pack does not have
//
// Run: npm run test:pack-replace

const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
const results = [];
const check = (name, cond) => results.push([name, !!cond]);

process.env.PORT = process.env.TEST_PORT || '4912';
process.env.NODE_ENV = 'development';
process.env.AC_COOKIE_INSECURE = 'true';
process.env.AC_RL_TEST_BYPASS = '1';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || crypto.randomBytes(48).toString('base64');
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const i18n = require(path.join(BACKEND, 'utils/packTranslations.js'));

require(path.join(BACKEND, 'server.js'));

const api = async (method, url, body, headers = {}) => {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, body: json };
};
const sum = (res) => (res && res.body && res.body.summary) || {};
const PW = 'A-Strong-Passphrase!23';
const auth = (t) => ({ Authorization: `Bearer ${t}` });

const tenantSql = (schema) => async (text, params) => {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SET LOCAL search_path TO ${schema}, public, control`);
    const out = await c.query(text, params);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { c.release(); }
};

const DERM = require(path.join(BACKEND, 'data/specialty-packs/dermatology.v1.json'));

(async () => {
  for (let i = 0; i < 40; i++) {
    try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); }
  }
  console.log('\nSpecialty packs: add or replace, and translation\n');
  const RUN = crypto.randomBytes(4).toString('hex');

  // ── the translation layer, without a database ──────────────────────────────
  {
    const def = {
      label: 'X', terminology: { provider: 'Dermatologist' },
      serviceCategories: [{ name: 'Consultations' }],
      offerings: [{ name: 'Patch Testing', categoryName: 'Consultations', description: 'Untranslated prose' }],
      formTemplates: [{ slug: 'dermatology-intake', name: 'Dermatology Intake', fields: [
        { id: 'changing', type: 'checkboxes', label: 'Has it changed?', options: ['Grown', 'Not in any overlay'] },
      ] }],
    };
    const loc = i18n.localizeDefinition(def, ['dermatology'], 'de');
    const o = loc.definition.offerings[0];
    check('an offering is translated', o.name !== 'Patch Testing' && o.sourceKey === 'Patch Testing');
    check('its category label is translated, its category key is not',
      o.categoryName === 'Consultations' && o.categoryLabel !== 'Consultations');
    check('a string the overlay lacks falls back to English', o.description === 'Untranslated prose');
    const f = loc.definition.formTemplates[0].fields[0];
    check('a form field label is translated', f.label !== 'Has it changed?');
    check('an option is translated; a missing one stays English',
      f.options[0] !== 'Grown' && f.options[1] === 'Not in any overlay');
    check('the field carries its label in the other languages, English included',
      f.translations && f.translations.en === 'Has it changed?' && f.translations.fr && f.translations.ar);
    check('the form is marked as written in German', loc.definition.formTemplates[0].languages[0] === 'de');
    check('terminology exists for every UI language',
      ['en', 'de', 'fr', 'es', 'ar'].every((l) => loc.terminologyByLanguage[l] && loc.terminologyByLanguage[l].provider)
      && loc.terminologyByLanguage.en.provider === 'Dermatologist'
      && loc.terminologyByLanguage.de.provider !== 'Dermatologist');
    check('coverage is counted', loc.total > 0 && loc.translated > 0 && loc.translated < loc.total);
    check('English is returned untouched', i18n.localizeDefinition(def, ['dermatology'], 'en').definition.offerings[0].name === 'Patch Testing');
    check('an unsupported language means English', i18n.localizeDefinition(def, ['dermatology'], 'xx').language === 'en');
  }

  // ── the checker ─────────────────────────────────────────────────────────────
  {
    const shipped = i18n.checkTranslations();
    check(`the shipped overlays have no errors (got ${shipped.errors})`, shipped.errors === 0);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'packi18n-'));
    fs.mkdirSync(path.join(tmp, 'de'));
    fs.writeFileSync(path.join(tmp, 'de', 'dermatology.json'), JSON.stringify({
      code: 'dermatology', language: 'de',
      label: 'Dermatologie',
      offerings: { 'Not An Offering': { name: 'Gibt es nicht' } },
      formTemplates: { 'dermatology-intake': { fields: { changing: { options: { Grown: 'Gewachsen', Shrunk: 'Geschrumpft' } } } } },
    }));
    fs.writeFileSync(path.join(tmp, 'de', 'nonexistent_pack.json'), '{}');
    fs.mkdirSync(path.join(tmp, 'it'));
    const r = i18n.checkTranslations({ i18nDir: tmp });
    const derm = r.packs.find((p) => p.language === 'de' && p.code === 'dermatology');
    check('the checker fails on an item the English pack does not have',
      derm.unknown.some((k) => k.includes('Not An Offering')));
    check('...and on an option the field does not have', derm.unknown.some((k) => k.includes('Shrunk')));
    check('...and counts what is translated', derm.translated === 2);
    check('...and reports what is missing', derm.missing.length > 10);
    check('...and on an overlay for a pack that does not exist', r.stray.some((s) => s.includes('nonexistent_pack')));
    check('...and on an unsupported language', r.stray.some((s) => s.startsWith('it/')));
    check('...so the run has errors', r.errors >= 4);
    const lost = i18n.checkTranslations({ i18nDir: (() => {
      const d = fs.mkdtempSync(path.join(os.tmpdir(), 'packi18n-'));
      fs.mkdirSync(path.join(d, 'fr'));
      fs.writeFileSync(path.join(d, 'fr', 'psychiatry.json'), JSON.stringify({
        formTemplates: { 'phq9-depression-screening': { name: 'Questionnaire sur la dépression' } },
      }));
      return d;
    })() });
    check('the checker fails when a code such as PHQ-9 is lost in translation',
      lost.packs.find((p) => p.language === 'fr' && p.code === 'psychiatry').invalid.length === 1);
  }

  // ── practices ──────────────────────────────────────────────────────────────
  const mkPractice = async (label) => {
    const { practiceId, tenant } = await provisionTenant(pool, {
      name: `Replace ${label} ${RUN}`, planId: 2, country: 'GB', timezone: 'Europe/London',
    });
    const email = `admin_${label}_${RUN}@rep-${RUN}.example`;
    const { rows } = await pool.query(
      `INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
       VALUES (gen_random_uuid(),$1,'Admin','R','admin','active',$2,$3,NOW()) RETURNING id`,
      [email, await bcrypt.hash(PW, 12), practiceId]
    );
    const login = await api('POST', '/api/auth/login', { email, password: PW });
    return { practiceId, schema: tenant.schema_name, sql: tenantSql(tenant.schema_name), id: rows[0].id, token: login.body && login.body.token };
  };
  const apply = (P, body) => api('POST', '/api/practice-setup/apply',
    { mode: 'seed', acknowledgeUnreviewed: true, language: 'en', ...body }, auth(P.token));
  const preview = (P, body) => api('POST', '/api/practice-setup/preview', { language: 'en', ...body }, auth(P.token));
  const setupOf = async (P) => (await pool.query('SELECT setup FROM public.practices WHERE id = $1', [P.practiceId])).rows[0].setup || {};
  const counts = async (P, table) => (await P.sql(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE is_active)::int AS active FROM ${table}`)).rows[0];

  const ADD = await mkPractice('add');
  const REP = await mkPractice('rep');
  const LANG = await mkPractice('lang');
  check('admins can sign in', Boolean(ADD.token && REP.token && LANG.token));

  // ── ADD: dermatology, then psychiatry on top ───────────────────────────────
  {
    const first = await apply(ADD, { specialtyCodes: ['dermatology'] });
    check(`dermatology applies (got ${first.status})`, first.status === 200 && sum(first).created > 20);
    const before = await counts(ADD, 'healthcare_offerings');

    const pAdd = await preview(ADD, { specialtyCodes: ['psychiatry'], strategy: 'add' });
    check('preview "add" deactivates nothing', pAdd.status === 200 && sum(pAdd).deactivated === 0);
    check('preview "add" says the specialties become dermatology + psychiatry',
      JSON.stringify(pAdd.body.specialtyCodesAfter) === JSON.stringify(['dermatology', 'psychiatry']));

    const added = await apply(ADD, { specialtyCodes: ['psychiatry'], strategy: 'add' });
    check(`"add" applies (got ${added.status})`, added.status === 200 && sum(added).created > 10);
    check('"add" deactivates nothing', sum(added).deactivated === 0);
    const after = await counts(ADD, 'healthcare_offerings');
    check('every dermatology offering is still active',
      (await ADD.sql(`SELECT bool_and(is_active) AS all FROM healthcare_offerings WHERE source_pack = 'dermatology'`)).rows[0].all === true
      && after.active > before.active);
    check('the practice now has both specialties',
      JSON.stringify((await setupOf(ADD)).specialtyCodes) === JSON.stringify(['dermatology', 'psychiatry']));
    check('the apply response reports the union', JSON.stringify(added.body.specialtyCodes) === JSON.stringify(['dermatology', 'psychiatry']));
    const t = (await setupOf(ADD)).terminology || {};
    check('"add" merges terminology (psychiatry adds "appointment")', t.appointment === 'Session' && t.provider === 'Psychiatrist');
    check('an unknown strategy is refused',
      (await preview(ADD, { specialtyCodes: ['psychiatry'], strategy: 'merge' })).status === 400);
  }

  // ── REPLACE: dermatology, then general surgery instead ─────────────────────
  {
    const first = await apply(REP, { specialtyCodes: ['dermatology'] });
    check('dermatology applies to the second practice', first.status === 200);

    // The practice edits one pack offering, and creates one of its own in a pack category.
    const edited = await REP.sql(`SELECT id FROM healthcare_offerings WHERE source_key = 'Acne Review'`);
    const ed = await api('PUT', `/api/offerings/${edited.rows[0].id}`, { duration_minutes: 35 }, auth(REP.token));
    check('the practice edits "Acne Review" through the API', ed.status === 200);
    const cat = await REP.sql(`SELECT id FROM service_categories WHERE source_key = 'Allergy Testing'`);
    await REP.sql(
      `INSERT INTO healthcare_offerings (name, category_id, is_active) VALUES ($1, $2, true)`,
      [`Our Own Allergy Clinic ${RUN}`, cat.rows[0].id]);
    await REP.sql(`INSERT INTO appointment_types (name, duration_minutes, is_active) VALUES ($1, 20, true)`, [`Our Own Slot ${RUN}`]);

    const totalsBefore = {};
    for (const t of ['healthcare_offerings', 'service_categories', 'appointment_types', 'form_templates', 'inventory_categories']) {
      totalsBefore[t] = await counts(REP, t);
    }

    const pAdd = await preview(REP, { specialtyCodes: ['general_surgery'], strategy: 'add' });
    const pRep = await preview(REP, { specialtyCodes: ['general_surgery'], strategy: 'replace' });
    check('both previews succeed', pAdd.status === 200 && pRep.status === 200);
    check('preview "add" deactivates nothing and leaves shared rows to dermatology',
      sum(pAdd).deactivated === 0 && sum(pAdd).handedOver === 0 && sum(pAdd).conflicts > 0);
    check(`preview "replace" deactivates the dermatology-only rows (${sum(pRep).deactivated})`, sum(pRep).deactivated >= 10);
    check(`preview "replace" takes over the rows both packs include (${sum(pRep).handedOver})`, sum(pRep).handedOver >= 3);
    check('preview "replace" names the specialties afterwards', JSON.stringify(pRep.body.specialtyCodesAfter) === JSON.stringify(['general_surgery']));
    {
      const after = await counts(REP, 'healthcare_offerings');
      check('PREVIEW WROTE NOTHING', after.active === totalsBefore.healthcare_offerings.active);
    }
    const deactKeys = (pRep.body.deactivates || []).map((d) => `${d.section}:${d.key}`);
    check('the edited offering is not offered for deactivation', !deactKeys.some((k) => k.includes('Acne Review')));
    check('the practice\'s own offering is not either', !deactKeys.some((k) => k.includes('Our Own')));
    check('a category an active offering still uses is kept',
      (pRep.body.keptInUse || []).some((k) => k.section === 'serviceCategories' && k.key === 'Allergy Testing'));

    const rep = await apply(REP, { specialtyCodes: ['general_surgery'], strategy: 'replace' });
    check(`"replace" applies (got ${rep.status})`, rep.status === 200);
    check('...with the counts the preview promised',
      sum(rep).deactivated === sum(pRep).deactivated && sum(rep).handedOver === sum(pRep).handedOver
      && sum(rep).created === sum(pRep).created);

    for (const t of Object.keys(totalsBefore)) {
      const now = await counts(REP, t);
      check(`NOTHING WAS DELETED from ${t}`, now.total >= totalsBefore[t].total);
    }
    const q = async (sql, p) => (await REP.sql(sql, p)).rows;
    check('a dermatology-only offering is now inactive',
      (await q(`SELECT is_active FROM healthcare_offerings WHERE source_key = 'Patch Testing'`))[0].is_active === false);
    check('the dermatology intake form is inactive, not deleted',
      (await q(`SELECT is_active FROM form_templates WHERE slug = 'dermatology-intake'`))[0].is_active === false);
    check('dermatology supply categories are inactive',
      (await q(`SELECT bool_or(is_active) AS any FROM inventory_categories WHERE code LIKE 'derm_%'`))[0].any === false);
    check('THE EDITED OFFERING IS UNTOUCHED',
      (await q(`SELECT is_active, duration_minutes, source_pack FROM healthcare_offerings WHERE source_key = 'Acne Review'`))
        .every((r) => r.is_active === true && Number(r.duration_minutes) === 35 && r.source_pack === 'dermatology'));
    check('THE PRACTICE\'S OWN ROWS ARE UNTOUCHED',
      (await q(`SELECT is_active FROM healthcare_offerings WHERE name = $1`, [`Our Own Allergy Clinic ${RUN}`]))[0].is_active === true
      && (await q(`SELECT is_active FROM appointment_types WHERE name = $1`, [`Our Own Slot ${RUN}`]))[0].is_active === true);
    check('the category still in use stays active',
      (await q(`SELECT is_active FROM service_categories WHERE source_key = 'Allergy Testing'`))[0].is_active === true);
    check('a shared row now belongs to the new pack and stays active',
      (await q(`SELECT source_pack, is_active FROM appointment_types WHERE source_key = 'New Patient Consultation'`))
        .every((r) => r.source_pack === 'general_surgery' && r.is_active));
    check('general surgery rows were created',
      (await q(`SELECT count(*)::int AS n FROM healthcare_offerings WHERE source_pack = 'general_surgery' AND is_active`))[0].n > 5);
    const s = await setupOf(REP);
    check('specialtyCodes is the new specialty only', JSON.stringify(s.specialtyCodes) === JSON.stringify(['general_surgery']));
    check('terminology is replaced, not merged',
      s.terminology && s.terminology.provider !== 'Dermatologist' && !Object.values(s.terminology).includes('Dermatologists'));
    check('the audit trail records the strategy',
      (s.appliedPacks || []).some((p) => p.code === 'general_surgery' && p.strategy === 'replace'));

    // Replace back: the earlier rows come back rather than being created twice.
    const back = await apply(REP, { specialtyCodes: ['dermatology'], strategy: 'replace' });
    check(`replacing back succeeds (got ${back.status})`, back.status === 200);
    check(`...reactivating dermatology rows (${sum(back).reactivated}) instead of duplicating them (${sum(back).created})`,
      sum(back).reactivated >= 10 && sum(back).created === 0);
    check('...and the dermatology form is active again',
      (await q(`SELECT is_active FROM form_templates WHERE slug = 'dermatology-intake'`))[0].is_active === true);
    check('...and general surgery\'s own rows are retired in turn',
      (await q(`SELECT count(*)::int AS n FROM healthcare_offerings WHERE source_pack = 'general_surgery' AND is_active`))[0].n === 0);
    check('...with exactly one "Patch Testing" row',
      (await q(`SELECT count(*)::int AS n FROM healthcare_offerings WHERE source_key = 'Patch Testing'`))[0].n === 1);
  }

  // ── LANGUAGE: dentistry in German, then English ────────────────────────────
  {
    const st = await api('PUT', '/api/practice-setup/state', { language: 'de' }, auth(LANG.token));
    check('the practice language can be set', st.status === 200);
    check('an unsupported language is refused',
      (await api('PUT', '/api/practice-setup/state', { language: 'tlh' }, auth(LANG.token))).status === 400);
    const state = await api('GET', '/api/practice-setup/state', undefined, auth(LANG.token));
    check('the state reports it', state.body && state.body.language === 'de');

    const specs = await api('GET', '/api/practice-setup/specialties', undefined, auth(LANG.token));
    const derm = (specs.body || []).find((x) => x.code === 'dermatology');
    check('the wizard lists the pack in German', derm && derm.packLabel === 'Dermatologie' && derm.displayName === 'Dermatologie');
    check('...with its description translated', derm && derm.packDescription && derm.packDescription !== DERM.description);
    const specsFr = await api('GET', '/api/practice-setup/specialties?lang=fr', undefined, auth(LANG.token));
    check('...or in another language on request', ((specsFr.body || []).find((x) => x.code === 'dermatology') || {}).packDescription !== derm.packDescription);

    const pv = await api('POST', '/api/practice-setup/preview', { specialtyCodes: ['dentistry'] }, auth(LANG.token));
    check('a preview uses the practice language', pv.body && pv.body.language === 'de' && pv.body.translation.language === 'de');
    check('...and reports full coverage for dentistry', pv.body.translation.translated === pv.body.translation.total);

    const de = await api('POST', '/api/practice-setup/apply',
      { specialtyCodes: ['dentistry'], mode: 'seed', acknowledgeUnreviewed: true }, auth(LANG.token));
    check(`dentistry applies in German (got ${de.status})`, de.status === 200 && sum(de).created > 30);
    const q = async (sql, p) => (await LANG.sql(sql, p)).rows;
    const scale = await q(`SELECT name, source_key FROM healthcare_offerings WHERE source_key = 'Adult Prophylaxis'`);
    check('an offering is stored in German with its English key',
      scale.length === 1 && scale[0].name === 'Professionelle Zahnreinigung, Erwachsene');
    const cat = await q(`SELECT c.name FROM healthcare_offerings o JOIN service_categories c ON c.id = o.category_id
                          WHERE o.source_key = 'Adult Prophylaxis'`);
    check('...in its German category', cat.length === 1 && cat[0].name === 'Prophylaxe');
    const form = await q(`SELECT name, fields, languages FROM form_templates WHERE slug = 'dental-intake'`);
    const pain = form[0] && form[0].fields.find((f) => f.id === 'pain_now');
    check('a form is stored in German', form[0] && form[0].name === 'Zahnärztliche Aufnahme' && form[0].languages[0] === 'de');
    check('...its fields too, with the English label kept for English readers',
      pain && pain.label === 'Haben Sie im Moment Schmerzen?' && pain.translations.en === 'Are you in pain at the moment?'
      && pain.options.includes('Mäßig'));
    const setup = await setupOf(LANG);
    check('terminology is stored per UI language',
      setup.terminologyByLanguage && setup.terminologyByLanguage.en.provider === 'Dentist'
      && setup.terminologyByLanguage.de.provider === 'Zahnarzt/Zahnärztin'
      && setup.terminologyByLanguage.ar.provider === 'طبيب أسنان');
    check('codes are untouched by translation',
      (await q(`SELECT cpt_codes FROM healthcare_offerings WHERE source_key = 'Adult Prophylaxis'`))[0].cpt_codes.includes('D1110'));

    const en = await api('POST', '/api/practice-setup/apply',
      { specialtyCodes: ['dentistry'], mode: 'upgrade', acknowledgeUnreviewed: true, language: 'en' }, auth(LANG.token));
    check(`re-applying in English finds the same rows (created ${sum(en).created})`, en.status === 200 && sum(en).created === 0);
    check('...and renames them to English', (await q(`SELECT name FROM healthcare_offerings WHERE source_key = 'Adult Prophylaxis'`))
      .map((r) => r.name).join() === 'Adult Prophylaxis');
    check('...without duplicating any',
      (await q(`SELECT count(*)::int AS n FROM healthcare_offerings WHERE source_pack = 'dentistry'`))[0].n
      === (await q(`SELECT count(DISTINCT source_key)::int AS n FROM healthcare_offerings WHERE source_pack = 'dentistry'`))[0].n);
    const term = await api('PUT', '/api/practice-setup/terminology', { terminology: { provider: 'Clinician' } }, auth(LANG.token));
    check('an administrator\'s own terminology replaces the per-language map',
      term.status === 200 && !(await setupOf(LANG)).terminologyByLanguage);
  }

  // ── Report ─────────────────────────────────────────────────────────────────
  let pass = 0;
  for (const [name, ok] of results) {
    console.log(`  ${ok ? 'ok ' : 'FAIL'}  ${name}`);
    if (ok) pass++;
  }
  console.log(`\n${pass}/${results.length} checks passed.`);
  await pool.end();
  process.exit(pass === results.length ? 0 : 1);
})().catch(async (err) => {
  console.error('harness error:', err);
  await pool.end().catch(() => {});
  process.exit(1);
});
