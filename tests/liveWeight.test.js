import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GRID_LIVE, BOTS, MIN_CONFIRM, isoWeek, slimPrediction, createCollector, liveShareNoMl, sourcesSumNoMl, rawWeightNoMl, MEASURED_LAB,
  mixProbs, productionProbs, productionOk, chooseLive, confirm, decideLive, pickEffect, replayMatch, calibration,
} from '../src/bot/liveWeight.js';
import { personalities } from '../src/bot/personalities.js';
import { buildCandidates, selectPick } from '../src/bot/botLogic.js';
import { buildReasoning } from '../src/bot/reasoning.js';
import { blend } from '../src/models/ensemble.js';
import { devig } from '../src/betting/odds.js';
import { makeRng } from '../src/models/monteCarlo.js';

const near = (a, b, tol = 1e-12) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);
const nearAll = (a, b, tol) => a.forEach((x, i) => near(x, b[i], tol));
const pct = (x) => Math.round(x * 1000) / 10;
const obj = (a) => ({ home_win: a[0], draw: a[1], away_win: a[2] });
const ODDS = [2, 3.4, 4];
const FAIR = devig(ODDS).fair_probabilities;
const KICK = '2026-10-10T18:00:00Z';

function raw({ bot = 'ai-analyst', slug = 'a-b', computed = '2026-10-10T06:00:00Z', fetched = '2026-10-10T05:00:00Z', kickoff = KICK, odds = ODDS, p = [0.5, 0.3, 0.2], weights = { dixonColes: 1 } } = {}) {
  const fair = devig(odds).fair_probabilities;
  const pcts = { home_win_pct: pct(p[0]), draw_pct: pct(p[1]), away_win_pct: pct(p[2]) };
  return {
    slug, bot: { id: bot },
    match: { home_team: 'A', away_team: 'B', league_name: 'Liga Test', league_code: 'LT', match_date: kickoff },
    candidates: ['1', 'X', '2'].map((selection, i) => ({ market: '1x2', selection, model_prob: p[i], book_odds: odds[i], market_fair_prob: fair[i] })),
    probabilities: pcts, pre_adjustment: pcts, models_used: ['dixonColes'], model_weights: weights,
    models_detail: { dixon_coles: { data_sufficiency: { lambdaSource: 'goal_model' } } },
    odds_source: 'predictcamp_market_odds', odds_meta: { fetched_at: fetched },
    computed_at: computed, selection: '1', market: '1x2', reasoning: { bullets: [] },
  };
}

const result = (over = {}) => ({
  slug: 'a-b', home_team: 'A', away_team: 'B', league_name: 'Liga Test', league_code: 'LT', match_date: KICK,
  status: 'FINISHED', match_duration: 'REGULAR', score_home: 2, score_away: 1, score_pen_home: null, ...over,
});
const LAB = { leagues: [{ league_id: 1, name: '  liga   TEST ', models_shown: 3 }] };
const collect = (rows, results = [result()], lab = LAB) => {
  const c = createCollector();
  rows.forEach((r) => c.add(r));
  return c.finish(results, lab);
};
const seven = (over) => BOTS.map((bot) => raw({ bot, ...over }));

test('fiecare rând respins are motivul lui', () => {
  const why = (r) => slimPrediction(r).reject;
  assert.equal(why(raw()), undefined);
  assert.equal(why(raw({ weights: { dixonColes: 0.9, lab: 0.1 } })), 'lab');
  assert.equal(why({ ...raw(), odds_source: 'furnizate' }), 'no_odds');
  assert.equal(why({ ...raw(), odds_meta: null }), 'no_odds');
  assert.equal(why(raw({ computed: KICK })), 'late');
  assert.equal(why(raw({ fetched: KICK, computed: '2026-10-10T17:00:00Z' })), 'odds_late');
  assert.equal(why(raw({ fetched: '2026-10-10T07:00:00Z' })), 'odds_after_computed');
  assert.equal(why(raw({ odds: [1.5, 2.5, 3] })), 'margin');
  const bad = raw();
  bad.candidates[0].market_fair_prob += 1e-4;
  assert.equal(why(bad), 'price_mismatch');
  assert.equal(why({ ...raw(), candidates: [] }), 'no_candidates');
  assert.equal(why({ ...raw(), bot: { id: 'x' } }), 'invalid');
});

