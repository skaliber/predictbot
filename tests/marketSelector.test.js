import test from 'node:test';
import assert from 'node:assert/strict';
import {
  selectionUniverse, familyOf, sideOfSelection, matrixProb, marketProbFor, oddsBook, normalizeSelection,
  selectorInput, selectMarkets, picksFromSelection, SELECTOR, VALUE_ONLY_FLAGS,
} from '../src/bot/marketSelector.js';
import { marketOf, marketStatus, isPromoted, valueAllowed, loadAllowlist, allowlistStatus } from '../src/bot/marketValidation.js';
import { scoreMatrix } from '../src/models/poisson.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

// O linie de fișă granular (forma granularSheet).
const line = (freq, { calibrated = true, n = 20, one_sided = false } = {}) => ({ freq_pct: freq, raw_pct: freq, calibrated, n, one_sided });

function baseInput(over = {}) {
  return selectorInput({
    slug: 'a-b', match: { home: 'A', away: 'B', league: 'Liga' },
    dc: { lambda_home: 1.5, lambda_away: 1.0, rho: -0.05 },
    own: { home: 1.5, away: 1.0 },
    sheet: { source: 'predictcamp', goals_usable: true, markets: { 'Over 1.5': line(78), 'Under 1.5': line(22), 'Under 4.5': line(90), 'Over 4.5': line(10), 'Over 2.5': line(55), 'Under 2.5': line(45), 'BTTS Yes': line(50), 'BTTS No': line(50) } },
    cornersInput: { home: { for: 5, against: 5, n: 10 }, away: { for: 5, against: 5, n: 10 } },
    market1x2: [1.9, 3.6, 4.2],
    ...over,
  });
}

test('matrixProb: valori din matrice Poisson cunoscute, piețele binare însumează 1', () => {
  const m = scoreMatrix(1.2, 0.8, 12);
  close(matrixProb(m, '1') + matrixProb(m, 'X') + matrixProb(m, '2'), 1);
  // totalul e Poisson(2): P(Sub 1.5) = e^-2 (1 + 2) = 0.40601
  close(matrixProb(m, 'Under 1.5'), 3 * Math.exp(-2), 1e-6);
  // gazda peste 0.5 = 1 − e^-1.2
  close(matrixProb(m, 'Home Over 0.5'), 1 - Math.exp(-1.2), 1e-6);
  // BTTS = (1 − e^-1.2)(1 − e^-0.8)
  close(matrixProb(m, 'BTTS Yes'), (1 - Math.exp(-1.2)) * (1 - Math.exp(-0.8)), 1e-6);
  close(matrixProb(m, 'AH 1 -1.5') + matrixProb(m, 'AH 2 +1.5'), 1);
  // DNB 1 = P(1) / (P(1) + P(2))
  close(matrixProb(m, 'DNB 1'), matrixProb(m, '1') / (matrixProb(m, '1') + matrixProb(m, '2')));
});

test('oddsBook: dutching din 1X2 dă exact cotele 1X / X2 / DNB, iar cota cea mai mică câștigă', () => {
  const b = oddsBook({ market1x2: [2, 4, 4], scores24: [{ selection: '1X', odds: 1.2 }, { selection: '1 Over 1.5', odds: 1.9 }] });
  close(b['X2'].odds, 2);                  // 1 / (1/4 + 1/4)
  close(b['DNB 1'].odds, 1.5);             // 2 · 3/4
  assert.equal(b['1X'].odds, 1.2);         // scores24 1.2 < dutching 1.33
  assert.equal(b['1X'].source, 'scores24');
  assert.equal(b['Home Over 1.5'].odds, 1.9);
  assert.equal(b['Corners Under 9.5'], undefined); // nimic inventat
  const fd = oddsBook({ fd: { over_under_odds: { 2.5: { over: 1.8, under: 2.0 } }, btts_odds: { yes: 1.7, no: 2.1 } } });
  assert.equal(fd['Under 2.5'].odds, 2.0);
  assert.equal(fd['BTTS No'].source, 'bet365');
});

