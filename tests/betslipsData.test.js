/**
 * Extragerea datelor PredictCamp pentru /bets (review 10 dec 2026):
 * cote din listă când /matches/{slug} pică, surse eșuate vizibile, trunchiere
 * pe paginare, forma `match` pe excluderile timpurii, lista obligatorie de
 * verificat, probabilitatea prudentă pe bilet. Fără rețea: fetch fals / server local.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  analyseMatch, buildSlips, earlyExcluded, matchShape, legProbability,
  truncationNotice, mandatoryVerifySlugs, mergeVerifyList, sieveSlate,
} from '../src/bot/betslips.js';
import { limiter, listMatchesWithMeta, getUpcomingMatchesWithMeta, fetchMatchBundle } from '../src/dataFetcher.js';
import { sieveScore } from '../src/bot/sieve.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/match-bundle.json', import.meta.url), 'utf8'));
const J = (x, status = 200) => new Response(JSON.stringify(x), { status });

const listing = {
  slug: 'a-vs-b', home_team: 'A', away_team: 'B', league_name: 'Premier League', league_code: 'PL',
  match_date: '2026-10-10T14:00:00Z', ensemble_prediction: '1',
  market_odds: { odds_1: 1.4, odds_x: 4.8, odds_2: 8, source: 'livescore' },
};

/** Fetch fals: `matchStatus` pentru /matches/{slug}, `granular` (obiect sau [status, body]). */
function fakeApi({ matchStatus = 200, matchBody = listing, granular = [404, { error: 'nf', code: 'NOT_FOUND' }] } = {}) {
  return async (url) => {
    const p = new URL(url).pathname;
    if (p.endsWith('/models')) return J(fixture.models);
    if (p.endsWith('/context')) return J(fixture.context);
    if (p.endsWith('/granular-stats')) return Array.isArray(granular) ? J(granular[1], granular[0]) : J(granular);
    if (p.endsWith('/ml-1x2')) return J({ error: 'nf' }, 404);
    if (/\/matches\/[^/]+$/.test(p)) return matchStatus === 200 ? J(matchBody) : J({ error: 'down', code: 'UPSTREAM' }, matchStatus);
    return J({});
  };
}

async function withFetch(fn, impl) {
  const real = globalThis.fetch;
  limiter.blockedUntil = 0;
  globalThis.fetch = impl;
  try { return await fn(); } finally { globalThis.fetch = real; }
}

const codes = (r) => r.flags.map((f) => f.code);
const sev = (r, code) => r.flags.find((f) => f.code === code)?.severity;

// ---- 1. cotele din listă când /matches/{slug} pică ----

test('fetchMatchBundle: /matches/{slug} picat ⇒ cotele vin din lista /matches', async () => {
  const b = await withFetch(() => fetchMatchBundle('a-vs-b', { fallbackMatch: listing }), fakeApi({ matchStatus: 404 }));
  assert.deepEqual(b.market_odds['1x2'], [1.4, 4.8, 8]);
  assert.equal(b.market_odds_meta.from_listing, true);
  assert.equal(b.partial.find((p) => p.source === 'match').status, 404);
});

test('analyseMatch: același pick cu sau fără /matches/{slug}, iar eșecul se vede ca SOURCE_FAILED', async () => {
  const ok = await withFetch(() => analyseMatch(listing, { simulations: 500 }), fakeApi());
  const down = await withFetch(() => analyseMatch(listing, { simulations: 500 }), fakeApi({ matchStatus: 404 }));
  assert.equal(down.pick.selection, ok.pick.selection, 'pick-ul nu se schimbă tăcut când pică cererea per meci');
  assert.deepEqual(down.market_odds, ok.market_odds);
  assert.equal(sev(down, 'SOURCE_FAILED'), 'downgrade');
  assert.match(down.flags.find((f) => f.code === 'SOURCE_FAILED').message, /din lista \/matches/);
  assert.ok(!codes(ok).includes('SOURCE_FAILED'));
  assert.equal(down.support.odds_from_listing, true);
});

