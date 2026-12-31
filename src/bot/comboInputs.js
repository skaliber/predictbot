/**
 * Intrările combinațiilor și ale secțiunilor 7–9 din starea rulării (spec 005, Faza 8): funcții pure, fără rețea.
 * `scripts/bets.js slip-options` le apelează; fără ele combinațiile pe același meci ar fi mereu goale și rotația n-ar scoate nimic.
 */
import { dixonColesMatrix } from '../models/dixonColes.js';
import { rotationOf } from './externalCheck.js';
import { LAB_SOURCE, LOWER_ONLY_SOURCES, labConfirms } from './marketMatrix.js';

/** Rotația meciului din scores24 (`rotation[]`, echipă `home|away`): `{ heavy, changes }` sau null fără date. */
export function rotationOfMatch(ext) {
  const sides = ['home', 'away'].map((t) => rotationOf(ext, t)).filter(Boolean);
  if (!sides.length) return null;
  return { heavy: sides.some((s) => s.heavy), changes: Math.max(0, ...sides.map((s) => (Number.isFinite(s.changes) ? s.changes : 0))) };
}

/**
 * @param {object[]} eligible   pariurile care au trecut de consiliu (`{ slug, selection }`)
 * @param {object[]} candidates candidații raportului, cu `selector_input.dc` (λ gazdă / oaspete, ρ)
 * @returns {Object<string, {matrix:number[][], picks:string[]}>} slug → matricea Dixon-Coles și selecțiile meciului; meciul fără λ nu primește matrice
 */
export function matricesFor(eligible, candidates) {
  const dcOf = new Map(candidates.filter((c) => c?.selector_input?.dc).map((c) => [c.slug, c.selector_input.dc]));
  const out = {};
  for (const e of eligible) {
    const dc = dcOf.get(e.slug);
    if (!dc || !(dc.lambda_home > 0) || !(dc.lambda_away > 0)) continue;
    if (!out[e.slug]) out[e.slug] = { matrix: dixonColesMatrix(dc.lambda_home, dc.lambda_away, Number.isFinite(dc.rho) ? dc.rho : -0.03, 10), picks: [] };
    if (!out[e.slug].picks.includes(e.selection)) out[e.slug].picks.push(e.selection);
  }
  return out;
}

export const rotationsFor = (slugs, externals) => Object.fromEntries([...new Set(slugs)].map((s) => [s, rotationOfMatch(externals?.[s])]).filter(([, r]) => r));

/** Rânduri pentru matricea de acoperire (`coverageMatrix`); sursele `lower_only` nu numără ca a doua sursă (R9) din înregistrările matricei de piețe: `[{ rows: [[selecție, surse[], verdict, cotăReală]] }]`. */
export function coverageRowsFromRecords(recordsBySlug) {
  return Object.values(recordsBySlug).map((r) => ({
    rows: (r.markets ?? []).map((m) => [m.selection, Object.keys(m.probs ?? {}).filter((k) => Number.isFinite(m.probs[k]) && !LOWER_ONLY_SOURCES.includes(k) && (k !== LAB_SOURCE || labConfirms(m.probs))), m.verdict, m.odds > 1 && !m.odds_estimated ? 1 : 0]),
  }));
}

export default { rotationOfMatch, matricesFor, rotationsFor, coverageRowsFromRecords };
