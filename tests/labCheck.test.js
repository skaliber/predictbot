import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  activeLabModels, labLeagueIndex, normalizeMatchLab, labProb, labSignal, labFlags, labReasons, blindLab, labFile, attachLab,
  createLabClient, labMarkdown,
} from '../src/bot/labCheck.js';
import { sourceProbs, evaluateRow } from '../src/bot/marketMatrix.js';
import { selectorInput, selectMarkets } from '../src/bot/marketSelector.js';
import { detailStep, engineStep } from '../src/bot/betsPayloads.js';
import { buildInput } from '../src/bot/subq.js';
import { pickReasons } from '../src/bot/pickReasons.js';
import { sourceRoles } from '../src/bot/legCards.js';
import { tierExtras, matchInputFromDetail, matchDataScore, loadTierConfig } from '../src/bot/dataTier.js';
import { coverageRowsFromRecords } from '../src/bot/comboInputs.js';
import { analyseMatch } from '../src/bot/betslips.js';
import { fetchMatchBundle, limiter } from '../src/dataFetcher.js';
import { normalizeMatch } from '../scripts/runFeatures.js';
import { runBot, labSource } from '../src/bot/botLogic.js';
import { personalities } from '../src/bot/personalities.js';

// Răspunsurile reale din 31 dec 2026 (scurtate la 5 ligi).
const FX = JSON.parse(readFileSync(new URL('./fixtures/lab-joint-sample.json', import.meta.url), 'utf8'));
const { leeds, millwall, empty } = FX.matches;
const KO = '2027-01-01T20:00:00.000Z';
const NOW = Date.parse('2026-12-31T10:00:00Z');
const PL = { home: 'Leeds United FC', away: 'Everton FC', league: 'Premier League', kickoff: KO };
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);
const clone = (x) => structuredClone(x);
const edit = (resp, fn) => { const r = clone(resp); r.models.forEach(fn); return r; };
const versus = (v) => { const r = clone(leeds); Object.assign(r.summary.versus_market, v); return r; };
const LAB = normalizeMatchLab(leeds, { kickoff: KO, now: NOW });

test('fixture real: 11 ancorate + 11 independente; mediana pe rezultat, ancoratele renormalizate la 1', () => {
  assert.deepEqual([LAB.available, LAB.anchored.n, LAB.independent.n, LAB.dropped.length], [true, 11, 11, 0]);
  // Valorile din mijloc (a 6-a din 11), citite din răspuns.
  assert.deepEqual(LAB.anchored.median, { 1: 0.5279, X: 0.2796, 2: 0.1917 });
  assert.deepEqual(LAB.independent.median, { 1: 0.5518, X: 0.2511, 2: 0.1928 });
  // Aceleași mediane ca summary-ul API-ului.
  for (const k of ['1', 'X', '2']) near(LAB.independent.median[k], leeds.summary.independent.median[k], 1e-4);
  near(LAB.anchored.probs['1'] + LAB.anchored.probs.X + LAB.anchored.probs['2'], 1);
  near(LAB.anchored.probs['1'], 0.5279 / (0.5279 + 0.2796 + 0.1917));
  assert.equal(LAB.anchored.distance.n, 4189);
  assert.ok(LAB.anchored.distance.delta_min < 0 && LAB.anchored.distance.delta_max < 0);
  assert.equal(LAB.issued_at, '2026-12-31T08:33:55.535Z');
});

test('mediana cu număr par de modele = media celor două din mijloc', () => {
  const r = clone(leeds);
  r.models = r.models.filter((m) => m.role === 'anchored').slice(0, 2);
  const [a, b] = r.models.map((m) => m.probabilities['1']);
  near(normalizeMatchLab(r, { now: NOW }).anchored.median['1'], (a + b) / 2, 1e-4);
});

test('Championship: doar ancoratul care a trecut pe ligă (naive_bayes); lista modelelor confirmă filtrul API-ului', () => {
  const models = activeLabModels(FX.models);
  assert.equal(models.length, 22);
  const l = normalizeMatchLab(millwall, { models, leagueIds: [127], now: NOW });
  assert.deepEqual([l.anchored.n, l.independent.n], [1, 11]);
  assert.equal(l.models.find((m) => m.role === 'anchored').algorithm, 'naive_bayes');
  // Un model ascuns pe ligă, întors totuși de API: iese, cu motiv.
  const leaked = clone(millwall);
  leaked.models.push(clone(leeds.models.find((m) => m.model_id === 13)));
  const d = normalizeMatchLab(leaked, { models, leagueIds: [127], now: NOW });
  assert.equal(d.anchored.n, 1);
  assert.deepEqual(d.dropped, [{ model_id: 13, algorithm: 'decision_tree', role: 'anchored', reason: 'ascuns pe ligă (worse_than_reference)' }]);
});

