/**
 * Surse noi din rutele integrate (spec 005, FR-011/FR-012), toate cu rol explicit (R9: nu numără la „≥ 2 surse”):
 *  - `lower_only` (doar coboară probabilitatea): batch-simulations (1X2, Peste/Sub 2.5, BTTS) și modelul propriu din λ pe echipă;
 *  - `info` (doar afișare): arbitrul (`get_fs_referee`) ca `caution` pe cartonașe.
 * Funcții pure, fără rețea. Răspunsul `/matches/{slug}/batch-simulations` e `data.consensus.{probabilities{home,draw,away} %, avg_btts_pct, avg_over25_pct}`
 * și contează doar cu `status: 'complete'`.
 */
export const SOURCE_ROLES = { batch_simulations: 'lower_only', own_lambda: 'lower_only', referee: 'info' };

const pctToFrac = (x) => (Number.isFinite(Number(x)) && x !== null ? Number(x) / 100 : null);
const unwrap = (r) => (r && r.status === 'ok' ? (r.data?.data ?? r.data) : null);

const num = (x) => (Number.isFinite(Number(x)) && x !== null && x !== '' ? Number(x) : null);
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o && o[k] !== undefined && o[k] !== null).map((k) => [k, o[k]]));
const REF_SEASON_KEYS = ['appearances_overall', 'cards_per_match_overall', 'yellow_cards_overall', 'red_cards_overall', 'penalties_given_per_match_overall', 'over35_cards_percentage_overall', 'over45_cards_percentage_overall'];
const SEASON_STAT_KEYS = ['seasonAVG_overall', 'seasonAVG_home', 'seasonAVG_away', 'btts_percentage', 'seasonBTTSPercentage', 'xg_avg', 'homeWinPercentage', 'drawPercentage', 'awayWinPercentage', 'seasonCSPercentage', 'seasonOver15_num', 'seasonOver25_num', 'seasonOver35_num', 'cardsAVG_overall', 'cornersAVG_overall', 'foulsAVG_overall', 'shotsAVG_overall', 'goalTimingDisabled', 'totalMatches', 'matchesCompleted'];

/**
 * Arbitrul din `/fs/referees/{id}` fără `provider_raw` (cel mai mare bloc): identitate, medie de cartonașe pe meci pe toate sezoanele cu
 * meciuri (`cards_per_match`, ponderată) și sezoanele cu meciuri, cu doar câmpurile care contează pentru cartonașe și penalty.
 */
export function compactReferee(d) {
  if (!d || typeof d !== 'object') return d;
  if (d.cards_per_match !== undefined && d.appearances !== undefined) return d; // deja compactat (idempotent)
  const seasons = (d.seasons ?? []).filter((x) => num(x?.stats?.appearances_overall) > 0);
  // media doar din sezoanele cu `cards_overall` cunoscut: lipsa nu înseamnă 0 cartonașe
  const known = seasons.filter((x) => num(x.stats.cards_overall) !== null);
  const apps = seasons.reduce((a, x) => a + num(x.stats.appearances_overall), 0);
  const knownApps = known.reduce((a, x) => a + num(x.stats.appearances_overall), 0);
  const cards = known.reduce((a, x) => a + num(x.stats.cards_overall), 0);
  return {
    name: d.name ?? d.bio?.full_name ?? null,
    nationality: d.bio?.nationality ?? null,
    age: num(d.bio?.age) > 0 ? d.bio.age : null,
    appearances: apps,
    cards_per_match: knownApps > 0 ? Math.round((cards / knownApps) * 100) / 100 : null,
    seasons: seasons.map((x) => ({ ...pick(x.meta, ['league', 'season']), ...pick(x.stats, REF_SEASON_KEYS) })),
  };
}

/** Sezonul de ligă din `/leagues/{id}/seasons/{sid}` fără `tables`, `top_lists`, `referees` și `provider_raw` (sute de KB): rămân mediile și clasamentul calculat. */
export function compactLeagueSeason(d) {
  if (!d || typeof d !== 'object') return d;
  return {
    ...pick(d, ['fs_season_id', 'year', 'is_current']),
    meta: pick(d.meta, ['name', 'country', 'format', 'status', 'game_week', 'totalMatches', 'matchesCompleted', 'clubNum']),
    stats: pick(d.stats, SEASON_STAT_KEYS),
    ...(d.computed_table ? { computed_table: d.computed_table } : {}),
  };
}

/** Consensul batch-simulations al unui meci (`routes.get_match_batch_simulations`) sau null. */
export function batchConsensus(routes) {
  const d = unwrap(routes?.get_match_batch_simulations);
  if (!d || d.status !== 'complete' || !d.consensus) return null;
  return d.consensus;
}

/** Probabilitatea (fracție) a selecției din consensul batch, doar pe liniile pe care le dă sursa; altfel null. */
export function batchProb(selection, routes) {
  const c = batchConsensus(routes);
  if (!c) return null;
  const pr = c.probabilities ?? {};
  switch (String(selection)) {
    case '1': return pctToFrac(pr.home);
    case 'X': return pctToFrac(pr.draw);
    case '2': return pctToFrac(pr.away);
    case 'Over 2.5': return pctToFrac(c.avg_over25_pct);
    case 'Under 2.5': return c.avg_over25_pct == null ? null : 1 - pctToFrac(c.avg_over25_pct);
    case 'BTTS Yes': return pctToFrac(c.avg_btts_pct);
    case 'BTTS No': return c.avg_btts_pct == null ? null : 1 - pctToFrac(c.avg_btts_pct);
    default: return null;
  }
}

/** P(X ≤ k) pentru Poisson(λ). */
export function poissonCdf(k, lambda) {
  if (!(lambda > 0)) return k >= 0 ? 1 : 0;
  let term = Math.exp(-lambda);
  let sum = term;
  for (let i = 1; i <= k; i += 1) { term *= lambda / i; sum += term; }
  return Math.min(1, sum);
}

/**
 * Modelul propriu din λ: Poisson independent pe echipă (λ din matricea DC), pe „Home/Away Over|Under L".
 * Nu e matricea DC (fără corecția τ): a doua citire a aceluiași λ, deci doar coboară.
 */
export function ownLambdaProb(selection, dc) {
  const m = /^(Home|Away) (Over|Under) (\d+(?:\.\d+)?)$/.exec(String(selection));
  if (!m || !dc) return null;
  const lambda = m[1] === 'Home' ? dc.lambda_home : dc.lambda_away;
  if (!(lambda > 0)) return null;
  const under = poissonCdf(Math.floor(Number(m[3])), lambda);
  return m[2] === 'Under' ? under : 1 - under;
}

/** Caution din arbitru pentru piețele de cartonașe (`info`): nu schimbă nicio probabilitate. */
export function refereeCaution(selection, routes) {
  if (!/^Cards /.test(String(selection))) return null;
  const d = unwrap(routes?.get_fs_referee);
  if (!d) return null;
  const name = d.name ?? d.full_name ?? null;
  const avg = d.cards_per_match ?? d.avg_cards_per_match ?? d.cards_avg ?? compactReferee(d).cards_per_match ?? null;
  const known = avg !== null && avg !== undefined && Number.isFinite(Number(avg)) && Number(avg) > 0;
  return `arbitru${name ? ` ${name}` : ''}${known ? `: ${Number(avg)} cartonașe/meci (media tuturor sezoanelor și competițiilor)` : ''} — informativ, nu confirmă cartonașele`;
}

export default { compactReferee, compactLeagueSeason, SOURCE_ROLES, batchConsensus, batchProb, poissonCdf, ownLambdaProb, refereeCaution };
