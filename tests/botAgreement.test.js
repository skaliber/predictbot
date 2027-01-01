import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  prepare, hypothesisProbs, controlProbs, chooseParam, betsVariant, reconstructionCheck, agreementCalibration, pickCalibration,
  decideAgreement, buildAgreementReport, MIN_CONFIRM, MIN_BETS,
} from '../src/bot/botAgreement.js';
import { BOTS, slimPrediction } from '../src/bot/liveWeight.js';
import { runBot } from '../src/bot/botLogic.js';
import { makeRng } from '../src/models/monteCarlo.js';
import { predictElo } from '../src/models/elo.js';
import { devig } from '../src/betting/odds.js';

const near = (a, b, tol = 1e-12) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);
const unit = (p) => p.map((x) => x / p.reduce((s, y) => s + y, 0));

/** Boți sintetici doar cu Elo: direcția și șansele lor vin din diferența de rating. */
const eloBots = (home, away, extra = {}) => Object.fromEntries(BOTS.map((id) => [id, {
  // matematicianul n-are Elo în ponderi: primește λ
  params: { elo: { home, away }, dc: id === 'matematicianul' ? { lh: home > away ? 2.4 : 0.7, la: home > away ? 0.7 : 2.4, rho: -0.03 } : null, poisson: null },
  context: {}, p: unit([0.5, 0.25, 0.25]), selection: null, over25: null, btts: null, pre_pct: [50, 25, 25], final_pct: [50, 25, 25], ...extra,
}]));

const draw = (rng, p) => { const u = rng(); return u < p[0] ? '1' : u < p[0] + p[1] ? 'X' : '2'; };
const scoreOf = (o) => (o === '1' ? [1, 0] : o === 'X' ? [0, 0] : [0, 1]);

/**
 * `info`: adevărul urmează boții (preț plat), iar boții salvați îl urmează și ei. `noise`: prețul e adevărul, boții sunt aleatori.
 * `sharp`: adevărul e prețul ascuțit (favoriți subevaluați), iar boții merg pe favorit fără informație proprie.
 */
function synthetic(kind, { n, period, seed }) {
  const rng = makeRng(seed);
  return Array.from({ length: n }, (_, i) => {
    let market, truth, ratings, saved;
    if (kind === 'info') {
      const home = rng() < 0.5;
      market = [0.4, 0.2, 0.4];
      truth = home ? [0.88, 0.07, 0.05] : [0.05, 0.07, 0.88];
      ratings = home ? [2000, 1400] : [1400, 2000];
      saved = truth;
    } else {
      const a = 0.15 + rng() * 0.6;
      market = [a, 0.2, 0.8 - a];
      const fav = market[0] > market[2];
      truth = kind === 'sharp' ? unit(market.map((q) => q ** 1.8)) : market;
      const pick = kind === 'sharp' ? fav : rng() < 0.5;
      ratings = pick ? [2000, 1400] : [1400, 2000];
      saved = pick ? [0.7, 0.2, 0.1] : [0.1, 0.2, 0.7];
    }
    const outcome = draw(rng, truth);
    return {
      period, outcome, score: scoreOf(outcome), market, covered: true, goal_model: false,
      league_code: `L${i % 10}`, week: `W${i % 12}`, bots: eloBots(...ratings, { p: saved, market }),
    };
  });
}

const both = (kind, n = 800) => [...synthetic(kind, { n, period: 'select', seed: 1 }), ...synthetic(kind, { n, period: 'confirm', seed: 2 })];
const OK = { ok: true };
const decide = (matches, over = {}) => {
  const r = buildAgreementReport(matches, {}, { iterations: 200 });
  return { r, d: decideAgreement({ hypotheses: r.hypotheses, n_confirm: r.n_confirm, reconstruction: OK, ...over }) };
};

test('ipotezele și controalele: valori analitice', () => {
  const m = { market: [0.5, 0.3, 0.2], agree: { blind: { mean: [0.7, 0.2, 0.1], counts: { 1: 7, X: 0, 2: 0 }, of: 7 } } };
  hypothesisProbs(m, 'M', 0.5).forEach((x, i) => near(x, [0.6, 0.25, 0.15][i]));
  const a = unit([0.5 * Math.exp(0.5), 0.3 * Math.exp(-0.3), 0.2 * Math.exp(-0.2)]);
  hypothesisProbs(m, 'A', 1).forEach((x, i) => near(x, a[i]));
  controlProbs(m, 'A', 1).forEach((x, i) => near(x, a[i])); // toți pe favoritul prețului = controlul
  controlProbs(m, 'M', 2).forEach((x, i) => near(x, unit([0.25, 0.09, 0.04])[i]));
  controlProbs(m, 'M', 1).forEach((x, i) => near(x, m.market[i]));
});

