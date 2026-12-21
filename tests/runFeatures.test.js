import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { normalizeMatch, lineupTypeOf, granularNLine, parseRuns } from '../scripts/runFeatures.js';

const history = {
  steps: [
    { step: 'detail', status: 'ok', payload: { granular_source: 'predictcamp', sheet: { h2h: {}, own: {}, granular: Array.from({ length: 20 }, (_, i) => i), splits: { source: 'predictcamp', sample: { home: 10, away: 10 } } } } },
    { step: 'fotmob', status: 'ok', payload: { fotmob: { lineup_type: 'lastStarting11' } } },
    { step: 'news', status: 'ok', payload: {} },
  ],
  markets: [{ rows: [
    { selection: '1', prob_by_source: { own: 0.5, model: 0.5, market: 0.4 }, verdict: 'respins', odds: 2.1, odds_source: 'livescore', reason: 'EV -9%', prob_eval: 0.4 },
    { selection: 'Over 1.5', prob_by_source: {}, verdict: 'respins', odds: 1.2, odds_source: 'estimată', reason: 'doar granular brut 70% (n=20) — nu confirmă singur', prob_eval: null },
  ] }],
};
const match = { slug: 'x-vs-y-2026-12-21', league: 'LaLiga', run: 26, kickoff_at: '2026-12-21T20:00:00.000Z' };

test('normalizeMatch: forma din run-features-1-26.json, cu n=20 extras', () => {
  const r = normalizeMatch(match, history);
  assert.equal(r.slug, match.slug);
  assert.equal(r.granular_source, 'predictcamp');
  assert.deepEqual(r.steps, { detail: 'ok', fotmob: 'ok', news: 'ok' });
  assert.equal(r.sheet_has.h2h, true);
  assert.equal(r.sheet_has.lab, false);
  assert.equal(r.granular_n, 20);
  assert.equal(r.real_odds, 1);
  assert.deepEqual(r.src_keys.sort(), ['market', 'model', 'own']);
  assert.deepEqual(r.rows[0].slice(0, 4), ['1', ['own', 'model', 'market'], 'respins', 1]);
  assert.equal(r.granular_n_line, 20);
});

test('normalizeMatch: aceleași chei ca rândurile din fixture, plus lineup_type și granular_n_line', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/run-features-sample.json', import.meta.url), 'utf8'));
  const withSheet = fixture.find((x) => x.steps?.detail);
  const keys = Object.keys(normalizeMatch(match, history)).filter((k) => !['lineup_type', 'granular_n_line'].includes(k)).sort();
  assert.deepEqual(keys, Object.keys(withSheet).filter((k) => !['lineup_type', 'granular_n_line'].includes(k)).sort());
});

test('granular_n_line se ia din motivul întreg, nu din cel tăiat la 70 de caractere', () => {
  const long = { ...history, markets: [{ rows: [{ selection: 'Over 1.5', prob_by_source: {}, verdict: 'respins', odds: 1, reason: `${'x'.repeat(90)} granular brut 70% (n=14)`, prob_eval: null }] }] };
  assert.equal(normalizeMatch(match, long).granular_n_line, 14);
});

test('lineup_type: official / predicted / last_xi, altfel null', () => {
  assert.equal(normalizeMatch(match, history).lineup_type, 'last_xi');
  assert.equal(lineupTypeOf('confirmed'), 'official');
  assert.equal(lineupTypeOf('predicted'), 'predicted');
  assert.equal(lineupTypeOf('unknown'), null);
  assert.equal(lineupTypeOf(undefined), null);
});

test('granularNLine: „n=20” ⇒ 20, fără n ⇒ null', () => {
  assert.equal(granularNLine([[0, 0, 0, 0, 'granular 70% (n=20)']]), 20);
  assert.equal(granularNLine([[0, 0, 0, 0, 'EV -3%']]), null);
  assert.equal(granularNLine([[0, 0, 0, 0, 'H2H (n=30) fără granular']]), null);
});

test('parseRuns: interval și listă; valoare invalidă aruncă', () => {
  assert.deepEqual(parseRuns('1-3'), [1, 2, 3]);
  assert.deepEqual(parseRuns('3,5,26'), [3, 5, 26]);
  assert.throws(() => parseRuns('a'), /invalid/);
});

test('CLI: fără --runs ieșire 2 cu mesaj în română; --help ieșire 0', () => {
  const r = spawnSync(process.execPath, ['scripts/runFeatures.js'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Lipsește --runs/);
  assert.equal(spawnSync(process.execPath, ['scripts/runFeatures.js', '--help']).status, 0);
});
