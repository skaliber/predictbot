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
  const avg = d.cards_per_match ?? d.avg_cards_per_match ?? d.cards_avg ?? null;
  return `arbitru${name ? ` ${name}` : ''}${Number.isFinite(Number(avg)) ? `: ${Number(avg)} cartonașe/meci` : ''} — informativ, nu confirmă cartonașele`;
}

export default { SOURCE_ROLES, batchConsensus, batchProb, poissonCdf, ownLambdaProb, refereeCaution };
