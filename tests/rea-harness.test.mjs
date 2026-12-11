import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { renameSync } from 'node:fs';
import test from 'node:test';
import { publishStage, satisfiesReaNode, staleSplits, summarizeTarget } from '../scripts/rea/rea.mjs';
import { extractZipMember, scanIdentifiers } from '../scripts/rea/bundle-identifiers.mjs';

test('REA node gate accepts only the REA 7.1.0 engine ranges', () => {
  assert.equal(satisfiesReaNode('v24.12.0'), false);
  assert.equal(satisfiesReaNode('v24.22.1'), true);
  assert.equal(satisfiesReaNode('v24.24.0'), true);
  assert.equal(satisfiesReaNode('v22.23.3'), false);
  assert.equal(satisfiesReaNode('v22.23.4'), true);
  assert.equal(satisfiesReaNode('v26.12.1'), true);
  assert.equal(satisfiesReaNode('v27.0.0'), true);
  assert.equal(satisfiesReaNode('v25.9.0'), false);
  assert.equal(satisfiesReaNode('garbage'), false);
});

const fixtureInspect = {
  subject: { identity: { kind: 'file', sha256: 'abc123' } },
  normalized_result: {
    summary: {
      package_name: 'com.example.app',
      version_name: '1.2.3',
      version_code: '42',
      min_sdk: '24',
      target_sdk: '36',
      permissions: ['android.permission.INTERNET'],
      class_count: 1234,
      resource_count: 56,
      engine: { name: 'jadx-headless-mcp', version: '0.8.0' },
      manifest: { status: 'complete' },
      signature_verification: 'not_performed',
      components: {
        status: 'complete',
        matching_components: 3,
        by_kind: { activity: 1, service: 1, receiver: 1 },
        exported_declarations: { true: 1, false: 2 },
        exported_defaults: { true: 0, false: 3 },
      },
    },
    coverage: { status: 'complete-within-view' },
    limitations: ['fixture limitation'],
    unknowns: ['fixture unknown'],
  },
};

test('staleSplits drops only unlisted .apk files (phone-side split removal)', () => {
  assert.deepEqual(staleSplits(['base.apk', 'split_old.apk', 'notes.txt'], ['base.apk', 'split_new.apk']), ['split_old.apk']);
  assert.deepEqual(staleSplits(['base.apk'], ['base.apk']), []);
  assert.deepEqual(staleSplits([], ['base.apk']), []);
});

test('summarizer extracts facts, exported components, probes and unknowns', () => {
  const s = summarizeTarget({
    inspect: fixtureInspect,
    components: [
      { kind: 'activity', name: '.MainActivity', permission: null, exported: true },
      { kind: 'service', name: '.SyncService', permission: 'com.example.BIND', exported: false },
      { kind: 'receiver', name: '.BootReceiver', permission: null, exported: null },
    ],
    probes: {
      Map: { coverage: 'complete', matches: ['com.example.MapActivity'] },
      Chat: { coverage: 'probe-failed', matches: [], error: 'boom' },
    },
    signature: { status: 'ok', detail: { present: false } },
    target: { package: 'com.example.app', label: 'Example', domain: 'uber' },
    generatedAt: '2026-12-11T00:00:00.000Z',
  });
  assert.equal(s.facts.package_name, 'com.example.app');
  assert.equal(s.facts.version_name, '1.2.3');
  assert.equal(s.artifact_sha256, 'abc123');
  assert.equal(s.facts.components.matching_components, 3);
  assert.deepEqual(s.exported_components, [{ kind: 'activity', name: '.MainActivity', permission: null }]);
  assert.equal(s.probes.Map.match_count, 1);
  assert.equal(s.probes.Map.coverage, 'complete');
  assert.equal(s.probes.Chat.coverage, 'probe-failed');
  assert.equal(s.signature.status, 'ok');
  assert.equal(s.signature.present, false, 'an unsigned/absent signature block is surfaced, not hidden behind ok');
  assert.ok(s.limitations.includes('fixture limitation'));
  assert.ok(s.unknowns.includes('fixture unknown'));
  assert.ok(s.unknowns.some((u) => u.includes('Static analysis only')));
});

test('summarizer falls back to components status for partial inventories (Uber case)', () => {
  const partial = structuredClone(fixtureInspect);
  partial.normalized_result.summary.components.status = 'partial';
  const s = summarizeTarget({
    inspect: partial, components: [], probes: {}, signature: null,
    target: { package: 'com.example.app', label: 'Example', domain: 'uber' },
    generatedAt: '2026-12-11T00:00:00.000Z',
  });
  assert.equal(s.component_inventory_coverage, 'partial');
});

