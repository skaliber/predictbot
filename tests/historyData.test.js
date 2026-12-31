import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CUTOFF, assertBeforeCutoff, cleanRows, normalizeRows, dateWindows, fetchHistory } from '../src/lib/historyData.js';

const raw = (slug, date, extra = {}) => ({
  slug, status: 'FINISHED', score_home: 1, score_away: 0, match_date: date, league_name: 'Premier League', league_code: 'PL',
  home_team: 'A', away_team: 'B', market_odds: { odds_1: 2, odds_x: 3, odds_2: 4 }, ...extra,
});

test('intervalul de la 2026-07-01 încolo e refuzat', () => {
  assert.equal(CUTOFF, '2026-07-01');
  assert.doesNotThrow(() => assertBeforeCutoff('2022-07-01', '2026-06-30'));
  assert.throws(() => assertBeforeCutoff('2022-07-01', '2026-07-01'), /înainte de 2026-07-01/);
  assert.throws(() => assertBeforeCutoff('2022-07-01', undefined), /lipsește/);
  assert.throws(() => assertBeforeCutoff('2022-07-01', '2026-02-30'), /invalid/);
  assert.throws(() => assertBeforeCutoff('2026-01-02', '2026-01-01'), /from/);
});

test('normalizeRows: doar terminate, cu scor, înainte de limită, fără dubluri, cronologic', () => {
  const out = normalizeRows([
    raw('b', '2026-06-30T23:59:00Z', { score_home: 2 }),
    raw('a', '2025-01-02T12:00:00Z', { market_odds: null }),
    raw('a', '2025-01-02T12:00:00Z'),
    raw('late', '2026-07-01T00:00:00Z'),
    raw('tz', '2026-07-01T01:00:00+03:00', { score_away: 2 }), // 30 iunie 22:00 UTC
    raw('x', '2025-01-01T00:00:00Z', { status: 'CANCELLED' }),
    raw('y', '2025-01-01T00:00:00Z', { score_home: null }),
  ]);
  assert.deepEqual(out.map((r) => r.slug), ['a', 'tz', 'b']);
  assert.equal(out[0].odds, null);
  assert.equal(out[1].day, '2026-06-30');
  assert.deepEqual(out[2].odds, [2, 3, 4]);
  assert.equal(out[2].league_code, 'PL');
});

test('ferestrele de 14 zile acoperă intervalul fără suprapunere', () => {
  assert.deepEqual(dateWindows('2025-01-01', '2025-01-30'), [
    { from: '2025-01-01', to: '2025-01-14' },
    { from: '2025-01-15', to: '2025-01-28' },
    { from: '2025-01-29', to: '2025-01-30' },
  ]);
});

test('fetchHistory: refuză limita înainte de orice cerere și aruncă pe listă trunchiată', async () => {
  let calls = 0;
  const page = async ({ from }) => { calls++; return { matches: [raw(from, `${from}T10:00:00Z`)], meta: { truncated: false } }; };
  await assert.rejects(fetchHistory({ from: '2026-06-01', to: '2026-07-01', fetchPage: page }), /refuzat/);
  assert.equal(calls, 0);
  const rows = await fetchHistory({ from: '2025-01-01', to: '2025-01-20', fetchPage: page });
  assert.deepEqual(rows.map((r) => r.slug), ['2025-01-01', '2025-01-15']);
  await assert.rejects(fetchHistory({ from: '2025-01-01', to: '2025-01-02', fetchPage: async () => ({ matches: [], meta: { truncated: true } }) }), /trunchiată/);
});

test('FR-019: aceleași echipe și scor la cel mult 2 zile = un meci; cota dublei se păstrează', () => {
  const out = normalizeRows([
    raw('unu', '2025-03-01T12:00:00Z', { market_odds: null }),
    raw('doi', '2025-03-03T12:00:00Z'),
    raw('patru', '2025-03-04T12:00:00Z'), // la 3 zile de primul: alt meci
    raw('alt-scor', '2025-03-01T13:00:00Z', { score_home: 3 }),
    raw('retur', '2025-03-02T12:00:00Z', { home_team: 'B', away_team: 'A' }),
  ]);
  assert.deepEqual(out.map((r) => r.slug), ['unu', 'alt-scor', 'retur', 'patru']);
  assert.deepEqual(out[0].odds, [2, 3, 4]);
});

test('proveniența cotei și ansamblul se păstrează', () => {
  const [r] = normalizeRows([raw('a', '2025-01-01T12:00:00Z', {
    market_odds: { odds_1: 2, odds_x: 3, odds_2: 4, source: 'livescore_history', fetched_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-02T00:00:00Z' },
    ensemble_prediction: 'x', ensemble_confidence: 41.5,
  })]);
  assert.deepEqual(r.odds_meta, { source: 'livescore_history', fetched_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-02T00:00:00Z' });
  assert.deepEqual(r.ens, { pick: 'X', conf: 0.415 });
  assert.equal(normalizeRows([raw('b', '2025-01-01T12:00:00Z', { ensemble_prediction: '1' })])[0].ens, null);
});

test('FR-022/023: același meci sub două nume și cota cu marjă peste 20% (și pe rânduri deja salvate)', () => {
  const row = (slug, home, away, extra = {}) => ({ slug, league: 'L', league_code: '8', home, away, homeGoals: 2, awayGoals: 1, date: '2025-02-02T15:00:00.000Z', day: '2025-02-02', odds: [2, 3.4, 3.8], ...extra });
  const rows = [
    row('a', 'Benfica', 'Porto'), row('b', 'Sporting', 'Porto', { date: '2025-02-02T15:30:00.000Z' }), // echipă comună, aceeași oră
    row('c', 'Braga', 'Gil'), // aceeași oră și scor, nicio echipă comună
    row('d', 'Benfica', 'Rio', { date: '2025-02-02T18:00:00.000Z' }), // altă oră
    row('e', 'Ave', 'Boavista', { odds: [1.5, 2.5, 4] }), // 1/1,5 + 1/2,5 + 1/4 = 1,317
  ];
  const out = cleanRows(rows);
  assert.deepEqual(out.map((r) => r.slug), ['a', 'c', 'e', 'd']);
  assert.equal(out[2].odds, null);
  assert.deepEqual(rows[4].odds, [1.5, 2.5, 4]); // intrarea nu se atinge
  assert.deepEqual(cleanRows(out), out);
});
