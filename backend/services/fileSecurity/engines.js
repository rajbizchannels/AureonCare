// The two in-process engines: Magika (what is this file?) and YARA-X (does it contain
// something known to be bad?).
//
// Both run inside this server as WebAssembly. Nothing is downloaded at run time and no file
// leaves the app: Magika's model ships in backend/data/magika (Apache-2.0, from
// github.com/google/magika), and the YARA rules are written here.
//
// Loaded lazily, on the first upload a server instance sees, and kept for the life of the
// instance. A page load or sign-in never pays for it.

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const MODEL_DIR = path.join(__dirname, '..', '..', 'data', 'magika');

// ── Magika ───────────────────────────────────────────────────────────────────────────────

let magikaPromise = null;

function ortDistFile(name) {
  // Resolve the runtime's own files explicitly so the serverless bundler ships them
  // (vercel.json includeFiles lists the same two) and nothing is fetched from a CDN.
  const main = require.resolve('onnxruntime-web');
  return path.join(path.dirname(main), name);
}

async function loadMagika() {
  const ort = require('onnxruntime-web');
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmPaths = {
    mjs: pathToFileURL(ortDistFile('ort-wasm-simd-threaded.mjs')).href,
    wasm: pathToFileURL(ortDistFile('ort-wasm-simd-threaded.wasm')).href,
  };
  const config = JSON.parse(fs.readFileSync(path.join(MODEL_DIR, 'config.min.json'), 'utf8'));
  const session = await ort.InferenceSession.create(fs.readFileSync(path.join(MODEL_DIR, 'model.onnx')));
  return { ort, config, session };
}

const WHITESPACE = new Set([9, 10, 11, 12, 13, 32]);

/** Magika's input: the first and last 1 KB of the file, whitespace-trimmed, padded. */
function features(bytes, cfg) {
  const strip = (a, left) => {
    let i = 0; let j = a.length;
    if (left) while (i < j && WHITESPACE.has(a[i])) i++;
    else while (j > i && WHITESPACE.has(a[j - 1])) j--;
    return a.subarray(i, j);
  };
  const beg = strip(bytes.subarray(0, Math.min(cfg.block_size, bytes.length)), true).subarray(0, cfg.beg_size);
  const endChunk = strip(bytes.subarray(Math.max(0, bytes.length - cfg.block_size)), false);
  const end = endChunk.subarray(Math.max(0, endChunk.length - cfg.end_size));
  const out = new Int32Array(cfg.beg_size + cfg.end_size).fill(cfg.padding_token);
  out.set(beg, 0);
  out.set(end, cfg.beg_size + (cfg.end_size - end.length));
  return out;
}

/**
 * Identify a file's content type.
 *
 * @returns {Promise<{label: string, score: number}|null>} null when the engine could not be
 *   loaded; callers then rely on the file-header checks alone, and say so in the log.
 */
async function magika(bytes) {
  if (!bytes || bytes.length < 8) return null;
  try {
    if (!magikaPromise) magikaPromise = loadMagika();
    const { ort, config, session } = await magikaPromise;
    const x = features(bytes, config);
    const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('int32', x, [1, x.length]) });
    const scores = out[session.outputNames[0]].data;
    let best = 0;
    for (let i = 1; i < scores.length; i++) if (scores[i] > scores[best]) best = i;
    let label = config.target_labels_space[best];
    label = config.overwrite_map[label] || label;
    return { label, score: Number(scores[best]) };
  } catch (err) {
    magikaPromise = null;
    console.error('[fileSecurity] Magika unavailable:', err.message);
    return null;
  }
}

// ── YARA-X ───────────────────────────────────────────────────────────────────────────────

