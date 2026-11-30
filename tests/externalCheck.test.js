import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseExternalPick, relation, weighPick, balanceSieve, stakePlan, crossCheck, sideOf,
} from '../src/bot/externalCheck.js';

const names = { home: ['Stuttgart'], away: ['Dynamo Dresden'] };

test('parseExternalPick: formulările scores24 → vocabularul nostru', () => {
  const cases = [
    ['Stuttgart to Win', '1'],
    ['Milan to Win', null], // echipă necunoscută → fără parte
    ['Dynamo Dresden will not lose', 'X2'],
    ['Stuttgart Handicap (0)', 'DNB 1'],
    ['Dresden Handicap (+1.5)', 'AH 2 +1.5'],
    ['Total goals Over (2,5)', 'Over 2.5'],
    ['Total goals Under (3,5)', 'Under 3.5'],
    ['STUTTGART TOTAL GOALS OVER (2,5)', '1 Over 2.5'],
    ['Both Teams to Score – (Yes)', 'BTTS Yes'],
    ['Both Teams to Score - No', 'BTTS No'],
    ['Dresden will not score goal', '2 Under 0.5'],
    ['Total Corners - Over 9.5', null],
    ['Yellow cards Over 4.5', null],
    ['Draw', 'X'],
  ];
  for (const [raw, want] of cases) assert.equal(parseExternalPick(raw, names), want, raw);
});

test('parseExternalPick: `side` explicit bate potrivirea pe nume (Köln vs Cologne)', () => {
  assert.equal(parseExternalPick('Köln will not lose', { home: ['Holstein Kiel'], away: ['Cologne'] }, { side: 'away' }), 'X2');
});

test('relation: incluziune și disjuncție pe mulțimea scorurilor', () => {
  assert.equal(relation('1', '1'), 'agrees');
  assert.equal(relation('1', 'AH 1 -1.5'), 'agrees', 'ei merg mai agresiv în aceeași direcție');
  assert.equal(relation('1', '1X'), 'agrees_weaker');
  assert.equal(relation('1', 'DNB 1'), 'agrees_weaker');
  assert.equal(relation('1', 'X2'), 'contradicts');
  assert.equal(relation('1', 'Under 0.5'), 'contradicts', '0:0 nu poate fi victorie');
  assert.equal(relation('Over 2.5', 'Under 2.5'), 'contradicts');
  assert.equal(relation('BTTS Yes', '2 Under 0.5'), 'contradicts');
  assert.equal(relation('Over 2.5', 'Over 1.5'), 'agrees_weaker');
  assert.equal(relation('1', 'BTTS Yes'), 'orthogonal');
  assert.equal(relation('1', 'nimic'), 'unknown');
});

test('sideOf: doar piețele cu direcție au parte', () => {
  assert.equal(sideOf('1'), 'home');
  assert.equal(sideOf('X2'), 'away');
  assert.equal(sideOf('Over 2.5'), null);
});

const ctx = { home: 'Stuttgart', away: 'Dynamo Dresden', marketOdds: [1.30, 5.5, 8.0] };

test('weighPick: pick-ul nostru nu se schimbă niciodată, chiar contrazis', () => {
  const w = weighPick('1', { found: true, editor_pick: { raw: 'Dresden will not lose', odds: 4.1 } }, ctx);
  assert.equal(w.selection, '1');
  assert.ok(w.flags.some((f) => f.code === 'EXTERNAL_CONTRADICTS' && f.severity === 'downgrade'));
  assert.equal(w.verdict, 'prudență');
  assert.equal(w.contra.length, 1);
});

test('weighPick: acordul e doar notă — nu există flag care să urce tier-ul', () => {
  const w = weighPick('1', {
    found: true, editor_pick: { raw: 'Stuttgart to Win', odds: 1.3, predicted_score: [3, 1] },
  }, ctx);
  assert.ok(w.flags.every((f) => f.severity === 'note'));
  assert.ok(w.flags.some((f) => f.code === 'EXTERNAL_AGREES'));
  assert.equal(w.verdict, 'susținut');
  assert.equal(w.pro.length, 2, 'pick + scor prezis');
});

test('weighPick: scorul prezis incompatibil e notă, nu downgrade', () => {
  const w = weighPick('1', { found: true, editor_pick: { raw: 'Total Corners Over 9.5', predicted_score: [1, 1] } }, ctx);
  assert.ok(w.flags.some((f) => f.code === 'EXTERNAL_SCORE_DISAGREES' && f.severity === 'note'));
  assert.ok(!w.flags.some((f) => f.severity === 'downgrade'));
});

test('weighPick: absență cheie pe partea pick-ului → prudență; la adversar → argument pro', () => {
  const ours = weighPick('1', { found: true, absences: [{ team: 'home', player: 'Undav', status: 'out', key: true }] }, ctx);
  assert.ok(ours.flags.some((f) => f.code === 'EXTERNAL_KEY_ABSENCE'));
  const opp = weighPick('1', { found: true, absences: [{ team: 'away', player: 'Raschl', status: 'out', key: true }] }, ctx);
  assert.ok(!opp.flags.some((f) => f.severity === 'downgrade'));
  assert.ok(opp.pro.some((p) => p.includes('Raschl')));
});

