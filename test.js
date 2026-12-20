// Run: node test.js
const assert = require('assert');
const Core = require('./core.js');
const Gen = require('./generator.js');

// ---- visible range ----
let r = Core.getVisibleRange(0, 440, 22, 50000, 5);
assert.deepStrictEqual(r, { start: 0, end: 30, offsetY: 0 }); // 20 visible + 10 overscan
r = Core.getVisibleRange(22000, 440, 22, 50000, 5);
assert.strictEqual(r.start, 995);
assert.strictEqual(r.offsetY, 995 * 22);
r = Core.getVisibleRange(22 * 49990, 440, 22, 50000, 5);
assert.strictEqual(r.end, 50000); // clamped at the end
// worst case row count for a viewport capped at 48 rows stays under 60
r = Core.getVisibleRange(22 * 25000, 48 * 22, 22, 50000, 5);
assert.ok(r.end - r.start <= 60, 'slice is ' + (r.end - r.start));

// ---- generator ----
const g = Gen.create(1);
const initial = g.initial(50000, 1_700_000_000_000);
assert.strictEqual(initial.length, 50000);
assert.strictEqual(initial[49999].ts, 1_700_000_000_000);
assert.ok(initial.every((l) => ['INFO', 'WARN', 'ERROR', 'DEBUG'].includes(l.level)));
assert.deepStrictEqual(Gen.create(7).batch(3, 0).map((l) => l.msg), Gen.create(7).batch(3, 0).map((l) => l.msg)); // deterministic
assert.ok(initial.some((l) => l.level === 'ERROR'));
assert.ok(!initial.some((l) => /\{(svc|ms|id|ip|n)\}/.test(l.msg)), 'unfilled placeholder');

// ---- store: filters ----
const store = Core.createStore();
store.append(initial);
assert.strictEqual(store.total(), 50000);
assert.strictEqual(store.filteredCount(), 50000);
store.setLevels(['ERROR']);
const errors = initial.filter((l) => l.level === 'ERROR').length;
assert.strictEqual(store.filteredCount(), errors);
assert.ok(store.at(0).level === 'ERROR' && store.at(errors - 1).level === 'ERROR');

// live logs respect the active filter
const live = g.batch(200, 1_700_000_001_000);
const liveErrors = live.filter((l) => l.level === 'ERROR').length;
const res = store.append(live);
assert.strictEqual(res.added, liveErrors);
assert.strictEqual(store.filteredCount(), errors + liveErrors);

// ---- store: search ----
store.setLevels(['INFO', 'WARN', 'ERROR', 'DEBUG']);
assert.deepStrictEqual(store.setQuery('timeout', false), { ok: true, empty: false });
const expected = [];
let pos = 0;
for (let i = 0; i < store.total(); i++) {
  if (store.at(i).lc.includes('timeout')) expected.push(i);
  pos++;
}
assert.deepStrictEqual(store.matches(), expected);
assert.strictEqual(store.isMatch(expected[0]), true);
assert.strictEqual(store.isMatch(expected[0] + 1), expected.includes(expected[0] + 1));

// match positions are positions in the FILTERED view
store.setLevels(['ERROR']);
const m2 = store.matches();
m2.forEach((p) => assert.ok(store.at(p).lc.includes('timeout') && store.at(p).level === 'ERROR'));

// appended matching logs extend matches without moving old ones
const before = store.matches().slice();
store.append([{ id: 9e6, ts: 0, level: 'ERROR', msg: 'boom Timeout here', lc: 'boom timeout here' }]);
assert.deepStrictEqual(store.matches().slice(0, before.length), before);
assert.strictEqual(store.matches().length, before.length + 1);

// regex + invalid regex keeps the old query
assert.strictEqual(store.setQuery('timeout after \\d+ms', true).ok, true);
const bad = store.setQuery('(unclosed', true);
assert.strictEqual(bad.ok, false);
assert.ok(bad.error.length > 0);
assert.ok(store.matches().length > 0, 'old query still active after a bad regex');

// ranges for highlighting
assert.deepStrictEqual(Core.makeMatcher('ab', false).ranges('xxABxxab'), [[2, 4], [6, 8]]);
assert.deepStrictEqual(Core.makeMatcher('a*', true).ranges('baab'), [[1, 3]]);

// ---- trim keeps memory bounded and indices consistent ----
const small = Core.createStore({ maxLogs: 100, trimBy: 40 });
const sg = Gen.create(3);
small.append(sg.batch(100, 0));
small.setQuery('a', false);
const matchCountBefore = small.matches().length;
const out = small.append(sg.batch(5, 0)); // 105 > 100 -> drops 40
assert.strictEqual(small.total(), 65);
assert.strictEqual(small.filteredCount(), 65);
assert.ok(out.removedRows === 40);
small.matches().forEach((p) => assert.ok(small.at(p).lc.includes('a')));
assert.ok(matchCountBefore >= 0);

console.log('logstream core: all tests passed');
