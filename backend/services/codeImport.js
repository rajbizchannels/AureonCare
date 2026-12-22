// Importing ICD-10, CPT and CDT codes into the shared code catalogue (public.medical_codes).
//
// The catalogue is shared by every practice, so imports are a PLATFORM operation (platform
// console → Codes, or scripts/import-medical-codes.js), never a practice one: a practice
// editing it would change codes for everyone.
//
// Rows come from a spreadsheet (CSV / XLSX parsed by the caller) with flexible headers — "Code",
// "CDT Code", "CPT Code", "ICD-10-CM Code" …, "Description", "Description of Service", "Long
// Description" … Codes are validated and normalised per type; duplicates within a file keep the
// first; a code that already exists as ANOTHER type is reported, never overwritten.
// Payer-specific guidance (frequency limits, exclusions, submission requirements — e.g. an
// insurer's CDT guide) is kept in payer_rules, labelled with its source, so it is never mistaken
// for a universal rule; re-importing the same source replaces that source's entry only.

const TYPES = {
  'ICD-10': {
    label: 'ICD-10 (diagnoses)',
    normalise: (c) => {
      const s = String(c || '').toUpperCase().replace(/\s+/g, '');
      return /^[A-Z][0-9][0-9A-Z][0-9A-Z]{1,4}$/.test(s) ? `${s.slice(0, 3)}.${s.slice(3)}` : s;
    },
    valid: (c) => /^[A-Z][0-9][0-9A-Z](\.[0-9A-Z]{1,4})?$/.test(c),
    hint: 'ICD-10 codes look like E11.9 or S72.001A',
  },
  CPT: {
    label: 'CPT (procedures)',
    normalise: (c) => String(c || '').toUpperCase().replace(/\s+/g, ''),
    valid: (c) => /^\d{4}[0-9FTU]$/.test(c),
    hint: 'CPT codes are 5 characters: 99213, 0001F, 0042T, 0001U',
  },
  CDT: {
    label: 'CDT (dental procedures)',
    normalise: (c) => String(c || '').toUpperCase().replace(/\s+/g, ''),
    valid: (c) => /^D\d{4}$/.test(c),
    hint: 'CDT codes look like D2391',
  },
};
const ALIASES = { ICD10: 'ICD-10', 'ICD-10-CM': 'ICD-10', ICD: 'ICD-10', cpt: 'CPT', cdt: 'CDT' };
const typeOf = (t) => { const k = String(t || '').trim(); return TYPES[k] ? k : ALIASES[k] || ALIASES[k.toUpperCase().replace(/[^A-Z0-9-]/g, '')] || (TYPES[k.toUpperCase()] ? k.toUpperCase() : null); };

const HEADERS = {
  code: ['code', 'cdtcode', 'cptcode', 'icdcode', 'icd10code', 'icd10cmcode', 'icd10', 'cpt', 'cdt', 'procedurecode', 'diagnosiscode', 'codevalue'],
  description: ['description', 'descriptionofservice', 'shortdescription', 'descriptor', 'shortdescriptor', 'title', 'name', 'consumerfriendlydescriptor'],
  long: ['longdescription', 'longdescriptor', 'fulldescription', 'clinicianfriendlydescriptor'],
  section: ['sectionname', 'section', 'chapter', 'chaptername'],
  category: ['category', 'subcategory', 'group'],
  frequency: ['procedureguidelinesorfrequencylimitation', 'frequencylimitation', 'frequency', 'guidelines', 'procedureguidelines'],
  limitations: ['limitationsexclusionsandintegralconsiderations', 'limitations', 'exclusions'],
  submission: ['submissionrequirementsparticipatingproviders', 'submissionrequirements', 'submission', 'documentation'],
  page: ['pdfpage', 'page'],
  active: ['active', 'isactive', 'status'],
};
const key = (h) => String(h || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const clean = (v) => { const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); return s || null; };

/** Header row → which column holds what. */
function mapHeaders(headers) {
  const map = {};
  const keys = headers.map(key);
  for (const [field, names] of Object.entries(HEADERS)) {
    // Exact names first (so "Section Name" wins over the section number column "Section").
    for (const n of names) { const i = keys.indexOf(n); if (i !== -1) { map[field] = headers[i]; break; } }
  }
  return map;
}

