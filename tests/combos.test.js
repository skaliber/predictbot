import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matrixCombos, multiCombos, tierRank } from '../src/bot/combos.js';

// Matrice de scoruri cunoscută (h = goluri gazdă, a = goluri oaspeți), suma = 1.
const M = [[0.10, 0.10, 0.05], [0.15, 0.20, 0.10], [0.10, 0.10, 0.10]];
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} ≠ ${b}`);

test('T117 (SC-007): P(1X ∧ Peste 1.5) = suma celulelor, ≠ produsul marginalelor; nota = joint − product', () => {
  const combos = matrixCombos(M, ['1X', 'Over 1.5']);
  assert.equal(combos.length, 1);
  const c = combos[0];
  // 1X: 0,10+0,15+0,20+0,10+0,10+0,10 = 0,75; Peste 1.5: 1 − (0,10+0,10+0,15) = 0,65; împreună: 0,20+0,10+0,10+0,10 = 0,50
  near(c.prob, 0.5);
  near(c.product, 0.75 * 0.65);
  near(c.correlation, 0.5 - 0.4875);
  assert.equal(c.prob_method, 'matrix');
  assert.equal(c.kind, 'same_match');
  assert.match(c.correlation_note, /\+1,3 pp/);
  assert.ok(c.prob !== c.product);
});

test('T118: rezultat + goluri / BTTS / dublă șansă; nicio combinație contradictorie sau redundantă', () => {
  const combos = matrixCombos(M, ['1', '2', '1X', 'Over 1.5', 'Over 2.5', 'BTTS Yes']);
  const names = combos.map((c) => c.legs.map((l) => l.selection).sort().join(' + '));
  assert.ok(names.includes('1 + BTTS Yes'));
  assert.ok(names.includes('1X + Over 1.5'));
  assert.ok(names.includes('1 + Over 2.5'));
  assert.ok(!names.some((n) => n === '1 + 2'), '1 + 2 e contradictorie');
  assert.ok(!names.some((n) => n === '1 + 1X'), 'două rezultate = aceeași familie');
  assert.ok(!names.some((n) => n === 'Over 1.5 + Over 2.5'), 'două linii de goluri = aceeași familie');
  assert.ok(combos.every((c) => c.prob_method === 'matrix' && c.odds_estimated === true));
  near(combos.find((c) => c.legs.map((l) => l.selection).sort().join(' + ') === '1 + BTTS Yes').prob, 0.10); // doar 2–1
});

test('contradicția: o combinație cu probabilitate 0 nu apare', () => {
  const only = [[0, 0.5], [0.5, 0]]; // 0–1 sau 1–0
  assert.deepEqual(matrixCombos(only, ['1', 'BTTS Yes']), []); // BTTS Yes cere ambele echipe, 1 cere h > a
  assert.equal(matrixCombos(only, ['1', 'Under 2.5']).length, 1);
});

const L = (slug, selection, prob, odds, extra = {}) => ({ slug, selection, prob, odds, odds_estimated: false, vote_state: 'confirmat', data_tier: 'A', ...extra });
const legs = [L('a', '1X', 0.9, 1.1), L('b', 'Over 1.5', 0.85, 1.18), L('c', 'X2', 0.84, 1.2), L('d', 'Under 4.5', 0.82, 1.14), L('e', 'Over 1.5', 0.8, 1.25)];

test('T119: bilete de 2, 3, 4, 5 leguri pe meciuri diferite, prob_method product, cotă estimată marcată, vot_state', () => {
  const all = multiCombos(legs, { minLegs: 2, maxLegs: 5 });
  const sizes = [...new Set(all.map((c) => c.legs.length))].sort();
  assert.deepEqual(sizes, [2, 3, 4, 5]);
  assert.equal(all.filter((c) => c.legs.length === 5).length, 1);
  const five = all.find((c) => c.legs.length === 5);
  near(five.prob, 0.9 * 0.85 * 0.84 * 0.82 * 0.8, 1e-4);
  near(five.odds, Math.round(1.1 * 1.18 * 1.2 * 1.14 * 1.25 * 100) / 100, 0.011);
  assert.equal(five.prob_method, 'product');
  assert.equal(five.vote_state, 'confirmat');
  assert.equal(five.publishable, true);
  const mixed = multiCombos([L('a', '1X', 0.9, 1.1), L('b', 'Over 1.5', 0.85, 1.18, { vote_state: 'fara_vot_orb', odds_estimated: true })], { minLegs: 2, maxLegs: 2 });
  assert.equal(mixed[0].vote_state, 'fara_vot_orb');
  assert.equal(mixed[0].publishable, false);
  assert.equal(mixed[0].estimated, true);
});

test('T120: biletul de 4 leguri din intervalul cotei are șansa = produsul; clasa D coboară la șansă comparabilă (min_tier)', () => {
  const four = multiCombos(legs, { minLegs: 4, maxLegs: 4, targetOdds: [1.7, 2.1] });
  assert.ok(four.length >= 1);
  for (const c of four) {
    assert.equal(c.legs.length, 4);
    assert.ok(c.odds >= 1.7 - 1e-9 && c.odds <= 2.1 + 1e-9);
    near(c.prob, c.legs.reduce((p, l) => p * l.prob, 1), 1e-3);
  }
  const pair = [L('a', '1X', 0.9, 1.1, { data_tier: 'D' }), L('b', 'X2', 0.9, 1.1, { data_tier: 'A' }), L('c', 'Over 1.5', 0.9, 1.1, { data_tier: 'B' })];
  const ranked = multiCombos(pair, { minLegs: 2, maxLegs: 2 });
  assert.deepEqual(ranked.map((c) => c.min_tier), ['B', 'D', 'D']); // A+B întâi (cel mai slab = B), apoi cele cu D
  assert.ok(tierRank('A') < tierRank('D'));
  assert.equal(ranked[0].legs.map((l) => l.slug).sort().join(''), 'bc');
});

test('T121 (FR-022): aceeași linie în bilete diferite; într-un bilet meciurile sunt diferite', () => {
  const all = multiCombos(legs, { minLegs: 2, maxLegs: 3 });
  const over = all.filter((c) => c.legs.some((l) => l.selection === 'Over 1.5'));
  assert.ok(over.length > 2);
  for (const c of all) assert.equal(new Set(c.legs.map((l) => l.slug)).size, c.legs.length);
  // aceeași linie de două ori în același bilet e permisă doar pe meciuri diferite (b și e au amândouă Over 1.5)
  assert.ok(all.some((c) => c.legs.filter((l) => l.selection === 'Over 1.5').length === 2));
  // nicio limită fixă de afișare
  const many = Array.from({ length: 12 }, (_, i) => L(`m${i}`, 'Over 1.5', 0.8, 1.2));
  assert.equal(multiCombos(many, { minLegs: 3, maxLegs: 3 }).length, 220);
});

test('T122 (constituția V): rotația scoate combinația, pe rezultat și pe goluri', () => {
  const heavy = { rotation: { heavy: true, changes: 6 } };
  const base = [L('a', '1X', 0.9, 1.1), L('b', 'Over 1.5', 0.85, 1.18), L('c', 'X2', 0.84, 1.2)];
  assert.equal(multiCombos(base, { minLegs: 2, maxLegs: 3 }).length, 4);
  // rezultat pe echipa cu rotație heavy
  const r = multiCombos([L('a', '1X', 0.9, 1.1, heavy), base[1], base[2]], { minLegs: 2, maxLegs: 3 });
  assert.ok(r.every((c) => !c.legs.some((l) => l.slug === 'a')));
  assert.equal(r.length, 1);
  // ≥ 5 schimbări fără „heavy” e la fel
  assert.equal(multiCombos([L('a', 'AH 1 -0.5', 0.9, 1.1, { rotation: { changes: 5 } }), base[1]], { minLegs: 2, maxLegs: 2 }).length, 0);
  // goluri pe meciul cu rotație heavy (lineupRisk high) iese la fel
  const g = multiCombos([base[0], L('b', 'Over 1.5', 0.85, 1.18, heavy), base[2]], { minLegs: 2, maxLegs: 3 });
  assert.ok(g.every((c) => !c.legs.some((l) => l.slug === 'b')));
  assert.equal(multiCombos([base[0], L('b', 'Under 3.5', 0.85, 1.18, { risk: 'high' })], { minLegs: 2, maxLegs: 2 }).length, 0);
  // „watch” nu scoate nimic
  assert.equal(multiCombos([base[0], L('b', 'Under 3.5', 0.85, 1.18, { risk: 'watch' })], { minLegs: 2, maxLegs: 2 }).length, 1);
});

import { rotationOfMatch, matricesFor, rotationsFor, coverageRowsFromRecords } from '../src/bot/comboInputs.js';
import { slipOptions as _slipOptions } from '../src/bot/slipOptions.js';

test('T122: rotația masivă scoate și combinațiile pe același meci (matrixCombos)', () => {
  const M = [[0.10, 0.10, 0.05], [0.15, 0.20, 0.10], [0.10, 0.10, 0.10]];
  assert.ok(matrixCombos(M, ['1X', 'Over 1.5'], { slug: 'a' }).length > 0);
  assert.deepEqual(matrixCombos(M, ['1X', 'Over 1.5'], { slug: 'a', rotation: { heavy: true } }), []);
  assert.deepEqual(matrixCombos(M, ['1X', 'Over 1.5'], { slug: 'a', rotation: { changes: 5 } }), []);
  assert.deepEqual(matrixCombos(M, ['1X', 'Over 1.5'], { slug: 'a', risk: 'high' }), []);
});

test('comboInputs: matricea DC din λ-ul candidatului, rotația din scores24, rânduri de acoperire din matrice', () => {
  const m = matricesFor([{ slug: 'a', selection: '1X' }, { slug: 'a', selection: 'Over 1.5' }, { slug: 'b', selection: '1' }],
    [{ slug: 'a', selector_input: { dc: { lambda_home: 1.5, lambda_away: 1.1, rho: -0.03 } } }, { slug: 'b', selector_input: null }]);
  assert.deepEqual(Object.keys(m), ['a']);
  assert.deepEqual(m.a.picks, ['1X', 'Over 1.5']);
  assert.ok(Math.abs(m.a.matrix.flat().reduce((x, y) => x + y, 0) - 1) < 1e-3);
  assert.deepEqual(rotationOfMatch({ rotation: [{ team: 'home', level: 'heavy' }] }), { heavy: true, changes: 0 });
  assert.equal(rotationOfMatch({ rotation: [] }), null);
  assert.deepEqual(rotationsFor(['a', 'a', 'b'], { a: { rotation: [{ team: 'away', changes: 6 }] } }), { a: { heavy: true, changes: 6 } });
  assert.deepEqual(coverageRowsFromRecords({ a: { markets: [{ selection: 'Over 2.5', probs: { model: 0.6, own: 0.5, x: null }, verdict: 'candidat_sigur', odds: 1.8 }] } }),
    [{ rows: [['Over 2.5', ['model', 'own'], 'candidat_sigur', 1]] }]);
});

test('T124: slipOptions cu matrices + rotație: combinația pe același meci dispare când rotația e masivă', () => {
  const M = [[0.10, 0.10, 0.05], [0.15, 0.20, 0.10], [0.10, 0.10, 0.10]];
  const base = { eligible: [], decisions: [], matrices: { a: { matrix: M, picks: ['1X', 'Over 1.5'] } } };
  assert.ok(_slipOptions(base).combos.same_match.length > 0);
  assert.equal(_slipOptions({ ...base, rotations: { a: { heavy: true, changes: 6 } } }).combos.same_match.length, 0);
});

test('R9: sursele lower_only (batch, FootyStats) nu numără ca a doua sursă în matricea de acoperire', () => {
  const r = coverageRowsFromRecords({ a: { markets: [{ selection: 'Over 2.5', probs: { model: 0.6, batch_simulations: 0.5, footystats_xg: 0.5, footystats_potentials: 0.5 }, verdict: 'x', odds: 0 }] } });
  assert.deepEqual(r[0].rows[0][1], ['model']);
});