test('model suspendat / scos din listă, rol lipsă (model vechi), țintă nouă: nu se folosesc', () => {
  const suspended = clone(FX.models);
  suspended.models.find((m) => m.id === 13).status = 'suspended';
  assert.equal(normalizeMatchLab(leeds, { models: activeLabModels(suspended), now: NOW }).anchored.n, 10);
  const inline = edit(leeds, (m) => { if (m.model_id === 13) m.status = 'suspended'; });
  assert.match(normalizeMatchLab(inline, { now: NOW }).dropped[0].reason, /suspended/);
  const old = edit(leeds, (m) => { delete m.role; });
  const o = normalizeMatchLab(old, { now: NOW });
  assert.deepEqual([o.available, o.reason, o.dropped.length, o.anchored.probs], [false, 'no_models', 22, null]);
  assert.deepEqual(activeLabModels({ models: [{ id: 1, status: 'active', target: 'over_under' }] }), []);
  assert.deepEqual(activeLabModels({ available: false, reason: 'feed_disabled' }), []);
});

test('ancoratele intră doar calibrate, măsurate și nu sigur mai slabe decât piața; independentele nu au condiția', () => {
  const one = (fn) => normalizeMatchLab(edit(leeds, (m) => { if (m.model_id === 13) fn(m); }), { now: NOW });
  assert.match(one((m) => { m.calibrated = false; }).dropped[0].reason, /necalibrat/);
  assert.match(one((m) => { m.market_distance = null; }).dropped[0].reason, /fără distanță/);
  assert.match(one((m) => { m.market_distance.ci = [0.001, 0.004]; }).dropped[0].reason, /sigur mai slab/);
  assert.match(one((m) => { m.probabilities['1'] = 0.9; }).dropped[0].reason, /invalide/);
  assert.ok(LAB.models.some((m) => m.role === 'independent' && !m.calibrated), 'necalibratele fără cotă rămân semnal');
});

test('înghețare: după start doar predicția înghețată, emisă înainte de start', () => {
  const after = Date.parse(KO) + 3600_000;
  assert.equal(normalizeMatchLab(leeds, { kickoff: KO, now: after }).available, false);
  const frozen = edit(leeds, (m) => { m.frozen = true; });
  const f = normalizeMatchLab(frozen, { kickoff: KO, now: after });
  assert.deepEqual([f.available, f.frozen, f.anchored.n], [true, true, 11]);
  const late = edit(frozen, (m) => { m.issued_at = '2027-01-01T20:05:00Z'; });
  assert.match(normalizeMatchLab(late, { kickoff: KO, now: after }).dropped[0].reason, /după start/);
});

test('fără laborator: models [], feed oprit, răspuns gol → sursă lipsă cu motiv', () => {
  assert.deepEqual([normalizeMatchLab(empty).available, normalizeMatchLab(empty).reason], [false, 'no_models']);
  assert.equal(normalizeMatchLab({ available: false, reason: 'feed_disabled', notice: 'n' }).reason, 'feed_disabled');
  assert.equal(normalizeMatchLab(null).reason, 'no_data');
  for (const l of [normalizeMatchLab(empty), null, undefined]) {
    assert.equal(labProb('1', l), null);
    assert.deepEqual(labFlags('1', l), []);
    assert.deepEqual(labReasons('1', l), { reasons: [], cautions: [] });
  }
});

test('labProb: 1X2, dublă șansă și DNB din aceleași trei cifre; restul piețelor null', () => {
  const p = LAB.anchored.probs;
  near(labProb('1X', LAB), 1 - p['2']);
  near(labProb('1', LAB) + labProb('X2', LAB), 1);
  near(labProb('DNB 1', LAB), p['1'] / (p['1'] + p['2']));
  for (const s of ['Over 2.5', 'BTTS Yes', 'AH 1 -1.5', 'toString']) assert.equal(labProb(s, LAB), null);
});