test('normalizeSelection și familiile', () => {
  assert.equal(normalizeSelection('2 Under 0.5'), 'Away Under 0.5');
  assert.deepEqual(familyOf('Corners Under 9.5'), { family: 'Corners Under', dir: 'Under', line: 9.5 });
  assert.equal(familyOf('AH 2 +1.5').family, 'AH away');
  assert.equal(sideOfSelection('AH 2 +1.5'), 'away');
  assert.equal(sideOfSelection('X'), null);
  assert.ok(selectionUniverse().includes('Corners Over 12.5'));
  assert.ok(!selectionUniverse().includes('AH 1 -0.5')); // = „1"
});

test('marketValidation: piețele noi sunt nevalidate, allowlist-ul cere n ≥ 200, CLV > 0, ROI > 0', () => {
  assert.equal(marketOf('AH 1 -1.5'), 'asian_handicap');
  assert.equal(marketOf('Home Over 1.5'), 'team_totals');
  assert.equal(marketOf('Corners Under 9.5'), 'corners');
  assert.equal(marketOf('Under 4.5'), 'over_under');
  assert.equal(marketStatus('Corners Under 9.5').status, 'unvalidated');
  assert.equal(marketStatus('1').status, 'existing');
  assert.ok(!isPromoted({ market: 'corners', oos_n: 199, oos_clv: 0.01, oos_roi: 0.02 }));
  assert.ok(!isPromoted({ market: 'corners', oos_n: 500, oos_clv: 0, oos_roi: 0.02 }));
  const ok = { market: 'corners', oos_n: 240, oos_clv: 0.01, oos_roi: 0.03 };
  assert.ok(valueAllowed(marketStatus('Corners Under 9.5', { allowlist: [ok] })));
});

test('probabilitatea e cea mai prudentă dintre surse, cu ≥ 2 surse care confirmă', () => {
  const r = selectMarkets(baseInput());
  const e = r.evaluations.find((x) => x.selection === 'Over 1.5');
  const probs = e.sources.map((s) => s.prob);
  assert.equal(e.prob, Math.min(...probs));
  assert.ok(e.sources.some((s) => s.source === 'granular' && s.prob === 0.78));
  assert.ok(e.confirming >= 2);
});

test('sigurul: cea mai strânsă linie ≥ 80% (nu Peste 0.5 la 95%), fără excluderi', () => {
  const r = selectMarkets(baseInput());
  assert.ok(r.safe, r.summary);
  assert.ok(r.safe.prob >= SELECTOR.minSafe);
  // în familia lui, nicio altă linie trecută nu e mai strânsă
  const fam = r.evaluations.filter((x) => x.family === r.safe.family && x.prob >= SELECTOR.minSafe && x.confirming >= 2
    && !x.flags.some((f) => f.severity === 'exclude' || (f.severity === 'downgrade' && f.code !== 'UNVALIDATED_MARKET')));
  assert.equal(Math.min(...fam.map((x) => x.prob)), r.safe.prob);
  // fiecare familie are un rând de decizie cu motiv
  const fams = new Set(r.evaluations.map((x) => x.family));
  assert.equal(r.decisions.length, fams.size);
  assert.ok(r.decisions.every((d) => typeof d.reason === 'string' && d.reason.length > 0));
});

test('fără cotă reală nu există valoare; cu cotă sub minOdds nici', () => {
  const none = selectMarkets(baseInput({ market1x2: null }));
  assert.equal(none.value, null);
  assert.ok(none.evaluations.every((e) => e.odds === 0 || e.odds_source === 'scores24'));
  // cotă scores24 mult peste prețul corect pe Peste 1.5, cu piața de-vigată (Bet365) în surse → valoare
  const fd = { over_under: { 1.5: { current: [0.75, 0.25] } } };
  const r = selectMarkets(baseInput({ market1x2: null }), { fd, scores24Picks: [{ selection: 'Over 1.5', odds: 1.6 }] });
  const e = r.evaluations.find((x) => x.selection === 'Over 1.5');
  assert.ok(e.sources.some((x) => x.source === 'market'));
  assert.ok(e.prob * 1.6 - 1 > 0.03);
  assert.equal(r.value?.selection, 'Over 1.5');
  // aceeași selecție la o cotă sub minOdds → nu
  const low = selectMarkets(baseInput({ market1x2: null }), { fd, scores24Picks: [{ selection: 'Over 1.5', odds: 1.2 }] });
  assert.equal(low.value, null);
});

