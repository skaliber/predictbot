/**
 * Clasele de date pe istoric (spec 009, FR-012): din scorul `dataTier.js` se reconstituie doar componentele cunoscute la data
 * meciului. FotMob, Bet365, xG și presa nu există pe istoric.
 */
import { loadTierConfig } from './dataTier.js';
import { logLoss, quantile } from '../lib/weightStats.js';
import { wilsonInterval } from '../lib/stats.js';
import { makeRng } from '../models/monteCarlo.js';

export const MIN_GROUP = 200;
const RECONSTRUCTIBLE = ['granular_pc_calibrated', 'sources_1x2_ge5', 'odds_1x2_real', 'lab_or_ml1x2'];

export const maxReconstructible = (weights) => RECONSTRUCTIBLE.reduce((s, k) => s + weights[k], 0);
export const MAX_RECONSTRUCTIBLE = maxReconstructible(loadTierConfig().weights);

export function proxyScore(row, { labLeagueCodes = new Set(), weights = loadTierConfig().weights } = {}) {
  let score = 0;
  if (row.granular_n >= 10) score += weights.granular_pc_calibrated;
  const n = Object.keys(row.src).length + (row.market ? 1 : 0); // piața de-vigată e o sursă, ca în matrice
  const k = n >= 5 ? 'sources_1x2_ge5' : n >= 4 ? 'sources_1x2_ge4' : n >= 3 ? 'sources_1x2_ge3' : null;
  if (k) score += weights[k];
  if (row.odds) score += weights.odds_1x2_real;
  if (labLeagueCodes.has(row.league_code)) score += weights.lab_or_ml1x2;
  return score;
}

const top = (p) => (p[0] >= p[1] && p[0] >= p[2] ? 0 : p[1] >= p[2] ? 1 : 2);

/** Valorile pe meci ale unui grup: nimerit, probabilitatea de vârf, log loss, exces față de piață (NaN fără cotă). */
function items(rows, probsFn) {
  return rows.map((r) => {
    const p = probsFn(r);
    const i = top(p);
    const ll = logLoss(p, r.outcome);
    return { hit: ['1', 'X', '2'][i] === r.outcome ? 1 : 0, prob: p[i], ll, excess: r.market ? ll - logLoss(r.market, r.outcome) : NaN };
  });
}

/** [acuratețe, calibrare (pp, cu semn), exces mediu de log loss] pentru indicii dați. */
function stats(it, idx) {
  let hit = 0, prob = 0, ex = 0, nEx = 0;
  for (let k = 0; k < idx; k++) {
    const x = it.pick(k);
    hit += x.hit; prob += x.prob;
    if (!Number.isNaN(x.excess)) { ex += x.excess; nEx++; }
  }
  return [hit / idx, ((prob - hit) / idx) * 100, nEx ? ex / nEx : NaN];
}

function summary(list) {
  const n = list.length;
  if (!n) return { n: 0, insufficient: true };
  const wins = list.reduce((s, x) => s + x.hit, 0);
  const [accuracy, calibration_pp, excess] = stats({ pick: (k) => list[k] }, n);
  return {
    n,
    accuracy_pct: accuracy * 100,
    accuracy_ci95: wilsonInterval(wins, n),
    calibration_pp,
    log_loss: list.reduce((s, x) => s + x.ll, 0) / n,
    excess_log_loss: Number.isNaN(excess) ? null : excess,
    insufficient: n < MIN_GROUP,
  };
}

/** Compară grupul „mare” cu restul; diferența high − low cu bootstrap independent pe grupuri. */
export function compareGroups(rows, probsFn, isHigh, { iterations = 2000, seed = 9 } = {}) {
  const hi = items(rows.filter((r) => isHigh(r)), probsFn);
  const lo = items(rows.filter((r) => !isHigh(r)), probsFn);
  const high = summary(hi), low = summary(lo);
  if (!hi.length || !lo.length) return { high, low, diff: null, insufficient: true };

  const rng = makeRng(seed);
  const draw = (list) => stats({ pick: () => list[(rng() * list.length) | 0] }, list.length);
  const delta = (a, b) => [(a[0] - b[0]) * 100, Math.abs(a[1]) - Math.abs(b[1]), a[2] - b[2]];
  const boot = [0, 1, 2].map(() => new Float64Array(iterations));
  for (let i = 0; i < iterations; i++) delta(draw(hi), draw(lo)).forEach((v, k) => { boot[k][i] = v; });
  const point = delta(stats({ pick: (k) => hi[k] }, hi.length), stats({ pick: (k) => lo[k] }, lo.length));
  const ci = (k) => {
    if (Number.isNaN(point[k])) return null;
    const s = boot[k].sort();
    return { mean: point[k], lo: quantile(s, 0.025), hi: quantile(s, 0.975) };
  };
  return {
    high, low,
    diff: { accuracy_pp: ci(0), abs_calibration_pp: ci(1), excess_log_loss: ci(2) },
    insufficient: high.insufficient || low.insufficient,
  };
}

export default { maxReconstructible, MAX_RECONSTRUCTIBLE, MIN_GROUP, proxyScore, compareGroups };
