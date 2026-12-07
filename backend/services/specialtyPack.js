// Specialty pack application.
//
// One entry point, three modes, and a single rule that everything else follows from:
//
//     a pack NEVER overwrites a row the practice has edited.
//
// That is what `is_customised` (tenant/007) exists for, and it is why this engine reports
// conflicts instead of resolving them. A configuration system that silently reverts a
// practice's own edits on upgrade is worse than one that does nothing.
//
// A second, quieter rule: a row the pack did not create is not the pack's to claim. If a
// practice already has an offering called "Scaling & Polishing" and a pack wants to seed
// one, the existing row is left alone and reported — stamping it with source_pack would
// hand the pack ownership of something it never put there, and the next upgrade would
// then feel entitled to rewrite it.
//
// Preview mode writes nothing and returns exactly the diff the wizard shows before an
// administrator presses Apply.

const MODES = ['preview', 'seed', 'upgrade'];

/** Sections that land in rows, with their natural key and the table behind them. */
const TABLE_SECTIONS = [
  { section: 'serviceCategories',  table: 'service_categories',   key: 'name' },
  { section: 'appointmentTypes',   table: 'appointment_types',    key: 'name' },
  { section: 'offerings',          table: 'healthcare_offerings', key: 'name' },
  { section: 'formTemplates',      table: 'form_templates',       key: 'slug' },
  { section: 'inventoryCategories', table: 'inventory_categories', key: 'code' },
];

function packError(status, code, message, extra = {}) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  Object.assign(err, extra);
  return err;
}

/** The newest version of a pack, or a specific one. */
async function loadPack(pool, code, version = null) {
  const { rows } = await pool.query(
    version
      ? `SELECT * FROM public.specialty_packs WHERE code = $1 AND version = $2`
      : `SELECT * FROM public.specialty_packs
          WHERE code = $1 AND is_active = true
          ORDER BY version DESC LIMIT 1`,
    version ? [code, version] : [code]
  );
  if (!rows.length && !version) {
    // A sub-specialty without its own pack (orthodontics, retina, spine surgery …) starts from
    // its parent specialty's pack (dentistry, ophthalmology, orthopaedics …).
    const { rows: [sp] } = await pool.query('SELECT parent_code FROM public.specialties WHERE code = $1', [code]);
    if (sp && sp.parent_code) {
      const parent = await loadPack(pool, sp.parent_code).catch(() => null);
      if (parent) return { ...parent, inherited_from: parent.code, requested_code: code };
    }
  }
  if (!rows.length) {
    throw packError(404, 'PackNotFound',
      `No ${version ? `version ${version} of ` : 'active '}specialty pack "${code}" is published.`);
  }
  return rows[0];
}