test('ultima predicție validă, iar startul mutat mai devreme se aplică înainte de alegere', () => {
  const early = seven({ computed: '2026-10-09T06:00:00Z', fetched: '2026-10-09T05:00:00Z', p: [0.4, 0.3, 0.3] });
  const late = seven({});
  assert.deepEqual(collect([...early, ...late]).matches[0].bots['ai-analyst'].p, [0.5, 0.3, 0.2]);
  // API-ul mută startul la 05:30: predicția de la 06:00 iese, rămâne cea din ajun.
  const moved = collect([...early, ...late], [result({ match_date: '2026-10-10T05:30:00Z' })]);
  assert.deepEqual(moved.matches[0].bots['ai-analyst'].p, [0.4, 0.3, 0.3]);
  assert.equal(moved.counts.late_api, 7);
});

test('meciul ieșit: rezultat, perioadă, cei 7 boți, prețul identic, câmpurile meciului', () => {
  const ok = collect(seven());
  const m = ok.matches[0];
  assert.deepEqual([m.outcome, m.score, m.period, m.week, m.covered, m.goal_model], ['1', [2, 1], 'select', '2026-W41', true, true]);
  assert.equal(collect(seven(), [result()], { leagues: [{ league_id: 1, name: 'Liga Test', models_shown: 0 }] }).matches[0].covered, false);
  assert.equal(collect(seven(), []).counts.no_result, 1);
  assert.equal(collect(seven(), [result({ status: 'TIMED' })]).counts.unfinished, 1);
  assert.equal(collect(seven().slice(1)).counts.missing_bot, 1);
  const other = seven();
  other[3] = raw({ bot: other[3].bot.id, odds: [2.1, 3.4, 4] });
  assert.equal(collect(other).counts.market_mismatch, 1);
  assert.equal(isoWeek('2027-01-01'), '2026-W53');
});

test('competiția cu prelungiri iese întreagă; dublura se numără o dată', () => {
  const both = [...seven(), ...seven({ slug: 'z-dup' })];
  const dup = collect(both, [result(), result({ slug: 'z-dup', match_date: '2026-10-11T18:00:00Z' })]);
  assert.deepEqual([dup.matches.map((m) => m.slug), dup.counts.duplicate], [['a-b'], 1]);
  for (const long of [{ match_duration: 'EXTRA_TIME' }, { score_pen_home: 4 }]) {
    const out = collect(seven(), [result(), result({ slug: 'c-d', home_team: 'C', ...long })]);
    assert.equal(out.matches.length, 0);
    assert.deepEqual(out.counts.removed_competitions.LT, { league: 'Liga Test', long_matches: 1, matches: 1 });
  }
});

test('ponderea live fără ml, ponderea brută și amestecul', () => {
  const p = personalities['ai-analyst'];
  near(sourcesSumNoMl(p), 0.85);
  near(liveShareNoMl(p), 0.15);
  assert.equal(rawWeightNoMl(0.5, p), 0.85);
  assert.equal(liveShareNoMl(personalities.matematicianul), 0);
  assert.equal(GRID_LIVE.length, 21);
  const rec = { p: [0.5, 0.3, 0.2] };
  nearAll(mixProbs(rec, FAIR, 0), rec.p);
  nearAll(mixProbs(rec, FAIR, 1), FAIR);
  nearAll(mixProbs(rec, FAIR, 0.5), rec.p.map((x, i) => (x + FAIR[i]) / 2));
  near(mixProbs(rec, FAIR, 0.35).reduce((a, b) => a + b), 1);
});

