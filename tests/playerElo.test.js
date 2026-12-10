import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

process.env.PREDICTBOT_CACHE_DIR = mkdtempSync(path.join(tmpdir(), 'pe-cache-'));

const { createClient, dailyAllowance, daysLeftInMonth, parseUsage, listRows, BudgetExhausted } = await import('../src/lib/playerElo.js');
const {
  normProbs, normFixture, normScorelines, parseScorelines, kindFromName, normPrediction, goalMarkets, playerEloProb, pairPlayerElo, weighPlayerElo, mergePlayerElo,
} = await import('../src/bot/playerEloCheck.js');
const { crossCheck } = await import('../src/bot/externalCheck.js');

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('daysLeftInMonth / dailyAllowance: 500 pe lună se împart pe zilele rămase, cu rezervă', () => {
  const nov30 = new Date('2026-11-30T08:00:00Z');
  assert.equal(daysLeftInMonth(nov30), 1);
  assert.equal(daysLeftInMonth(new Date('2026-11-01T08:00:00Z')), 30);
  // 1 nov: 500 rămase, rezervă 20 → 480 / 30 = 16 pe zi, plafonat la 8 pe rulare
  assert.equal(dailyAllowance({ remaining: 500, maxCalls: 8, reserve: 20, now: new Date('2026-11-01T08:00:00Z') }), 8);
  // 15 nov (16 zile rămase): 100 rămase → 80 / 16 = 5
  assert.equal(dailyAllowance({ remaining: 100, maxCalls: 8, reserve: 20, now: new Date('2026-11-15T08:00:00Z') }), 5);
  // sub rezervă → 0, nu mai cheltuim nimic
  assert.equal(dailyAllowance({ remaining: 15, reserve: 20 }), 0);
  assert.equal(dailyAllowance({ remaining: null, maxCalls: 8 }), 8, 'fără /v1/usage → doar plafonul rulării');
});

test('parseUsage: used / cap / remaining, inclusiv remaining calculat', () => {
  assert.deepEqual(parseUsage({ used: 120, cap: 500, remaining: 380 }), { cap: 500, used: 120, remaining: 380 });
  assert.deepEqual(parseUsage({ data: { used: 120, cap: 500 } }), { cap: 500, used: 120, remaining: 380 });
  assert.deepEqual(parseUsage({}), { cap: null, used: null, remaining: null });
});

function fakeFetch(route, calls) {
  return async (url, init) => {
    calls.push({ url, auth: init?.headers?.Authorization });
    const r = route(new URL(url));
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  };
}

test('client: /v1/usage nu se numără, iar bugetul zilei oprește cererile', async () => {
  const calls = [];
  const fetchImpl = fakeFetch((u) => (u.pathname.endsWith('/usage')
    ? { body: { used: 470, cap: 500, remaining: 30 } }
    : { body: { data: [] } }), calls);
  const c = createClient({ key: 'k', reserve: 20, useCache: false, fetchImpl, now: new Date('2026-11-29T08:00:00Z') });
  await c.usage();
  assert.equal(c.state.allowance, 5, '(30 - 20) / 2 zile');
  for (let i = 0; i < 5; i++) await c.fixturesPage('2026-11-29', i);
  await assert.rejects(c.fixturesPage('2026-11-29', 5), BudgetExhausted);
  assert.equal(c.state.calls, 5);
  assert.equal(calls.length, 6, '5 + usage');
  assert.equal(calls[0].auth, 'Bearer k');
});

test('client: 429 oprește rularea; cache-ul nu mai consumă cotă', async () => {
  const c429 = createClient({ key: 'k', useCache: false, fetchImpl: fakeFetch(() => ({ status: 429, body: {} }), []) });
  await assert.rejects(c429.fixturePrediction(1), BudgetExhausted);
  const calls = [];
  const fetchImpl = fakeFetch(() => ({ body: { prediction: { home: 50, draw: 30, away: 20 } } }), calls);
  await createClient({ key: 'k', fetchImpl }).fixturePrediction(42);
  const b = createClient({ key: 'k', fetchImpl });
  await b.fixturePrediction(42);
  assert.equal(calls.length, 1);
  assert.equal(b.state.cacheHits, 1);
});