test('semnalul independentelor: doar above / below; dubla șansă pe rezultatul rămas; niciodată mai mult decât notă', () => {
  assert.equal(labSignal('1', LAB), null, 'inside_noise nu e semnal');
  const l = normalizeMatchLab(versus({ 1: 'above', 2: 'below', X: 'not_measured' }), { now: NOW });
  assert.equal(labSignal('1', l).direction, 'above');
  assert.equal(labSignal('1X', l).direction, 'above', '„2" sub piață = „1X" peste');
  near(labSignal('1X', l).prob, 1 - l.independent.median['2']);
  assert.equal(labSignal('X2', l).direction, 'below');
  assert.equal(labSignal('12', l), null);
  assert.equal(labSignal('Over 2.5', l), null);
  assert.ok(['1', '1X', '2', 'X2'].every((s) => labFlags(s, l)[0].severity === 'note'));
  assert.equal(labReasons('1', l).reasons.length, 1);
  assert.equal(labReasons('2', l).cautions.length, 1);
  // Verdictul API-ului e pe mediana LUI: dacă am scos un independent, nu mai e al nostru.
  const partial = versus({ 1: 'above' });
  partial.models = partial.models.filter((m) => m.model_id !== 14);
  assert.equal(normalizeMatchLab(partial, { now: NOW }).independent.versus_market['1'], 'not_measured');
  assert.equal(normalizeMatchLab(versus({ 1: 'ceva_nou' }), { now: NOW }).independent.versus_market['1'], 'not_measured');
});

test('labLeagueIndex: numele duplicat „Premier League" ia doar liga cu modele; nepregătitele lipsesc', () => {
  const idx = labLeagueIndex(FX.leagues);
  assert.deepEqual(idx.get('premier league'), [1]);
  assert.deepEqual(idx.get('championship'), [127]);
  assert.deepEqual(idx.get('ligat haal'), []);
  assert.equal(labLeagueIndex({ available: false }).size, 0);
});

function fakeApi(over = {}) {
  const calls = { models: 0, leagues: 0, match: 0 };
  let t = NOW;
  const st = { models: FX.models, leagues: FX.leagues, match: leeds, ...over };
  const get = (k) => async () => { calls[k]++; if (st[k] instanceof Error) throw st[k]; return st[k]; };
  const client = createLabClient({ fetchModels: get('models'), fetchLeagues: get('leagues'), fetchMatchLab: get('match'), now: () => t });
  return { client, calls, st, advance: (ms) => { t += ms; } };
}
const err = (status, code) => Object.assign(new Error('x'), { status, code });

test('client: ligă neacoperită → zero cereri pe meci; acoperită → una, din cache a doua oară', async () => {
  const { client, calls } = fakeApi();
  const no = await client.forMatch('a', { league: 'Ligat HaAl', kickoff: KO });
  assert.deepEqual([no.available, no.reason, calls.match], [false, 'league_not_covered', 0]);
  assert.equal((await client.forMatch('b', PL)).anchored.n, 11);
  await client.forMatch('b', PL);
  assert.deepEqual(calls, { models: 1, leagues: 1, match: 1 });
});

test('client: /lab/leagues căzut → se cere pe meci; feed oprit sau căzut → nimic, cu motiv; 404/422 = no_models', async () => {
  const a = fakeApi({ leagues: err(500) });
  assert.equal((await a.client.forMatch('b', PL)).available, true);
  const off = fakeApi({ models: { available: false, reason: 'validation_pending', notice: 'n' } });
  const r = await off.client.forMatch('b', PL);
  assert.deepEqual([r.reason, r.notice, off.calls.match, off.calls.leagues], ['validation_pending', 'n', 0, 0]);
  assert.equal((await fakeApi({ models: err(503) }).client.forMatch('b', PL)).reason, 'error: 503');
  assert.equal((await fakeApi({ match: err(404, 'MATCH_NOT_FOUND') }).client.forMatch('b', PL)).reason, 'no_models');
  assert.equal((await fakeApi({ match: err(422) }).client.forMatch('b', PL)).reason, 'no_models');
  assert.equal((await fakeApi({ match: err(502) }).client.forMatch('b', PL)).reason, 'error: 502');
});

test('client: cache 1 h, expiră la start; un model suspendat între timp dispare și din cache-ul înghețat', async () => {
  const { client, calls, st, advance } = fakeApi();
  const soon = { ...PL, kickoff: new Date(NOW + 30 * 60_000).toISOString() };
  await client.forMatch('s', soon);
  advance(31 * 60_000);
  st.match = edit(leeds, (m) => { m.frozen = true; });
  assert.equal((await client.forMatch('s', soon)).frozen, true);
  assert.equal(calls.match, 2);
  st.models = clone(FX.models);
  st.models.models.find((m) => m.id === 13).status = 'suspended';
  advance(61 * 60_000);
  assert.equal((await client.forMatch('s', soon)).anchored.n, 10);
  assert.equal(calls.match, 2, 'înghețat: 6 h fără cerere nouă');
});

/* ---------- consumatori ---------- */