test('egalități: β și w cel mai mic, γ cel mai apropiat de 1', () => {
  // Boți identici cu prețul și preț uniform: toți parametrii dau aceeași pierdere.
  const third = [1 / 3, 1 / 3, 1 / 3];
  const rows = [{ period: 'select', outcome: '1', market: third, agree: { blind: { mean: third, counts: { 1: 0, X: 0, 2: 0 }, of: 7 } } }];
  assert.equal(chooseParam(rows, 'M').param, 0);
  assert.equal(chooseParam(rows, 'M', { control: true }).param, 1);
});

test('fără 7 variante oarbe meciul iese și se numără', () => {
  const [a, b] = synthetic('info', { n: 2, period: 'select', seed: 1 });
  b.bots.istoricul = { ...b.bots.istoricul, params: { dc: null, poisson: null, elo: null } };
  const { rows, excluded } = prepare([a, b]);
  assert.deepEqual([rows.length, excluded], [1, 1]);
});

test('boți cu informație reală: trece, cu direcția corectă', () => {
  const matches = both('info');
  const { r, d } = decide(matches);
  assert.equal(d.change, true, d.reason);
  assert.ok(d.param > 0);
  assert.ok(r.hypotheses[d.hypothesis].confirm.blind.mean < 0);
  const { rows } = prepare(matches);
  const m = rows.find((x) => x.agree.blind.direction === '2');
  assert.ok(hypothesisProbs(m, d.hypothesis, d.param)[2] > m.market[2]);
  assert.ok(r.hypotheses.M.confirm.bets.n >= 0);
});

test('boți = zgomot: nicio schimbare', () => {
  const { d } = decide(both('noise'));
  assert.equal(d.change, false);
  assert.equal(d.hypothesis, null);
});

test('favoriți subevaluați fără informație în boți: controlul blochează ipoteza A', () => {
  const { r, d } = decide(both('sharp'));
  assert.ok(r.hypotheses.A.variants.blind.param > 0);
  assert.ok(r.hypotheses.A.confirm.blind.per_match.hi < 0); // fără control ar fi trecut
  assert.equal(d.checks.A.control, false);
  assert.equal(d.checks.M.control, false);
  assert.equal(d.change, false);
});

test('fiecare condiție din FR-024 blochează singură; ambele trec → câștigul mai mare pe alegere', () => {
  const good = { per_match: { hi: -0.01 }, clustered: { hi: -0.01 }, n: MIN_BETS };
  const hyp = (diff, param) => ({ variants: { blind: { param, select_diff: diff } }, confirm: { blind: good, saved: good, bets: good, control: good } });
  const base = () => ({ hypotheses: { M: hyp(-0.01, 0.2), A: hyp(-0.02, 0.4) }, n_confirm: MIN_CONFIRM, reconstruction: OK });
  const d = decideAgreement(base());
  assert.deepEqual([d.change, d.hypothesis, d.param], [true, 'A', 0.4]);
  const only = () => { const x = base(); delete x.hypotheses.A; return x; };
  assert.equal(decideAgreement(only()).hypothesis, 'M');
  const breakers = [
    (x) => { x.hypotheses.M.variants.blind.param = 0; },
    (x) => { x.hypotheses.M.variants.blind.select_diff = null; },
    ...['blind', 'saved', 'bets', 'control'].flatMap((k) => ['per_match', 'clustered'].map((c) => (x) => {
      x.hypotheses.M.confirm[k] = { ...good, [c]: { hi: 0 } };
    })),
    (x) => { x.hypotheses.M.confirm.bets = { ...good, n: MIN_BETS - 1 }; },
    (x) => { delete x.hypotheses.M.confirm.saved; },
    (x) => { x.n_confirm = MIN_CONFIRM - 1; },
    (x) => { x.reconstruction = { ok: false }; },
    (x) => { delete x.reconstruction; },
  ];
  for (const breaker of breakers) {
    const x = only();
    breaker(x);
    assert.equal(decideAgreement(x).change, false, String(breaker));
  }
  assert.equal(decideAgreement().change, false);
});

test('varianta /bets: doar liniile cu min(motor, preț) ≥ 80%, log loss binar', () => {
  const m = {
    period: 'confirm', outcome: '1', market: [0.7, 0.2, 0.1], league_code: 'L', week: 'W',
    bots: { 'ai-analyst': { p: [0.82, 0.12, 0.06] } }, agree: { blind: { mean: [1, 0, 0], counts: { 1: 7, X: 0, 2: 0 }, of: 7 } },
  };
  const out = betsVariant([m], 'M', 1, { iterations: 10 });
  // 1X: min(0.94, 0.9) = 0.9; 12: min(0.88, 0.8) = 0.8. Cu p = [1,0,0]: 0.94 și 0.88, ambele reușite.
  assert.deepEqual([out.n, out.lines], [1, 2]);
  near(out.mean, (Math.log(0.9 / 0.94) + Math.log(0.8 / 0.88)) / 2);
});

/* ---------- reconstituirea, pe predicții reale ---------- */

