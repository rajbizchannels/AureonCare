#!/usr/bin/env node
/**
 * Builds the eight specialty brochures: one self-contained web page and one A4 PDF per audience.
 *
 *   node docs/marketing/specialty-brochures/build.js            all audiences, HTML + PDF
 *   node docs/marketing/specialty-brochures/build.js dental     one audience
 *   node docs/marketing/specialty-brochures/build.js --html-only
 *
 * Content: audiences.js (claims checked against the code — see README.md).
 * Facts strip: counted from backend/data/specialty-packs/<pack>.v1.json at build time.
 * Screens: assets/screens/<name>.png — captures of synthetic demo practices.
 * Photos: assets/photos/<slot>.jpg, described in photos/manifest.json. A slot with no file renders as
 *   a labelled placeholder (and the build says so), so the layout can be reviewed before photos exist.
 * Fonts and logo are shared with the executive brief.
 *
 * Like the executive brief, the build refuses to write a PDF if any page would clip its content.
 */
const fs = require('fs');
const path = require('path');
const { AUDIENCES, SHARED } = require('./audiences');

const HERE = __dirname;
const EXEC = path.join(HERE, '..', 'executive-brochure', 'assets');
const PACKS = path.join(HERE, '..', '..', '..', 'backend', 'data', 'specialty-packs');
const OUT = path.join(HERE, 'out');
const manifest = JSON.parse(fs.readFileSync(path.join(HERE, 'photos', 'manifest.json'), 'utf8')).slots;

const LATIN = 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD';
const FACES = [
  ['Bricolage Grotesque', 'normal', '500 800', 'bricolage-grotesque.woff2'],
  ['Source Serif 4', 'normal', '400 700', 'source-serif-4.woff2'],
  ['Source Serif 4', 'italic', '400', 'source-serif-4-italic.woff2'],
  ['IBM Plex Mono', 'normal', '400', 'ibm-plex-mono-400.woff2'],
  ['IBM Plex Mono', 'normal', '500', 'ibm-plex-mono-500.woff2'],
];
const dataUri = (file, type) => `data:${type};base64,${fs.readFileSync(file).toString('base64')}`;
const fonts = () => FACES.map(([f, st, w, file]) => `@font-face{font-family:'${f}';font-style:${st};font-weight:${w};font-display:swap;src:url(${dataUri(path.join(EXEC, 'fonts', file), 'font/woff2')}) format('woff2');unicode-range:${LATIN};}`).join('\n');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const missingPhotos = new Set();
function screen(name) {
  const file = path.join(HERE, 'assets', 'screens', `${name}.png`);
  if (!fs.existsSync(file)) throw new Error(`Missing screen: assets/screens/${name}.png`);
  return dataUri(file, 'image/png');
}
function photo(slot, cls = '') {
  const m = manifest[slot];
  if (!m) throw new Error(`Photo slot not in manifest: ${slot}`);
  for (const ext of ['jpg', 'jpeg', 'png', 'webp']) {
    const file = path.join(HERE, 'assets', 'photos', `${slot}.${ext}`);
    if (fs.existsSync(file)) {
      const type = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
      return `<div class="photo ${cls}"><img src="${dataUri(file, type)}" alt="${esc(m.brief)}"></div>`;
    }
  }
  missingPhotos.add(slot);
  return `<div class="photo ${cls} missing" role="img" aria-label="Photo to come: ${esc(m.brief)}"><span class="ph-k">Photo · ${esc(slot)}</span><span class="ph-b">${esc(m.brief)}</span></div>`;
}

function packFacts(code) {
  const p = JSON.parse(fs.readFileSync(path.join(PACKS, `${code}.v1.json`), 'utf8'));
  const cs = p.codeSets || {};
  const codes = Object.values(cs).reduce((n, v) => n + (Array.isArray(v) ? v.length : Object.keys(v || {}).length), 0);
  return [
    [(p.offerings || []).length, 'starter services, priced by you', 'gold'],
    [(p.appointmentTypes || []).length, 'appointment types ready to book', 'teal'],
    [(p.formTemplates || []).length, 'specialty forms included', ''],
    [codes, 'common ICD-10 and CPT codes pre-selected', ''],
  ];
}

