import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { satisfiesReaNode, summarizeTarget } from '../scripts/rea/rea.mjs';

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
