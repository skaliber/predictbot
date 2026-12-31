import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proxyScore, compareGroups, maxReconstructible, MAX_RECONSTRUCTIBLE } from '../src/bot/tierReplay.js';
import { DEFAULT_CONFIG } from '../src/bot/dataTier.js';

const weights = DEFAULT_CONFIG.weights;
const src = { dixonColes: [], poisson: [], elo: [] };

test('scorul proxy: componentele cunoscute la data meciului', () => {
  const labLeagueCodes = new Set(['1']);
  const full = { src, market: [1], odds: [1], granular_n: 10, league_code: '1' };
  assert.equal(proxyScore(full, { labLeagueCodes, weights }), 3 + 1 + 1 + 0.5); // 4 surse ⇒ ge4
  assert.equal(proxyScore({ ...full, granular_n: 9, market: null, odds: null, league_code: '2' }, { labLeagueCodes, weights }), 0.5); // 3 surse
  assert.equal(maxReconstructible(weights), 3 + 1.5 + 1 + 0.5);
  assert.equal(MAX_RECONSTRUCTIBLE, 6);
});

test('compararea grupurilor, pe valori de mână', () => {
  // „mare”: mereu nimerit cu p=0,8; „mic”: niciodată nimerit cu p=0,6. Piața: 0,5 pe rezultatul real.
  const mk = (high, outcome) => ({ high, outcome, market: [0.5, 0.5, 0.5] });
  const rows = [...Array(200).fill(mk(true, '1')), ...Array(200).fill(mk(false, '2'))];
  const probs = (r) => (r.high ? [0.8, 0.1, 0.1] : [0.6, 0.2, 0.2]);
  const out = compareGroups(rows, probs, (r) => r.high, { iterations: 100 });
  assert.equal(out.insufficient, false);
  assert.equal(out.high.accuracy_pct, 100);
  assert.equal(out.low.accuracy_pct, 0);
  assert.ok(Math.abs(out.high.calibration_pp + 20) < 1e-9);
  assert.ok(Math.abs(out.low.calibration_pp - 60) < 1e-9);
  assert.ok(Math.abs(out.high.excess_log_loss - (-Math.log(0.8) - Math.LN2)) < 1e-9);
  assert.equal(out.diff.accuracy_pp.lo, 100);
  assert.ok(Math.abs(out.diff.abs_calibration_pp.mean + 40) < 1e-9);
});

test('un grup sub 200 e insuficient, iar unul gol nu are diferență', () => {
  const rows = [{ outcome: '1', market: null, high: true }];
  const probs = () => [0.5, 0.3, 0.2];
  const out = compareGroups(rows, probs, (r) => r.high);
  assert.equal(out.high.insufficient, true);
  assert.equal(out.diff, null);
  assert.equal(out.high.excess_log_loss, null);
});