const CAND = { support: { probabilities: { home_win_pct: 55, draw_pct: 25, away_win_pct: 20 } } };
const withMarket = { ...CAND, sieve_inputs: { market: [0.53, 0.28, 0.19] } };
const DET = { lab_full: LAB, monte_carlo: { home: 56, draw: 24, away: 20 } };

test('matricea: lângă piață `market_lab` coboară, dar nu numără; fără piață numără ca o sursă', () => {
  near(sourceProbs('1', { candidate: withMarket, detail: DET }).market_lab, 0.528, 1e-3);
  const w = evaluateRow('1', { candidate: withMarket, detail: DET });
  const without = evaluateRow('1', { candidate: withMarket, detail: { ...DET, lab_full: undefined } });
  assert.equal(w.sources_n, without.sources_n);
  assert.equal(w.prob_eval, 0.528);
  assert.equal(without.prob_eval, 0.53);
  const only = evaluateRow('1', { candidate: CAND, detail: { lab_full: LAB } });
  assert.equal(only.sources_n, 2, 'motor + lab (nivelul pieței)');
  // Doar piață + ancorate: aceeași cotă citită de două ori, deci o singură sursă.
  const same = evaluateRow('1', { candidate: { sieve_inputs: withMarket.sieve_inputs }, detail: { lab_full: LAB } });
  assert.equal(same.sources_n, 1);
  assert.equal(same.verdict, 'respins');
  // Pe goluri laboratorul nu are nimic de spus.
  assert.equal('market_lab' in sourceProbs('Over 2.5', { candidate: withMarket, detail: DET }), false);
});

test('selectorul: aceeași regulă, iar ancoratele nu țin loc de piață de-vigată la valoare', () => {
  const dc = { lambda_home: 1.7, lambda_away: 0.9 };
  const ev = (input, book = {}) => {
    const r = selectMarkets(input, { bookmakerOdds: Object.keys(book).length ? book : null });
    return r.evaluations.find((e) => e.selection === '1');
  };
  const a = ev(selectorInput({ slug: 's', dc, market1x2: [1.8, 3.4, 4.6], lab: LAB }));
  const src = a.sources.find((s) => s.source === 'market_lab');
  assert.deepEqual([src.confirms, src.lower_only, a.confirming], [false, true, 2]);
  const b = ev(selectorInput({ slug: 's', dc, lab: LAB }), { 1: 2.4 });
  assert.equal(b.confirming, 2, 'motor + lab, fără piață');
  assert.ok(b.ev_pct > 0);
  assert.ok(b.flags.some((f) => f.code === 'MODEL_ONLY_EDGE'), 'valoarea cere în continuare piața de-vigată');
  assert.equal(selectorInput({ slug: 's', lab: normalizeMatchLab(empty) }).lab, null);
});

test('dezacordul independentelor ajunge ca notă în matrice / selector și ca pro / contra în fișă, fără să schimbe șansa', () => {
  const l = normalizeMatchLab(versus({ 1: 'below' }), { now: NOW });
  const row = evaluateRow('1', { candidate: withMarket, detail: { ...DET, lab_full: l } });
  assert.ok(row.reasons.some((r) => r.startsWith('LAB_INDEPENDENT_DISAGREES')));
  assert.equal(row.prob_eval, evaluateRow('1', { candidate: withMarket, detail: DET }).prob_eval);
  const pr = pickReasons({ selection: '1', detail: { match: PL, lab_full: l } });
  assert.ok(pr.cautions.some((c) => /^lab: .*sub piață/.test(c)));
  const up = pickReasons({ selection: 'X2', detail: { match: PL, lab_full: l } });
  assert.ok(up.reasons.some((c) => /^lab: .*peste piață/.test(c)));
});

test('rolurile oarbe: fișa trimisă și intrarea SubQ nu au nicio cifră ancorată și nicio comparație cu piața', () => {
  const l = normalizeMatchLab(versus({ 1: 'above' }), { now: NOW });
  const d = { slug: 's', match: PL, granular_source: 'predictcamp', lab: blindLab(l), lab_full: l };
  for (const out of [detailStep(d).payload.sheet, buildInput({ detail: d }), blindLab(l)]) {
    const txt = JSON.stringify(out);
    assert.doesNotMatch(txt, /anchored|ancorat|market|piaț|cot[aă]|above|below|delta/i);
    // Cifre întregi, nu subșiruri: 0.19 (ancorat) nu e în 0.1928 (independent).
    const nums = new Set(txt.match(/\d+(\.\d+)?/g));
    const own = new Set(l.models.filter((x) => x.role === 'independent').flatMap((x) => Object.values(x.probabilities)));
    const leak = l.models.filter((x) => x.role === 'anchored').flatMap((x) => Object.values(x.probabilities)).filter((v) => !own.has(v) && nums.has(String(v)));
    assert.deepEqual(leak, []);
  }
  assert.deepEqual(detailStep(d).payload.sheet.lab.median, l.independent.median);
  // Doar ancorate: meciul e acoperit, dar fișa oarbă n-are ce arăta.
  const only = clone(leeds); only.models = only.models.filter((m) => m.role === 'anchored');
  const b = blindLab(normalizeMatchLab(only, { now: NOW }));
  assert.deepEqual([b.covered, b.available, b.median], [true, false, null]);
});

