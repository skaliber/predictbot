/**
 * Handicap asiatic din matricea de scoruri (Dixon-Coles sau Poisson).
 *
 * Linia e din perspectiva părții alese, ca la case: „AH 1 −1.5" = gazdele
 * pornesc cu 1.5 goluri în minus, „AH 2 +0.25" = oaspeții pornesc cu 0.25 în plus.
 * Decontarea (src/lib/asianHandicap.js) pe marja m = diferența + linie:
 *
 *   m > 0.25 → câștig · m = 0.25 → jumătate câștig · m = 0 → push (miza înapoi)
 *   m = −0.25 → jumătate pierdere · m < −0.25 → pierdere
 *
 * Liniile de sfert (.25 / .75) sunt miza împărțită pe cele două linii vecine;
 * marja pe sfert iese automat ±0.25 când una din jumătăți e push.
 *
 * Valoarea așteptată pentru o miză de 1 la cota o:
 *   EV(o) = o·A − B,  A = câștig + ½·jumătate câștig,
 *                    B = 1 − push − ½·jumătate câștig − ½·jumătate pierdere
 * Cota corectă (EV = 0) e B / A. `prob_eq` = A / B e „probabilitatea
 * echivalentă": o · prob_eq − 1 are exact semnul EV-ului (EV / B). Pe liniile
 * .5 (fără push) prob_eq = P(câștig), deci se compară cu 1/cotă ca orice
 * probabilitate — așa intră în reviewPanel fără reguli speciale.
 */
import { handicapMargin } from '../lib/asianHandicap.js';

/** Liniile evaluate: −2.5 … +2.5, din sfert în sfert. */
export const AH_LINES = Array.from({ length: 21 }, (_, i) => -2.5 + i * 0.25);

const EPS = 1e-9;
const eq = (a, b) => Math.abs(a - b) < EPS;

/** Numele selecției în vocabularul /bets (ca externalCheck): „AH 1 -1.5", „AH 2 +0.25", „DNB 1". */
export function ahSelection(side, line) {
  const s = side === 'home' ? '1' : '2';
  if (eq(line, 0)) return `DNB ${s}`;
  const l = Math.round(line * 100) / 100;
  return `AH ${s} ${l > 0 ? '+' : ''}${l}`;
}

/** Inversul lui ahSelection: { side, line } sau null. */
export function parseAh(selection) {
  const s = String(selection ?? '').trim();
  let m = /^DNB ([12])$/.exec(s);
  if (m) return { side: m[1] === '1' ? 'home' : 'away', line: 0 };
  m = /^AH ([12]) ([+-]?\d+(?:\.\d+)?)$/.exec(s);
  if (!m) return null;
  const line = Number(m[2]);
  if (!Number.isFinite(line) || !Number.isInteger(line * 4)) return null;
  return { side: m[1] === '1' ? 'home' : 'away', line };
}

/**
 * Distribuția rezultatelor pariului pe matrice: { win, half_win, push, half_loss, loss } (suma 1).
 * @param {number[][]} matrix  P(gazde x, oaspeți y), normalizată
 */
export function handicapDistribution(matrix, line, side) {
  const d = { win: 0, half_win: 0, push: 0, half_loss: 0, loss: 0 };
  if (!Array.isArray(matrix) || !Number.isFinite(line) || !Number.isInteger(line * 4)) return null;
  if (side !== 'home' && side !== 'away') return null;
  let total = 0;
  for (let h = 0; h < matrix.length; h++) {
    for (let a = 0; a < matrix[h].length; a++) {
      const p = matrix[h][a];
      if (!(p > 0)) continue;
      total += p;
      // src/lib/asianHandicap.js ține linia din perspectiva GAZDELOR (ca football-data);
      // aici linia e a părții alese, deci pentru oaspeți se inversează.
      const m = handicapMargin({ homeGoals: h, awayGoals: a, line: side === 'home' ? line : -line, side });
      if (eq(m, 0.25)) d.half_win += p;
      else if (eq(m, 0)) d.push += p;
      else if (eq(m, -0.25)) d.half_loss += p;
      else if (m > 0) d.win += p;
      else d.loss += p;
    }
  }
  if (!(total > 0)) return null;
  for (const k of Object.keys(d)) d[k] /= total;
  return d;
}

/** A și B din formula EV(o) = o·A − B. */
function ab(d) {
  return { A: d.win + d.half_win / 2, B: 1 - d.push - d.half_win / 2 - d.half_loss / 2 };
}

/** EV pentru o miză de 1 la cota `odds` (fracție; −0.1 = −10%). */
export function handicapEV(d, odds) {
  if (!d || !(odds > 1)) return null;
  const { A, B } = ab(d);
  return odds * A - B;
}

/** Cota la care EV = 0. */
export function fairOdds(d) {
  if (!d) return null;
  const { A, B } = ab(d);
  return A > 0 ? B / A : null;
}

/** Probabilitatea echivalentă A / B (vezi antetul). */
export function effectiveProb(d) {
  if (!d) return null;
  const { A, B } = ab(d);
  return B > 0 ? A / B : null;
}

/**
 * Toată scara de handicap pentru ambele părți.
 * @returns {{ selection, side, line, win, half_win, push, half_loss, loss, prob_eq, fair_odds, no_loss }[]}
 */
export function handicapLadder(matrix, { lines = AH_LINES } = {}) {
  const out = [];
  for (const side of ['home', 'away']) {
    for (const line of lines) {
      const d = handicapDistribution(matrix, line, side);
      if (!d) continue;
      out.push({
        selection: ahSelection(side, line), side, line, ...d,
        prob_eq: effectiveProb(d), fair_odds: fairOdds(d),
        // „nu pierd nimic": câștig, jumătate câștig sau push
        no_loss: d.win + d.half_win + d.push,
      });
    }
  }
  return out;
}

export default { AH_LINES, ahSelection, parseAh, handicapDistribution, handicapEV, fairOdds, effectiveProb, handicapLadder };
