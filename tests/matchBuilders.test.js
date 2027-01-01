// Spec 006: builderele PredictCamp. Fără rețea: răspunsuri reale scurtate (tests/fixtures/builders-sample.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as B from '../src/bot/matchBuilders.js';
import * as R from '../src/bot/builderResults.js';
import { ApiError } from '../src/dataFetcher.js';
import { detailStep, engineStep } from '../src/bot/betsPayloads.js';
import { check } from '../src/lib/betsApi.js';
import { buildInput } from '../src/bot/subq.js';
import { councilDossier } from '../src/bot/council.js';
import { marketMatrix } from '../src/bot/marketMatrix.js';
import { buildMatchRecord } from '../src/bot/matchPipeline.js';
import { tiersForMatches, scoreDetails } from '../src/bot/dataTier.js';
import { pickReasons } from '../src/bot/pickReasons.js';
import { dayReport, SECTION_TITLES } from '../src/bot/dayReport.js';

const FX = JSON.parse(readFileSync(new URL('./fixtures/builders-sample.json', import.meta.url), 'utf8'));
const clone = (x) => structuredClone(x);
const [BRUGGE, KORTRIJK, KILMARNOCK] = FX.list.builders;
const SLUG = BRUGGE.match.slug;
const NOW = new Date('2026-12-25T09:00:00Z');
const AFTER = new Date('2026-12-26T20:00:00Z');
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≉ ${b}`);
const fail = (status, code) => () => { throw new ApiError('x', { status, code }); };
const matches = FX.list.builders.map((b) => ({ slug: b.match.slug, kickoff: b.match.kickoff }));

/** Surse false care numără apelurile. */
const mk = (over = {}) => {
  const calls = [];
  const base = { listBuilders: () => clone(FX.list), getMatchBuilder: fail(404, 'MATCH_NOT_FOUND'), getBuilderModel: () => clone(FX.model), ...over };
  return { calls, sources: Object.fromEntries(Object.entries(base).map(([k, f]) => [k, async (...a) => { calls.push([k, ...a]); return f(...a); }])) };
};
const detailOf = (collected, extra = {}) => B.attachBuilders({ matches: Object.fromEntries(FX.list.builders.map((b) => [b.match.slug, {
  slug: b.match.slug, match: { home: b.match.home, away: b.match.away, league: b.match.competition, kickoff: b.match.kickoff }, granular_source: 'predictcamp', ...extra }])) }, collected);
const collect = (over, ms = matches) => B.collectBuilders({ sources: mk(over).sources, matches: ms, now: NOW });

test('procentele din API devin fracții, inclusiv 1%; prețurile și combinata rămân ale API-ului', () => {
  const b = B.normalizeBuilder(BRUGGE);
  assert.equal(b.status, 'ok');
  assert.deepEqual(b.legs.map((l) => [l.selection, l.prob, l.price]), [['Over 1.5', 0.84, 1.07], ['Corners Under 11.5', 0.59, 1.5]]);
  assert.equal(b.joint, 0.5);
  assert.equal(b.reference_price, 1.6);
  const low = clone(BRUGGE); low.builder.combined_probability = 1;
  assert.equal(B.normalizeBuilder(low).joint, 0.01);
});

test('șansa combinată nu se recalculează din leguri', () => {
  const x = clone(BRUGGE); x.builder.combined_probability = 57;
  assert.equal(B.normalizeBuilder(x).joint, 0.57); // produsul ar fi 0,4956
});

test('cota corectă 1/p și EV-ul, inclusiv negativ, pozitiv și fără preț', () => {
  assert.deepEqual(B.valueOf({ joint: 0.5, reference_price: 1.6 }), { fair_price: 2, ev_pct: -20 });
  assert.deepEqual(B.valueOf({ joint: 0.8, reference_price: 1.5 }), { fair_price: 1.25, ev_pct: 20 });
  assert.deepEqual(B.valueOf({ joint: 0.5, reference_price: null }), { fair_price: 2, ev_pct: null });
});

test('piețele API → vocabularul nostru; piața, partea sau linia necunoscută dau null, nu o ghicire', () => {
  const s = (market, selection, line = null) => B.selectionOf({ market, selection, line });
  assert.deepEqual([s('goals_total', 'under', 4.5), s('corners_total', 'over', 8.5), s('double_chance', '12'), s('btts', 'no'), s('result', 'home'), s('result', 'draw'), s('result', 'away')],
    ['Under 4.5', 'Corners Over 8.5', '12', 'BTTS No', '1', 'X', '2']);
  assert.deepEqual([s('shots_total', 'over', 3.5), s('goals_total', 'yes', 2.5), s('goals_total', 'over'), s('double_chance', '2X'), s('btts', 'over')], [null, null, null, null, null]);
});

test('ordinea legurilor nu contează; piața necunoscută se arată cu eticheta ei, neevaluată', () => {
  const sw = clone(BRUGGE); sw.builder.selections.reverse();
  assert.deepEqual(B.normalizeBuilder(sw).legs.map((l) => l.selection), ['Corners Under 11.5', 'Over 1.5']);
  const x = clone(BRUGGE); Object.assign(x.builder.selections[1], { market: 'shots_total', label: 'Șuturi – Peste 3.5' });
  const b = B.normalizeBuilder(x);
  assert.equal(b.status, 'ok');
  assert.deepEqual(B.compareLeg(b.legs[1], null), { status: 'neevaluat', note: 'piață necunoscută' });
  assert.equal(R.gradeLeg(b.legs[1].selection, {}).verdict, 'unresolved');
});

test('formă stricată ⇒ failed cu motiv, fără excepție', () => {
  for (const bad of [null, {}, { available: true, builder: null }, { builder: { selections: BRUGGE.builder.selections.slice(0, 1), combined_probability: 50 } },
    { builder: { ...BRUGGE.builder, combined_probability: null } }, { builder: { ...BRUGGE.builder, combined_probability: 150 } }]) assert.equal(B.normalizeBuilder(bad).status, 'failed');
});

test('colectare: un apel pe zi (București), nimic pe meci când toate sunt listate', async () => {
  const { sources, calls } = mk();
  const r = await B.collectBuilders({ sources, matches, now: NOW });
  assert.deepEqual(calls, [['getBuilderModel'], ['listBuilders', { date: '2026-12-26' }]]);
  assert.ok(matches.every((m) => r.matches[m.slug].status === 'ok'));
  assert.equal(B.bucharestDay('2026-12-26T22:30:00Z'), '2026-12-27'); // 00:30 în România
  assert.equal(B.bucharestDay(null), null);
});

test('meci nelistat: se cere motivul; fără oră se întreabă direct pe meci', async () => {
  const { sources, calls } = mk({ getMatchBuilder: () => ({ available: false, detailed_reason: 'stale_prices', builder: null }) });
  const r = await B.collectBuilders({ sources, matches: [...matches, { slug: 'altul', kickoff: matches[0].kickoff }, { slug: 'fara-ora', kickoff: null }], now: NOW });
  assert.deepEqual(calls.filter((c) => c[0] === 'getMatchBuilder').map((c) => c[1]), ['altul', 'fara-ora']);
  assert.equal(r.matches.altul.reason, 'prețuri prea vechi');
  const pub = await collect({ getMatchBuilder: () => ({ available: false, reason: 'no_builder', builder: null }) }, [{ slug: 'altul', kickoff: matches[0].kickoff }]);
  assert.equal(pub.matches.altul.reason, 'fără builder publicat');
});

test('BUILDERS_OFF, meci anulat, 500 și listă fără formă: motiv pe fiecare meci, nicio excepție', async () => {
  const { sources, calls } = mk({ listBuilders: fail(404, 'BUILDERS_OFF'), getBuilderModel: fail(404, 'BUILDERS_OFF') });
  const off = await B.collectBuilders({ sources, matches, now: NOW });
  assert.equal(calls.length, 2, 'fără apeluri pe meci când builderele sunt oprite');
  assert.ok(matches.every((m) => off.matches[m.slug].reason === 'builderele sunt oprite pe PredictCamp'));
  assert.equal(off.model.status, 'unavailable');
  const one = [{ slug: 'x', kickoff: matches[0].kickoff }];
  const cancelled = (await collect({ getMatchBuilder: fail(422, 'FIXTURE_NOT_PLAYABLE') }, one)).matches.x;
  assert.equal(cancelled.status, 'unavailable');
  assert.match(cancelled.reason, /nu se joacă/);
  assert.equal((await collect({ listBuilders: fail(500) }, one)).matches.x.status, 'failed');
  assert.equal((await collect({ listBuilders: () => ({}) }, one)).matches.x.status, 'failed');
});

test('nu e sursă și nu pleacă nicăieri: aceeași matrice, clasă, dosar, fișă SubQ și motive cu sau fără builder', async () => {
  const base = { granular_source: 'predictcamp', goals_usable: true, totals_goals: { lines: { 1.5: 80, 2.5: 60 } }, monte_carlo: { home: 50, draw: 25, away: 25, over25: 58, btts: 55 }, own: { home: 50, draw: 25, away: 25, over15: 78, over25: 55, over35: 30, btts: 52 } };
  const withB = detailOf(await collect(), base).matches[SLUG];
  const { builder, ...without } = withB;
  assert.equal(builder.status, 'ok');
  const cand = { slug: SLUG, match: withB.match, market_odds: [1.5, 4.5, 6.5] };
  const pick = { selection: 'Over 1.5', prob: 0.8 };
  for (const f of [
    (d) => marketMatrix({ detail: d, candidate: cand }),
    (d) => buildMatchRecord({ slug: SLUG, candidate: cand, detail: d, external: null, now: NOW.getTime() }),
    (d) => councilDossier(d),
    (d) => buildInput({ detail: d, teams: null, external: null }),
    (d) => detailStep(d),
    (d) => pickReasons({ selection: 'Over 1.5', detail: d, pick, external: null }),
    (d) => scoreDetails({ [SLUG]: d }),
    (d) => tiersForMatches({ [SLUG]: d }),
  ]) assert.deepEqual(f(withB), f(without));
  const body = detailStep(withB);
  check('step', body); check('step-detail', body.payload);
  assert.equal('builder' in body.payload.sheet, false);
  assert.ok(!JSON.stringify([body, engineStep(cand)]).includes('builder_v3'));
});

test('mărimea fișei trimise nu se schimbă, oricât de mare e builderul', () => {
  const d = { granular_source: 'predictcamp', routes: {} };
  assert.equal(JSON.stringify(detailStep({ ...d, builder: { status: 'ok', x: 'y'.repeat(50000) } })), JSON.stringify(detailStep(d)));
});

test('compararea legului: de acord / nu e de acord / neevaluat, cu pragul de 15 pp', () => {
  const leg = { selection: 'Over 1.5', prob: 0.84 };
  const row = (prob_eval, sources_n = 3) => ({ prob_eval, sources_n });
  assert.equal(B.compareLeg(leg, row(0.70)).status, 'de acord');
  assert.equal(B.compareLeg(leg, row(0.69)).status, 'nu e de acord'); // exact 15 pp
  assert.equal(B.compareLeg(leg, row(0.99)).status, 'nu e de acord'); // și când noi suntem mai sus
  assert.equal(B.compareLeg(leg, row(0.8, 1)).status, 'neevaluat');
  assert.deepEqual(B.compareLeg(leg, { prob_eval: null, sources_n: 0, granular: { freq_pct: 62, calibrated: false } }), { status: 'neevaluat', note: 'doar granular brut 62%' });
  assert.equal(B.compareLeg(leg, null).status, 'neevaluat');
});

test('validarea: „nevalidat încă" fără test final, cifre când există, necunoscut când modelul nu răspunde', () => {
  const m = B.normalizeModel({ ok: true, data: FX.model });
  assert.equal(m.market_weight, 0.791);
  assert.match(B.validationText(m), /nevalidat încă.*test final: 0 buildere; live: 0 buildere/);
  const live = B.normalizeModel({ ok: true, data: { ...FX.model, live: { builders: 40, stated_probability: 54, observed_probability: 50 } } });
  assert.match(B.validationText(live), /nevalidat încă.*live: 40 buildere, declarat 54%, observat 50%/);
  const held = B.normalizeModel({ ok: true, data: { ...FX.model, backtest: { builders: 2000, stated_probability: 55, observed_probability: 54 } } });
  assert.doesNotMatch(B.validationText(held), /nevalidat/);
  assert.match(B.validationText({ status: 'failed', reason: 'HTTP 500' }), /necunoscută \(HTTP 500\)/);
});

test('secțiunea 11: rânduri cronologice, EV negativ la vedere, versiune, fără slug-uri; meciurile fără builder au motiv', async () => {
  const detail = detailOf(await collect());
  detail.matches['x-a-vs-b-2026-12-26'] = { match: { home: 'A', away: 'B', kickoff: '2026-12-26T10:00:00Z' }, builder: { status: 'unavailable', code: 'stale_prices', reason: 'prețuri prea vechi' } };
  detail.matches['x-c-vs-d-2026-12-26'] = { error: 'nu e în raport' };
  const records = { [SLUG]: { markets: [{ selection: 'Over 1.5', prob_eval: 0.8, sources_n: 3 }] } };
  const s = B.buildersSection({ detail, records, decisions: [{ slug: SLUG, selection: 'Over 1.5', verdict: 'confirmed' }] });
  assert.equal(s.n, 11);
  const rows = s.md.split('\n').filter((l) => /^\| \S+ \d\d\.12/.test(l));
  assert.equal(rows.length, 3);
  assert.match(rows[0], /Club Brugge KV – Sporting Charleroi \| Goluri – Peste 1.5 84% — de acord \(noi 80%; votul nostru: confirmed\) \| Cornere – Sub 11.5 59% — neevaluat \(fără sursă la noi\) \| 50% \| 1.6 \| 2 \| -20% \|/);
  assert.match(rows[2], /Kilmarnock/);
  assert.match(s.md, /builder_v3-early-7a6f0bd8 — \*\*nevalidat încă\*\*/);
  assert.match(s.md, /ponderea 0\.79/);
  assert.match(s.md, /prețuri prea vechi \(1\): A – B/);
  assert.match(s.md, /necolectat \(1\)/);
  assert.match(s.md, /EV pozitiv: 0 din 3/);
  assert.doesNotMatch(s.md, /-vs-/);
});

test('secțiunea fără prețuri (cheie publică), cu rotație, meci scos și fără nicio colectare', async () => {
  const list = clone(FX.list);
  for (const b of list.builders) { for (const k of ['reference_price', 'reference_price_note', 'bookmakers', 'alternatives']) delete b.builder[k]; for (const l of b.builder.selections) { delete l.price; delete l.price_checked_at; } }
  const model = clone(FX.model); delete model.rules;
  const detail = detailOf(await collect({ listBuilders: () => list, getBuilderModel: () => model }));
  const k = KORTRIJK.match.slug; // 1X + Sub 4.5
  const md = B.buildersSection({ detail, externals: { [k]: { rotation: [{ team: 'home', level: 'heavy' }] } }, active: [SLUG, k] }).md;
  assert.match(md, /50% \| — \| 2 \| — \(fără preț\)/);
  assert.match(md, /Fără prețuri .*EV necunoscut/);
  assert.match(md.split('\n').find((l) => l.includes('Kortrijk')), /rotație masivă/);
  assert.match(md.split('\n').find((l) => l.includes('Kilmarnock')), /nu mai e în joc/);
  assert.doesNotMatch(md.split('\n').find((l) => l.includes('Brugge KV')), /⛔/);
  assert.match(B.buildersSection({ detail: { matches: { a: {} } } }).md, /nu au fost colectate/);
  assert.match(B.buildersSection({ detail: null }).md, /nu au fost colectate/);
});

test('raportul zilei primește secțiunea 11 după limitele serverului', () => {
  const r = dayReport({ date: '2026-12-26', funnel: null, extra: [{ n: 11, md: 'TEXT' }] });
  assert.ok(r.markdown.endsWith(`## 11. ${SECTION_TITLES[11]}\n\nTEXT`));
});

