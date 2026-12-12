import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jointProb, sameMatchCombos } from '../src/bot/sameMatch.js';
import { scoreMatrix } from '../src/models/poisson.js';

test('jointProb: conjuncția se citește din aceeași celulă, nu din produs', () => {
  // Matrice 2×2 de mână: P(0-0)=0.4, P(1-0)=0.3, P(0-1)=0.2, P(1-1)=0.1
  const m = [[0.4, 0.2], [0.3, 0.1]];
  assert.ok(Math.abs(jointProb(m, '1X') - 0.8) < 1e-12);
  assert.ok(Math.abs(jointProb(m, 'Under 1.5') - 0.9) < 1e-12);
  // 1X & Sub 1.5 = 0-0 + 1-0 = 0.7 (produsul ar da 0.72)
  assert.ok(Math.abs(jointProb(m, '1X & Under 1.5') - 0.7) < 1e-12);
  assert.equal(jointProb(m, 'ceva'), null);
});

test('sameMatchCombos: minimul celor două matrice, prag, costul față de rezultatul simplu', () => {
  const a = scoreMatrix(1.8, 0.8, 10);
  const b = scoreMatrix(1.6, 0.9, 10);
  const c = sameMatchCombos([a, b]);
  assert.ok(c.length > 0 && c.length <= 3);
  for (const x of c) {
    assert.ok(x.prob >= 0.7);
    assert.equal(x.prob, Math.min(...x.by_source));
    assert.ok(x.prob <= x.result_prob + 1e-9);
    assert.ok(Math.abs(x.break_even_odds - Math.round((1 / x.prob) * 100) / 100) < 1e-9);
  }
  assert.deepEqual(sameMatchCombos([a]), []);   // o singură sursă nu ajunge
  assert.ok(sameMatchCombos([a, b], { results: ['2', 'X2'] }).every((x) => !x.result.includes('1')));
});
