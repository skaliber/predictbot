/**
 * PlayerElo pe lista scurtă din /bets: un model independent, construit din Elo-ul
 * jucătorilor (nu din rezultatele echipei), cu probabilități 1X2 provizorii
 * zile înainte și lineup-based după ce se anunță echipele (~20 min înainte).
 *
 * E tot un model, nu o piață, deci cântărirea e prudentă:
 *   - provizoriu → doar note (acord / dezacord, Elo-ul echipelor);
 *   - lineup-based (echipele reale) care dă pick-ului nostru sub 40% → downgrade,
 *     fiindcă asta e informație de lot pe care motorul n-o vede.
 * Pick-ul nostru nu se schimbă niciodată. Totul aici e pur.
 *
 * Formatul exact al câmpurilor nu e publicat în OpenAPI (schemele sunt goale),
 * deci normalizatorii acceptă mai multe variante de nume. Când nu recunosc nimic,
 * scriptul raportează cheile reale în loc să ghicească.
 */
import { matchFixtures } from '../lib/teamMatch.js';
import { flag } from './screening.js';

export const AGAINST_PROB = 0.40;
const pct = (x) => `${Math.round(x * 100)}%`;
const num = (v) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const first = (o, ...ks) => { for (const k of ks) { const v = k.split('.').reduce((a, p) => a?.[p], o); if (v !== undefined && v !== null) return v; } return null; };

/** {home, draw, away} / {p_home,…} / {home_win,…} / [h, d, a], în procente sau fracții → fracții care însumează 1. */
export function normProbs(x) {
  if (!x) return null;
  let v = Array.isArray(x) ? x.map(num)
    : [first(x, 'home', 'p_home', 'home_win', 'homeWin', '1'), first(x, 'draw', 'p_draw', 'x', 'X'), first(x, 'away', 'p_away', 'away_win', 'awayWin', '2')].map(num);
  if (v.length !== 3 || v.some((p) => p === null || p < 0)) return null;
  const s = v.reduce((a, b) => a + b, 0);
  if (!(s > 0)) return null;
  if (s > 1.5) v = v.map((p) => p / 100);
  const t = v.reduce((a, b) => a + b, 0);
  return v.map((p) => p / t);
}

const teamName = (row, side) => {
  const t = first(row, `${side}`, `${side}_team`, `teams.${side}`, `${side}Team`);
  if (typeof t === 'string') return t;
  return first(t ?? {}, 'name', 'club', 'team_name', 'short_name') ?? first(row, `${side}_name`, `${side}_team_name`);
};
const teamElo = (row, side) => num(first(row, `${side}.elo`, `${side}_team.elo`, `teams.${side}.elo`, `${side}_elo`, `${side}Elo`, `elo.${side}`, `team_elo.${side}`,
  `provisional.${side}_team_elo`, `${side}_team_elo`));
const teamId = (row, side) => first(row, `${side}.id`, `${side}_team.id`, `teams.${side}.id`, `${side}_id`, `${side}_team_id`);

/** Un rând din /v1/fixtures → forma noastră. */
export function normFixture(row) {
  const ko = first(row, 'kickoff_utc', 'kickoff_time', 'kickoff', 'kick_off', 'start_time', 'utc_date', 'date_utc', 'datetime', 'date');
  const iso = typeof ko === 'number' ? new Date(ko * (ko < 1e12 ? 1000 : 1)).toISOString() : ko ? String(ko) : null;
  return {
    id: first(row, 'id', 'fixture_id', 'match_id'),
    home: teamName(row, 'home'), away: teamName(row, 'away'),
    home_id: teamId(row, 'home'), away_id: teamId(row, 'away'),
    home_elo: teamElo(row, 'home'), away_elo: teamElo(row, 'away'),
    kickoff_utc: iso, date: iso ? iso.slice(0, 10) : null,
    league: first(row, 'league.name', 'league_name', 'competition.name', 'competition'),
    provisional: normProbs(first(row, 'provisional.probabilities', 'provisional', 'prediction', 'probabilities')),
    lineup_available: !!first(row, 'lineup_prediction_available', 'lineups_available'),
  };
}

const ODDS_FIELDS = ['odds', 'fair_odds', 'decimal_odds', 'price'];
const PROB_FIELDS = ['probability', 'prob', 'p', 'pct', 'percent', 'percentage'];

/** Tipul valorilor după numele câmpului/cheii: „scoreline_odds" → odds, „*_prob*"/„*pct*" → prob, altfel null. */
export function kindFromName(name) {
  const n = String(name ?? '').toLowerCase();
  if (/odds|price/.test(n)) return 'odds';
  if (/prob|pct|percent/.test(n)) return 'prob';
  return null;
}