test('valoare pe o piață nevalidată (cornere) rămâne în umbră, nu la valoare', () => {
  const inp = baseInput({ market1x2: null });
  inp.sheet.markets['Corners Under 12.5'] = line(90, { calibrated: false });
  const r = selectMarkets(inp, { scores24Picks: [{ selection: 'Corners Under 12.5', odds: 1.6 }] });
  assert.equal(r.value, null);
  assert.equal(r.value_unvalidated?.selection, 'Corners Under 12.5');
  assert.ok(r.value_unvalidated.flags.some((f) => f.code === 'UNVALIDATED_MARKET'));
  const picks = picksFromSelection([r]);
  const p = picks.find((x) => x.selection === 'Corners Under 12.5');
  assert.equal(p.unvalidated, true);
  assert.equal(p.role, 'value');
});

test('rotație masivă: nicio piață de rezultat pe echipa aceea (1, 1X, DNB, AH)', () => {
  const r = selectMarkets(baseInput(), { rotated: ['home'] });
  for (const sel of ['1', '1X', 'DNB 1', 'AH 1 -1.5', 'AH 1 +1.5']) {
    const e = r.evaluations.find((x) => x.selection === sel);
    assert.ok(e.flags.some((f) => f.code === 'ROTATION' && f.severity === 'exclude'), sel);
  }
  assert.ok(!r.evaluations.find((x) => x.selection === 'Under 4.5').flags.some((f) => f.code === 'ROTATION'));
  assert.notEqual(sideOfSelection(r.safe?.selection), 'home');
});

test('goluri fără granular utilizabil → exclus (ca în motor)', () => {
  const r = selectMarkets(baseInput({ sheet: { source: 'predictcamp', goals_usable: false, markets: {} } }));
  const e = r.evaluations.find((x) => x.selection === 'Under 4.5');
  assert.ok(e.flags.some((f) => f.code === 'GOALS_NO_GRANULAR' && f.severity === 'exclude'));
  assert.ok(!r.safe || !/Over|Under|BTTS/.test(r.safe.selection) || /^Corners/.test(r.safe.selection));
});

test('linie calibrată sub 50% când motorul e peste → GRANULAR_LINE_AGAINST', () => {
  const inp = baseInput();
  inp.sheet.markets['Over 1.5'] = line(40);
  const e = selectMarkets(inp).evaluations.find((x) => x.selection === 'Over 1.5');
  assert.ok(e.flags.some((f) => f.code === 'GRANULAR_LINE_AGAINST'));
});

test('surse în dezacord ≥ 15pp (cazul Benfica −1.5: 78% vs 41%) → coborât, nu sigur', () => {
  // motorul vede gazda mult mai puternică decât calculul propriu
  const r = selectMarkets(baseInput({ dc: { lambda_home: 3.2, lambda_away: 0.4 }, own: { home: 1.4, away: 1.0 } }));
  const e = r.evaluations.find((x) => x.selection === 'AH 1 -1.5');
  assert.ok(e.flags.some((f) => f.code === 'SOURCES_DISAGREE'));
  assert.equal(e.prob, Math.min(...e.sources.map((s) => s.prob)));
});

test('cupe (ligi diferite): calculul propriu nu intră pe piețele de rezultat', () => {
  const r = selectMarkets(baseInput({ crossLeague: true }));
  const side = r.evaluations.find((x) => x.selection === '1X');
  assert.ok(!side.sources.some((s) => s.source === 'own'));
  const tot = r.evaluations.find((x) => x.selection === 'Under 4.5');
  assert.ok(tot.sources.some((s) => s.source === 'own'));
});

test('cornere: granularul brut singur nu confirmă; lângă model e a doua sursă (și coboară)', () => {
  const inp = baseInput();
  inp.sheet.markets['Corners Under 9.5'] = line(40, { calibrated: false });
  const both = selectMarkets(inp).evaluations.find((x) => x.selection === 'Corners Under 9.5');
  assert.equal(both.confirming, 2);
  assert.equal(both.prob, 0.4);
  assert.ok(both.flags.some((f) => f.code === 'CORNERS_SAME_HISTORY'));
  const rawOnly = selectMarkets({ ...inp, corners: null }).evaluations.find((x) => x.selection === 'Corners Under 9.5');
  assert.equal(rawOnly.confirming, 0);
  assert.ok(rawOnly.flags.some((f) => f.code === 'SINGLE_SOURCE_PROB'));
});