const FORM = (seq) => [...seq].map((result) => ({ result, goals_for: 1, goals_against: 1 }));
const CONTEXT = {
  home_form: FORM('WWWDL'), away_form: FORM('LLLLD'),
  h2h: { matches_analyzed: 8, home_wins: 5, draws: 1, away_wins: 2, avg_goals_per_match: 2, over25_pct: 50 },
};

test('contextul refăcut din bulletele reale dă aceeași ajustare', () => {
  const base = obj([0.45, 0.3, 0.25]);
  for (const bot of ['forma-zilei', 'istoricul']) {
    const personality = personalities[bot];
    const { bullets } = buildReasoning({ analysis: { models_detail: {} }, pick: null, personality, context: CONTEXT });
    const rec = slimPrediction({ ...raw({ bot }), reasoning: { bullets } });
    const want = personality.adjust(base, CONTEXT);
    assert.deepEqual(personality.adjust(base, rec.context), want);
    assert.notDeepEqual(want, base);
  }
});

test('varianta de producție = blend() real cu laboratorul ca sursă, apoi ajustarea, pe fiecare personalitate', () => {
  const sources = { dixonColes: obj([0.5, 0.27, 0.23]), poisson: obj([0.44, 0.28, 0.28]), elo: obj([0.6, 0.22, 0.18]) };
  const w = 0.4;
  for (const id of BOTS) {
    const personality = personalities[id];
    const { ml, lab, ...weights } = personality.weights;
    const pre = blend(sources, weights); // fără predictcamp: sursa lipsă se renormalizează
    const pre_pct = [pre.home_win * 100, pre.draw * 100, pre.away_win * 100];
    const rec = { pre_pct, models_used: pre.models_used, context: CONTEXT };
    const raws = (w / (1 - w)) * sourcesSumNoMl(personality);
    const mixed = blend({ ...sources, lab: obj(FAIR) }, { ...weights, lab: raws });
    const want = personality.adjust(obj([mixed.home_win, mixed.draw, mixed.away_win]), CONTEXT);
    const got = productionProbs(rec, FAIR, w, personality);
    nearAll(got, [want.home_win, want.draw, want.away_win], 1e-9);
    near(got.reduce((a, b) => a + b), 1, 1e-9);
    const all = personality.adjust(obj(FAIR), CONTEXT);
    nearAll(productionProbs(rec, FAIR, 1, personality), [all.home_win, all.draw, all.away_win], 1e-12);
  }
});

test('productionOk: în 0,2 pp', () => {
  const rec = { pre_pct: [50, 30, 20], final_pct: [50.2, 29.8, 20], models_used: ['dixonColes'], context: {}, market: FAIR };
  assert.equal(productionOk(rec, personalities['ai-analyst']), true);
  assert.equal(productionOk({ ...rec, final_pct: [50.4, 29.6, 20] }, personalities['ai-analyst']), false);
});

/** Meciuri sintetice: rezultatul e tras din (1−trueW)·bot + trueW·piață. */
function synthetic({ n = 3000, trueW = 0.6, period = 'select', goal = () => true, day = (i) => i } = {}) {
  const rng = makeRng(11);
  return Array.from({ length: n }, (_, i) => {
    const h = 0.2 + rng() * 0.5;
    const p = [h, 0.25, 0.75 - h];
    const a = 0.2 + rng() * 0.5;
    const market = [a, 0.25, 0.75 - a];
    const truth = p.map((x, k) => (1 - trueW) * x + trueW * market[k]);
    const u = rng();
    const outcome = u < truth[0] ? '1' : u < truth[0] + truth[1] ? 'X' : '2';
    const rec = { p, pre_pct: p.map((x) => x * 100), final_pct: p.map((x) => x * 100), models_used: ['dixonColes'], context: {}, market, odds: market.map((x) => 0.95 / x), selection: null, over25: null, btts: null, goalsOdds: null };
    return {
      period, covered: true, goal_model: goal(i), outcome, score: outcome === '1' ? [1, 0] : outcome === 'X' ? [0, 0] : [0, 1],
      league_code: `L${i % 10}`, week: `W${day(i) % 12}`, market, odds: rec.odds,
      bots: Object.fromEntries(BOTS.map((b) => [b, rec])),
    };
  });
}