/** matchDetail real pe un API fals local: `/builders*` din fixture, restul 404. */
async function runDetail(handlers, extra = [], onRequest = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), 'bld-'));
  const hits = [];
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    const key = Object.keys(handlers).find((k) => p.endsWith(k));
    if (/builder/.test(p)) hits.push(p);
    onRequest(dir, p);
    const [code, body] = key ? handlers[key] : [404, { error: 'nf', code: 'NOT_FOUND' }];
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const report = join(dir, 'report.json');
  writeFileSync(report, JSON.stringify({ candidates: [{ slug: SLUG, match: { home: 'Club Brugge KV', away: 'Sporting Charleroi', league: 'First Division A', kickoff: '2099-12-26T12:30:00Z' } }], excluded: [] }));
  try {
    const run = await new Promise((resolve) => execFile(process.execPath, [fileURLToPath(new URL('../scripts/matchDetail.js', import.meta.url)), `--report=${report}`, '--all', `--out=${join(dir, 'detail.json')}`, `--builders-dir=${join(dir, 'store')}`, '--no-bots', ...extra],
      { cwd: dir, env: { ...process.env, PREDICTCAMP_API_BASE_URL: `http://127.0.0.1:${server.address().port}`, PREDICT_KEY: 'test', API_RETRIES: '0' }, timeout: 20000 },
      (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stderr })));
    const file = (f) => (existsSync(join(dir, f)) ? JSON.parse(readFileSync(join(dir, f), 'utf8')) : null);
    return { ...run, hits, out: file('detail.json'), builders: file('detail-builders.json'), stored: existsSync(join(dir, 'store')) };
  } finally { server.close(); }
}