test('picksFromSelection: o intrare per selecție, odds 0 fără cotă, prob fracție', () => {
  const r = selectMarkets(baseInput({ market1x2: null }));
  const picks = picksFromSelection([r, null]);
  for (const p of picks) {
    assert.ok(p.prob > 0 && p.prob <= 1);
    assert.ok(p.odds === 0 || p.odds > 1);
    assert.ok(p.slug && p.selection && p.label);
  }
  assert.equal(new Set(picks.map((p) => `${p.slug}|${p.selection}`)).size, picks.length);
});

test('marketProbFor: DNB din 1X2 de-vigat, Peste/Sub din Bet365', () => {
  close(marketProbFor('DNB 1', { fair1x2: [0.5, 0.3, 0.2] }), 0.5 / 0.7);
  assert.equal(marketProbFor('Under 2.5', { fd: { over_under: { 2.5: { current: [0.55, 0.45] } } } }), 0.45);
  assert.equal(marketProbFor('Corners Over 9.5', { fair1x2: [0.5, 0.3, 0.2] }), null);
});

test('review: LINE_AGAINST se aplică și fără motor (calculul propriu ≥ 50%)', () => {
  const inp = baseInput({ dc: null, own: { home: 1.55, away: 1.25 } });
  inp.sheet.markets['Over 2.5'] = { ...line(46), n: 40 };
  const r = selectMarkets(inp, { scores24Picks: [{ selection: 'Over 2.5', odds: 2.5 }] });
  const e = r.evaluations.find((x) => x.selection === 'Over 2.5');
  assert.ok(e.flags.some((f) => f.code === 'GRANULAR_LINE_AGAINST'));
  assert.notEqual(r.value?.selection, 'Over 2.5');
});

test('review: a doua valoare nu dispare și motivul familiei e adevărat', () => {
  const fd = { over_under: { 1.5: { current: [0.75, 0.25] }, 4.5: { current: [0.08, 0.92] } } };
  const r = selectMarkets(baseInput({ market1x2: null }), { fd, scores24Picks: [{ selection: 'Over 1.5', odds: 1.6 }, { selection: 'Under 4.5', odds: 1.4 }] });
  assert.ok(r.value);
  const other = r.value.selection === 'Over 1.5' ? 'Under 4.5' : 'Over 1.5';
  assert.ok(r.value_others.some((v) => v.selection === other));
  const row = r.decisions.find((d) => d.family === familyOf(other).family && d.selection === other);
  assert.ok(row, 'rândul familiei numește linia de valoare');
  assert.ok(!/< minim/.test(row.reason));
});

test('sigurul: nu peste 93% și nu sub cota 1.10; între familii, cea mai strânsă', () => {
  const r = selectMarkets(baseInput());
  assert.ok(r.safe.prob <= SELECTOR.maxSafe);
  assert.ok(!(r.safe.odds > 1 && r.safe.odds < SELECTOR.minSafeOdds));
  for (const alt of r.safe_alternatives) if ((alt.odds > 1) === (r.safe.odds > 1)) assert.ok(alt.prob >= r.safe.prob);
});

test('rotația scoate și „12"; totalul echipei rotite e coborât; 1X2 invalid nu aruncă', () => {
  const r = selectMarkets(baseInput({ market1x2: [1.2, null, 9] }), { rotated: ['away'] });
  assert.ok(r.evaluations.find((x) => x.selection === '12').flags.some((f) => f.code === 'ROTATION'));
  assert.ok(r.evaluations.find((x) => x.selection === 'Away Under 1.5').flags.some((f) => f.code === 'ROTATION_TEAM_TOTAL'));
  assert.ok(!r.evaluations.some((x) => x.odds_source === 'market_odds'));
});

