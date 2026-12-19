import test from 'node:test';
import assert from 'node:assert/strict';
import { goalsContext, lineBias, poissonCdf, lineProbFromMean } from '../src/bot/goalsContext.js';

const sheet = ({ hs, hc, as, ac, venue = 2.6, mk = {}, n = 10 }) => ({
  venue_avg_goals: venue,
  home_at_home: { scored_per_match: hs, conceded_per_match: hc, sample_size: n },
  away_away: { scored_per_match: as, conceded_per_match: ac, sample_size: n },
  markets: mk,
});

test('poissonCdf: valori analitice (λ=1: P(0)=e^-1, P(≤1)=2e^-1)', () => {
  assert.ok(Math.abs(poissonCdf(0, 1) - Math.exp(-1)) < 1e-12);
  assert.ok(Math.abs(poissonCdf(1, 1) - 2 * Math.exp(-1)) < 1e-12);
  assert.ok(Math.abs(lineProbFromMean(1, 0.5, true) - (1 - Math.exp(-1))) < 1e-12);
});

test('goalsContext: Under 4.5 cu context care îl susține la toate sursele', () => {
  const r = goalsContext('Under 4.5', {
    granular_sheet: sheet({ hs: 1, hc: 0.7, as: 1.3, ac: 1.7, venue: 2.4, mk: { 'Under 4.5': { home_pct: 90, away_pct: 90, league_pct: 89 } } }),
    h2h: { last: ['2026-08 A 1-2 B', '2024-04 B 0-4 A', '2023-12 A 0-0 B', '2023-07 B 0-2 A'] },
  });
  assert.equal(r.verdict, 'supports');
  assert.equal(r.extreme, true);
  assert.ok(r.sources.length >= 6);
  assert.equal(r.against.length, 0);
});

test('goalsContext: Under 2.5 într-un context de goluri multe = contradicts, cu cifre', () => {
  const r = goalsContext('Under 2.5', {
    granular_sheet: sheet({ hs: 2.3, hc: 1.4, as: 1.8, ac: 1.9, venue: 3.1, mk: { 'Under 2.5': { home_pct: 30, away_pct: 40, league_pct: 45 } } }),
    h2h: { last: ['x A 3-2 B', 'x B 1-3 A', 'x A 2-2 B'] },
  });
  assert.equal(r.verdict, 'contradicts');
  assert.ok(r.against.length >= 3);
  assert.ok(r.against.some((t) => t.startsWith('forma pe teren')));
});

test('goalsContext: puține surse = thin; piețe care nu sunt de goluri pe meci = null', () => {
  assert.equal(goalsContext('Over 1.5', { granular_sheet: { markets: {} }, h2h: {} }).verdict, 'thin');
  assert.equal(goalsContext('1X', { granular_sheet: {} }), null);
  assert.equal(goalsContext('Under 2.5', null), null);
});

test('goalsContext: H2H sub 3 întâlniri nu e sursă; Peste 0.5 e linie extremă', () => {
  const r = goalsContext('Over 0.5', { granular_sheet: sheet({ hs: 1.5, hc: 1, as: 1.2, ac: 1.1, mk: { 'Over 0.5': { home_pct: 100, away_pct: 90, league_pct: 93 } } }), h2h: { last: ['x A 1-0 B', 'x B 2-0 A'] } });
  assert.equal(r.extreme, true);
  assert.ok(!r.sources.some((s) => s.name === 'H2H'));
});

test('lineBias: lista aplecată spre Sub 4.5 / Peste 0.5 e semnalată', () => {
  assert.equal(lineBias(['Under 4.5', 'Under 4.5', 'Over 0.5', '1X']).biased, true);
  assert.equal(lineBias(['Under 4.5', 'Under 4.5', 'Over 0.5', '1X']).extreme_share, 100);
  assert.equal(lineBias(['Under 2.5', 'Over 2.5', 'Over 1.5']).biased, false);
  assert.equal(lineBias(['1X', '2']).biased, false);
});

import { tightestLines } from '../src/bot/goalsContext.js';

test('tightestLines: Sub 2.5 e linia strânsă dacă toate sursele o susțin; Sub 4.5 nu e singura', () => {
  const mk = {};
  for (const l of [0.5, 1.5, 2.5, 3.5, 4.5]) {
    mk[`Under ${l}`] = { home_pct: l >= 2.5 ? 85 : 20, away_pct: l >= 2.5 ? 80 : 25, league_pct: l >= 2.5 ? 82 : 30 };
    mk[`Over ${l}`] = { home_pct: l <= 1.5 ? 88 : 20, away_pct: l <= 1.5 ? 90 : 22, league_pct: l <= 1.5 ? 85 : 25 };
  }
  const d = { granular_sheet: { venue_avg_goals: 1.4, home_at_home: { scored_per_match: 0.8, conceded_per_match: 0.6, sample_size: 10 }, away_away: { scored_per_match: 0.7, conceded_per_match: 0.9, sample_size: 10 }, markets: mk }, h2h: { last: ['x A 1-0 B', 'x B 0-1 A', 'x A 1-1 B'] } };
  const t = tightestLines(d);
  assert.equal(t.under.line, 2.5);
  // așteptarea 1.5 goluri face Peste 1.5 doar ≈44%: contextul susține Peste 0.5, nu 1.5
  assert.equal(t.over.line, 0.5);
});