function credits(a) {
  const slots = [a.hero, a.scene.photo];
  const used = slots.map((s) => manifest[s]).filter((m) => m && m.author);
  if (!used.length) return '';
  return `<p class="credits">Photos: ${used.map((m) => `${esc(m.author)}${m.license ? ` (${esc(m.license)})` : ''}`).join(' · ')}</p>`;
}

const plans = `
  <div class="plans">
    <div class="plan"><span class="step">Essentials</span><h3>€49<small> / month</small></h3><p>One provider, one location, 10&nbsp;GB of files.</p></div>
    <div class="plan"><span class="step">Pro</span><h3>€79<small> / month</small></h3><p>Three providers included (up to ten), up to three locations, 50&nbsp;GB.</p></div>
    <div class="plan own"><span class="step">Enterprise</span><h3>€119<small> / month</small></h3><p>Five providers and three locations included, no upper limit, 200&nbsp;GB.</p></div>
  </div>`;

function render(a) {
  const facts = packFacts(a.pack);
  const folio = (n) => `<div class="folio"><span>AureonCare · for ${esc(a.audience)}</span><span>0${n} / 04</span></div>`;
  return `<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>AureonCare for ${esc(a.audience)}</title>
<style>
${fonts()}
${CSS}
</style>
<main class="brief">
  <section class="sheet ink cover" aria-label="Cover">
    <div class="sheet-in">
      <img class="logo" src="${dataUri(path.join(EXEC, 'logo.png'), 'image/png')}" alt="AureonCare — Health, Efficiency, Growth">
      <div class="headline">
        <p class="kicker">AureonCare for ${esc(a.audience)}</p>
        <h1>${a.title}</h1>
        <p class="lede">${a.lede}</p>
      </div>
      ${photo(a.hero, 'hero')}
      <div class="audience"><p>Practice software · booking to payment, one record</p><p><b>app.aureoncare.tech</b></p></div>
    </div>
  </section>

  <section class="sheet" aria-label="In the room">
    <div class="sheet-in">
      <p class="kicker">In the room</p>
      <h2>${a.scene.h2}</h2>
      <p class="lede">${a.scene.lede}</p>
      <div class="pair">
        <figure>${photo(a.scene.photo, 'scene')}</figure>
        <figure><div class="screen"><img src="${screen(a.scene.screen)}" alt="${esc(a.scene.caption.replace(/<[^>]+>/g, ''))}"></div><figcaption>${a.scene.caption}</figcaption></figure>
      </div>
      <ol class="route">
        ${a.route.map(([h, p], i) => `<li class="stop"><span class="n">0${i + 1}</span><h3>${h}</h3><p>${p}</p></li>`).join('\n        ')}
      </ol>
      <div class="facts">
        ${facts.map(([n, l, c]) => `<div class="fact"><span class="num ${c}">${n}</span><span class="lbl">${l}</span></div>`).join('\n        ')}
      </div>
      <p class="note">Starter content from the ${esc(a.specialty)} specialty set: a draft you review, edit and price before use.</p>
      ${folio(2)}
    </div>
  </section>

  <section class="sheet" aria-label="Built for your practice">
    <div class="sheet-in">
      <p class="kicker">Built for ${esc(a.audience.toLowerCase())}</p>
      <h2>What it does for your practice.</h2>
      <div class="features">
        ${a.features.map(([h, p]) => `<div class="feature"><h3>${h}</h3><p>${p}</p></div>`).join('\n        ')}
      </div>
      <figure class="band"><div class="screen"><img src="${screen(a.second.screen)}" alt="${esc(a.second.caption.replace(/<[^>]+>/g, ''))}"></div><figcaption>${a.second.caption}</figcaption></figure>
      ${folio(3)}
    </div>
  </section>

  <section class="sheet" aria-label="The whole practice">
    <div class="sheet-in">
      <p class="kicker">And the rest of the practice</p>
      <h2>One record from the first booking to the last payment.</h2>
      <div class="features three">
        ${SHARED.map(([h, p]) => `<div class="feature"><h3>${h}</h3><p>${p}</p></div>`).join('\n        ')}
      </div>
      <div class="split">
        <div class="stack">
          <p class="kicker">Plans · per practice</p>
          ${plans}
          <p class="note">Extra providers and locations can be added on Pro and Enterprise. Prices in euros, per month.</p>
        </div>
        <div class="honest">
          <p class="kicker">Straight answers</p>
          <ul>${a.gaps.map((g) => `<li>${g}</li>`).join('')}<li>Audit trail of every view and change, roles and permissions, and two-step sign-in, in every plan.</li></ul>
        </div>
      </div>
      <div class="cta">
        <div><h3>See it with your own services.</h3><p>Sign up online, choose ${esc(a.specialty)} as your specialty, and the starter set is ready to review.</p></div>
        <p class="url">app.aureoncare.tech</p>
      </div>
      <p class="note">Screens show demo practices with invented patients. ${credits(a).replace(/<\/?p[^>]*>/g, '')}</p>
      ${folio(4)}
    </div>
  </section>
</main>`;
}

