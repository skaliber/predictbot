import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BOTS, confirm } from '../src/bot/liveWeight.js';
import { buildLiveReport } from '../scripts/calibrateLiveWeight.js';
import { makeRng } from '../src/models/monteCarlo.js';
import { devig } from '../src/betting/odds.js';

const SCRIPT = fileURLToPath(new URL('../scripts/calibrateLiveWeight.js', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'live-weight-'));
after(() => rmSync(root, { recursive: true, force: true }));

const predictions = join(root, 'predictions');
const work = join(root, 'work');
const out = join(root, 'out');
mkdirSync(predictions);
mkdirSync(work);

const ODDS = [2, 3.4, 4];
const FAIR = devig(ODDS).fair_probabilities;
const P = [0.5, 0.3, 0.2];

function raw(bot, i, day) {
  const pcts = { home_win_pct: 50, draw_pct: 30, away_win_pct: 20 };
  return {
    slug: `m-${i}`, bot: { id: bot },
    match: { home_team: `A${i}`, away_team: `B${i}`, league_name: 'Liga Test', league_code: 'LT', match_date: `${day}T18:00:00Z` },
    candidates: ['1', 'X', '2'].map((selection, k) => ({ market: '1x2', selection, model_prob: P[k], book_odds: ODDS[k], market_fair_prob: FAIR[k] })),
    probabilities: pcts, pre_adjustment: pcts, models_used: ['dixonColes'], model_weights: { dixonColes: 1 },
    models_detail: { dixon_coles: { data_sufficiency: { lambdaSource: 'goal_model' } } },
    odds_source: 'predictcamp_market_odds', odds_meta: { fetched_at: `${day}T05:00:00Z` },
    computed_at: `${day}T06:00:00Z`, selection: '1', market: '1x2', reasoning: { bullets: [] },
  };
}

const days = Array.from({ length: 36 }, (_, i) => `2026-${i < 24 ? '10' : '12'}-${String((i % 24) + 1).padStart(2, '0')}`);
const lines = days.flatMap((day, i) => BOTS.map((bot) => JSON.stringify(raw(bot, i, day))));
writeFileSync(join(predictions, 'a.jsonl'), `${lines.slice(0, 100).join('\n')}\nnu e json\n`);
writeFileSync(join(predictions, 'b.jsonl'), `${lines.slice(100).join('\n')}\n{"taiat\n`);
writeFileSync(join(work, 'results.json'), JSON.stringify({
  fetched_at: '2027-01-01T00:00:00Z',
  rows: days.map((day, i) => ({
    slug: `m-${i}`, home_team: `A${i}`, away_team: `B${i}`, league_name: 'Liga Test', league_code: 'LT', match_date: `${day}T18:00:00Z`,
    status: 'FINISHED', match_duration: 'REGULAR', score_home: i % 3, score_away: 1, score_pen_home: null, score_pen_away: null,
  })),
  lab_leagues: { leagues: [{ league_id: 1, name: 'Liga Test', models_shown: 3 }] },
}));

const snapshot = () => readdirSync(predictions).sort().map((f) => [f, readFileSync(join(predictions, f), 'base64')]);
const args = (o) => [SCRIPT, 'report', `--predictions=${predictions}`, `--work=${work}`, `--out=${o}`, '--iterations=50'];

test('raport cap-coadă: predicțiile rămân identice, toate deciziile „rămâne”, fără valori stricate', () => {
  const before = snapshot();
  const stdout = JSON.parse(execFileSync(process.execPath, args(out), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  assert.deepEqual(snapshot(), before);
  assert.equal(stdout.matches, 36);
  assert.deepEqual(stdout.decisions.map((d) => d.id), [...BOTS]);
  assert.ok(stdout.decisions.every((d) => d.change === false));

  const report = JSON.parse(readFileSync(join(out, 'live-weight.json'), 'utf8'));
  assert.equal(report.counts.bad_lines, 2);
  assert.equal(report.counts.rows, 36 * BOTS.length);
  assert.deepEqual([report.data.select.all, report.data.confirm.all], [24, 12]);
  assert.equal(report.checksum.files, 2);
  assert.ok(report.personalities.every((p) => p.raw_new === null && p.replay.confirm.n + p.replay.confirm.skipped === 12));

  const md = readFileSync(join(out, 'live-weight.md'), 'utf8');
  for (const d of stdout.decisions) assert.ok(md.includes(d.reason), d.reason);
  assert.match(md, /goal_model în alegere, sub 200/);
  assert.match(md, /linii care nu se pot citi \| 2 \|/);
  assert.doesNotMatch(md, /NaN|undefined|\bnull\b|Infinity/);
});

test('refuză scrierea în directorul predicțiilor', () => {
  const before = snapshot();
  for (const argv of [args(predictions), args(join(predictions, 'sub', 'dir')), [...args(out).filter((a) => !a.startsWith('--work')), `--work=${predictions}`]]) {
    const run = spawnSync(process.execPath, argv, { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /directorul predicțiilor/);
  }
  assert.equal(existsSync(join(predictions, 'sub')), false);
  assert.deepEqual(snapshot(), before);
});

/** Meciuri sintetice: rezultatul e tras din (1−trueW)·bot + trueW·piață. */
function synthetic({ n, trueW, period, goal = false, covered = true, seed }) {
  const rng = makeRng(seed);
  return Array.from({ length: n }, (_, i) => {
    const h = 0.2 + rng() * 0.5;
    const p = [h, 0.25, 0.75 - h];
    const a = 0.2 + rng() * 0.5;
    const market = [a, 0.25, 0.75 - a];
    const truth = p.map((x, k) => (1 - trueW) * x + trueW * market[k]);
    const u = rng();
    const outcome = u < truth[0] ? '1' : u < truth[0] + truth[1] ? 'X' : '2';
    const pcts = p.map((x) => x * 100);
    const rec = { p, pre_pct: pcts, final_pct: pcts, models_used: ['dixonColes'], context: {}, market, odds: market.map((x) => 0.95 / x), selection: null, over25: null, btts: null, goalsOdds: null };
    return {
      period, covered, goal_model: goal, outcome, score: outcome === '1' ? [1, 0] : outcome === 'X' ? [0, 0] : [0, 1],
      league: `L${i % 10}`, league_code: `L${i % 10}`, week: `W${i % 12}`, market, odds: rec.odds,
      bots: Object.fromEntries(BOTS.map((b) => [b, rec])),
    };
  });
}

test('decizia folosește confirmarea la w_a plafonat: principal, toate meciurile, producție', () => {
  const matches = [
    ...synthetic({ n: 2000, trueW: 1, period: 'select', seed: 1 }),
    ...synthetic({ n: 1500, trueW: 0.6, period: 'select', goal: true, seed: 2 }),
    ...synthetic({ n: 1500, trueW: 1, period: 'confirm', goal: true, seed: 3 }),
    ...synthetic({ n: 400, trueW: 0.8, period: 'confirm', covered: false, seed: 4 }),
  ];
  const report = buildLiveReport(matches, {}, { iterations: 200 });
  const changed = report.personalities.filter((p) => p.decision.change);
  assert.ok(changed.length > 0);
  assert.ok(changed.some((p) => p.choice.w_star !== p.choice.w_applied));
  for (const p of changed) {
    const direct = (extra) => confirm(matches, p.id, p.choice.w_applied, { iterations: 200, ...extra });
    assert.deepEqual(p.main, direct({}));
    assert.deepEqual(p.all, direct({ population: 'all' }));
    assert.deepEqual(p.production, direct({ variant: 'production' }));
  }
});
