/**
 * Model de cornere: rate câștigate / concedate pe echipă, trase spre media
 * ligii, apoi o distribuție pe numărul de cornere (Poisson sau binomial negativ)
 * pentru fiecare echipă și convoluția lor pentru totalul pe meci.
 *
 *   rata' = (n · rata + k · media) / (n + k)           (shrinkage, k pseudo-meciuri)
 *   λ_gazdă   = (câștigate'_gazdă + concedate'_oaspete) / 2 × (media_acasă / media_echipă)
 *   λ_oaspete = (câștigate'_oaspete + concedate'_gazdă) / 2 × (media_deplasare / media_echipă)
 *
 * De ce binomial negativ: cornerele sunt supra-dispersate (varianța > media),
 * iar Poisson ar da cozi prea subțiri, adică Sub/Peste departe de medie prea
 * sigure. `dispersion` = varianță / medie pe echipă; 1 = Poisson.
 *
 * ⚠️ Nevalidat pe istoric (n=0 meciuri reglate): media ligii, k și dispersia
 * sunt valori de pornire uzuale, nu calibrate. Piața „corners" e marcată
 * `unvalidated_market` în selector (src/bot/marketValidation.js) până la un
 * walk-forward cu n ≥ 200.
 *
 * Probabilitățile sunt fracții (0–1).
 */

/** Valori de pornire (cornere pe echipă / meci, ligi europene de top: ~10 pe meci). */
export const CORNER_DEFAULTS = Object.freeze({
  leagueHome: 5.3,   // media gazdelor
  leagueAway: 4.6,   // media oaspeților
  k: 8,              // pseudo-meciuri de medie a ligii în shrinkage
  dispersion: 1.25,  // varianță / medie pe echipă
  maxCorners: 40,    // trunchierea distribuției pe echipă
});

/** Liniile pe meci evaluate de selector. */
export const CORNER_LINES = [7.5, 8.5, 9.5, 10.5, 11.5, 12.5];
/** Liniile pe echipă. */
export const TEAM_CORNER_LINES = [2.5, 3.5, 4.5, 5.5, 6.5];

const finite = (x) => typeof x === 'number' && Number.isFinite(x);

/** Shrinkage spre media ligii cu k pseudo-meciuri. Fără eșantion → media. */
export function shrink(rate, n, prior, k = CORNER_DEFAULTS.k) {
  if (!finite(rate) || !(n > 0)) return prior;
  return (n * rate + k * prior) / (n + k);
}

/** Poisson pe 0..max, cu coada peste max adunată în ultimul element (suma = 1). */
export function poissonArray(mean, max = CORNER_DEFAULTS.maxCorners) {
  const out = new Array(max + 1).fill(0);
  if (!(mean > 0)) { out[0] = 1; return out; }
  let p = Math.exp(-mean);
  let acc = 0;
  for (let k = 0; k < max; k++) {
    out[k] = p;
    acc += p;
    p *= mean / (k + 1);
  }
  out[max] = Math.max(0, 1 - acc);
  return out;
}

/**
 * Binomial negativ cu media `mean` și varianța `dispersion · mean`
 * (r = mean / (dispersion − 1), p = 1 / dispersion). Coada peste max în ultimul element.
 * dispersion ≤ 1 → Poisson.
 */
export function negBinArray(mean, dispersion = CORNER_DEFAULTS.dispersion, max = CORNER_DEFAULTS.maxCorners) {
  if (!(dispersion > 1) || !Number.isFinite(dispersion)) return poissonArray(mean, max);
  const out = new Array(max + 1).fill(0);
  if (!(mean > 0)) { out[0] = 1; return out; }
  const r = mean / (dispersion - 1);
  const p = 1 / dispersion; // probabilitatea de „succes": mean = r(1−p)/p
  let pk = Math.pow(p, r); // P(0)
  let acc = 0;
  for (let k = 0; k < max; k++) {
    out[k] = pk;
    acc += pk;
    // P(k+1) = P(k) · (k + r) / (k + 1) · (1 − p)
    pk *= ((k + r) / (k + 1)) * (1 - p);
  }
  out[max] = Math.max(0, 1 - acc);
  return out;
}

/** Distribuția sumei a două variabile independente (convoluție), trunchiată la max cu coada în ultimul element. */
export function convolve(a, b, max = a.length + b.length - 2) {
  const out = new Array(max + 1).fill(0);
  for (let i = 0; i < a.length; i++) {
    if (!a[i]) continue;
    for (let j = 0; j < b.length; j++) {
      const k = Math.min(max, i + j);
      out[k] += a[i] * b[j];
    }
  }
  return out;
}

/**
 * P(Peste / Sub / egal) pe o linie. Pe linie întreagă, exact `line` e push
 * (miza înapoi). Pe .5, push = 0 și over + under = 1.
 */
