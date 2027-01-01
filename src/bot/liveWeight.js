/**
 * Ponderea sursei ancorate, măsurată pe predicțiile live (spec 010). Baza e predicția salvată înainte de start; prețul
 * de-vigat ține locul medianei ancorate. Totul e pur și determinist: fără disc, fără rețea, bootstrap cu sămânță fixă.
 */
import config from '../config.js';
import { devig, overround } from '../betting/odds.js';
import { buildCandidates, selectPick } from './botLogic.js';
import { getPersonality, personalities } from './personalities.js';
import { labLeagueIndex } from './labCheck.js';
import { selectionHit } from '../lib/accuracy.js';
import { logLoss, rps, pairedBootstrap, below, chooseWeight } from '../lib/weightStats.js';

export const GRID_LIVE = Object.freeze(Array.from({ length: 21 }, (_, i) => i / 20));
export const BOTS = Object.freeze(Object.keys(personalities));
export const SELECT = Object.freeze(['2026-09-20', '2026-11-30']);
export const CONFIRM = Object.freeze(['2026-12-01', '2026-12-30']);
export const MIN_CONFIRM = 300;
export const MIN_GOAL_MODEL = 200;
const MAX_WEIGHT = 0.95;
const MAX_MARGIN = 0.2;
const PRICE_TOL = 1e-6;
const MAX_FAILED_SHARE = 0.05;
/** FR-015: abaterea maximă (pp) a reluării față de `probabilities` la w = 0. */
const MAX_REPLAY_PP = 0.2;
const DAY_MS = 86_400_000;
const OUTCOMES = ['1', 'X', '2'];
const PCT_KEYS = ['home_win_pct', 'draw_pct', 'away_win_pct'];

const trio = (p) => [p.home_win, p.draw, p.away_win];
const obj = (a) => ({ home_win: a[0], draw: a[1], away_win: a[2] });
const towards = (base, market, s) => base.map((p, i) => (1 - s) * p + s * market[i]);
const nameKey = (x) => String(x ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const teamName = (t) => nameKey(t?.name ?? t);
const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
const inRange = (day, [from, to]) => day >= from && day <= to;
const periodOf = (day) => (inRange(day, SELECT) ? 'select' : inRange(day, CONFIRM) ? 'confirm' : null);
const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

/** Săptămâna ISO („2026-W39”): anul și numărul sunt cele ale joii din săptămână. */
export function isoWeek(day) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const year = d.getUTCFullYear();
  return `${year}-W${String(Math.ceil(((d - Date.UTC(year, 0, 1)) / DAY_MS + 1) / 7)).padStart(2, '0')}`;
}

