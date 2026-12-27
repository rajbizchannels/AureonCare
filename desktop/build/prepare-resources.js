#!/usr/bin/env node
/**
 * Gathers everything the installer carries into desktop/resources/, for electron-builder:
 *
 *   backend/                 the AureonCare server, without tests, uploads or local settings
 *   node_modules/            the server's production dependencies (installed fresh, npm ci)
 *   web/                     the web app (frontend/build, which must be built first)
 *   pg/                      PostgreSQL for this platform, with links replaced by real files
 *   licence-public-key.pem   AureonCare's licence-checking key
 *   oauth-clients.json       AureonCare's Google/Microsoft desktop sign-in app ids
 *
 * The licence key comes from AC_LICENCE_PUBKEY_FILE, or is downloaded from
 * AC_LICENCE_PUBKEY_URL (default https://app.aureoncare.tech/api/self-hosted/public-key).
 *
 * Usage: node build/prepare-resources.js [--platform win32|darwin|linux] [--arch x64|arm64]
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : dflt; };
const platform = arg('platform', process.platform);
const arch = arg('arch', process.arch);
const desktop = path.join(__dirname, '..');
const repo = path.join(desktop, '..');
const out = path.join(desktop, 'resources');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const log = (m) => console.log(`[resources] ${m}`);

function copyDir(src, dst, skip = () => false) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (skip(s, e)) continue;
    // Links are copied as the files they point to: installers do not keep links reliably.
    const st = fs.statSync(s);
    if (st.isDirectory()) copyDir(s, d, skip);
    else { fs.copyFileSync(s, d); fs.chmodSync(d, st.mode); }
  }
}

/**
 * Leave out the parts of large packages the server never loads:
 *  - googleapis carries ~300 Google services; the server uses Calendar, Drive and OAuth2.
 *  - onnxruntime-web carries builds for browsers; the server loads one (see
 *    backend/services/fileSecurity/engines.js).
 *  - source maps, TypeScript sources and type definitions.
 */
const KEEP_GOOGLE = ['calendar', 'drive', 'oauth2'];
function trimDependencies(nm) {
  const g = path.join(nm, 'googleapis', 'build', 'src', 'apis');
  if (fs.existsSync(path.join(g, 'index.js'))) {
    for (const d of fs.readdirSync(g, { withFileTypes: true })) {
      if (d.isDirectory() && !KEEP_GOOGLE.includes(d.name)) fs.rmSync(path.join(g, d.name), { recursive: true, force: true });
    }
    const src = fs.readFileSync(path.join(g, 'index.js'), 'utf8').split('\n');
    const keep = (line) => {
      const m = line.match(/^const (\w+)_1 = require\("\.\/(\w+)"\);$/) || line.match(/^\s+(\w+): \w+_1\.VERSIONS,$/) || line.match(/^\s+(\w+) = \w+_1\.\w+;$/);
      return !m || KEEP_GOOGLE.includes(m[1]);
    };
    fs.writeFileSync(path.join(g, 'index.js'), src.filter(keep).join('\n'));
    for (const f of fs.readdirSync(g)) if (f.endsWith('.d.ts')) fs.rmSync(path.join(g, f), { force: true });
    // The package's front door also re-exports every service's types: keep only ours.
    const top = path.join(g, '..', 'index.js');
    const lines = fs.readFileSync(top, 'utf8').split('\n');
    const kept = [];
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^var \w+ = require\("\.\/apis\/(\w+)\//);
      if (m && !KEEP_GOOGLE.includes(m[1])) { i++; continue; } // and its defineProperty line
      kept.push(lines[i]);
    }
    fs.writeFileSync(top, kept.join('\n'));
  }
  const ort = path.join(nm, 'onnxruntime-web', 'dist');
  if (fs.existsSync(ort)) {
    const needed = new Set(['ort.node.min.js', 'ort.min.js', 'ort.js', 'ort.node.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm', 'package.json']);
    const main = require(path.join(nm, 'onnxruntime-web', 'package.json'));
    for (const v of Object.values(main.exports && main.exports['.'] && main.exports['.'].node || {})) needed.add(path.basename(String(v)));
    if (main.main) needed.add(path.basename(main.main));
    for (const f of fs.readdirSync(ort)) if (!needed.has(f)) fs.rmSync(path.join(ort, f), { recursive: true, force: true });
  }
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(map|ts|tsbuildinfo|md|markdown)$/i.test(e.name) && !/^license/i.test(e.name)) fs.rmSync(p, { force: true });
    }
  };
  walk(nm);
}

