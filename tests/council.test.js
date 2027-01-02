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

import { teamSlug, teamSlugCandidates, teamEvolution, botsSummary } from '../src/bot/council.js';

test('teamSlug: diacritice și semne scoase', () => {
  assert.equal(teamSlug('Málaga CF'), 'malaga-cf');
  assert.equal(teamSlug('St.Truiden'), 'sttruiden');
  assert.equal(teamSlug('Borussia Mönchengladbach'), 'borussia-monchengladbach');
  assert.equal(teamSlug('Brighton & Hove Albion'), 'brighton-and-hove-albion');
});

test('teamSlugCandidates: cu „&" încearcă și forma fără „and" (PredictCamp: brighton-hove-albion-fc)', () => {
  assert.deepEqual(teamSlugCandidates('Brighton & Hove Albion FC'), ['brighton-and-hove-albion-fc', 'brighton-hove-albion-fc']);
  assert.deepEqual(teamSlugCandidates('Málaga CF'), ['malaga-cf']);
  assert.deepEqual(teamSlugCandidates(''), []);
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

test('shortlistCouncil: cel mult 6, un pick pe meci, rezultatul întâi, plafon pe tip (12 dec 2026)', async () => {
  const { shortlistCouncil, pickClass } = await import('../src/bot/council.js');
  assert.equal(pickClass('1X'), 'result');
  assert.equal(pickClass('AH 2 +1.5'), 'result');
  assert.equal(pickClass('Under 4.5'), 'under');
  assert.equal(pickClass('Home Over 0.5'), 'over');
  assert.equal(pickClass('Corners Over 7.5'), 'other');
  const mk = (slug, selection, prob, odds, support = 3) => ({ slug, selection, prob, odds, council_support: support });
  const picks = [
    // 5 Sub 4.5 sigure: doar 2 intră (plafonul), restul nu inundă lista.
    ...[1, 2, 3, 4, 5].map((i) => mk(`liga-x-u${i}`, 'Under 4.5', 0.88 - i / 100, 1.2)),
    mk('liga-x-r1', 'Under 4.5', 0.9, 1.2), mk('liga-x-r1', '1X', 0.8, 1.2), // același meci: rezultatul câștigă
    mk('liga-x-r2', '1X', 0.81, 1.18), mk('liga-x-r3', 'X2', 0.79, 1.25), mk('liga-x-r4', '1X', 0.79, 1.22),
    mk('liga-x-o1', 'Over 1.5', 0.82, 1.18),
    mk('liga-x-split', '1X', 0.9, 1.3, 2),      // fără unanimitate
    mk('liga-x-weak', '1X', 0.76, 1.3),         // sub prag
  ];
  const r = shortlistCouncil(picks);
  // „Under 4.5" o singură dată (sameSelection: 1): rămân 5 meciuri eligibile distincte.
  assert.equal(r.shortlist.length, 5);
  assert.equal(new Set(r.shortlist.map((p) => p.slug)).size, 5);
  const count = (c) => r.shortlist.filter((p) => p.class === c).length;
  assert.equal(count('under'), 1);
  assert.ok(r.excluded.some((e) => /deja pe listă/.test(e.reason)));
  const loose = shortlistCouncil(picks, { sameSelection: 9 });
  assert.equal(loose.shortlist.filter((p) => p.class === 'under').length, 2);
  assert.equal(count('result'), 3);
  assert.equal(count('over'), 1);
  assert.equal(r.shortlist.find((p) => p.slug === 'liga-x-r1').selection, '1X');
  for (const s of ['liga-x-split', 'liga-x-weak']) assert.ok(r.excluded.some((e) => e.slug === s), s);
  assert.ok(r.reserves.length <= 2);
});

test('shortlistCouncil: fără clase, la egalitate ordinea e după șansă (fără bonus de ligă majoră)', async () => {
  const { shortlistCouncil, SHORTLIST } = await import('../src/bot/council.js');
  assert.equal('majorBonus' in SHORTLIST, false);
  const r = shortlistCouncil([
    { slug: 'ligue-1-brest-vs-troyes', selection: '1X', prob: 0.8, odds: 1.24, council_support: 3 },
    { slug: 'liga-ii-a-vs-b', selection: '1X', prob: 0.81, odds: 1.2, council_support: 3 },
  ], { top: 1, reserves: 0 });
  assert.equal(r.shortlist[0].slug, 'liga-ii-a-vs-b');
});

import { modelProbs } from '../src/bot/council.js';
import { dixonColesMatrix } from '../src/models/dixonColes.js';
import { scoreMatrix } from '../src/models/poisson.js';
import { matrixProb } from '../src/bot/marketSelector.js';

test('12 dec 2026: probabilitatea consiliului e plafonată la modele (Brest 1X: 80% → motor/propriu)', () => {
  const input = { dc: { lambda_home: 1.917, lambda_away: 1.22, rho: -0.03 }, own: { home: 1.785, away: 1.05 } };
  const motor = matrixProb(dixonColesMatrix(1.917, 1.22, -0.03, 10), '1X');
  const own = matrixProb(scoreMatrix(1.785, 1.05, 10), '1X');
  const mp = modelProbs(input, '1X');
  assert.deepEqual(mp.map((x) => x.source), ['motor', 'own']);
  const [p] = councilPicks([{ slug: 'brest', selection: '1X', prob: 0.8, support: 3, members: ['c1', 'c2', 'c3'], arguments: [] }],
    { market1x2: { brest: [1.7, 3.8, 4.6] }, models: { brest: input } });
  assert.equal(p.council_prob, 0.8);
  assert.ok(Math.abs(p.prob - Math.min(0.8, Math.round(motor * 1000) / 1000, Math.round(own * 1000) / 1000)) < 1e-9);
  assert.ok(p.prob < 0.8);
  // Între ligi diferite, calculul propriu nu intră pe rezultat (ca în selector), dar intră pe totaluri.
  assert.deepEqual(modelProbs({ ...input, cross_league: true }, '1X').map((x) => x.source), ['motor']);
  assert.deepEqual(modelProbs({ ...input, cross_league: true }, 'Under 4.5').map((x) => x.source), ['motor', 'own']);
  // Cornerele n-au matrice; fără intrare, prob rămâne a consiliului.
  assert.deepEqual(modelProbs(input, 'Corners Over 9.5'), []);
  const [q] = councilPicks([{ slug: 'x', selection: 'Corners Over 9.5', prob: 0.81, support: 3, members: [], arguments: [] }]);
  assert.equal(q.prob, 0.81);
});

test('shortlistCouncil: dacă linia meciului e deja pe listă, se ia următorul pick al meciului', async () => {
  const { shortlistCouncil } = await import('../src/bot/council.js');
  const mk = (slug, selection, prob) => ({ slug, selection, prob, odds: 1.2, council_support: 3 });
  const r = shortlistCouncil([mk('a', 'Under 4.5', 0.9), mk('b', 'Under 4.5', 0.89), mk('b', 'Over 0.5', 0.85)]);
  assert.deepEqual(r.shortlist.map((p) => `${p.slug} ${p.selection}`), ['a Under 4.5', 'b Over 0.5']);
  assert.ok(r.excluded.some((e) => e.slug === 'b' && e.selection === 'Under 4.5'));
  assert.ok(r.shortlist.every((p) => !('alts' in p)));
});

test('shortlistCouncil: cota e informativă — mică sau lipsă nu exclude, se estimează 1/prob (13 dec 2026)', async () => {
  const { shortlistCouncil, withOdds, ESTIMATED } = await import('../src/bot/council.js');
  const r = shortlistCouncil([
    { slug: 'a', selection: '1X', prob: 0.9, odds: 1.03, council_support: 3 },
    { slug: 'b', selection: 'Under 4.5', prob: 0.8, odds: 0, council_support: 3 },
  ]);
  assert.equal(r.shortlist.length, 2);
  const a = r.shortlist.find((p) => p.slug === 'a');
  const b = r.shortlist.find((p) => p.slug === 'b');
  assert.equal(a.odds, 1.03); assert.equal(a.odds_estimated, false);
  assert.equal(b.odds, 1.25); assert.equal(b.odds_source, ESTIMATED); assert.equal(b.odds_estimated, true);
  assert.deepEqual(withOdds({ prob: 0 }), { odds: 0, odds_source: null, odds_estimated: false });
  // prob și acordul rămân singurele filtre
  assert.equal(shortlistCouncil([{ slug: 'c', selection: '1X', prob: 0.7, odds: 2, council_support: 3 }]).shortlist.length, 0);
});

test('composeSlips: leg fără cotă reală poartă cota estimată; nu intră la valoare; prob ≥ 0.995 rămâne > 1 (13 dec 2026)', async () => {
  const { composeSlips } = await import('../src/bot/betsCompose.js');
  const { withOdds } = await import('../src/bot/council.js');
  const { shortlistBody } = await import('../src/bot/betsPayloads.js');
  assert.ok(withOdds({ prob: 0.997 }).odds > 1);
  assert.ok(Math.abs(withOdds({ prob: 0.83 }).odds - 1 / 0.83) <= 0.01);
  const d = (slug, p) => ({ slug, selection: 'Under 4.5', verdict: 'confirmed', final_prob: p, ballots: [{ prob: p }, { prob: p }, { prob: p }] });
  const report = { shortlist: [{ slug: 'a', selection: 'Under 4.5', odds: 0 }, { slug: 'b', selection: 'Over 0.5', odds: 0 }],
    decisions: [d('a', 0.82), { ...d('b', 0.85), selection: 'Over 0.5' }] };
  const details = { a: { granular_source: 'predictcamp' }, b: { granular_source: 'predictcamp' } };
  const { slips } = composeSlips({ report, details, externals: {} });
  assert.ok(!slips.some((s) => s.kind === 'value'));
  assert.ok(slips.every((s) => s.legs.every((l) => l.odds > 1)));
  const body = shortlistBody({ shortlist: [{ slug: 'a', selection: 'Under 4.5', prob: 0.8, council_prob: 0.8, odds: 1.25, odds_source: 'estimată', odds_estimated: true }], reserves: [] });
  assert.equal(body.rows[0].odds, 0); assert.equal(body.rows[0].odds_source, null);
});

test('composeSlips: builder cu 3 leguri pe piețe diferite, cota ~1.5–1.6 (13 dec 2026)', async () => {
  const { composeSlips } = await import('../src/bot/betsCompose.js');
  const sels = [['a', '1X'], ['b', 'Over 1.5'], ['c', 'BTTS Yes'], ['d', 'Under 4.5'], ['e', 'Under 3.5']];
  const mk = ([slug, selection]) => ({ slug, selection, verdict: 'confirmed', final_prob: 0.87, ballots: [{ prob: 0.87 }, { prob: 0.87 }, { prob: 0.87 }] });
  const report = { shortlist: sels.map(([slug, selection]) => ({ slug, selection, odds: 0 })), decisions: sels.map(mk) };
  const details = Object.fromEntries(sels.map(([s]) => [s, { granular_source: 'predictcamp' }]));
  const { slips } = composeSlips({ report, details, externals: {} });
  const b = slips.find((s) => s.kind === 'builder');
  assert.ok(b, 'există builder');
  assert.equal(b.legs.length, 3);
  assert.ok(b.total_odds >= 1.5 && b.total_odds <= 1.6, String(b.total_odds));
  const fams = b.legs.map((l) => l.selection.split(' ')[0]);
  assert.equal(new Set(fams).size, 3);
});

test('slipOptions: toate combinațiile, cu același leg în mai multe bilete și meciuri diferite în bilet', async () => {
  const { slipOptions, optionsMarkdown } = await import('../src/bot/slipOptions.js');
  const mk = (slug, selection, prob, odds = 0) => ({ slug, selection, prob, odds, odds_source: odds ? 'predictcamp' : null, council_support: 3, unvalidated: false });
  const eligible = [
    mk('a-vs-b', '1X', 0.88, 1.09), mk('c-vs-d', 'Over 1.5', 0.85), mk('e-vs-f', 'Over 1.5', 0.85, 1.18),
    mk('g-vs-h', '1X', 0.84, 1.12), mk('i-vs-j', 'Over 1.5', 0.82), mk('k-vs-l', '1X', 0.82),
    mk('a-vs-b', 'Over 1.5', 0.8), { ...mk('m-vs-n', 'AH 1 +1.5', 0.95), unvalidated: true },
  ];
  const o = slipOptions({ eligible, decisions: [{ slug: 'a-vs-b', selection: '1X', verdict: 'dropped' }] });
  assert.ok(o.counts.triples > 0 && o.in_target.length + o.near.length > 0);
  for (const t of [...o.in_target, ...o.near, ...o.doubles]) {
    const slugs = t.legs.map((l) => l.slug);
    assert.equal(new Set(slugs).size, slugs.length, 'meciuri diferite în bilet');
    assert.ok(!slugs.includes('m-vs-n'), 'piața nevalidată nu intră');
  }
  // „Peste 1.5” se repetă în bilete diferite: asta e permis.
  const over = [...o.in_target, ...o.near].filter((t) => t.legs.some((l) => l.selection === 'Over 1.5')).length;
  assert.ok(over >= 2);
  assert.equal(o.legs.find((l) => l.slug === 'a-vs-b' && l.selection === '1X').status, 'votat: dropped');
  assert.equal(o.legs.find((l) => l.slug === 'c-vs-d').status, 'fără vot orb');
  const md = optionsMarkdown({ ...o, published: [] }, new Map());
  for (let n = 1; n <= 5; n += 1) assert.match(md, new RegExp(`### Tabel ${n} `));
  assert.match(md, /\| Ora \(RO\) \| Liga \| Meci \|/);
});

test('T105/T106 (FR-007, FR-022): Tabelul 2 fără plafon de afișare; un leg în ≤ 3 bilete doar pe tabelele 3–5', async () => {
  const { slipOptions, optionsParts } = await import('../src/bot/slipOptions.js');
  const eligible = Array.from({ length: 30 }, (_, i) => ({ slug: `m${i}-vs-z`, selection: 'Over 1.5', prob: 0.8 + (i % 10) / 200, odds: 0, council_support: 3 }));
  const o = slipOptions({ eligible });
  assert.equal(o.legs.length, 30);
  const idx = new Map(eligible.map((p) => [p.slug, { home: p.slug, away: 'Z', league: 'Premier League', kickoff: '2026-12-21T18:00:00Z' }]));
  const parts = optionsParts({ ...o, published: [] }, idx);
  assert.equal(parts.all.split('\n').filter((l) => /^\| \w{3} \d\d\.\d\d,/.test(l)).length, 30);
  for (const table of [o.in_target, o.near, o.doubles]) {
    const use = new Map();
    for (const t of table) for (const l of t.legs) use.set(`${l.slug}|${l.selection}`, (use.get(`${l.slug}|${l.selection}`) ?? 0) + 1);
    assert.ok([...use.values()].every((n) => n <= 3));
    // aceeași linie în bilete diferite e permisă; într-un bilet meciurile sunt diferite
    for (const t of table) assert.equal(new Set(t.legs.map((l) => l.slug)).size, t.legs.length);
  }
  assert.ok(o.in_target.length + o.near.length + o.doubles.length > 12, 'nu mai există plafonul fix de 12 pe tabel');
});

test('T124 (FR-019, FR-020): tabelele de combinații — șansă din produs / din matrice + nota de corelație, „fără vot orb”, „est.”, fără plafon', async () => {
  const { slipOptions, optionsParts } = await import('../src/bot/slipOptions.js');
  const eligible = Array.from({ length: 8 }, (_, i) => ({ slug: `m${i}-vs-z`, selection: 'Over 1.5', prob: 0.8 + i / 100, odds: i === 0 ? 1.2 : 0, council_support: 3 }));
  const M = [[0.10, 0.10, 0.05], [0.15, 0.20, 0.10], [0.10, 0.10, 0.10]];
  const o = slipOptions({ eligible, decisions: [{ slug: 'm0-vs-z', selection: 'Over 1.5', verdict: 'confirmed' }], matrices: { 'm0-vs-z': { matrix: M, picks: ['1X', 'Over 1.5', 'BTTS Yes'] } }, tiers: new Map([['m1-vs-z', 'D']]) });
  assert.ok(o.combos.same_match.length >= 2);
  assert.ok(o.combos.multi.length >= 10, 'bilete de 4–5 leguri, fără plafon de 12');
  assert.ok(o.combos.multi.every((c) => c.legs.length >= 4));
  const idx = new Map(eligible.map((p) => [p.slug, { home: p.slug, away: 'Z', league: 'Premier League', kickoff: '2026-12-21T18:00:00Z' }]));
  const parts = optionsParts({ ...o, published: [] }, idx);
  assert.match(parts.same_match, /din matrice/);
  assert.match(parts.same_match, /\+1,3 pp/);
  assert.match(parts.same_match, /fără vot orb/);
  assert.match(parts.same_match, /est\./);
  assert.match(parts.multi, /șansă din produs/);
  assert.match(parts.multi, /fără vot orb/);
  assert.match(parts.multi, /est\./);
  assert.equal(parts.multi.split('\n').filter((l) => /^\| \S+ \d\d\.\d\d,|^\| — /.test(l)).length >= o.combos.multi.length, true);
  assert.equal(o.combos.multi.every((c) => c.publishable === false || c.legs.every((l) => l.vote_state === 'confirmat')), true);
});

test('T125: limita de calcul a combinațiilor de 4–5 leguri se spune în tabel', async () => {
  const { slipOptions: so, optionsParts: op } = await import('../src/bot/slipOptions.js');
  const eligible = Array.from({ length: 40 }, (_, i) => ({ slug: `liga-a${i}-vs-b${i}-2026-12-21`, selection: 'Over 1.5', prob: 0.8 + (i % 10) / 100, odds: 1.2, odds_source: 'x', council_prob: 0.8, status: 'x' }));
  const o = so({ eligible, decisions: [] });
  assert.ok(o.combos.multi_pool.used < o.combos.multi_pool.total);
  assert.match(op(o, new Map()).multi, /Limită de calcul: s-au combinat cele mai probabile \d+ din 40/);
  const small = so({ eligible: eligible.slice(0, 6), decisions: [] });
  assert.equal(small.combos.multi_pool.used, small.combos.multi_pool.total);
});