test('R4: matchDetail scrie builderele în fișierul lor, nu în detail.json; oprit sau `--no-routes`, fișa iese la fel', async () => {
  const later = clone(BRUGGE); later.match.kickoff = '2099-12-26T12:30:00Z';
  const on = await runDetail({ '/builders/model': [200, FX.model], '/builders': [200, { ...FX.list, builders: [later] }] });
  assert.equal(on.code, 0, on.stderr);
  assert.equal(on.builders.matches[SLUG].joint, 0.5);
  assert.equal(on.builders.model.version, FX.model.model_version);
  assert.equal(on.stored, true);
  assert.ok(!JSON.stringify(on.out).includes('builder'), 'validatorii și votanții primesc calea lui detail.json');
  const OFF = [404, { error: 'off', code: 'BUILDERS_OFF' }];
  const off = await runDetail({ '/builders/model': OFF, '/builders': OFF });
  assert.equal(off.code, on.code);
  assert.equal(off.builders.matches[SLUG].code, 'BUILDERS_OFF');
  assert.equal(off.stored, false);
  const none = await runDetail({}, ['--no-routes']);
  assert.deepEqual(none.hits, []);
  assert.equal(none.builders, null);
});

// ---- Reglarea ----
const stats = (h, a, ch = 5, ca = 4, over = {}) => ({ status: 'FINISHED', match_duration: 'REGULAR', score_home: h, score_away: a, stats: { corners_home: ch, corners_away: ca }, ...over });
const rowOf = (item) => ({ slug: item.match.slug, match: item.match, ...B.normalizeBuilder(item) });