async function listPacks(pool) {
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (p.code)
            p.code, p.version, p.label, p.clinical_review_status, p.reviewed_by, p.published_at,
            s.name AS specialty_name, s.parent_code
       FROM public.specialty_packs p
       LEFT JOIN public.specialties s ON s.code = p.code
      WHERE p.is_active = true
      ORDER BY p.code, p.version DESC`
  );
  return rows;
}

/** Sections whose natural key is a display name, and so changes with the language. */
const NAME_KEYED = new Set(['serviceCategories', 'appointmentTypes', 'offerings']);

/** Strategies for a practice that already applied a pack and now picks another specialty. */
const STRATEGIES = ['add', 'replace'];

/** The pack's own key for an item: its English natural key, whatever language it is shown in. */
const sourceKeyOf = (item, key) => (item.sourceKey !== undefined && item.sourceKey !== null ? item.sourceKey : item[key]);

/** Row values the pack wants, per section. Returns null for sections handled elsewhere. */
function rowFor(section, item, ctx) {
  switch (section) {
    case 'serviceCategories':
      return {
        name: item.name,
        description: item.description ?? null,
        icon: item.icon ?? null,
        color: item.color ?? null,
        display_order: item.displayOrder ?? 0,
        is_active: true,
      };
    case 'appointmentTypes':
      return {
        name: item.name,
        description: item.description ?? null,
        duration_minutes: item.durationMinutes ?? 30,
        color: item.color ?? '#3B82F6',
        display_order: item.displayOrder ?? 0,
        is_active: true,
      };
    case 'offerings':
      return {
        name: item.name,
        description: item.description ?? null,
        category_id: ctx.categoryFor(item),
        duration_minutes: item.durationMinutes ?? null,
        cpt_codes: item.cptCodes ?? null,
        icd_codes: item.icdCodes ?? null,
        hcpcs_codes: item.hcpcsCodes ?? null,
        min_age: item.minAge ?? null,
        max_age: item.maxAge ?? null,
        gender_restriction: item.genderRestriction === 'any' ? null : (item.genderRestriction ?? null),
        requires_preparation: item.requiresPreparation ?? false,
        preparation_instructions: item.preparationInstructions ?? null,
        consent_form_required: item.consentFormRequired ?? false,
        is_active: true,
      };
    case 'formTemplates': {
      // Fields reach the database exactly as the pack declares them. `id` is mandatory and
      // checked at load time (utils/specialtyPackSchema.js) rather than patched here — the
      // renderer keys submitted data by it, so a silent fix-up would hide a real mistake.
      const fields = item.fields ?? [];
      return {
        slug: item.slug,
        name: item.name,
        description: item.description ?? null,
        template_type: item.templateType ?? null,
        category_slug: item.categorySlug ?? null,
        subcategory: item.subcategory ?? null,
        specialty: ctx.pack.code,
        fields: JSON.stringify(fields),
        settings: JSON.stringify(item.settings ?? {}),
        require_signature: item.requireSignature ?? false,
        require_witness: item.requireWitness ?? false,
        allow_pdf_export: item.allowPdfExport ?? true,
        intake_flow_eligible: item.intakeFlowEligible ?? true,
        languages: JSON.stringify(item.languages ?? ['en']),
        tags: JSON.stringify(item.tags ?? []),
        compliance_tags: JSON.stringify(item.complianceTags ?? []),
        version: item.version ?? '1.0',
        version_number: parseInt(item.version, 10) || 1,
        is_system_template: true,
        is_active: true,
      };
    }
    case 'inventoryCategories':
      return {
        code: String(item.code).toLowerCase(),
        name: item.name,
        description: item.description ?? null,
        is_active: true,
      };
    default:
      return null;
  }
}

/** Which of a row's pack-managed values differ from what the pack now wants. */
function changedFields(existing, wanted) {
  const diffs = [];
  for (const [col, val] of Object.entries(wanted)) {
    const was = existing[col];
    const a = was === null || was === undefined ? null : (typeof was === 'object' ? JSON.stringify(was) : String(was));
    const b = val === null || val === undefined ? null : String(val);
    if (a !== b) diffs.push(col);
  }
  return diffs;
}

/** Whether this tenant has the source_key column yet (tenant migration 030 / global 125). */
async function hasSourceKey(db) {
  const { rows } = await db.query(
    `SELECT 1 FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'healthcare_offerings' AND column_name = 'source_key'`
  );
  return rows.length > 0;
}

/**
 * Apply (or preview) a pack against the caller's tenant.
 *
 * @param {object} db        req.db — tenant-scoped. Caller supplies an open transaction
 *                           for 'seed' and 'upgrade'.
 * @param {object} pack      the pack ROW from public.specialty_packs — its definition may
 *                           already be localised (utils/packTranslations.localizeDefinition),
 *                           in which case every item carries its English `sourceKey`
 * @param {object} opts      { mode, practiceId, actorId, acknowledgeUnreviewed, strategy }
 *
 * strategy (for a practice that already applied a pack):
 *   'add'      keep everything earlier packs created; add what this one brings
 *   'replace'  this pack takes over what earlier packs created and it also includes, and
 *              DEACTIVATES (never deletes) what they created that it does not — except rows
 *              the practice has edited, and categories something active still uses
 *   undefined  the original behaviour (as 'add'; terminology and settings merge)
 * @returns {Promise<object>} the diff, plus what was written
 */
async function applyPack(db, pack, opts = {}) {
  const {
    mode = 'preview', practiceId = null, actorId = null, acknowledgeUnreviewed = false, strategy = null,
  } = opts;
  if (!MODES.includes(mode)) {
    throw packError(400, 'UnknownMode', `mode must be one of: ${MODES.join(', ')}`);
  }
  if (strategy !== null && strategy !== undefined && !STRATEGIES.includes(strategy)) {
    throw packError(400, 'UnknownStrategy', `strategy must be one of: ${STRATEGIES.join(', ')}`);
  }
  const replace = strategy === 'replace';

  const def = pack.definition || {};
  const write = mode !== 'preview';

  // Clinical content needs clinical sign-off. A pending pack can still be applied — the
  // product would be unusable otherwise — but only deliberately, and the fact is carried
  // all the way back to the caller rather than buried.
  const unreviewed = pack.clinical_review_status !== 'approved';
  if (write && unreviewed && !acknowledgeUnreviewed) {
    throw packError(409, 'ClinicalReviewPending',
      `Pack "${pack.code}" v${pack.version} has not had clinical review. Its services, codes and forms are engineering drafts. Re-send with acknowledgeUnreviewed to apply it anyway.`,
      { reviewStatus: pack.clinical_review_status });
  }

  const result = {
    pack: { code: pack.code, version: pack.version, label: def.label || pack.label },
    mode,
    strategy: strategy || null,
    language: pack.language || 'en',
    reviewStatus: pack.clinical_review_status,
    creates: [],
    updates: [],
    skips: [],
    conflicts: [],
    handovers: [],
    reactivates: [],
    deactivates: [],
    keptInUse: [],
    settings: null,
    applied: write,
  };

  const withKey = await hasSourceKey(db);

  // Categories first: offerings reference them by (English) name, so their ids have to
  // exist (or be known) before the offerings pass runs. A category is found by the pack's
  // key first, then by the name it is shown under.
  const byKey = {};
  const byName = {};
  {
    const { rows } = await db.query(
      `SELECT id, name${withKey ? ', source_key' : ''} FROM service_categories ORDER BY is_active ASC NULLS FIRST`
    );
    rows.forEach((r) => { byName[r.name] = r.id; if (r.source_key) byKey[r.source_key] = r.id; });
  }
  const ctx = {
    pack,
    categoryFor: (item) => {
      if (!item.categoryName) return null;
      return byKey[item.categoryName] ?? byName[item.categoryLabel || item.categoryName] ?? byName[item.categoryName] ?? null;
    },
  };

  // What this pack includes, per section — by its own key and by displayed name — so that
  // 'replace' can tell what earlier packs created that this one does not.
  const included = {};

  for (const { section, table, key } of TABLE_SECTIONS) {
    const items = Array.isArray(def[section]) ? def[section] : [];
    const nameKeyed = NAME_KEYED.has(section);
    const inc = (included[section] = { keys: new Set(), names: new Set() });
    for (const item of items) {
      const wanted = rowFor(section, item, ctx);
      if (!wanted) continue;
      const keyValue = wanted[key];
      const english = nameKeyed ? String(sourceKeyOf(item, key)) : keyValue;
      inc.keys.add(english);
      inc.keys.add(keyValue);
      if (wanted.name) inc.names.add(wanted.name);
      const label = `${section}: ${item.name || keyValue}`;

      let found = [];
      if (nameKeyed && withKey) {
        ({ rows: found } = await db.query(
          `SELECT * FROM ${table} WHERE source_key = $1 AND source_pack IS NOT NULL
            ORDER BY (source_pack = $2) DESC, is_active DESC LIMIT 1`, [english, pack.code]
        ));
      }
      if (!found.length) {
        ({ rows: found } = await db.query(`SELECT * FROM ${table} WHERE ${key} = $1 LIMIT 1`, [keyValue]));
      }

      // ── absent: create ──
      if (!found.length) {
        if (write) {
          const cols = [...Object.keys(wanted), 'source_pack', 'source_pack_version'];
          const vals = [...Object.values(wanted), pack.code, pack.version];
          if (nameKeyed && withKey) { cols.push('source_key'); vals.push(english); }
          const ph = vals.map((_, i) => `$${i + 1}`).join(', ');
          const { rows: made } = await db.query(
            `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${ph}) RETURNING id, ${key}`, vals
          );
          if (section === 'serviceCategories') {
            byName[keyValue] = made[0].id;
            byKey[english] = made[0].id;
          }
          result.creates.push({ section, table, key: made[0][key], label });
        } else {
          result.creates.push({ section, table, key: keyValue, label });
        }
        continue;
      }

      const existing = found[0];

      // ── the practice edited it: never touch ──
      if (existing.is_customised) {
        result.conflicts.push({
          section, table, key: keyValue, label, reason: 'customised',
          message: `"${label}" has been edited in this practice, so the pack left it alone.`,
        });
        continue;
      }

      // ── not ours: never adopt ──
      if (!existing.source_pack) {
        result.conflicts.push({
          section, table, key: keyValue, label, reason: 'pre_existing',
          message: `"${label}" already exists and was not created by a pack, so it was left alone.`,
        });
        continue;
      }
      // Another pack's row. On 'replace' the new specialty takes over the rows the earlier
      // one created and it also includes (still unedited, so still pack content); otherwise
      // it is left to its own pack.
      const handover = existing.source_pack !== pack.code;
      if (handover && !replace) {
        result.conflicts.push({
          section, table, key: keyValue, label, reason: 'other_pack',
          message: `"${label}" belongs to the "${existing.source_pack}" pack, so the "${pack.code}" pack left it alone.`,
          otherPack: existing.source_pack,
        });
        continue;
      }

      // ── ours (or being handed to us), untouched ──
      const reactivate = existing.is_active === false;
      let diffs = mode === 'upgrade' ? changedFields(existing, wanted) : [];
      if (diffs.includes('name') && existing.name !== wanted.name) {
        // A rename (a new language, a reworded pack) must not collide with another row.
        const { rows: clash } = await db.query(
          `SELECT 1 FROM ${table} WHERE name = $1 AND id <> $2 LIMIT 1`, [wanted.name, existing.id]
        );
        if (clash.length) diffs = diffs.filter((c) => c !== 'name');
      }
      const set = {};
      diffs.forEach((c) => { set[c] = wanted[c]; });
      if (reactivate) set.is_active = true;
      if (handover) set.source_pack = pack.code;
      if (handover || diffs.length) set.source_pack_version = pack.version;
      if (nameKeyed && withKey && existing.source_key !== english) set.source_key = english;

      const visible = diffs.length || reactivate || handover;
      if (write && Object.keys(set).length) {
        const cols = Object.keys(set);
        const vals = Object.values(set);
        vals.push(existing.id);
        await db.query(
          `UPDATE ${table} SET ${cols.map((c, i) => `${c} = $${i + 1}`).join(', ')} WHERE id = $${vals.length}`, vals
        );
      }
      if (!visible) {
        result.skips.push({ section, table, key: keyValue, label });
        continue;
      }
      if (handover) result.handovers.push({ section, table, key: keyValue, label, fromPack: existing.source_pack });
      if (reactivate) result.reactivates.push({ section, table, key: keyValue, label });
      if (diffs.length) result.updates.push({ section, table, key: keyValue, label, fields: diffs });
    }
  }

  // ── replace: retire what earlier packs created and this one does not include ──
  //
  // Deactivated, never deleted: appointments, invoices, submitted forms and stock still
  // point at these rows. Rows the practice created or edited are never candidates, and a
  // category stays active while an offering (or stock item) that stays active still uses it.
  if (replace) {
    const plan = {};
    for (const { section, table, key } of TABLE_SECTIONS) {
      const nameKeyed = NAME_KEYED.has(section);
      const extra = [
        nameKeyed && withKey ? 'source_key' : null,
        section === 'offerings' ? 'category_id' : null,
        key !== 'name' ? 'name' : null,
      ].filter(Boolean);
      const { rows } = await db.query(
        `SELECT id, ${key}${extra.length ? ', ' + extra.join(', ') : ''}, source_pack FROM ${table}
          WHERE source_pack IS NOT NULL AND is_customised = false AND is_active = true
          ORDER BY ${key}`
      );
      const inc = included[section] || { keys: new Set(), names: new Set() };
      plan[section] = rows.filter((r) => {
        const own = nameKeyed ? (r.source_key || r.name) : r[key];
        return !inc.keys.has(own) && !inc.keys.has(r[key]) && !inc.names.has(r.name);
      }).map((r) => ({ ...r, table, key: r[key] }));
    }

    const retiringOfferings = (plan.offerings || []).map((r) => String(r.id));
    const keepCategory = async (row) => {
      const { rows } = await db.query(
        `SELECT 1 FROM healthcare_offerings
          WHERE category_id = $1 AND is_active = true AND NOT (id::text = ANY($2::text[])) LIMIT 1`,
        [row.id, retiringOfferings]
      );
      return rows.length > 0;
    };
    const keepInventoryCategory = async (row) => {
      const { rows } = await db.query(
        'SELECT 1 FROM inventory_items WHERE category_id::text = $1::text LIMIT 1', [String(row.id)]
      ).catch(() => ({ rows: [] }));
      return rows.length > 0;
    };

    for (const { section, table } of TABLE_SECTIONS) {
      for (const row of plan[section] || []) {
        const label = `${section}: ${row.name || row.key}`;
        const inUse = section === 'serviceCategories' ? await keepCategory(row)
          : section === 'inventoryCategories' ? await keepInventoryCategory(row) : false;
        if (inUse) {
          result.keptInUse.push({
            section, table, key: row.key, label, fromPack: row.source_pack,
            message: `"${label}" is still used by something that stays active, so it was kept.`,
          });
          continue;
        }
        if (write) {
          await db.query(
            `UPDATE ${table} SET is_active = false, updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [row.id]
          );
        }
        result.deactivates.push({ section, table, key: row.key, label, fromPack: row.source_pack });
      }
    }
  }

  // ── the non-row sections ──
  //
  // modules.hide, terminology, settings, codeSets and reports are not rows; they are this
  // practice's resolved configuration, and they live in public.practices.setup. NOT in
  // organization_settings, which is a single row shared by every tenant (see migration
  // 085).
  const setup = {
    hiddenModules: (def.modules && def.modules.hide) || [],
    terminology: def.terminology || {},
    favouriteCodes: def.codeSets || {},
    reports: (def.reports && def.reports.show) || null,
    settings: def.settings || {},
  };
  result.settings = setup;

  if (write && practiceId) {
    // Terminology per UI language (the UI language is per user; the catalogue's rows are in
    // the practice's language). 'replace' starts from nothing; otherwise the new pack's
    // words win over earlier ones, as `terminology` always has.
    const { rows: [cur] } = await db.query('SELECT setup FROM public.practices WHERE id = $1', [practiceId]);
    const curSetup = (cur && cur.setup) || {};
    let terminologyByLanguage = null;
    if (pack.terminologyByLanguage) {
      terminologyByLanguage = {};
      const before = replace ? {} : (curSetup.terminologyByLanguage || {});
      for (const [lang, map] of Object.entries(pack.terminologyByLanguage)) {
        const base = replace ? {} : (before[lang] || curSetup.terminology || {});
        terminologyByLanguage[lang] = { ...base, ...map };
      }
    }

    // jsonb_strip_nulls + || merge: later packs add to earlier ones for the additive maps
    // ('replace' swaps them), and appliedPacks is an audit trail of what has been applied.
    await db.query(
      `UPDATE public.practices
          SET setup = jsonb_strip_nulls(
                COALESCE(setup, '{}'::jsonb)
                || jsonb_build_object(
                     'hiddenModules', $2::jsonb,
                     'terminology',   CASE WHEN $8 THEN '{}'::jsonb ELSE COALESCE(setup -> 'terminology', '{}'::jsonb) END || $3::jsonb,
                     'favouriteCodes', CASE WHEN $8 THEN '{}'::jsonb ELSE COALESCE(setup -> 'favouriteCodes', '{}'::jsonb) END || $4::jsonb,
                     'specialtySettings', CASE WHEN $8 THEN '{}'::jsonb ELSE COALESCE(setup -> 'specialtySettings', '{}'::jsonb) END || $5::jsonb,
                     'visibleReports', $7::jsonb,
                     'appliedPacks',  COALESCE(setup -> 'appliedPacks', '[]'::jsonb) || $6::jsonb,
                     'terminologyByLanguage', COALESCE($9::jsonb, setup -> 'terminologyByLanguage'),
                     'language', COALESCE($10::text, setup ->> 'language')
                   )
              ),
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $1`,
      [
        practiceId,
        JSON.stringify(setup.hiddenModules),
        JSON.stringify(setup.terminology),
        JSON.stringify(setup.favouriteCodes),
        JSON.stringify(setup.settings),
        JSON.stringify([{
          code: pack.code, version: pack.version, mode,
          strategy: strategy || undefined,
          language: pack.language || undefined,
          reviewStatus: pack.clinical_review_status,
          appliedAt: new Date().toISOString(),
          appliedBy: actorId,
        }]),
        setup.reports === null ? null : JSON.stringify(setup.reports),
        replace,
        terminologyByLanguage ? JSON.stringify(terminologyByLanguage) : null,
        pack.language || null,
      ]
    );
  }

  result.summary = {
    created: result.creates.length,
    updated: result.updates.length,
    skipped: result.skips.length,
    conflicts: result.conflicts.length,
    handedOver: result.handovers.length,
    reactivated: result.reactivates.length,
    deactivated: result.deactivates.length,
    keptInUse: result.keptInUse.length,
  };
  return result;
}

