import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acknowledgeShopMoney, pendingShopMoney, refundDraft, sendShopMoney } from '../src/shop-money-command.ts';
import { deviceStore } from './support/shop-money.mjs';
import { moneyDetailKey } from '../src/shop-money-rules.ts';

const actor = 7;
const payout = { kind: 'payout', targetId: 24, amountAgorot: 1000, detail: 'P-101', shopName: 'المخبز' };
const refund = refundDraft(24, { amountAgorot: 1000, detail: 'Missing bread', refundedAgorot: 0, settlementMethod: 'cash' });
const failure = (message, status) => Object.assign(new Error(message), { status });
const lost = async () => { throw failure('network'); };
const reqIdOf = body => body.refundRequestId ?? body.moneyRequestId;
function receipt(path, body) {
  const draft = path.endsWith('/payout') ? payout : refund;
  return lookup({ ...draft, requestId: reqIdOf(body) }, entryFor(draft), Date.now());
}
const client = (store, send = lost, lookup = lost) => ({ store, send, receipt: lookup, alive: () => true });
const entryFor = ({ kind, targetId, amountAgorot, detail, settlementMethod }) => ({
  targetId, amountAgorot, detail, actorId: actor,
  ...(kind === 'refund' && settlementMethod !== undefined ? { settlementMethod } : {}),
});
const lookup = ({ kind, targetId, requestId, acceptUntil, refundedAgorot }, entry, checkedAt = acceptUntil) => ({
  kind, targetId, requestId, entry, checkedAt,
  refundAgorot: kind === 'refund' && entry ? refundedAgorot + entry.amountAgorot : undefined,
});
const seen = (store, command) => acknowledgeShopMoney(store, command, () => true);

