import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Cache-ul clientului într-un director temporar, ca testele să nu atingă data/cache
process.env.PREDICTBOT_CACHE_DIR = mkdtempSync(path.join(tmpdir(), 'fd-cache-'));

const { createClient, apiKey, BudgetExhausted } = await import('../src/lib/fiveDollar.js');
const {
  shortlist, windowsFor, pairFixtures, marketFromOdds, marketProb, weighFiveDollar, mergeFiveDollar, DRIFT_PP,
} = await import('../src/bot/fiveDollarCheck.js');
const { crossCheck } = await import('../src/bot/externalCheck.js');

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

/** Forma răspunsului /v1/fixtures/{id}/odds din documentație (Bet365, prețuri opening/closing). */
const oddsBody = (over) => ({
  success: 1,
  data: {
    fixture_id: 1,
    bookmakers: [{
      name: 'Bet 365', slug: 'bet365',
      odds: {
        '1x2': { opening: { home: 1.53, draw: 3.75, away: 5.0, opened_at: '2026-11-28T07:19:00+00:00' }, closing: { home: 1.18, draw: 5.5, away: 15.0 }, inplay: null },
        goal_line: { opening: { line: 2.5, over: 1.9, under: 1.9 }, closing: { line: 2.75, over: 1.85, under: 1.95 }, inplay: null },
        btts: { opening: { yes: 1.8, no: 1.95 }, closing: { yes: 1.72, no: 2.05 }, inplay: null },
        goal_line_fixed: [
          { line: 1.5, opening: { over: 1.22, under: 4.0 }, closing: { over: 1.25, under: 3.75 }, inplay: null },
          { line: 2.5, opening: { over: 1.8, under: 2.0 }, closing: over ?? { over: 1.85, under: 1.95 }, inplay: null },
          { line: 5.5, opening: { over: 11.0, under: 1.05 }, closing: null, inplay: null },
        ],
      },
    }],
  },
});

const headers = (remaining, extra = {}) => new Headers({ 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': String(remaining), 'x-ratelimit-reset': '1764500000', ...extra });

function fakeFetch(routes, calls) {
  let remaining = 60;
  return async (url, init) => {
    calls.push({ url, auth: init?.headers?.Authorization });
    remaining--;
    const u = new URL(url);
    const r = routes(u, remaining);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: r.headers ?? headers(remaining) });
  };
}

test('apiKey: numele din env-ul proiectului (FIVE_DOLAR_APIKEY), cu fallback', () => {
  assert.equal(apiKey({ FIVE_DOLAR_APIKEY: 'a' }), 'a');
  assert.equal(apiKey({ FIVE_DOLLAR_APIKEY: 'b' }), 'b');
  assert.equal(apiKey({}), null);
});

test('client: Bearer, buget de rulare respectat — nu face mai multe cereri decât maxCalls', async () => {
  const calls = [];
  const c = createClient({ key: 'k', maxCalls: 2, useCache: false, fetchImpl: fakeFetch(() => ({ body: oddsBody() }), calls) });
  await c.fixtureOdds(1);
  await c.fixtureOdds(2);
  await assert.rejects(c.fixtureOdds(3), BudgetExhausted);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].auth, 'Bearer k');
  assert.equal(c.state.remaining, 58);
});

test('client: se oprește înainte să consume rezerva din fereastra orară', async () => {
  const calls = [];
  const fetchImpl = fakeFetch((u, rem) => ({ body: oddsBody(), headers: headers(rem < 50 ? 10 : rem) }), calls);
  const c = createClient({ key: 'k', maxCalls: 50, reserve: 10, useCache: false, fetchImpl });
  // prima cerere raportează 59 rămase; forțăm „10 rămase" pe a doua
  await c.fixtureOdds(1);
  c.state.remaining = 10;
  await assert.rejects(c.fixtureOdds(2), (e) => e instanceof BudgetExhausted && /rezervă/.test(e.message));
  assert.equal(calls.length, 1, 'cererea a doua nu pleacă deloc');
});

test('client: 429 nu așteaptă o oră — oprește rularea cu Retry-After în mesaj', async () => {
  const calls = [];
  const fetchImpl = fakeFetch((u, rem) => ({ status: 429, body: { success: 0, error: { code: 'rate_limited' } }, headers: headers(0, { 'retry-after': '1800' }) }), calls);
  const c = createClient({ key: 'k', useCache: false, fetchImpl });
  await assert.rejects(c.fixtureOdds(1), (e) => e instanceof BudgetExhausted && /1800s/.test(e.message));
  await assert.rejects(c.fixtureOdds(2), BudgetExhausted);
  assert.equal(calls.length, 1, 'după 429 nu mai pleacă nimic');
});