test('DNB: EV-ul raportat e cel real, (o·p − 1)·(1 − P(egal)); dutching rotunjit în jos', () => {
  const b = oddsBook({ market1x2: [2.0, 3.0, 4.0] });
  assert.equal(b['DNB 1'].odds, 1.33);   // 2·2/3 = 1.3333 → în jos
  assert.equal(b['1X'].odds, 1.2);       // 1/(0.5 + 0.333) = 1.2
  const r = selectMarkets(baseInput({ market1x2: null }), { scores24Picks: [{ selection: 'DNB 1', odds: 1.9 }] });
  const e = r.evaluations.find((x) => x.selection === 'DNB 1');
  const draws = e.sources.length; assert.ok(draws > 0);
  assert.ok(e.ev_pct < Math.round((1.9 * e.prob - 1) * 1000) / 10, 'EV scalat cu 1 − P(egal)');
});

test('marketSelectionMarkdown: fără sigur, coloana arată doar motivul sigurului', async () => {
  const { marketSelectionMarkdown } = await import('../src/bot/marketReport.js');
  const md = marketSelectionMarkdown({ matches: [{ slug: 's', match: { home: 'A', away: 'B' }, safe: null, value: null,
    value_unvalidated: { selection: 'Corners Over 9.5', odds: 2, odds_source: 'scores24', ev_pct: 6.4 },
    summary: 'sigur: nimic · valoare: nimic · umbră: Corners Over 9.5', decisions: [] }], picks: [] });
  const row = md.split('\n').find((l) => l.includes('| A – B |'));
  assert.match(row, /\| sigur: nimic \|/);
  assert.equal((row.match(/Corners Over 9\.5/g) ?? []).length, 1);
});

test('oddsBook: cotele de casă (odds-<data>.json) intră cu sursa bookmaker, inclusiv dubla șansă', () => {
  const b = oddsBook({ bookmaker: { '1X': 1.3, 'Under 3.5': 1.5, 'BTTS No': 'x', 'X2': 1 } });
  assert.deepEqual(b['1X'], { odds: 1.3, source: 'bookmaker' });
  assert.deepEqual(b['Under 3.5'], { odds: 1.5, source: 'bookmaker' });
  assert.equal(b['BTTS No'], undefined);
  assert.equal(b.X2, undefined);
});

test('selectMarkets: un leg de rezultat (1X) cu cotă iese separat de linia de goluri', () => {
  // Gazda favorită clară, meci cu puține goluri: Sub 4.5 și 1X trec ambele de 80%.
  const input = selectorInput({
    slug: 's', match: { home: 'A', away: 'B' },
    dc: { lambda_home: 1.5, lambda_away: 0.6, rho: -0.05 },
    own: { home: 1.5, away: 0.6 },
    market1x2: [1.6, 4.0, 6.0],
  });
  const r = selectMarkets(input, { bookmakerOdds: { '1X': 1.18, 'Under 4.5': 1.12 } });
  const all = [r.safe, r.safe_result].filter(Boolean).map((e) => e.selection);
  assert.ok(all.some((s) => ['1', '1X'].includes(s)), `lipsește legul de rezultat: ${all.join(', ')}`);
  const picks = picksFromSelection([r]);
  assert.ok(picks.some((p) => ['1', '1X'].includes(p.selection) && p.role.includes('safe') && p.odds > 1));
});

test('12 dec 2026: EV doar față de cota casei (fără piață de-vigată) nu e valoare, ci umbră', () => {
  // Fără Bet365 / 1X2 pe linia de goluri: EV-ul vine doar din dezacordul model – casă.
  const r = selectMarkets(baseInput({ market1x2: null }), { scores24Picks: [{ selection: 'Over 1.5', odds: 1.6 }] });
  const e = r.evaluations.find((x) => x.selection === 'Over 1.5');
  assert.ok(e.ev_pct > 0);
  assert.ok(e.flags.some((f) => f.code === 'MODEL_ONLY_EDGE' && f.severity === 'downgrade'));
  assert.equal(r.value, null);
  assert.equal(r.value_unvalidated?.selection, 'Over 1.5');
  // Flag-ul oprește doar valoarea: sigurul pe aceeași linie nu e blocat de el.
  assert.ok(VALUE_ONLY_FLAGS.has('MODEL_ONLY_EDGE'));
});

