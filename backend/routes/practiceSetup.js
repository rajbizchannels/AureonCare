// The specialty configuration wizard.
//
// Thin on purpose: every decision lives in services/specialtyPack.js and
// utils/specialtyPackSchema.js, so the same rules hold whether a pack is applied from the
// wizard, a script or a test. This file is routing, authorisation and shape.
//
// Two things worth knowing before reading on:
//
//  * Per-practice state is in public.practices.setup, NOT organization_settings — that
//    table holds a single row shared by every tenant (see migration 085).
//  * Applying a pack is an authenticated admin action, never part of provisioning, so it
//    is attributable in audit_logs and so a tenant is usable before anyone configures it.

const express = require('express');
const router = express.Router();
const { authenticate, authorize } = require('../middleware/auth');
const { enforceActiveBilling } = require('../middleware/planEnforcement');
const packs = require('../services/specialtyPack');
const i18n = require('../utils/packTranslations');

router.use(authenticate);
router.use(enforceActiveBilling);

const STEPS = ['profile', 'specialty', 'services', 'providers', 'forms', 'review'];

const db_ = (req) => req.db || req.app.locals.pool;
const practiceId_ = (req) => req.tenant && req.tenant.practiceId;

function fail(res, err, what) {
  if (err && err.status) {
    const body = { error: err.code || 'Error', message: err.message };
    for (const k of ['blockers', 'errors', 'reviewStatus', 'clashes']) {
      if (err[k] !== undefined) body[k] = err[k];
    }
    return res.status(err.status).json(body);
  }
  console.error(`Error ${what}:`, err);
  return res.status(500).json({
    error: `Failed ${what}`, code: err && err.code,
    detail: (err && (err.detail || err.message)) || undefined,
  });
}

async function withTx(db, fn) {
  await db.query('BEGIN');
  try {
    const out = await fn();
    await db.query('COMMIT');
    return out;
  } catch (err) {
    await db.query('ROLLBACK').catch(() => {});
    throw err;
  }
}

/** The practice row carrying the setup blob. */
async function getPractice(db, practiceId) {
  if (!practiceId) {
    throw packs.packError(409, 'NoTenant',
      'This account is not bound to a practice, so there is nothing to configure.');
  }
  const { rows } = await db.query(
    `SELECT id, name, country, timezone, plan_tier, setup FROM public.practices WHERE id = $1`,
    [practiceId]
  );
  if (!rows.length) throw packs.packError(404, 'PracticeNotFound', 'Practice not found');
  return rows[0];
}

// ─── state ───────────────────────────────────────────────────────────────────────────

// GET /api/practice-setup/state
// Read by every authenticated client, because the shell needs hiddenModules and
// terminology on load — not only by the wizard.
// Practice options (setup.practiceOptions): which optional parts of the patient chart the practice
// uses. Until an admin sets one, it follows what the practice already does:
//   memberships: it has at least one membership plan
//   part2:       its Business Associate Agreement says it runs a 42 CFR Part 2 programme
//   insurance:   on (a self-pay or private practice switches it off)
const OPTION_KEYS = ['memberships', 'part2', 'insurance'];
async function practiceOptions(req, setup) {
  const set = (setup && setup.practiceOptions) || {};
  const out = {};
  const db = db_(req);
  for (const k of OPTION_KEYS) if (typeof set[k] === 'boolean') out[k] = set[k];
  if (out.memberships === undefined) {
    try { const { rows } = await db.query('SELECT 1 FROM membership_plans LIMIT 1'); out.memberships = rows.length > 0; } catch { out.memberships = false; }
  }
  if (out.part2 === undefined) {
    try {
      const { rows: [b] } = await req.app.locals.pool.query(
        'SELECT part2_program FROM public.baa_acceptances WHERE practice_id::text = $1::text ORDER BY accepted_at DESC LIMIT 1', [practiceId_(req)]);
      out.part2 = !!(b && b.part2_program);
    } catch { out.part2 = false; }
  }
  if (out.insurance === undefined) out.insurance = true;
  return out;
}

