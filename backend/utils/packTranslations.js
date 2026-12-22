// Specialty pack translations: per-language overlays over the English packs.
//
//   backend/data/specialty-packs/<code>.v<N>.json          the pack, in English (approved per version)
//   backend/data/specialty-packs/i18n/<lang>/<code>.json   what to show instead, per string
//
// An overlay never changes a pack. It is keyed by the pack's own stable keys — an item's
// natural key (an offering's, category's or appointment type's English name, a form's slug,
// an inventory category's code), a field's id, an option's English text — and every string
// it lacks falls back to the English one. So an overlay can be partial, can be written after
// the pack is approved, and covers every version of a pack that shares those keys.
//
// WHY OVERLAYS ARE APPLIED IN CODE, NOT PUBLISHED AS SQL. Production publishes packs by
// pasting scripts/manual/apply-specialty-packs.sql, and approval is attached to a pack's
// (code, version) content in public.specialty_packs. Translations travel with the backend
// instead: they are read from disk here when a pack is previewed or applied, the same way
// routes/legal.js reads data/legal. Deploying the code is all it takes — no SQL to paste,
// no second catalogue that can drift from the first, and nothing an approved row's content
// depends on.
//
// Overlay shape (every leaf is a string; every key must exist in the English pack):
//
//   {
//     "label": "…", "description": "…",
//     "terminology": { "provider": "…" },
//     "serviceCategories":   { "<English name>": { "name": "…", "description": "…" } },
//     "appointmentTypes":    { "<English name>": { "name": "…", "description": "…" } },
//     "offerings":           { "<English name>": { "name": "…", "description": "…", "preparationInstructions": "…" } },
//     "inventoryCategories": { "<code>":         { "name": "…", "description": "…" } },
//     "formTemplates": { "<slug>": { "name": "…", "description": "…",
//         "fields": { "<field id>": { "label": "…", "placeholder": "…", "helpText": "…",
//                                     "options": { "<English option>": "…" } } } } }
//   }

const fs = require('fs');
const path = require('path');

const I18N_DIR = path.join(__dirname, '..', 'data', 'specialty-packs', 'i18n');
const PACK_DIR = path.join(__dirname, '..', 'data', 'specialty-packs');

/** The app's UI languages (frontend/src/config/translations.js). English is the source. */
const SUPPORTED_LANGUAGES = ['en', 'de', 'fr', 'es', 'ar'];
const OVERLAY_LANGUAGES = SUPPORTED_LANGUAGES.filter((l) => l !== 'en');

/** Item sections, their natural key, and the item properties that are prose. */
const ITEM_SECTIONS = {
  serviceCategories: { key: 'name', text: ['name', 'description'] },
  appointmentTypes: { key: 'name', text: ['name', 'description'] },
  offerings: { key: 'name', text: ['name', 'description', 'preparationInstructions'] },
  inventoryCategories: { key: 'code', text: ['name', 'description'] },
  formTemplates: { key: 'slug', text: ['name', 'description'] },
};
const FIELD_TEXT = ['label', 'placeholder', 'helpText', 'description'];
const META_KEYS = new Set(['code', 'language']);

function normaliseLanguage(lang) {
  const s = String(lang || '').trim().toLowerCase().slice(0, 2);
  return SUPPORTED_LANGUAGES.includes(s) ? s : null;
}

const P = (...parts) => JSON.stringify(parts);

/**
 * Every translatable string in an English pack, as path → English text. Paths are JSON
 * arrays (keys can hold dots and spaces) shaped exactly like the overlay's own nesting.
 */
