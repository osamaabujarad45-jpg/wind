import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { copy } from '../src/copy.ts';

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
  assert.match(incidentMeta, /\/admin\/incidents\/\$\{d\.id\}\/takeover/);
  assert.match(adminOrders, /IncidentResponsibilityMeta/);
  assert.match(adminOrders, /IncidentTakeoverPanel/);
});
