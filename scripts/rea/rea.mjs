// REA competitor-analysis harness (SPEC-rea-competitor-analysis.md).
// Static only: `rea` never executes the target APK. APKs and raw evidence
// bundles live under gitignored `.rea/`; distilled summaries are written
// to docs/REA/evidence/. Run `node scripts/rea/rea.mjs --help`.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const targets = JSON.parse(readFileSync(join(here, 'targets.json'), 'utf8'));
const AREA = join(root, '.rea');
const EVIDENCE_DIR = join(root, 'docs', 'REA', 'evidence');

// REA 7.1.0 engines: Node ^22.23.4 || ^24.22.1 || >=26.12.1 (rea.mjs guard).
export function satisfiesReaNode(version) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(version));
  if (!m) return false;
  const [, major, minor, patch] = m.map(Number);
  if (major === 22) return minor > 23 || (minor === 23 && patch >= 4);
  if (major === 24) return minor > 22 || (minor === 22 && patch >= 1);
  if (major === 26) return minor > 12 || (minor === 12 && patch >= 1);
  return major > 26;
}

export function reaNode() {
  if (process.env.REA_NODE) return process.env.REA_NODE;
  return satisfiesReaNode(process.version) ? process.execPath : 'node';
}

export function reaCli() {
  if (process.env.REA_CLI) return process.env.REA_CLI;
  const candidates = [
    join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'npm', 'node_modules', 'rea-agents', 'scripts', 'rea.mjs'),
    '/usr/local/lib/node_modules/rea-agents/scripts/rea.mjs',
    '/usr/lib/node_modules/rea-agents/scripts/rea.mjs',
  ];
  const found = candidates.find((c) => existsSync(c));
  if (found) return found;
  // Documented fallback (SPEC): resolve the global prefix with `npm root -g`.
  try {
    const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const r = spawnSync(npmBin, ['root', '-g'], { encoding: 'utf8', windowsHide: true, shell: process.platform === 'win32' });
    if (r.status === 0) {
      const p = join(r.stdout.trim(), 'rea-agents', 'scripts', 'rea.mjs');
      if (existsSync(p)) return p;
    }
  } catch { /* fall through to the explicit error below */ }
  throw new Error(
    'rea-agents CLI not found. Install it (`npm i -g rea-agents`) or set REA_CLI to scripts/rea.mjs inside the package.',
  );
}

function adbBin() {
  if (process.env.ADB) return process.env.ADB;
  const sdk = join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'Android', 'Sdk', 'platform-tools', 'adb.exe');
  return existsSync(sdk) ? sdk : 'adb';
}

function reaEnv() {
  const env = { ...process.env };
  env.REA_JADX_OPERATION_TIMEOUT_MS ||= '900000';
  env.REA_JADX_HEAP_MIB ||= '8192';
  if (!env.REA_JADX_MCP_JAR) {
    const jar = join(homedir(), '.local', 'share', 'rea', 'android', 'jadx-headless-mcp-0.8.0-all.jar');
    if (existsSync(jar)) env.REA_JADX_MCP_JAR = jar;
  }
  return env;
}