function flattenPack(def, into = new Map()) {
  if (!def) return into;
  if (def.label) into.set(P('label'), def.label);
  if (def.description) into.set(P('description'), def.description);
  for (const [k, v] of Object.entries(def.terminology || {})) {
    if (typeof v === 'string') into.set(P('terminology', k), v);
  }
  for (const [section, { key, text }] of Object.entries(ITEM_SECTIONS)) {
    for (const item of def[section] || []) {
      const id = item[key];
      if (id === undefined || id === null) continue;
      for (const prop of text) {
        if (typeof item[prop] === 'string' && item[prop]) into.set(P(section, String(id), prop), item[prop]);
      }
      if (section !== 'formTemplates') continue;
      for (const field of item.fields || []) {
        if (!field || !field.id) continue;
        for (const prop of FIELD_TEXT) {
          if (typeof field[prop] === 'string' && field[prop]) {
            into.set(P(section, String(id), 'fields', field.id, prop), field[prop]);
          }
        }
        for (const opt of field.options || []) {
          if (typeof opt === 'string') into.set(P(section, String(id), 'fields', field.id, 'options', opt), opt);
        }
      }
    }
  }
  return into;
}

/**
 * An overlay, flattened the same way. Anything that is not an object or a string lands in
 * `bad` so the checker can name it; metadata keys (code, language) are skipped.
 */
function flattenOverlay(overlay) {
  const out = new Map();
  const bad = [];
  const walk = (node, trail) => {
    for (const [k, v] of Object.entries(node)) {
      if (!trail.length && META_KEYS.has(k)) continue;
      const here = [...trail, k];
      if (typeof v === 'string') out.set(JSON.stringify(here), v);
      else if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, here);
      else bad.push(JSON.stringify(here));
    }
  };
  if (overlay && typeof overlay === 'object') walk(overlay, []);
  return { strings: out, bad };
}

const _cache = new Map();

/** The flattened overlay for one pack and language, or null. Cached per process. */
function loadOverlay(code, lang, { dir = I18N_DIR, fresh = false } = {}) {
  const l = normaliseLanguage(lang);
  if (!l || l === 'en' || !/^[a-z0-9_]+$/.test(String(code))) return null;
  const file = path.join(dir, l, `${code}.json`);
  if (!fresh && _cache.has(file)) return _cache.get(file);
  let value = null;
  try {
    if (fs.existsSync(file)) value = flattenOverlay(JSON.parse(fs.readFileSync(file, 'utf8'))).strings;
  } catch (e) {
    // A broken overlay must not stop a practice being configured: it falls back to English,
    // and check-pack-translations.js is where the breakage is reported.
    console.error(`[packTranslations] cannot read ${file}: ${e.message}`);
    value = null;
  }
  _cache.set(file, value);
  return value;
}

/**
 * Localise a (possibly merged) English pack definition.
 *
 * @param {object} def     the English definition — not modified
 * @param {string[]} codes pack codes whose overlays may supply strings, primary first
 * @param {string} lang    target language
 * @returns {{ definition, language, translated, total, terminologyByLanguage }}
 *
 * Every item gets `sourceKey` (its English natural key), which is what the apply engine
 * stores and matches on, so a practice's rows stay recognisable whatever language they were
 * written in. Offerings also get `categoryLabel` — their category's name in `lang`.
 * Form fields get `translations` (label per other language) for DynamicFormRenderer.
 */
