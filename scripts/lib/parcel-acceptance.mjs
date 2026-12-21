import assert from 'node:assert/strict';

const normalPath = path => path.replace(/\/+$/, '') || '/';

function routeMatches(url, base, path, params = {}) {
  const expected = new URL(path, base);
  return url.origin === expected.origin && normalPath(url.pathname) === normalPath(expected.pathname)
    && Object.entries(params).every(([key, value]) => {
      const values = url.searchParams.getAll(key);
      return values.length === 1 && values[0] === String(value);
    });
}

// Runs in the page via locator.evaluate(). Compare the layout-space button with the portion a
// zoomed, panned or keyboard-reduced visual viewport can actually expose. Never scroll here.
export function actionFullyReachable(button) {
  const { left, right, top, bottom, height, width } = button.getBoundingClientRect();
  const viewport = window.visualViewport;
  // Do not mix innerHeight with an offset visual viewport: some engines resize both during zoom.
  const leftEdge = viewport ? viewport.offsetLeft : 0;
  const topEdge = viewport ? viewport.offsetTop : 0;
  const rightEdge = viewport ? leftEdge + viewport.width : window.innerWidth;
  const bottomEdge = viewport ? topEdge + viewport.height : window.innerHeight;
  if (![left, right, top, bottom, height, width, leftEdge, topEdge, rightEdge, bottomEdge].every(Number.isFinite)
    || rightEdge <= leftEdge || bottomEdge <= topEdge) return false;
  if (width < 44 || height < 44 || left < leftEdge - 0.5 || right > rightEdge + 0.5
    || top < topEdge - 0.5 || bottom > bottomEdge + 0.5) return false;
  const tests = [[left + 4, (top + bottom) / 2], [right - 4, (top + bottom) / 2],
    [(left + right) / 2, top + 4], [(left + right) / 2, bottom - 4], [(left + right) / 2, (top + bottom) / 2]];
  return tests.every(([px, py]) => button.contains(document.elementFromPoint(px, py)));
}

export async function followParcelOrderAgain(page, { base, source, parcel, againLabel, sourceLandmark, stage }) {
  assert.ok(routeMatches(new URL(page.url()), base, source), `${stage}: wrong starting route; got ${page.url()}`);
  if (sourceLandmark) await sourceLandmark.waitFor({ state: 'visible' });
  const action = page.getByRole('button', { name: againLabel, exact: true });
  await action.waitFor({ state: 'visible' }); // required, never count-then-skip
  assert.equal(await action.count(), 1, `${stage}: expected exactly one Order Again button`);
  assert.ok(await action.isEnabled(), `${stage}: Order Again is disabled`);
  await action.scrollIntoViewIfNeeded(); // the receipt may be longer than the screen
  assert.ok(await action.evaluate(actionFullyReachable), `${stage}: Order Again is clipped or obstructed in the visual viewport`);
  await action.click();

  const matches = url => routeMatches(url, base, '/book', { again: parcel.id, service: 'parcel' });
  await page.waitForURL(matches, { timeout: 5_000 });
  // A URL or a skeleton is not enough. Trip mode and both real, fixture-specific stops must render.
  await page.getByTestId('booking-summary').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: parcel.pickupLabel, exact: true }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: parcel.dropoffLabel, exact: true }).waitFor({ state: 'visible' });
  assert.ok(matches(new URL(page.url())), `${stage}: changed route before proving booking; got ${page.url()}`);
}
