#!/usr/bin/env node
/**
 * Fetches one freely licensed photo per slot from Wikimedia Commons, using the
 * search briefs in photo-sources.json. Only CC0, public-domain, CC BY and
 * CC BY-SA files are kept, and each kept file's licence, author and source page
 * are written to photos/CREDITS.json for attribution.
 *
 *   NODE_PATH=$(npm root -g) node docs/marketing/audience-brochures/fetch-photos.js
 *
 * Model releases are NOT verified by this script. Review each photo by eye,
 * and remove any where a identifiable person's consent to marketing use is
 * doubtful, before publishing.
 */
const fs = require('fs');
const path = require('path');
const HERE = __dirname;
const PHOTOS = path.join(HERE, 'photos');
const API = 'https://commons.wikimedia.org/w/api.php';
const UA = 'AureonCareBrochureBuild/1.0 (marketing brochure build; contact: repository maintainers)';
const ALLOWED = /^(cc0|public domain|pd|cc by|cc by-sa)/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const strip = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

async function api(params, tries = 5) {
  const url = `${API}?${new URLSearchParams({ format: 'json', origin: '*', ...params })}`;
  for (let i = 0; i < tries; i++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (res.status === 429) { await sleep(8000 * (i + 1)); continue; }
    if (!res.ok) throw new Error(`Commons API HTTP ${res.status}`);
    return res.json();
  }
  throw new Error('Commons API still rate-limited after retries');
}

async function pick(query) {
  const search = await api({ action: 'query', list: 'search', srsearch: `${query} filetype:bitmap`, srnamespace: '6', srlimit: '12' });
  await sleep(2000);
  for (const hit of search.query.search) {
    const info = await api({ action: 'query', titles: hit.title, prop: 'imageinfo', iiprop: 'url|extmetadata|size|mime', iiurlwidth: '1200' });
    await sleep(2000);
    const page = Object.values(info.query.pages)[0];
    const ii = page.imageinfo && page.imageinfo[0];
    if (!ii || !/^image\/jpeg/.test(ii.mime) || ii.width < 1000) continue;
    const meta = ii.extmetadata || {};
    const licence = strip(meta.LicenseShortName && meta.LicenseShortName.value);
    if (!ALLOWED.test(licence)) continue;
    return {
      title: hit.title, licence, author: strip(meta.Artist && meta.Artist.value) || 'unknown',
      sourcePage: ii.descriptionurl, thumbUrl: ii.thumburl || ii.url,
    };
  }
  return null;
}

(async () => {
  const brief = JSON.parse(fs.readFileSync(path.join(HERE, 'photo-sources.json'), 'utf8'));
  const credits = {};
  for (const [slug, slots] of Object.entries(brief.sources)) {
    for (const [slot, { search }] of Object.entries(slots)) {
      const chosen = await pick(search);
      if (!chosen) { console.log(`  - ${slug}-${slot}: no free-licence match for "${search}"`); continue; }
      const res = await fetch(chosen.thumbUrl, { headers: { 'User-Agent': UA } });
      if (!res.ok) { console.log(`  - ${slug}-${slot}: download HTTP ${res.status}`); continue; }
      fs.writeFileSync(path.join(PHOTOS, `${slug}-${slot}.jpg`), Buffer.from(await res.arrayBuffer()));
      credits[`${slug}-${slot}`] = { ...chosen, query: search };
      console.log(`  ✓ ${slug}-${slot}  ${chosen.licence}  ${chosen.title}`);
    }
  }
  fs.writeFileSync(path.join(PHOTOS, 'CREDITS.json'), JSON.stringify(credits, null, 2) + '\n');
})().catch((e) => { console.error(e.message); process.exit(1); });