function localizeDefinition(def, codes, lang, opts = {}) {
  const l = normaliseLanguage(lang) || 'en';
  const overlaysFor = (lg) => (lg === 'en' ? [] : codes.map((c) => loadOverlay(c, lg, opts)).filter(Boolean));
  const overlays = overlaysFor(l);
  const lookupIn = (list, pathKey) => {
    for (const o of list) { const v = o.get(pathKey); if (typeof v === 'string' && v.trim()) return v; }
    return null;
  };
  let total = 0;
  let translated = 0;
  const tr = (english, ...parts) => {
    if (typeof english !== 'string' || !english) return english;
    total++;
    const v = lookupIn(overlays, P(...parts));
    if (v) { translated++; return v; }
    return english;
  };

  const out = JSON.parse(JSON.stringify(def || {}));
  if (out.label) out.label = tr(out.label, 'label');
  if (out.description) out.description = tr(out.description, 'description');

  // Terminology overrides UI strings, and the UI language is per user — so every language's
  // version is produced, and the shell picks the one matching the person's UI language.
  const terminologyByLanguage = {};
  for (const lg of SUPPORTED_LANGUAGES) {
    const list = overlaysFor(lg);
    const map = {};
    for (const [k, v] of Object.entries((def && def.terminology) || {})) {
      if (typeof v !== 'string') continue;
      map[k] = (lg !== 'en' && lookupIn(list, P('terminology', k))) || v;
    }
    terminologyByLanguage[lg] = map;
  }
  if (out.terminology) {
    for (const k of Object.keys(out.terminology)) out.terminology[k] = tr(out.terminology[k], 'terminology', k);
  }

  const otherLangs = SUPPORTED_LANGUAGES.filter((x) => x !== l).map((x) => [x, overlaysFor(x)]);

  for (const [section, { key, text }] of Object.entries(ITEM_SECTIONS)) {
    for (const item of out[section] || []) {
      const id = item[key];
      item.sourceKey = id;
      for (const prop of text) {
        if (typeof item[prop] === 'string') item[prop] = tr(item[prop], section, String(id), prop);
      }
      if (section === 'offerings' && item.categoryName) {
        item.categoryLabel = lookupIn(overlays, P('serviceCategories', item.categoryName, 'name')) || item.categoryName;
      }
      if (section === 'formTemplates') {
        if (l !== 'en') item.languages = [l];
        item.fields = (item.fields || []).map((field) => {
          const f = { ...field };
          const english = field.label;
          for (const prop of FIELD_TEXT) {
            if (typeof f[prop] === 'string') f[prop] = tr(f[prop], section, String(id), 'fields', field.id, prop);
          }
          if (Array.isArray(f.options)) {
            f.options = f.options.map((o) => (typeof o === 'string'
              ? tr(o, section, String(id), 'fields', field.id, 'options', o) : o));
          }
          // Labels in the other languages too, so a patient whose portal is in another
          // language still reads the questions in theirs (options stay in the practice's
          // language: they are the stored values).
          if (typeof english === 'string' && english) {
            const translations = { ...(field.translations || {}) };
            for (const [lg, list] of otherLangs) {
              const v = lg === 'en' ? english : lookupIn(list, P(section, String(id), 'fields', field.id, 'label'));
              if (v) translations[lg] = v;
            }
            if (Object.keys(translations).length) f.translations = translations;
          }
          return f;
        });
      }
    }
  }

  return { definition: out, language: l, translated, total, terminologyByLanguage };
}

/** Placeholders such as {name} or %s, and codes such as PHQ-9 or A1c: must survive translation. */
const PROTECTED = /\{[A-Za-z0-9_]+\}|%[sd]|\b(?:[A-Z][A-Za-z]{0,4}-?\d[\w.]*|\d{5})\b/g;
const protectedTokens = (s) => (String(s).match(PROTECTED) || []).sort();

/** English packs on disk, grouped by code (every version: an overlay may serve any). */
function readEnglishPacks(dir = PACK_DIR) {
  const by = {};
  for (const f of fs.readdirSync(dir).filter((x) => /\.v\d+\.json$/.test(x))) {
    const pack = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    (by[pack.code] = by[pack.code] || []).push(pack);
  }
  return by;
}

/**
 * Check every overlay against the English packs.
 *
 * Returns { packs: [{ code, language, total, translated, missing: [path], unknown: [path],
 * invalid: [message] }], errors } — `errors` counts unknown keys, malformed values, overlays
 * for packs or languages that do not exist, and codes/placeholders lost in translation.
 * Missing strings are reported, not errors: they fall back to English.
 */
