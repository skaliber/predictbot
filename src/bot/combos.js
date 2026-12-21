/**
 * Combinații de pariuri (spec 005, FR-019..FR-022, data-model „Combo").
 *
 * - `matrixCombos`: două piețe pe ACELAȘI meci, șansa din matricea de scoruri (suma celulelor care câștigă ambele
 *   leguri), cu nota de corelație `joint − product`. Familii diferite (rezultat / goluri / BTTS); contradicțiile
 *   (probabilitate 0) nu apar. Cota e estimată 1/șansă: casele nu dau preț pentru combinație în sursele noastre.
 * - `multiCombos`: bilete de 2–5 leguri pe meciuri DIFERITE, șansa = produsul (prob_method `product`). Un bilet e
 *   publicabil doar cu toate legurile confirmate la vot (FR-021). Rotația scoate combinația (constituția V).
 *
 * Funcții pure, fără rețea; `jointProb` rămâne în `sameMatch.js` (acolo `sameMatchCombos` nu se atinge).
 */
import { jointProb } from './sameMatch.js';

const r = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
const TIER_ORDER = ['A', 'B', 'C', 'D'];
export const tierRank = (t) => { const i = TIER_ORDER.indexOf(t); return i < 0 ? TIER_ORDER.length : i; };

/** Familia unei selecții, ca două leguri din aceeași familie să nu intre în aceeași combinație pe același meci. */
export function familyOf(sel) {
  const s = String(sel);
  if (/^(1|X|2|1X|X2|12)$/.test(s)) return 'result';
  if (/^BTTS /.test(s)) return 'btts';
  if (/^(Over|Under) /.test(s)) return 'goals';
  return s;
}

const pp = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(r(x * 100, 1)).toString().replace('.', ',')} pp`;

/**
 * @param {number[][]} matrix  m[h][a]
 * @param {string[]} picks     selecțiile candidate ale meciului
 * @param {{slug?: string, minProb?: number}} [o]
 */
export function matrixCombos(matrix, picks, { slug = null, minProb = 0, rotation = null, risk = null } = {}) {
  // Rotația masivă la oricare echipă scoate toate combinațiile meciului (constituția V; T122), nu doar pe rezultat.
  if (blockedByRotation({ rotation, risk })) return [];
  const marg = new Map();
  for (const p of picks) { const v = jointProb(matrix, p); if (v !== null) marg.set(p, v); }
  const sels = [...marg.keys()];
  const out = [];
  for (let i = 0; i < sels.length; i += 1) {
    for (let j = i + 1; j < sels.length; j += 1) {
      const [a, b] = [sels[i], sels[j]];
      if (familyOf(a) === familyOf(b)) continue;
      const joint = jointProb(matrix, `${a} & ${b}`);
      if (joint === null || joint <= 1e-12 || joint < minProb) continue;
      const product = marg.get(a) * marg.get(b);
      out.push({
        kind: 'same_match', legs: [{ slug, selection: a }, { slug, selection: b }],
        prob: r(joint, 6), prob_method: 'matrix', product: r(product, 6), correlation: r(joint - product, 6),
        correlation_note: `din matrice: ${r(joint * 100, 1).toString().replace('.', ',')}% față de ${r(product * 100, 1).toString().replace('.', ',')}% din produs (${pp(joint - product)})`,
        odds: r(1 / joint, 2), odds_estimated: true,
      });
    }
  }
  return out.sort((x, y) => y.prob - x.prob || x.legs[0].selection.localeCompare(y.legs[0].selection));
}

/** Rotația scoate legul (rezultat sau goluri): heavy, ≥ 5 schimbări sau `risk: 'high'` (`lineupRisk`). */
export const blockedByRotation = (l) => Boolean(l.rotation?.heavy || (l.rotation?.changes ?? 0) >= 5 || l.risk === 'high');

const MAX_SUBSETS = 20000;
const choose = (n, k) => { let c = 1; for (let i = 1; i <= k; i += 1) c = (c * (n - k + i)) / i; return Math.round(c); };

/**
 * Limita de calcul, nu de afișare: dacă C(n, maxLegs) depășește `MAX_SUBSETS`, pool-ul se reduce la cele mai probabile leguri
 * (și numărul rămas se spune în tabel). Toate combinațiile din pool-ul păstrat se arată.
 */
export function limitPool(legs, maxLegs = 5) {
  const pool = legs.filter((l) => !blockedByRotation(l)).sort((a, b) => b.prob - a.prob);
  let n = pool.length;
  while (n > maxLegs && choose(n, maxLegs) > MAX_SUBSETS) n -= 1;
  return { pool: pool.slice(0, n), used: n, total: pool.length };
}

/**
 * @param {object[]} legs  `{ slug, selection, prob, odds, odds_estimated, vote_state, data_tier, rotation?, risk? }`
 * @param {{minLegs?: number, maxLegs?: number, targetOdds?: [number, number]}} [o]
 * @returns {object[]} ordonate după șansă; la șansă comparabilă (< 1 pp) după cea mai slabă clasă
 */
export function multiCombos(legs, { minLegs = 2, maxLegs = 5, targetOdds = null } = {}) {
  const { pool } = limitPool(legs, maxLegs);
  const out = [];
  const pick = (k) => {
    const rec = (start, chosen) => {
      if (chosen.length === k) { out.push(chosen.slice()); return; }
      for (let i = start; i < pool.length; i += 1) {
        if (chosen.some((c) => c.slug === pool[i].slug)) continue;
        chosen.push(pool[i]); rec(i + 1, chosen); chosen.pop();
      }
    };
    rec(0, []);
  };
  for (let k = minLegs; k <= maxLegs; k += 1) pick(k);
  const combos = out.map((ls) => {
    const odds = r(ls.reduce((o, l) => o * l.odds, 1), 2);
    const confirmed = ls.every((l) => l.vote_state === 'confirmat');
    const worst = ls.reduce((w, l) => (tierRank(l.data_tier) > tierRank(w) ? l.data_tier : w), 'A');
    return {
      kind: 'multi', legs: ls.map(({ slug, selection, prob, odds: o, odds_estimated, vote_state, data_tier }) => ({ slug, selection, prob, odds: o, odds_estimated, vote_state, data_tier })),
      prob: r(ls.reduce((p, l) => p * l.prob, 1), 4), prob_method: 'product', odds, estimated: ls.some((l) => l.odds_estimated),
      vote_state: confirmed ? 'confirmat' : 'fara_vot_orb', publishable: confirmed, min_tier: ls.some((l) => l.data_tier) ? worst : null,
    };
  }).filter((c) => !targetOdds || (c.odds >= targetOdds[0] - 1e-9 && c.odds <= targetOdds[1] + 1e-9));
  // La șansă comparabilă (aceeași treaptă de 1 pp) decide clasa; comparator tranzitiv, pe trepte.
  const step = (c) => Math.floor(c.prob * 100 + 1e-9);
  return combos.sort((a, b) => step(b) - step(a) || tierRank(a.min_tier) - tierRank(b.min_tier) || b.prob - a.prob || b.odds - a.odds);
}

export default { limitPool, matrixCombos, multiCombos, familyOf, tierRank, blockedByRotation };
