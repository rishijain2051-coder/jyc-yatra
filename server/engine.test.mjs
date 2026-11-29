// Run: node server/engine.test.mjs
import assert from 'node:assert/strict';
import { computeAll, countIn } from '../web/engine.js';

const T0 = Date.UTC(2026, 11, 10, 1, 0); // 06:30 IST
let n = 0;
const scan = (cp, min, yid = 'Y1') => ({ id: 'S' + String(++n).padStart(4, '0'), yid, cp, t: T0 + min * 60000 });
const trip = (start, yid) => ['C1', 'C2', 'C3', 'C3', 'C2', 'C1'].map((cp, i) => scan(cp, start + [0, 5, 10, 15, 20, 25][i], yid));
const run = (scans, adj, rules) => computeAll(scans, adj, rules).byYatri.get('Y1');

// 1. clean trip
let y = run(trip(0));
assert.equal(y.total, 1); assert.equal(y.trips[0].status, 'ok');

// 2. back-to-back trips sharing the C1 scan at the boundary
const shared = [...trip(0), ...trip(25).slice(1)];
y = run(shared);
assert.equal(y.total, 2, 'shared boundary');

// 3. back-to-back with a separate start scan 5 min later
y = run([...trip(0), ...trip(30)]);
assert.equal(y.total, 2); assert.equal(y.trips.length, 2);

// 4. duplicates (double tap, second volunteer) are ignored
const d = trip(0); y = run([...d, { ...d[1], id: 'DUP1', t: d[1].t + 20000 }]);
assert.equal(y.total, 1); assert.equal(y.dups, 1);

// 5. one missed scan: strict rule → partial for review; credit → counts
const miss = trip(0).filter((_, i) => i !== 1);
let r = computeAll(miss, [], {});
y = r.byYatri.get('Y1');
assert.equal(y.total, 0); assert.equal(y.trips[0].status, 'partial'); assert.deepEqual(y.trips[0].missed, [1]);
assert.equal(r.review.length, 1);
y = run(miss, [{ kind: 'credit', scanId: miss[2].id }]);
assert.equal(y.total, 1); assert.equal(y.trips[0].status, 'credited');

// 6. with allowedMisses=1 the same trip counts automatically
y = run(miss, [], { allowedMisses: 1 });
assert.equal(y.trips[0].status, 'auto'); assert.equal(y.total, 1);

// 7. missed start scan still forms one trip
y = run(trip(0).slice(1), [], { allowedMisses: 1 });
assert.equal(y.total, 1); assert.deepEqual(y.trips[0].missed, [0]);

// 8. turned back halfway (C1, C2, C1) → partial, never counted
n = 1000; y = run([scan('C1', 0), scan('C2', 5), scan('C1', 12)]);
assert.equal(y.total, 0); assert.ok(y.trips.every(t => !t.counted));

// 9. void trip, void scan, manual adjustment
const t9 = trip(0);
y = run(t9, [{ kind: 'void', scanId: t9[3].id }]); assert.equal(y.total, 0);
y = run(t9, [{ kind: 'voidScan', scanId: t9[2].id }]); assert.equal(y.trips[0].status, 'partial');
y = run(t9, [{ kind: 'manual', yid: 'Y1', day: '2026-12-11', delta: 2 }]);
assert.equal(y.total, 3); assert.equal(countIn(y, '2026-12-11', '2026-12-11'), 2);
y = run(t9, [{ kind: 'void', scanId: t9[3].id, deleted: true }]); assert.equal(y.total, 1, 'deleted adjustment ignored');

// 10. too fast is counted but flagged
n = 2000; const fast = ['C1', 'C2', 'C3', 'C3', 'C2', 'C1'].map((cp, i) => scan(cp, i * 1.55));
r = computeAll(fast, [], {}); y = r.byYatri.get('Y1');
assert.equal(y.total, 1); assert.ok(y.trips[0].fast); assert.equal(r.review.length, 1);
r = computeAll(fast, [{ kind: 'okfast', scanId: fast[0].id }], {}); assert.equal(r.review.length, 0, 'okfast clears flag');

// 11. long gap closes the trip; day key in IST
y = run([...trip(0).slice(0, 3), ...trip(300).slice(3)]);
assert.equal(y.total, 0); assert.equal(y.trips[0].day, '2026-12-10');

// 12. scans arrive in any order from different devices → same result
const shuffled = [...shared].reverse();
assert.equal(run(shuffled).total, 2);

// 13. 5-stop route
y = run(trip(0).filter((_, i) => i !== 3), [], { route: ['C1', 'C2', 'C3', 'C2', 'C1'] });
assert.equal(y.total, 1);

// 14. trip still in progress is not sent to review until it goes quiet
const half = trip(0).slice(0, 3), lastT = half[2].t;
r = computeAll(half, [], {}, lastT + 10 * 60000);
assert.equal(r.byYatri.get('Y1').trips[0].status, 'open'); assert.equal(r.review.length, 0);
r = computeAll(half, [], {}, lastT + 3 * 3600e3);
assert.equal(r.byYatri.get('Y1').trips[0].status, 'partial'); assert.equal(r.review.length, 1);

// 15. back-to-back trips share the boundary scan: correcting one trip must not touch the other
r = computeAll(shared, [], {}); const [t1, t2] = r.byYatri.get('Y1').trips;
assert.notEqual(t1.id, t2.id, 'trip ids are distinct');
y = run(shared, [{ kind: 'void', scanId: t2.id }]); assert.equal(y.total, 1, 'voiding trip 2 keeps trip 1');
y = run(shared, [{ kind: 'void', scanId: t1.id }]); assert.equal(y.total, 1, 'voiding trip 1 keeps trip 2');
assert.ok(!t2.own.includes(t1.scanIds[t1.scanIds.length - 1]), 'shared scan is not owned by trip 2');

console.log('engine: all checks passed');
