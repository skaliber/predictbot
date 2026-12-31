/** Statistica din spec 009: log loss, bootstrap pereche (pe meci sau pe grupuri), alegerea ponderii și decizia. */
import { rps } from '../../scripts/backtest.js'; // scriptul rulează `main` doar invocat direct
import { makeRng } from '../models/monteCarlo.js'; // mulberry32

export { rps };

const INDEX = { '1': 0, X: 1, '2': 2 };

export function logLoss(probs, outcome) {
  return -Math.log(Math.max(1e-15, probs[INDEX[outcome]]));
}

/** Grila FR-004: 0 … 0,50 din 0,05 în 0,05. */
export const GRID = Object.freeze(Array.from({ length: 11 }, (_, i) => i / 20));

/** Cuantilă cu interpolare liniară pe un șir deja sortat. */
export function quantile(sorted, p) {
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

/**
 * Bootstrap pe diferențe pereche: interval percentil 95% al mediei. Cu `clusters` (o cheie pe diferență) se reeșantionează
 * grupuri întregi, iar media e suma / numărul de meciuri din grupurile trase.
 */
export function pairedBootstrap(diffs, { iterations = 10000, seed = 9, clusters = null } = {}) {
  const n = diffs.length;
  if (!n) return { mean: null, lo: null, hi: null, n: 0 };
  let sums, counts = null;
  let total = 0;
  for (const d of diffs) total += d;
  if (clusters) {
    const by = new Map();
    for (let i = 0; i < n; i++) {
      const g = by.get(clusters[i]) ?? [0, 0];
      g[0] += diffs[i]; g[1]++;
      by.set(clusters[i], g);
    }
    sums = Float64Array.from(by.values(), (g) => g[0]);
    counts = Float64Array.from(by.values(), (g) => g[1]);
  } else sums = Float64Array.from(diffs);

  const G = sums.length;
  const rng = makeRng(seed);
  const means = new Float64Array(iterations);
  for (let it = 0; it < iterations; it++) {
    let s = 0, c = 0;
    for (let k = 0; k < G; k++) {
      const j = (rng() * G) | 0;
      s += sums[j];
      if (counts) c += counts[j];
    }
    means[it] = s / (counts ? c : G);
  }
  means.sort();
  return { mean: total / n, lo: quantile(means, 0.025), hi: quantile(means, 0.975), n };
}

/** Ponderea cu log loss mediu minim (`{ w: loss }` sau Map); la egalitate, cea mai mică. */
export function chooseWeight(meanLossByW) {
  const entries = meanLossByW instanceof Map ? [...meanLossByW] : Object.entries(meanLossByW);
  let best = null;
  for (const [w, loss] of entries.map(([w, l]) => [Number(w), l]).sort((a, b) => a[0] - b[0])) {
    if (Number.isFinite(loss) && (!best || loss < best[1] - 1e-12)) best = [w, loss];
  }
  return best ? best[0] : null;
}

/** Minimul de meciuri cu ansamblu PredictCamp pentru varianta egalată (FR-015). */
export const MIN_ENSEMBLE = 1000;
/** Minimul subsetului „cel puțin 10 meciuri pe echipă” (FR-015a). */
export const MIN_SEASONED = 1000;

/** Intervalul e întreg sub 0 doar dacă marginea de sus trece de eroarea de rotunjire (FR-021). */
export const below = (ci) => Number.isFinite(ci?.hi) && ci.hi < -1e-9;

/**
 * FR-007 + FR-015…023: se schimbă doar în sus, cu prețul verificat și cu toate cele patru intervale întregi sub 0
 * (principal, prudent, minim 10 meciuri, egalat). `wStar` = ponderea de aplicat, `align` = rezultatul egalării. Orice lipsă
 * înseamnă „rămâne”.
 */
export function decide({ wStar, live, main, prudent, min10, equalized, align, marketStatus, excluded = false }) {
  const keep = (reason) => ({ change: false, reason });
  if (excluded) return keep('exclus din regulă: rămâne Dixon-Coles pur (FR-010)');
  if (marketStatus === 'invalid') return keep('măsurare invalidă: prețul istoric e semnificativ mai bun decât închiderea (FR-018)');
  if (marketStatus !== 'ok') return keep('rămâne, neconfirmat: prețul istoric nu a putut fi verificat față de închidere (FR-018)');
  if (!Number.isFinite(wStar)) return keep('nu s-a putut alege o pondere (fără date de alegere)');
  if (Math.abs(wStar - live) < 1e-9) return keep('ponderea aleasă e cea live');
  if (wStar < live) return keep('w* e sub ponderea live: scăderea se raportează, nu se aplică (FR-016)');
  if (!below(main)) return keep('intervalul pe 2025/26 nu e întreg sub 0');
  if (!below(prudent)) return keep('în varianta prudentă intervalul nu e întreg sub 0');
  if (!(min10?.n >= MIN_SEASONED)) return keep(`rămâne, neconfirmat: ${min10?.n ?? 0} meciuri cu minim 10 pe echipă, sub ${MIN_SEASONED} (FR-015a)`);
  if (!below(min10)) return keep('cu minim 10 meciuri pe echipă intervalul nu e întreg sub 0 (FR-015a)');
  if (!(align?.n >= MIN_ENSEMBLE)) return keep(`rămâne, neconfirmat: ${align?.n ?? 0} meciuri cu ansamblul PredictCamp, sub ${MIN_ENSEMBLE} (FR-015b)`);
  if (!align.usable) return keep('rămâne, neconfirmat: încrederea ansamblului nu e o șansă (diferă cu peste 5 pp de preț), egalarea nu se poate verifica (FR-020)');
  if (!align.reached) return keep('rămâne: egalarea cu ansamblul nu a fost atinsă (FR-021)');
  if (!below(equalized)) return keep('în varianta egalată cu ansamblul intervalul nu e întreg sub 0 (FR-015b)');
  return { change: true, reason: 'toate intervalele (principal, prudent, minim 10 meciuri, egalat) sunt întregi sub 0' };
}

export default { logLoss, rps, GRID, MIN_ENSEMBLE, MIN_SEASONED, below, quantile, pairedBootstrap, chooseWeight, decide };
