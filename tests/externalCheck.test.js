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

test('weighPick: „negăsit" arată unde s-a căutat, iar pagina fără știri nu e „negăsit"', () => {
  const ctx = { home: 'Espanyol', away: 'Getafe' };
  const nf = weighPick('1', { found: false, tried: ['/en/predictions/soccer', '/en/predictions/soccer/spain/laliga'] }, ctx);
  assert.equal(nf.flags[0].code, 'EXTERNAL_NOT_FOUND');
  assert.match(nf.flags[0].message, /laliga/);
  const silent = weighPick('1', { found: false }, ctx);
  assert.match(silent.flags[0].message, /nu e notat unde s-a căutat/);

  const noNews = weighPick('1', { found: true, news_found: false }, ctx);
  assert.ok(noNews.flags.some((f) => f.code === 'EXTERNAL_NO_NEWS'));
  assert.notEqual(noNews.verdict, 'negăsit');
  const withNews = weighPick('1', { found: true, news_found: true, absences: [] }, ctx);
  assert.ok(!withNews.flags.some((f) => f.code === 'EXTERNAL_NO_NEWS'));
});

const fotmobCraiova = {
  ok: true, lineup_type: 'lastStarting11', swapped: false,
  home: { name: 'Universitatea Craiova', formation: '3-4-3', avg_rating: 7.44, starters_market_value: 15630980,
    by_line: { def: { avg_rating: 7.43 }, att: { avg_rating: 7.41, goals: 13 } },
    unavailable: [{ name: 'Pavlo Isenko', type: 'injury', expected_return: 'Unknown', market_value: 1207425 },
      { name: 'Ion Rezerva', type: 'injury', expected_return: 'Unknown', market_value: 200000 }] },
  away: { name: 'Dinamo București', formation: '4-4-2', avg_rating: 7.35, starters_market_value: 11190346,
    by_line: { def: { avg_rating: 7.26 }, att: { avg_rating: 7.43, goals: 10 } },
    unavailable: [{ name: 'Alt Jucator', type: 'suspension', expected_return: 'Doubtful', market_value: 900000 }] },
};

test('fotmobAbsences: out/doubtful și „key" după valoarea de piață față de media titularilor', async () => {
  const { fotmobAbsences } = await import('../src/bot/externalCheck.js');
  const abs = fotmobAbsences(fotmobCraiova);
  const isenko = abs.find((x) => x.player === 'Pavlo Isenko');
  assert.deepEqual([isenko.team, isenko.status, isenko.key], ['home', 'out', false], '1.2 M < media 1.42 M');
  assert.equal(abs.find((x) => x.player === 'Alt Jucator').status, 'doubtful');
  const big = fotmobAbsences({ home: { starters_market_value: 1100000, unavailable: [{ name: 'Star', type: 'injury', market_value: 500000 }] } });
  assert.equal(big[0].key, true);
});

test('orientFotmob: swapped inversează gazda/oaspetele în orientarea noastră', async () => {
  const { orientFotmob } = await import('../src/bot/externalCheck.js');
  const o = orientFotmob({ ...fotmobCraiova, swapped: true });
  assert.equal(o.home.name, 'Dinamo București');
  assert.equal(o.away.name, 'Universitatea Craiova');
});

test('mergeAbsences: același jucător din două surse apare o dată, cu forma cea mai strictă', async () => {
  const { mergeAbsences } = await import('../src/bot/externalCheck.js');
  const m = mergeAbsences([{ team: 'home', player: 'Isenko', status: 'doubtful', key: false }],
    [{ team: 'home', player: 'Pavlo Isenko', status: 'out', key: true, source: 'fotmob' }]);
  assert.equal(m.length, 1);
  assert.deepEqual([m[0].status, m[0].key, m[0].source], ['out', true, 'scores24,fotmob']);
});

test('weighPick: FotMob singur (scores24 negăsit) dă notă de lot și absențe, nu „negăsit"', () => {
  const r = weighPick('1', { found: false, tried: ['/en/predictions/soccer'], fotmob: fotmobCraiova },
    { home: 'CS Universitatea Craiova', away: 'Dinamo Bucuresti' });
  assert.equal(r.found, true);
  assert.notEqual(r.verdict, 'negăsit');
  assert.ok(r.flags.some((f) => f.code === 'EXTERNAL_NOT_FOUND'));
  const lineup = r.flags.find((f) => f.code === 'FOTMOB_LINEUP');
  assert.match(lineup.message, /3-4-3/);
  assert.match(lineup.message, /ultimul 11 de start/);
  assert.equal(lineup.meta.attack_vs_defence, 0.15, 'atac Craiova 7.41 − apărare Dinamo 7.26');
  assert.ok(!r.flags.some((f) => f.severity === 'downgrade'), 'nicio absență cheie pe partea noastră');
});

test('weighPick: absență cheie din FotMob pe partea pick-ului → EXTERNAL_KEY_ABSENCE', () => {
  const fm = { ok: true, lineup_type: 'predicted',
    home: { name: 'A', formation: '4-3-3', starters_market_value: 1100000, unavailable: [{ name: 'Star Striker', type: 'injury', market_value: 600000 }] },
    away: { name: 'B', formation: '4-4-2' } };
  const r = weighPick('1', { found: true, news_found: true, fotmob: fm }, { home: 'A', away: 'B' });
  assert.ok(r.flags.some((f) => f.code === 'EXTERNAL_KEY_ABSENCE'));
  assert.equal(r.verdict, 'prudență');
});