/**
 * Scoruri exacte → { rows: [[h, a, p], …] normalizat, format_warning }.
 *
 * Cote sau probabilități se decide DUPĂ NUMELE CÂMPULUI, nu după sumă: 9 cote care însumează
 * 96 arată exact ca niște procente. Ordinea:
 *   1. câmpul rândului: odds / fair_odds / price → cote; probability / prob / p / pct → probabilități
 *      (procent sau fracție — normalizarea pe sumă le face egale);
 *   2. pentru dicționare `{ "1-0": 7 }` / câmpul generic `value`: `kind` (din numele cheii-sursă,
 *      ex. „scoreline_odds");
 *   3. fără niciun nume: doar valori toate ≤ 1 sunt sigur probabilități (o cotă e > 1);
 *      altfel nu ghicim → rows [] și format_warning.
 */
export function parseScorelines(x, { kind = null } = {}) {
  if (!x) return { rows: [], format_warning: null };
  const rows = Array.isArray(x) ? x : Object.entries(x).map(([k, v]) => ({ score: k, value: v }));
  const out = [];
  let ambiguous = 0;
  const pending = [];
  for (const r of rows) {
    const sc = String(first(r, 'score', 'scoreline', 'result') ?? '').match(/(\d+)\s*[-:]\s*(\d+)/)
      ?? (Number.isFinite(num(r?.home)) && Number.isFinite(num(r?.away)) ? [null, r.home, r.away] : null);
    if (!sc) continue;
    const [h, a] = [Number(sc[1]), Number(sc[2])];
    const odds = num(first(r, ...ODDS_FIELDS));
    const prob = num(first(r, ...PROB_FIELDS));
    if (odds !== null) { if (odds > 1) out.push([h, a, 1 / odds]); continue; }
    if (prob !== null) { if (prob >= 0) out.push([h, a, prob]); continue; }
    const v = num(r?.value);
    if (v === null) continue;
    if (kind === 'odds') { if (v > 1) out.push([h, a, 1 / v]); } else if (kind === 'prob') { if (v >= 0) out.push([h, a, v]); } else pending.push([h, a, v]);
  }
  if (pending.length) {
    // Fără nume de câmp: doar setul cu toate valorile ≤ 1 e sigur probabilitate.
    if (pending.every(([, , v]) => v >= 0 && v <= 1)) out.push(...pending);
    else ambiguous = pending.length;
  }
  const warning = ambiguous
    ? `scoruri exacte fără nume de câmp (${ambiguous} valori > 1): nu se știe dacă sunt cote sau procente — ignorate`
    : null;
  const s = out.reduce((acc, r) => acc + r[2], 0);
  if (!out.length || !(s > 0)) return { rows: [], format_warning: warning };
  return { rows: out.map(([h, a, p]) => [h, a, p / s]), format_warning: warning };
}

/** Scoruri exacte → [[h, a, p], …] normalizat (vezi parseScorelines pentru regula cote/probabilități). */
export function normScorelines(x, opts = {}) {
  return parseScorelines(x, opts).rows;
}

/** Răspunsul /v1/fixtures/{id}/prediction → probabilități + scoruri. */
export function normPrediction(body) {
  const d = body?.data ?? body ?? {};
  const probs = normProbs(first(d, 'prediction.probabilities', 'prediction', 'probabilities', 'lineup', 'provisional'));
  const basis = String(first(d, 'basis', 'source', 'type', 'prediction.basis') ?? '');
  const slKey = ['scorelines', 'scoreline_odds', 'scoreline_probabilities', 'scores', 'correct_score', 'correct_score_odds', 'prediction.scorelines']
    .find((k) => first(d, k) !== null);
  const sl = parseScorelines(slKey ? first(d, slKey) : null, { kind: kindFromName(slKey) });
  return {
    probs,
    lineup_based: !!(first(d, 'lineup_based', 'lineup_prediction', 'lineups_confirmed') || /lineup/i.test(basis)),
    scorelines: sl.rows,
    ...(sl.format_warning ? { format_warning: sl.format_warning } : {}),
  };
}

/** Piețele de goluri din matricea de scoruri. */
export function goalMarkets(scorelines) {
  if (!scorelines?.length) return null;
  const sum = (f) => scorelines.reduce((a, [h, a2, p]) => a + (f(h, a2) ? p : 0), 0);
  return {
    over: (L) => sum((h, a) => h + a > L),
    btts: sum((h, a) => h > 0 && a > 0),
  };
}