test('chooseLive regăsește ponderea cunoscută; w_a nu o depășește', () => {
  const out = chooseLive(synthetic(), 'ai-analyst', { iterations: 300 });
  near(out.w_star, 0.6, 0.15);
  assert.ok(out.w_a < out.w_star && out.w_a > 0);
  assert.ok(out.gap_ci.lo <= 0 && out.gap_ci.hi >= 0);
  assert.equal(out.n, 3000);
  assert.equal(Object.keys(out.curve).length, 21);
});

test('plafonul goal_model și plafonul 0,95', () => {
  // Pe goal_model piața nu aduce nimic: ponderea se plafonează la minimul de acolo.
  const matches = [...synthetic({ trueW: 1 }), ...synthetic({ n: 1000, trueW: 0, goal: () => true }).map((m) => ({ ...m, goal_model: true }))];
  matches.slice(0, 3000).forEach((m) => { m.goal_model = false; });
  const out = chooseLive(matches, 'ai-analyst', { iterations: 300 });
  assert.equal(out.goal_model.n, 1000);
  assert.ok(out.w_applied === out.goal_model.w_star && out.w_applied < out.w_a);
  // Rezultat mereu pe favoritul pieței, iar botul invers: w* = 1, aplicat 0,95.
  const sure = synthetic({ n: 50 }).map((m) => {
    const rec = { p: [0.1, 0.1, 0.8] };
    return { ...m, outcome: '1', market: [0.8, 0.1, 0.1], bots: { 'ai-analyst': rec } };
  });
  assert.deepEqual([chooseLive(sure, 'ai-analyst', { iterations: 100 }).w_a, chooseLive(sure, 'ai-analyst', { iterations: 100 }).w_applied], [1, 0.95]);
});

test('confirm: diferența față de live e negativă când piața e adevărul', () => {
  const matches = synthetic({ trueW: 1, period: 'confirm' });
  const c = confirm(matches, 'ai-analyst', 0.8, { iterations: 300 });
  assert.equal(c.n, 3000);
  assert.ok(c.per_match.hi < 0 && c.clustered.hi < 0 && c.loss_w < c.loss_live && c.loss_live < c.loss_0);
  near(c.per_match.mean, c.loss_w - c.loss_live, 1e-9);
  assert.equal(confirm(matches, 'ai-analyst', 0.8, { variant: 'production', iterations: 50 }).failed, 0);
});

test('decideLive: fiecare ramură', () => {
  const neg = { lo: -0.02, hi: -0.01 }, zero = { lo: -0.01, hi: 0.01 };
  const conf = { n: MIN_CONFIRM, per_match: neg, clustered: neg, failed_share: 0.05 };
  const ok = { botId: 'ai-analyst', choice: { n: 500, w_star: 0.7, w_applied: 0.4, goal_model: { n: 200 } }, main: conf, all: conf, production: conf };
  assert.equal(decideLive(ok).change, true);
  const no = (over, re) => { const d = decideLive({ ...ok, ...over }); assert.equal(d.change, false); assert.match(d.reason, re); };
  const choice = (c) => ({ choice: { ...ok.choice, ...c } });
  no({ botId: 'matematicianul' }, /Dixon-Coles/);
  no({ botId: 'x' }, /necunoscut/);
  no({ choice: undefined }, /fără date/);
  no(choice({ goal_model: { n: 199 } }), /goal_model/);
  no(choice({ w_applied: null }), /de aplicat/);
  no(choice({ w_applied: liveShareNoMl(personalities['ai-analyst']) }), /cea live/);
  no(choice({ w_applied: 0.1 }), /012b/);
  no(choice({ w_star: liveShareNoMl(personalities['ai-analyst']), w_applied: 0.1 }), /012b/);
  no(choice({ w_star: 0.15, w_applied: 0.1 }), /012b/);
  assert.equal(decideLive({ ...ok, ...choice({ w_star: 0.1, w_applied: 0.05 }) }).change, true);
  no({ main: { ...conf, n: 299 } }, /299 meciuri/);
  no({ main: { ...conf, per_match: zero } }, /pe meci/);
  no({ main: { ...conf, clustered: zero } }, /săptămână/);
  no({ all: { ...conf, clustered: zero } }, /toate meciurile/);
  no({ all: undefined }, /toate meciurile/);
  no({ production: { ...conf, failed_share: 0.06 } }, /verificabilă/);
  no({ production: undefined }, /verificabilă/);
  no({ production: { ...conf, per_match: zero } }, /producție/);
});