const CSS = `
:root{--ink:#041016;--paper:#f3f7f6;--paper-deep:#e3edeb;--gold:#f0b000;--gold-text:#9a6f00;--teal:#00b0a0;--teal-text:#00756a;--text:#0c2026;--muted:#4a5f66;--rule:#c8d7d4;--on-ink:#eaf3f2;--on-ink-muted:#93abaa;--desk:#c3d1cf;
--f-display:'Bricolage Grotesque','Avenir Next','Segoe UI',system-ui,sans-serif;--f-body:'Source Serif 4',Georgia,serif;--f-mono:'IBM Plex Mono',ui-monospace,Menlo,monospace;color-scheme:light}
*{box-sizing:border-box}
body{margin:0;background:var(--desk);color:var(--text);font-family:var(--f-body);font-size:13px;line-height:1.5;-webkit-font-smoothing:antialiased}
img{max-width:100%;display:block}
h1,h2,h3,p,ul,ol,figure{margin:0}ul,ol{padding:0;list-style:none}
.brief{display:flex;flex-direction:column;align-items:center;gap:36px;padding:40px 16px 72px}
.sheet{width:100%;max-width:210mm;min-height:297mm;background:var(--paper);position:relative;overflow:hidden;display:flex;flex-direction:column;box-shadow:0 22px 44px -22px rgba(4,16,22,.45)}
.sheet.ink{background:var(--ink);color:var(--on-ink)}
.sheet-in{position:relative;z-index:1;flex:1;display:flex;flex-direction:column;gap:18px;padding:15mm 15mm 11mm;min-width:0}
.folio{margin-top:auto;display:flex;justify-content:space-between;gap:16px;padding-top:12px;border-top:1px solid var(--rule);font:500 9.5px/1 var(--f-mono);letter-spacing:.12em;text-transform:uppercase;color:var(--muted)}
.kicker{font:500 10.5px/1.2 var(--f-mono);letter-spacing:.14em;text-transform:uppercase;color:var(--teal-text)}
.ink .kicker{color:var(--gold)}
h1,h2,h3{font-family:var(--f-display);text-wrap:balance;color:inherit}
h1{font-size:56px;line-height:.98;font-weight:800;letter-spacing:-.03em}
h1 .gold{color:var(--gold)}
h2{font-size:30px;line-height:1.08;font-weight:750;letter-spacing:-.022em;max-width:24ch}
h3{font-size:15px;line-height:1.25;font-weight:680}
.lede{font-size:15px;line-height:1.5;color:var(--muted);max-width:64ch}
.ink .lede{color:var(--on-ink-muted);font-size:16px;max-width:52ch}
.cover .sheet-in{gap:0}
.cover .logo{width:190px}
.cover .headline{margin-top:12mm;display:flex;flex-direction:column;gap:16px}
.photo{position:relative;overflow:hidden;border-radius:10px;background:var(--paper-deep)}
.photo img{width:100%;height:100%;object-fit:cover}
.photo.hero{margin-top:10mm;height:108mm;border:1px solid rgba(234,243,242,.14)}
.photo.scene{aspect-ratio:4/5}
.photo.missing{display:flex;flex-direction:column;justify-content:flex-end;gap:6px;padding:16px;border:2px dashed var(--teal);background:repeating-linear-gradient(135deg,rgba(0,176,160,.07) 0 12px,transparent 12px 24px)}
.ink .photo.missing{background-color:rgba(0,176,160,.06)}
.ph-k{font:500 9.5px/1 var(--f-mono);letter-spacing:.12em;text-transform:uppercase;color:var(--teal-text)}
.ink .ph-k{color:var(--teal)}
.ph-b{font-size:12px;line-height:1.4;max-width:44ch}
.cover .audience{margin-top:auto;padding-top:8mm;display:flex;justify-content:space-between;gap:24px;flex-wrap:wrap}
.cover .audience p{font:500 10.5px/1.6 var(--f-mono);letter-spacing:.12em;text-transform:uppercase;color:var(--on-ink-muted)}
.cover .audience p b{color:var(--on-ink);font-weight:500}
.screen{background:var(--ink);padding:5px;border-radius:9px}
.screen img{width:100%;border-radius:5px}
figcaption{margin-top:7px;font:400 9.5px/1.35 var(--f-mono);color:var(--muted)}
figcaption b{font-weight:500;color:var(--text)}
.pair{display:grid;grid-template-columns:minmax(0,.8fr) minmax(0,1.4fr);gap:16px;align-items:start}
.pair .screen img{max-height:112mm;object-fit:cover;object-position:left top}
.route{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:0 14px;position:relative;padding-top:24px}
.route::before{content:"";position:absolute;left:6px;right:6px;top:7px;height:3px;border-radius:2px;background:linear-gradient(90deg,var(--gold),var(--teal))}
.stop{position:relative;display:flex;flex-direction:column;gap:4px;min-width:0}
.stop::before{content:"";position:absolute;top:-23px;left:0;width:15px;height:15px;border-radius:50%;background:var(--paper);border:3px solid var(--teal)}
.stop:first-child::before{border-color:var(--gold)}
.stop .n{font:500 9.5px/1 var(--f-mono);letter-spacing:.12em;color:var(--muted)}
.stop h3{font-size:16px}.stop p{font-size:11.4px;line-height:1.42}
.facts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px 18px;padding-block:14px;border-block:1px solid var(--rule)}
.fact{display:flex;flex-direction:column;gap:4px}
.fact .num{font:800 34px/1 var(--f-display);letter-spacing:-.03em}
.fact .num.gold{color:var(--gold-text)}.fact .num.teal{color:var(--teal-text)}
.fact .lbl{font:500 9.5px/1.35 var(--f-mono);letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.features{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 26px}
.features.three{grid-template-columns:repeat(3,minmax(0,1fr))}
.feature{display:flex;flex-direction:column;gap:5px;padding-top:10px;border-top:1px solid var(--rule);min-width:0}
.feature p{font-size:12.3px;line-height:1.48}
.features.three .feature p{font-size:11.6px}
.band .screen img{max-height:138mm;object-fit:cover;object-position:left top}
.split{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:20px;align-items:start}
.stack{display:flex;flex-direction:column;gap:10px}
.plans{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border:1px solid var(--rule)}
.plan{display:flex;flex-direction:column;gap:5px;padding:12px}
.plan+.plan{border-left:1px solid var(--rule)}
.plan .step{font:500 9.5px/1 var(--f-mono);letter-spacing:.12em;text-transform:uppercase;color:var(--muted)}
.plan h3{font-size:22px}.plan h3 small{font-size:11px;font-weight:500;color:var(--muted)}
.plan p{font-size:11px;line-height:1.4}
.plan.own{background:var(--ink);color:var(--on-ink)}.plan.own .step{color:var(--gold)}.plan.own h3 small{color:var(--on-ink-muted)}
.honest{display:flex;flex-direction:column;gap:8px;padding:14px;background:var(--paper-deep);border-radius:8px}
.honest li{font-size:11.6px;line-height:1.42;padding-left:14px;position:relative}
.honest li+li{margin-top:6px}
.honest li::before{content:"";position:absolute;left:0;top:7px;width:6px;height:6px;border-radius:50%;background:var(--gold)}
.cta{display:flex;justify-content:space-between;align-items:center;gap:20px;padding:16px 18px;background:var(--ink);color:var(--on-ink);border-radius:10px}
.cta p{font-size:12px;color:var(--on-ink-muted);margin-top:4px;max-width:52ch}
.cta .url{font:600 20px/1.2 var(--f-display);color:var(--gold);white-space:nowrap}
.note{font:400 9.3px/1.5 var(--f-mono);color:var(--muted)}
@media (max-width:760px){.sheet{min-height:0}.sheet-in{padding:28px 18px 18px}h1{font-size:40px}h2{font-size:25px}.pair,.features,.features.three,.split,.facts,.plans{grid-template-columns:minmax(0,1fr)}.plan+.plan{border-left:0;border-top:1px solid var(--rule)}.route{grid-template-columns:minmax(0,1fr);gap:16px;padding-top:0;padding-left:28px}.route::before{left:7px;right:auto;top:4px;bottom:4px;width:3px;height:auto}.stop::before{top:2px;left:-28px}.photo.hero{height:60vw}.cta{flex-direction:column;align-items:flex-start}}
@page{size:A4;margin:0}
@media print{body{background:var(--paper)}.brief{padding:0;gap:0}.sheet{width:210mm;max-width:none;height:297mm;min-height:0;box-shadow:none;break-after:page}.sheet:last-child{break-after:auto}}
`;