test('normProbs: procente, fracții, chei diferite, listă', () => {
  close(normProbs({ home: 50, draw: 30, away: 20 })[0], 0.5);
  close(normProbs({ p_home: 0.5, p_draw: 0.3, p_away: 0.2 })[2], 0.2);
  close(normProbs({ home_win: 0.6, draw: 0.25, away_win: 0.15 })[0], 0.6);
  close(normProbs([0.4, 0.3, 0.3]).reduce((a, b) => a + b, 0), 1);
  assert.equal(normProbs({ home: 'x' }), null);
  assert.equal(normProbs(null), null);
});

test('normFixture: variante de nume de câmpuri', () => {
  const a = normFixture({ id: 7, home: { name: 'Benfica', elo: 1850, id: 'b1' }, away: { name: 'Famalicão', elo: 1610 },
    kickoff: '2026-11-30T20:15:00Z', provisional: { home: 0.71, draw: 0.18, away: 0.11 }, lineup_prediction_available: false });
  assert.deepEqual([a.id, a.home, a.away, a.home_elo, a.away_elo, a.date, a.lineup_available], [7, 'Benfica', 'Famalicão', 1850, 1610, '2026-11-30', false]);
  close(a.provisional[0], 0.71);
  const b = normFixture({ fixture_id: 8, home_team: 'Lecce', away_team: 'Atalanta', home_elo: 1500, away_elo: 1720, kickoff_utc: '2026-11-30T17:30:00+00:00', provisional: null });
  assert.deepEqual([b.id, b.home, b.away, b.home_elo, b.provisional], [8, 'Lecce', 'Atalanta', 1500, null]);
  const c = normFixture({ id: 9, teams: { home: { name: 'Kiel' }, away: { name: 'Köln' } }, kickoff_ts: 1796148000 });
  assert.equal(c.home, 'Kiel');
});

test('normFixture: formatul live /v1/fixtures (kickoff_time, provisional.p_*, *_team_elo)', () => {
  const f = normFixture({ fixture_id: 1651509, kickoff_time: '2026-11-30T01:07:00+00:00', league_name: 'Liga MX', home_team_id: 2278,
    home_team: 'Guadalajara Chivas', away_team_id: 2292, away_team: 'CF Pachuca', lineup_prediction_available: false,
    provisional: { p_home: 0.534499, p_draw: 0.257225, p_away: 0.208276, home_team_elo: 2078, away_team_elo: 1978 } });
  assert.deepEqual([f.id, f.home, f.away, f.date, f.league, f.home_id], [1651509, 'Guadalajara Chivas', 'CF Pachuca', '2026-11-30', 'Liga MX', 2278]);
  assert.deepEqual([f.home_elo, f.away_elo], [2078, 1978]);
  close(f.provisional[0] + f.provisional[1] + f.provisional[2], 1);
  close(f.provisional[0], 0.534499 / 1.0);
});

test('normScorelines + goalMarkets: din scoruri exacte (probabilități sau cote) → Over 2.5 și BTTS', () => {
  const sl = normScorelines([{ score: '1-0', probability: 0.2 }, { score: '1-1', probability: 0.2 }, { score: '2-1', probability: 0.3 }, { score: '0-0', probability: 0.3 }]);
  const g = goalMarkets(sl);
  close(g.over(2.5), 0.3);
  close(g.btts, 0.5);
  // cote zecimale în dicționar — tipul vine din numele cheii-sursă (ex. „scoreline_odds")
  const odds = normScorelines({ '1-0': 5, '2-1': 5, '0-0': 2.5 }, { kind: 'odds' });
  close(odds.reduce((a, r) => a + r[2], 0), 1);
  close(goalMarkets(odds).over(2.5), 0.2 / 0.8);
  assert.equal(goalMarkets([]), null);
});

test('normPrediction: lineup-based recunoscut după câmp sau după „basis"', () => {
  const p = normPrediction({ data: { prediction: { home: 40, draw: 30, away: 30 }, basis: 'lineup', scorelines: [{ score: '1-0', probability: 1 }] } });
  assert.equal(p.lineup_based, true);
  close(p.probs[0], 0.4);
  assert.equal(p.scorelines.length, 1);
  assert.equal(normPrediction({ probabilities: [0.5, 0.3, 0.2] }).lineup_based, false);
});