router.get('/state', async (req, res) => {
  try {
    const practice = await getPractice(db_(req), practiceId_(req));
    const setup = practice.setup || {};
    res.json({
      practice: {
        id: practice.id, name: practice.name,
        country: practice.country, timezone: practice.timezone, planTier: practice.plan_tier,
      },
      onboarding: setup.onboarding || { startedAt: null, completedAt: null, currentStep: null, skipped: false },
      specialtyCodes: setup.specialtyCodes || [],
      hiddenModules: setup.hiddenModules || [],
      terminology: setup.terminology || {},
      favouriteCodes: setup.favouriteCodes || {},
      specialtySettings: setup.specialtySettings || {},
      visibleReports: setup.visibleReports || null,
      appliedPacks: setup.appliedPacks || [],
      // The language the practice's catalogue (services, forms …) is written in, and the
      // specialty terminology per UI language — the shell picks the user's own.
      language: setup.language || null,
      terminologyByLanguage: setup.terminologyByLanguage || null,
      // An admin can always re-show what a pack hid. The pack sets defaults, not limits.
      pinnedModules: setup.pinnedModules || [],
      practiceOptions: await practiceOptions(req, setup),
      steps: STEPS,
    });
  } catch (err) { fail(res, err, 'to read setup state'); }
});

// PUT /api/practice-setup/state — per-step save, so the wizard is resumable.
router.put('/state', authorize('admin'), async (req, res) => {
  const { currentStep, specialtyCodes, completed, skipped, language } = req.body || {};
  if (language !== undefined && language !== null && !i18n.normaliseLanguage(language)) {
    return res.status(400).json({ error: `language must be one of: ${i18n.SUPPORTED_LANGUAGES.join(', ')}` });
  }
  if (currentStep && !STEPS.includes(currentStep)) {
    return res.status(400).json({ error: `currentStep must be one of: ${STEPS.join(', ')}` });
  }
  if (specialtyCodes !== undefined && !Array.isArray(specialtyCodes)) {
    return res.status(400).json({ error: 'specialtyCodes must be an array' });
  }
  try {
    const db = db_(req);
    const practiceId = practiceId_(req);
    await getPractice(db, practiceId);

    const onboarding = {};
    if (currentStep) onboarding.currentStep = currentStep;
    if (completed === true) onboarding.completedAt = new Date().toISOString();
    if (skipped === true) onboarding.skipped = true;
    if (skipped === false) onboarding.skipped = false;

    const { rows } = await db.query(
      `UPDATE public.practices
          SET setup = COALESCE(setup, '{}'::jsonb)
                      || jsonb_build_object(
                           'onboarding',
                           COALESCE(setup -> 'onboarding', '{}'::jsonb)
                             || jsonb_build_object('startedAt',
                                  COALESCE(setup -> 'onboarding' -> 'startedAt', to_jsonb(now()::text)))
                             || $2::jsonb
                         )
                      || CASE WHEN $3::jsonb IS NULL THEN '{}'::jsonb
                              ELSE jsonb_build_object('specialtyCodes', $3::jsonb) END
                      || CASE WHEN $4::text IS NULL THEN '{}'::jsonb
                              ELSE jsonb_build_object('language', $4::text) END,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING setup`,
      [practiceId, JSON.stringify(onboarding),
       specialtyCodes === undefined ? null : JSON.stringify(specialtyCodes),
       language ? i18n.normaliseLanguage(language) : null]
    );
    res.json(rows[0].setup);
  } catch (err) { fail(res, err, 'to save setup state'); }
});

// ─── catalogue ───────────────────────────────────────────────────────────────────────

