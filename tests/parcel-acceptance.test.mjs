import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { copy } from '../src/copy.ts';
import { actionFullyReachable, followParcelOrderAgain } from '../scripts/lib/parcel-acceptance.mjs';

// Serialize the function the same way Playwright does. These are browser-contract tests, not a mobile-device run.
function actionEvaluation(fn, options = {}) {
  const { box = [12, 598, 308, 646], viewport, innerWidth = 375, innerHeight = 738, blocked = () => false } = options;
  const [left, top, right, bottom] = box;
  const button = {
    getBoundingClientRect: () => ({ left, top, right, bottom, width: right - left, height: bottom - top }),
    contains: point => point === button,
  };
  return runInNewContext(`(${fn})(button)`, {
    button,
    window: { innerWidth, innerHeight, visualViewport: viewport },
    document: { elementFromPoint: (x, y) => blocked(x, y) ? null : button },
  });
}

test('a layout-height false green fails when the visual viewport ends at y=669', () => {
  const box = [12, 672, 363, 720];
  assert.equal(actionEvaluation(actionFullyReachable, { box }), true, 'explicit layout fallback when the API is absent');
  assert.equal(actionEvaluation(actionFullyReachable,
    { box, viewport: { offsetLeft: 0, offsetTop: 0, width: 375, height: 669 } }), false);
  assert.equal(actionEvaluation(actionFullyReachable,
    { box: [12, 608, 363, 656], viewport: { offsetLeft: 0, offsetTop: 0, width: 375, height: 669 } }), true);
});

test('zoom/pan, obstruction and invalid viewport do not get credited as visible', () => {
  const options = { innerWidth: 320, viewport: { offsetLeft: 12, offsetTop: 100, width: 296, height: 520 } };
  assert.equal(actionEvaluation(actionFullyReachable, { ...options, box: [12, 100, 308, 148] }), true);
  assert.equal(actionEvaluation(actionFullyReachable, {
    box: [30, 348, 285, 396], innerWidth: 272, innerHeight: 360,
    viewport: { offsetLeft: 24, offsetTop: 40, width: 272, height: 360 },
  }), true, 'panned control is visible even if inner dimensions also changed with zoom');
  assert.equal(actionEvaluation(actionFullyReachable, { ...options, box: [0, 100, 296, 148] }), false, 'clips left after pan');
  assert.equal(actionEvaluation(actionFullyReachable, { ...options, box: [12, 85, 308, 133] }), false, 'clips top after pan');
  assert.equal(actionEvaluation(actionFullyReachable, { ...options, box: [12, 100, 308, 148], blocked: x => x < 20 }), false,
    'a visible center does not excuse a blocker over the left click area');
  assert.equal(actionEvaluation(actionFullyReachable, { ...options, box: [12, 100, 308, 143] }), false, 'action shorter than 44 px');
  assert.equal(actionEvaluation(actionFullyReachable, { ...options, viewport: { ...options.viewport, height: NaN } }), false);
});

