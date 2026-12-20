// R16 (spec 004): un singur bundle FootyStats, urmărit prin TOȚI consumatorii fișei. Dacă un consumator nou citește `detail`
// fără blocul `footystats`, trebuie adăugat aici — altfel datele „scapă".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildMatchEntry } from '../src/bot/footystats.js';
import { detailStep, oddsStep, lineupFromEstimate, FOOTYSTATS_MAX_BYTES } from '../src/bot/betsPayloads.js';
import { check } from '../src/lib/betsApi.js';
import { buildInput, toLines } from '../src/bot/subq.js';
import { councilDossier } from '../src/bot/council.js';
import { flatten } from '../src/lib/evidence.js';
import { selectorInput, selectMarkets, oddsBook } from '../src/bot/marketSelector.js';
import { marketMatrix, collectOdds, evaluateRow } from '../src/bot/marketMatrix.js';
import { pickReasons, sieveReason } from '../src/bot/pickReasons.js';
import { lineupRisk } from '../src/bot/lineupCheck.js';
import { matchContext } from '../src/bot/matchContext.js';
import { buildMatchRecord } from '../src/bot/matchPipeline.js';
import { footystatsFlags } from '../src/bot/footystatsCheck.js';

const fx = (f) => JSON.parse(readFileSync(new URL(`./fixtures/footystats/${f}`, import.meta.url), 'utf8'));
const DATA = fx('match-data.json'), ODDS = fx('match-odds.json'), PREV = fx('prev-match-data.json');
const ENTRY = buildMatchEntry({ slug: DATA.slug, data: DATA, odds: ODDS, prevHome: PREV, prevAway: null });
const BLOCK = ENTRY.block;
const MATCH = { home: 'Fiorentina', away: 'Bologna', league: 'Serie A', kickoff: DATA.kickoff_utc };
/** Fișa așa cum o scrie matchDetail --footystats=, cu o fișă granular minimă. */
const D = { slug: DATA.slug, match: MATCH, granular_source: 'predictcamp', goals_usable: true, footystats: BLOCK,
  granular_sheet: { source: 'predictcamp', goals_usable: true, markets: { 'Over 2.5': { freq_pct: 74, n: 20, calibrated: true }, 'BTTS Yes': { freq_pct: 70, n: 20, calibrated: true } } } };
const ODDS_KEY = /odds|market|price|bookmaker|implied|edge|ev_pct|favourite/i;
const keysOf = (v, out = []) => { if (Array.isArray(v)) v.forEach((x) => keysOf(x, out)); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); keysOf(x, out); } return out; };

test('1. dosar consiliu / validatori / votanți: detailStep poartă blocul, fără cote, în plafon, valid pe schema serverului', () => {
  const body = detailStep(D, 'detail');
  check('step', body);
  check('step-detail', body.payload);
  const fs = body.payload.sheet.footystats;
  assert.equal(fs.available, true);
  assert.deepEqual(fs.prematch.xg.home, 2.16);
  assert.ok(fs.estimated_lineup.home.starters.length === 11);
  assert.ok(Buffer.byteLength(JSON.stringify(fs)) < FOOTYSTATS_MAX_BYTES);
  assert.deepEqual(keysOf(fs).filter((k) => ODDS_KEY.test(k)), [], 'nicio cheie de cotă / piață în dosarul orb');
  assert.ok(!/footystats:\d|"price"|bookmaker/i.test(JSON.stringify(fs)));
  assert.equal('footystats_check' in body.payload.sheet, false);
});

test('1b. fără date FootyStats fișa spune de ce, nu tace', () => {
  const body = detailStep({ ...D, footystats: { available: false, reason: '404' } }, 'detail');
  assert.deepEqual(body.payload.sheet.footystats, { available: false, reason: '404' });
  check('step-detail', body.payload);
});

test('2. SubQ: intrarea conține fiecare frunză a blocului și nicio cotă', () => {
  const input = buildInput({ detail: D, teams: null, external: null });
  const lines = toLines(input);
  const leaves = flatten(BLOCK).length;
  assert.ok(leaves > 40);
  const got = lines.split('\n').filter((l) => l.startsWith('/detail/sheet/footystats/')).length;
  assert.equal(got, flatten(detailStep(D).payload.sheet.footystats).length, 'blind() nu taie nimic din bloc');
  assert.match(lines, /\/detail\/sheet\/footystats\/prematch\/xg\/home\t2\.16/);
  assert.match(lines, /\/detail\/sheet\/footystats\/estimated_lineup\/home\/starters\/0\t/);
});

test('3. dosarul local al consiliului (council.js) are blocul', () => {
  const dossier = councilDossier(D, null);
  assert.equal(dossier.footystats.prematch.xg.home, 2.16);
});

