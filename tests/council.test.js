import test from 'node:test';
import assert from 'node:assert/strict';
import { stripOdds, councilDossier, asProb, mergeCouncil, councilPicks, mergePicks } from '../src/bot/council.js';

test('stripOdds: scoate orice cheie de cotă / piață, la orice adâncime', () => {
  const s = stripOdds({ a: 1, odds_1x2: [2, 3, 4], favourite: { odds: 1.2 }, x: [{ market_odds: 1, keep: 2 }] });
  assert.deepEqual(s, { a: 1, x: [{ keep: 2 }] });
});

test('councilDossier: fără cote, cu liniile granular pe ambele echipe și presa', () => {
  const d = {
    match: { home: 'A', away: 'B', league: 'L', kickoff: 'k' },
    favourite: { side: '1', prob: 0.7, odds: 1.4 },
    form: { home: 'W1-0', away: 'L0-1' },
    granular_sheet: { markets: { 'Over 1.5': { freq_pct: 80.04, n: 20, calibrated: true, one_sided: false }, 'Over 2.5': { freq_pct: 60, one_sided: true } } },
  };
  const e = { found: true, odds_1x2: [1.4, 4, 7], news_summary: 'x', absences: [{ team: 'home', player: 'P', status: 'out', key: true }] };
  const out = councilDossier(d, e);
  assert.equal(JSON.stringify(out).includes('1.4'), false);
  assert.deepEqual(Object.keys(out.granular_lines), ['Over 1.5']);
  assert.equal(out.granular_lines['Over 1.5'].pct, 80);
  assert.deepEqual(out.press.absences, ['home: P out (cheie)']);
  assert.equal(councilDossier({ error: 'x' }), null);
});

test('asProb: fracție sau procent, restul null', () => {
  assert.equal(asProb(0.8), 0.8);
  assert.equal(asProb(80), 0.8);
  assert.equal(asProb('x'), null);
  assert.equal(asProb(0), null);
  assert.equal(asProb(150), null);
});

test('mergeCouncil: rămâne ce susțin ≥2 membri, șansa e mediana, un vot pe membru', () => {
  const rounds = [
    { member: 'c1', picks: [{ slug: 's', selection: '1X', prob: 0.84, argument: 'formă' }, { slug: 's', selection: 'Over 2.5', prob: 0.6 }] },
    { member: 'c2', picks: [{ slug: 's', selection: '1X', prob: 80 }, { slug: 's', selection: '1X', prob: 0.99 }] },
    { member: 'c3', picks: [{ slug: 's', selection: '1X', prob: 0.9 }] },
    { member: 'c3', picks: [{ slug: 's', selection: 'Over 2.5', prob: 0.7 }] },
  ];
  const m = mergeCouncil(rounds);
  assert.equal(m.length, 1);
  assert.equal(m[0].selection, '1X');
  assert.equal(m[0].support, 3);
  assert.equal(m[0].prob, 0.84);
  assert.deepEqual(m[0].arguments, ['c1: formă']);
});

test('councilPicks: cota abia la final — casa, apoi dutching, altfel 0', () => {
  const merged = [
    { slug: 'a', selection: '1X', prob: 0.85, support: 2, members: ['c1', 'c2'], arguments: [] },
    { slug: 'b', selection: 'X2', prob: 0.82, support: 2, members: ['c1', 'c3'], arguments: [] },
    { slug: 'c', selection: 'Over 1.5', prob: 0.8, support: 3, members: ['c1', 'c2', 'c3'], arguments: [] },
  ];
  const p = councilPicks(merged, { books: { a: { '1X': 1.25 } }, market1x2: { b: [4, 4, 2] } });
  assert.equal(p[0].odds, 1.25);
  assert.equal(p[0].odds_source, 'bookmaker');
  assert.equal(p[1].odds, 1.33);
  assert.equal(p[1].odds_source, 'dutching_1x2');
  assert.equal(p[2].odds, 0);
  assert.equal(p[2].role, 'council');
});

test('mergePicks: fără dubluri, marchează acordul și păstrează selectorul', () => {
  const existing = [{ slug: 'a', selection: 'Under 4.5', prob: 0.85, odds: 1.12, role: 'safe' }, { slug: 'a', selection: '1X', prob: 0.8, odds: 0, role: 'safe' }];
  const council = [{ slug: 'a', selection: '1X', prob: 0.85, odds: 1.25, odds_source: 'bookmaker', role: 'council', council_support: 3 },
    { slug: 'b', selection: '2', prob: 0.8, odds: 1.3, role: 'council', council_support: 2 }];
  const out = mergePicks(existing, council);
  assert.equal(out.length, 3);
  assert.equal(out[1].role, 'safe+council');
  assert.equal(out[1].odds, 1.25);
  assert.equal(out[2].slug, 'b');
  // re-rularea nu dublează
  assert.equal(mergePicks(out, council).length, 3);
});

import { teamSlug, teamEvolution, botsSummary } from '../src/bot/council.js';

test('teamSlug: diacritice și semne scoase', () => {
  assert.equal(teamSlug('Málaga CF'), 'malaga-cf');
  assert.equal(teamSlug('Borussia Mönchengladbach'), 'borussia-monchengladbach');
  assert.equal(teamSlug('Brighton & Hove Albion'), 'brighton-and-hove-albion');
});

test('teamEvolution: zile de pauză, meciuri în 14 zile, ultimul meci înainte de start', () => {
  const stats = {
    results: { w: 1, d: 2, l: 7, matches: 10 },
    btts: { yes: 7, matches: 10 },
    over_under: { all: { lines: [{ line: 2.5, over: 5, under: 5 }] } },
    trend: [{ for: 1, against: 1 }, { for: 0, against: 4 }],
    matches: [
      { status: 'FINISHED', match_date: '2026-12-07T20:00:00Z', slug: 'laliga-sevilla-vs-malaga-2026-12-07', home_name: 'Sevilla', away_name: 'Málaga' },
      { status: 'FINISHED', match_date: '2026-12-03T20:00:00Z', slug: 'copa-del-rey-coria-vs-malaga-2026-12-03', home_name: 'Coria', away_name: 'Málaga' },
      { status: 'FINISHED', match_date: '2026-11-20T20:00:00Z', slug: 'x', home_name: 'A', away_name: 'B' },
      { status: 'SCHEDULED', match_date: '2026-12-15T20:00:00Z', slug: 'y' },
    ],
  };
  const t = teamEvolution({ team: { form: { last10: 'LWLLLLDLDL' } }, trends: { groups: [{ lines: [{ text: 'BTTS 8/10' }] }] }, stats }, '2026-12-12T17:30:00Z');
  assert.equal(t.fatigue.rest_days, 4.9);
  assert.equal(t.fatigue.matches_last_14d, 2);
  assert.equal(t.fatigue.last_match.date, '2026-12-07');
  assert.equal(t.last10.btts, '7/10');
  assert.deepEqual(t.last10.over, { 2.5: '5/10' });
  assert.deepEqual(t.trends, ['BTTS 8/10']);
  assert.equal(teamEvolution({}), null);
});

test('botsSummary: numără predicțiile pe rezultat', () => {
  const s = botsSummary({ bots: [{ prediction: '2', confidence: 70 }, { prediction: '2', confidence: 60 }, { prediction: 'X', confidence: 40, market: '1x2' }] });
  assert.deepEqual(s, { '1x2:2': { bots: 2, avg_confidence: 65 }, '1x2:X': { bots: 1, avg_confidence: 40 } });
  assert.equal(botsSummary({ bots: [] }), null);
});