const asDocument = (fragment) => '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body{margin:0}</style></head><body>' + fragment + '</body></html>';

async function renderPdf(browser, fragment, out) {
  const page = await browser.newPage();
  try {
    await page.setContent(asDocument(fragment), { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.emulateMedia({ media: 'print' });
    const clipped = await page.evaluate(() => Array.from(document.querySelectorAll('.sheet')).map((s, i) => {
      const inner = s.querySelector('.sheet-in'); return { page: i + 1, label: s.getAttribute('aria-label'), over: inner ? inner.scrollHeight - inner.clientHeight : 0 };
    }).filter((s) => s.over > 1));
    if (clipped.length) {
      for (const c of clipped) console.error(`  ✗ ${path.basename(out)} page ${c.page} (${c.label}) overflows by ${c.over}px`);
      throw new Error('Content would be clipped in print. Tighten those sheets and rebuild.');
    }
    await page.pdf({ path: out, preferCSSPageSize: true, printBackground: true });
  } finally { await page.close(); }
}

(async () => {
  const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const htmlOnly = process.argv.includes('--html-only');
  fs.mkdirSync(OUT, { recursive: true });
  const list = AUDIENCES.filter((a) => !only.length || only.includes(a.key));
  let browser = null;
  if (!htmlOnly) browser = await require('playwright').chromium.launch();
  try {
    for (const a of list) {
      const html = render(a);
      const htmlFile = path.join(OUT, `${a.file}.html`);
      fs.writeFileSync(htmlFile, html);
      let line = `  ${a.key.padEnd(14)} html ${(Buffer.byteLength(html) / 1048576).toFixed(2)} MB`;
      if (browser) { const pdf = path.join(OUT, `${a.file}.pdf`); await renderPdf(browser, html, pdf); line += `  pdf ${(fs.statSync(pdf).size / 1048576).toFixed(2)} MB`; }
      console.log(line);
    }
  } finally { if (browser) await browser.close(); }
  if (missingPhotos.size) console.log(`\n  ${missingPhotos.size} photo slot(s) are placeholders: ${[...missingPhotos].join(', ')}\n  See photos/manifest.json and run fetch-photos.js once photos are chosen.`);
})().catch((e) => { console.error(`\n${e.message}`); process.exit(1); });