test('4. sita pe piețe: xG și potențialele coboară probabilitatea, nu confirmă, nu numără la ≥ 2 surse', () => {
  const dc = { lambda_home: 2.2, lambda_away: 1.7, rho: -0.03 };
  const low = { ...BLOCK, prematch: { ...BLOCK.prematch, xg: { home: 0.8, away: 0.7, source: 'snapshot', verified: true, at: '2026-12-18T07:00:00Z' }, potentials: { 'Over 2.5': 30 } } };
  const base = selectMarkets(selectorInput({ slug: 's', match: MATCH, dc, own: { home: 2.2, away: 1.7 } }));
  const withFs = selectMarkets(selectorInput({ slug: 's', match: MATCH, dc, own: { home: 2.2, away: 1.7 }, footystats: low }));
  const o = (r) => r.evaluations.find((e) => e.selection === 'Over 2.5');
  assert.ok(o(withFs).prob < o(base).prob, 'FootyStats coboară');
  assert.equal(o(withFs).confirming, o(base).confirming, 'nu numără la confirmări');
  assert.ok(o(withFs).sources.some((s) => s.source === 'footystats_xg' && s.lower_only));
  assert.ok(o(withFs).flags.some((f) => f.code === 'FOOTYSTATS_XG_DISAGREES' && f.severity === 'downgrade'));
  assert.ok(!o(withFs).flags.some((f) => f.severity === 'exclude' && /FOOTYSTATS/.test(f.code)));
  // xG ne-verificat (fără oră) nu intră deloc
  const unverified = selectMarkets(selectorInput({ slug: 's', match: MATCH, dc, own: { home: 2.2, away: 1.7 }, footystats: { ...low, prematch: { ...low.prematch, xg: { ...low.prematch.xg, verified: false }, potentials: null } } }));
  assert.ok(!o(unverified).sources.some((s) => s.source === 'footystats_xg'));
});

test('5. matricea: prob_eval coboară, sources_n rămâne, rândul poartă flag-urile FootyStats', () => {
  const low = { ...BLOCK, prematch: { ...BLOCK.prematch, xg: { home: 0.8, away: 0.7, source: 'snapshot', verified: true, at: 'x' }, potentials: null } };
  const cand = { slug: 's', match: MATCH, support: { probabilities: { home_win_pct: 50, draw_pct: 25, away_win_pct: 25, over25_pct: 75, btts_pct: 60 } } };
  const detail = { ...D, totals_goals: { lines: { 2.5: 74 } } };
  const noFs = evaluateRow('Over 2.5', { candidate: cand, detail: { ...detail, footystats: undefined }, offers: [] });
  const fs = evaluateRow('Over 2.5', { candidate: cand, detail: { ...detail, footystats: low }, offers: [] });
  assert.ok(fs.prob_eval < noFs.prob_eval);
  assert.equal(fs.sources_n, noFs.sources_n);
  assert.ok(fs.footystats_flags.some((f) => f.code === 'FOOTYSTATS_XG_DISAGREES'));
  assert.ok(fs.reasons.some((r) => /FOOTYSTATS_XG_DISAGREES/.test(r)));
  assert.ok(marketMatrix({ candidate: cand, detail: { ...detail, footystats: low }, offers: [] }).length > 10);
});

test('6. cote: ofertele reale intră în collectOdds, oddsStep (cu `at` pe ofertă), oddsBook și matricea; media rămâne referință', () => {
  const offers = collectOdds({ footystats: ENTRY.offers });
  const b365 = offers.find((o) => o.selection === 'Over 2.5' && o.source === 'footystats:bet365');
  assert.ok(b365 && b365.estimated === false && b365.at);
  assert.ok(!offers.some((o) => o.source === 'footystats:medie'));
  const step = oddsStep({ candidate: { match: MATCH }, footystats: ENTRY.offers, at: '2026-12-20T09:00:00Z' });
  check('step', step);
  check('step-odds', step.payload);
  assert.equal(step.status, 'ok');
  assert.ok(step.payload.offers.every((o) => o.at !== '2026-12-20T09:00:00Z' && Date.parse(o.at) < Date.parse(DATA.kickoff_utc)), 'ora fiecărei oferte e a citirii ei, dinainte de start');
  assert.equal(oddsBook({ footystats: ENTRY.offers })['Over 2.5'].source.startsWith('footystats:'), true);
  const row = marketMatrix({ candidate: { slug: 's', match: MATCH }, detail: D, footystats: ENTRY.offers }).find((r) => r.selection === 'Over 2.5');
  assert.ok(row.odds_offers.some((o) => /^footystats:/.test(o.source)));
});

