/**
 * Boții fără preț (spec 011, FR-005/006): șansele 1X2 reconstituite din parametrii modelelor salvați, fără `lab`,
 * `predictcamp` și `ml`. Totul e pur și determinist.
 */
import { predictDixonColes } from '../models/dixonColes.js';
import { predictPoisson } from '../models/poisson.js';
import { predictElo } from '../models/elo.js';
import { blend } from '../models/ensemble.js';
import { getPersonality } from './personalities.js';

const OUTCOMES = ['1', 'X', '2'];
const PRICED = ['lab', 'predictcamp', 'ml'];
const TIE = 1e-12;

/** Contextul pentru `personality.adjust`, refăcut din bulletele salvate (spec 010, FR-015). Linia lipsă = cheia lipsă. */
export function contextFrom(bullets = []) {
  const ctx = {};
  for (const line of bullets) {
    const form = /^(Gazde|Oaspeți): ([WDL]*)[^ ]* în ultimele (\d+) \(/.exec(line);
    if (form) {
      // Rezultatele necunoscute nu dau puncte: completate cu L, `max_points` rămâne cel din linie.
      ctx[form[1] === 'Gazde' ? 'home_form' : 'away_form'] = [...form[2].padEnd(Number(form[3]), 'L')]
        .map((result) => ({ result, goals_for: 0, goals_against: 0 }));
      continue;
    }
    const h2h = /^H2H pe (\d+) meciuri: (\d+|undefined)-(\d+|undefined)-(\d+|undefined),/.exec(line);
    if (h2h) {
      const [n, home_wins, draws, away_wins] = h2h.slice(1).map((x) => (x === 'undefined' ? 0 : Number(x)));
      ctx.h2h = { matches_analyzed: n, home_wins, draws, away_wins };
    }
  }
  return ctx;
}

/** Parametrii modelelor dintr-o predicție (`models_detail`); sursa incompletă = null. */
export function modelParams(raw) {
  const d = raw?.models_detail ?? {};
  const lambdas = (m) => (m?.lambda_home > 0 && m?.lambda_away > 0 ? { lh: m.lambda_home, la: m.lambda_away } : null);
  const dc = lambdas(d.dixon_coles);
  const elo = d.elo;
  return {
    dc: dc && { ...dc, rho: Number.isFinite(d.dixon_coles.rho) ? d.dixon_coles.rho : null },
    poisson: lambdas(d.poisson),
    elo: Number.isFinite(elo?.home_rating) && Number.isFinite(elo?.away_rating) ? { home: elo.home_rating, away: elo.away_rating } : null,
  };
}

/** Sursele refăcute din parametri; `rho` implicit e cel salvat. */
export function paramSources(params, { rho } = {}) {
  const sources = {};
  const { dc, poisson, elo } = params ?? {};
  if (dc) sources.dixonColes = predictDixonColes({ lambdaHome: dc.lh, lambdaAway: dc.la, rho: rho ?? dc.rho ?? undefined });
  if (poisson) sources.poisson = predictPoisson({ lambdaHome: poisson.lh, lambdaAway: poisson.la });
  if (elo) sources.elo = predictElo({ ratingHome: elo.home, ratingAway: elo.away });
  return sources;
}

/** FR-005: [1, X, 2] fără preț pentru un bot, sau null când nu rămâne nicio sursă. */
export function blindProbs({ params, context, botId }, { weights, rho, adjust = true } = {}) {
  const personality = getPersonality(botId);
  const own = Object.fromEntries(Object.entries(weights ?? personality.weights).filter(([k]) => !PRICED.includes(k)));
  const sources = paramSources(params, { rho });
  if (!Object.keys(sources).some((k) => own[k] > 0)) return null;
  const e = blend(sources, own);
  const base = { home_win: e.home_win, draw: e.draw, away_win: e.away_win };
  const out = adjust ? personality.adjust(base, context ?? {}) ?? base : base;
  return [out.home_win, out.draw, out.away_win];
}

/** FR-006: rezultatul cu șansa cea mai mare; la egalitate primul în ordinea 1, X, 2. */
export function directionOf(p) {
  let best = 0;
  for (let k = 1; k < 3; k++) if (p[k] > p[best] + TIE) best = k;
  return OUTCOMES[best];
}

/** FR-006: direcția majoritară (egalitate: media mai mare, apoi 1, X, 2), câți o au și media. */
export function agreementOf(list) {
  if (!list.length) return null;
  const counts = { 1: 0, X: 0, 2: 0 };
  for (const p of list) counts[directionOf(p)]++;
  const mean = [0, 1, 2].map((k) => list.reduce((s, p) => s + p[k], 0) / list.length);
  let best = 0;
  for (let k = 1; k < 3; k++) {
    const d = counts[OUTCOMES[k]] - counts[OUTCOMES[best]];
    if (d > 0 || (d === 0 && mean[k] > mean[best] + TIE)) best = k;
  }
  return { direction: OUTCOMES[best], n: counts[OUTCOMES[best]], of: list.length, counts, mean };
}