for (const draft of [payout, refund]) {
  const { kind } = draft;
  test(`${kind} is persisted before sending, isolated by operator and restored without allowing edits`, async () => {
    const bytes = new Map(), sent = [];
    const first = client(deviceStore(bytes), async (path, body) => {
      sent.push({ path, body, saved: JSON.parse([...bytes.values()][0]) });
      return lost();
    });
    await sendShopMoney(first, actor, draft);
    const restored = deviceStore(bytes);
    const [saved] = await pendingShopMoney(restored, actor, kind);
    assert.deepEqual(sent[0].saved, [saved]);
    assert.equal(saved.requestId, reqIdOf(sent[0].body));
    assert.equal(Object.hasOwn(sent[0].body, 'requestId'), false, 'pre-protocol servers require this field to debit');
    if (kind === 'refund') assert.equal(Object.hasOwn(sent[0].body, 'moneyRequestId'), false, 'settlement refunds use refundRequestId');
    assert.deepEqual(await pendingShopMoney(restored, actor + 1, kind), []);
    const reads = [];
    const second = client(restored, async (path, body) => { sent.push({ path, body }); return receipt(path, body); },
      async path => { reads.push(path); return lookup(saved, entryFor(draft)); });
    for (const edit of [draft, { ...saved, amountAgorot: 50 }, { ...saved, detail: 'Different text' }]) {
      const outcome = await sendShopMoney(second, actor, edit);
      assert.equal(outcome.state, 'pending');
      assert.deepEqual(outcome.pending, [saved]);
    }
    await sendShopMoney(second, actor + 1, saved);
    assert.equal(sent.length, 1);
    assert.equal((await sendShopMoney(second, actor, saved)).state, 'recorded');
    assert.deepEqual(reads, [sent[0].path + '/' + saved.requestId]);
    assert.deepEqual(await pendingShopMoney(restored, actor, kind), [saved], 'no cleanup before acknowledgement');
    await seen(restored, saved);
    assert.deepEqual(await pendingShopMoney(restored, actor, kind), []);
    await sendShopMoney(second, actor, saved);
    assert.equal(sent.length, 1, 'a second tab cannot resurrect a settled command');
    assert.equal(reads.length, 1);
    const fresh = await sendShopMoney(client(restored), actor, draft);
    await seen(restored, saved);
    assert.deepEqual(await pendingShopMoney(restored, actor, kind), fresh.pending, 'late acknowledgement preserves a newer request');
  });

  test(`${kind} never posts on read, save, readback or lock failure`, async () => {
    let posted = 0;
    const fail = async () => { throw new Error('storage unavailable'); };
    for (const broken of [{ get: fail }, { set: fail }, { set: async () => {} }, { exclusive: fail },
      { get: async () => 'bad json' }, { get: async () => JSON.stringify([{ ...draft, actorId: actor + 1 }]) }]) {
      const io = client({ ...deviceStore(), ...broken }, async () => { posted++; });
      await assert.rejects(sendShopMoney(io, actor, draft));
    }
    assert.equal(posted, 0);
  });

  test(`${kind} settles only its own target and fences a sign-out during a save`, async () => {
    const store = deviceStore(), io = client(store);
    await sendShopMoney(io, actor, { ...draft, targetId: 25 });
    const original = store.set;
    let active = true, posted = false;
    store.set = async (...args) => { await original(...args); active = false; };
    await sendShopMoney({ store, alive: () => active, send: async () => { posted = true; } }, actor, draft);
    assert.equal(posted, false);
    const pending = await pendingShopMoney(store, actor, kind);
    assert.deepEqual(pending.map(item => item.targetId), [25, 24]);
    await sendShopMoney(client(store, lost, async () => lookup(pending[1], null)), actor, pending[1]);
    assert.deepEqual(await pendingShopMoney(store, actor, kind), [pending[0]]);
  });

  test(`${kind} releases a refused command and never reuses its id`, async () => {
    const store = deviceStore();
    const refused = kind === 'payout' ? failure('insufficient_balance', 409) : failure('invalid_amount', 400);
    const first = await sendShopMoney(client(store, async () => { throw refused; }), actor, draft);
    assert.equal(first.state, 'refused');
    assert.deepEqual(await pendingShopMoney(store, actor, kind), []);
    const second = await sendShopMoney(client(store, receipt), actor, draft);
    assert.equal(second.state, 'recorded');
    assert.notEqual(first.command.requestId, second.command.requestId);
  });

  test(`${kind} keeps a known refusal out of retries when cleanup fails and preserves other targets`, async () => {
    const store = deviceStore();
    const pending = await sendShopMoney(client(store), actor, { ...draft, targetId: 25 });
    const result = await sendShopMoney(client(store, async () => {
      store.set = async () => { throw new Error('read only'); };
      throw failure('invalid_amount', 400);
    }), actor, draft);
    assert.equal(result.state, 'refused');
    assert.equal(result.cleanupFailed, true);
    const restarted = await import(`../src/shop-money-command.ts?readonly=${kind}`);
    const entries = await restarted.pendingShopMoney(store, actor, kind);
    assert.deepEqual(entries, [...pending.pending, result.command]);
    let posted = 0;
    const io = client(store, async () => { posted++; }, async () => lookup(entries[1], null));
    assert.equal((await restarted.sendShopMoney(io, actor, entries[1])).cleanupFailed, true);
    assert.equal(posted, 0);
    assert.deepEqual(await restarted.pendingShopMoney(store, actor, kind), entries);
  });

  test(`${kind} retains an unseen success after sign-out and requires a receipt check by its owner`, async () => {
    const store = deviceStore();
    let alive = true;
    const io = { store, alive: () => alive, send: async (path, body) => { alive = false; return receipt(path, body); } };
    const result = await sendShopMoney(io, actor, draft);
    assert.equal(result.state, 'pending');
    const [saved] = await pendingShopMoney(store, actor, kind);
    assert.deepEqual(result.pending, [saved]);
    assert.deepEqual(await pendingShopMoney(store, actor + 1, kind), []);
    const settled = await sendShopMoney(client(store, lost, async () => lookup(saved, entryFor(saved))), actor, saved);
    assert.equal(settled.state, 'recorded');
    assert.equal(settled.command.requestId, saved.requestId);
  });

  test(`${kind} retains a missing or mismatched receipt while the original POST may still arrive`, async () => {
    const store = deviceStore(), posted = [];
    const first = await sendShopMoney(client(store, async (_, body) => { posted.push(body); return lost(); }), actor, draft);
    const saved = first.command;
    assert.ok(Number.isSafeInteger(saved.acceptUntil));
    assert.equal(saved.acceptUntil, posted[0].acceptUntil);
    const match = lookup(saved, entryFor(saved));
    for (const response of [
      lookup(saved, null, saved.acceptUntil - 1), { ...match, requestId: 'other' }, { ...match, targetId: 91 },
      { entry: null }, lookup(saved, { ...match.entry, amountAgorot: 200 }),
      lookup(saved, { ...match.entry, actorId: actor + 1 }), lookup(saved, { ...match.entry, detail: 'other' }),
    ]) {
      const check = client(store, async (_, body) => posted.push(body), async () => response);
      assert.equal((await sendShopMoney(check, actor, saved)).state, 'pending');
      assert.equal((await sendShopMoney(check, actor, draft)).state, 'pending');
      assert.deepEqual(await pendingShopMoney(store, actor, kind), [saved]);
    }
    assert.equal(posted.length, 1);
    const result = await sendShopMoney(client(store, lost, async () => match), actor, saved);
    assert.equal(result.state, 'recorded', 'the delayed debit is recoverable');
  });

  test(kind + ' rejects unbound or malformed POST successes and keeps the original command', async () => {
    const wrong = kind === 'payout' ? { entries: [], balanceAgorot: 10000 } : { id: 24, shop: { refundAgorot: 1000 } };
    const invalid = [() => wrong, () => ({}), () => ({ entry: null }), () => ({ requestId: 'wrong' }),
      () => ({ kind: 'cash' }), () => ({ targetId: 101 }), () => ({ checkedAt: 0 }),
      () => ({ entry: { ...entryFor(draft), actorId: 9 } }), () => ({ entry: { ...entryFor(draft), detail: 'Wrong' } })];
    if (kind === 'refund') invalid.push(() => ({ refundAgorot: 99 }), () => ({ refundAgorot: undefined }));
    for (const change of invalid) {
      const store = deviceStore();
      const result = await sendShopMoney(client(store, async (path, body) => {
        const override = change();
        return override === wrong || !Object.keys(override).length ? override : { ...receipt(path, body), ...override };
      }), actor, draft);
      assert.equal(result.state, 'pending');
      assert.equal(result.error.message, 'invalid_response');
      assert.deepEqual(await pendingShopMoney(store, actor, kind), [result.command]);
    }
  });

  test(kind + ' never infers absence from a legacy deadline that an old server could ignore', async () => {
    const store = deviceStore();
    const old = { ...draft, actorId: actor, requestId: '11223344-1234-1234-1234-112233445566', acceptUntil: 1 };
    await store.set('adminShopMoney.v1.7.' + kind, JSON.stringify([old]), true);
    const result = await sendShopMoney(client(store, lost, async () => lookup(old, null, 2)), actor, old);
    assert.equal(result.state, 'pending');
    assert.deepEqual(await pendingShopMoney(store, actor, kind), [old]);
  });

  test(`${kind} retains the id across transient errors, a malformed reply and loss of finance duty`, async () => {
    const store = deviceStore();
    await sendShopMoney(client(store), actor, draft);
    const [saved] = await pendingShopMoney(store, actor, kind);
    for (const error of [failure('forbidden', 403), failure('session_changed', 401), failure('service_unavailable', 409),
      failure('server_error', 502), failure('rate_limited', 429), null]) {
      const io = client(store, lost, async () => { if (error) throw error; return {}; });
      const result = await sendShopMoney(io, actor, saved);
      assert.equal(result.state, 'pending');
      assert.equal(result.error.message, error?.message ?? 'invalid_response');
      assert.deepEqual(await pendingShopMoney(store, actor, kind), [saved]);
    }
  });
}

