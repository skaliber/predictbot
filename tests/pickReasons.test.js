import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSelection, pickReasons, sieveReason } from '../src/bot/pickReasons.js';

// Fișa FCSB – Sepsi din 12 dec 2026 (matchDetail), redusă la câmpurile citite.
const DETAIL = {
  match: { home: 'FC FCSB', away: 'Sepsi OSK' },
  own: { home: 47.7, draw: 25.3, away: 27, over15: 74.2, over25: 49.4, over35: 27.5, under35: 72.5, under45: 87, btts: 52.6 },
  monte_carlo: { home: 63.8, draw: 21.6, away: 14.6, over25: 49.4, btts: 45.3 },
  totals_goals: { expected: { total: 2.58, home: 1.85, away: 0.73 }, lines: { '1.5': 72.9, '2.5': 47.7, '3.5': 26, '4.5': 12 } },
  granular_safe: [{ selection: 'Under 4.5', freq_pct: 89.3, ci_low: 69.9, n: 20, calibrated: true }],
  granular_sheet: {
    home_at_home: { win_pct: 50, avg_goals: 3.5, scored_per_match: 2.1, conceded_per_match: 1.4, sample_size: 10 },
    away_away: { win_pct: 40, avg_goals: 1.8, scored_per_match: 0.8, conceded_per_match: 1, failed_to_score_pct: 30, sample_size: 10 },
    form: { home_ppg: 2, away_ppg: 1.2 },
    table: { home: { position: 6 }, away: { position: 10 }, size: 16 },
  },
  h2h: { record: '8-2-0', n: 10, avg_goals: 2.7, last: ['2026-08 Sepsi OSK 0-0 FC FCSB', '2025-02 FC FCSB 3-0 Sepsi OSK', '2024-09 Sepsi OSK 0-1 FC FCSB', '2024-04 Sepsi OSK 2-2 FC FCSB', '2024-03 FC FCSB 2-1 Sepsi OSK'] },
  form: { home: 'W2-0 W4-0 W2-0 D0-0 L0-1', away: 'L0-2 L1-2 W1-0 L1-3 W2-1' },
  ensemble: { prediction: '1', confidence: 69 },
  favourite: { side: '1', prob: 0.705, odds: 1.35 },
};

test('parseSelection: rezultat, goluri, echipă, BTTS', () => {
  assert.deepEqual(parseSelection('1X').outcomes, ['1', 'X']);
  assert.equal(parseSelection('1X').side, 'home');
  assert.equal(parseSelection('X2').side, 'away');
  assert.equal(parseSelection('X').side, null);
  assert.equal(parseSelection('DNB 2').dnb, true);
  assert.deepEqual(parseSelection('Under 4.5'), { kind: 'goals', over: false, line: 4.5 });
  assert.deepEqual(parseSelection('Home Over 1.5'), { kind: 'team_goals', over: true, line: 1.5, side: 'home' });
  assert.equal(parseSelection('BTTS No').yes, false);
  assert.equal(parseSelection('Corners Over 9.5').kind, 'other');
});

test('pickReasons: Sub 4.5 — fiecare motiv e o cifră din fișă, cel mult 10', () => {
  const { reasons, cautions } = pickReasons({ selection: 'Under 4.5', detail: DETAIL,
    pick: { prob: 0.87, odds: 1.19, council_support: 3 } });
  assert.ok(reasons.length <= 10);
  assert.ok(reasons.includes('Poisson propriu (medii acasă/deplasare): sub 4.5 87%'));
  assert.ok(reasons.includes('totalurile PredictCamp: sub 4.5 88%'));     // 100 − 12
  assert.ok(reasons.some((r) => /^granular calibrat: 89% \(Wilson brut ≥ 70%\), n=20$/.test(r)));
  assert.ok(reasons.some((r) => r.startsWith('H2H: 5/5 sub 4.5')));     // scorurile din last[], nu data
  assert.ok(reasons.some((r) => r.startsWith('FC FCSB, ultimele 5: 5/5 sub 4.5')));
  assert.equal(cautions.length, 0);
});

test('pickReasons: o cifră împotrivă merge la contra, nu la motive', () => {
  // Peste 2.5: modelele dau sub 50% → contra.
  const { reasons, cautions } = pickReasons({ selection: 'Over 2.5', detail: DETAIL });
  assert.ok(cautions.some((c) => c.startsWith('Poisson propriu')));
  assert.ok(cautions.some((c) => c.startsWith('Monte Carlo')));
  assert.ok(!reasons.some((r) => r.startsWith('Poisson propriu')));
  // Cota sub pragul de rentabilitate: contra (marja casei).
  const odd = pickReasons({ selection: 'Under 4.5', pick: { prob: 0.82, odds: 1.18 } });
  assert.equal(odd.reasons.length, 0);
  assert.match(odd.cautions[0], /prag de rentabilitate 85% vs șansa noastră 82%/);
});