test('7. motive / avertismente pentru bilete și sită (pickReasons, sieveReason)', () => {
  const r = pickReasons({ selection: 'Over 2.5', detail: D, pick: { prob: 0.9, council_support: 3 } });
  // Over 2.5 la 90% față de 70.8% din xG: cifra FootyStats e avertisment, nu argument pro.
  assert.ok(!r.reasons.some((x) => /din xG/.test(x)));
  assert.ok(r.cautions.some((x) => /^footystats: xG pre-meci dă „Over 2.5" 70\.8%/.test(x)));
  assert.ok(r.cautions.some((x) => /^footystats: .*lot estimat/.test(x)), 'lotul din altă competiție e avertisment');
  assert.ok(!r.reasons.some((x) => /lot estimat/.test(x)));
  // Un pick aliniat cu xG (prob apropiată) are xG ca motiv pro.
  const ok = pickReasons({ selection: 'Over 2.5', detail: D, pick: { prob: 0.72, council_support: 3 } });
  assert.ok(ok.reasons.some((x) => /^footystats: xG pre-meci 2\.16 – 1\.5/.test(x)));
  assert.match(sieveReason({ selection: 'Over 2.5', detail: D, pick: { prob: 0.72, council_support: 3 } }), /footystats:/);
});

test('8. lotul estimat: alerta (schema), lineupRisk (doar bază), matchContext', () => {
  const lineup = lineupFromEstimate(BLOCK);
  assert.equal(lineup.lineup_type, 'last_xi');
  assert.equal(lineup.estimated, true);
  check('alert', { slip_id: 1, leg_no: 1, baseline: { lineup, odds: null, status: 'scheduled' } });
  const heavy = { home: { starters: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'].map((x) => `Nou ${x}`) }, away: { starters: [] } };
  const onEstimate = (lineup_type) => lineupRisk({ selection: '1', pickedSide: 'home', baseline: lineup, observed: { ...heavy, lineup_type } });
  assert.equal(onEstimate('predicted').invalid, false, 'echipă neoficială + bază estimată: nu exclude');
  assert.equal(onEstimate('predicted').level, 'watch');
  assert.equal(onEstimate('confirmed').invalid, true, 'echipa oficială cu rotație masivă exclude');
  assert.equal(onEstimate('confirmed').basis, 'estimated');
  const ctx = matchContext({ match: MATCH, footystats: BLOCK });
  assert.equal(ctx.home.lineup_estimate.starters.length, 11);
  assert.equal(ctx.home.previous.competition, 'Italy Coppa Italia');
  assert.ok(ctx.missing.includes('formation'), 'fără formație oficială, lipsa se spune chiar și cu lot estimat');
});

test('9. pipeline pe meci: etapa footystats și cotele ei în matrice', () => {
  const rec = buildMatchRecord({ slug: DATA.slug, candidate: { slug: DATA.slug, match: MATCH, support: { probabilities: { home_win_pct: 50, draw_pct: 25, away_win_pct: 25, over25_pct: 70, btts_pct: 60 } } }, detail: D, footystats: ENTRY });
  assert.equal(rec.stages.footystats.status, 'ok');
  assert.ok(rec.blocking.every((b) => b.stage !== 'footystats'), 'sursă opțională: nu blochează');
  assert.ok(rec.markets.some((m) => (m.odds_offers ?? []).some((o) => /^footystats:/.test(o.source))));
  const miss = buildMatchRecord({ slug: 'x', candidate: { slug: 'x', match: MATCH }, detail: D });
  assert.equal(miss.stages.footystats.status, 'skipped');
  const bad = buildMatchRecord({ slug: 'x', candidate: { slug: 'x', match: MATCH }, detail: D, footystats: { ok: false, reason: '404' } });
  assert.equal(bad.stages.footystats.status, 'unavailable');
});

test('10. flag-urile pe pick-ul motorului: doar note / downgrade, niciodată exclude', () => {
  const f = footystatsFlags('1', 0.8, { ...BLOCK, prematch: { ...BLOCK.prematch, xg: { home: 0.5, away: 2.0, verified: true, source: 'snapshot' } } });
  assert.ok(f.some((x) => x.code === 'FOOTYSTATS_XG_DISAGREES' && x.severity === 'downgrade'));
  assert.ok(f.every((x) => x.severity !== 'exclude'));
  assert.deepEqual(footystatsFlags('1', 0.8, { available: false }), []);
});

test('11. gardă: fiecare consumator din lista de acoperire încă citește footystats', () => {
  const must = ['src/bot/betsPayloads.js', 'src/bot/council.js', 'src/bot/marketSelector.js', 'src/bot/marketMatrix.js', 'src/bot/pickReasons.js',
    'src/bot/lineupCheck.js', 'src/bot/matchContext.js', 'src/bot/matchPipeline.js', 'scripts/matchDetail.js', 'scripts/marketSelector.js', 'scripts/matchPipeline.js', 'scripts/matchContext.js', 'scripts/bets.js'];
  for (const f of must) assert.match(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /footystats|FootyStats/, `${f} nu mai citește FootyStats`);
  // SubQ citește prin detailStep, deci dosarul lui e acoperit de testul 2.
  assert.match(readFileSync(new URL('../src/bot/subq.js', import.meta.url), 'utf8'), /detailStep/);
});