test('two concurrent screens never overwrite an unanswered payout or an unrelated refund', async () => {
  const bytes = new Map(), posted = [];
  const screen = () => client(deviceStore(bytes), async (path, body) => { posted.push(body); return lost(); });
  await Promise.all([payout, { ...payout, amountAgorot: 20 }, refund].map(draft => sendShopMoney(screen(), actor, draft)));
  assert.equal(posted.length, 2);
  for (const draft of [payout, refund]) {
    const [saved] = await pendingShopMoney(deviceStore(bytes), actor, draft.kind);
    assert.equal(saved.amountAgorot, 1000);
    assert.ok(posted.some(body => reqIdOf(body) === saved.requestId));
  }
});

test('a repeat refund needs an exact warning and cannot inherit confirmation for another amount, reason, order or total', async () => {
  const fields = { amountAgorot: 1000, detail: 'Missing bread', refundedAgorot: 1000, settlementMethod: 'cash' };
  const io = client(deviceStore(), async () => { throw failure('refund_already_recorded', 409); });
  const warning = await sendShopMoney(io, actor, refundDraft(24, fields));
  assert.equal(warning.state, 'refused');
  assert.equal(refundDraft(24, fields, warning).additional, true);
  assert.equal(refundDraft(25, fields, warning).additional, undefined);
  for (const edit of [{ amountAgorot: 750 }, { detail: 'Different bag' }, { refundedAgorot: 2000 }, { settlementMethod: 'account_credit' }]) {
    assert.equal(refundDraft(24, { ...fields, ...edit }, warning).additional, undefined);
  }
});