async function main() {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });

  // 1. The server.
  log('backend');
  const skipBackend = new Set(['node_modules', 'test', 'uploads', '.env', 'coverage']);
  copyDir(path.join(repo, 'backend'), path.join(out, 'backend'), (s) => {
    const rel = path.relative(path.join(repo, 'backend'), s).split(path.sep);
    return skipBackend.has(rel[0]) || /\.env(\..*)?$/.test(path.basename(s)) && !s.endsWith('.env.example');
  });

  // 2. Its production dependencies. Browser-only packages listed in the shared manifest are left out.
  log('server dependencies (npm ci --omit=dev)');
  const stage = path.join(out, '.deps');
  fs.mkdirSync(stage, { recursive: true });
  const pkg = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
  const browserOnly = ['react', 'react-dom', '@azure/msal-browser', '@azure/msal-react', '@react-oauth/google', 'react-google-oauth'];
  for (const k of browserOnly) delete pkg.dependencies[k];
  delete pkg.devDependencies; delete pkg.scripts;
  fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify(pkg, null, 2));
  fs.copyFileSync(path.join(repo, 'package-lock.json'), path.join(stage, 'package-lock.json'));
  // npm install (not ci) since the manifest was trimmed; the lockfile still pins every version.
  execFileSync(npm, ['install', '--omit=dev', '--omit=optional', '--no-audit', '--no-fund', '--ignore-scripts', '--os', platform === 'win32' ? 'win32' : platform, '--cpu', arch], { cwd: stage, stdio: 'inherit', shell: process.platform === 'win32' });
  fs.renameSync(path.join(stage, 'node_modules'), path.join(out, 'node_modules'));
  fs.rmSync(stage, { recursive: true, force: true });
  trimDependencies(path.join(out, 'node_modules'));
  // Native add-ons that are optional and would not load in the bundled runtime.
  for (const p of ['cpu-features', 'ssh2/lib/protocol/crypto/build']) fs.rmSync(path.join(out, 'node_modules', p), { recursive: true, force: true });

  // 3. The web app.
  log('web app');
  const web = path.join(repo, 'frontend', 'build');
  if (!fs.existsSync(path.join(web, 'index.html'))) throw new Error('Build the web app first: cd frontend && npm run build');
  copyDir(web, path.join(out, 'web'), (s) => s.endsWith('.map'));
  // The cloud page loads a Google font for the Google sign-in button, which installed servers
  // do not show: the installed app loads nothing from outside.
  const idx = path.join(out, 'web', 'index.html');
  fs.writeFileSync(idx, fs.readFileSync(idx, 'utf8').replace(/<link[^>]+fonts\.(googleapis|gstatic)\.com[^>]*>/g, ''));

  // 4. PostgreSQL for the target platform.
  const plat = { win32: 'windows', darwin: 'darwin', linux: 'linux' }[platform];
  const pgPkg = `@embedded-postgres/${plat}-${arch}`;
  log(`PostgreSQL (${pgPkg})`);
  let pgDir = path.join(desktop, 'node_modules', pgPkg, 'native');
  if (!fs.existsSync(pgDir)) {
    // Cross-building (e.g. macOS arm64 on an Intel Mac): fetch that platform's package.
    const tmp = path.join(out, '.pg');
    fs.mkdirSync(tmp, { recursive: true });
    const ver = require(path.join(desktop, 'package.json')).optionalDependencies[pgPkg];
    execFileSync(npm, ['pack', `${pgPkg}@${ver}`, '--silent'], { cwd: tmp, shell: process.platform === 'win32' });
    const tgz = fs.readdirSync(tmp).find((f) => f.endsWith('.tgz'));
    await require('tar').x({ file: path.join(tmp, tgz), cwd: tmp });
    pgDir = path.join(tmp, 'package', 'native');
  }
  copyDir(pgDir, path.join(out, 'pg'), (s) => /pg-symlinks\.json$|\/include(\/|$)|\.a$/.test(s.replace(/\\/g, '/')));
  fs.rmSync(path.join(out, '.pg'), { recursive: true, force: true });
  if (platform !== 'win32') for (const b of ['initdb', 'pg_ctl', 'postgres']) fs.chmodSync(path.join(out, 'pg', 'bin', b), 0o755);

  // 5. The licence key.
  const keyOut = path.join(out, 'licence-public-key.pem');
  if (process.env.AC_LICENCE_PUBKEY_FILE) {
    fs.copyFileSync(process.env.AC_LICENCE_PUBKEY_FILE, keyOut);
  } else {
    const url = process.env.AC_LICENCE_PUBKEY_URL || 'https://app.aureoncare.tech/api/self-hosted/public-key';
    log(`licence key from ${url}`);
    const r = await fetch(url);
    const text = await r.text();
    if (!r.ok || !/BEGIN PUBLIC KEY/.test(text)) throw new Error(`Could not get AureonCare's licence key from ${url} (${r.status}). Apply migration 158 and redeploy, or set AC_LICENCE_PUBKEY_FILE.`);
    fs.writeFileSync(keyOut, text);
  }

  // 6. AureonCare's sign-in apps for installed servers (Google "Desktop app" client and a
  //    Microsoft public client). These identify the app, they do not protect anything: Google
  //    documents a desktop client's secret as not confidential, and the Microsoft client has
  //    none. Without them the installed server hides Google and Microsoft connections.
  const clients = {
    google: process.env.AC_DESKTOP_GG_CID ? { id: process.env.AC_DESKTOP_GG_CID, secret: process.env.AC_DESKTOP_GG_CSK || '' } : null,
    microsoft: process.env.AC_DESKTOP_MS_CID ? { id: process.env.AC_DESKTOP_MS_CID } : null,
  };
  fs.writeFileSync(path.join(out, 'oauth-clients.json'), JSON.stringify(clients, null, 2));
  log(`sign-in apps: Google ${clients.google ? 'yes' : 'no'}, Microsoft ${clients.microsoft ? 'yes' : 'no'}`);

  const size = (d) => { let n = 0; for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); n += e.isDirectory() ? size(p) : fs.statSync(p).size; } return n; };
  log(`done: ${Math.round(size(out) / 1048576)} MB in ${out}`);
}

main().catch((e) => { console.error(`[resources] ${e.message}`); process.exit(1); });
