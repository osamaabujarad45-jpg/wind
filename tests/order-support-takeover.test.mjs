import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { delivered, queue } from '../src/chat-outbox.ts';
import { copy } from '../src/copy.ts';
import { nextKeptFix, nextTrackRevocation, normalizeTrackToken, resolveTrackSample, trackEtaPath, trackLivePath, trackSnapshotPath } from '../src/track-state.ts';
import { makeOnce } from '../src/use-once.ts';

const screen = readFileSync(new URL('../src/app/order/[id].tsx', import.meta.url), 'utf8');
const model = readFileSync(new URL('../src/model.ts', import.meta.url), 'utf8');

test('support takeover before a return is offered only where the server allows it', () => {
  assert.match(model, /canSupportTakeover\?: true;/, 'the order carries the server flag');
  const card = screen.match(/const goodsDecision = isAdmin && \(order\.status === 'on_hold' \|\| order\.status !== 'returning' && order\.canSupportTakeover\) && <Card tone="warn">([\s\S]*?)\n  <\/Card>;/);
  assert.ok(card, 'the held card also opens for an eligible order in transit or at a shop pickup');
  const body = card[1];
  assert.match(body, /<Txt variant="title" header>\{order\.status === 'on_hold' \? c\.exceptionTitle : c\.takeoverTitle\}<\/Txt>/,
    'only a held order is titled a delivery problem; the takeover-only card still has a heading');
  assert.match(body, /\[\.\.\.\(order\.status === 'on_hold' \? \['reattempt', 'return'\] as const : \[\]\), \.\.\.\(order\.canSupportTakeover \? \['support_takeover'\] as const : \[\]\)\]/,
    'takeover is gated on the server flag alone, never on a local safety or status check');
  assert.match(body, /confirm\(action === 'support_takeover' \? c\.supportTakeoverHint : c\.resolveConfirm,/, 'the confirm says what the takeover starts');
  assert.match(body, /act\(action, `\/admin\/orders\/\$\{order\.id\}\/resolve`,\s*\{ action, reason: decisionReason\.trim\(\) \}/, 'it posts the resolve action with the written reason');
  assert.match(body, /disabled=\{!!busy \|\| decisionReason\.trim\(\)\.length < 5/, 'a short reason blocks it');
  assert.match(body, /reason=\{[^}]*c\.reason_min5\}/, 'and says why');
  assert.doesNotMatch(screen, /recovery: 'return'/, 'the order screen adds no block action');
  // The returning card keeps its own takeover row for goods collected mid-return.
  assert.match(screen, /\['support_takeover', undefined, c\.supportTakeover, c\.supportTakeoverHint\]/);
});

test('the takeover confirm fits both a return already running and one it starts', () => {
  assert.match(copy.en.supportTakeoverHint, /The order is then returning/);
  assert.doesNotMatch(copy.en.supportTakeoverHint, /stays returning/);
  assert.match(copy.ar.supportTakeoverHint, /يصير الطلب قيد الإرجاع/);
  assert.match(copy.ar.supportTakeoverHint, /الرحلة حتى الآن/);
});

test('safety incident escalation and operator takeover remain race-guarded and keep responsibility visible', () => {
  const safety = readFileSync(new URL('../server/domain/safety.ts', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../server/main.ts', import.meta.url), 'utf8');
  const incidentMeta = readFileSync(new URL('../src/admin-incident-meta.tsx', import.meta.url), 'utf8');
  const adminOrders = readFileSync(new URL('../src/app/admin/orders.tsx', import.meta.url), 'utf8');
  assert.match(safety, /POST', '\/api\/admin\/incidents\/:id\/acknowledge/);
  assert.match(safety, /POST', '\/api\/admin\/incidents\/:id\/takeover/);
  assert.match(safety, /POST', '\/api\/admin\/incidents\/:id\/escalate/);
  assert.match(safety, /POST', '\/api\/admin\/incidents\/:id\/reopen/);
  assert.match(safety, /if \(state\.ownerId !== expectedOwnerId\) deps\.fail\(409, 'incident_owned'\)/);
  assert.match(main, /if \(owner\.ownerId !== null && owner\.ownerId !== user\.id\) fail\(409, 'incident_owned'\)/);
  assert.match(incidentMeta, /d\.ownerName &&/);
  assert.match(incidentMeta, /d\.escalatedAt != null &&/);
  assert.match(incidentMeta, /\/admin\/incidents\/\$\{input\.incidentId\}\/takeover/);
  assert.match(adminOrders, /IncidentResponsibilityMeta/);
  assert.match(adminOrders, /<IncidentTakeoverPanel[^>]*\brun=\{once\}/);
});

function loadIncidentMeta() {
  const source = readFileSync(new URL('../src/admin-incident-meta.tsx', import.meta.url), 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const stubs = {
    react: { useState: initial => [initial, () => {}] },
    'react/jsx-runtime': { Fragment: 'Fragment', jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    './api': { api: async () => ({}) },
    './model': { isolate: value => value },
    './ui': { Button: 'Button', Field: 'Field', Txt: 'Txt', useCopy: () => ({ c: copy.en, err: String }) },
  };
  const ctx = { exports: {}, require: name => { assert.ok(name in stubs, name); return stubs[name]; } };
  runInNewContext(transpiled, ctx);
  return ctx.exports;
}

test('incident takeover shares synchronous in-flight guard across rapid same-row and cross-row taps', async () => {
  const { runIncidentTakeover } = loadIncidentMeta();
  const run = makeOnce({ current: false });
  const calls = [], busyTrace = [], errors = [];
  let releaseFirst, doneCount = 0, clearedCount = 0;
  const send = (path, body) => {
    calls.push({ path, body: { ...body } });
    return new Promise(resolve => { releaseFirst = resolve; });
  };
  const base = {
    run, reasonMin5: copy.en.reason_min5, send,
    onBusy: id => busyTrace.push(id), onDone: () => { doneCount++; },
    onError: msg => errors.push(msg), onCleared: () => { clearedCount++; }, formatError: String,
  };
  // Short reason while idle fails before busy or network.
  await runIncidentTakeover({ ...base, incidentId: 11, ownerId: 3, reason: '  abc ' });
  assert.deepEqual(calls, []);
  assert.deepEqual(busyTrace, []);
  assert.deepEqual(errors, [copy.en.reason_min5]);
  errors.length = 0;

  // Rapid same-row, cross-row, and short-reason taps before React re-renders all yield to the first in-flight request.
  const first = runIncidentTakeover({ ...base, incidentId: 11, ownerId: 3, reason: 'Shift handoff now' });
  const dupSame = runIncidentTakeover({ ...base, incidentId: 11, ownerId: 3, reason: 'Shift handoff now' });
  const dupOther = runIncidentTakeover({ ...base, incidentId: 12, ownerId: 4, reason: 'Other incident takeover' });
  const dupShort = runIncidentTakeover({ ...base, incidentId: 12, ownerId: 4, reason: 'no' });
  assert.equal(await dupSame, undefined);
  assert.equal(await dupOther, undefined);
  assert.equal(await dupShort, undefined);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { path: '/admin/incidents/11/takeover', body: { expectedOwnerId: 3, reason: 'Shift handoff now' } });
  assert.deepEqual(busyTrace, [11]);
  assert.deepEqual(errors, ['']);

  releaseFirst();
  await first;
  assert.deepEqual(busyTrace, [11, null]);
  assert.equal(doneCount, 1);
  assert.equal(clearedCount, 1);
});

test('live reconnect restores latest order, deduplicates chat, and closes revoked public tracking immediately', () => {
  const api = readFileSync(new URL('../src/api.ts', import.meta.url), 'utf8');
  const track = readFileSync(new URL('../src/app/track/[token].tsx', import.meta.url), 'utf8');
  const trackState = readFileSync(new URL('../src/track-state.ts', import.meta.url), 'utf8');

  // 1. useLiveFix surfaces terminal revocation immediately instead of silently stopping until the next poll.
  assert.match(api, /const REVOCATION_CODES = new Set\(\['not_found', 'forbidden'\]\);/);
  assert.match(api, /const revokedLiveFix = \(input: \{ path: string; orderChangeSeq: number \}\) =>/);
  assert.match(api, /if \(REVOCATION_CODES\.has\(code\)\) setFix\(revokedLiveFix\(\{ path, orderChangeSeq \}\)\);/);
  assert.match(api, /const idleLiveFix = \(\) => \(\{ value: undefined, driverChanged: false, matchEnded: false, revoked: false, orderChangeSeq: 0 \}\);/);

  // 2. Public tracking closes immediately on poll/live/ETA revocation, clears retained fix state, stops timers, and never reconnects.
  assert.match(track, /const \[revokedToken, setRevokedToken\] = useState<string \| null>\(null\);/);
  assert.match(track, /useApi<Tracking>\(trackSnapshotPath\(\{ normalized: normalizedToken, valid, revokedToken \}\), 10_000\)/);
  assert.match(track, /const \{ nextRevokedToken, ended \} = nextTrackRevocation\(\{/);
  assert.match(track, /if \(nextRevokedToken !== revokedToken\) setRevokedToken\(nextRevokedToken\);/);
  assert.match(trackState, /if \(input\.revoked\) return clearKeptFix\(input\.kept\);/);
  assert.match(trackState, /if \(!input\.valid\) return clearKeptFix\(input\.kept\);/);
  assert.match(track, /if \(ended \|\| !valid\) return;/);
  assert.match(track, /if \(!ended && \(live\.driverChanged \|\| live\.orderChangeSeq > 0\)\) void reload\(\);/);
  assert.match(track, /if \(ended\) return <Screen><Header title=\{c\.trackTitle\} \/><Empty icon="link-outline" title=\{c\.trackEnded\} action=\{homeAction\} \/><\/Screen>;/);

  // 3. Chat deduplicates server bubbles by id and hides already-delivered unsent items on the same render.
  assert.match(screen, /const landedIds = new Set\(landedList\.map\(u => u\.requestId\)\);/);
  assert.match(screen, /const mineUnsent = unsent\.filter\(u => u\.orderId === orderId && !landedIds\.has\(u\.requestId\)\);/);
  assert.match(screen, /const recent = \[\.\.\.new Map\(\(data \?\? \[\]\)\.map\(m => \[m\.id, m\]\)\)\.values\(\)\]\.slice\(-20\);/);

  // 4. Safety, support, and rating stay reachable across reconnect and completion.
  assert.match(screen, /const showSafety = \(isCustomer \|\| mine\) && activeStatuses\.includes\(order\.status\);/);
  assert.match(screen, /\{topSafetyButton\}\s*\{topHelpButton\}/);
  assert.match(screen, /\{showSafety && <Safety key=\{\`safety-\$\{order\.id\}\`\}/);
  assert.match(screen, /order\.status === 'completed' && isCustomer && <RateDriver/);
  assert.match(screen, /order\.status === 'completed' && isDriver && mine && <RateCustomer/);
});

test('snapshot revocation stays revoked across focus/foreground recovery and clears retained state', () => {
  const { normalized, valid } = normalizeTrackToken('A'.repeat(64));
  const otherToken = normalizeTrackToken('B'.repeat(64)).normalized;
  assert.equal(valid, true);
  const polled = {
    orderCode: 'W-32', status: 'assigned', service: 'ride', pickupCity: 'ramallah', dropoffCity: 'nablus',
    updatedAt: 1000, driver: { firstName: 'Sami', vehicle: 'car', ref: 'ref-1' },
    driverLocation: { latitude: 31.9, longitude: 35.2, updatedAt: 1000 },
  };
  assert.equal(trackSnapshotPath({ normalized, valid, revokedToken: null }), `/track/${normalized}`);
  // Snapshot, live, and ETA revocation each latch revokedToken using production nextTrackRevocation.
  const fromSnapshot = nextTrackRevocation({ normalized, revokedToken: null, error: 'not_found' });
  assert.deepEqual(fromSnapshot, { anyRevoked: true, nextRevokedToken: normalized, ended: true });
  assert.equal(nextTrackRevocation({ normalized, revokedToken: null, liveRevoked: true }).nextRevokedToken, normalized);
  assert.equal(nextTrackRevocation({ normalized, revokedToken: null, etaError: 'not_found' }).nextRevokedToken, normalized);
  // Simulated focus / foreground recovery with error cleared stays revoked and never reconnects.
  const afterRecovery = nextTrackRevocation({ normalized, revokedToken: fromSnapshot.nextRevokedToken, error: undefined });
  assert.deepEqual(afterRecovery, { anyRevoked: false, nextRevokedToken: normalized, ended: true });
  assert.equal(trackSnapshotPath({ normalized, valid, revokedToken: afterRecovery.nextRevokedToken }), null);
  assert.equal(trackLivePath({ normalized, polled, active: valid && !afterRecovery.ended }), null);
  const sample = resolveTrackSample({
    revoked: afterRecovery.ended, polled, live: { value: undefined, driverChanged: false, orderChangeSeq: 0 },
    kept: { assignment: 'ref-1', fix: polled.driverLocation }, now: 1500, monotonic: 0,
  });
  assert.equal(sample.data, undefined);
  assert.equal(sample.shown, null);
  assert.equal(trackEtaPath({ normalized, polled, shown: sample.shown, assignment: sample.assignment, driverChanged: false }), null);
  assert.deepEqual(nextKeptFix({ kept: { assignment: 'ref-1', fix: polled.driverLocation }, valid, revoked: afterRecovery.ended, assignment: null, fresh: null }),
    { changed: true, value: undefined });
  // A different valid token is not blocked by an older revokedToken.
  assert.equal(trackSnapshotPath({ normalized: otherToken, valid: true, revokedToken: afterRecovery.nextRevokedToken }), `/track/${otherToken}`);
  assert.equal(nextTrackRevocation({ normalized: otherToken, revokedToken: afterRecovery.nextRevokedToken }).ended, false);
});

test('lost-reply chat send before history loads reconciles cleanly without duplicate bubbles', () => {
  const { list, entry } = queue([], 32, 'At the gate', 5_000, null, '7:100');
  assert.equal(entry.afterId, null);
  // Older identical message or one without a server timestamp must not clear the unsent entry.
  assert.deepEqual(delivered(list, 32, [{ id: 1, mine: true, body: 'At the gate', createdAt: 4_999 }], '7:100'), []);
  assert.deepEqual(delivered(list, 32, [{ id: 2, mine: true, body: 'At the gate' }], '7:100'), []);
  // Once history loads with the confirmed message created at/after send time, it reconciles to one copy.
  const landed = delivered(list, 32, [{ id: 3, mine: true, body: 'At the gate', createdAt: 5_050 }], '7:100');
  assert.deepEqual(landed.map(u => u.requestId), [entry.requestId]);
});