test('client: cache-ul face ca a doua rulare să nu mai consume buget', async () => {
  const calls = [];
  const fetchImpl = fakeFetch(() => ({ body: oddsBody() }), calls);
  const a = createClient({ key: 'k', fetchImpl });
  await a.fixtureOdds(777);
  const b = createClient({ key: 'k', fetchImpl });
  await b.fixtureOdds(777);
  assert.equal(calls.length, 1);
  assert.equal(b.state.cacheHits, 1);
  assert.equal(b.state.calls, 0);
});

test('client: eroare API (404) se propagă cu codul, nu e tratată ca buget', async () => {
  const fetchImpl = fakeFetch(() => ({ status: 404, body: { success: 0, error: { code: 'fixture_not_found', message: 'No fixture' } } }), []);
  const c = createClient({ key: 'k', useCache: false, fetchImpl });
  await assert.rejects(c.fixtureOdds(9), (e) => !(e instanceof BudgetExhausted) && e.code === 'fixture_not_found');
});

const report = {
  sieve: { play: [
    { slug: 'benfica', pick: '1', prob: 0.78, match: { home: 'SL Benfica', away: 'FC Famalicao', kickoff: '2026-11-30T20:15:00Z' } },
    { slug: 'lecce', pick: '2', prob: 0.66, match: { home: 'US Lecce', away: 'Atalanta BC', kickoff: '2026-11-30T17:30:00Z' } },
  ] },
  slips: [{ id: 1, stake_ron: 50, legs: [
    { slug: 'lecce', match: { home: 'US Lecce', away: 'Atalanta BC', kickoff: '2026-11-30T17:30:00Z' }, pick: { selection: 'Over 2.5', prob_pct: 68 } },
    { slug: 'kiel', match: { home: 'Holstein Kiel', away: '1. FC Köln', kickoff: '2026-12-01T18:00:00Z' }, pick: { selection: 'BTTS Yes', prob_pct: 61 } },
  ] }],
};

test('shortlist: sita + legurile, fiecare meci o dată, cu toate selecțiile lui; plafonat la max', () => {
  const s = shortlist(report);
  assert.deepEqual(s.map((x) => x.slug), ['benfica', 'lecce', 'kiel']);
  assert.deepEqual(s[1].selections, [{ selection: '2', model_prob: null }, { selection: 'Over 2.5', model_prob: 0.68 }]);
  assert.equal(shortlist(report, { max: 2 }).length, 2);
});

test('windowsFor: ferestre ≤24h care acoperă tot — 48h de meciuri nu cer o cerere per meci', () => {
  // 30.11 17:30 și 20:15 încap în prima fereastră (16:30 → 16:30); Kiel, 1.12 18:00, cere a doua
  const w = windowsFor(shortlist(report));
  assert.equal(w.length, 2);
  for (const [s, e] of w) assert.equal(e - s, 86400);
  const far = windowsFor([{ kickoff: '2026-11-30T12:00:00Z' }, { kickoff: '2026-12-01T13:00:00Z' }, { kickoff: '2026-12-02T20:00:00Z' }]);
  assert.equal(far.length, 3);
  const t = (iso) => Date.parse(iso) / 1000;
  assert.ok(far.every(([s, e], i) => t(['2026-11-30T12:00:00Z', '2026-12-01T13:00:00Z', '2026-12-02T20:00:00Z'][i]) >= s && t(['2026-11-30T12:00:00Z', '2026-12-01T13:00:00Z', '2026-12-02T20:00:00Z'][i]) < e));
});

test('pairFixtures: potrivire pe nume diferite + zi; meciul neacoperit rămâne nepotrivit', () => {
  const fixtures = [
    { id: 11, teams: { home: { name: 'Benfica' }, away: { name: 'Famalicao' } }, kickoff_utc: '2026-11-30T20:15:00+00:00', league: { name: 'Primeira Liga' } },
    { id: 12, teams: { home: { name: 'Lecce' }, away: { name: 'Atalanta' } }, kickoff_utc: '2026-11-30T17:30:00+00:00' },
  ];
  const pairs = pairFixtures(shortlist(report), fixtures);
  assert.equal(pairs.get('benfica').id, 11);
  assert.equal(pairs.get('lecce').id, 12);
  assert.equal(pairs.has('kiel'), false);
});