// Rules written for this app. `action` decides what a match does: "block" refuses the file
// and adds its fingerprint to the practice's blocklist; "hold" sends it to quarantine for a
// person to look at. Kept deliberately specific: a rule that fires on ordinary clinical
// documents trains reviewers to release without looking.
const RULES = String.raw`
rule eicar_test_file {
  meta: action = "block" description = "Anti-virus test file (EICAR)"
  strings: $a = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"
  condition: $a
}

rule embedded_windows_program {
  meta: action = "hold" description = "A Windows program is hidden inside the file"
  strings: $dos = "This program cannot be run in DOS mode" $dos2 = "This program must be run under Win32"
  condition: (uint16(0) != 0x5A4D) and any of them
}

rule script_inside_document {
  meta: action = "hold" description = "Web or server script code inside a document or image"
  strings:
    $s1 = "<script" nocase
    $s2 = "<?php" nocase
    $s3 = "eval(base64_decode" nocase
    $s4 = "javascript:" nocase
    $s5 = "<iframe" nocase
  condition: (uint32(0) == 0x46445025 or uint16(0) == 0xD8FF or uint32(0) == 0x474E5089 or uint32(0) == 0x002A4949 or uint32(0) == 0x2A004D4D) and any of them
}

rule command_line_payload {
  meta: action = "hold" description = "Commands that download or run programs"
  strings:
    $p1 = "powershell -e" nocase
    $p2 = "powershell.exe -" nocase
    $p3 = "DownloadString(" nocase
    $p4 = "Invoke-Expression" nocase
    $p5 = "WScript.Shell" nocase
    $p6 = "cmd.exe /c" nocase
    $p7 = "mshta " nocase
    $p8 = "certutil -urlcache" nocase
    $p9 = "regsvr32 /s /n /u /i:" nocase
  condition: any of them
}

rule known_attack_tool_strings {
  meta: action = "hold" description = "Text found in known attack tools"
  strings:
    $m1 = "Invoke-Mimikatz" nocase
    $m2 = "sekurlsa::logonpasswords" nocase
    $m3 = "meterpreter" nocase
    $m4 = "ReflectiveLoader"
  condition: any of them
}

rule pdf_active_content_left {
  meta: action = "hold" description = "PDF still contains active content after cleaning"
  strings:
    $j1 = "/JavaScript"
    $j2 = /\/JS[\s\/(<\[]/
    $l1 = "/Launch"
    $e1 = "/EmbeddedFile"
    $r1 = "/RichMedia"
    $x1 = "/XFA"
  condition: uint32(0) == 0x46445025 and any of them
}
`;

let yaraPromise = null;

async function loadYara() {
  const pkgDir = path.dirname(require.resolve('@virustotal/yara-x/package.json'));
  const mod = await import(pathToFileURL(path.join(pkgDir, 'pkg', 'yara_x_js.js')).href);
  mod.initSync({ module: fs.readFileSync(path.join(pkgDir, 'pkg', 'yara_x_js_bg.wasm')) });
  const compiler = new mod.Compiler();
  compiler.addSource(RULES);
  const rules = compiler.build();
  const meta = {};
  for (const m of RULES.matchAll(/rule\s+(\w+)\s*{\s*meta:\s*action\s*=\s*"(\w+)"\s*description\s*=\s*"([^"]+)"/g)) {
    meta[m[1]] = { action: m[2], description: m[3] };
  }
  return { mod, rules, meta };
}

/**
 * Scan bytes with the built-in rules.
 *
 * @returns {Promise<Array<{rule: string, action: 'block'|'hold', description: string}>|null>}
 *   null when the engine could not be loaded.
 */
async function yara(bytes) {
  try {
    if (!yaraPromise) yaraPromise = loadYara();
    const { mod, rules, meta } = await yaraPromise;
    const scanner = new mod.Scanner(rules);
    scanner.setTimeoutMs(5000);
    scanner.setMaxMatchesPerPattern(1);
    const result = scanner.scan(bytes);
    scanner.free();
    return (result.matches || []).map((m) => ({
      rule: m.identifier,
      action: (meta[m.identifier] && meta[m.identifier].action) || 'hold',
      description: (meta[m.identifier] && meta[m.identifier].description) || m.identifier,
    }));
  } catch (err) {
    yaraPromise = null;
    console.error('[fileSecurity] YARA-X unavailable:', err.message);
    return null;
  }
}

module.exports = { magika, yara, features, RULES, _reset: () => { magikaPromise = null; yaraPromise = null; } };
