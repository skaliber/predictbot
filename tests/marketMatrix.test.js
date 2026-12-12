import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MATRIX, familyOf, normalizeSelection, collectOdds, bestOffer, sourceProbs, selectionsFor, evaluateRow, marketMatrix, frac,
} from '../src/bot/marketMatrix.js';

const close = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

// Un meci ca Saburtalo – Crvena Zvezda pe 10 dec 2026: totalurile PredictCamp
// dau Peste 3.5 32.2%, granularul calibrat Sub 3.5 69.4% (n=20), iar scores24
// listează „Total Goals - Under 3.5" la 1.53. Asta a fost ratat.
const names = { home: 'Saburtalo', away: 'FK Crvena Zvezda' };
const candidate = {
  slug: 's',
  match: { ...names, kickoff: '2026-12-10T17:45:00Z' },
  market_odds: [6.0, 4.4, 1.5],
  sieve_inputs: { market: [0.16, 0.22, 0.62] },
  support: { probabilities: { home_win_pct: 28.8, draw_pct: 25.8, away_win_pct: 45.4, over25_pct: 54, btts_pct: 50 } },
};
const gm = (freq, extra = {}) => ({ freq_pct: freq, n: 20, calibrated: true, one_sided: false, ci: [freq - 10, freq + 8], ...extra });
const detail = {
  granular_source: 'predictcamp',
  totals_goals: { lines: { '0.5': 94.3, '1.5': 77.9, '2.5': 54.5, '3.5': 32.2, '4.5': 16.2 } },
  monte_carlo: { home: 35.4, draw: 26.3, away: 38.3, over25: 52, btts: 49 },
  own: { home: 27.7, draw: 27.5, away: 44.8, over25: 41.7, btts: 46.8, over15: 70, over35: 20 },
  granular_sheet: { markets: {
    'Under 3.5': gm(69.4), 'Over 3.5': gm(30.6), 'Over 2.5': gm(55),
    'Corners Over 9.5': { freq_pct: 70, n: 20, calibrated: false, one_sided: false, raw_ci: [48, 85] },
  } },
  handicap: [{ line: -1.5, home: 10, push: 0, away: 90 }, { line: 1.5, home: 79, push: 0, away: 21 }, { line: -1, home: 10, push: 15, away: 75 }],
};
const external = {
  found: true,
  teams: { home: 'Saburtalo', away: 'Crvena Zvezda' },
  odds_1x2: [6.5, 4.5, 1.48],
  picks: [{ section: 'Prediction', raw: 'Total Goals - Under 3.5', odds: 1.53 }, { section: 'high_risk', raw: 'Crvena Zvezda - Handicap (-1.5)', odds: 2.6 }],
};
const ctx = { candidate, detail, external, names };

test('frac: procente și fracții', () => {
  assert.equal(frac(80), 0.8);
  assert.equal(frac(0.8), 0.8);
  assert.equal(frac('55,5'), 0.555);
  assert.equal(frac(-1), null);
  assert.equal(frac(150), null);
  assert.equal(frac(null), null);
});

test('familyOf și normalizeSelection', () => {
  assert.equal(familyOf('X2'), 'double_chance');
  assert.equal(familyOf('Under 3.5'), 'goals');
  assert.equal(familyOf('Home Over 1.5'), 'team_goals');
  assert.equal(familyOf('Corners Over 9.5'), 'corners');
  assert.equal(familyOf('AH 2 +1.5'), 'handicap');
  assert.equal(normalizeSelection('2 Over 1.5'), 'Away Over 1.5');
  assert.equal(normalizeSelection('AH 2 -1.5'), 'AH 2 -1.5');
  assert.equal(normalizeSelection('btts no'), 'BTTS No');
  assert.equal(normalizeSelection(null), null);
});

test('collectOdds: 1X2 din PredictCamp și scores24, dubla șansă estimată, pick-urile scores24 normalizate', () => {
  const offers = collectOdds(ctx);
  const u35 = offers.find((o) => o.selection === 'Under 3.5');
  assert.equal(u35.odds, 1.53);
  assert.equal(u35.source, 'scores24:Prediction');
  assert.ok(offers.some((o) => o.selection === 'AH 2 -1.5' && o.odds === 2.6));
  const x2 = offers.filter((o) => o.selection === 'X2');
  assert.ok(x2.every((o) => o.estimated));
  close(x2.find((o) => o.source === 'predictcamp').odds, 1 / (1 / 4.4 + 1 / 1.5), 0.006);
  // Cea mai bună cotă reală câștigă; estimata doar fără alternativă.
  assert.equal(bestOffer(offers, '2').odds, 1.5);
  assert.equal(bestOffer(offers, 'X2').estimated, true);
  assert.equal(bestOffer(offers, 'Over 4.5'), null);
});