test('reglare din statistica oficială: goluri, cornere, dublă șansă, BTTS', () => {
  assert.equal(R.gradeBuilder(rowOf(BRUGGE), stats(1, 1, 6, 5)).verdict, 'won'); // 2 goluri, 11 cornere
  assert.equal(R.gradeBuilder(rowOf(BRUGGE), stats(1, 1, 7, 5)).verdict, 'lost'); // 12 cornere
  assert.equal(R.gradeBuilder(rowOf(KORTRIJK), stats(0, 1)).verdict, 'lost'); // 1X
  assert.equal(R.gradeBuilder(rowOf(KILMARNOCK), stats(2, 1)).verdict, 'won'); // 12 + Peste 2.5
  assert.equal(R.gradeLeg('BTTS Yes', stats(1, 0)).verdict, 'lost');
});

test('nerezolvat, niciodată ghicit: anulat, prelungiri, cornere sau scor lipsă', () => {
  const g = (s) => R.gradeBuilder(rowOf(BRUGGE), s).verdict;
  assert.equal(g(stats(1, 1, 5, 4, { status: 'CANCELLED' })), 'unresolved');
  assert.equal(g(stats(2, 1, 5, 4, { match_duration: 'EXTRA_TIME' })), 'unresolved');
  assert.equal(g(stats(1, 1, null, 4)), 'unresolved');
  assert.equal(g(stats(null, null)), 'unresolved');
  assert.equal(g(null), 'unresolved');
});