/** Contextul pentru `personality.adjust`, refăcut din bulletele salvate (FR-015). Linia lipsă = cheia lipsă. */
function contextFrom(bullets = []) {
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

/** Filtrele de scurgere din FR-002, față de un start dat; întoarce motivul sau null. */
function leak(computed, fetched, kickoff) {
  if (!(computed < kickoff)) return 'late';
  if (!(fetched < kickoff)) return 'odds_late';
  if (!(fetched <= computed)) return 'odds_after_computed';
  return null;
}

/** Rândul JSONL → înregistrare compactă, sau `{ reject: motiv }`. */
export function slimPrediction(raw) {
  const no = (reject) => ({ reject });
  const bot = raw?.bot?.id;
  if (!raw?.slug || !BOTS.includes(bot)) return no('invalid');
  if (raw.model_weights?.lab !== undefined) return no('lab');
  const candidates = raw.candidates ?? [];
  const find = (selection) => candidates.find((c) => c.selection === selection);
  const x12 = OUTCOMES.map((s) => candidates.find((c) => c.market === '1x2' && c.selection === s));
  if (x12.some((c) => !Number.isFinite(c?.model_prob))) return no('no_candidates');
  const odds = x12.map((c) => c.book_odds);
  const fetched = Date.parse(raw.odds_meta?.fetched_at ?? '');
  if (raw.odds_source !== 'predictcamp_market_odds' || !odds.every((o) => Number.isFinite(o) && o > 1) || !Number.isFinite(fetched)) return no('no_odds');
  const kickoff = Date.parse(raw.match?.match_date ?? '');
  const computed = Date.parse(raw.computed_at ?? '');
  if (!Number.isFinite(kickoff) || !Number.isFinite(computed)) return no('no_time');
  const why = leak(computed, fetched, kickoff);
  if (why) return no(why);
  if (overround(odds).vig_pct > MAX_MARGIN * 100 + 1e-9) return no('margin');
  const market = x12.map((c) => c.market_fair_prob);
  const fair = devig(odds, { method: 'shin' }).fair_probabilities;
  if (!fair.every((p, i) => Math.abs(p - market[i]) <= PRICE_TOL)) return no('price_mismatch');
  const final = PCT_KEYS.map((k) => raw.probabilities?.[k]);
  const pre = PCT_KEYS.map((k) => raw.pre_adjustment?.[k]);
  if (![...final, ...pre].every(Number.isFinite)) return no('no_probabilities');

  const goalsOdds = {};
  for (const [key, names] of [['over_under', ['Over 2.5', 'Under 2.5']], ['btts', ['BTTS Yes', 'BTTS No']]]) {
    const pair = names.map((s) => find(s)?.book_odds);
    if (pair.every((o) => Number.isFinite(o) && o > 1)) goalsOdds[key] = pair;
  }
  return {
    bot, slug: raw.slug,
    home: raw.match.home_team ?? null, away: raw.match.away_team ?? null,
    league: raw.match.league_name ?? raw.match.league ?? null, league_code: raw.match.league_code ?? null,
    kickoff: raw.match.match_date, computed_at: raw.computed_at, fetched_at: raw.odds_meta.fetched_at,
    odds, p: x12.map((c) => c.model_prob), market, final_pct: final, pre_pct: pre,
    models_used: raw.models_used ?? [],
    lambda_source: raw.models_detail?.dixon_coles?.data_sufficiency?.lambdaSource ?? null,
    over25: find('Over 2.5')?.model_prob ?? null,
    btts: find('BTTS Yes')?.model_prob ?? null,
    goalsOdds: Object.keys(goalsOdds).length ? goalsOdds : null,
    context: contextFrom(raw.reasoning?.bullets),
    selection: raw.selection ?? null, market_picked: raw.market ?? null,
  };
}

const wentLong = (r) => (r.match_duration != null && r.match_duration !== 'REGULAR') || r.score_pen_home != null;
const competition = (r) => String(r.league_code ?? r.league_name);

/** Strânge predicțiile, apoi le leagă de rezultate (FR-002…006, FR-011). */
export function createCollector() {
  const rows = new Map(); // slug → înregistrări
  const counts = {};
  const bump = (key, by = 1) => { counts[key] = (counts[key] ?? 0) + by; };

  return {
    add(raw) {
      bump('rows');
      const rec = slimPrediction(raw);
      if (rec.reject) return bump(rec.reject);
      if (!rows.has(rec.slug)) rows.set(rec.slug, []);
      rows.get(rec.slug).push(rec);
    },

    finish(results, labLeaguesResp) {
      const out = { ...counts };
      const add = (key) => { out[key] = (out[key] ?? 0) + 1; };
      const bySlug = new Map(results.map((r) => [r.slug, r]));
      const removed = new Map();
      for (const r of results) {
        if (!wentLong(r) || !r.match_date) continue;
        const day = dayOf(r.match_date);
        if (day < SELECT[0] || day > CONFIRM[1]) continue;
        const e = removed.get(competition(r)) ?? { league: r.league_name ?? null, long_matches: 0, matches: 0 };
        e.long_matches++;
        removed.set(competition(r), e);
      }
      const index = labLeagueIndex(labLeaguesResp);

      const found = [];
      for (const slug of [...rows.keys()].sort()) {
        const r = bySlug.get(slug);
        const apiKickoff = Date.parse(r?.match_date ?? '');
        if (!Number.isFinite(apiKickoff)) { add('no_result'); continue; }
        const period = periodOf(dayOf(apiKickoff));
        const samePeriod = (rec) => periodOf(dayOf(rec.kickoff)) === period;
        if (!period) { add(rows.get(slug).every(samePeriod) ? 'out_of_period' : 'moved_period'); continue; }
        const gone = removed.get(competition(r));
        if (gone) { gone.matches++; add('removed_competition'); continue; }
        if (r.status !== 'FINISHED' || !Number.isFinite(r.score_home) || !Number.isFinite(r.score_away)) { add('unfinished'); continue; }

        const bots = {};
        for (const rec of rows.get(slug)) {
          if (!samePeriod(rec)) continue;
          const computed = Date.parse(rec.computed_at);
          // Filtrele înaintea alegerii ultimei predicții: un start mutat mai devreme nu șterge meciul.
          const why = leak(computed, Date.parse(rec.fetched_at), Math.min(apiKickoff, Date.parse(rec.kickoff)));
          if (why) { add(`${why}_api`); continue; }
          if (!bots[rec.bot] || computed > Date.parse(bots[rec.bot].computed_at)) bots[rec.bot] = rec;
        }
        if (!BOTS.every((id) => bots[id])) { add(rows.get(slug).every(samePeriod) ? 'missing_bot' : 'moved_period'); continue; }
        const first = bots[BOTS[0]];
        if (!BOTS.every((id) => bots[id].market.every((p, i) => Math.abs(p - first.market[i]) <= PRICE_TOL))) { add('market_mismatch'); continue; }

        const league = r.league_name ?? first.league;
        // Startul: cel mai devreme dintre API și cele salvate (FR-002); perioada e aceeași.
        const start = Math.min(apiKickoff, ...BOTS.map((id) => Date.parse(bots[id].kickoff)));
        const day = dayOf(start);
        found.push({
          home: teamName(r.home_team ?? first.home), away: teamName(r.away_team ?? first.away), kickoff: start,
          match: {
            slug, league, league_code: r.league_code ?? first.league_code, day, week: isoWeek(day),
            covered: (index.get(nameKey(league))?.length ?? 0) > 0,
            goal_model: first.lambda_source === 'goal_model',
            market: first.market, odds: first.odds,
            outcome: r.score_home > r.score_away ? '1' : r.score_home === r.score_away ? 'X' : '2',
            score: [r.score_home, r.score_away], period, bots,
          },
        });
      }

      // Dublurile, în ordinea slugurilor: rămâne primul alfabetic.
      const seen = new Map();
      const matches = [];
      for (const f of found) {
        const key = `${f.home}|${f.away}|${f.match.score.join('-')}`;
        const kept = seen.get(key) ?? [];
        if (kept.some((t) => Math.abs(t - f.kickoff) <= 2 * DAY_MS)) { add('duplicate'); continue; }
        seen.set(key, [...kept, f.kickoff]);
        matches.push(f.match);
      }
      out.matches = matches.length;
      out.removed_competitions = Object.fromEntries(removed);
      return { matches, counts: out };
    },
  };
}

const otherSum = (weights, names) => names.filter((k) => k !== 'lab' && k !== 'ml').reduce((s, k) => s + (weights[k] ?? 0), 0);

/** Suma surselor fără `ml` (și fără `lab`). */
export const sourcesSumNoMl = (personality) => otherSum(personality.weights, Object.keys(personality.weights));

/** Ponderea brută `lab` live la momentul măsurării (spec 010): raportul se reproduce și după schimbarea ponderilor. */
export const MEASURED_LAB = Object.freeze({
  'ai-analyst': 0.15, statisticianul: 0.15, 'forma-zilei': 0.1, istoricul: 0.1, matematicianul: 0, 'value-hunter': 0.15,
  'underdog-lover': 0.1,
});

/** FR-008: partea efectivă a sursei `lab` live (la momentul măsurării). */
export function liveShareNoMl(personality) {
  const lab = MEASURED_LAB[personality.id] ?? personality.weights.lab ?? 0;
  return lab / (lab + sourcesSumNoMl(personality));
}

/** FR-017: ponderea brută care dă partea `w`, la 2 zecimale. */
export const rawWeightNoMl = (w, personality) => Math.round((w / (1 - w)) * sourcesSumNoMl(personality) * 100) / 100;

/** FR-007: (1−w)·bot + w·piață. */
export const mixProbs = (rec, market, w) => towards(rec.p, market, w);

/**
 * FR-015: laboratorul intră înaintea ajustării, iar ponderea brută se renormalizează pe sursele prezente la meci.
 * Întoarce [1, X, 2].
 */
export function productionProbs(rec, market, w, personality) {
  const total = rec.pre_pct.reduce((s, x) => s + x, 0);
  const base = rec.pre_pct.map((x) => x / total);
  let share = w >= 1 ? 1 : 0;
  if (w > 0 && w < 1) {
    const raw = (w / (1 - w)) * sourcesSumNoMl(personality);
    share = raw / (raw + otherSum(personality.weights, rec.models_used));
  }
  const mixed = obj(towards(base, market, share));
  return trio(personality.adjust(mixed, rec.context) ?? mixed);
}

/** La w = 0 reluarea trebuie să redea `probabilities`. */
export const productionOk = (rec, personality) => productionProbs(rec, rec.market, 0, personality)
  .every((p, i) => Math.abs(p * 100 - rec.final_pct[i]) <= MAX_REPLAY_PP + 1e-9);

const probsFor = (m, botId, w, variant) => (variant === 'production'
  ? productionProbs(m.bots[botId], m.market, w, getPersonality(botId))
  : mixProbs(m.bots[botId], m.market, w));

/** Meciurile unei perioade; în varianta de producție ies cele care nu se reproduc (numărate în `failed`). */
function pool(matches, botId, { period, population = 'covered', variant = 'mix' }) {
  const all = matches.filter((m) => (period === 'all' || m.period === period) && (population === 'all' || m.covered));
  if (variant !== 'production') return { rows: all, failed: 0, total: all.length };
  const personality = getPersonality(botId);
  const rows = all.filter((m) => productionOk(m.bots[botId], personality));
  return { rows, failed: all.length - rows.length, total: all.length };
}

const clustersOf = (rows) => rows.map((m) => `${m.league_code}|${m.week}`);
const lossesAt = (rows, botId, w, variant, score = logLoss) => rows.map((m) => score(probsFor(m, botId, w, variant), m.outcome));
const minus = (a, b) => a.map((x, i) => x - b[i]);

/** FR-012 / 012a: alegerea pe perioada de alegere, populația principală. */
export function chooseLive(matches, botId, { iterations = 10000, variant = 'mix' } = {}) {
  const { rows, failed } = pool(matches, botId, { period: 'select', variant });
  const losses = GRID_LIVE.map((w) => lossesAt(rows, botId, w, variant));
  const curve = Object.fromEntries(GRID_LIVE.map((w, i) => [w, mean(losses[i])]));
  const goalIdx = rows.flatMap((m, i) => (m.goal_model ? [i] : []));
  const goal = {
    n: goalIdx.length,
    w_star: chooseWeight(new Map(GRID_LIVE.map((w, k) => [w, mean(goalIdx.map((i) => losses[k][i]))]))),
  };
  const out = { n: rows.length, failed, curve, w_star: chooseWeight(curve), w_a: null, gap_ci: null, goal_model: goal, w_applied: null };
  if (out.w_star === null) return out;

  const star = losses[GRID_LIVE.indexOf(out.w_star)];
  const clusters = clustersOf(rows);
  // Cea mai mică pondere care nu se distinge de w*; w* însuși trece mereu.
  for (let k = 0; k < GRID_LIVE.length; k++) {
    const ci = pairedBootstrap(minus(losses[k], star), { iterations, clusters });
    if (ci.lo <= 1e-9 && ci.hi >= -1e-9) { out.w_a = GRID_LIVE[k]; out.gap_ci = ci; break; }
  }
  if (goal.w_star !== null) out.w_applied = Math.min(out.w_a, goal.w_star, MAX_WEIGHT);
  return out;
}

/** FR-013: L(w) − L(live) pe decembrie. */
export function confirm(matches, botId, w, { population = 'covered', variant = 'mix', iterations = 10000 } = {}) {
  const live = liveShareNoMl(getPersonality(botId));
  const { rows, failed, total } = pool(matches, botId, { period: 'confirm', population, variant });
  const atW = lossesAt(rows, botId, w, variant);
  const atLive = lossesAt(rows, botId, live, variant);
  const diffs = minus(atW, atLive);
  return {
    n: rows.length, failed, failed_share: total ? failed / total : 0,
    loss_live: mean(atLive), loss_w: mean(atW),
    loss_0: mean(lossesAt(rows, botId, 0, variant)), loss_1: mean(lossesAt(rows, botId, 1, variant)),
    per_match: pairedBootstrap(diffs, { iterations }),
    clustered: pairedBootstrap(diffs, { iterations, clusters: clustersOf(rows) }),
    rps: pairedBootstrap(minus(lossesAt(rows, botId, w, variant, rps), lossesAt(rows, botId, live, variant, rps)), { iterations }),
  };
}

/** FR-012a…016. `choice` = `chooseLive`; `main` / `all` / `production` = `confirm` la `choice.w_applied`. Orice lipsă = rămâne. */
export function decideLive({ botId, choice, main, all, production }) {
  const keep = (reason) => ({ change: false, reason });
  if (botId === 'matematicianul') return keep('exclus din regulă: rămâne Dixon-Coles pur (FR-016)');
  const personality = personalities[botId];
  if (!personality) return keep('bot necunoscut');
  const live = liveShareNoMl(personality);
  if (!choice?.n) return keep('nu s-a putut alege o pondere (fără date de alegere)');
  if (!(choice.goal_model?.n >= MIN_GOAL_MODEL)) return keep(`rămâne, neconfirmat: ${choice.goal_model?.n ?? 0} meciuri goal_model în alegere, sub ${MIN_GOAL_MODEL} (FR-012a)`);
  const w = choice.w_applied;
  if (!Number.isFinite(w)) return keep('nu s-a putut alege ponderea de aplicat');
  if (Math.abs(w - live) < 1e-9) return keep('ponderea aleasă e cea live');
  if (choice.w_star >= live - 1e-9 && w < live) return keep('w* e cel puțin ponderea live, dar ponderea de aplicat e sub: datele nu cer o scădere (FR-012b)');
  if (!(main?.n >= MIN_CONFIRM)) return keep(`rămâne, neconfirmat: ${main?.n ?? 0} meciuri de confirmare, sub ${MIN_CONFIRM} (FR-014)`);
  if (!below(main.per_match)) return keep('pe populația principală, pe meci, intervalul nu e întreg sub 0');
  if (!below(main.clustered)) return keep('pe populația principală, pe ligă × săptămână, intervalul nu e întreg sub 0');
  if (!below(all?.per_match) || !below(all?.clustered)) return keep('pe toate meciurile cu cotă intervalul nu e întreg sub 0');
  if (!(production?.failed_share <= MAX_FAILED_SHARE)) return keep('rămâne, neconfirmat: varianta de producție nu e verificabilă, peste 5% din meciuri nu se reproduc (FR-015)');
  if (!below(production.per_match) || !below(production.clustered)) return keep('în varianta de producție intervalul nu e întreg sub 0');
  return { change: true, reason: 'toate intervalele (principal, toate meciurile, producție; pe meci și pe grupuri) sunt întregi sub 0' };
}

/** Alegerea botului pe un meci, cu codul de producție. */
function replayPick(m, botId, w) {
  const personality = getPersonality(botId);
  const rec = m.bots[botId];
  const candidates = buildCandidates({
    probs: obj(productionProbs(rec, m.market, w, personality)),
    secondary: { over25: rec.over25 ?? undefined, btts_yes: rec.btts ?? undefined },
    odds: { ...rec.goalsOdds, '1x2': rec.odds },
    personality,
  });
  return selectPick(candidates, personality, { hasOdds: candidates.some((c) => Number.isFinite(c.edge_pct)) }).pick;
}

/** FR-018: alegerile la ponderea `w`, față de cele la ponderea live. Miză fixă de o unitate. */
export function pickEffect(matches, botId, w, { period = 'confirm', population = 'covered', iterations = 10000 } = {}) {
  const personality = getPersonality(botId);
  const live = liveShareNoMl(personality);
  const minEdge = personality.policy.minEdgePct ?? config.bot.minEdgePct;
  const { rows, failed } = pool(matches, botId, { period, population, variant: 'production' });
  const out = { n: rows.length, skipped: failed, bets: 0, no_bet: 0, picks_1x2: 0, value: 0, same_as_live: 0 };
  const profits = [];
  let pricedHits = 0, allHits = 0;
  for (const m of rows) {
    const pick = replayPick(m, botId, w);
    if (!pick) { out.no_bet++; continue; }
    out.bets++;
    if (pick.market === '1x2') out.picks_1x2++;
    if (Number.isFinite(pick.edge_pct) && pick.edge_pct >= minEdge) out.value++;
    if (replayPick(m, botId, live)?.selection === pick.selection) out.same_as_live++;
    const hit = selectionHit(pick.selection, ...m.score) === true;
    if (hit) allHits++;
    if (Number.isFinite(pick.book_odds)) {
      if (hit) pricedHits++;
      profits.push(hit ? pick.book_odds - 1 : -1);
    }
  }
  const units = profits.reduce((s, x) => s + x, 0);
  const ci = pairedBootstrap(profits, { iterations });
  out.priced = {
    n: profits.length, hits: pricedHits, rate: profits.length ? pricedHits / profits.length : null,
    units, roi: ci.mean, roi_ci: { lo: ci.lo, hi: ci.hi },
  };
  out.all_picks = { n: out.bets, hits: allHits, rate: out.bets ? allHits / out.bets : null };
  return out;
}

/** FR-019: la w = 0, cât din pick-urile refăcute coincid cu cele salvate. */
export function replayMatch(matches, botId, period = 'confirm', { population = 'covered' } = {}) {
  const { rows, failed } = pool(matches, botId, { period, population, variant: 'production' });
  const same = rows.filter((m) => (replayPick(m, botId, 0)?.selection ?? null) === m.bots[botId].selection).length;
  return { n: rows.length, same, share: rows.length ? same / rows.length : null, skipped: failed };
}

/** Șansa medie a rezultatului favorit minus rata lui de reușită, în pp, pe decembrie (populația principală). */
export function calibration(matches, botId, w) {
  const { rows } = pool(matches, botId, { period: 'confirm' });
  let top = 0, hits = 0;
  for (const m of rows) {
    const p = mixProbs(m.bots[botId], m.market, w);
    const best = p.indexOf(Math.max(...p));
    top += p[best];
    if (OUTCOMES[best] === m.outcome) hits++;
  }
  return { n: rows.length, gap_pp: rows.length ? ((top - hits) / rows.length) * 100 : null };
}