test('attachLab / labFile: blocul întreg lângă fișă, fără să o modifice', () => {
  assert.equal(labFile('.bets/tmp/detail.json'), '.bets/tmp/detail-lab.json');
  const m = { a: { slug: 'a' }, b: { slug: 'b' } };
  const out = attachLab(m, { matches: { a: LAB } });
  assert.equal(out.a.lab_full, LAB);
  assert.deepEqual([out.b, m.a, attachLab(m, null)], [{ slug: 'b' }, { slug: 'a' }, m]);
});

test('clasa de date și rolurile din fișa pariului: ancoratele nu umflă numărul de surse', () => {
  const rows = [{ selection: '1', prob_by_source: { market: 0.5, model: 0.5, market_lab: 0.5 }, odds: 0 }];
  assert.equal(tierExtras({ rows }).n_sources_1x2, 2);
  assert.equal(matchInputFromDetail({ slug: 's', lab: blindLab(LAB) }).lab.available, true);
  assert.equal(matchInputFromDetail({ slug: 's', lab: blindLab(normalizeMatchLab(empty)) }).lab.available, false);
  assert.equal(sourceRoles({ probs: { market: 0.5, market_lab: 0.5 } }).market_lab, 'lower_only');
  assert.equal(sourceRoles({ probs: { model: 0.5, market_lab: 0.5 } }).market_lab, 'confirms');
});

const BUNDLE = JSON.parse(readFileSync(new URL('./fixtures/match-bundle.json', import.meta.url), 'utf8'));
const strip = ({ computed_at, ...r }) => r;
const run = (lab, id, extra = {}) => strip(runBot({ ...BUNDLE, lab }, { personalityId: id, simulations: 2000, ...extra }));

test('personalitățile: fără laborator ieșirea e identică; cu el, amestecul e media ponderată exactă', () => {
  for (const id of Object.keys(personalities)) {
    const base = run(undefined, id);
    assert.deepEqual(run(empty, id), base, id);
    assert.deepEqual(run({ available: false, reason: 'feed_disabled' }, id), base, id);
    assert.deepEqual(run(null, id), base, id);
    const w = run(leeds, id);
    const lw = w.model_weights.lab;
    if (id === 'matematicianul') { assert.equal(lw, undefined); assert.deepEqual(w.pre_adjustment, base.pre_adjustment); continue; }
    // Partea efectivă: ponderea brută peste sursele prezente (spec 010: Forma Zilei ~30%, restul sub 20%).
    const { lab, ...others } = personalities[id].weights;
    const present = Object.keys(base.model_weights).reduce((t, k) => t + others[k], 0);
    near(lw, lab / (lab + present), 1e-4);
    assert.ok(id === 'forma-zilei' ? lw > 0.28 && lw < 0.32 : lw > 0.05 && lw < 0.2, `${id}: ${lw}`);
    const src = labSource(leeds, { now: NOW }).source;
    near(w.pre_adjustment.home_win_pct, 100 * lw * src.home_win + (1 - lw) * base.pre_adjustment.home_win_pct, 0.11);
    // Votul de acord nu se schimbă: ancoratele conțin cota, nu sunt un vot în plus.
    assert.deepEqual(w.models_consensus, base.models_consensus, id);
  }
});

test('reasoning: bullet cu „nivelul pieței" și pondere; dezacordul doar pe selecția aleasă; nicio afirmație că bat piața', () => {
  const w = run(leeds, 'ai-analyst');
  const b = w.reasoning.bullets.find((x) => x.startsWith('Lab ProphitBet'));
  assert.match(b, /mediana a 11.*la nivelul pieței, fără avantaj sigur; pondere \d+%/);
  assert.match(run(leeds, 'matematicianul').reasoning.bullets.find((x) => x.startsWith('Lab')), /nefolosit de acest bot/);
  const md = labMarkdown(LAB);
  for (const t of [b, md, JSON.stringify(blindLab(LAB))]) assert.doesNotMatch(t, /mai bun|bat(e)? piața|recomand[aă]m|miz[aă]|ROI/i);
});