test('12 dec 2026: valoarea cere șansă ≥ 40% (Sub 1.5 @4.51 cu 24% era coadă de model)', () => {
  const fd = { over_under: { 1.5: { current: [0.7, 0.3] } } };
  const r = selectMarkets(baseInput({ market1x2: null }), { fd, scores24Picks: [{ selection: 'Under 1.5', odds: 9 }] });
  const e = r.evaluations.find((x) => x.selection === 'Under 1.5');
  assert.ok(e.prob < SELECTOR.minValueProb && e.ev_pct > 0);
  assert.ok(e.flags.some((f) => f.code === 'VALUE_LOW_PROB'));
  assert.notEqual(r.value?.selection, 'Under 1.5');
});

test('review: sigurul și umbra pe aceeași linie — picks păstrează „unvalidated", panelul n-o arată la Valoare', () => {
  // Sub 4.5 @1.25 doar de la scores24: EV > 0 doar față de casă → umbră, dar e și sigurul.
  const r = selectMarkets(baseInput({ market1x2: null }), { scores24Picks: [{ selection: 'Under 4.5', odds: 1.25 }] });
  assert.equal(r.safe?.selection, 'Under 4.5');
  assert.equal(r.value_unvalidated?.selection, 'Under 4.5');
  assert.equal(r.value, null);
  const p = picksFromSelection([r]).find((x) => x.selection === 'Under 4.5');
  assert.equal(p.unvalidated, true);
  assert.match(p.role, /safe/);
  assert.match(r.summary ?? '', /fără piață de-vigată/);
});

test('allowlist lipsă / gol: nicio piață nu e promovată, UNVALIDATED_MARKET rămâne downgrade, allowlistStatus spune missing', () => {
  const gone = '/nu/exista/market-allowlist.json';
  assert.deepEqual(loadAllowlist(gone), []);
  assert.deepEqual(allowlistStatus(gone), { entries: [], missing: true, path: gone });
  const real = allowlistStatus();
  assert.equal(real.missing, false);
  assert.deepEqual(real.entries, []); // config/market-allowlist.json = [] (FR-018)
  assert.deepEqual(loadAllowlist(), []);
  const st = marketStatus('Corners Under 9.5', { allowlist: loadAllowlist(gone) });
  assert.equal(st.status, 'unvalidated');
  assert.equal(valueAllowed(st), false);
});

// ---- T135/T139 (Faza 8): surse noi lower_only din rutele integrate ----
import { batchProb, ownLambdaProb, poissonCdf, refereeCaution } from '../src/bot/routeSources.js';
import { selectorInput as _si, selectMarkets as _sel } from '../src/bot/marketSelector.js';
import { pickReasons as _pr } from '../src/bot/pickReasons.js';
import { sourceRoles as _roles } from '../src/bot/legCards.js';

const BATCH = { get_match_batch_simulations: { status: 'ok', data: { status: 'complete', consensus: { probabilities: { home: 50, draw: 20, away: 30 }, avg_btts_pct: 40, avg_over25_pct: 60 } } } };

test('T135: batch-simulations dă probabilități doar pe liniile sursei (1X2, 2.5, BTTS)', () => {
  assert.equal(batchProb('1', BATCH), 0.5);
  assert.equal(batchProb('X', BATCH), 0.2);
  assert.equal(batchProb('Over 2.5', BATCH), 0.6);
  assert.ok(Math.abs(batchProb('Under 2.5', BATCH) - 0.4) < 1e-12);
  assert.equal(batchProb('BTTS Yes', BATCH), 0.4);
  assert.equal(batchProb('Over 1.5', BATCH), null);
  assert.equal(batchProb('1X', BATCH), null);
  assert.equal(batchProb('1', { get_match_batch_simulations: { status: 'ok', data: { status: 'in_progress' } } }), null);
  assert.equal(batchProb('1', { get_match_batch_simulations: { status: 'unavailable', reason: 'not_found' } }), null);
});