export function lineProbs(pmf, line) {
  let over = 0, under = 0, push = 0;
  for (let k = 0; k < pmf.length; k++) {
    if (k > line) over += pmf[k];
    else if (k < line) under += pmf[k];
    else push += pmf[k];
  }
  return { over, under, push };
}

/**
 * Intrarea modelului din răspunsul /granular-stats (PredictCamp sau rezerva
 * scores24, aceeași formă): `corners.full_time.team_for_against`.
 * n pe echipă: `sample_matches` de pe linii, altfel jumătate din `sample_size`.
 * @returns {{ home: {for, against, n}, away: {for, against, n}, source } | null}
 */
export function cornerInput(granular) {
  const sec = granular?.corners;
  const tfa = sec?.full_time?.team_for_against ?? sec?.team_for_against;
  const h = tfa?.home, a = tfa?.away;
  const ok = (t) => finite(t?.for_per_match) && finite(t?.against_per_match) && t.for_per_match >= 0 && t.against_per_match >= 0;
  if (!ok(h) || !ok(a)) return null;
  const lines = sec?.full_time?.over_lines ?? sec?.over_lines ?? [];
  const first = Array.isArray(lines) ? lines.find((l) => l && (l.sample_matches || finite(l.sample_size))) : null;
  const nOf = (side) => {
    // n-ul mediilor întâi (rezerva scores24 îl dă explicit); liniile pot număra alte meciuri.
    const explicit = tfa?.[side]?.sample_size;
    if (finite(explicit)) return explicit;
    const sm = first?.sample_matches?.[side];
    if (finite(sm)) return sm;
    return finite(first?.sample_size) ? first.sample_size / 2 : 0;
  };
  return {
    home: { for: h.for_per_match, against: h.against_per_match, n: nOf('home') },
    away: { for: a.for_per_match, against: a.against_per_match, n: nOf('away') },
    source: granular?.source ?? 'predictcamp',
  };
}

/** λ pe echipă după shrinkage și corecția de teren. */
export function cornerLambdas(input, opts = {}) {
  const o = { ...CORNER_DEFAULTS, ...opts };
  if (!input?.home || !input?.away) return null;
  const team = (o.leagueHome + o.leagueAway) / 2;
  const s = (x, n) => shrink(x, n, team, o.k);
  const hf = s(input.home.for, input.home.n), ha = s(input.home.against, input.home.n);
  const af = s(input.away.for, input.away.n), aa = s(input.away.against, input.away.n);
  return {
    home: ((hf + aa) / 2) * (o.leagueHome / team),
    away: ((af + ha) / 2) * (o.leagueAway / team),
    shrunk: { home_for: hf, home_against: ha, away_for: af, away_against: aa },
  };
}

const r3 = (x) => Math.round(x * 1000) / 1000;

/**
 * Piețele de cornere din intrare: totalul pe meci (7.5–12.5) și pe echipă.
 * @returns {{ lambda_home, lambda_away, expected_total, markets: Record<string, number>, pmf_total: number[] } | null}
 */
export function cornerMarkets(input, opts = {}) {
  const o = { ...CORNER_DEFAULTS, ...opts };
  const lam = cornerLambdas(input, o);
  // Parametri invalizi (medie 0, k NaN) dau λ NaN: fără răspuns, nu „Sub 12.5 = 100%".
  if (!lam || !(lam.home > 0) || !(lam.away > 0) || !Number.isFinite(lam.home + lam.away)) return null;
  const ph = negBinArray(lam.home, o.dispersion, o.maxCorners);
  const pa = negBinArray(lam.away, o.dispersion, o.maxCorners);
  const pt = convolve(ph, pa, 2 * o.maxCorners);
  const markets = {};
  for (const line of opts.lines ?? CORNER_LINES) {
    const p = lineProbs(pt, line);
    markets[`Corners Over ${line}`] = p.over;
    markets[`Corners Under ${line}`] = p.under;
  }
  for (const line of opts.teamLines ?? TEAM_CORNER_LINES) {
    for (const [label, pmf] of [['Home', ph], ['Away', pa]]) {
      const p = lineProbs(pmf, line);
      markets[`${label} Corners Over ${line}`] = p.over;
      markets[`${label} Corners Under ${line}`] = p.under;
    }
  }
  return {
    lambda_home: r3(lam.home), lambda_away: r3(lam.away), expected_total: r3(lam.home + lam.away),
    shrunk: Object.fromEntries(Object.entries(lam.shrunk).map(([k, v]) => [k, r3(v)])),
    sample: { home: input.home.n, away: input.away.n },
    params: { k: o.k, dispersion: o.dispersion, league_home: o.leagueHome, league_away: o.leagueAway },
    markets,
    pmf_total: pt,
  };
}

export default { CORNER_DEFAULTS, CORNER_LINES, TEAM_CORNER_LINES, shrink, poissonArray, negBinArray, convolve, lineProbs, cornerInput, cornerLambdas, cornerMarkets };