test('delete failure persists settled=refused across a fresh module instance and reconciles by GET only', async () => {
  const bytes = new Map();
  const base = deviceStore(bytes);
  const store = {
    ...base,
    async set(key, value, required) {
      if (value === null || value === '[]') throw new Error('delete refused');
      return base.set(key, value, required);
    },
  };
  const refused = await sendShopMoney(client(store, async () => { throw failure('insufficient_balance', 409); }), actor, payout);
  assert.equal(refused.state, 'refused');
  assert.equal(refused.cleanupFailed, true);
  assert.equal(refused.pending[0].settled, 'refused');

  // A fresh import has no process-local knowledge of the refusal.
  const restarted = await import('../src/shop-money-command.ts?restart=1');
  const [saved] = await restarted.pendingShopMoney(deviceStore(bytes), actor, 'payout');
  assert.equal(saved.settled, 'refused');
  let posted = 0, fetched = 0;
  const result = await restarted.sendShopMoney({
    store: deviceStore(bytes), alive: () => true,
    send: async () => { posted++; return receipt('/payout'); },
    receipt: async path => { fetched++; assert.equal(path, `/admin/merchants/24/payout/${saved.requestId}`); return lookup(saved, null); },
  }, actor, saved);
  assert.equal(posted, 0, 'a refused payout must never be re-POSTed after restart');
  assert.equal(fetched, 1);
  assert.equal(result.state, 'refused');
  assert.equal(result.error.message, 'shop_money_no_record');
  assert.deepEqual(await restarted.pendingShopMoney(deviceStore(bytes), actor, 'payout'), []);
});

