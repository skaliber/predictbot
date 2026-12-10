/**
 * Calculul propriu, separat de modelele PredictCamp: o a doua estimare pentru
 * fiecare meci de pe lista de verificare, din mediile acasă/deplasare ale celor
 * două echipe (granular-stats → team_comparison), cu Poisson independent.
 *
 * E deliberat simplu și transparent: λ gazdă = (marcate acasă de gazdă + primite
 * în deplasare de oaspete) / 2, și invers. Nu e mai bun decât Dixon-Coles, dar e
 * independent de el — când cele două diferă mult (≥15pp), pick-ul nu e „sigur",
 * oricât de mică e cota. Se raportează, nu mută singur tier-ul.
 */
import { scoreMatrix, marketsFromMatrix } from '../models/poisson.js';

/** Diferența (pp) peste care calculul propriu contrazice modelul. */
export const OWN_GAP_PP = 15;

/** λ din mediile acasă (gazda) / deplasare (oaspetele); null dacă lipsesc. */
export function splitLambdas(granular) {
  const H = granular?.team_comparison?.home?.home;
  const A = granular?.team_comparison?.away?.away;
  const ok = (x) => Number.isFinite(x) && x >= 0;
  if (!H || !A || ![H.scored_per_match, H.conceded_per_match, A.scored_per_match, A.conceded_per_match].every(ok)) return null;
  return {
    home: (H.scored_per_match + A.conceded_per_match) / 2,
    away: (A.scored_per_match + H.conceded_per_match) / 2,
    sample: { home: H.sample_size ?? null, away: A.sample_size ?? null },
  };
}

/** Piețele din două λ: 1X2, totaluri, BTTS, handicap ±1.5 și totaluri pe echipă. */
export function ownMarkets(lambdaHome, lambdaAway, maxGoals = 10) {
  const m = scoreMatrix(lambdaHome, lambdaAway, maxGoals);
  const base = marketsFromMatrix(m);
  let homeBy2 = 0, awayBy2 = 0, homeBy3 = 0, home2plus = 0, away2plus = 0, homeCs = 0, awayCs = 0, upTo4 = 0;
  for (let x = 0; x < m.length; x++) {
    for (let y = 0; y < m.length; y++) {
      const p = m[x][y];
      if (x + y <= 4) upTo4 += p;
      if (x - y >= 2) homeBy2 += p;
      if (x - y >= 3) homeBy3 += p;
      if (y - x >= 2) awayBy2 += p;
      if (x >= 2) home2plus += p;
      if (y >= 2) away2plus += p;
      if (y === 0) homeCs += p;
      if (x === 0) awayCs += p;
    }
  }
  return {
    home_win: base.home_win, draw: base.draw, away_win: base.away_win,
    over15: base.over15, over25: base.over25, over35: base.over35, under25: base.under25,
    under35: 1 - base.over35, under45: upTo4,
    btts_yes: base.btts_yes,
    handicap: {
      home_minus_1_5: homeBy2, home_minus_2_5: homeBy3,
      away_plus_1_5: 1 - homeBy2, away_minus_1_5: awayBy2, home_plus_1_5: 1 - awayBy2,
    },
    team_totals: { home_over_1_5: home2plus, away_over_1_5: away2plus },
    clean_sheet: { home: homeCs, away: awayCs },
    most_likely_score: base.most_likely_score,
  };
}

/**
 * Probabilitatea proprie pentru o selecție a motorului / sitei (fracție) sau null.
 * Potrivire EXACTĂ pe numele selecției: un substring trimitea „Cards Over 3.5"
 * sau „Corners Over 9.5" la probabilitatea de goluri.
 */
export function ownProbFor(selection, own) {
  if (!own || !selection) return null;
  const s = String(selection).trim().toLowerCase().replace(/\s+/g, ' ');
  const map = {
    '1': own.home_win, x: own.draw, '2': own.away_win,
    'over 2.5': own.over25, 'under 2.5': own.under25,
    'over 1.5': own.over15, 'under 1.5': 1 - own.over15,
    'over 3.5': own.over35, 'under 3.5': 1 - own.over35,
    'over 4.5': Number.isFinite(own.under45) ? 1 - own.under45 : null, 'under 4.5': own.under45,
    'btts yes': own.btts_yes, gg: own.btts_yes,
    'btts no': 1 - own.btts_yes, ng: 1 - own.btts_yes,
  };
  const p = Object.hasOwn(map, s) ? map[s] : null;
  return Number.isFinite(p) ? p : null;
}

/**
 * Compară calculul propriu cu probabilitatea de referință (piață sau model).
 * Întoarce o notă când diferă cu ≥ OWN_GAP_PP.
 */
export function ownGap(selection, own, refProb) {
  const p = ownProbFor(selection, own);
  if (p == null || !Number.isFinite(refProb)) return null;
  const gap = Math.round((p - refProb) * 1000) / 10;
  return { own_pct: Math.round(p * 1000) / 10, ref_pct: Math.round(refProb * 1000) / 10, gap_pp: gap, contradicts: Math.abs(gap) >= OWN_GAP_PP };
}

export default { OWN_GAP_PP, splitLambdas, ownMarkets, ownProbFor, ownGap };

// Competiții în care echipele vin din ligi diferite (cupe europene / naționale, amicale,
// Nations League): mediile de goluri nu se compară fără corecție de forță.
// „Champions League", nu „Championship" (ligă internă); și numele românești (X-Locale: ro).
const CUP = /champions league|liga campionilor|europa|conference|conferin|supercopa|\bcup\b|\bcupa\b|\bcopa\b|pokal|coupe|coppa|ta[çc]a|\bkupa|beker|friendl|amical|nations|na[țţ]iunilor/i;
export const isCrossLeague = (league) => CUP.test(String(league ?? ''));
