#!/usr/bin/env node
// Darkens coloured backgrounds that carry white text until they meet WCAG AA (4.5:1).
//
// For every class string that contains `text-white`, each `bg-`, `from-`, `via-` and `to-` colour of a
// Tailwind hue is moved up to the lightest shade where white text passes, and its `hover:` shade to one
// step darker than that. Strings without white text, neutral greys that already pass, and shades that
// already pass are left alone. Run from frontend/:  node scripts/darken-white-text-buttons.js [--dry]
//
// Minimum passing shade per hue for white text (contrast of #fff on Tailwind 3 colours):
//   blue 600 (5.2)  sky 700 (5.0)  cyan 700 (5.4)  teal 700 (5.5)  emerald 700 (5.5)  green 700 (5.0)
//   lime 800 (5.4)  yellow 700 (4.9) amber 700 (5.0) orange 700 (5.2) red 600 (4.8)  rose 600 (4.7)
//   pink 600 (4.7)  fuchsia 600 (4.6) purple 600 (5.4) violet 600 (5.7) indigo 600 (6.3)
//   gray/slate/zinc/neutral/stone 500 (4.8)
const fs = require('fs');
const path = require('path');

const MIN = { blue: 600, sky: 700, cyan: 700, teal: 700, emerald: 700, green: 700, lime: 800, yellow: 700, amber: 700,
  orange: 700, red: 600, rose: 600, pink: 600, fuchsia: 600, purple: 600, violet: 600, indigo: 600,
  gray: 500, slate: 500, zinc: 500, neutral: 500, stone: 500 };
const HUES = Object.keys(MIN).join('|');
const dry = process.argv.includes('--dry');
const root = path.join(__dirname, '..', 'src');

const fix = (cls) => {
  if (!/(^|\s)text-white(\s|$)/.test(cls)) return cls;
  return cls.replace(new RegExp(`(^|\\s)((?:hover:|focus:|active:|group-hover:)?)(bg|from|via|to)-(${HUES})-(\\d{2,3})(?=(?:\\/\\d+)?(?:\\s|$))`, 'g'),
    (m, sp, variant, kind, hue, shade) => {
      const n = Number(shade); const min = MIN[hue];
      if (n >= 950 || n < 300 && kind === 'bg' && !variant) return m; // pale tints are not button fills
      const want = variant ? Math.max(n, min + 100) : Math.max(n, min);
      return want === n ? m : `${sp}${variant}${kind}-${hue}-${Math.min(want, 900)}`;
    });
};

let files = 0; let edits = 0;
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
  const p = path.join(d, e.name);
  if (e.isDirectory()) return walk(p);
  if (!/\.(js|jsx|tsx?)$/.test(e.name) || /\.test\./.test(e.name)) return;
  const src = fs.readFileSync(p, 'utf8');
  let n = 0;
  // Every string literal and template-literal chunk is a candidate class string.
  const out = src.replace(/(['"`])((?:\\.|(?!\1)[^\\\n])*?)\1/g, (m, q, body) => {
    if (!body.includes('text-white')) return m;
    // Template literals: fix each static run between ${...} on its own, and the whole when it is static.
    const fixed = q === '`' ? body.split(/(\$\{[^}]*\})/).map((part) => (part.startsWith('${') ? part.replace(/(['"])([^'"]*)\1/g, (mm, qq, b) => qq + fix(b) + qq) : fix(part))).join('') : fix(body);
    if (fixed !== body) n += 1;
    return q + fixed + q;
  });
  if (n) { files += 1; edits += n; if (!dry) fs.writeFileSync(p, out); else console.log(`${String(n).padStart(4)}  ${path.relative(root, p)}`); }
});
walk(root);
console.log(`${dry ? 'Would change' : 'Changed'} ${edits} class string(s) in ${files} file(s).`);