const bundle = JSON.parse(readFileSync(new URL('./fixtures/match-bundle.json', import.meta.url), 'utf8'));
const ODDS = [1.3, 5.5, 9];

function record(bot, { i = 0, day = '2026-10-10' } = {}) {
  const match = { home_team: `A${i}`, away_team: `B${i}`, league_name: 'Liga Test', league_code: 'LT', match_date: `${day}T18:00:00Z` };
  const raw = runBot({ ...bundle, slug: `m-${i}`, market_odds: { '1x2': ODDS }, market_odds_meta: { fetched_at: `${day}T05:00:00Z` } }, { personalityId: bot, match });
  return { ...raw, computed_at: `${day}T06:00:00Z` };
}

const realMatch = () => {
  const bots = Object.fromEntries(BOTS.map((id) => [id, slimPrediction(record(id))]));
  return { period: 'select', outcome: '1', score: [2, 0], market: devig(ODDS).fair_probabilities, bots };
};

test('reconstituirea: predicțiile reale se redau; un Elo greșit se vede', () => {
  const ok = reconstructionCheck([realMatch()]);
  assert.equal(ok.ok, true, JSON.stringify(ok.bots));
  const bad = realMatch();
  bad.bots['forma-zilei'].params = { ...bad.bots['forma-zilei'].params, elo: { home: 1388, away: 1633 } };
  assert.notDeepEqual(predictElo({ ratingHome: 1388, ratingAway: 1633 }), predictElo({ ratingHome: 1633, ratingAway: 1388 }));
  const r = reconstructionCheck([bad]);
  assert.equal(r.ok, false);
  assert.equal(r.bots['forma-zilei'].blend_failed, 1);
  assert.equal(r.bots['ai-analyst'].failed, 0);
});

test('calibrarea pe acord și pe pick-uri', () => {
  const { rows } = prepare(synthetic('info', { n: 50, period: 'select', seed: 3 }));
  const classes = agreementCalibration(rows, 'select', 'blind', { iterations: 20 });
  assert.equal(classes.reduce((s, c) => s + c.n, 0), 50);
  assert.equal(classes.find((c) => c.class === '7').n, 50);
  const m = { period: 'select', score: [2, 0], bots: eloBots(1500, 1500, { p: [0.6, 0.2, 0.2], selection: '1' }) };
  const picks = pickCalibration([m], 'select');
  assert.deepEqual(picks.classes.map((c) => [c.bots, c.n, c.hits, c.confidence]), [[7, 1, 1, 0.6]]);
});

/* ---------- script ---------- */

const SCRIPT = fileURLToPath(new URL('../scripts/botAgreement.js', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'bot-agreement-'));
after(() => rmSync(root, { recursive: true, force: true }));

test('script cap-coadă: predicții neschimbate, fără valori stricate, refuză directorul predicțiilor', () => {
  const predictions = join(root, 'predictions');
  const work = join(root, 'work');
  const out = join(root, 'out');
  mkdirSync(predictions);
  mkdirSync(work);
  const days = ['2026-10-10', '2026-10-11', '2026-12-05', '2026-12-06'];
  const lines = days.flatMap((day, i) => BOTS.map((bot) => JSON.stringify(record(bot, { i, day }))));
  writeFileSync(join(predictions, 'a.jsonl'), `${lines.join('\n')}\nnu e json\n`);
  writeFileSync(join(work, 'results.json'), JSON.stringify({
    rows: days.map((day, i) => ({
      slug: `m-${i}`, home_team: `A${i}`, away_team: `B${i}`, league_name: 'Liga Test', league_code: 'LT', match_date: `${day}T18:00:00Z`,
      status: 'FINISHED', match_duration: 'REGULAR', score_home: i, score_away: 1, score_pen_home: null,
    })),
    lab_leagues: { leagues: [] },
  }));
  const snapshot = () => readdirSync(predictions).map((f) => [f, readFileSync(join(predictions, f), 'base64')]);
  const args = (o) => [SCRIPT, 'report', `--predictions=${predictions}`, `--work=${work}`, `--out=${o}`, '--iterations=50'];
  const before = snapshot();

  const stdout = JSON.parse(execFileSync(process.execPath, args(out), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  assert.deepEqual([stdout.matches, stdout.confirm, stdout.decision.change], [4, 2, false]);
  const report = JSON.parse(readFileSync(join(out, 'bot-agreement.json'), 'utf8'));
  assert.equal(report.counts.bad_lines, 1);
  assert.equal(report.reconstruction.ok, true);
  const md = readFileSync(join(out, 'bot-agreement.md'), 'utf8');
  assert.ok(md.includes(stdout.decision.reason));
  assert.doesNotMatch(md, /NaN|undefined|\bnull\b|Infinity/);

  const run = spawnSync(process.execPath, args(join(predictions, 'sub')), { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /directorul predicțiilor/);
  assert.equal(existsSync(join(predictions, 'sub')), false);
  assert.deepEqual(snapshot(), before);
});