function checkTranslations({ packDir = PACK_DIR, i18nDir = I18N_DIR } = {}) {
  const english = readEnglishPacks(packDir);
  const report = { packs: [], errors: 0, stray: [] };
  const langDirs = fs.existsSync(i18nDir) ? fs.readdirSync(i18nDir) : [];
  for (const d of langDirs) {
    if (!OVERLAY_LANGUAGES.includes(d)) { report.stray.push(`${d}/ is not a supported overlay language (${OVERLAY_LANGUAGES.join(', ')})`); report.errors++; }
  }
  for (const lang of OVERLAY_LANGUAGES) {
    const ldir = path.join(i18nDir, lang);
    const files = fs.existsSync(ldir) ? fs.readdirSync(ldir).filter((f) => f.endsWith('.json')) : [];
    for (const f of files) {
      const code = f.replace(/\.json$/, '');
      if (!english[code]) { report.stray.push(`${lang}/${f}: no English pack "${code}"`); report.errors++; }
    }
    for (const code of Object.keys(english).sort()) {
      const source = new Map();
      english[code].forEach((p) => flattenPack(p, source));
      const entry = { code, language: lang, total: source.size, translated: 0, missing: [], unknown: [], invalid: [] };
      const file = path.join(ldir, `${code}.json`);
      if (!fs.existsSync(file)) {
        entry.missing = [...source.keys()];
        report.packs.push(entry);
        continue;
      }
      let parsed;
      try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
        entry.invalid.push(`not valid JSON: ${e.message}`);
        report.errors++;
        report.packs.push(entry);
        continue;
      }
      if (parsed.code !== undefined && parsed.code !== code) entry.invalid.push(`"code" is ${parsed.code}, expected ${code}`);
      if (parsed.language !== undefined && parsed.language !== lang) entry.invalid.push(`"language" is ${parsed.language}, expected ${lang}`);
      const { strings, bad } = flattenOverlay(parsed);
      bad.forEach((b) => entry.invalid.push(`${b} must be a string or an object`));
      for (const [k, v] of strings) {
        if (!source.has(k)) { entry.unknown.push(k); continue; }
        if (!v.trim()) { entry.invalid.push(`${k} is empty`); continue; }
        // Every code or placeholder in the English must survive (naming an instrument the
        // English only implies, e.g. "PHQ-9" in a description, is fine).
        const want = protectedTokens(source.get(k));
        const got = protectedTokens(v);
        const lost = want.filter((tok) => { const i = got.indexOf(tok); if (i < 0) return true; got.splice(i, 1); return false; });
        if (lost.length) {
          entry.invalid.push(`${k} must keep ${lost.join(', ')}`);
          continue;
        }
        entry.translated++;
      }
      for (const k of source.keys()) if (!strings.has(k)) entry.missing.push(k);
      // Two different items must not end up with the same name in one table: the name is
      // unique for appointment types, and the apply engine finds rows by it.
      for (const pack of english[code]) {
        for (const section of ['serviceCategories', 'appointmentTypes', 'offerings']) {
          const seen = new Map();
          for (const item of pack[section] || []) {
            const shown = strings.get(P(section, item.name, 'name')) || item.name;
            const k2 = shown.trim().toLowerCase();
            if (seen.has(k2) && seen.get(k2) !== item.name) {
              entry.invalid.push(`${section}: "${seen.get(k2)}" and "${item.name}" are both "${shown}" in v${pack.version}`);
            } else seen.set(k2, item.name);
          }
        }
      }
      report.errors += entry.unknown.length + entry.invalid.length;
      report.packs.push(entry);
    }
  }
  return report;
}

module.exports = {
  I18N_DIR,
  SUPPORTED_LANGUAGES,
  OVERLAY_LANGUAGES,
  ITEM_SECTIONS,
  normaliseLanguage,
  flattenPack,
  flattenOverlay,
  loadOverlay,
  localizeDefinition,
  checkTranslations,
  readEnglishPacks,
};