test('la w = 0 alegerea se reface; edge-ul scade cu (1−w)', () => {
  const personality = personalities['ai-analyst'];
  const matches = synthetic({ n: 200, period: 'confirm' });
  for (const m of matches) {
    const rec = m.bots['ai-analyst'];
    const c = buildCandidates({ probs: obj(rec.p), secondary: {}, odds: { '1x2': m.odds }, personality });
    rec.selection = selectPick(c, personality, { hasOdds: true }).pick?.selection ?? null;
  }
  assert.deepEqual(replayMatch(matches, 'ai-analyst', 'confirm'), { n: 200, same: 200, share: 1, skipped: 0 });

  const rec = matches[0].bots['ai-analyst'];
  const edge = (r, w) => buildCandidates({ probs: obj(productionProbs(r, r.market, w, personality)), secondary: {}, odds: { '1x2': ODDS }, personality })[0].model_prob - r.market[0];
  const whole = { ...rec, models_used: ['dixonColes', 'elo', 'poisson', 'predictcamp'] };
  near(edge(whole, 0.5), edge(whole, 0) * 0.5, 1e-9);
  near(edge(rec, 0.5), edge(rec, 0) * (0.35 / (0.35 + 0.85)), 1e-9); // doar DC prezent: partea lab crește

  const zero = pickEffect(matches, 'ai-analyst', 0, { iterations: 100 });
  const full = pickEffect(matches, 'ai-analyst', 0.95, { iterations: 100 });
  assert.equal(zero.bets + zero.no_bet, 200);
  assert.equal(zero.value, zero.priced.n);
  assert.ok(full.value < zero.value);
  near(zero.priced.roi, zero.priced.units / zero.priced.n, 1e-9);
  assert.ok(zero.same_as_live <= zero.bets);
  const broken = [{ ...matches[0], bots: { 'ai-analyst': { ...rec, final_pct: [90, 5, 5] } } }];
  assert.equal(pickEffect(broken, 'ai-analyst', 0, { iterations: 10 }).skipped, 1);
});

test('unități calculate de mână și calibrare', () => {
  const rec = { p: [0.7, 0.2, 0.1], pre_pct: [70, 20, 10], final_pct: [70, 20, 10], models_used: ['dixonColes'], context: {}, market: FAIR, odds: ODDS, goalsOdds: null, over25: null, btts: null };
  const m = (outcome, score) => ({ period: 'confirm', covered: true, outcome, score, market: FAIR, bots: { 'ai-analyst': rec } });
  const matches = [m('1', [1, 0]), m('2', [0, 1])];
  const e = pickEffect(matches, 'ai-analyst', 0, { iterations: 50 });
  assert.deepEqual([e.priced.n, e.priced.hits, e.priced.rate], [2, 1, 0.5]);
  near(e.priced.units, 0, 1e-9); // cota 2: +1 și −1
  const c = calibration(matches, 'ai-analyst', 0);
  assert.equal(c.n, 2);
  near(c.gap_pp, 20, 1e-9);
});

