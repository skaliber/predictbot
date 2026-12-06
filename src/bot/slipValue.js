/**
 * Valoarea unui bilet, măsurată la fel pentru TOATE biletele zilei.
 *
 * Lecția din 6 dec 2026: am cerut cotă minimă 1.62 doar pentru simplul
 * Loko–Levski Sub 2.5 (65% estimat), dar am recomandat fără prag un bilet de
 * trei favoriți la 1.16–1.22. Calculat la fel, simplul la 1.55 ieșea pe zero
 * (1.55 × 0.65 ≈ 1.01), iar biletul de trei pierdea ~18% (1.70 × 0.48 ≈ 0.82):
 * marja casei se înmulțește cu fiecare leg. De aici regula: fiecare bilet primit
 * sau propus primește același calcul, și ordinea recomandării urmează valoarea,
 * nu doar șansa de câștig.
 */

/** Cota de la care un pariu cu probabilitatea `prob` iese pe zero. */
export function breakEvenOdds(prob) {
  if (!(prob > 0 && prob <= 1)) return null;
  return Math.round((1 / prob) * 100) / 100;
}

/** Cota minimă cerută, cu o marjă de siguranță (pp de EV) peste zero, pentru erorile de estimare. */
export function minOdds(prob, safetyPct = 3) {
  if (!(prob > 0 && prob <= 1)) return null;
  return Math.ceil(((1 + safetyPct / 100) / prob) * 100) / 100;
}

/**
 * @param {{ odds: number, prob: number }[]} legs  prob = fracție (piață de-vigată sau estimarea noastră)
 * @returns {{ odds, prob, ev_pct, per_100, verdict } | null}
 */
export function slipValue(legs) {
  if (!Array.isArray(legs) || !legs.length) return null;
  if (!legs.every((l) => Number.isFinite(l.odds) && l.odds > 1 && l.prob > 0 && l.prob <= 1)) return null;
  const odds = legs.reduce((o, l) => o * l.odds, 1);
  const prob = legs.reduce((p, l) => p * l.prob, 1);
  const ev = odds * prob - 1;
  const ev_pct = Math.round(ev * 1000) / 10;
  const verdict = ev_pct >= 3 ? 'valoare' : ev_pct >= -3 ? 'pe zero' : 'negativ';
  return { odds: Math.round(odds * 100) / 100, prob: Math.round(prob * 1000) / 1000, ev_pct, per_100: Math.round((1 + ev) * 100), verdict };
}

/** Biletele ordonate după valoare (EV), apoi după șansă. */
export function rankSlips(slips) {
  return slips
    .map((s) => ({ ...s, value: slipValue(s.legs) }))
    .filter((s) => s.value)
    .sort((a, b) => b.value.ev_pct - a.value.ev_pct || b.value.prob - a.value.prob);
}

export default { breakEvenOdds, minOdds, slipValue, rankSlips };
