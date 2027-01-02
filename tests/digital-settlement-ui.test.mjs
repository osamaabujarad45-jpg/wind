// Horizon 2 Pillar 5: door collection and receipts state a digital rail's provider settlement, and cash orders keep every
// cash word, door step and payload exactly as before. A non-cash rail without a captured intent is selected, never paid.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { copy, fill } from '../src/copy.ts';
import { paymentRailById } from '../src/payment-rails.ts';
import { doorCashStep, doorMoment, digitalSettlement, isCashOrder, paymentLine, railStatusLine, receiptPaymentSummary } from '../src/receipt-payment.ts';
import { readOrder } from '../src/wire-contracts.ts';
import { orderPaymentSettlement, orderPaymentSettlementBatch, paymentSettlementField, settlementFromIntent } from '../server/domain/payments.ts';

const money = n => `₪${n}`;
const languages = ['ar', 'en'];
const paid = { ar: /مدفوع|دُفع|دفع|مسدّد/, en: /\bpaid\b/i };
const cash = { ar: /كاش|نقد/, en: /\bcash\b/i };
const digitalRails = ['card', 'apple_pay', 'mada'];
const unconfirmedStates = [undefined, null, 'pending', 'failed', 'voided'];
const settlement = state => state == null ? state : { state, amountMinor: 4500, currency: 'ILS', updatedAt: 1_700_000_000_000 };
const isolate = text => `⁨${text}⁩`;
const read = path => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('new copy is short, in both languages, and adds nothing to the design text budget', () => {
  for (const language of languages) {
    const c = copy[language];
    for (const key of ['railPaid', 'railRefunded', 'railPartRefunded', 'railUnconfirmed', 'railNoCash']) {
      assert.ok(c[key]?.trim(), `${language}: ${key}`);
      assert.ok(c[key].trim().split(/\s+/).length < 8, `${language}: ${key} stays a label`);
      assert.doesNotMatch(c[key], /[.…]$/, `${language}: ${key} has no sentence ending`);
    }
    for (const key of ['railRefunded', 'railPartRefunded', 'railUnconfirmed']) {
      assert.doesNotMatch(c[key], paid[language], `${language}: ${key} never says paid`);
      assert.doesNotMatch(c[key], cash[language], `${language}: ${key} never says cash`);
    }
    assert.doesNotMatch(c.railPaid, cash[language], `${language}: a settled rail is never cash`);
  }
});

function checkCashReceipt(language, c, role, order) {
  const { service, collected, driverName, paymentMethod } = order;
  // A ride never records door cash: "not recorded yet" beside "Cash paid" would contradict it for ever.
  const line = service === 'ride' && !collected ? c.paymentUnconfirmed : paymentLine(c, role, collected, money, fill);
  assert.deepEqual(receiptPaymentSummary(c, role, order, money, fill, language), {
    line,
    subtitle: role === 'customer' && driverName ? fill(c.receiptPaidCashTo, { name: isolate(driverName) }) : line,
    totalLabel: service === 'ride' ? c.receiptCashPaid : c.total,
  }, `${language} ${service} ${role} ${paymentMethod}`);
}

test('cash orders keep the receipt text byte for byte, and a finished ride does not wait for a door record (customer, driver, admin; AR and EN)', () => {
  for (const language of languages) {
    const c = copy[language];
    for (const paymentMethod of [undefined, null, 'cash']) {
      assert.equal(isCashOrder({ paymentMethod }), true);
      for (const service of ['ride', 'parcel', 'shop']) {
        for (const role of ['customer', 'driver', 'admin']) {
          for (const collected of [undefined, { cents: 4500, reason: null }]) {
            for (const driverName of [undefined, 'Sami']) {
              checkCashReceipt(language, c, role, { service, paymentMethod, driverName, collected, paymentSettlement: settlement('captured') });
            }
          }
        }
      }
    }
    // The cash words themselves are unchanged.
    assert.equal(c.receiptPaidCashTo, language === 'ar' ? 'كاش لـ {name}' : 'Cash to {name}');
    assert.equal(c.receiptCashPaid, language === 'ar' ? 'المدفوع كاش' : 'Cash paid');
  }
});

