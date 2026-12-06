import test from 'node:test';
import assert from 'node:assert/strict';
import { breakEvenOdds, minOdds, slipValue, rankSlips } from '../src/bot/slipValue.js';

test('breakEvenOdds / minOdds: 1/p și marja de siguranță', () => {
  assert.equal(breakEvenOdds(0.5), 2);
  assert.equal(breakEvenOdds(0.65), 1.54);
  assert.equal(minOdds(0.65, 3), 1.59); // 1.03 / 0.65 = 1.5846 → rotunjit în sus
  assert.equal(minOdds(0.5, 0), 2);
  assert.equal(breakEvenOdds(0), null);
});

test('slipValue: EV = cotă × probabilitate − 1, compus pe leguri', () => {
  const single = slipValue([{ odds: 2, prob: 0.5 }]);
  assert.equal(single.ev_pct, 0);
  assert.equal(single.verdict, 'pe zero');
  const treble = slipValue([{ odds: 1.16, prob: 0.8 }, { odds: 1.2, prob: 0.78 }, { odds: 1.22, prob: 0.77 }]);
  assert.equal(treble.odds, 1.7);
  assert.equal(treble.prob, 0.48);
  assert.equal(treble.verdict, 'negativ'); // marja se înmulțește: ~ −18%
  assert.ok(treble.ev_pct < -15 && treble.ev_pct > -20);
  assert.equal(slipValue([{ odds: 1.5, prob: 1.2 }]), null);
});

test('rankSlips: simplul pe zero trece înaintea biletului de favoriți mici', () => {
  const r = rankSlips([
    { id: 'B1', legs: [{ odds: 1.16, prob: 0.8 }, { odds: 1.2, prob: 0.78 }, { odds: 1.22, prob: 0.77 }] },
    { id: 'B2', legs: [{ odds: 1.55, prob: 0.65 }] },
  ]);
  assert.deepEqual(r.map((s) => s.id), ['B2', 'B1']);
});