// GET /api/practice-setup/specialties — the taxonomy, with the pack (if any) per entry.
router.get('/specialties', async (req, res) => {
  try {
    const lang = await contentLanguage(db_(req), req, req.query.lang);
    const { rows } = await db_(req).query(
      `SELECT s.code, s.name, s.parent_code, s.sort_order,
              p.version AS pack_version, p.label AS pack_label,
              p.definition ->> 'description' AS pack_description,
              p.clinical_review_status, p.code AS pack_code
         FROM public.specialties s
         LEFT JOIN LATERAL (
           -- Its own pack, else its parent specialty's (a sub-specialty starts from that).
           SELECT code, version, label, clinical_review_status, definition
             FROM public.specialty_packs
            WHERE (code = s.code OR code = s.parent_code) AND is_active = true
            ORDER BY (code = s.code) DESC, version DESC LIMIT 1
         ) p ON true
        WHERE s.is_active = true
        ORDER BY s.sort_order, s.name`
    );
    const overlayText = (r, field, english) => {
      const o = r.pack_code ? i18n.loadOverlay(r.pack_code, lang) : null;
      return (o && o.get(JSON.stringify([field]))) || english;
    };
    res.json(rows.map((r) => ({
      code: r.code, name: r.name, parentCode: r.parent_code,
      // The specialty in the practice's language, where its pack has a translation.
      displayName: r.pack_code === r.code ? overlayText(r, 'label', r.name) : r.name,
      hasPack: r.pack_version !== null,
      packVersion: r.pack_version,
      packLabel: r.pack_version !== null ? overlayText(r, 'label', r.pack_label) : null,
      packDescription: r.pack_version !== null ? overlayText(r, 'description', r.pack_description) : null,
      language: lang,
      clinicalReviewStatus: r.clinical_review_status,
      packFromParent: r.pack_code !== null && r.pack_code !== r.code ? r.pack_code : null,
    })));
  } catch (err) { fail(res, err, 'to list specialties'); }
});

// GET /api/practice-setup/packs
router.get('/packs', async (req, res) => {
  try {
    res.json(await packs.listPacks(db_(req)));
  } catch (err) { fail(res, err, 'to list specialty packs'); }
});

// GET /api/practice-setup/footprint?code=dentistry
// What a pack put in this tenant, and what has since been edited.
router.get('/footprint', authorize('admin'), async (req, res) => {
  const { code } = req.query;
  if (!code) return res.status(400).json({ error: 'code is required' });
  try {
    res.json({ code, rows: await packs.packFootprint(db_(req), code) });
  } catch (err) { fail(res, err, 'to read pack footprint'); }
});

// ─── preview and apply ───────────────────────────────────────────────────────────────

/**
 * The language a practice's pack content is written in: what the request asks for, else
 * the practice's own (setup.language, set by the wizard), else the administrator's UI
 * language, else English. Strings an overlay lacks fall back to English one by one.
 */
async function contentLanguage(db, req, asked) {
  const direct = i18n.normaliseLanguage(asked);
  if (direct) return direct;
  const practiceId = practiceId_(req);
  if (practiceId) {
    const { rows } = await db.query(`SELECT setup ->> 'language' AS language FROM public.practices WHERE id = $1`, [practiceId]);
    const fromPractice = rows[0] && i18n.normaliseLanguage(rows[0].language);
    if (fromPractice) return fromPractice;
  }
  if (req.user && req.user.id) {
    const { rows } = await db.query('SELECT language FROM public.users WHERE id = $1', [req.user.id]).catch(() => ({ rows: [] }));
    const fromUser = rows[0] && i18n.normaliseLanguage(rows[0].language);
    if (fromUser) return fromUser;
  }
  return 'en';
}

/** Resolve the requested pack(s) into one definition, merging for multi-specialty. */
async function resolve(db, codes, language = 'en') {
  const list = [];
  for (const code of codes) {
    const p = await packs.loadPack(db, code);
    // Two sub-specialties of one parent (orthodontics + endodontics) share its pack: apply it once.
    if (!list.some((x) => x.id === p.id)) list.push(p);
  }
  let pack;
  let clashes = [];
  if (list.length === 1) {
    pack = list[0];
  } else {
    const merged = packs.mergePacks(list);
    clashes = merged.clashes;
    // The merged pseudo-pack carries the primary's identity: that is what rows get stamped
    // with, and what an upgrade later matches on.
    const worstReview = list.some((p) => p.clinical_review_status !== 'approved') ? 'pending' : 'approved';
    pack = {
      ...list[0],
      definition: merged.definition,
      clinical_review_status: worstReview,
      label: list.map((p) => p.label || p.code).join(' + '),
    };
  }
  // Translate after merging, so the merge still compares the packs' own (English) keys.
  // Every item keeps its English key as sourceKey; that is what the rows are matched on.
  const loc = i18n.localizeDefinition(pack.definition, list.map((p) => p.code), language);
  return {
    pack: {
      ...pack,
      definition: loc.definition,
      label: list.length === 1 ? (loc.definition.label || pack.label) : pack.label,
      language: loc.language,
      terminologyByLanguage: loc.terminologyByLanguage,
    },
    clashes,
    translation: { language: loc.language, translated: loc.translated, total: loc.total },
  };
}