test('pickReasons: fără date nu inventează nimic', () => {
  const r = pickReasons({ selection: '1X' });
  assert.deepEqual(r, { reasons: [], cautions: [] });
  assert.equal(pickReasons({ selection: 'Under 4.5', detail: {} }).reasons.length, 0);
});

test('pickReasons: 1X — modele, teren, formă, clasament, H2H; presa și lotul din a doua opinie', () => {
  const external = { found: true, news_found: true, editor_pick: { raw: 'FCSB TO WIN', odds: 1.36 },
    absences: [{ team: 'home', player: 'X', status: 'out', key: true }] };
  const { reasons, cautions } = pickReasons({ selection: '1X', detail: DETAIL, external,
    panel: { votes: [{ prob: 0.84 }, { prob: 0.86 }, { prob: 0.85 }], final_prob: 0.85, verdict: 'confirmed' } });
  assert.equal(reasons[0], 'panel orb: 84% / 86% / 85% → final 85% (confirmed)');
  assert.ok(reasons.includes('Poisson propriu: 1X 73%'));
  assert.ok(reasons.includes('Monte Carlo: 1X 85%'));
  assert.ok(reasons.some((r) => r.startsWith('clasament: FC FCSB locul 6')));
  // Peste 10 motive: presa își păstrează locul, ultimele din date (H2H) se taie.
  assert.equal(reasons.length, 10);
  assert.ok(reasons.some((r) => /^scores24, editorul: „FCSB TO WIN" @1.36 — aceeași direcție/.test(r)));
  const all = pickReasons({ selection: '1X', detail: DETAIL, max: 20 }).reasons;
  assert.ok(all.some((r) => r.startsWith('H2H 8-2-0')));
  // Absență cheie pe partea pick-ului: contra.
  assert.ok(cautions.some((c) => /cheie: X/.test(c)));
  assert.ok(reasons.length <= 10);
});

test('sieveReason: regulile listei scurte, primele motive și presa', () => {
  const s = sieveReason({ selection: 'Under 4.5', detail: DETAIL, pick: { prob: 0.87, odds: 1.19, council_support: 3 }, dataTier: { tier: 'A', score: 9.5, n_sources: 6 } });
  assert.match(s, /^consiliu 3\/3, șansă 87%, cotă 1.19, clasa A: 9,5\/10, 6 surse/);
  assert.doesNotMatch(s, /ligă cu date complete|\+2pp/);
  assert.doesNotMatch(sieveReason({ selection: 'Under 4.5', detail: DETAIL, pick: { prob: 0.87, council_support: 3 } }), /clasa/);
  assert.match(s, /Poisson propriu/);
  assert.match(s, /presă: necitită$/);
});

test('pickReasons: editorul scores24 pe direcția opusă e contra', () => {
  const { reasons, cautions } = pickReasons({ selection: 'Under 2.5', detail: DETAIL,
    external: { found: true, news_found: true, editor_pick: { raw: 'TOTAL GOALS OVER (3,5)', odds: 2.1 } } });
  assert.ok(!reasons.some((r) => r.startsWith('scores24')));
  assert.ok(cautions.some((c) => /incompatibil cu pick-ul/.test(c)));
});

test('pickReasons: handicap fără bilanț V-E-Î; total pe echipă din fișă; favorit fără cotă nu e „piața"', () => {
  assert.doesNotThrow(() => pickReasons({ selection: 'AH 1 -1.5', detail: DETAIL }));
  assert.ok(!pickReasons({ selection: 'AH 2 +1.5', detail: DETAIL }).reasons.some((r) => r.startsWith('H2H')));
  const t = pickReasons({ selection: 'Away Under 2.5', detail: DETAIL });
  assert.ok(t.reasons.includes('goluri așteptate Sepsi OSK: 0.7 față de linia 2.5'));
  assert.ok(t.reasons.some((r) => r.startsWith('Sepsi OSK marchează 0.8/meci în deplasare')));
  const fav = pickReasons({ selection: '1', detail: { ...DETAIL, favourite: { side: '1', prob: 0.62, source: 'model', odds: null } } });
  assert.ok(fav.reasons.some((r) => r.startsWith('favoritul după model (fără cotă): favorit 1 62%')));
  // Lista de absenți pe un pick de goluri nu e argument.
  const g = pickReasons({ selection: 'Under 4.5', detail: DETAIL, external: { found: false, absences: [{ team: 'home', player: 'A', status: 'out' }] } });
  assert.ok(!g.reasons.some((r) => r.startsWith('lot:')));
  assert.ok(g.cautions.some((c) => /nu e argument/.test(c)));
});

test('pickReasons: un verdict de panel ne-confirmat merge la contra', () => {
  const r = pickReasons({ selection: '1X', panel: { votes: [{ prob: 0.81 }, { prob: 0.8 }, { prob: 0.8 }], final_prob: 0.8, verdict: 'dropped' } });
  assert.equal(r.reasons.length, 0);
  assert.match(r.cautions[0], /\(dropped\)$/);
});