test('salvare: ultima citire dinainte de start câștigă; după start nu se mai rescrie; rezultatul API nu intră în ce am arătat', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bld-'));
  const detail = detailOf(await collect());
  assert.equal(R.saveBuilders(detail, { root, now: NOW }), 3);
  detail.matches[SLUG].builder.joint = 0.52;
  R.saveBuilders(detail, { root, now: NOW });
  detail.matches[SLUG].builder = { ...detail.matches[SLUG].builder, joint: 0.99, frozen: true, result: 'won' };
  assert.equal(R.saveBuilders(detail, { root, now: AFTER }), 0);
  const row = R.readStore(root).find((r) => r.slug === SLUG);
  assert.equal(row.joint, 0.52);
  assert.equal('result' in row, false);
  const late = mkdtempSync(join(tmpdir(), 'bld-'));
  assert.equal(R.saveBuilders(detail, { root: late, now: AFTER }), 1, 'fără citire anterioară, doar builderul înghețat');
});

test('settle + raport: rata observată, diferența raportată și nenumărată, starea recitită, eroarea nu șterge verdictul', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bld-'));
  R.saveBuilders(detailOf(await collect()), { root, now: NOW });
  const list = clone(FX.list);
  list.builders[0].builder.result = 'won';
  list.builders[1].builder.result = 'won'; // oficial: pierdut ⇒ diferență
  const getMatch = async (slug) => ({ slug, match_date: FX.list.builders.find((b) => b.match.slug === slug).match.kickoff });
  const byslug = { [SLUG]: stats(1, 1), [KORTRIJK.match.slug]: stats(0, 1), [KILMARNOCK.match.slug]: stats(1, 0) };
  const sources = { getMatch, getMatchBuilder: fail(404, 'NO_DATA_SOURCE'), listBuilders: async () => list, getMatchStats: async (s) => byslug[s] };
  assert.equal((await R.settleBuilders({ sources, root, now: NOW })).checked, 0, 'înainte de start nu se reglează');
  assert.deepEqual(await R.settleBuilders({ sources, root, now: new Date('2026-12-26T19:00:00Z') }), { checked: 2, errors: [], notes: [] }, 'Kilmarnock a început la 17:45Z: încă în joc');
  const NEXT = new Date('2026-12-27T10:00:00Z');
  await R.settleBuilders({ sources, root, now: NEXT });
  const s = R.summarizeBuilders(R.readStore(root));
  assert.deepEqual(s.states, { won: 1, discrepancy: 1, lost: 1 });
  assert.equal(s.all.n, 2);
  close(s.all.stated, (0.5 + 0.57) / 2);
  close(s.all.observed, 0.5);
  close(s.all.brier, (0.25 + 0.57 ** 2) / 2);
  close(s.all.return_at_reference, (0.6 - 1) / 2);
  const md = R.resultsMarkdown(s);
  assert.match(md, /⚠ KV Kortrijk|⚠ Kortrijk/);
  assert.match(md, /Eșantion mic/);
  // Verdictul complet (Brugge) nu se recitește; celelalte da. O cădere de rețea nu le strică.
  const down = { getMatch, getMatchBuilder: fail(500), listBuilders: fail(500), getMatchStats: async () => { throw new ApiError('x', { status: 503 }); } };
  const again = await R.settleBuilders({ sources: down, root, now: NEXT });
  assert.equal(again.checked, 2);
  assert.equal(again.errors.length, 2, 'fără statistică nu se mai citește lista');
  assert.deepEqual(R.summarizeBuilders(R.readStore(root)).states, s.states);
  assert.match(R.resultsMarkdown(R.summarizeBuilders([])), /0 buildere reținute/);
});

test('builder schimbat după ce l-am arătat: verdictul PredictCamp e despre altă pereche, nu se compară', () => {
  const other = clone(BRUGGE); other.builder.selections[1].line = 10.5; other.builder.result = 'lost';
  assert.deepEqual(R.platformResult(rowOf(BRUGGE), other), { state: 'changed' });
  assert.deepEqual(R.platformResult(rowOf(BRUGGE), BRUGGE), { state: 'pending' });
  assert.deepEqual(R.platformResult(rowOf(BRUGGE), undefined), { state: 'missing' });
});

// ---- Review 1 ----
const NEXT = new Date('2026-12-27T10:00:00Z');
const root0 = () => mkdtempSync(join(tmpdir(), 'bld-'));
/** Un magazin cu builderele date și surse pentru reglare; `over` schimbă o sursă. */
async function store(items = [KORTRIJK]) {
  const root = root0();
  const detail = detailOf(await collect());
  detail.matches = Object.fromEntries(items.map((b) => [b.match.slug, detail.matches[b.match.slug]]));
  R.saveBuilders(detail, { root, now: NOW });
  return { root, detail };
}
const kickoffOf = (slug) => FX.list.builders.find((b) => b.match.slug === slug)?.match.kickoff;
const src = (over = {}) => ({ getMatch: async (slug) => ({ slug, match_date: kickoffOf(slug) }), getMatchStats: async () => stats(0, 1),
  listBuilders: async () => ({ builders: [] }), getMatchBuilder: async () => { throw new ApiError('x', { status: 404, code: 'NO_DATA_SOURCE' }); }, ...over });
const throws = (status, code) => async () => { throw new ApiError('x', { status, code }); };
const won = (item) => { const x = clone(item); x.builder.result = 'won'; return x; };
const states = (root) => R.summarizeBuilders(R.readStore(root)).states;