/** API fals: listele de laborator și bundle-ul meciului; numără cererile `/lab` pe meci. */
function labFetch(hits, { lab = leeds, models = FX.models } = {}) {
  const J = (x, status = 200) => new Response(JSON.stringify(x), { status });
  return async (url) => {
    const p = new URL(url).pathname;
    if (p.endsWith('/lab/models')) return J(models);
    if (p.endsWith('/lab/leagues')) return J(FX.leagues);
    if (p.endsWith('/lab')) { hits.push(p); return J(lab); }
    if (p.endsWith('/models')) return J(BUNDLE.models);
    if (p.endsWith('/context')) return J(BUNDLE.context);
    return J({ error: 'nf', code: 'NOT_FOUND' }, 404);
  };
}
async function withFetch(impl, fn) {
  const real = globalThis.fetch;
  limiter.blockedUntil = 0;
  globalThis.fetch = impl;
  try { return await fn(); } finally { globalThis.fetch = real; }
}
const future = () => new Date(Date.now() + 86400_000).toISOString();

test('bundle: filtrat pe ligă, o ligă neacoperită nu cere /lab; motorul /bets nu amestecă ancoratele, dosarul lui nu le vede', async () => {
  const hits = [];
  const m = (slug, league_name) => ({ slug, home_team: 'A', away_team: 'B', league_name, ensemble_prediction: '1', match_date: future(), market_odds: { odds_1: 1.9, odds_x: 3.4, odds_2: 4.2, source: 'livescore' } });
  await withFetch(labFetch(hits, { lab: { ...clone(millwall), models: [...clone(millwall).models, clone(leeds.models.find((x) => x.model_id === 13))] } }), async () => {
    const off = await fetchMatchBundle('no-lab', { fallbackMatch: m('no-lab', 'Ligat HaAl') });
    assert.deepEqual([off.lab.available, off.lab.reason, hits.length], [false, 'league_not_covered', 0]);
    const ch = await fetchMatchBundle('ch', { fallbackMatch: m('ch', 'Championship') });
    assert.deepEqual([ch.lab.anchored.n, hits.length], [1, 1], 'modelul ascuns pe Championship iese și în bundle');
  });
  const on = await withFetch(labFetch(hits), () => analyseMatch(m('x-on', 'Premier League'), { simulations: 500, markets: true }));
  const none = await withFetch(labFetch(hits), () => analyseMatch(m('x-on', 'Ligat HaAl'), { simulations: 500, markets: true }));
  assert.equal(on.selector_input.lab.anchored.n, 11, 'selectorul are blocul întreg');
  assert.deepEqual(on.support.probabilities, none.support.probabilities);
  assert.ok(!(on.support.models_used ?? []).includes('lab'));
  const step = JSON.stringify(engineStep(on));
  assert.doesNotMatch(step, /anchored|market_lab|ProphitBet|"lab"/);
  assert.equal(engineStep(on).payload.pick?.prob, engineStep(none).payload.pick?.prob);
});

test('emiterea nedatată nu se folosește; o cădere a listelor se reia după 5 minute, iar cererile paralele împart lista', async () => {
  const undated = edit(leeds, (m) => { delete m.issued_at; });
  const r = normalizeMatchLab(undated, { kickoff: KO, now: NOW });
  assert.deepEqual([r.available, r.dropped[0].reason], [false, 'fără ora emiterii']);
  const { client, calls, st, advance } = fakeApi({ models: err(503) });
  await client.forMatch('b', PL);
  st.models = FX.models;
  advance(6 * 60_000);
  const [a, b] = await Promise.all([client.forMatch('b', PL), client.forMatch('c', PL)]);
  assert.deepEqual([a.available, b.available, calls.models], [true, true, 2]);
});

test('client: numele ligii fără majuscule / spații; necunoscut, negăsit și neacoperit au motive diferite', async () => {
  const { client, calls } = fakeApi();
  assert.equal((await client.forMatch('a', { ...PL, league: ' premier  LEAGUE ' })).anchored.n, 11);
  assert.equal((await client.forMatch('b', { kickoff: KO })).reason, 'league_unknown');
  assert.equal((await client.forMatch('b', null)).reason, 'league_unknown');
  assert.equal((await client.forMatch('b', { ...PL, league: 'Liga Inexistentă' })).reason, 'league_not_found');
  assert.equal(calls.match, 1);
});