test('sign-out before acknowledgement and failed cleanup preserve an unseen receipt across restart', async () => {
  const bytes = new Map();
  const base = deviceStore(bytes);
  const result = await sendShopMoney(client(base, receipt), actor, payout);
  assert.equal(result.state, 'recorded');
  let alive = true;
  const readOnly = {
    ...base,
    async get(...args) { alive = false; return base.get(...args); },
    async set() { throw new Error('read only'); },
  };
  await acknowledgeShopMoney(readOnly, result.command, () => alive);
  await assert.rejects(seen(readOnly, result.command), /read only/);
  const restarted = await import('../src/shop-money-command.ts?unseen');
  const store = deviceStore(bytes);
  assert.deepEqual(await restarted.pendingShopMoney(store, actor + 1, 'payout'), []);
  const [saved] = await restarted.pendingShopMoney(store, actor, 'payout');
  assert.deepEqual(saved, result.command);
  let posted = 0;
  const verified = await restarted.sendShopMoney({
    store, alive: () => true,
    send: async () => { posted++; return receipt('/payout'); },
    receipt: async () => lookup(saved, { ...entryFor(saved), detail: 'p-101' }),
  }, actor, saved);
  assert.equal(posted, 0);
  assert.equal(verified.state, 'recorded');
  await seen(store, saved);
  assert.deepEqual(await pendingShopMoney(store, actor, 'payout'), []);
});

for (const draft of [payout, refund]) test(`${draft.kind} transport never retries a dropped response even if the next attempt would succeed`, async () => {
  const { configureApi, request } = await import('../src/api-client.ts');
  configureApi('test-token', () => {});
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    calls++;
    if (calls === 1) throw new TypeError('lost response after refusal or commit');
    return Response.json(receipt(new URL(url).pathname, JSON.parse(options.body)));
  };
  try {
    const store = deviceStore();
    const res = await sendShopMoney({
      store, alive: () => true,
      send: (path, body) => request(`https://wind.test/api${path}${draft === refund ? '?journeyProtocol=1' : ''}`, body),
    }, actor, draft);
    assert.equal(calls, 1);
    assert.equal(res.state, 'pending');
    assert.equal(res.error.message, 'network');
    assert.deepEqual(await pendingShopMoney(store, actor, draft.kind), [res.command]);
  } finally {
    configureApi(null, () => {});
    globalThis.fetch = originalFetch;
  }
});

test('session_changed preserves the actual server refusal code while keeping a late 403 pending', async () => {
  const { configureApi, request } = await import('../src/api-client.ts');
  const originalFetch = globalThis.fetch;
  try {
    for (const [status, error] of [[409, 'insufficient_balance'], [403, 'forbidden']]) {
      const store = deviceStore();
      configureApi('old-session', () => {});
      globalThis.fetch = async () => {
        configureApi('next-session', () => {});
        return Response.json({ error }, { status });
      };
      const io = client(store, (path, body) => request('https://wind.test/api' + path, body));
      const result = await sendShopMoney(io, actor, payout);
      assert.equal(result.error.message, 'session_changed');
      assert.equal(result.error.servedStatus, status);
      assert.equal(result.error.servedError, error);
      assert.equal(result.state, status === 403 ? 'pending' : 'refused');
      assert.equal((await pendingShopMoney(store, actor, 'payout')).length, Number(status === 403));
    }
  } finally {
    configureApi(null, () => {});
    globalThis.fetch = originalFetch;
  }
});

test('an older pasted payout reference can be checked without posting or hiding another receipt', async () => {
  const store = deviceStore();
  const old = { ...payout, detail: 'Cafe\u200b\u0301-17', actorId: actor, requestId: '11223344-1234-1234-1234-112233445566' };
  const second = { ...old, targetId: 25, detail: 'PAY-25', requestId: '11223344-1234-1234-1234-112233445567' };
  await store.set('adminShopMoney.v1.7.payout', JSON.stringify([old, second]), true);
  const [restored, other] = await pendingShopMoney(store, actor, 'payout');
  assert.equal(restored.detail, 'Café-17');
  assert.deepEqual(other, second);
  const reads = [];
  const io = client(store, assert.fail, async path => {
    reads.push(path);
    return lookup(old, entryFor(old), Date.now());
  });
  const result = await sendShopMoney(io, actor, restored);
  assert.equal(result.state, 'recorded');
  assert.deepEqual(reads, [`/admin/merchants/24/payout/${old.requestId}`]);
  await seen(store, restored);
  assert.deepEqual(await pendingShopMoney(store, actor, 'payout'), [second]);
});