/**
 * Merge several packs for a multi-specialty practice.
 *
 * Union for the additive sections, primary-pack-wins for scalars and terminology, and
 * every clash reported rather than resolved silently — a hospital that picks cardiology and
 * paediatrics should be told which of the two decided its appointment durations.
 */
function mergePacks(packs) {
  if (!packs.length) throw packError(400, 'NoPacks', 'At least one pack is required');
  const [primary, ...rest] = packs;
  const merged = {
    code: primary.code,
    version: primary.version,
    label: primary.label,
    ...JSON.parse(JSON.stringify(primary.definition || {})),
  };
  const clashes = [];

  for (const pack of rest) {
    const def = pack.definition || {};

    for (const { section, key } of TABLE_SECTIONS) {
      if (!Array.isArray(def[section])) continue;
      merged[section] = merged[section] || [];
      const seen = new Set(merged[section].map((r) => r[key] ?? r.name));
      for (const row of def[section]) {
        const id = row[key] ?? row.name;
        if (seen.has(id)) {
          clashes.push({ section, key: id, keptFrom: primary.code, alsoIn: pack.code });
        } else {
          merged[section].push(row);
          seen.add(id);
        }
      }
    }

    // Hiding is an intersection, not a union: a module is only hidden when EVERY chosen
    // specialty wants it hidden. A cardiology pack hiding `rcm` must not take billing away
    // from a hospital that also does oncology and bills for it.
    if (def.modules && def.modules.hide) {
      const mine = new Set(merged.modules && merged.modules.hide ? merged.modules.hide : []);
      const theirs = new Set(def.modules.hide);
      merged.modules = { hide: [...mine].filter((m) => theirs.has(m)) };
    } else if (merged.modules) {
      merged.modules = { hide: [] };
    }

    for (const scalarSection of ['terminology', 'settings']) {
      if (!def[scalarSection]) continue;
      merged[scalarSection] = merged[scalarSection] || {};
      for (const [k, v] of Object.entries(def[scalarSection])) {
        if (Object.prototype.hasOwnProperty.call(merged[scalarSection], k)) {
          if (merged[scalarSection][k] !== v) {
            clashes.push({ section: scalarSection, key: k, keptFrom: primary.code, alsoIn: pack.code });
          }
        } else {
          merged[scalarSection][k] = v;
        }
      }
    }

    if (def.codeSets) {
      merged.codeSets = merged.codeSets || {};
      for (const [system, list] of Object.entries(def.codeSets)) {
        merged.codeSets[system] = [...new Set([...(merged.codeSets[system] || []), ...list])];
      }
    }
  }

  return { definition: merged, clashes };
}

/** What a pack put in this tenant, and what has since been customised. */
async function packFootprint(db, packCode) {
  const out = [];
  for (const { section, table, key } of TABLE_SECTIONS) {
    const { rows } = await db.query(
      `SELECT ${key} AS k, source_pack_version, is_customised
         FROM ${table} WHERE source_pack = $1 ORDER BY ${key}`,
      [packCode]
    );
    rows.forEach((r) => out.push({
      section, table, key: r.k, version: r.source_pack_version, customised: r.is_customised,
    }));
  }
  return out;
}

module.exports = {
  MODES,
  STRATEGIES,
  NAME_KEYED,
  TABLE_SECTIONS,
  packError,
  loadPack,
  listPacks,
  applyPack,
  mergePacks,
  packFootprint,
};