test('meciul mutat în altă perioadă iese și se numără; altfel startul e cel mai devreme', () => {
  const moved = (saved, api) => collect(seven({ kickoff: saved, computed: '2026-10-01T06:00:00Z', fetched: '2026-10-01T05:00:00Z' }), [result({ match_date: api })]);
  for (const [saved, api] of [
    ['2026-11-30T18:00:00Z', '2026-12-02T18:00:00Z'],
    ['2026-12-02T18:00:00Z', '2026-11-30T18:00:00Z'],
    ['2026-12-30T18:00:00Z', '2027-01-02T18:00:00Z'],
    ['2027-01-02T18:00:00Z', '2026-12-30T18:00:00Z'],
  ]) {
    const out = moved(saved, api);
    assert.deepEqual([out.matches.length, out.counts.moved_period, out.counts.missing_bot], [0, 1, undefined], `${saved} → ${api}`);
  }
  assert.equal(moved('2027-01-03T18:00:00Z', '2027-01-02T18:00:00Z').counts.out_of_period, 1);
  assert.equal(moved('2026-10-11T18:00:00Z', '2026-10-13T18:00:00Z').matches[0].day, '2026-10-11');
  assert.equal(moved('2026-10-13T18:00:00Z', '2026-10-11T18:00:00Z').matches[0].day, '2026-10-11');
});

test('alegerea vede doar perioada de alegere, confirmarea doar decembrie; ambele doar ligile acoperite', () => {
  const uncovered = (ms) => ms.map((m) => ({ ...m, covered: false }));
  const select = synthetic({ n: 2000, trueW: 1 });
  const dec = synthetic({ n: 600, trueW: 0, period: 'confirm' });
  const matches = [...select, ...dec, ...uncovered(synthetic({ n: 3000, trueW: 0 })), ...uncovered(synthetic({ n: 900, trueW: 1, period: 'confirm' }))];
  const choice = chooseLive(matches, 'ai-analyst', { iterations: 100 });
  assert.equal(choice.n, 2000);
  assert.ok(choice.w_star >= 0.85, `${choice.w_star}`);
  const c = confirm(matches, 'ai-analyst', 0.8, { iterations: 100 });
  assert.equal(c.n, 600);
  assert.ok(c.per_match.lo > 0 && c.clustered.lo > 0);
});

test('intervalul pe ligă × săptămână e mai lat când meciurile din grup merg împreună', () => {
  const rec = { p: [0.1, 0.1, 0.8] };
  const matches = Array.from({ length: 600 }, (_, i) => {
    const g = i % 12;
    return { period: 'confirm', covered: true, league_code: `L${g}`, week: 'W1', outcome: g < 7 ? '1' : '2', market: [0.8, 0.1, 0.1], bots: { 'ai-analyst': rec } };
  });
  const c = confirm(matches, 'ai-analyst', 0.6, { iterations: 2000 });
  assert.ok(c.clustered.hi - c.clustered.lo > 3 * (c.per_match.hi - c.per_match.lo));
});

test('ponderile din cod urmează decizia din raportul spec 010', () => {
  const report = JSON.parse(readFileSync(new URL('../specs/010-live-lab-weight/validation/live-weight.json', import.meta.url), 'utf8'));
  assert.equal(personalities['forma-zilei'].weights.lab, rawWeightNoMl(0.3, personalities['forma-zilei']));
  assert.deepEqual(report.personalities.map((p) => p.id).sort(), Object.keys(personalities).sort());
  for (const p of report.personalities) {
    assert.equal(personalities[p.id].weights.lab ?? 0, p.decision.change ? p.raw_new : p.raw_now, p.id);
    assert.equal(MEASURED_LAB[p.id], p.raw_now, p.id);
  }
});

test('forma-zilei: fără lab amestecul e neschimbat, iar partea live măsurată rămâne 1/11', () => {
  const { weights } = personalities['forma-zilei'];
  const { lab, ...without } = weights;
  const sources = { dixonColes: obj([0.5, 0.3, 0.2]), elo: obj([0.4, 0.3, 0.3]), poisson: obj([0.45, 0.25, 0.3]), predictcamp: obj([0.6, 0.2, 0.2]) };
  const a = blend(sources, weights), b = blend(sources, without);
  nearAll([a.home_win, a.draw, a.away_win], [b.home_win, b.draw, b.away_win], 1e-12);
  near(liveShareNoMl(personalities['forma-zilei']), 1 / 11);
});