test('client: două căderi la rând pe meci → pauză 5 minute, apoi se reia', async () => {
  const { client, calls, st, advance } = fakeApi({ match: err(503) });
  for (const s of ['a', 'b', 'c', 'd']) assert.match((await client.forMatch(s, PL)).reason, /^error/);
  assert.equal(calls.match, 2);
  st.match = leeds;
  advance(5 * 60_000 + 1);
  assert.equal((await client.forMatch('a', PL)).available, true);
});

test('client: depășirea timpului se numește timeout', async () => {
  const { client } = fakeApi({ match: new DOMException('aborted', 'AbortError') });
  assert.equal((await client.forMatch('a', PL)).reason, 'error: timeout');
});

test('matricea: motor + ancorate confirmă o șansă, dar nu dau valoare față de cotă', () => {
  const offers = [{ selection: '1', odds: 2, source: 'casa', estimated: false }];
  const row = evaluateRow('1', { candidate: { support: { probabilities: { home_win_pct: 56, draw_pct: 24, away_win_pct: 20 } } }, detail: { lab_full: LAB }, offers });
  assert.equal(row.sources_n, 2);
  assert.ok(row.ev_pct > 5);
  assert.equal(row.verdict, 'respins');
  assert.match(row.reasons.join(), /market_lab.*nu confirmă o valoare/);
  const noOdds = evaluateRow('1', { candidate: { support: { probabilities: { home_win_pct: 56, draw_pct: 24, away_win_pct: 20 } } }, detail: { lab_full: LAB } });
  assert.match(noOdds.reasons.join(), /nu poate fi valoare fără încă o sursă/);
  // Cu încă o sursă proprie regula obișnuită rămâne.
  const own = evaluateRow('1', { candidate: { support: { probabilities: { home_win_pct: 56, draw_pct: 24, away_win_pct: 20 } } }, detail: { lab_full: LAB, monte_carlo: { home: 57, draw: 23, away: 20 } }, offers });
  assert.equal(own.verdict, 'candidat_valoare');
});

test('bundle fără meci din listă (CLI / API HTTP): liga vine din /matches/{slug}; laborator căzut = fără `partial`', async () => {
  const base = labFetch([]);
  let labHits = 0;
  const impl = (labStatus) => async (url) => {
    const p = new URL(url).pathname;
    if (/\/matches\/[^/]+$/.test(p)) return new Response(JSON.stringify({ slug: 'cli', league_name: 'Premier League', match_date: future() }), { status: 200 });
    if (labStatus && p.endsWith('/lab')) labHits += 1;
    if (labStatus && p.endsWith('/lab')) return new Response('{}', { status: labStatus });
    return base(url);
  };
  assert.equal((await withFetch(impl(null), () => fetchMatchBundle('cli-1'))).lab.anchored.n, 11);
  const down = await withFetch(impl(503), () => fetchMatchBundle('cli-2'));
  assert.match(down.lab.reason, /^error/);
  assert.equal(labHits, 2, 'o singură reîncercare');
  assert.ok(!(down.partial ?? []).some((x) => x.source === 'lab'));
});

test('matchDataScore: `market_lab` nu urcă pragul de surse pe 1X2', () => {
  const cfg = loadTierConfig();
  const score = (src) => matchDataScore({ slug: 's', league: 'L', steps: { detail: 'ok' }, sheet_keys: ['own'], sheet_has: {}, rows: [['1', src, 'respins', 0]] }, cfg).score;
  assert.equal(score(['market', 'model', 'market_lab']), score(['market', 'model']));
  assert.ok(score(['market', 'model', 'own']) > score(['market', 'model']));
});

test('acoperirea și trăsăturile rulărilor: piață + ancorate = o sursă; ligă neacoperită nu dă puncte de laborator', () => {
  const rec = (probs) => ({ a: { markets: [{ selection: '1', probs, verdict: 'respins', odds: 0 }] } });
  assert.deepEqual(coverageRowsFromRecords(rec({ market: 0.5, market_lab: 0.5 }))[0].rows[0][1], ['market']);
  assert.deepEqual(coverageRowsFromRecords(rec({ model: 0.5, market_lab: 0.5 }))[0].rows[0][1], ['model', 'market_lab']);
  const feat = (lab) => normalizeMatch({ slug: 's', league: 'L' }, {
    steps: [{ step: 'detail', status: 'ok', payload: { granular_source: 'missing', sheet: { lab } } }],
    markets: [{ rows: [{ selection: '1', prob_by_source: { market: 0.5, market_lab: 0.5 }, verdict: 'respins' }] }],
  });
  const no = feat(blindLab(normalizeMatchLab(empty)));
  const yes = feat(blindLab(LAB));
  assert.deepEqual([no.sheet_has.lab, no.lab.available, yes.sheet_has.lab, yes.lab.available], [false, false, true, true]);
  assert.deepEqual(yes.rows[0][1], ['market']);
});