test('payout validation rejects invisible bidi marks and uncollapsed whitespace', async () => {
  for (const detail of ['PAY\u200f-01', 'PAY  01', 'PAY\u200b-01', 'A\u200d', '\u2060\u2060']) {
    await assert.rejects(sendShopMoney(client(deviceStore(), receipt), actor, { ...payout, detail }), /invalid_input/);
  }
});

test('historical marks between a base letter and accent do not create a different reference or reason', () => {
  assert.equal(moneyDetailKey('Cafe\u200B\u0301-17'), moneyDetailKey('Café-17'));
  assert.equal(moneyDetailKey('\u0627\u200F\u0654كياس تالفة'), moneyDetailKey('أكياس تالفة'));
});

test('versioned payouts require verified channel and reference in receipts and release terminal payout refusals', async () => {
  const versioned = { ...payout, expectedTermsVersion: 2 };
  for (const code of ['terms_missing', 'terms_stale', 'payout_under_minimum', 'not_due']) {
    const store = deviceStore();
    const res = await sendShopMoney(client(store, async () => { throw failure(code, 409); }), actor, versioned);
    assert.equal(res.state, 'refused');
    assert.equal(res.error.message, code);
    assert.deepEqual(await pendingShopMoney(store, actor, 'payout'), []);
  }
  const channelEntry = (extra = {}) => ({ ...entryFor(versioned), payoutChannel: 'bank_transfer', reference: versioned.detail, ...extra });
  for (const bad of [{ payoutChannel: undefined }, { payoutChannel: 'wire' }, { reference: 'OTHER' }]) {
    const store = deviceStore();
    const res = await sendShopMoney(client(store, async (_, body) => lookup({ ...versioned, requestId: body.moneyRequestId }, channelEntry(bad), Date.now())), actor, versioned);
    assert.equal(res.state, 'pending');
    assert.equal(res.error.message, 'invalid_response');
  }
  const store = deviceStore();
  const ok = await sendShopMoney(client(store, async (_, body) => {
    assert.equal(body.expectedTermsVersion, 2);
    return lookup({ ...versioned, requestId: body.moneyRequestId }, channelEntry(), Date.now());
  }), actor, versioned);
  assert.equal(ok.state, 'recorded');
  assert.equal(ok.payoutChannel, 'bank_transfer');
  assert.equal(ok.reference, versioned.detail);
});