test('marketFromOdds + marketProb: de-vig pe 1X2 (Shin), scara Over/Under și BTTS', () => {
  const m = marketFromOdds(oddsBody().data);
  assert.equal(m.bookmaker, 'bet365');
  close(m.x12.current.reduce((a, b) => a + b, 0), 1, 1e-9);
  assert.ok(marketProb('1', m) > 0.8, 'closing 1.18 → favorit clar');
  close(marketProb('1X', m), m.x12.current[0] + m.x12.current[1]);
  // Over 2.5 closing 1.85 / 1.95 → proporțional: (1/1.85) / (1/1.85 + 1/1.95)
  close(marketProb('Over 2.5', m), (1 / 1.85) / (1 / 1.85 + 1 / 1.95));
  close(marketProb('Under 2.5', m) + marketProb('Over 2.5', m), 1);
  close(marketProb('BTTS Yes', m), (1 / 1.72) / (1 / 1.72 + 1 / 2.05));
  close(marketProb('Over 2.5', m, 'opening'), (1 / 1.8) / (1 / 1.8 + 1 / 2.0));
  // linie retrasă (closing null) → cade pe opening
  close(marketProb('Over 5.5', m), (1 / 11) / (1 / 11 + 1 / 1.05));
  assert.equal(marketProb('Over 3.5', m), null, 'linie necotată');
  assert.equal(marketFromOdds({ bookmakers: [] }), null);
});

const fd = (over) => ({ found: true, fixture_id: 1, market: marketFromOdds(oddsBody(over).data) });

test('weighFiveDollar: favoritul care a urcat — doar pro, fără downgrade', () => {
  const w = weighFiveDollar('1', fd());
  assert.ok(w.drift_pp > DRIFT_PP);
  assert.ok(!w.flags.some((f) => f.severity === 'downgrade'));
  assert.ok(w.pro.some((p) => p.includes('de la deschidere')));
});

test('weighFiveDollar: cota mutată ≥5pp împotriva pick-ului → BET365_DRIFT', () => {
  const w = weighFiveDollar('2', fd());
  assert.ok(w.flags.some((f) => f.code === 'BET365_DRIFT' && f.severity === 'downgrade'));
  assert.ok(w.flags.some((f) => f.code === 'BET365_NOT_FAVOURED'), '„2" la cota 15 nu e favorit');
});

test('weighFiveDollar: pick pe goluri pe care piața nu-l vede probabil → BET365_NOT_FAVOURED; gap de model → notă', () => {
  // Over 2.5 la 2.40 / 1.57 → ~40%
  const w = weighFiveDollar('Over 2.5', fd({ over: 2.4, under: 1.57 }), { modelProb: 0.68 });
  assert.ok(w.market_prob < 0.5);
  assert.ok(w.flags.some((f) => f.code === 'BET365_NOT_FAVOURED' && f.severity === 'downgrade'));
  const gap = w.flags.find((f) => f.code === 'BET365_MODEL_GAP');
  assert.equal(gap.severity, 'note');
  assert.match(gap.message, /68%/);
});

test('weighFiveDollar: meci neacoperit / piață fără preț → doar note', () => {
  assert.deepEqual(weighFiveDollar('1', { found: false, reason: 'plan Free' }).flags.map((f) => [f.code, f.severity]), [['FIVEDOLLAR_NOT_COVERED', 'note']]);
  assert.deepEqual(weighFiveDollar('Over 3.5', fd()).flags.map((f) => f.code), ['FIVEDOLLAR_NO_MARKET']);
});

test('crossCheck cu 5Dollar: pick-ul rămâne al nostru, legul contestat de Bet365 înjumătățește miza', () => {
  const ext = mergeFiveDollar({ source: 'scores24', matches: {} }, {
    budget: { calls: 3 },
    matches: { lecce: fd({ over: 2.4, under: 1.57 }), benfica: fd(), kiel: { found: false, reason: 'plan Free' } },
  });
  assert.equal(ext.fivedollar_budget.calls, 3);
  const r = crossCheck(report, ext, { top: 2 });
  const leg = r.weighed['lecce|Over 2.5'];
  assert.equal(leg.selection, 'Over 2.5');
  assert.equal(leg.verdict, 'prudență');
  assert.ok(leg.bet365.market_prob < 0.5);
  assert.ok(leg.flags.some((f) => f.code === 'BET365_MODEL_GAP'), 'modelul 68% vs piață ~40%');
  assert.equal(r.stakes[0].suggested_stake_ron, 25);
  assert.equal(r.weighed.benfica.bet365.market_prob > 0.8, true);
});