test('R1: prima citire căzută pe meci oprește restul apelurilor; o listă căzută nu dă apeluri pe meci, nici pentru meciurile fără oră', async () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ slug: `m${i}`, kickoff: matches[0].kickoff }));
  const timeout = () => { throw new DOMException('This operation was aborted', 'AbortError'); };
  const a = mk({ getMatchBuilder: timeout });
  const r = await B.collectBuilders({ sources: a.sources, matches: many, now: NOW });
  assert.equal(a.calls.filter((c) => c[0] === 'getMatchBuilder').length, 1);
  assert.ok(many.every((m) => r.matches[m.slug].status === 'failed'));
  const b = mk({ listBuilders: fail(503), getMatchBuilder: timeout });
  await B.collectBuilders({ sources: b.sources, matches: [...many, { slug: 'fara-ora', kickoff: null }], now: NOW });
  assert.equal(b.calls.filter((c) => c[0] === 'getMatchBuilder').length, 0);
  // Un motiv clar nu oprește nimic: fiecare meci își primește motivul.
  const c = mk({ getMatchBuilder: fail(404, 'NO_DATA_SOURCE') });
  await B.collectBuilders({ sources: c.sources, matches: many, now: NOW });
  assert.equal(c.calls.filter((x) => x[0] === 'getMatchBuilder').length, 30);
});

test('R1: detail.json e pe disc înainte de primul apel pentru buildere', async () => {
  let seen = null;
  const run = await runDetail({ '/builders/model': [200, FX.model], '/builders': [200, FX.list] }, [], (dir, p) => { if (/builder/.test(p) && seen === null) seen = existsSync(join(dir, 'detail.json')); });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(seen, true);
});

test('R2: lista /builders căzută la o reglare ulterioară nu șterge verdictul PredictCamp', async () => {
  const { root } = await store();
  await R.settleBuilders({ root, now: NEXT, sources: src({ listBuilders: async () => ({ builders: [won(KORTRIJK)] }) }) });
  assert.deepEqual(states(root), { discrepancy: 1 });
  const r = await R.settleBuilders({ root, now: NEXT, sources: src({ listBuilders: throws(503), getMatchBuilder: throws(503) }) });
  assert.deepEqual(states(root), { discrepancy: 1 });
  assert.equal(r.errors.length, 1);
});

test('R3: meci mutat cu peste o oră: nerezolvat definitiv, „reprogramat”, chiar dacă s-a jucat', async () => {
  const { root } = await store();
  let calls = 0;
  const moved = src({ getMatch: async (slug) => { calls += 1; return { slug: slug.replace('12-26', '01-05'), match_date: '2027-01-05T17:00:00Z' }; }, getMatchStats: async () => stats(1, 0) });
  for (const now of [NEXT, new Date('2027-01-06T10:00:00Z')]) await R.settleBuilders({ root, now, sources: moved });
  assert.deepEqual(states(root), { unresolved: 1 });
  assert.equal(R.readStore(root)[0].settlement.official.reason, 'reprogramat');
  assert.equal(calls, 1, 'definitiv: nu se mai citește');
});

test('R3: ora curentă necunoscută (cădere, 404 sau fără dată): rămâne în așteptare; o întârziere sub o oră se reglează', async () => {
  for (const getMatch of [throws(503), throws(404, 'NOT_FOUND'), async (slug) => ({ slug })]) {
    const { root } = await store();
    await R.settleBuilders({ root, now: NEXT, sources: src({ getMatch }) });
    assert.deepEqual(states(root), { pending: 1 });
  }
  const { root } = await store();
  await R.settleBuilders({ root, now: NEXT, sources: src({ getMatch: async (slug) => ({ slug, match_date: new Date(Date.parse(KORTRIJK.match.kickoff) + 40 * 60000).toISOString() }) }) });
  assert.deepEqual(states(root), { lost: 1 });
});

test('R3: statistica necitibilă lasă meciul în așteptare; după 3 căderi la rând reglarea se oprește', async () => {
  const { root } = await store(FX.list.builders);
  const copy = JSON.parse(readFileSync(join(root, `${SLUG}.json`), 'utf8'));
  for (const slug of ['z1', 'z2']) writeFileSync(join(root, `${slug}.json`), JSON.stringify({ ...copy, slug }));
  let n = 0;
  const r = await R.settleBuilders({ root, now: NEXT, sources: src({ getMatch: async (slug) => ({ slug, match_date: kickoffOf(slug) ?? copy.kickoff }), getMatchStats: async () => { n += 1; throw new ApiError('x', { status: 503 }); } }) });
  assert.deepEqual(states(root), { pending: 5 });
  assert.equal(n, 3);
  assert.match(r.errors.at(-1), /mă opresc/);
});

test('R5: builderul care lipsește din lista zilei (max. 100) se citește pe meci, cu oprire la prima cădere', async () => {
  const { root } = await store();
  const asked = [];
  await R.settleBuilders({ root, now: NEXT, sources: src({ getMatchBuilder: async (slug) => { asked.push(slug); return won(KORTRIJK); } }) });
  assert.deepEqual(asked, [KORTRIJK.match.slug]);
  assert.deepEqual(states(root), { discrepancy: 1 });
  const all = await store(FX.list.builders);
  let n = 0;
  await R.settleBuilders({ root: all.root, now: NEXT, sources: src({ getMatchBuilder: async () => { n += 1; throw new ApiError('x', { status: 503 }); } }) });
  assert.equal(n, 1);
});