function readStrategy(req) {
  const s = req.body && req.body.strategy;
  if (s === undefined || s === null || s === '') return null;
  if (!packs.STRATEGIES.includes(s)) {
    throw packs.packError(400, 'UnknownStrategy', `strategy must be one of: ${packs.STRATEGIES.join(', ')}`);
  }
  return s;
}

/** specialtyCodes after applying: 'add' keeps the earlier ones (they stay primary). */
function codesAfter(previous, codes, strategy) {
  if (strategy !== 'add') return codes;
  return [...new Set([...(previous || []), ...codes])];
}

function readCodes(req) {
  const raw = req.body && req.body.specialtyCodes;
  const codes = Array.isArray(raw) ? raw.filter(Boolean) : (raw ? [raw] : []);
  if (!codes.length) {
    throw packs.packError(400, 'NoSpecialty', 'Choose at least one specialty.');
  }
  if (codes.length > 6) {
    throw packs.packError(400, 'TooManySpecialties',
      'Six specialties is the most that can be merged at once. Apply the rest afterwards.');
  }
  return codes;
}

// POST /api/practice-setup/preview { specialtyCodes: [...] }
// Writes nothing. This is the diff the wizard shows at step 6.
router.post('/preview', authorize('admin'), async (req, res) => {
  try {
    const db = db_(req);
    const codes = readCodes(req);
    const strategy = readStrategy(req);
    const language = await contentLanguage(db, req, req.body && req.body.language);
    const { pack, clashes, translation } = await resolve(db, codes, language);
    const diff = await packs.applyPack(db, pack, {
      mode: 'preview', practiceId: practiceId_(req), strategy,
    });
    const previous = practiceId_(req) ? ((await getPractice(db, practiceId_(req))).setup || {}).specialtyCodes : [];
    res.json({
      ...diff, specialtyCodes: codes, mergeClashes: clashes, translation,
      specialtyCodesAfter: codesAfter(previous, codes, strategy),
    });
  } catch (err) { fail(res, err, 'to preview the specialty pack'); }
});

// POST /api/practice-setup/apply
// { specialtyCodes: [...], mode: 'seed'|'upgrade', acknowledgeUnreviewed: bool }
router.post('/apply', authorize('admin'), async (req, res) => {
  const mode = (req.body && req.body.mode) || 'seed';
  if (!['seed', 'upgrade'].includes(mode)) {
    return res.status(400).json({ error: "mode must be 'seed' or 'upgrade'" });
  }
  try {
    const db = db_(req);
    const practiceId = practiceId_(req);
    const codes = readCodes(req);
    const strategy = readStrategy(req);
    const language = await contentLanguage(db, req, req.body && req.body.language);

    const out = await withTx(db, async () => {
      const previous = (((await getPractice(db, practiceId)).setup) || {}).specialtyCodes || [];
      const finalCodes = codesAfter(previous, codes, strategy);
      const { pack, clashes, translation } = await resolve(db, codes, language);
      const diff = await packs.applyPack(db, pack, {
        mode, practiceId, actorId: req.user.id, strategy,
        acknowledgeUnreviewed: Boolean(req.body && req.body.acknowledgeUnreviewed),
      });

      await db.query(
        `UPDATE public.practices
            SET setup = COALESCE(setup, '{}'::jsonb)
                        || jsonb_build_object('specialtyCodes', $2::jsonb),
                updated_at = CURRENT_TIMESTAMP
          WHERE id = $1`,
        [practiceId, JSON.stringify(finalCodes)]
      );

      // Attributable: creating a practice's whole service catalogue is exactly the kind of
      // act an audit trail is for. Wrapped in a SAVEPOINT because a failed statement aborts
      // the transaction in Postgres — a bare catch would lose the apply to the code meant
      // to record it.
      await db.query('SAVEPOINT pack_apply_audit');
      try {
        await db.query(
          `INSERT INTO audit_logs (
             user_id, user_email, user_role, action_type, resource_type, resource_name,
             resource_id, action_description, module, status, metadata
           ) VALUES ($1,$2,$3,'update','practice','practice',$4,$5,'Practice Setup','success',$6)`,
          [req.user.id, req.user.email || null, req.user.role || null, String(practiceId),
           `Applied specialty pack(s) ${codes.join(', ')} in ${mode} mode${strategy ? ` (${strategy})` : ''}`,
           JSON.stringify({
             specialtyCodes: codes, specialtyCodesAfter: finalCodes, previousSpecialtyCodes: previous,
             strategy, language: pack.language, mode, summary: diff.summary,
             reviewStatus: diff.reviewStatus,
           })]
        );
        await db.query('RELEASE SAVEPOINT pack_apply_audit');
      } catch (e) {
        await db.query('ROLLBACK TO SAVEPOINT pack_apply_audit');
        console.error('[practiceSetup] FAILED to audit pack application:', e.message);
      }

      return {
        ...diff, specialtyCodes: finalCodes, appliedCodes: codes, mergeClashes: clashes, translation,
      };
    });
    res.json(out);
  } catch (err) { fail(res, err, 'to apply the specialty pack'); }
});