test('analyseMatch: fără cote nicăieri și cerere picată ⇒ SOURCE_FAILED, nu „nu există cote"', async () => {
  const bare = { ...listing, market_odds: undefined };
  const r = await withFetch(() => analyseMatch(bare, { simulations: 500 }), fakeApi({ matchStatus: 404 }));
  assert.ok(codes(r).includes('SOURCE_FAILED'));
  assert.ok(!r.flags.some((f) => f.code === 'NO_ODDS' && /Fără cote de piață pentru acest meci/.test(f.message)),
    'NO_ODDS „nu există cote" nu se pune când cererea a eșuat');
  assert.match(r.flags.find((f) => f.code === 'SOURCE_FAILED').message, /NU au putut fi citite/);
});

test('analyseMatch: ml-1x2 404 (normal în afara top-5) nu e SOURCE_FAILED', async () => {
  const r = await withFetch(() => analyseMatch(listing, { simulations: 500 }), fakeApi());
  assert.ok(!codes(r).includes('SOURCE_FAILED'), codes(r).join(','));
});

// ---- 6. granular-stats eșuat lasă urmă ----

test('GRANULAR_FETCH_FAILED: exclude pe pick de goluri, notă pe 1X2, cu codul erorii', async () => {
  const goals = await withFetch(() => analyseMatch(listing, { simulations: 500 }), fakeApi());
  assert.notEqual(goals.pick.market, '1x2');
  assert.equal(sev(goals, 'GRANULAR_FETCH_FAILED'), 'exclude');
  assert.equal(goals.flags.find((f) => f.code === 'GRANULAR_FETCH_FAILED').meta.code, 'NOT_FOUND');
  assert.ok(!codes(goals).includes('NO_GRANULAR'), 'eroarea nu e dublată ca „fără semnal"');

  const onex2 = await withFetch(() => analyseMatch(listing, { simulations: 500, personalityId: 'forma-zilei' }), fakeApi());
  assert.equal(onex2.pick.market, '1x2');
  assert.equal(sev(onex2, 'GRANULAR_FETCH_FAILED'), 'note');
});

// ---- 5. granular pe frecvența corectată (cazul LASK) ----

test('analyseMatch: LASK — brut 80 vs 57.8, corectat 63.4 ⇒ fără confirmare granulară', async () => {
  const granular = { prediction_summary: { markets: [
    { market: 'over_2_5', value_pct: 80, shrunk_pct: 63.4, league_baseline_pct: 57.8, sample_size: 20 },
  ] } };
  const r = await withFetch(() => analyseMatch(listing, { simulations: 500, personalityId: 'statisticianul' }),
    fakeApi({ granular }));
  assert.equal(r.pick.selection, 'Over 2.5');
  assert.equal(r.support.granular_aligned, null, 'delta 5.6 < 10: nu confirmă');
  // are date, deci nu „lipsă": neutru, cu cifrele, același efect (downgrade)
  assert.ok(!codes(r).includes('NO_GRANULAR'));
  const f = r.flags.find((x) => x.code === 'GRANULAR_NEUTRAL');
  assert.equal(f.severity, 'downgrade');
  assert.match(f.message, /63\.4% \(corectat\), media ligii 57\.8%/);
});

test('analyseMatch: granular fără piața aleasă ⇒ NO_GRANULAR (lipsă reală)', async () => {
  const granular = { prediction_summary: { markets: [] } };
  const r = await withFetch(() => analyseMatch(listing, { simulations: 500, personalityId: 'statisticianul' }),
    fakeApi({ granular }));
  assert.equal(r.pick.selection, 'Over 2.5');
  assert.ok(codes(r).includes('NO_GRANULAR'));
  assert.ok(!codes(r).includes('GRANULAR_NEUTRAL'));
  // fără granular utilizabil, pick-ul pe goluri iese (nu intră în sită / bilete)
  assert.equal(r.flags.find((x) => x.code === 'NO_GRANULAR').severity, 'exclude');
  assert.equal(r.tier, 'EXCLUDED');
});