test('collectOdds: cotele citite la casă (odds-<data>.json) și found:false ignorat', () => {
  const offers = collectOdds({ ...ctx, external: { found: false }, manualOdds: { source: 'betano', odds: { 'Over 1.5': '1,22', 'btts no': 1.9, bad: 0.5 } } });
  assert.equal(offers.find((o) => o.selection === 'Over 1.5').odds, 1.22);
  assert.equal(offers.find((o) => o.selection === 'BTTS No').source, 'betano');
  assert.ok(!offers.some((o) => o.source.startsWith('scores24')));
  assert.ok(!offers.some((o) => o.selection === 'bad'));
});

test('sourceProbs: fiecare sursă pe linia ei, Sub = 1 − Peste', () => {
  const p = sourceProbs('Under 3.5', ctx);
  close(p.pc_totals, 0.678);
  close(p.granular, 0.694);
  close(p.own, 0.8);
  assert.equal(p.market, undefined); // piața 1X2 nu spune nimic despre Sub 3.5
  const x2 = sourceProbs('X2', ctx);
  close(x2.market, 0.84);
  close(x2.model, 0.712);
  close(x2.pc_mc, 0.646);
  assert.ok(x2.market_s24 > 0.8 && x2.market_s24 < 0.9);
  // Handicap .5 din perspectiva gazdei: oaspetele −1.5 = `home` pe linia +1.5 răsturnată.
  close(sourceProbs('AH 2 -1.5', ctx).pc_totals, 0.21);
  close(sourceProbs('AH 1 -1.5', ctx).pc_totals, 0.1);
  // Granularul brut (colțuri) nu e sursă.
  assert.deepEqual(sourceProbs('Corners Over 9.5', ctx), {});
});

test('evaluateRow: Sub 3.5 la 1.53 cu două surse ≈ 68% iese candidat de valoare (regresia din 10 dec)', () => {
  const offers = collectOdds(ctx);
  const r = evaluateRow('Under 3.5', { ...ctx, offers });
  close(r.prob_eval, 0.678);
  assert.equal(r.sources_n, 3);
  assert.equal(r.odds, 1.53);
  close(r.ev_pct, 3.7, 0.11);
  assert.equal(r.verdict, 'candidat_valoare');
});

test('evaluateRow: sigur ≥ 80% chiar cu EV negativ; fără cotă → fara_cota cu cota minimă', () => {
  const offers = [{ selection: 'Under 4.5', odds: 1.12, source: 'x', estimated: false }];
  const d = { ...detail, granular_sheet: { markets: { 'Under 4.5': gm(86) } } };
  const r = evaluateRow('Under 4.5', { ...ctx, detail: d, offers });
  assert.equal(r.verdict, 'candidat_sigur');
  assert.ok(r.ev_pct < 0);
  const n = evaluateRow('Under 4.5', { ...ctx, detail: d, offers: [] });
  assert.equal(n.verdict, 'fara_cota');
  assert.equal(n.min_odds, Math.ceil((1.03 / n.prob_eval) * 100) / 100);
});

test('evaluateRow: reguli care resping — o sursă, granular de goluri neutilizabil, granular sub 50%, cotă < 1.05, excluderea motorului', () => {
  const offers = [{ selection: 'Over 4.5', odds: 9, source: 'x', estimated: false }];
  // O singură sursă (totalurile): nu confirmă singură.
  const one = evaluateRow('Over 4.5', { ...ctx, offers });
  assert.equal(one.verdict, 'respins');
  assert.match(one.reasons.join(), /o singură sursă/);
  // Granular unilateral → piețele de goluri ies.
  const noG = evaluateRow('Under 3.5', { ...ctx, detail: { ...detail, granular_source: 'predictcamp_one_sided' }, offers: collectOdds(ctx) });
  assert.equal(noG.verdict, 'respins');
  assert.match(noG.reasons.join(), /granular de goluri/);
  // Granularul calibrat sub 50% când o sursă e peste.
  const against = evaluateRow('Over 2.5', { ...ctx, detail: { ...detail, granular_sheet: { markets: { 'Over 2.5': gm(40) } } }, offers: [{ selection: 'Over 2.5', odds: 2.5, source: 'x', estimated: false }] });
  assert.equal(against.verdict, 'respins');
  assert.match(against.reasons.join(), /sub 50%/);
  const tiny = evaluateRow('X2', { ...ctx, offers: [{ selection: 'X2', odds: 1.02, source: 'x', estimated: true }] });
  assert.match(tiny.reasons.join(), /sub 1.05/);
  const ex = evaluateRow('2', { ...ctx, offers: collectOdds(ctx), engineExcluded: { selection: '2', codes: ['NO_ENSEMBLE'] } });
  assert.equal(ex.verdict, 'respins');
  assert.match(ex.reasons.join(), /NO_ENSEMBLE/);
});