test('weighPick: 3 absențe ne-cheie pe partea pick-ului ajung și ele la prudență', () => {
  const absences = ['A', 'B', 'C'].map((player) => ({ team: 'home', player, status: 'out' }));
  assert.ok(weighPick('1', { found: true, absences }, ctx).flags.some((f) => f.code === 'EXTERNAL_KEY_ABSENCE'));
  assert.ok(!weighPick('1', { found: true, absences: absences.slice(0, 2) }, ctx).flags.some((f) => f.severity === 'downgrade'));
});

test('weighPick: piața mutată ≥5pp împotriva pick-ului → prudență', () => {
  // 1.30 / 5.5 / 8.0 → ~73% pe gazdă; 1.60 / 4.0 / 5.5 → ~59%
  const w = weighPick('1', { found: true, odds_1x2: [1.60, 4.0, 5.5] }, ctx);
  assert.ok(w.market_move_pp < -5);
  assert.ok(w.flags.some((f) => f.code === 'EXTERNAL_MARKET_MOVED'));
  const same = weighPick('1', { found: true, odds_1x2: [1.30, 5.5, 8.0] }, ctx);
  assert.equal(same.market_move_pp, 0);
});

test('weighPick: meci negăsit → doar notă', () => {
  const w = weighPick('1', null, ctx);
  assert.equal(w.verdict, 'negăsit');
  assert.deepEqual(w.flags.map((f) => f.severity), ['note']);
});

const play = [
  { slug: 'a', pick: '1', prob: 0.80 },
  { slug: 'b', pick: '2', prob: 0.75 },
  { slug: 'c', pick: '1', prob: 0.70 },
  { slug: 'd', pick: '1', prob: 0.65 },
  { slug: 'e', pick: '1', prob: 0.60 },
];
const down = { flags: [{ code: 'EXTERNAL_CONTRADICTS', severity: 'downgrade' }] };

test('balanceSieve: aceleași pick-uri, contestatul coboară, ordinea pieței rămâne în rest', () => {
  const b = balanceSieve(play, { b: down }, { top: 4 });
  assert.deepEqual(b.play.map((p) => p.slug), ['a', 'c', 'd', 'e']);
  assert.deepEqual(b.play.map((p) => p.pick), ['1', '1', '1', '1']);
  assert.deepEqual(b.moved_down, ['b']);
  assert.ok(Math.abs(b.slip2 - 0.80 * 0.70) < 1e-12);
});

test('balanceSieve: fără rezervă, contestatul rămâne, marcat', () => {
  const b = balanceSieve(play.slice(0, 4), { a: down }, { top: 4 });
  assert.deepEqual(b.play.map((p) => p.slug), ['b', 'c', 'd', 'a']);
  assert.equal(b.play.at(-1).caution, true);
});

test('stakePlan: bilet cu un leg contestat → jumătate de miză, legurile neschimbate', () => {
  const leg = (slug, selection) => ({ slug, match: { home: slug, away: 'x' }, pick: { selection } });
  const slips = [{ id: 1, stake_ron: 50, legs: [leg('a', '1'), leg('b', 'Over 2.5')] }, { id: 2, stake_ron: 50, legs: [leg('c', '1')] }];
  const plan = stakePlan(slips, { 'b|Over 2.5': down });
  assert.deepEqual(plan.map((p) => p.suggested_stake_ron), [25, 50]);
  assert.deepEqual(plan[0].reasons, ['b–x (Over 2.5)']);
});

test('crossCheck: raport complet, sita originală păstrată alături', () => {
  const report = {
    sieve: { play: [
      { slug: 's1', pick: '1', prob: 0.78, match: { home: 'Stuttgart', away: 'Dynamo Dresden' }, market_odds: [1.27, 6, 7.6] },
      { slug: 's2', pick: '1', prob: 0.70, match: { home: 'Benfica', away: 'Famalicao' }, market_odds: [1.4, 4.8, 7] },
    ] },
    slips: [{ id: 1, stake_ron: 50, legs: [{ slug: 's2', match: { home: 'Benfica', away: 'Famalicao' }, pick: { selection: 'BTTS Yes' } }] }],
    candidates: [],
  };
  const external = { source: 'scores24', matches: {
    s1: { found: true, editor_pick: { raw: 'STUTTGART TOTAL GOALS OVER (2,5)', odds: 1.67, predicted_score: [3, 1] } },
    s2: { found: true, picks: [{ section: 'Total Goals Prediction', raw: 'Famalicao will not score goal', odds: 1.73 }] },
  } };
  const r = crossCheck(report, external, { top: 2 });
  assert.deepEqual(r.sieve_original.map((p) => p.slug), ['s1', 's2']);
  assert.equal(r.weighed.s1.verdict, 'susținut');
  assert.equal(r.weighed['s2|BTTS Yes'].verdict, 'prudență', 'BTTS Yes vs „Famalicao nu marchează"');
  assert.equal(r.stakes[0].suggested_stake_ron, 25);
});
