import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Același fișier rulează în pagină; fără `document` întoarce parserul pur.
const P = vm.runInThisContext(readFileSync(new URL('../.claude/skills/bets/fotmob-extract.js', import.meta.url), 'utf8'));

/** Un rând de statistică, în forma din __NEXT_DATA__ (verificată pe Betis–Como, 10 dec 2026). */
const row = (key, h, a, title = key) => ({ title, key, stats: [h, a], rawStats: [{ value: h }, { value: a }], format: 'integer', type: 'text' });
const titleRow = (key) => ({ title: key, key, stats: [null, null], rawStats: [null, null], type: 'title' });
const period = (corners, yellows) => ({
  stats: [
    { title: 'Top stats', key: 'top_stats', stats: [row('BallPossesion', 44, 56), row('corners', ...corners), row('yellow_cards', ...yellows)] },
    { title: 'Discipline', key: 'discipline', stats: [titleRow('discipline'), row('yellow_cards', ...yellows), row('red_cards', 0, 0), row('fouls', 14, 19)] },
  ],
  teamColors: {},
});

/** pageProps sintetic: perioada întâi (1–1) apare ÎNAINTEA perioadei întregi (6–5). */
const pageProps = (periods, { finished = true, lineup = {} } = {}) => ({
  general: { matchId: 6106301, leagueName: 'Champions League', started: finished, finished, homeTeam: { name: 'Real Betis' }, awayTeam: { name: 'Como' } },
  content: { stats: periods === undefined ? null : { Periods: periods }, lineup, matchFacts: {} },
});

test('matchStats: citește doar perioada „All", chiar dacă prima repriză e prima în obiect', () => {
  const pp = pageProps({ FirstHalf: period([1, 1], [1, 1]), All: period([6, 5], [4, 3]), SecondHalf: period([5, 4], [3, 2]) });
  const { stats, format_warning } = P.matchStats(pp);
  assert.equal(format_warning, null);
  assert.equal(stats.period, 'All');
  assert.deepEqual(stats.corners, [6, 5]);
  assert.deepEqual(stats.yellow_cards, [4, 3]);
  assert.deepEqual(stats.red_cards, [0, 0]);
  assert.deepEqual(stats.fouls, [14, 19]);
  assert.equal(stats.total_shots, null, 'cheie lipsă → null, nu 0');
});

test('matchStats: fără „All" → null + format_warning; nu cade pe prima repriză', () => {
  const r = P.matchStats(pageProps({ FirstHalf: period([1, 1], [1, 1]), SecondHalf: period([5, 4], [3, 2]) }));
  assert.equal(r.stats, null);
  assert.match(r.format_warning, /'All' lipsește.*FirstHalf/);
  const none = P.matchStats(pageProps(undefined));
  assert.equal(none.stats, null);
  assert.match(none.format_warning, /Periods lipsește/);
});

test('matchStats: „All" fără cornere/cartonașe → null + format_warning cu cheile găsite', () => {
  const r = P.matchStats(pageProps({ All: { stats: [{ key: 'top_stats', stats: [row('BallPossesion', 50, 50)] }] } }));
  assert.equal(r.stats, null);
  assert.match(r.format_warning, /BallPossesion/);
});

test('matchStats: valoare text („361 (85%)") și rawStats lipsă', () => {
  const s = { key: 'corners', stats: ['7', '3'], type: 'text' };
  const r = P.matchStats(pageProps({ All: { stats: [{ key: 'top_stats', stats: [s] }] } }));
  assert.deepEqual(r.stats.corners, [7, 3]);
});

const starter = (name, pos, performance) => ({ name, usualPlayingPositionId: pos, marketValue: 1e6, ...(performance ? { performance } : {}) });

test('team: fără rating/goluri de sezon → null (nu 0) și format_warning', () => {
  const lineup = { lineupType: 'predicted', source: 'enetpulse',
    homeTeam: { name: 'Sevilla', formation: '4-3-3', starters: [starter('A', 0), starter('B', 3), starter('C', 3)] },
    awayTeam: { name: 'Elche', formation: '4-4-2', starters: [starter('D', 0), starter('E', 3)] } };
  const r = P.extract(pageProps(undefined, { finished: false, lineup }), 'https://x/m#1');
  assert.equal(r.home.starters[1].goals, null);
  assert.equal(r.home.starters[1].rating, null);
  assert.equal(r.home.by_line.att.goals, null, 'suma pe necunoscute rămâne necunoscută');
  assert.equal(r.home.avg_rating, null);
  assert.match(r.format_warning, /rating de sezon lipsă la toți cei 5 titulari/);
  assert.equal(r.match_stats, null, 'meci nejucat: fără statistici, fără avertisment pe ele');
  assert.doesNotMatch(r.format_warning, /statistici/);
});

test('team: ratingurile de sezon, când există, se citesc; goluri 0 reale rămân 0', () => {
  const lineup = { lineupType: 'standard', homeTeam: { name: 'A', starters: [starter('X', 3, { seasonRating: 7.2, seasonGoals: 0, seasonAssists: 2 }), starter('Y', 3, { seasonRating: 6.8, seasonGoals: 3 })] }, awayTeam: null };
  const r = P.extract(pageProps(undefined, { finished: false, lineup }));
  assert.equal(r.home.by_line.att.avg_rating, 7);
  assert.equal(r.home.by_line.att.goals, 3);
  assert.equal(r.home.starters[0].goals, 0);
  assert.equal(r.format_warning, null);
});

test('lineupKind: valorile FotMob → confirmed / last_xi / predicted / unknown', () => {
  assert.equal(P.lineupKind({ lineupType: 'standard', source: 'enetpulse' }), 'confirmed');
  assert.equal(P.lineupKind({ lineupType: 'simple' }), 'confirmed');
  assert.equal(P.lineupKind({ lineupType: 'lastStarting11', source: 'lastStartingLineups' }), 'last_xi');
  assert.equal(P.lineupKind({ lineupType: 'standard', source: 'lastStartingLineups' }), 'last_xi', 'sursa „ultimul XI" bate tipul');
  assert.equal(P.lineupKind({ lineupType: 'predicted' }), 'predicted');
  assert.equal(P.lineupKind({ lineupType: 'altceva' }), 'unknown');
  assert.equal(P.lineupKind(null), 'unknown');
  const r = P.extract(pageProps({ All: period([6, 5], [4, 3]) }, { lineup: { lineupType: 'standard' } }));
  assert.equal(r.lineup_type, 'confirmed');
  assert.equal(r.lineup_type_raw, 'standard');
  assert.deepEqual(r.match_stats.corners, [6, 5]);
});

test('extract: meci terminat fără „All" → match_stats null și avertisment', () => {
  const r = P.extract(pageProps({ FirstHalf: period([4, 2], [1, 1]) }));
  assert.equal(r.match_stats, null);
  assert.match(r.format_warning, /statistici: perioada 'All' lipsește/);
});