/** Probabilitatea PlayerElo pentru selecția noastră. */
export function playerEloProb(selection, pe) {
  const s = String(selection ?? '');
  const p = pe?.lineup?.probs ?? pe?.provisional;
  if (p) {
    const [h, d, a] = p;
    const map = { '1': h, X: d, '2': a, '1X': h + d, X2: d + a, '12': h + a };
    if (s in map) return map[s];
  }
  const g = goalMarkets(pe?.lineup?.scorelines?.length ? pe.lineup.scorelines : pe?.scorelines);
  if (!g) return null;
  let m = s.match(/^(Over|Under) (\d+(?:\.\d+)?)$/);
  if (m) { const o = g.over(Number(m[2])); return m[1] === 'Over' ? o : 1 - o; }
  m = s.match(/^BTTS (Yes|No)$/);
  if (m) return m[1] === 'Yes' ? g.btts : 1 - g.btts;
  return null;
}

export function pairPlayerElo(items, rows) {
  const left = items.map((i) => ({ ...i, date: new Date(i.kickoff).toISOString().slice(0, 10) }));
  const right = rows.map(normFixture).filter((f) => f.home && f.away && f.date);
  return new Map(matchFixtures(left, right).pairs.map((p) => [p.left.slug, p.right]));
}

/** Cântărirea PlayerElo pentru un pick. `pe` = intrarea meciului din JSON-ul scriptului. */
export function weighPlayerElo(ours, pe) {
  const out = { flags: [], pro: [], contra: [], prob: null };
  if (!pe?.found) {
    out.flags.push(flag('PLAYERELO_NOT_FOUND', 'note', `Fără PlayerElo: ${pe?.reason ?? 'meciul nu e pe lista scurtă verificată'}.`));
    return out;
  }
  const lineup = !!pe.lineup?.lineup_based && !!pe.lineup?.probs;
  const prob = playerEloProb(ours, pe);
  out.prob = prob;
  const kind = lineup ? 'cu echipele anunțate' : 'provizoriu, înainte de echipe';
  if (Number.isFinite(pe.home_elo) && Number.isFinite(pe.away_elo)) {
    const d = Math.round(pe.home_elo - pe.away_elo);
    out.flags.push(flag('PLAYERELO_ELO', 'note', `Team Elo (PlayerElo): gazde ${Math.round(pe.home_elo)}, oaspeți ${Math.round(pe.away_elo)} (diferență ${d > 0 ? '+' : ''}${d}).`,
      { home_elo: pe.home_elo, away_elo: pe.away_elo }));
  }
  if (prob === null) {
    out.flags.push(flag('PLAYERELO_NO_MARKET', 'note', `PlayerElo n-are probabilitate pe „${ours}" (${kind}).`));
    return out;
  }
  out.flags.push(flag('PLAYERELO_PRICE', 'note', `PlayerElo (${kind}): „${ours}" ${pct(prob)}.`, { prob, lineup_based: lineup }));
  if (prob < AGAINST_PROB) {
    out.contra.push(`PlayerElo (${kind}) dă „${ours}" doar ${pct(prob)}`);
    if (lineup) {
      out.flags.push(flag('PLAYERELO_LINEUP_AGAINST', 'downgrade',
        `Cu echipele anunțate, PlayerElo dă „${ours}" doar ${pct(prob)} — absențe/rotație pe care motorul nu le vede. Nu poate fi SAFE.`, { prob }));
    } else {
      out.flags.push(flag('PLAYERELO_DISAGREES', 'note',
        `PlayerElo provizoriu dă „${ours}" doar ${pct(prob)}. Informativ: modelul lor nu e validat pe istoricul nostru; reverifică după anunțarea echipelor.`, { prob }));
    }
  } else if (prob >= 0.5) out.pro.push(`PlayerElo (${kind}) dă „${ours}" ${pct(prob)}`);
  return out;
}

/** Lipește rezultatul PlayerElo în JSON-ul extern, pe slug, sub cheia `playerelo`. */
export function mergePlayerElo(external, pe) {
  const matches = { ...(external?.matches ?? {}) };
  for (const [slug, m] of Object.entries(pe?.matches ?? {})) matches[slug] = { ...(matches[slug] ?? { found: false }), playerelo: m };
  return { ...external, matches, playerelo_budget: pe?.budget ?? null };
}

export default { normProbs, normFixture, normScorelines, parseScorelines, kindFromName, normPrediction, goalMarkets, playerEloProb, pairPlayerElo, weighPlayerElo, mergePlayerElo, AGAINST_PROB };