test('T139: modelul propriu din λ e Poisson pe echipă, pe valori analitice', () => {
  // λ=1: P(0)=e^-1, P(≤1)=2e^-1
  assert.ok(Math.abs(poissonCdf(0, 1) - Math.exp(-1)) < 1e-12);
  assert.ok(Math.abs(poissonCdf(1, 1) - 2 * Math.exp(-1)) < 1e-12);
  const dc = { lambda_home: 1, lambda_away: 2 };
  assert.ok(Math.abs(ownLambdaProb('Home Under 1.5', dc) - 2 * Math.exp(-1)) < 1e-12);
  assert.ok(Math.abs(ownLambdaProb('Home Over 1.5', dc) - (1 - 2 * Math.exp(-1))) < 1e-12);
  assert.ok(Math.abs(ownLambdaProb('Away Under 0.5', dc) - Math.exp(-2)) < 1e-12);
  assert.equal(ownLambdaProb('Over 2.5', dc), null);
});

const DCIN = { lambda_home: 1.6, lambda_away: 1.1, rho: -0.03 };
const evalOf = (routes) => {
  const input = _si({ slug: 'a-vs-b', dc: DCIN, own: { home: 1.6, away: 1.1 }, routes });
  const res = _sel(input);
  return res;
};

test('T135: batch ca sursă lower_only coboară prob, dar confirming rămâne la motor + own (≥ 2 surse nu crește)', () => {
  const lowBatch = { get_match_batch_simulations: { status: 'ok', data: { status: 'complete', consensus: { probabilities: { home: 10, draw: 20, away: 70 }, avg_btts_pct: 5, avg_over25_pct: 5 } } } };
  const ev = (routes) => evalOf(routes).evaluations.find((x) => x.selection === 'Over 2.5');
  const base = ev(null);
  const low = ev(lowBatch);
  assert.ok(!base.sources.some((s) => s.source === 'batch_simulations'));
  const bs = low.sources.find((s) => s.source === 'batch_simulations');
  assert.deepEqual([bs.confirms, bs.lower_only, bs.source_role], [false, true, 'lower_only']);
  assert.equal(low.prob, 0.05);
  assert.ok(low.prob < base.prob);
  assert.equal(low.confirming, base.confirming);
});

test('T139: own_lambda apare pe goluri pe echipă ca lower_only și nu schimbă confirming', () => {
  const e = evalOf(null).evaluations.find((x) => x.selection === 'Home Over 1.5');
  const ol = e.sources.find((s) => s.source === 'own_lambda');
  assert.deepEqual([ol.confirms, ol.lower_only], [false, true]);
  assert.ok(Math.abs(ol.prob - (1 - poissonCdf(1, 1.6))) < 1e-3);
  assert.ok(!evalOf(null).evaluations.find((x) => x.selection === 'Over 2.5').sources.some((s) => s.source === 'own_lambda'));
});

test('T135: arbitrul e `info`: doar caution pe cartonașe, niciun efect pe alte piețe', () => {
  const routes = { get_fs_referee: { status: 'ok', data: { name: 'A. Taylor', cards_per_match: 4.8 } } };
  assert.match(refereeCaution('Cards Over 4.5', routes), /A\. Taylor.*4\.8/);
  assert.equal(refereeCaution('Over 2.5', routes), null);
  const { cautions } = _pr({ selection: 'Cards Over 4.5', detail: { routes } });
  assert.ok(cautions.some((c) => /arbitru/.test(c)));
  const none = _pr({ selection: 'Over 2.5', detail: { routes } });
  assert.ok(!none.cautions.some((c) => /arbitru/.test(c)));
});

test('T135: source_role pe fișa pariului: batch/own_lambda/footystats = lower_only', () => {
  const r = _roles({ probs: { motor: 0.6, batch_simulations: 0.5, own_lambda: 0.55, footystats_xg: 0.5, granular: 0.7 } });
  assert.deepEqual(r, { motor: 'confirms', batch_simulations: 'lower_only', own_lambda: 'lower_only', footystats_xg: 'lower_only', granular: 'confirms' });
});

test('T135: marketMatrix pune batch_simulations în probs (lower_only, nu în sources_n)', async () => {
  const { evaluateRow, LOWER_ONLY_SOURCES } = await import('../src/bot/marketMatrix.js');
  assert.ok(LOWER_ONLY_SOURCES.includes('batch_simulations'));
  const detail = { routes: BATCH };
  const row = evaluateRow('Over 2.5', { detail });
  assert.equal(row.probs.batch_simulations, 0.6);
  const without = evaluateRow('Over 2.5', { detail: {} });
  assert.equal(row.sources_n, without.sources_n);
});
