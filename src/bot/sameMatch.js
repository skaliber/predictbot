/**
 * Bet builder pe același meci: rezultat + goluri (secțiunea 4 din instrucțiunile
 * proiectului: „o piață alternativă pe același meci poate reduce riscul mai
 * eficient decât încă o echipă — validează cu date").
 *
 * Șansa combinației se citește din matricea de scoruri (aceeași celulă trebuie
 * să câștige ambele leguri), nu din produsul șanselor: „1X" și „Sub 3.5" nu sunt
 * independente. Se cer două matrice (motorul Dixon-Coles și calculul propriu),
 * iar șansa e minimul lor. Casele nu publică un preț pentru combinație în
 * sursele noastre, deci rezultatul are doar cota minimă (break-even), de citit
 * la casă. Nu intră în picks: se compară cu pick-ul pe rezultat, ca alternativă.
 */
import { outcomeSet } from './externalCheck.js';

export const SAME_MATCH = {
  results: ['1', '2', '1X', 'X2'],
  goals: ['Under 2.5', 'Under 3.5', 'Under 4.5', 'Over 0.5', 'Over 1.5', 'Over 2.5', 'BTTS No', 'BTTS Yes'],
  minProb: 0.7,
  top: 3,
};

/** P(selecție) pe o matrice de scoruri m[h][a]; acceptă conjuncții „1X & Under 3.5". */
export function jointProb(m, sel) {
  const f = outcomeSet(sel);
  if (!Array.isArray(m) || !f) return null;
  let p = 0;
  for (let h = 0; h < m.length; h++) for (let a = 0; a < m[h].length; a++) if (m[h][a] > 0 && f(h, a)) p += m[h][a];
  return p;
}

/**
 * @param {number[][][]} mats  matricele sursă (cel puțin două)
 * @returns {{ selection, prob, by_source: number[], result, result_prob, cost_pp, break_even_odds }[]}
 */
export function sameMatchCombos(mats, opts = {}) {
  const o = { ...SAME_MATCH, ...opts };
  const ms = (mats ?? []).filter(Array.isArray);
  if (ms.length < 2) return [];
  const minOf = (sel) => {
    const ps = ms.map((m) => jointProb(m, sel));
    return ps.some((p) => p === null) ? null : { prob: Math.min(...ps), by: ps };
  };
  const out = [];
  for (const r of o.results) {
    const single = minOf(r);
    if (!single) continue;
    for (const g of o.goals) {
      const sel = `${r} & ${g}`;
      const j = minOf(sel);
      if (!j || j.prob < o.minProb) continue;
      out.push({
        selection: sel,
        prob: Math.round(j.prob * 1000) / 1000,
        by_source: j.by.map((p) => Math.round(p * 1000) / 1000),
        result: r,
        result_prob: Math.round(single.prob * 1000) / 1000,
        // Cât din șansa rezultatului simplu se pierde pentru cota mai mare.
        cost_pp: Math.round((single.prob - j.prob) * 1000) / 10,
        break_even_odds: Math.round((1 / j.prob) * 100) / 100,
      });
    }
  }
  return out.sort((a, b) => b.prob - a.prob || a.selection.localeCompare(b.selection)).slice(0, o.top);
}

export default { SAME_MATCH, jointProb, sameMatchCombos };