function firstLine(text) {
  return String(text || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || 'no output';
}

export function runRea(args, { timeoutMs = 900_000 } = {}) {
  const r = spawnSync(reaNode(), [reaCli(), ...args], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: timeoutMs,
    env: reaEnv(),
    maxBuffer: 128 * 1024 * 1024,
  });
  if (r.error) throw new Error(`rea ${args[0]} failed to start: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`rea ${args[0]} failed: ${firstLine(r.stderr || r.stdout)}`);
  return JSON.parse(r.stdout);
}

function deepFind(obj, pred, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 8) return null;
  if (pred(obj)) return obj;
  for (const v of Object.values(obj)) {
    const hit = deepFind(v, pred, depth + 1);
    if (hit) return hit;
  }
  return null;
}

function deepFindAll(obj, pred, acc = [], depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 8) return acc;
  if (pred(obj)) acc.push(obj);
  for (const v of Object.values(obj)) deepFindAll(v, pred, acc, depth + 1);
  return acc;
}

// Pure summarizer (unit-tested): REA inspect/search payloads -> committed summary.
export function summarizeTarget({ inspect, components = [], probes = {}, signature = null, target, generatedAt }) {
  const pkg = deepFind(inspect, (o) => typeof o.package_name === 'string') || {};
  const subject = deepFind(inspect, (o) => o.identity && o.identity.sha256 && o.identity.kind === 'file') || {};
  const artifact = deepFind(inspect, (o) => typeof o.sha256 === 'string' && typeof o.path === 'string') || {};
  const coverage = deepFind(inspect, (o) => o.status === 'complete' && o.by_kind) || {};
  return {
    package: target.package,
    label: target.label,
    domain: target.domain,
    generated_at: generatedAt,
    artifact_sha256: subject.identity?.sha256 || artifact.sha256 || null,
    facts: {
      package_name: pkg.package_name ?? null,
      version_name: pkg.version_name ?? null,
      version_code: pkg.version_code ?? null,
      min_sdk: pkg.min_sdk ?? null,
      target_sdk: pkg.target_sdk ?? null,
      permissions: pkg.permissions ?? [],
      class_count: pkg.class_count ?? null,
      resource_count: pkg.resource_count ?? null,
      engine: pkg.engine ?? null,
      manifest_status: pkg.manifest?.status ?? null,
      signature_verification: pkg.signature_verification ?? null,
      components: pkg.components
        ? {
            by_kind: pkg.components.by_kind ?? {},
            exported_declarations: pkg.components.exported_declarations ?? {},
            exported_defaults: pkg.components.exported_defaults ?? {},
            matching_components: pkg.components.matching_components ?? null,
            status: pkg.components.status ?? null,
          }
        : null,
    },
    component_inventory_coverage: coverage.status ?? pkg.components?.status ?? inspect?.normalized_result?.coverage?.status ?? null,
    exported_components: components
      .filter((c) => c && c.exported === true)
      .map((c) => ({ kind: c.kind ?? null, name: c.name ?? null, permission: c.permission ?? null })),
    probes: Object.fromEntries(
      Object.entries(probes).map(([q, p]) => [
        q,
        {
          coverage: p?.coverage ?? null,
          match_count: Array.isArray(p?.matches) ? p.matches.length : null,
          matches: (p?.matches || []).slice(0, 25),
        },
      ]),
    ),
    signature: signature
      ? { status: signature.status ?? 'ok', present: signature.detail?.present ?? null, detail: signature.detail ?? null }
      : { status: 'not-run', present: null },
    limitations: deepFind(inspect, (o) => Array.isArray(o.limitations) && o.limitations.length)?.limitations || [],
    unknowns: [
      ...(deepFind(inspect, (o) => Array.isArray(o.unknowns) && o.unknowns.length)?.unknowns || []),
      'Static analysis only: server-side pricing, dispatch and billing behaviour are not observable from the client APK.',
      'Split APK contents (config/native splits) are inventoried on disk but jadx coverage here is the base APK unless noted.',
    ],
  };
}

export function doctor() {
  const out = runRea(['doctor', '--provider', 'jadx', '--json'], { timeoutMs: 180_000 });
  const jadx = (out.checks || []).find((c) => c.name === 'jadx');
  if (!jadx || jadx.classification !== 'healthy') {
    throw new Error(`rea doctor: jadx not healthy — ${jadx ? `${jadx.classification}: ${jadx.detail}` : 'no jadx check returned'}. Set REA_NODE (Node >=24.22.1), JAVA_HOME (full JDK 21) and REA_JADX_MCP_JAR (pinned jadx-headless-mcp 0.8.0); see docs/REA/README.md.`);
  }
  return { healthy: true, jadx: jadx.detail, node: (out.checks || []).find((c) => c.name === 'node')?.detail ?? null };
}

// Pure helper (unit-tested): local .apk files the phone no longer lists are stale splits from an older build.
export function staleSplits(existingNames, listedNames) {
  const listed = new Set(listedNames);
  return existingNames.filter((n) => n.endsWith('.apk') && !listed.has(n));
}

function pullPackage(pkg) {
  const dir = join(AREA, 'targets', pkg);
  const stage = join(AREA, 'targets', `.staging-${pkg}`);
  const listed = spawnSync(adbBin(), ['shell', 'pm', 'path', pkg], { encoding: 'utf8', windowsHide: true });
  if (listed.status !== 0 || !listed.stdout.trim()) {
    throw new Error(`adb pm path ${pkg} returned nothing — is ${pkg} installed on the connected phone?`);
  }
  const remotes = listed.stdout.split(/\r?\n/).map((l) => l.trim().replace(/^package:/, '')).filter(Boolean);
  // Stage the complete pull first and publish by swap: an interrupted pull can never leave a
  // mixed capture that inspect would publish against (review finding). Always re-pull every split.
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  const pulled = [];
  try {
    for (const remote of remotes) {
      const name = remote.split('/').pop();
      const local = join(stage, name);
      const r = spawnSync(adbBin(), ['pull', remote, local], { encoding: 'utf8', windowsHide: true, timeout: 600_000 });
      if (r.status !== 0) throw new Error(`adb pull ${name} failed: ${firstLine(r.stderr || r.stdout)}`);
      pulled.push({ name, bytes: statSync(local).size });
    }
  } catch (e) {
    rmSync(stage, { recursive: true, force: true });
    throw e;
  }
  publishStage(stage, dir);
  return pulled;
}

// Rollback-safe publication: park the old capture under a backup name first, so a failed
// rename restores it instead of losing the prior capture (review finding).
export function publishStage(stageDir, targetDir, rename = renameSync) {
  const backup = `${targetDir}.backup`;
  rmSync(backup, { recursive: true, force: true });
  const hadTarget = existsSync(targetDir);
  if (hadTarget) rename(targetDir, backup);
  try {
    rename(stageDir, targetDir);
  } catch (e) {
    if (hadTarget && existsSync(backup)) rename(backup, targetDir);
    throw e;
  }
  rmSync(backup, { recursive: true, force: true });
}

function inspectPackage(pkg, baseApk) {
  const evDir = join(AREA, 'evidence', pkg);
  mkdirSync(evDir, { recursive: true });
  const bundle = join(evDir, 'package.json');
  rmSync(bundle, { force: true }); // REA refuses to overwrite evidence bundles.
  // Page 0 without --view: stdout carries the package summary projection.
  const first = runRea(
    ['inspect-android-package', baseApk, '--detail', 'summary', '--evidence_output', bundle, '--json'],
    { timeoutMs: 900_000 },
  );
  const components = [];
  let offset = 0;
  // Page the android/components view until coverage is exhausted (cap 20 pages).
  for (let page = 0; page < 20; page++) {
    const view = JSON.stringify({ kind: 'android', facet: 'components', offset, limit: 256 });
    const pageBundle = join(evDir, `components-page-${page}.json`);
    rmSync(pageBundle, { force: true });
    const out = runRea(
      ['inspect-android-package', baseApk, '--detail', 'summary', '--evidence_output', pageBundle, '--view', view, '--json'],
      { timeoutMs: 900_000 },
    );
    const rows = deepFindAll(out, (o) => Array.isArray(o.items) && o.items.length && o.items[0] && typeof o.items[0] === 'object' && 'name' in o.items[0]);
    for (const holder of rows) for (const row of holder.items) components.push(row);
    const cov = deepFind(out, (o) => o && typeof o === 'object' && 'next_offset' in o && ('exhausted' in o || 'status' in o));
    const next = cov?.next_offset ?? null;
    if (next == null || cov?.exhausted === true) break;
    offset = next;
  }
  return { inspect: first, components };
}

function probeClasses(pkg, baseApk) {
  const probes = {};
  for (const q of targets.probes) {
    try {
      const out = runRea(['search-android-classes', baseApk, q, '--limit', '256', '--json'], { timeoutMs: 600_000 });
      const holder = deepFind(out, (o) => Array.isArray(o.matches));
      const names = (holder?.matches || []).map((m) => (typeof m === 'string' ? m : m.name || m.class_name || String(m)));
      const cov = deepFind(out, (o) => o && typeof o.coverage === 'string' && ('total' in o || 'next_offset' in o));
      probes[q] = { coverage: cov?.coverage ?? holder?.coverage ?? null, matches: names };
    } catch (e) {
      probes[q] = { coverage: 'probe-failed', matches: [], error: firstLine(e.message) };
    }
  }
  return probes;
}

function signatureProbe(baseApk) {
  try {
    const out = runRea(['inspect-apk-signature', baseApk, '--json'], { timeoutMs: 300_000 });
    const detail = deepFind(out, (o) => o && typeof o === 'object' && ('verified' in o || 'signers' in o || 'status' in o));
    return { status: 'ok', detail: detail ? JSON.parse(JSON.stringify(detail)).status ?? detail : 'ran' };
  } catch (e) {
    return { status: 'unavailable', detail: firstLine(e.message) };
  }
}

function analyzeTarget(t) {
  const dir = join(AREA, 'targets', t.package);
  const baseApk = join(dir, 'base.apk');
  if (!existsSync(baseApk)) throw new Error(`no base.apk for ${t.package} — run pull first`);
  const splits = readdirSync(dir).filter((f) => f.endsWith('.apk'));
  const { inspect, components } = inspectPackage(t.package, baseApk);
  const probes = probeClasses(t.package, baseApk);
  const signature = signatureProbe(baseApk);
  const summary = summarizeTarget({
    inspect,
    components,
    probes,
    signature,
    target: t,
    generatedAt: new Date().toISOString(),
  });
  summary.pulled_splits = splits;
  summary.component_rows_seen = components.length;
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  writeFileSync(join(EVIDENCE_DIR, `${t.package}-summary.json`), `${JSON.stringify(summary, null, 2)}\n`);
  writeFileSync(join(AREA, 'evidence', t.package, 'report.json'), `${JSON.stringify(summary, null, 2)}\n`);
  return summary;
}

function main(argv) {
  const cmd = argv[2] || 'all';
  if (cmd === '--help' || cmd === 'help') {
    console.log('Usage: node scripts/rea/rea.mjs <doctor|pull|inspect <package>|all>');
    return;
  }
  if (cmd === 'doctor') {
    console.log(JSON.stringify(doctor()));
    return;
  }
  if (cmd === 'pull') {
    for (const t of targets.targets) {
      const pulled = pullPackage(t.package);
      console.log(`${t.package}: ${pulled.map((p) => `${p.name} (${p.bytes})`).join(', ')}`);
    }
    return;
  }
  if (cmd === 'inspect') {
    const pkg = argv[3];
    const t = targets.targets.find((x) => x.package === pkg);
    if (!t) throw new Error(`unknown package ${pkg}; known: ${targets.targets.map((x) => x.package).join(', ')}`);
    const s = analyzeTarget(t);
    console.log(`${t.package}: v${s.facts.version_name} classes=${s.facts.class_count} components=${s.facts.components?.matching_components} exported=${s.exported_components.length}`);
    return;
  }
  if (cmd === 'all') {
    const d = doctor();
    console.log(`doctor: jadx healthy (node ${d.node})`);
    for (const t of targets.targets) {
      const pulled = pullPackage(t.package);
      console.log(`${t.package}: pulled ${pulled.length} apk(s)`);
      const s = analyzeTarget(t);
      console.log(`${t.package}: v${s.facts.version_name} (${s.facts.version_code}) classes=${s.facts.class_count} components=${s.facts.components?.matching_components} exported=${s.exported_components.length}`);
    }
    return;
  }
  throw new Error(`unknown command ${cmd}; use doctor|pull|inspect <package>|all`);
}

const invokedDirectly = process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);
if (invokedDirectly) {
  try {
    main(process.argv);
  } catch (e) {
    console.error(`rea-harness: ${e.message}`);
    process.exit(1);
  }
}