test('analyseMatch: linia pick-ului sub 50% în fișa granular ⇒ GRANULAR_LINE_AGAINST exclude', async () => {
  const row = { line: 2.5, shrunk_pct: 45, avg_pct: 45, sample_size: 20, hits: 9, home_pct: 40, away_pct: 50,
    sample_matches: { home: 10, away: 10 }, league_baseline_pct: 52, shrink_prior_strength: 60 };
  const granular = {
    over_under_btts: { over: [row] },
    prediction_summary: { markets: [{ market: 'over_2_5', value_pct: 45, shrunk_pct: 45, league_baseline_pct: 52, sample_size: 20, sample_matches: { home: 10, away: 10 } }] },
  };
  const r = await withFetch(() => analyseMatch(listing, { simulations: 500, personalityId: 'statisticianul' }),
    fakeApi({ granular }));
  assert.equal(r.pick.selection, 'Over 2.5'); assert.ok(r.pick.prob_pct >= 50);
  const f = r.flags.find((x) => x.code === 'GRANULAR_LINE_AGAINST');
  assert.ok(f, codes(r).join(','));
  assert.equal(f.severity, 'exclude');
});

// ---- 2. trunchierea pe paginare ----

function pagedApi(all) {
  return async (url) => {
    const u = new URL(url);
    const page = +u.searchParams.get('page'), limit = +u.searchParams.get('limit');
    return J({ matches: all.slice((page - 1) * limit, page * limit), pagination: { page, pages: Math.ceil(all.length / limit), total: all.length } });
  };
}