// ─── module visibility overrides ─────────────────────────────────────────────────────

// PUT /api/practice-setup/modules { pinnedModules: [...] }
//
// A pack sets defaults, never limits. An administrator can re-show anything it hid, and
// "show everything" is one call — hiding modules a practice pays for with no way back
// would be both a support burden and lost upsell surface.
router.put('/modules', authorize('admin'), async (req, res) => {
  const { pinnedModules } = req.body || {};
  if (!Array.isArray(pinnedModules)) {
    return res.status(400).json({ error: 'pinnedModules must be an array of module ids' });
  }
  try {
    const db = db_(req);
    const practiceId = practiceId_(req);
    await getPractice(db, practiceId);
    const { rows } = await db.query(
      `UPDATE public.practices
          SET setup = COALESCE(setup, '{}'::jsonb) || jsonb_build_object('pinnedModules', $2::jsonb),
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $1 RETURNING setup`,
      [practiceId, JSON.stringify(pinnedModules)]
    );
    res.json({ pinnedModules: (rows[0].setup || {}).pinnedModules || [] });
  } catch (err) { fail(res, err, 'to update module visibility'); }
});

// PUT /api/practice-setup/options { memberships?, part2?, insurance? } — booleans; others ignored.
router.put('/options', authorize('admin'), async (req, res) => {
  const body = req.body || {};
  const patch = {};
  for (const k of OPTION_KEYS) {
    if (body[k] === undefined) continue;
    if (typeof body[k] !== 'boolean') return res.status(400).json({ error: `${k} must be true or false` });
    patch[k] = body[k];
  }
  try {
    const db = db_(req);
    const practiceId = practiceId_(req);
    await getPractice(db, practiceId);
    const { rows } = await db.query(
      `UPDATE public.practices
          SET setup = jsonb_set(COALESCE(setup, '{}'::jsonb), '{practiceOptions}', COALESCE(setup->'practiceOptions', '{}'::jsonb) || $2::jsonb, true),
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $1 RETURNING setup`,
      [practiceId, JSON.stringify(patch)]);
    res.json({ practiceOptions: await practiceOptions(req, rows[0].setup || {}) });
  } catch (err) { fail(res, err, 'to update practice options'); }
});

// PUT /api/practice-setup/terminology { terminology: {key: label} }
router.put('/terminology', authorize('admin'), async (req, res) => {
  const { terminology } = req.body || {};
  if (terminology === null || typeof terminology !== 'object' || Array.isArray(terminology)) {
    return res.status(400).json({ error: 'terminology must be an object of key/label pairs' });
  }
  for (const [k, v] of Object.entries(terminology)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(k) || typeof v !== 'string' || v.length > 120) {
      return res.status(400).json({
        error: 'InvalidTerminology',
        message: `"${k}" must be a translation key mapped to a label of 120 characters or fewer.`,
      });
    }
  }
  try {
    const db = db_(req);
    const practiceId = practiceId_(req);
    await getPractice(db, practiceId);
    const { rows } = await db.query(
      `UPDATE public.practices
          SET setup = (COALESCE(setup, '{}'::jsonb) - 'terminologyByLanguage')
                      || jsonb_build_object('terminology', $2::jsonb),
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $1 RETURNING setup`,
      [practiceId, JSON.stringify(terminology)]
    );
    res.json({ terminology: (rows[0].setup || {}).terminology || {} });
  } catch (err) { fail(res, err, 'to update terminology'); }
});

module.exports = router;