const base = 'http://localhost:4292';
const from = 'Fixture Gate', to = 'Fixture Door';
const destination = '/book/?service=parcel&again=81';
function fixture({ c = copy.en, source = '/receipt/81', start = source, afterClick = destination, afterRender = afterClick,
  count = 1, enabled = true, sourceReady = true, summaryVisible = true, stopsVisible = true, geometry } = {}) {
  let href = new URL(start, base).href;
  let clicks = 0;
  let scrolled = false;
  const parcel = { id: 81, pickupLabel: `${c.pickup}: ${from}`, dropoffLabel: `${c.dropoff}: ${to}` };
  const visible = (allowed, why) => async options => {
    assert.deepEqual(options, { state: 'visible' });
    assert.ok(allowed, why);
  };
  const locator = {
    waitFor: visible(count > 0, 'missing Order Again action'), count: async () => count, isEnabled: async () => enabled,
    scrollIntoViewIfNeeded: async () => { scrolled = true; },
    evaluate: async fn => { assert.ok(scrolled); return actionEvaluation(fn, geometry); },
    click: async () => { clicks++; href = new URL(afterClick, base).href; },
  };
  const page = {
    url: () => href,
    getByRole: (role, { name, exact }) => {
      assert.equal(role, 'button');
      assert.equal(exact, true);
      if (name === c.orderAgain) return locator;
      assert.ok([parcel.pickupLabel, parcel.dropoffLabel].includes(name), `wrong localized route landmark: ${name}`);
      if (name === parcel.dropoffLabel) href = new URL(afterRender, base).href;
      return { waitFor: visible(stopsVisible, 'missing copied stop') };
    },
    getByTestId: id => {
      assert.equal(id, 'booking-summary');
      return { waitFor: visible(summaryVisible, 'missing real booking landmark') };
    },
    waitForURL: async match => { assert.equal(match(new URL(href)), true, 'missing exact booking URL'); },
  };
  return { run: () => followParcelOrderAgain(page, {
    base, source, againLabel: c.orderAgain, parcel, stage: 'synthetic parcel QA',
    sourceLandmark: { waitFor: visible(sourceReady, 'missing receipt landmark') },
  }), clicks: () => clicks };
}

for (const lang of ['en', 'ar']) {
  test(`parcel evidence waits for the actual ${lang} receipt action, copied stops and path`, async () => {
    const scenario = fixture({ c: copy[lang], geometry: {
      box: [12, 436, 308, 484], innerWidth: 320, innerHeight: 568,
      viewport: { offsetLeft: 0, offsetTop: 0, width: 320, height: 530 },
    } });
    await scenario.run();
    assert.equal(scenario.clicks(), 1);
  });
}

test('cancelled tracker -> booking proves the same selected parcel and service', async () => {
  const scenario = fixture({ source: '/order/81/', start: '/order/81' });
  await scenario.run();
  assert.equal(scenario.clicks(), 1);
});

const negatives = [
  ['wrong start route', { start: '/orders' }, /wrong starting route/, 0],
  ['route alone but receipt did not render', { sourceReady: false }, /missing receipt landmark/, 0],
  ['missing action', { count: 0 }, /missing Order Again/, 0],
  ['ambiguous action', { count: 2 }, /exactly one/, 0],
  ['disabled action', { enabled: false }, /disabled/, 0],
  ['keyboard-height false green', { geometry: { box: [12, 672, 363, 720], viewport: { offsetLeft: 0, offsetTop: 0, width: 375, height: 669 } } }, /clipped or obstructed/, 0],
  ['click leaves the app on the receipt', { afterClick: '/receipt/81' }, /missing exact booking URL/, 1],
  ['unrelated map remains open', { afterClick: '/order/81' }, /missing exact booking URL/, 1],
  ['wrong order ID', { afterClick: '/book?again=18&service=parcel' }, /missing exact booking URL/, 1],
  ['duplicated order ID query', { afterClick: '/book?again=81&again=18&service=parcel' }, /missing exact booking URL/, 1],
  ['wrong service', { afterClick: '/book?again=81&service=ride' }, /missing exact booking URL/, 1],
  ['wrong origin', { afterClick: 'http://localhost:4293/book?again=81&service=parcel' }, /missing exact booking URL/, 1],
  ['correct URL but no booking', { summaryVisible: false }, /missing real booking landmark/, 1],
  ['correct booking route but no copied stops', { stopsVisible: false }, /missing copied stop/, 1],
  ['redirect before the render proof', { afterRender: '/orders' }, /changed route/, 1],
];
for (const [name, values, error, expectedClicks] of negatives) {
  test(`parcel gate rejects ${name}`, async () => {
    const scenario = fixture(values);
    await assert.rejects(scenario.run, error);
    assert.equal(scenario.clicks(), expectedClicks);
  });
}