const peEntry = (over = {}) => ({ found: true, fixture_id: 7, home_elo: 1850, away_elo: 1610, provisional: [0.71, 0.18, 0.11], ...over });

test('playerEloProb: 1X2, dublă șansă, goluri din scoruri (lineup are prioritate)', () => {
  close(playerEloProb('1', peEntry()), 0.71);
  close(playerEloProb('X2', peEntry()), 0.29);
  assert.equal(playerEloProb('Over 2.5', peEntry()), null, 'fără scoruri');
  const withLineup = peEntry({ lineup: { probs: [0.5, 0.3, 0.2], lineup_based: true, scorelines: [[2, 1, 0.5], [0, 0, 0.5]] } });
  close(playerEloProb('1', withLineup), 0.5);
  close(playerEloProb('Over 2.5', withLineup), 0.5);
  close(playerEloProb('BTTS No', withLineup), 0.5);
});

test('weighPlayerElo: provizoriu împotrivă → doar notă; cu echipele anunțate → downgrade', () => {
  const prov = weighPlayerElo('2', peEntry());
  assert.ok(prov.flags.some((f) => f.code === 'PLAYERELO_DISAGREES' && f.severity === 'note'));
  assert.ok(!prov.flags.some((f) => f.severity === 'downgrade'));
  const lu = weighPlayerElo('1', peEntry({ lineup: { probs: [0.33, 0.33, 0.34], lineup_based: true, scorelines: [] } }));
  assert.ok(lu.flags.some((f) => f.code === 'PLAYERELO_LINEUP_AGAINST' && f.severity === 'downgrade'));
  const ok = weighPlayerElo('1', peEntry());
  assert.ok(ok.pro.some((p) => p.includes('71%')));
  assert.ok(ok.flags.some((f) => f.code === 'PLAYERELO_ELO' && /\+240/.test(f.message)));
  assert.deepEqual(weighPlayerElo('1', { found: false, reason: 'x' }).flags.map((f) => f.code), ['PLAYERELO_NOT_FOUND']);
});

test('pairPlayerElo + crossCheck: pick-ul nostru rămâne, lineup-based contra înjumătățește miza', () => {
  const report = {
    sieve: { play: [{ slug: 'benfica', pick: '1', prob: 0.78, match: { home: 'SL Benfica', away: 'FC Famalicao', kickoff: '2026-11-30T20:15:00Z' } }] },
    slips: [{ id: 1, stake_ron: 50, legs: [{ slug: 'benfica', match: { home: 'SL Benfica', away: 'FC Famalicao', kickoff: '2026-11-30T20:15:00Z' }, pick: { selection: '1', prob_pct: 80 } }] }],
    candidates: [],
  };
  const rows = listRows({ data: [{ id: 7, home: { name: 'Benfica' }, away: { name: 'Famalicao' }, kickoff: '2026-11-30T20:15:00Z' }] });
  assert.equal(pairPlayerElo([{ slug: 'benfica', home: 'SL Benfica', away: 'FC Famalicao', kickoff: '2026-11-30T20:15:00Z' }], rows).get('benfica').id, 7);
  const ext = mergePlayerElo({ source: 'scores24', matches: {} }, {
    budget: { calls: 2 },
    matches: { benfica: peEntry({ lineup: { probs: [0.35, 0.35, 0.3], lineup_based: true, scorelines: [] } }) },
  });
  const r = crossCheck(report, ext, { top: 1 });
  assert.equal(r.weighed.benfica.selection, '1');
  assert.equal(r.weighed.benfica.verdict, 'prudență');
  assert.equal(r.weighed.benfica.playerelo.lineup_based, true);
  assert.equal(r.stakes[0].suggested_stake_ron, 25);
  assert.equal(ext.playerelo_budget.calls, 2);
});

test('normScorelines: procente (suma ≈ 100) nu sunt confundate cu cote', () => {
  const sl = normScorelines([{ score: '1-0', probability: 40 }, { score: '2-1', probability: 35 }, { score: '0-0', probability: 25 }]);
  close(sl.find(([h, a]) => h === 2 && a === 1)[2], 0.35);
});

