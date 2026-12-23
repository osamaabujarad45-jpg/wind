// The gesture of the profile dock, run for real: hold the account tab, slide to a profile, let go (src/profile-dock-state.ts).
import assert from 'node:assert/strict';
import test from 'node:test';
import { createDock } from '../src/profile-dock-state.ts';

// The tab bar starts at 700; Personal stands nearest the thumb.
const rows = [{ key: 'shop', top: 440, bottom: 520 }, { key: 'captain', top: 528, bottom: 608 }, { key: 'personal', top: 616, bottom: 692 }];
const held = (list = rows) => { const dock = createDock(); dock.hold(700, 725); dock.place(list); return dock; };

test('one finger holds, slides to a profile and switches to it by letting go', () => {
  const dock = held();
  assert.deepEqual(dock.get(), { phase: 'held', over: null, anchor: 700 });
  dock.move(660); assert.equal(dock.get().over, 'personal');
  dock.move(560); assert.equal(dock.get().over, 'captain');
  dock.move(480); assert.equal(dock.get().over, 'shop');
  assert.equal(dock.release(), 'shop');
});

test('a finger that trembles while holding chooses nothing, and the rows stay to be tapped', () => {
  const dock = held();
  dock.move(714);
  assert.equal(dock.get().over, null);
  assert.equal(dock.release(), null);
  assert.equal(dock.get().phase, 'open');
});

test('sliding away from every row and letting go closes the dock without switching', () => {
  const dock = held();
  dock.move(480); dock.move(300);
  assert.equal(dock.get().over, null);
  assert.equal(dock.release(), null);
  assert.equal(dock.get().phase, 'closed');
  // Back on the tab counts as nowhere too.
  const back = held(); back.move(560); back.move(728);
  assert.equal(back.release(), null);
  assert.equal(back.get().phase, 'closed');
});

test('the gap between two rows belongs to the nearer one', () => {
  const dock = held();
  dock.move(523); assert.equal(dock.get().over, 'shop');
  dock.move(526); assert.equal(dock.get().over, 'captain');
});

test('a finger already up there when the rows land takes hold of its row', () => {
  const dock = createDock();
  dock.hold(700, 725); dock.move(560);
  assert.equal(dock.get().over, null);
  dock.place(rows);
  assert.equal(dock.get().over, 'captain');
});

test('an unavailable profile can be read under the finger but never chosen', () => {
  const dock = held(rows.map(row => ({ ...row, disabled: row.key === 'captain' })));
  dock.move(560);
  assert.equal(dock.get().over, 'captain');
  assert.equal(dock.release(), null);
  assert.equal(dock.get().phase, 'open', 'its reason stays readable');
});

test('a second finger or an interruption ends the hold and nothing is chosen', () => {
  const dock = held();
  dock.move(480); dock.cancel();
  assert.deepEqual(dock.get(), { phase: 'closed', over: null, anchor: 700 });
  assert.equal(dock.release(), null);
  dock.move(480);
  assert.equal(dock.get().over, null, 'late moves of the old finger are ignored');
});

test('opened by a keyboard it never follows a finger', () => {
  const dock = createDock();
  dock.open(700); dock.place(rows); dock.move(480);
  assert.deepEqual(dock.get(), { phase: 'open', over: null, anchor: 700 });
  assert.equal(dock.release(), null);
  dock.cancel(); assert.equal(dock.get().phase, 'open', 'only a finger can be interrupted');
  dock.close(); assert.equal(dock.get().phase, 'closed');
});

test('it tells the screen only when something changed', () => {
  const dock = held();
  let told = 0; const stop = dock.subscribe(() => { told++; });
  dock.move(660); dock.move(655); dock.move(650);
  assert.equal(told, 1);
  stop(); dock.move(480);
  assert.equal(told, 1);
});