test('a selected digital rail without a captured intent is unconfirmed: never paid, never cash (customer and driver)', () => {
  for (const language of languages) {
    const c = copy[language];
    for (const paymentMethod of digitalRails) {
      const rail = paymentRailById(paymentMethod).label[language];
      for (const state of unconfirmedStates) {
        const order = { service: 'ride', paymentMethod, driverName: 'Sami', paymentSettlement: settlement(state) };
        assert.equal(isCashOrder(order), false);
        assert.equal(digitalSettlement(order), 'unconfirmed', `${state}`);
        const expected = fill(c.railUnconfirmed, { m: rail });
        assert.equal(railStatusLine(c, order, language, fill), expected);
        for (const role of ['customer', 'driver', 'admin']) {
          const summary = receiptPaymentSummary(c, role, order, money, fill, language);
          assert.deepEqual(summary, { line: expected, subtitle: expected, totalLabel: c.total }, `${language} ${paymentMethod} ${state} ${role}`);
          for (const text of [summary.line, summary.subtitle, summary.totalLabel]) {
            assert.doesNotMatch(text, paid[language], `${language} ${role} ${state}: "${text}" never says paid`);
            assert.doesNotMatch(text, cash[language], `${language} ${role} ${state}: "${text}" never says cash`);
          }
          assert.ok(summary.line.includes(rail), 'names the selected rail');
        }
      }
    }
  }
});

test('a provider-captured intent reads as paid with the rail; refunds read as refunded', () => {
  for (const language of languages) {
    const c = copy[language];
    for (const paymentMethod of digitalRails) {
      const rail = paymentRailById(paymentMethod).label[language];
      for (const [state, key, word] of [['captured', 'railPaid', 'paid'], ['refunded', 'railRefunded', 'refunded'], ['partially_refunded', 'railPartRefunded', 'partially_refunded']]) {
        const order = { service: 'parcel', paymentMethod, driverName: 'Sami', paymentSettlement: settlement(state) };
        assert.equal(digitalSettlement(order), word);
        const expected = fill(c[key], { m: rail });
        for (const role of ['customer', 'driver']) {
          const summary = receiptPaymentSummary(c, role, order, money, fill, language);
          assert.deepEqual(summary, { line: expected, subtitle: expected, totalLabel: c.total }, `${language} ${paymentMethod} ${state} ${role}`);
          assert.doesNotMatch(summary.subtitle, cash[language], 'never "cash to the driver"');
          assert.notEqual(summary.subtitle, fill(c.receiptPaidCashTo, { name: isolate('Sami') }));
        }
        if (state !== 'captured') assert.doesNotMatch(expected, paid[language], `${language}: ${state} is not paid`);
      }
    }
  }
  // Door cash recorded against a digital order stays visible to its driver and support as evidence, never to the customer.
  const c = copy.en;
  const order = { service: 'parcel', paymentMethod: 'card', paymentSettlement: settlement('captured'), collected: { cents: 4500, reason: null } };
  assert.equal(receiptPaymentSummary(c, 'driver', order, money, fill, 'en').line, `Card · Paid · ${fill(c.cashRecordedByDriver, { a: '₪45' })}`);
  assert.equal(receiptPaymentSummary(c, 'customer', order, money, fill, 'en').line, 'Card · Paid');
});

test('door cash step: cash parcels and shops collect as before; a digital rail never collects, at the same moment', () => {
  const base = { safetyHold: false };
  const cases = [
    [{ service: 'parcel', status: 'in_transit' }, true],
    [{ service: 'parcel', status: 'in_transit', cashPayer: 'recipient' }, true],
    [{ service: 'parcel', status: 'at_pickup', cashPayer: 'sender' }, true],
    [{ service: 'parcel', status: 'in_transit', cashPayer: 'sender' }, false],
    [{ service: 'parcel', status: 'at_pickup' }, false],
    [{ service: 'shop', status: 'in_transit' }, true],
    [{ service: 'ride', status: 'in_transit' }, false],
    [{ service: 'freight', status: 'in_transit' }, false],
  ];
  for (const [order, expected] of cases) {
    for (const paymentMethod of [undefined, 'cash']) {
      assert.equal(doorCashStep({ ...base, ...order, paymentMethod }, true), expected, `${JSON.stringify(order)} ${paymentMethod}`);
      assert.equal(doorCashStep({ ...base, ...order, paymentMethod }, false), false, 'only the assigned captain');
      assert.equal(doorCashStep({ ...order, paymentMethod, safetyHold: true }, true), false, 'never during a safety pause');
    }
    for (const paymentMethod of digitalRails) {
      for (const state of [...unconfirmedStates, 'captured', 'refunded', 'partially_refunded']) {
        const digital = { ...base, ...order, paymentMethod, paymentSettlement: settlement(state) };
        assert.equal(doorCashStep(digital, true), false, `${paymentMethod} ${state}: no door cash or variance`);
        assert.equal(doorMoment(digital, true), expected, 'the digital card shows at the moment cash would have been taken');
      }
    }
  }
});