test('Forebet: contrazicere = notă (nu downgrade), scorul prezis intră la pro/contra, swapped inversează', async () => {
  const { orientForebet } = await import('../src/bot/externalCheck.js');
  const ctx = { home: 'Espanyol', away: 'Getafe' };
  const agree = weighPick('1', { found: false, tried: ['x'], forebet: { found: true, pick: '1', probs_1x2: [50, 27, 23], predicted_score: '2 - 0' } }, ctx);
  assert.equal(agree.found, true);
  assert.ok(agree.pro.some((p) => /Forebet alege „1"/.test(p)));
  assert.ok(agree.pro.some((p) => /2:0/.test(p)));
  const against = weighPick('1', { found: true, news_found: true, forebet: { found: true, pick: '2', probs_1x2: [25, 25, 50], predicted_score: '0 - 1' } }, ctx);
  assert.ok(against.flags.some((f) => f.code === 'FOREBET_DISAGREES' && f.severity === 'note'));
  assert.ok(!against.flags.some((f) => f.severity === 'downgrade'), 'Forebet nu e validat — nu coboară tier-ul');
  const o = orientForebet({ found: true, swapped: true, pick: '1', probs_1x2: [60, 25, 15], odds_1x2: [1.5, 4, 6], predicted_score: '2 - 1' });
  assert.deepEqual([o.pick, o.probs_1x2, o.odds_1x2, o.predicted_score], ['2', [15, 25, 60], [6, 4, 1.5], '1 - 2']);
});

test('weighPick: varianta „If the Match Takes a Different Turn" nu contrazice pick-ul (e hedging-ul lor)', () => {
  const ctx = { home: 'Cagliari', away: 'Milan' };
  const ext = { found: true, editor_pick: { raw: 'MILAN TO WIN', odds: 1.7 },
    picks: [{ section: 'If the Match Takes a Different Turn', kind: 'alternative', raw: 'Cagliari to Win or Draw', odds: 2.17 }] };
  const w = weighPick('2', ext, ctx);
  assert.ok(!w.flags.some((f) => f.code === 'EXTERNAL_CONTRADICTS'));
  assert.ok(w.contra.some((c) => c.includes('varianta lor de rezervă')), 'rămâne vizibil ca argument');
  // Aceeași alegere ca pick principal contrazice
  const main = weighPick('2', { found: true, picks: [{ section: 'Match Result Prediction', kind: 'main', raw: 'Cagliari to Win or Draw' }] }, ctx);
  assert.ok(main.flags.some((f) => f.code === 'EXTERNAL_CONTRADICTS'));
});

test('rotație masivă pe partea pick-ului 1X2 → exclude (cazul Como–Cremonese)', () => {
  const ctx = { home: 'Como 1907', away: 'US Cremonese' };
  const ext = { found: true, news_found: true, rotation: [{ team: 'home', changes: 11, source: 'echipa de start' }] };
  const w = weighPick('1', ext, ctx);
  const f = w.flags.find((x) => x.code === 'EXTERNAL_ROTATION');
  assert.equal(f?.severity, 'exclude');
  assert.equal(w.verdict, 'exclus');
  // `level: 'heavy'` fără număr de schimbări (rotație doar anunțată în presă) are același efect
  assert.equal(weighPick('1', { found: true, rotation: [{ team: 'home', level: 'heavy' }] }, ctx).verdict, 'exclus');
  // rotația adversarului nu exclude nimic: e argument pentru
  const opp = weighPick('2', ext, ctx);
  assert.ok(!opp.flags.some((x) => x.severity === 'exclude'));
  assert.ok(opp.pro.some((p) => /rotație la adversar/.test(p)));
});

test('rotație: sub prag e doar notă, iar piețele de goluri nu se exclud', () => {
  const ctx = { home: 'Rangers', away: 'Dundee United' };
  const light = weighPick('1', { found: true, rotation: [{ team: 'home', changes: 3 }] }, ctx);
  assert.ok(light.flags.some((x) => x.code === 'EXTERNAL_ROTATION_NOTE' && x.severity === 'note'));
  assert.ok(!light.flags.some((x) => x.severity === 'exclude'));
  const goals = weighPick('Over 1.5', { found: true, rotation: [{ team: 'home', changes: 11 }] }, ctx);
  assert.ok(!goals.flags.some((x) => x.severity === 'exclude'), 'regula e doar pentru 1X2');
});

test('rotație: pick-ul exclus iese din sită, iar biletul cu el nu se joacă', () => {
  const play = [{ slug: 'a', pick: '1', prob: 0.82 }, { slug: 'b', pick: '1', prob: 0.79 }, { slug: 'c', pick: '1', prob: 0.75 }];
  const ex = { flags: [{ code: 'EXTERNAL_ROTATION', severity: 'exclude' }] };
  const b = balanceSieve(play, { a: ex }, { top: 2 });
  assert.deepEqual(b.play.map((p) => p.slug), ['b', 'c'], 'rezerva urcă în locul celui exclus');
  assert.deepEqual(b.excluded, ['a']);
  const slips = [{ id: 1, stake_ron: 50, legs: [
    { slug: 'a', match: { home: 'Como', away: 'Cremonese' }, pick: { selection: '1' } },
    { slug: 'b', match: { home: 'Dundee', away: 'Celtic' }, pick: { selection: 'Over 1.5' } }] }];
  const [st] = stakePlan(slips, { 'a|1': ex });
  assert.equal(st.suggested_stake_ron, 0);
  assert.equal(st.do_not_play, true);
  assert.deepEqual(st.excluded_legs, ['Como–Cremonese (1)']);
});