test('R6: builder retras înainte de start: marcat, nereglat; o citire căzută sau buildere oprite nu retrag nimic; o pereche nouă îl readuce', async () => {
  const { root, detail } = await store();
  const slug = KORTRIJK.match.slug;
  const good = detail.matches[slug].builder;
  const save = (builder, now = NOW) => { detail.matches[slug].builder = builder; R.saveBuilders(detail, { root, now }); };
  save({ status: 'failed', code: 'HTTP 503', reason: 'HTTP 503' });
  save({ status: 'unavailable', code: 'BUILDERS_OFF', reason: 'oprite' });
  save({ status: 'unavailable', code: 'stale_prices', reason: 'prețuri prea vechi' }, AFTER);
  assert.deepEqual(states(root), { pending: 1 });
  save({ status: 'unavailable', code: 'stale_prices', reason: 'prețuri prea vechi' });
  assert.deepEqual(states(root), { withdrawn: 1 });
  assert.equal((await R.settleBuilders({ root, now: NEXT, sources: src() })).checked, 0);
  assert.match(R.resultsMarkdown(R.summarizeBuilders(R.readStore(root))), /1 retrase/);
  save(good);
  assert.deepEqual(states(root), { pending: 1 });
});

test('R7: un fișier stricat e sărit cu avertisment, nu rescris și nu oprește reglarea; scrierea nu lasă fișiere temporare', async () => {
  const { root, detail } = await store(FX.list.builders.slice(0, 2));
  const bad = join(root, `${SLUG}.json`);
  writeFileSync(bad, '{"slug":');
  writeFileSync(join(root, 'gol.json'), 'null');
  const warned = [];
  assert.equal(R.readStore(root, (m) => warned.push(m)).length, 1);
  assert.equal(warned.length, 2);
  assert.equal(R.saveBuilders(detail, { root, now: NOW, warn: () => {} }), 1);
  assert.equal(readFileSync(bad, 'utf8'), '{"slug":');
  const r = await R.settleBuilders({ root, now: NEXT, sources: src(), warn: () => {} });
  assert.equal(r.checked, 1);
  assert.deepEqual(readdirSync(root).filter((f) => !f.endsWith('.json')), []);
});

test('R8: timeout-ul se citește ca timeout, nu „20”; ordinea legurilor nu face un builder „schimbat”', async () => {
  const r = await collect({ listBuilders: () => { throw new DOMException('This operation was aborted', 'AbortError'); } });
  assert.match(r.matches[SLUG].reason, /timp/);
  const x = won(BRUGGE); x.builder.selections.reverse();
  assert.deepEqual(R.platformResult(rowOf(BRUGGE), x), { state: 'graded', result: 'won' });
});

// ---- Goluri + cartonașe (PredictCamp spec 189) ----
/** Brugge: Over 1.5 + Cards Under 5.5, cum îl dă API-ul pe perechea goals_cards (fără preț). */
const cardsItem = () => {
  const x = clone(BRUGGE);
  Object.assign(x.builder.selections[1], { market: 'cards_total', selection: 'under', line: 5.5, label: 'Cartonașe – Sub 5.5', price: null, price_checked_at: null, depends_on_referee: true });
  for (const k of ['reference_price', 'reference_price_note']) delete x.builder[k];
  return x;
};
const cards = (yh, ya, rh = 0, ra = 0, over = {}) => ({ ...stats(1, 1), stats: { yellow_cards_home: yh, yellow_cards_away: ya, red_cards_home: rh, red_cards_away: ra }, ...over });
const LATE = new Date('2026-12-28T12:00:00Z'); // ~48 h după start
const OVER72 = new Date('2026-12-30T12:00:00Z');

test('cartonașe: selecția are nume în text; fără preț nu apar EV, preț de referință sau randament', () => {
  assert.equal(B.selectionOf({ market: 'cards_total', selection: 'under', line: 5.5 }), 'Cards Under 5.5');
  const b = B.normalizeBuilder(cardsItem());
  assert.deepEqual(b.legs.map((l) => [l.selection, l.price]), [['Over 1.5', 1.07], ['Cards Under 5.5', null]]);
  assert.equal(B.valueOf(b).ev_pct, null);
  const md = B.buildersSection({ detail: { matches: { [SLUG]: { match: { home: 'A', away: 'B' }, builder: { ...b, collected_at: NOW.toISOString() } } } } }).md;
  assert.match(md, /Cartonașe – Sub 5\.5/);
  assert.match(md, /\| 50% \| — \| 2 \| — \(fără preț\) \|/);
});

test('secțiunea 11: ponderea pieței nu e pretinsă pentru jumătatea de cartonașe', () => {
  const model = B.normalizeModel({ ok: true, data: FX.model });
  const md = (item) => B.buildersSection({ detail: { builders: { model }, matches: { [SLUG]: { match: {}, builder: { ...B.normalizeBuilder(item), collected_at: NOW.toISOString() } } } } }).md;
  assert.match(md(cardsItem()), /ponderea 0\.79 doar pe selecțiile cu preț; cartonașele nu au preț de piață/);
  assert.doesNotMatch(md(BRUGGE), /cartonașele nu au preț/);
});