test('labMarkdown: un rând pe rol, notice, motivele; fără date → motiv', () => {
  const md = labMarkdown(LAB);
  assert.match(md, /\| ancorate la cotă \(mediana\) \| 11 \| 52\.8% \| 28% \| 19\.2% \| 80\.8% \| 72% \| 47\.2% \| la nivelul pieței/);
  assert.match(md, /\| fără cotă \(mediana, min–max\) \| 11 \| 55\.2% \(52\.1%–63\.4%\)/);
  assert.ok(md.includes(leeds.notice));
  assert.match(labMarkdown(normalizeMatchLab(empty)), /fără date \(no_models\)/);
  assert.equal(labMarkdown(null), null);
});

test('matchDetail → detail.json orb + detail-lab.json; marketSelector citește fișierul; liga neacoperită nu cere /lab', async () => {
  const http = await import('node:http');
  const { execFile } = await import('node:child_process');
  const { writeFileSync, mkdtempSync, rmSync, existsSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const hits = [];
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (p.endsWith('/lab/models')) return send(200, FX.models);
    if (p.endsWith('/lab/leagues')) return send(200, FX.leagues);
    if (p.endsWith('/lab')) { hits.push(p); return send(200, leeds); }
    return send(404, { error: 'nf', code: 'NOT_FOUND' });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const dir = mkdtempSync(join(tmpdir(), 'lab-'));
  const f = (n) => join(dir, n);
  // Orele se pun față de acum: testul nu depinde de data la care rulează.
  const kickoff = new Date(Date.now() + 86400_000).toISOString();
  const cand = (slug, match) => ({ slug, match, selector_input: selectorInput({ slug, match, dc: { lambda_home: 1.7, lambda_away: 0.9 } }) });
  writeFileSync(f('report.json'), JSON.stringify({ candidates: [cand('leeds', { ...PL, kickoff }), cand('haifa', { home: 'Maccabi Haifa', away: 'Hapoel', league: 'Ligat HaAl', kickoff })], excluded: [] }));
  const exec = (script, args) => new Promise((resolve) => execFile(process.execPath, [fileURLToPath(new URL(`../scripts/${script}`, import.meta.url)), ...args],
    { cwd: dir, env: { ...process.env, PREDICTCAMP_API_BASE_URL: `http://127.0.0.1:${server.address().port}`, PREDICT_KEY: 'test', API_RETRIES: '0' }, timeout: 20000 },
    (e, stdout, stderr) => resolve({ stdout, stderr, code: e?.code ?? 0 })));
  try {
    const base = [`--report=${f('report.json')}`, '--slugs=leeds,haifa', `--out=${f('detail.json')}`, '--no-routes', '--no-bots', '--markdown'];
    const r = await exec('matchDetail.js', base);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(hits.length, 1, r.stderr);
    assert.match(r.stdout, /### Lab \(experimental\)[\s\S]*ancorate la cotă/);
    assert.match(r.stdout, /meciuri fără date: league\\?_not\\?_covered ×1/);
    const det = JSON.parse(readFileSync(f('detail.json'), 'utf8'));
    assert.doesNotMatch(JSON.stringify([det.lab, det.matches.leeds.lab]), /anchored|market|above|below/);
    assert.deepEqual([det.matches.leeds.lab.available, det.matches.haifa.lab.available, 'lab_full' in det.matches.leeds], [true, false, false]);
    const full = JSON.parse(readFileSync(f('detail-lab.json'), 'utf8'));
    assert.equal(full.matches.leeds.anchored.n, 11);
    const s = await exec('marketSelector.js', [`--report=${f('report.json')}`, `--detail=${f('detail.json')}`, '--date=2027-01-01', '--write']);
    assert.equal(s.code, 0, s.stderr);
    const pipe = await exec('matchPipeline.js', [`--report=${f('report.json')}`, `--detail=${f('detail.json')}`, '--date=2027-01-01']);
    const rec = JSON.parse(readFileSync(f('data/pipeline/2027-01-01/leeds.json'), 'utf8'));
    near(rec.markets.find((m) => m.selection === '1').probs.market_lab, 0.528, 1e-3);
    assert.ok(pipe.stderr.includes('matchPipeline'));
    // `--no-lab`: nici fișierul vechi nu rămâne.
    await exec('matchDetail.js', [...base, '--no-lab']);
    assert.equal(existsSync(f('detail-lab.json')), false);
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
});