test('normScorelines: cote sau probabilități după NUMELE câmpului, nu după sumă (9 cote cu suma 96)', () => {
  const odds = { '1-0': 7, '0-0': 9, '1-1': 6.5, '0-1': 10, '2-0': 9.5, '2-1': 9, '1-2': 13, '2-2': 15, '3-0': 17 };
  assert.equal(Object.values(odds).reduce((a, b) => a + b, 0), 96, 'suma pică în intervalul „procente" al vechii euristici');
  const inv = Object.values(odds).map((o) => 1 / o), s = inv.reduce((a, b) => a + b, 0);
  // dicționar sub o cheie cu „odds" în nume
  const p = normPrediction({ data: { scoreline_odds: odds } });
  close(p.scorelines.find(([h, a]) => h === 1 && a === 0)[2], (1 / 7) / s);
  assert.equal(p.format_warning, undefined);
  // același lucru pe rânduri cu câmp `odds`
  const rows = normScorelines(Object.entries(odds).map(([score, o]) => ({ score, odds: o })));
  close(rows[0][2], (1 / 7) / s);
  // câmp `pct` / `probability` → probabilități, chiar dacă valorile arată ca niște cote
  const pr = normScorelines([{ score: '1-0', pct: 7 }, { score: '0-0', pct: 9 }]);
  close(pr[0][2], 7 / 16);
  // fără nume: valori > 1 nu se ghicesc → [] + format_warning
  const amb = parseScorelines(odds);
  assert.deepEqual(amb.rows, []);
  assert.match(amb.format_warning, /cote sau procente/);
  const ambP = normPrediction({ scorelines: odds });
  assert.deepEqual(ambP.scorelines, []);
  assert.match(ambP.format_warning, /cote sau procente/);
  // fără nume, dar toate ≤ 1 → sigur probabilități
  close(parseScorelines({ '1-0': 0.6, '0-0': 0.4 }).rows[0][2], 0.6);
  assert.equal(kindFromName('scoreline_odds'), 'odds');
  assert.equal(kindFromName('scoreline_probabilities'), 'prob');
  assert.equal(kindFromName('scorelines'), null);
});

test('client: reverificarea nu primește din cache predicția provizorie după anunțarea echipelor', async () => {
  let lineup = false;
  const calls = [];
  const fetchImpl = fakeFetch((u) => (u.pathname.endsWith('/usage')
    ? { body: { used: 0, cap: 500, remaining: 500 } }
    : u.pathname.includes('/prediction')
      ? { body: { prediction: { home: 50, draw: 30, away: 20 }, basis: lineup ? 'lineup' : 'provisional' } }
      : { body: { data: [{ id: 5, lineup_prediction_available: lineup }] } }), calls);
  const isLineup = (b) => normPrediction(b).lineup_based;
  // dimineața: provizoriu, intră în cache
  const a = createClient({ key: 'k', fetchImpl });
  assert.equal(normPrediction(await a.fixturePrediction(501)).lineup_based, false);
  assert.equal((await a.fixturesPage('2026-12-10', 0))[0].lineup_prediction_available, false);
  lineup = true;
  // fără accept/fresh: cache-ul (30 min / 3h) dă tot datele vechi — exact problema
  const b = createClient({ key: 'k', fetchImpl });
  assert.equal(normPrediction(await b.fixturePrediction(501)).lineup_based, false);
  assert.equal(b.state.calls, 0);
  // accept: răspunsul provizoriu din cache e respins și cerut din nou
  const c = createClient({ key: 'k', fetchImpl });
  assert.equal(normPrediction(await c.fixturePrediction(501, { accept: isLineup })).lineup_based, true);
  assert.deepEqual([c.state.calls, c.state.cacheRejected], [1, 1]);
  // fresh pe client: și lista de meciuri vine nouă
  const d = createClient({ key: 'k', fetchImpl, fresh: true });
  assert.equal((await d.fixturesPage('2026-12-10', 0))[0].lineup_prediction_available, true);
  assert.equal(d.state.calls, 1);
  // bugetul zilei se respectă și la fresh
  const e = createClient({ key: 'k', fetchImpl, fresh: true, maxCalls: 0 });
  await assert.rejects(e.fixturePrediction(501), BudgetExhausted);
});