test('cartonașe: galbene + roșii din /stats; al doilea galben numărat o dată (cifre reale, Getafe – Levante, 20 dec 2026)', () => {
  // Evenimente: 4 galbene gazdă; oaspeți 3 galbene + 1 al doilea galben. /stats: Y 4-3, R 0-1 = 8, ca site-ul.
  const real = cards(4, 3, 0, 1);
  assert.equal(R.gradeLeg('Cards Over 7.5', real).verdict, 'won');
  assert.equal(R.gradeLeg('Cards Over 8.5', real).verdict, 'lost');
  const row = rowOf(cardsItem());
  assert.equal(R.gradeBuilder(row, cards(2, 3), LATE).verdict, 'won'); // 5 < 5,5
  assert.equal(R.gradeBuilder(row, cards(3, 3), LATE).verdict, 'lost');
});

test('cartonașe: număr lipsă sau citit prea devreme rămâne deschis; prelungiri = anulat; după 72 h fără număr = anulat', () => {
  const row = rowOf(cardsItem());
  const g = (s, now) => R.gradeBuilder(row, s, now).verdict;
  assert.equal(g(cards(2, 3, null, 0), LATE), 'unresolved');
  assert.equal(g(cards(2, 3), new Date('2026-12-26T16:00:00Z')), 'unresolved', 'site-ul citește cartonașele la cel puțin 24 h după start');
  assert.equal(g(cards(2, 3, 0, 0, { match_duration: 'EXTRA_TIME' }), new Date('2026-12-26T16:00:00Z')), 'void');
  assert.equal(g(cards(null, null), OVER72), 'void');
  assert.equal(g(cards(2, 3, 0, 0, { match_duration: null }), OVER72), 'void');
  assert.equal(g(cards(2, 3), OVER72), 'won', 'un număr care se poate decide se decide și după 72 h');
  // Celelalte buildere: neschimbat.
  assert.equal(R.gradeBuilder(rowOf(BRUGGE), stats(1, 1, null, 4), OVER72).verdict, 'unresolved');
  assert.equal(R.gradeBuilder(rowOf(BRUGGE), stats(2, 1, 5, 4, { match_duration: 'EXTRA_TIME' }), OVER72).verdict, 'unresolved');
});

test('cartonașe: fără număr după 72 h builderul se închide anulat și nu se mai recitește', async () => {
  for (const getMatchStats of [async () => cards(null, null), throws(422, 'STATS_NOT_AVAILABLE')]) {
    const root = root0();
    writeFileSync(join(root, `${SLUG}.json`), JSON.stringify(rowOf(cardsItem())));
    const item = cardsItem(); item.builder.result = 'void';
    const sources = src({ getMatchStats, listBuilders: async () => ({ builders: [item] }) });
    await R.settleBuilders({ root, now: LATE, sources });
    assert.deepEqual(states(root), { unresolved: 1 });
    await R.settleBuilders({ root, now: OVER72, sources });
    assert.deepEqual(states(root), { void: 1 });
    assert.equal((await R.settleBuilders({ root, now: OVER72, sources })).checked, 0);
    const s = R.summarizeBuilders(R.readStore(root));
    assert.equal(s.all.n, 0);
    assert.match(R.resultsMarkdown(s), /1 anulate/);
  }
});

test('cartonașe: anulat fără verdict PredictCamp se recitește; un verdict diferit venit târziu e raportat, apoi îndreptat', async () => {
  const root = root0();
  writeFileSync(join(root, `${SLUG}.json`), JSON.stringify(rowOf(cardsItem())));
  const item = (result) => { const x = cardsItem(); if (result) x.builder.result = result; return x; };
  const run = async (now, listBuilders) => { const r = await R.settleBuilders({ root, now, sources: src({ getMatchStats: async () => cards(null, null), listBuilders }) }); return [r.checked, states(root)]; };
  assert.deepEqual(await run(OVER72, throws(503, 'X')), [1, { void: 1 }]);
  assert.deepEqual(await run(OVER72, async () => ({ builders: [item(null)] })), [1, { void: 1 }]);
  assert.deepEqual(await run(OVER72, async () => ({ builders: [item('won')] })), [1, { discrepancy: 1 }]);
  assert.deepEqual(await run(OVER72, async () => ({ builders: [item('void')] })), [1, { void: 1 }]);
  assert.equal((await run(OVER72, async () => ({ builders: [item('void')] })))[0], 0);
});

test('cartonașe: limita e exact 72 h de la start', () => {
  const row = rowOf(cardsItem());
  const at = (h) => R.gradeBuilder(row, cards(null, null), new Date(Date.parse(row.kickoff) + h * 3600000)).verdict;
  assert.deepEqual([at(71.9), at(72)], ['unresolved', 'void']);
});

test('arbitru schimbat: motivul are text', () => assert.match(B.reasonText('referee_changed'), /arbitrul s-a schimbat/));

test('cartonașe: tipul de pereche și randamentul (fără preț nu intră)', () => {
  const settled = { ...rowOf(cardsItem()), settlement: { official: { verdict: 'won' }, platform: { state: 'pending' } } };
  const s = R.summarizeBuilders([settled]);
  assert.deepEqual(Object.keys(s.by_pair), ['cartonașe + goluri']);
  assert.deepEqual([s.all.priced, s.all.return_at_reference], [0, null]);
});