/**
 * Spreadsheet rows (objects keyed by header) → catalogue records, plus what was skipped and why.
 * @returns {{ records: object[], skipped: {row:number, code:string|null, reason:string}[], duplicates: number, columns: object }}
 */
function normaliseRows(codeType, rows, { source } = {}) {
  const type = typeOf(codeType);
  if (!type) throw Object.assign(new Error('code_type is ICD-10, CPT or CDT.'), { statusCode: 400 });
  const T = TYPES[type];
  const list = Array.isArray(rows) ? rows : [];
  const columns = mapHeaders(Object.keys(list[0] || {}));
  if (!columns.code) throw Object.assign(new Error('No code column found (expected a header such as "Code", "CDT Code", "CPT Code" or "ICD-10 Code").'), { statusCode: 400 });
  if (!columns.description && !columns.long) throw Object.assign(new Error('No description column found (expected "Description" or similar).'), { statusCode: 400 });
  const seen = new Set();
  const records = []; const skipped = []; let duplicates = 0;
  list.forEach((r, i) => {
    const rowNo = i + 2; // header is row 1
    const raw = clean(r[columns.code]);
    if (!raw) { if (Object.values(r).some((v) => clean(v))) skipped.push({ row: rowNo, code: null, reason: 'no code' }); return; }
    const code = T.normalise(raw);
    if (!T.valid(code)) { skipped.push({ row: rowNo, code: raw, reason: `not a valid ${type} code (${T.hint})` }); return; }
    if (seen.has(code)) { duplicates += 1; return; }
    const shortD = clean(r[columns.description]); const longD = clean(r[columns.long]);
    const description = shortD || longD;
    if (!description) { skipped.push({ row: rowNo, code, reason: 'no description' }); return; }
    seen.add(code);
    const sectionName = clean(r[columns.section]);
    // "D2000-D2999 Restorative" → category "Restorative"
    const category = (clean(r[columns.category]) || (sectionName ? sectionName.replace(/^[A-Z]?\d{3,5}\s*-\s*[A-Z]?\d{3,5}\s*/, '') : null) || null);
    const rule = {
      frequency: clean(r[columns.frequency]), limitations: clean(r[columns.limitations]), submission: clean(r[columns.submission]),
    };
    const hasRule = Object.values(rule).some(Boolean);
    const activeRaw = clean(r[columns.active]);
    records.push({
      code, description: description.slice(0, 2000), long_description: longD && longD !== description ? longD : null,
      category: category ? category.slice(0, 100) : null, section: sectionName ? sectionName.slice(0, 100) : null,
      is_active: activeRaw == null ? true : !/^(n|no|false|0|inactive|deleted|retired)$/i.test(activeRaw),
      payer_rule: hasRule ? { source: source || 'Imported guidance', ...rule, ...(clean(r[columns.page]) ? { page: clean(r[columns.page]) } : {}) } : null,
    });
  });
  return { records, skipped, duplicates, columns };
}

/**
 * Upserts records of one code type (mode 'upsert') or adds only new codes ('insert_only').
 * One transaction. Returns counts; dryRun reports without writing.
 */