test('the order screen and captain views wire the cash gate; cash wording stays for cash orders', () => {
  const screen = read('app/order/[id].tsx');
  assert.ok(screen.includes('const cashOrder = isCashOrder(order);'));
  assert.ok(screen.includes('const doorStep = doorCashStep(order, !!mine);'), 'doorStep is false for every digital order');
  assert.ok(screen.includes('const digitalDoor = !cashOrder && doorMoment(order, !!mine);'));
  assert.ok(screen.includes('{digitalDoor && <CaptainDigitalPaymentCard order={order} />}'));
  assert.ok(screen.includes('paymentMethod={order.paymentMethod} paymentSettlement={order.paymentSettlement}'), 'the trip code panel knows the rail');
  assert.ok(screen.includes("showRideTripCode ? cashOrder ? fill(c.tripCodeEndCollect, { p: money(dueCents / 100) }) : c.advance_in_transit_ride"),
    'a digital ride ends without "collect"');
  assert.ok(screen.includes('<Detail label={c.payWith} value={cashOrder ? c.cash : railStatusLine(c, order, language, fill)} />'));
  assert.ok(screen.includes('const dueLabel = cashOrder ? c.cashToCollect : c.total;'));
  assert.ok(screen.includes("order.service === 'ride' ? cashOrder ? fill(c.tripCodePay, { p: money(dueCents / 100) }) : railStatusLine(c, order, language, fill)"),
    'a digital rider is not told to pay cash before giving the trip code');
  assert.ok(!/doorStep = !!mine && !order\.safetyHold && \(/.test(screen), 'one door rule, in receipt-payment.ts');

  const views = read('cash-code-views.tsx');
  assert.ok(views.includes('export function CaptainDigitalPaymentCard'));
  assert.ok(views.includes("{`${railStatusLine(c, order, language, fill)} · ${c.railNoCash}`}"), 'the captain is told not to take cash');
  assert.ok(views.includes("? fill(c.tripCodeAgreedCash, { p: money(dueCents / 100) })\n      : `${railStatusLine(c, paying, language, fill)} · ${c.railNoCash}`"));
  assert.ok(!views.includes('pickupCashToCaptainNow'), 'no duplicate cash-to-captain phrase in the focus card');
  assert.ok(views.includes('const cashLine = digital ?? fill(senderPays ? c.pickupCashNow : c.pickupCashRecipient, { p: money(dueCents / 100) });'), 'digital settlement replaces every cash phrase for a digital sender');
  assert.ok(views.includes("icon={digital ? 'card-outline' : 'cash-outline'}"), 'digital sender shows a card icon instead of cash');

  const receipt = read('app/receipt/[id].tsx');
  assert.ok(receipt.includes('const payment = receiptPaymentSummary(c, role, order, money, fill, language);'));
  for (const use of ['[c.payWith, payment.line]', 'subtitle={payment.subtitle}', '{payment.totalLabel}']) assert.ok(receipt.includes(use), use);
  assert.ok(!receipt.includes('c.receiptCashPaid'), 'the cash total label comes only from the summary');
});

test('wire contract: a settlement is optional, and a malformed one is refused', () => {
  const order = { id: 1, customerId: 2, driverId: null, service: 'parcel', status: 'searching', pickupCity: 'ramallah', dropoffCity: 'nablus',
    price: 20, createdAt: 1, updatedAt: 1, pickupNote: '', dropoffNote: '' };
  assert.equal(readOrder(order).paymentSettlement, undefined);
  assert.equal(readOrder({ ...order, paymentMethod: 'card', paymentSettlement: null }).paymentSettlement, null);
  for (const state of ['pending', 'captured', 'partially_refunded', 'refunded', 'failed', 'voided']) {
    assert.deepEqual(readOrder({ ...order, paymentMethod: 'card', paymentSettlement: settlement(state) }).paymentSettlement, settlement(state));
  }
  for (const bad of ['captured', { state: 'paid', amountMinor: 1, currency: 'ILS', updatedAt: 1 }, { state: 'captured', amountMinor: -1, currency: 'ILS', updatedAt: 1 },
    { state: 'captured', amountMinor: 1.5, currency: 'ILS', updatedAt: 1 }, { state: 'captured', amountMinor: 1, currency: 3, updatedAt: 1 }]) {
    assert.throws(() => readOrder({ ...order, paymentMethod: 'card', paymentSettlement: bad }), /invalid_response/, JSON.stringify(bad));
  }
});

/** A Persistence double: PostgreSQL with migration 17 (or SQLite), and a payment_intents table of `intents`. */
function fakeDb({ backend = 'postgres', migrated = true, intents = [] } = {}) {
  const queries = [];
  return {
    backend, queries,
    async one(sql, ...args) {
      queries.push(sql);
      if (sql.includes('to_regclass')) return migrated ? { intents: 'payment_intents', migrations: 'schema_migrations' } : { intents: null, migrations: null };
      if (sql.includes('schema_migrations WHERE version=17')) return migrated ? { version: 17 } : undefined;
      if (sql.includes('FROM payment_intents WHERE order_id=?')) return intents.filter(row => Number(row.order_id) === Number(args[0])).at(-1);
      throw new Error(`unexpected query ${sql}`);
    },
    async all(sql, ...args) {
      queries.push(sql);
      if (sql.includes('FROM payment_intents WHERE order_id IN')) return intents.filter(row => args.map(Number).includes(Number(row.order_id)));
      throw new Error(`unexpected query ${sql}`);
    },
  };
}
// PostgreSQL returns bigint columns as strings.
const intent = (orderId, status, amount = '4500') => ({ order_id: orderId, status, amount_minor: amount, currency: 'ILS', updated_at: '1700000000000' });

test('server projection: omitted on SQLite and for cash; the exact intent state for a digital order on PostgreSQL', async () => {
  // SQLite (or PostgreSQL before migration 17) has no payments: nothing is read and the field is omitted.
  for (const db of [fakeDb({ backend: 'sqlite', intents: [intent(7, 'captured')] }), fakeDb({ migrated: false, intents: [intent(7, 'captured')] })]) {
    assert.deepEqual(await paymentSettlementField(db, { id: 7, payment_method: 'card' }, true), {});
    assert.equal(await orderPaymentSettlement(db, 7), null);
    assert.equal((await orderPaymentSettlementBatch(db, [7])).size, 0);
    assert.ok(!db.queries.some(sql => sql.includes('FROM payment_intents')), 'no intent query without payments');
  }
  // A cash order's DTO never gains the field, and costs no query, even when an intent row exists.
  for (const payment_method of [undefined, null, 'cash']) {
    const db = fakeDb({ intents: [intent(7, 'captured')] });
    assert.deepEqual(await paymentSettlementField(db, { id: 7, payment_method }, true), {});
    assert.equal(db.queries.length, 0);
  }
  // Only the parties and admins see it.
  const hidden = fakeDb({ intents: [intent(7, 'captured')] });
  assert.deepEqual(await paymentSettlementField(hidden, { id: 7, payment_method: 'card' }, false), {});
  assert.equal(hidden.queries.length, 0);
  // A digital order with no intent omits the field: the client shows the rail unconfirmed.
  assert.deepEqual(await paymentSettlementField(fakeDb(), { id: 7, payment_method: 'card' }, true), {});
  // Each intent state is returned exactly, with numbers from PostgreSQL's bigint strings.
  for (const status of ['pending', 'captured', 'partially_refunded', 'refunded', 'failed', 'voided']) {
    const db = fakeDb({ intents: [intent(7, status)] });
    assert.deepEqual(await paymentSettlementField(db, { id: 7, payment_method: 'apple_pay' }, true),
      { paymentSettlement: { state: status, amountMinor: 4500, currency: 'ILS', updatedAt: 1_700_000_000_000 } });
  }
  // The list path reads one batch and maps each order; a missing order falls back to no field.
  const db = fakeDb({ intents: [intent(7, 'captured'), intent(8, 'failed')] });
  const batch = await orderPaymentSettlementBatch(db, [7, 8, 9]);
  assert.deepEqual([...batch.keys()].sort(), [7, 8]);
  assert.equal(db.queries.filter(sql => sql.includes('FROM payment_intents')).length, 1);
  assert.deepEqual(await paymentSettlementField(db, { id: 8, payment_method: 'mada' }, true, batch),
    { paymentSettlement: { state: 'failed', amountMinor: 4500, currency: 'ILS', updatedAt: 1_700_000_000_000 } });
  assert.deepEqual(await paymentSettlementField(db, { id: 9, payment_method: 'card' }, true, batch), {});
  assert.equal(db.queries.filter(sql => sql.includes('FROM payment_intents')).length, 1, 'the batch is not re-read per order');
  // An unknown status or a broken amount is no evidence at all.
  for (const row of [intent(7, 'created'), intent(7, 'timeout'), intent(7, 'captured', 'x'), intent(7, 'captured', '-5'), null, undefined]) {
    assert.equal(settlementFromIntent(row), null, JSON.stringify(row));
  }
});

test('server main attaches the field for parties and admins only, from one batch per list', () => {
  const main = readFileSync(new URL('../server/main.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(main.includes('...(await paymentSettlementField(persistence, r as { id: number; payment_method?: unknown }, owner || assigned, settlements)),'));
  assert.ok(main.includes("const digitalIds = rows.filter(row => row.payment_method != null && row.payment_method !== 'cash').map(row => Number(row.id));"));
  assert.ok(main.includes('const settlements = digitalIds.length ? await orderPaymentSettlementBatch(persistence, digitalIds) : undefined;'));
});