test('getUpcomingMatchesWithMeta: limit care taie lista ⇒ truncated, chiar dacă fereastra are mai puține', async () => {
  const now = Date.now();
  const all = Array.from({ length: 120 }, (_, i) => ({ slug: `m${i}`, match_date: new Date(now - 6 * 3600e3 + i * 0.5 * 3600e3).toISOString() }));
  const { matches, meta } = await withFetch(() => getUpcomingMatchesWithMeta({ hoursAhead: 48, hoursMin: 2, limit: 60 }), pagedApi(all));
  assert.ok(matches.length < 60, 'după filtrul pe ore sunt sub limit — vechiul test nu vedea nimic');
  assert.equal(meta.truncated, true);
  assert.equal(meta.total, 120);
  assert.equal(meta.unread, 60);
  assert.match(truncationNotice(meta), /tăiată la 60 meciuri din 120 \(60 meciuri necitite/);
});

test('listMatchesWithMeta: lista citită complet nu e trunchiată', async () => {
  const all = Array.from({ length: 70 }, (_, i) => ({ slug: `m${i}` }));
  const { matches, meta } = await withFetch(() => listMatchesWithMeta({ limit: 500 }), pagedApi(all));
  assert.equal(matches.length, 70);
  assert.equal(meta.truncated, false);
  assert.equal(truncationNotice(meta), null);
  // limit exact = total: citit tot, nu e trunchiat
  const exact = await withFetch(() => listMatchesWithMeta({ limit: 70 }), pagedApi(all));
  assert.equal(exact.meta.truncated, false);
});

// ---- 3. forma `match` pe excluderile timpurii ----

test('NO_ENSEMBLE / QUALIFYING_ROUND păstrează numele echipelor și cotele din listă', async () => {
  let called = false;
  const noEns = { ...listing, ensemble_prediction: null };
  const q = { ...listing, slug: 'q', league_name: 'UEFA Europa League', round: '2nd Qualifying Round' };
  const [a, b] = await withFetch(async () => [await analyseMatch(noEns), await analyseMatch(q)],
    async () => { called = true; return J({}); });
  assert.equal(called, false);
  for (const r of [a, b]) {
    assert.deepEqual(Object.keys(r.match).sort(), Object.keys(matchShape(listing)).sort());
    assert.equal(r.match.home, 'A');
    assert.equal(r.match.away, 'B');
    assert.equal(r.tier, 'EXCLUDED');
    assert.deepEqual(r.market_odds, [1.4, 4.8, 8]);
    assert.ok(r.sieve_inputs.market[0] > 0.6, 'favoritul din listă e disponibil pentru decizii');
  }
});

test('earlyExcluded fără cote în listă: market_odds null, fără câmpuri brute din API', () => {
  const r = earlyExcluded({ slug: 'x', home_team: 'X', away_team: 'Y', league_name: 'L', match_date: 'd' }, []);
  assert.equal(r.market_odds, null);
  assert.equal(r.sieve_inputs.market, null);
  assert.deepEqual(Object.keys(r.match).sort(), ['away', 'home', 'kickoff', 'league', 'league_code']);
});

// ---- 4. sita, legurile și rezervele se verifică întotdeauna ----

test('mandatoryVerifySlugs: meciul exclus de motor dar #1 în sită intră pe lista de verificat', () => {
  const mk = (slug, market, flags = [], excluded = false) => ({
    slug, excluded, tier: excluded ? 'EXCLUDED' : 'MODERATE', score: 70,
    match: { home: slug, away: 'o', kickoff: '2026-12-11T18:00:00Z' },
    pick: { market: '1x2', selection: '1', prob_pct: 55 }, flags,
    sieve: sieveScore({ market, model: market }), sieve_inputs: { market, model: market },
  });
  const cvm = mk('cvm', [0.74, 0.16, 0.10], [{ code: 'CONSENSUS_VS_MARKET', severity: 'exclude' }], true);
  const all = [cvm, mk('a', [0.5, 0.3, 0.2]), mk('b', [0.45, 0.3, 0.25])];
  const sv = sieveSlate(all, { top: 4 });
  assert.equal(sv.play[0].slug, 'cvm');
  const build = buildSlips(all, { legsPerSlip: 1, maxSlips: 1 });
  const mandatory = mandatoryVerifySlugs({ sieve: { play: sv.play }, slips: build.slips, reserves: build.reserves });
  assert.ok(mandatory.includes('cvm'));
  assert.ok(build.slips[0].legs.every((l) => mandatory.includes(l.slug)));
  assert.ok(build.reserves.every((s) => mandatory.includes(s)), 'rezervele intră și ele');
  assert.deepEqual(mergeVerifyList([], mandatory), mandatory);
  assert.deepEqual(mergeVerifyList(['a', 'z'], ['cvm', 'a']), ['a', 'z', 'cvm'], 'fără dubluri, ordinea de bază păstrată');
});

// ---- 7. probabilitatea pe bilet: min(piață de-vig, model) ----

const leg = (slug, pick, extra = {}) => ({
  slug, tier: 'SAFE', score: 90, excluded: false, flags: [],
  match: { home: slug, away: 'X', league: 'L', kickoff: '2026-12-11T18:00:00Z' },
  pick, support: {}, ...extra,
});

test('legProbability: Arsenal 1 @2.28 — piața 43.2% bate modelul 54.9%', () => {
  const r = legProbability(leg('ars', { market: '1x2', selection: '1', prob_pct: 54.9, market_prob_pct: 43.2, odds: 2.28 }));
  assert.ok(Math.abs(r.prob - 0.432) < 1e-12);
  assert.equal(r.prob_source, 'piață (de-vig)');
  // modelul mai prudent decât piața ⇒ modelul
  assert.equal(legProbability(leg('m', { market: '1x2', selection: '1', prob_pct: 40, market_prob_pct: 50 })).prob_source, 'model');
  // pe goluri fără cotă ⇒ modelul, etichetat
  const g = legProbability(leg('g', { market: 'over_under', selection: 'Over 2.5', prob_pct: 66 }));
  assert.equal(g.prob, 0.66);
  assert.equal(g.prob_source, 'model (fără cotă pe piața aleasă)');
  // raport vechi fără market_prob_pct: se ia din sieve_inputs.market
  const old = legProbability(leg('o', { market: '1x2', selection: '2', prob_pct: 60 }, { sieve_inputs: { market: [0.2, 0.25, 0.55] } }));
  assert.equal(old.prob, 0.55);
});

test('buildSlips: valoarea și șansa combinată pe probabilitatea prudentă, cu sursa etichetată', () => {
  const legs = [
    leg('ars', { market: '1x2', selection: '1', prob_pct: 54.9, market_prob_pct: 43.2, odds: 2.28 }),
  ];
  const { slips } = buildSlips(legs, { legsPerSlip: 1, maxSlips: 1 });
  const s = slips[0];
  assert.equal(s.combined_prob_pct, 43.2);
  assert.equal(s.prob_source, 'piață (de-vig)');
  assert.deepEqual(s.leg_probs, [{ slug: 'ars', prob_pct: 43.2, prob_source: 'piață (de-vig)' }]);
  assert.equal(s.value.ev_pct, -1.5, '2.28 × 0.432 − 1 = −1.5%, nu +25%');
  assert.notEqual(s.value.verdict, 'valoare');

  const mixed = buildSlips([
    leg('a', { market: '1x2', selection: '1', prob_pct: 70, market_prob_pct: 65, odds: 1.5 }),
    leg('b', { market: 'over_under', selection: 'Over 2.5', prob_pct: 66, odds: 1.7 }),
  ], { legsPerSlip: 2, maxSlips: 1 }).slips[0];
  assert.equal(mixed.prob_source, 'mixt');
  assert.ok(Math.abs(mixed.combined_prob_pct - 42.9) < 0.05, `${mixed.combined_prob_pct}`);
});

// ---- matchDetail --markdown: erori explicite și frecvența corectată ----

test('matchDetail --markdown: endpoint picat apare ca „eroare", granular arată corectat + brut', async () => {
  const http = await import('node:http');
  const { execFile } = await import('node:child_process');
  const { writeFileSync, mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');

  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (p.endsWith('/models')) return send(200, fixture.models);
    if (p.endsWith('/context')) return send(200, fixture.context);
    if (p.endsWith('/granular-stats')) {
      return send(200, { prediction_summary: { markets: [{ market: 'over_2_5', value_pct: 80, shrunk_pct: 63.4, league_baseline_pct: 57.8, sample_size: 20 }] } });
    }
    if (p.endsWith('/totals')) return send(503, { error: 'down', code: 'UPSTREAM_DOWN' });
    return send(404, { error: 'nf', code: 'NOT_FOUND' });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const dir = mkdtempSync(join(tmpdir(), 'md-'));
  const reportPath = join(dir, 'report.json');
  writeFileSync(reportPath, JSON.stringify({
    candidates: [{ slug: 'lask', match: { home: 'LASK', away: 'Rapid' }, sieve_inputs: { market: [0.62, 0.22, 0.16], model: null } }],
    excluded: [],
  }));
  try {
    const script = fileURLToPath(new URL('../scripts/matchDetail.js', import.meta.url));
    const res = await new Promise((resolve, reject) => execFile(process.execPath,
      [script, `--report=${reportPath}`, '--slugs=lask,lipsa', '--markdown'],
      { env: { ...process.env, PREDICTCAMP_API_BASE_URL: `http://127.0.0.1:${port}`, PREDICTCAMP_API_KEY: 'test', PREDICT_KEY: '', API_RETRIES: '0' }, timeout: 20000 },
      // slug-ul „lipsa" nu e în raport → ieșire 1, dar tabelul se scrie tot
      (err, stdout, stderr) => (err && err.code !== 1 ? reject(new Error(`${err.message}\n${stderr}`)) : resolve({ stdout, code: err?.code ?? 0 }))));
    assert.equal(res.code, 1, 'un meci cu eroare completă dă cod de ieșire 1');
    const out = res.stdout;
    const row = out.split('\n').find((l) => l.includes('| LASK'));
    assert.ok(row, out);
    assert.match(row, /over_2_5 63\.4% \(brut 80%\)/);
    assert.match(row, /eroare: totals UPSTREAM_DOWN/);
    assert.ok(!/\| \? \|/.test(out), 'slug lipsă nu se afișează ca „?"');
    assert.match(out, /\| Lipsa \| eroare: nu e în raport/);
    assert.ok(!/\| lipsa \|/.test(out), "slug-ul brut nu apare ca nume");
  } finally { server.close(); }
});

test('predictMatchForBots (CLI/crawler): /matches/{slug} picat ⇒ cotele vin tot din listă', async () => {
  const { predictMatchForBots } = await import('../src/index.js');
  const res = await withFetch(
    () => predictMatchForBots('a-vs-b', { personalityIds: ['ai-analyst'], match: listing, simulations: 500 }),
    fakeApi({ matchStatus: 503 }),
  );
  const r = Array.isArray(res) ? res[0] : res.results?.[0] ?? res[0];
  assert.ok(r, 'un rezultat');
  assert.equal(r.odds_source, 'predictcamp_market_odds');
});

import { granularUnconfirmed } from '../src/bot/betslips.js';

test('granularUnconfirmed: motivul adevărat, nu „neutru" pe orice rând', () => {
  const g = (row) => ({ prediction_summary: { markets: [row] } });
  // n=6, 33pp sub medie: nu e „neutru"
  const small = granularUnconfirmed(g({ market: 'over_2_5', shrunk_pct: 25, value_pct: 20, league_baseline_pct: 57.8, sample_size: 6 }), 'over_under');
  assert.equal(small.code, 'GRANULAR_SMALL_SAMPLE');
  // unilateral (Mirandés)
  const one = granularUnconfirmed(g({ market: 'over_2_5', shrunk_pct: 62.1, league_baseline_pct: 62.5, sample_size: 11, sample_matches: { home: 0, away: 10 } }), 'over_under');
  assert.equal(one.code, 'GRANULAR_ONE_SIDED');
  // doar brut: nu scrie „corectat"
  const raw = granularUnconfirmed(g({ market: 'over_2_5', value_pct: 55, league_baseline_pct: 52, sample_size: 20 }), 'over_under');
  assert.equal(raw.code, 'GRANULAR_NEUTRAL');
  assert.match(raw.message, /55% \(brut\)/);
  // pick pe Under: mesajul arată complementul, datele rămân pe rândul Peste
  const under = granularUnconfirmed(g({ market: 'over_2_5', shrunk_pct: 44.2, league_baseline_pct: 48, sample_size: 20 }), 'over_under', [], 'Under 2.5');
  assert.equal(under.code, 'GRANULAR_NEUTRAL');
  assert.match(under.message, /„Under 2\.5": 55\.8% .*media ligii 52%/);
  assert.equal(under.data.freq_pct, 44.2);
  // și pe celelalte mesaje: unilateral / eșantion mic pe Under arată partea Sub, cu eticheta lizibilă
  const oneU = granularUnconfirmed(g({ market: 'over_2_5', shrunk_pct: 62.1, league_baseline_pct: 62.5, sample_size: 11, sample_matches: { home: 0, away: 10 } }), 'over_under', [], 'Under 2.5');
  assert.match(oneU.message, /„Under 2\.5" \(37\.9%/);
  const smallO = granularUnconfirmed(g({ market: 'over_2_5', shrunk_pct: 25, league_baseline_pct: 57.8, sample_size: 6 }), 'over_under', [], 'Over 2.5');
  assert.match(smallO.message, /„Over 2\.5": 25%/);
  const bttsNo = granularUnconfirmed(g({ market: 'btts', shrunk_pct: 55, league_baseline_pct: 50, sample_size: 4 }), 'btts', [], 'BTTS No');
  assert.match(bttsNo.message, /„BTTS No": 45%/);
  assert.equal(granularUnconfirmed(g({ market: 'over_2_5', shrunk_pct: 55, sample_size: 20 }), 'over_under').code, 'GRANULAR_NO_BASELINE');
  assert.equal(granularUnconfirmed(g({ market: 'btts', shrunk_pct: 60, league_baseline_pct: 50, sample_size: 20 }), 'over_under').code, 'NO_GRANULAR');
  assert.equal(granularUnconfirmed(g({ market: 'btts', shrunk_pct: 60, league_baseline_pct: 50, sample_size: 20 }), 'over_under', [{ market: 'btts' }]).code, 'NO_GRANULAR_FOR_MARKET');
});

test('analyseMatch: 1X2 fără cote → NO_ODDS downgrade, nu SAFE', async () => {
  const bare = { ...listing, market_odds: undefined };
  const api = fakeApi({ matchBody: bare });
  const onex2 = await withFetch(() => analyseMatch(bare, { simulations: 500, personalityId: 'forma-zilei' }), api);
  assert.equal(onex2.pick.market, '1x2');
  assert.equal(sev(onex2, 'NO_ODDS'), 'downgrade');
  assert.notEqual(onex2.tier, 'SAFE');
});

test('analyseMatch: rezumat lipsă, dar fișa are linia 2.5 utilizabilă → nu exclude', async () => {
  const row = { line: 2.5, shrunk_pct: 80, avg_pct: 85, sample_size: 20, hits: 17, home_pct: 80, away_pct: 90,
    sample_matches: { home: 10, away: 10 }, league_baseline_pct: 52, shrink_prior_strength: 60 };
  const r = await withFetch(() => analyseMatch(listing, { simulations: 500, personalityId: 'statisticianul' }),
    fakeApi({ granular: { over_under_btts: { over: [row] } } }));
  assert.equal(r.pick.selection, 'Over 2.5');
  assert.ok(!r.flags.some((f) => f.severity === 'exclude'), r.flags.map((f) => `${f.code}:${f.severity}`).join(','));
});

test('analyseMatch: linie sub 50% pe eșantion mic → fără GRANULAR_LINE_AGAINST', async () => {
  const row = { line: 2.5, shrunk_pct: 45, avg_pct: 45, sample_size: 4, hits: 2, home_pct: 40, away_pct: 50,
    sample_matches: { home: 2, away: 2 }, league_baseline_pct: 48, shrink_prior_strength: 60 };
  const granular = { over_under_btts: { over: [row] },
    prediction_summary: { markets: [{ market: 'over_2_5', value_pct: 45, shrunk_pct: 45, league_baseline_pct: 48, sample_size: 4, sample_matches: { home: 2, away: 2 } }] } };
  const r = await withFetch(() => analyseMatch(listing, { simulations: 500, personalityId: 'statisticianul' }),
    fakeApi({ granular }));
  assert.ok(!r.flags.some((f) => f.code === 'GRANULAR_LINE_AGAINST'));
  assert.equal(r.flags.find((f) => f.code === 'GRANULAR_SMALL_SAMPLE')?.severity, 'downgrade');
});

test('analyseMatch cu markets: selectorul rulează pe aceleași date, fără cereri în plus', async () => {
  let calls = 0;
  const api = fakeApi();
  const counted = (...a) => { calls++; return api(...a); };
  const plain = await withFetch(() => analyseMatch(listing, { simulations: 500 }), counted);
  const before = calls;
  const r = await withFetch(() => analyseMatch(listing, { simulations: 500, markets: true }), counted);
  assert.equal(calls - before, before, 'același număr de cereri');
  assert.equal(plain.market_selection, undefined);
  assert.ok(r.selector_input?.dc, 'λ Dixon-Coles în intrare');
  assert.ok(r.market_selection && typeof r.market_selection.summary === 'string');
  assert.equal(r.market_selection.evaluations, undefined, 'raportul nu poartă toate evaluările');
  assert.ok(Array.isArray(r.market_selection.decisions) && r.market_selection.decisions.length > 0);
  assert.equal(r.pick?.selection, plain.pick?.selection, 'pick-ul motorului nu se schimbă');
});

test('analyseMatch cu markets pe un meci fără ensemble: exclus pentru motor, dar cu selecție din granular', async () => {
  const r = await withFetch(() => analyseMatch({ ...listing, ensemble_prediction: null }, { simulations: 500, markets: true }), fakeApi());
  assert.equal(r.excluded, true);
  assert.ok(r.flags.some((f) => f.code === 'NO_ENSEMBLE'));
  assert.ok(r.market_selection && !r.market_selection.error, JSON.stringify(r.market_selection?.error));
  assert.equal(r.selector_input.dc, null);
  const plain = await withFetch(() => analyseMatch({ ...listing, ensemble_prediction: null }, { simulations: 500 }), fakeApi());
  assert.equal(plain.market_selection, undefined);
});

test('matchesForSlugs: meciul nelistat vine pe slug, cu ensemble din /models; eșecul rămâne vizibil', async () => {
  const { matchesForSlugs } = await import('../src/bot/betslips.js');
  const asked = [];
  const deps = {
    getMatch: async (s) => { asked.push(s); if (s === 'rupt') throw new Error('503'); return { slug: s, home_team: 'H', league_name: 'L' }; },
    getMatchModels: async (s) => {
      if (s === 'c') throw new Error('422');
      return { ensemble: s === 'b' ? { available: true, prediction: '1' } : { available: false, reason: 'insufficient_data' } };
    },
  };
  const listed = [{ slug: 'a', ensemble_prediction: 'X' }, { slug: 'alt', ensemble_prediction: '2' }];
  const out = await matchesForSlugs(['b', 'a', 'fara', 'c', 'rupt', 'b'], listed, deps);
  assert.deepEqual(out.map((m) => [m.slug, m.ensemble_prediction]), [['b', '1'], ['a', 'X'], ['fara', null], ['c', null], ['rupt', null]]);
  assert.ok(!asked.includes('a'), 'meciul din listă nu se cere din nou');
});