async function importRecords(pool, codeType, records, { source = null, version = null, mode = 'upsert', dryRun = false, operatorId = null, filename = null, skipped = [], duplicates = 0 } = {}) {
  const type = typeOf(codeType);
  if (!type) throw Object.assign(new Error('code_type is ICD-10, CPT or CDT.'), { statusCode: 400 });
  if (!['upsert', 'insert_only'].includes(mode)) throw Object.assign(new Error('mode is upsert or insert_only.'), { statusCode: 400 });
  if (records.length > 10000) throw Object.assign(new Error('At most 10,000 codes per request; send larger files in batches.'), { statusCode: 413 });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const codes = records.map((r) => r.code);
    const { rows: other } = await client.query('SELECT code, code_type FROM public.medical_codes WHERE code = ANY($1::text[]) AND code_type <> $2', [codes, type]);
    const otherSet = new Set(other.map((o) => o.code));
    const { rows: existing } = await client.query('SELECT code FROM public.medical_codes WHERE code = ANY($1::text[]) AND code_type = $2', [codes, type]);
    const exists = new Set(existing.map((e) => e.code));
    const use = records.filter((r) => !otherSet.has(r.code) && (mode === 'upsert' || !exists.has(r.code)));
    let inserted = 0; let updated = 0;
    if (use.length) {
      const col = (f) => use.map((r) => (r[f] === undefined ? null : r[f]));
      const rules = use.map((r) => (r.payer_rule ? JSON.stringify([r.payer_rule]) : '[]'));
      const { rows } = await client.query(
        `INSERT INTO public.medical_codes AS m (code, description, code_type, category, is_active, long_description, section, payer_rules, source, version, created_at, updated_at)
         SELECT u.code, u.description, $1, u.category, u.is_active, u.long_description, u.section, u.rules::jsonb, $2, $3, now(), now()
           FROM unnest($4::text[], $5::text[], $6::text[], $7::boolean[], $8::text[], $9::text[], $10::text[])
                AS u(code, description, category, is_active, long_description, section, rules)
         ON CONFLICT (code) DO UPDATE SET
           description = EXCLUDED.description,
           category = COALESCE(EXCLUDED.category, m.category),
           is_active = EXCLUDED.is_active,
           long_description = COALESCE(EXCLUDED.long_description, m.long_description),
           section = COALESCE(EXCLUDED.section, m.section),
           -- This source's guidance replaces its earlier entry; other sources' entries stay.
           payer_rules = COALESCE((SELECT jsonb_agg(e) FROM jsonb_array_elements(m.payer_rules) e WHERE e->>'source' IS DISTINCT FROM $2), '[]'::jsonb)
                         || EXCLUDED.payer_rules,
           source = COALESCE($2, m.source), version = COALESCE($3, m.version), updated_at = now()
         WHERE m.code_type = EXCLUDED.code_type AND $11 = 'upsert'
           AND (m.description, m.category, m.is_active, m.long_description, m.section, m.payer_rules, m.version)
               IS DISTINCT FROM (EXCLUDED.description, COALESCE(EXCLUDED.category, m.category), EXCLUDED.is_active,
                                 COALESCE(EXCLUDED.long_description, m.long_description), COALESCE(EXCLUDED.section, m.section),
                                 COALESCE((SELECT jsonb_agg(e) FROM jsonb_array_elements(m.payer_rules) e WHERE e->>'source' IS DISTINCT FROM $2), '[]'::jsonb) || EXCLUDED.payer_rules,
                                 COALESCE($3, m.version))
         RETURNING (xmax = 0) AS inserted`,
        [type, source, version, col('code'), col('description'), col('category'), use.map((r) => r.is_active !== false), col('long_description'), col('section'), rules, mode]);
      inserted = rows.filter((r) => r.inserted).length; updated = rows.length - inserted;
    }
    const result = {
      codeType: type, received: records.length + skipped.length + duplicates, valid: records.length,
      inserted, updated,
      // Matched but nothing new; in insert_only mode, codes that already existed are left as they are.
      unchanged: use.length - inserted - updated + (mode === 'insert_only' ? records.filter((r) => exists.has(r.code) && !otherSet.has(r.code)).length : 0),
      otherType: other.map((o) => ({ code: o.code, existingType: o.code_type })), skipped, duplicates, dryRun,
    };
    if (dryRun) { await client.query('ROLLBACK'); return result; }
    await client.query(
      `INSERT INTO public.code_imports (code_type, source, version, filename, mode, received, inserted, updated, unchanged, skipped, imported_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [type, source, version, filename, mode, result.received, inserted, updated, result.unchanged, skipped.length + other.length, operatorId]);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
}

async function summary(pool) {
  const { rows: counts } = await pool.query(
    `SELECT code_type, count(*)::int AS total, count(*) FILTER (WHERE is_active)::int AS active, max(updated_at) AS last_updated
       FROM public.medical_codes GROUP BY code_type ORDER BY code_type`);
  const { rows: imports } = await pool.query(
    `SELECT i.*, o.email AS imported_by_email FROM public.code_imports i LEFT JOIN control.operators o ON o.id = i.imported_by
      ORDER BY i.created_at DESC LIMIT 20`).catch(() => ({ rows: [] }));
  return { types: Object.fromEntries(Object.entries(TYPES).map(([k, t]) => [k, { label: t.label, hint: t.hint }])), counts, imports };
}

module.exports = { TYPES, typeOf, mapHeaders, normaliseRows, importRecords, summary };