test('bundle extractor reads a stored ZIP member and scans identifiers', () => {
  const member = 'assets/index.android.bundle';
  const payload = Buffer.from('xxSavedSearchPresetsyy VoiceNotePrintParcelButtonzz', 'latin1');
  // Minimal stored-method ZIP: local header + central directory + EOCD.
  const name = Buffer.from(member, 'utf8');
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 8);
  local.writeUInt32LE(payload.length, 18); local.writeUInt32LE(payload.length, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 6); central.writeUInt16LE(20, 8);
  central.writeUInt16LE(0, 10); central.writeUInt32LE(payload.length, 20); central.writeUInt32LE(payload.length, 24);
  central.writeUInt16LE(name.length, 28); central.writeUInt32LE(0, 42);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(central.length, 12); eocd.writeUInt32LE(local.length + name.length + payload.length, 16);
  const zip = Buffer.concat([local, name, payload, central, name, eocd]);
  const out = extractZipMember(zip, member);
  assert.equal(out.toString('latin1'), payload.toString('latin1'));
  const ids = scanIdentifiers(out);
  assert.ok(ids.some((s) => s.includes('SavedSearchPresets')));
  assert.throws(() => extractZipMember(zip, 'assets/missing.js'), /member not found/);
});

test('publishStage swaps atomically and restores the prior capture when rename fails', async () => {
  const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const root = mkdtempSync(join(tmpdir(), 'wind-publish-'));
  try {
    const stage = join(root, 'stage'), target = join(root, 'target');
    mkdirSync(stage); mkdirSync(target);
    writeFileSync(join(target, 'base.apk'), 'old');
    writeFileSync(join(stage, 'base.apk'), 'new');
    let calls = 0;
    const flaky = (from, to) => {
      calls++;
      if (calls === 2) throw new Error('simulated rename failure'); // stage -> target swap fails
      return renameSync(from, to);
    };
    assert.throws(() => publishStage(stage, target, flaky), /simulated rename failure/);
    assert.equal(readFileSync(join(target, 'base.apk'), 'utf8'), 'old', 'prior capture restored after failed publish');
    publishStage(stage, target);
    assert.equal(readFileSync(join(target, 'base.apk'), 'utf8'), 'new', 'successful publish replaces the capture');
    assert.ok(!existsSync(`${target}.backup`), 'backup cleaned after success');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('committed Shiply bundle artifact is tokens-only and bound to the pinned APK', async () => {
  const artifact = JSON.parse(await readFile(new URL('../docs/REA/evidence/shiply-bundle-identifiers.json', import.meta.url), 'utf8'));
  const summary = JSON.parse(await readFile(new URL('../docs/REA/evidence/com.shiplypalestinemobileapp-summary.json', import.meta.url), 'utf8'));
  assert.equal(artifact.source_apk_sha256, summary.artifact_sha256);
  assert.equal(artifact.member, 'assets/index.android.bundle');
  assert.ok(artifact.identifiers.length > 100 && artifact.identifiers.length <= 5000, 'bounded identifier count');
  for (const id of artifact.identifiers) assert.match(id, /^[A-Za-z][A-Za-z0-9_]*$/, `raw statement leaked: ${id.slice(0, 60)}`);
  assert.ok(artifact.identifiers.some((s) => s.includes('SavedSearchPresets')));
});

test('targets.json lists the five phone packages once, with probes per target', async () => {
  const cfg = JSON.parse(await readFile(new URL('../scripts/rea/targets.json', import.meta.url), 'utf8'));
  const pkgs = cfg.targets.map((t) => t.package);
  assert.equal(new Set(pkgs).size, pkgs.length);
  assert.deepEqual(
    [...pkgs].sort(),
    ['com.haat.client', 'com.haat.courier', 'com.haat.haatdriver', 'com.shiplypalestinemobileapp', 'com.ubercab'].sort(),
  );
  for (const t of cfg.targets) {
    assert.ok(t.label && t.domain, `${t.package} needs label+domain`);
    assert.ok(['uber', 'haat', 'shiply'].includes(t.domain), `${t.package} domain`);
  }
  assert.ok(cfg.probes.length >= 8, 'at least 8 probes');
  assert.ok(cfg.probes.includes('Map') && cfg.probes.includes('Payment'));
});
