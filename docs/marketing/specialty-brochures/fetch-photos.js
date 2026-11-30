#!/usr/bin/env node
/**
 * Downloads the chosen photos into assets/photos/<slot>.<ext>.
 *
 * For each slot in photos/manifest.json that has a "download" URL, fetch it (skipping slots that
 * already have a file unless --force) and check that it is an image. Fill "page", "author" and
 * "license" for every photo: the build prints the credits on the back page, and CC BY / CC BY-SA
 * photos must be credited.
 *
 *   node docs/marketing/specialty-brochures/fetch-photos.js [--force]
 *
 * Run it where the photo hosts are reachable (e.g. images.unsplash.com, images.pexels.com,
 * upload.wikimedia.org). This repository's cloud sessions may block them.
 */
const fs = require('fs');
const path = require('path');

const HERE = __dirname;
const DIR = path.join(HERE, 'assets', 'photos');
const { slots } = JSON.parse(fs.readFileSync(path.join(HERE, 'photos', 'manifest.json'), 'utf8'));
const force = process.argv.includes('--force');
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

(async () => {
  fs.mkdirSync(DIR, { recursive: true });
  let got = 0; let todo = 0;
  for (const [slot, m] of Object.entries(slots)) {
    const existing = ['jpg', 'jpeg', 'png', 'webp'].map((e) => path.join(DIR, `${slot}.${e}`)).find((f) => fs.existsSync(f));
    if (!m.download) { if (!existing) { todo += 1; console.log(`  ·  ${slot.padEnd(18)} no photo chosen yet — ${m.brief}`); } continue; }
    if (existing && !force) { console.log(`  =  ${slot.padEnd(18)} already have ${path.basename(existing)}`); continue; }
    if (!m.author || !m.license) { console.log(`  !  ${slot.padEnd(18)} set "author" and "license" before using this photo`); continue; }
    const res = await fetch(m.download, { redirect: 'follow', headers: { 'User-Agent': 'AureonCare-brochure-build' } });
    const type = (res.headers.get('content-type') || '').split(';')[0];
    if (!res.ok || !EXT[type]) { console.log(`  ✗  ${slot.padEnd(18)} ${res.status} ${type || 'no content type'}`); continue; }
    if (existing) fs.unlinkSync(existing);
    const file = path.join(DIR, `${slot}.${EXT[type]}`);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    got += 1;
    console.log(`  ✓  ${slot.padEnd(18)} ${(fs.statSync(file).size / 1024).toFixed(0)} KB · ${m.author} (${m.license})`);
  }
  console.log(`\n${got} downloaded, ${todo} slot(s) still need a photo.`);
})().catch((e) => { console.error(e.message); process.exit(1); });
