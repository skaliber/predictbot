import { test } from 'node:test';
import assert from 'node:assert/strict';
import { logLoss, rps, GRID, pairedBootstrap, chooseWeight, decide } from '../src/lib/weightStats.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} ≠ ${b}`);

test('log loss și RPS, calculate de mână', () => {
  near(logLoss([0.5, 0.25, 0.25], '1'), Math.LN2);
  near(logLoss([0.5, 0.25, 0.25], 'X'), 2 * Math.LN2);
  near(logLoss([1, 0, 0], '2'), -Math.log(1e-15));
  near(rps([0.5, 0.3, 0.2], '1'), (0.25 + 0.04) / 2);
});

test('grila e exactă', () => {
  assert.equal(GRID.length, 11);
  assert.equal(GRID[3], 0.15);
  assert.equal(GRID.at(-1), 0.5);
});

test('bootstrap pe diferențe constante: intervalul se strânge pe constantă, și pe grupuri', () => {
  const diffs = Array(50).fill(-0.25);
  assert.deepEqual(pairedBootstrap(diffs, { iterations: 200 }), { mean: -0.25, lo: -0.25, hi: -0.25, n: 50 });
  assert.deepEqual(pairedBootstrap(diffs, { iterations: 200, clusters: diffs.map((_, i) => `g${i % 7}`) }), { mean: -0.25, lo: -0.25, hi: -0.25, n: 50 });
});

test('pe grupuri se reeșantionează grupul întreg, iar sămânța fixă reproduce', () => {
  // Un singur grup: orice reeșantionare are aceeași medie.
  const one = pairedBootstrap([1, 2, 6], { iterations: 100, clusters: ['a', 'a', 'a'] });
  assert.deepEqual([one.mean, one.lo, one.hi], [3, 3, 3]);
  const d = [-1, 0, 1, 2];
  assert.deepEqual(pairedBootstrap(d, { iterations: 500 }), pairedBootstrap(d, { iterations: 500 }));
  assert.equal(pairedBootstrap([]).n, 0);
});

test('chooseWeight: minimul, iar la egalitate ponderea mai mică', () => {
  assert.equal(chooseWeight({ 0: 1.0, 0.05: 0.9, 0.1: 0.95 }), 0.05);
  assert.equal(chooseWeight({ 0.5: 0.9, 0.05: 0.9, 0: 1 }), 0.05);
  assert.equal(chooseWeight(new Map([[0.2, 2], [0, 3]])), 0.2);
});

test('decide: toate ramurile', () => {
  const good = { hi: -0.001 }, bad = { hi: 0.001 };
  const align = { n: 1000, usable: true, reached: true };
  const base = { wStar: 0.3, live: 0.13, main: good, prudent: good, min10: { hi: -0.001, n: 1000 }, equalized: good, align, marketStatus: 'ok' };
  assert.equal(decide(base).change, true);
  for (const [patch, why] of [
    [{ excluded: true }, /exclus/],
    [{ marketStatus: 'invalid' }, /invalidă/],
    [{ marketStatus: 'neverificat' }, /neconfirmat/],
    [{ wStar: null }, /nu s-a putut/],
    [{ wStar: 0.13 }, /cea live/],
    [{ wStar: 0.05 }, /FR-016/],
    [{ main: bad }, /2025\/26/],
    [{ main: { hi: 0 } }, /2025\/26/],
    [{ main: { hi: -4e-19 } }, /2025\/26/], // doar eroare de rotunjire
    [{ prudent: bad }, /prudentă/],
    [{ min10: { hi: -0.001, n: 999 } }, /neconfirmat/],
    [{ min10: { hi: 0.001, n: 1000 } }, /minim 10/],
    [{ align: { ...align, n: 999 } }, /neconfirmat/],
    [{ align: { ...align, usable: false } }, /FR-020/],
    [{ align: { ...align, reached: false, s: 1 } }, /nu a fost atinsă/],
    [{ align: { ...align, reached: false, s: 1 }, equalized: { hi: -4e-19 } }, /nu a fost atinsă/],
    [{ equalized: { hi: -4e-19 } }, /egalată/],
    [{ equalized: bad }, /egalată/],
    [{ equalized: null }, /egalată/],
  ]) {
    const out = decide({ ...base, ...patch });
    assert.equal(out.change, false, JSON.stringify(patch));
    assert.match(out.reason, why);
  }
});