test('evaluateRow: o cotă mare la o casă nu e valoare dacă piața aceleiași case o dă la fel de improbabilă', () => {
  // scores24 1X2: 8.3 / 5.2 / 1.33 — de-vigat, gazda ~11%. PredictCamp o dă 16%.
  const e = { ...external, odds_1x2: [8.3, 5.2, 1.33] };
  const offers = collectOdds({ ...ctx, external: e });
  const r = evaluateRow('1', { ...ctx, external: e, offers });
  assert.ok(r.probs.market_s24 < r.probs.market);
  assert.equal(r.prob_eval, r.probs.market_s24);
  assert.ok(r.ev_pct < MATRIX.valueEvPct);
  assert.notEqual(r.verdict, 'candidat_valoare');
});

test('evaluateRow: doar frecvență brută → respins cu motiv; fără nimic → neevaluat', () => {
  const c = evaluateRow('Corners Over 9.5', { ...ctx, offers: [] });
  assert.equal(c.verdict, 'respins');
  assert.match(c.reasons[0], /nu confirmă singur/);
  const dnb = evaluateRow('DNB 2', { ...ctx, offers: [{ selection: 'DNB 2', odds: 1.2, source: 'x', estimated: false }] });
  assert.equal(dnb.verdict, 'neevaluat');
});

test('marketMatrix: fiecare selecție din catalog, fișă și cote are un rând cu verdict și motiv', () => {
  const rows = marketMatrix(ctx);
  const sels = new Set(rows.map((r) => r.selection));
  for (const s of ['1', 'X', '2', '1X', 'X2', '12', 'BTTS Yes', 'BTTS No', 'Over 0.5', 'Under 4.5', 'Corners Over 9.5', 'AH 2 -1.5', 'AH 1 +1.5']) {
    assert.ok(sels.has(s), `lipsește ${s}`);
  }
  assert.ok(!sels.has('AH 1 -1')); // linia întreagă (push) nu intră în catalog
  assert.equal(rows.length, sels.size);
  assert.ok(rows.every((r) => r.verdict && r.reasons.length > 0));
  assert.equal(rows[0].verdict, 'candidat_valoare'); // ordonat: valoare, sigur, fără cotă, respins, neevaluat
  assert.equal(selectionsFor({ detail: null, offers: [] }).length, 18);
});

test('pct: câmpurile în procente sub 1% rămân sub 1% (handicap 0.1 = 0.1%, nu 10%)', async () => {
  const { pct } = await import('../src/bot/marketMatrix.js');
  assert.equal(pct(0.1), 0.001);
  assert.equal(pct(55), 0.55);
  assert.equal(pct(101), null);
  const d = { ...detail, handicap: [{ line: 1.5, home: 99.9, push: 0, away: 0.1 }], monte_carlo: { home: 98.9, draw: 0.8, away: 0.3 } };
  close(sourceProbs('AH 2 -1.5', { ...ctx, detail: d }).pc_totals, 0.001, 1e-6);
  close(sourceProbs('X', { ...ctx, detail: d }).pc_mc, 0.008, 1e-6);
});

test('bestOffer: citatul scores24 la > 3pp de cota citită la casă nu mai e „cea mai bună"', () => {
  const offers = collectOdds({
    external: { found: true, teams: { home: 'PSG', away: 'X' }, picks: [{ raw: 'Total Goals - Under 3.5', odds: 1.75, section: 'editor' }] },
    manualOdds: { source: 'betano', odds: { 'Under 3.5': 1.62 } },
    names: { home: 'PSG', away: 'X' },
  });
  // 1/1.62 − 1/1.75 = 4.6pp → pagina casei
  assert.equal(bestOffer(offers, 'Under 3.5').odds, 1.62);
  const close = collectOdds({ external: { found: true, picks: [{ raw: 'Total Goals - Under 3.5', odds: 1.75 }] }, manualOdds: { source: 'betano', odds: { 'Under 3.5': 1.70 } } });
  // 1.7pp: citatul rămâne cea mai bună ofertă
  assert.equal(bestOffer(close, 'Under 3.5').odds, 1.75);
  // fără cotă la casă, nimic nu se schimbă
  assert.equal(bestOffer(collectOdds({ external: { found: true, picks: [{ raw: 'Total Goals - Under 3.5', odds: 1.75 }] } }), 'Under 3.5').odds, 1.75);
});