test('refund settlementMethod validates drafts, surfaces cash receipts, releases unavailable credit refusals and preserves historical recovery', async () => {
  await assert.rejects(sendShopMoney(client(deviceStore(), receipt), actor,
    refundDraft(24, { amountAgorot: 1000, detail: 'Missing bread', refundedAgorot: 0 })), /invalid_input/);
  await assert.rejects(sendShopMoney(client(deviceStore(), receipt), actor,
    refundDraft(24, { amountAgorot: 1000, detail: 'Missing bread', refundedAgorot: 0, settlementMethod: 'wire' })), /invalid_input/);

  const credit = refundDraft(24, { amountAgorot: 1000, detail: 'Missing bread', refundedAgorot: 0, settlementMethod: 'account_credit' });
  const creditStore = deviceStore();
  const denied = await sendShopMoney(client(creditStore, async (_, body) => {
    assert.equal(body.settlementMethod, 'account_credit');
    throw failure('settlement_method_unavailable', 409);
  }), actor, credit);
  assert.equal(denied.state, 'refused');
  assert.equal(denied.error.message, 'settlement_method_unavailable');
  assert.deepEqual(await pendingShopMoney(creditStore, actor, 'refund'), []);

  const cashStore = deviceStore();
  const first = await sendShopMoney(client(cashStore, async (_, body) => {
    assert.equal(body.settlementMethod, 'cash');
    return lost();
  }), actor, refund);
  assert.equal(first.state, 'pending');
  const [saved] = await pendingShopMoney(cashStore, actor, 'refund');
  for (const mismatch of [
    lookup(saved, { ...entryFor(saved), settlementMethod: null }),
    lookup(saved, { ...entryFor(saved), settlementMethod: 'account_credit' }),
    lookup(saved, { ...entryFor(saved), settlementMethod: 'wire' }),
  ]) {
    const res = await sendShopMoney(client(cashStore, lost, async () => mismatch), actor, saved);
    assert.equal(res.state, 'pending');
    assert.equal(res.error.message, 'idempotency_conflict');
  }
  const recovered = await sendShopMoney(client(cashStore, lost, async () => lookup(saved, entryFor(saved))), actor, saved);
  assert.equal(recovered.state, 'recorded');
  assert.equal(recovered.settlementMethod, 'cash');

  // Old servers reject refundRequestId with 400 invalid_input before moving money; client releases cleanly.
  const oldServerStore = deviceStore();
  const rejected = await sendShopMoney(client(oldServerStore, async (_, body) => {
    assert.equal(Object.hasOwn(body, 'moneyRequestId'), false);
    assert.ok(body.refundRequestId);
    throw failure('invalid_input', 400);
  }), actor, refund);
  assert.equal(rejected.state, 'refused');
  assert.equal(rejected.error.message, 'invalid_input');
  assert.deepEqual(await pendingShopMoney(oldServerStore, actor, 'refund'), []);

  // Historical saved command without settlementMethod recovers a NULL receipt and rejects unsupported methods.
  const oldStore = deviceStore();
  const old = { kind: 'refund', targetId: 24, amountAgorot: 1000, detail: 'Missing bread', refundedAgorot: 0,
    actorId: actor, requestId: '11223344-1234-1234-1234-112233445599' };
  await oldStore.set('adminShopMoney.v1.7.refund', JSON.stringify([old]), true);
  for (const badMethod of ['account_credit', 'wire']) {
    const mismatch = await sendShopMoney(client(oldStore, assert.fail, async () =>
      lookup(old, { targetId: 24, actorId: actor, amountAgorot: 1000, detail: 'Missing bread', settlementMethod: badMethod }, Date.now())), actor, old);
    assert.equal(mismatch.state, 'pending');
    assert.equal(mismatch.error.message, 'idempotency_conflict');
  }
  const oldOk = await sendShopMoney(client(oldStore, assert.fail, async () =>
    lookup(old, { targetId: 24, actorId: actor, amountAgorot: 1000, detail: 'Missing bread', settlementMethod: null }, Date.now())), actor, old);
  assert.equal(oldOk.state, 'recorded');
  assert.equal(oldOk.settlementMethod, undefined);

  // Pre-#07 guarded command that lost its reply against a #07+ server (which defaulted to 'cash') recovers GET-only.
  const upgradedStore = deviceStore();
  const pre07Saved = { kind: 'refund', targetId: 24, amountAgorot: 1000, detail: 'Missing bread', refundedAgorot: 0,
    actorId: actor, requestId: '11223344-1234-1234-1234-112233445588', guarded: true, acceptUntil: Date.now() + 30_000 };
  await upgradedStore.set('adminShopMoney.v1.7.refund', JSON.stringify([pre07Saved]), true);
  const upgradedReads = [];
  const upgradedOk = await sendShopMoney(client(upgradedStore, assert.fail, async path => {
    upgradedReads.push(path);
    return lookup(pre07Saved, { targetId: 24, actorId: actor, amountAgorot: 1000, detail: 'Missing bread', settlementMethod: 'cash' }, Date.now());
  }), actor, pre07Saved);
  assert.deepEqual(upgradedReads, [`/admin/orders/24/shop/refund/${pre07Saved.requestId}`]);
  assert.equal(upgradedOk.state, 'recorded');
  assert.equal(upgradedOk.settlementMethod, 'cash');
  await seen(upgradedStore, pre07Saved);
  assert.deepEqual(await pendingShopMoney(upgradedStore, actor, 'refund'), []);
});
