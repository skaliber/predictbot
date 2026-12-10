import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseExternalPick, relation, weighPick, balanceSieve, stakePlan, crossCheck, sideOf, mergeAbsences, samePlayer, classifyExternalPick,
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
    ['Total Corners - Over 9.5', 'Corners Over 9.5'],
    ['Yellow cards Over 4.5', 'Cards Over 4.5'],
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

test('weighPick: 3 absențe ne-cheie contra 7 la adversar nu dau prudență (Benfica–OFI)', () => {
  const mine = ['A', 'B', 'C'].map((player) => ({ team: 'home', player, status: 'out' }));
  const theirs = ['D', 'E', 'F', 'G', 'H', 'I', 'J'].map((player) => ({ team: 'away', player, status: 'out' }));
  const w = weighPick('1', { found: true, absences: [...mine, ...theirs] }, ctx);
  assert.ok(!w.flags.some((f) => f.code === 'EXTERNAL_KEY_ABSENCE'));
  assert.ok(w.contra.some((c) => /absențe minore/.test(c)));
  // 4 contra 1: dezavantaj net ≥ 2 → prudență
  const w2 = weighPick('1', { found: true, absences: [...mine, { team: 'home', player: 'K', status: 'out' }, theirs[0]] }, ctx);
  assert.ok(w2.flags.some((f) => f.code === 'EXTERNAL_KEY_ABSENCE'));
});

test('mergeAbsences: același jucător cu nume de familie compus apare o singură dată', () => {
  assert.ok(samePlayer('Khéphren Thuram', 'Khéphren Thuram-Ulien'));
  assert.ok(!samePlayer('Marcus Thuram', 'Khéphren Thuram-Ulien'));
  // scores24 scrie des doar numele de familie: se potrivește cu partea din numele compus
  assert.ok(samePlayer('Thuram', 'Khéphren Thuram-Ulien'));
  assert.ok(!samePlayer('Ulien', 'Khéphren Thuram'));
  // frați la aceeași echipă: prenume diferite → doi jucători
  assert.ok(!samePlayer('Nico Williams', 'Iñaki Williams'));
  const w = mergeAbsences(
    [{ team: 'home', player: 'Nico Williams', status: 'doubtful' }],
    [{ team: 'home', player: 'Iñaki Williams', status: 'out', source: 'fotmob' }],
  );
  assert.equal(w.length, 2);
  const m = mergeAbsences(
    [{ team: 'home', player: 'Khéphren Thuram', status: 'out', key: true }],
    [{ team: 'home', player: 'Khéphren Thuram-Ulien', status: 'out', key: true, source: 'fotmob' }],
  );
  assert.equal(m.length, 1);
  assert.equal(m[0].source, 'scores24,fotmob');
});

test('classifyExternalPick: „a first-half draw" e piață pe repriză, nu egal la final', () => {
  assert.equal(classifyExternalPick('a first-half draw').selection ?? null, null);
  assert.equal(classifyExternalPick('second-half over 1.5').selection ?? null, null);
  assert.equal(classifyExternalPick('a draw').selection, 'X');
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
const down = { verified: true, flags: [{ code: 'EXTERNAL_CONTRADICTS', severity: 'downgrade' }] };
const ok = { verified: true, flags: [] };
const allOk = (over = {}) => ({ ...Object.fromEntries(play.map((p) => [p.slug, ok])), ...over });

test('balanceSieve: aceleași pick-uri, contestatul coboară, ordinea pieței rămâne în rest', () => {
  const b = balanceSieve(play, allOk({ b: down }), { top: 4 });
  assert.deepEqual(b.play.map((p) => p.slug), ['a', 'c', 'd', 'e']);
  assert.deepEqual(b.play.map((p) => p.pick), ['1', '1', '1', '1']);
  assert.deepEqual(b.moved_down, ['b']);
  assert.ok(Math.abs(b.slip2 - 0.80 * 0.70) < 1e-12);
});

test('balanceSieve: fără rezervă, contestatul rămâne, marcat', () => {
  const b = balanceSieve(play.slice(0, 4), allOk({ a: down }), { top: 4 });
  assert.deepEqual(b.play.map((p) => p.slug), ['b', 'c', 'd', 'a']);
  assert.equal(b.play.at(-1).caution, true);
});

test('balanceSieve: un meci neverificat nu urcă peste cele cu prudență (Dinamo #5 → #1)', () => {
  // a, b cu prudență; c neverificat (negăsit); d, e curate
  const b = balanceSieve(play, allOk({ a: down, b: down, c: { verified: false, flags: [] } }), { top: 5 });
  assert.deepEqual(b.play.map((p) => p.slug), ['d', 'e', 'a', 'b', 'c']);
  assert.deepEqual(b.moved_down, ['a', 'b']);
  assert.deepEqual(b.unverified, ['c']);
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
  // … dar rotația pe un meci cu pick pe goluri se spune (notă), nu dispare
  const gn = goals.flags.find((x) => x.code === 'EXTERNAL_ROTATION_NOTE');
  assert.equal(gn?.severity, 'note');
  assert.match(gn.message, /gazda 11 schimbări/);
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

/* ---------- Review: comparația cu sursele externe (9 dec 2026) ---------- */

test('cornere / cartonașe: se parsează totalul pe meci; pe echipă rămâne netradus', async () => {
  const { classifyExternalPick } = await import('../src/bot/externalCheck.js');
  const n = { home: ['Real Betis'], away: ['Como'] };
  assert.equal(parseExternalPick('Total Corners - Under 10.5', n), 'Corners Under 10.5');
  assert.equal(parseExternalPick('You can back Total Corners - Over 9.5 in the match', n), 'Corners Over 9.5');
  assert.equal(parseExternalPick('Total Cards Over 4.5', n), 'Cards Over 4.5');
  const team = classifyExternalPick('Como Team Total Corners - Under 6.5', n);
  assert.equal(team.selection, null);
  assert.match(team.why, /pe echipă/);
  assert.equal(parseExternalPick('Real Betis Team Total Yellow Cards - Over 1.5', n), null);
});

test('relation pe cornere: aceeași semantică de linie ca la goluri, doar implicația logică contează', () => {
  // Over 9.5 = {10, 11, …}; Under 8.5 = {…, 8}: disjuncte
  assert.equal(relation('Corners Over 9.5', 'Corners Under 8.5'), 'contradicts');
  assert.equal(relation('Corners Over 9.5', 'Corners Under 9.5'), 'contradicts');
  // Under 10.5 = {…, 10}: 10 cornere le câștigă pe amândouă → nu e contrazicere
  assert.equal(relation('Corners Over 9.5', 'Corners Under 10.5'), 'orthogonal');
  assert.equal(relation('Corners Over 9.5', 'Corners Over 8.5'), 'agrees_weaker');
  assert.equal(relation('Corners Over 9.5', 'Corners Over 10.5'), 'agrees');
  assert.equal(relation('Corners Over 9.5', 'Corners Over 9.5'), 'agrees');
  assert.equal(relation('Cards Under 4.5', 'Cards Over 4.5'), 'contradicts');
  // dimensiuni diferite: fără comparație
  assert.equal(relation('Corners Over 9.5', 'Over 2.5'), 'unknown');
  assert.equal(relation('Corners Over 9.5', 'Cards Over 9.5'), 'unknown');
  assert.equal(relation('Cornere Peste 9.5', 'Corners Under 8.5'), 'contradicts', 'vocabularul românesc');
});

test('weighPick: pick pe cornere contrazis de scores24 → EXTERNAL_CONTRADICTS, nu „neutru"', () => {
  const ext = { found: true, news_found: true, picks: [{ section: 'Corners Prediction', kind: 'main', raw: 'Total Corners - Under 8.5', odds: 1.8 }] };
  const w = weighPick('Corners Over 9.5', ext, { home: 'Real Betis', away: 'Como' });
  assert.ok(w.flags.some((f) => f.code === 'EXTERNAL_CONTRADICTS' && f.severity === 'downgrade'));
  assert.equal(w.verdict, 'prudență');
  // linie mai largă în direcția opusă: compatibil, fără downgrade
  const wide = weighPick('Corners Over 9.5', { found: true, news_found: true, picks: [{ kind: 'main', raw: 'Total Corners - Under 10.5' }] }, { home: 'Real Betis', away: 'Como' });
  assert.ok(!wide.flags.some((f) => f.severity === 'downgrade'));
  assert.equal(wide.relations[0].relation, 'orthogonal');
});

test('weighPick: când nimic nu se poate compara → EXTERNAL_NOT_COMPARED (notă), nu tăcere', () => {
  const ext = { found: true, news_found: true, picks: [{ kind: 'main', raw: 'Total Goals - Over 2.5' }] };
  const w = weighPick('Corners Over 9.5', ext, { home: 'Real Betis', away: 'Como' });
  const f = w.flags.find((x) => x.code === 'EXTERNAL_NOT_COMPARED');
  assert.equal(f?.severity, 'note');
  assert.equal(w.relations[0].relation, 'unknown');
  // un pick comparabil (aceeași dimensiune) nu primește nota
  assert.ok(!weighPick('Over 1.5', ext, { home: 'Real Betis', away: 'Como' }).flags.some((x) => x.code === 'EXTERNAL_NOT_COMPARED'));
});

test('pick-urile scores24 netraduse nu dispar: „to avoid defeat", șansa dublă scrisă direct, listă `unparsed`', () => {
  const n = { home: ['Southampton'], away: ['Burnley'] };
  assert.equal(parseExternalPick('Southampton to avoid defeat', n), '1X');
  assert.equal(parseExternalPick('Burnley to avoid defeat', n), 'X2');
  assert.equal(parseExternalPick('This gives reason to back Double Chance - X2', n), 'X2');
  assert.equal(parseExternalPick('Double Chance - 1X', {}), '1X');
  assert.equal(parseExternalPick('Double Chance - 12', {}), '12');
  assert.equal(parseExternalPick('Total Goals - Over 12.5', {}), 'Over 12.5', '12 din linie nu e „12"');
  const ext = { found: true, news_found: true, picks: [
    { kind: 'main', raw: 'Southampton to win' },
    { kind: 'main', raw: 'Cologne or draw' },
    { kind: 'main', raw: 'Southampton Team Total Goals - Over 1.5 in the First Half' },
  ] };
  const w = weighPick('1', ext, { home: 'Southampton', away: 'Burnley' });
  assert.deepEqual(w.unparsed.map((u) => u.raw), ['Cologne or draw', 'Southampton Team Total Goals - Over 1.5 in the First Half']);
  const f = w.flags.find((x) => x.code === 'EXTERNAL_UNPARSED');
  assert.equal(f?.severity, 'note');
  assert.match(f.message, /Cologne or draw/);
  assert.match(f.message, /repriză/);
});

test('partea echipei: derby-uri și nume alternative — tokenii comuni nu decid, egalitatea dă null', async () => {
  const { whichTeam } = await import('../src/bot/externalCheck.js');
  const md = { home: ['Atletico Madrid'], away: ['Real Madrid'] };
  assert.equal(parseExternalPick('Real Madrid to win', md), '2');
  assert.equal(parseExternalPick('Atlético Madrid to win', md), '1');
  assert.equal(parseExternalPick('Real Madrid or draw', md), 'X2');
  assert.equal(parseExternalPick('Draw No Bet - Real Madrid', md), 'DNB 2');
  assert.equal(whichTeam('Madrid to win', md), null, '„madrid" e pe ambele părți');
  const mc = { home: ['Manchester United'], away: ['Manchester City'] };
  assert.equal(parseExternalPick('Manchester City to win', mc), '2');
  assert.equal(parseExternalPick('Manchester United to win', mc), '1');
  assert.equal(parseExternalPick('City to win', mc), '2');
  assert.equal(whichTeam('Arsenal to beat Chelsea', { home: ['Arsenal'], away: ['Chelsea'] }), null, 'ambele la fel de specific → nu ghicim');
  // echipă nerecunoscută + „or draw" / „draw no bet" nu devine niciodată egal
  const kn = { home: ['1. FC Köln'], away: ['Bayern Munich'] };
  assert.equal(parseExternalPick('Cologne or draw', kn), null);
  assert.equal(parseExternalPick('Cologne draw no bet', kn), null);
  assert.equal(parseExternalPick('Cologne to avoid defeat', kn), null);
  assert.equal(parseExternalPick('Draw', kn), 'X');
  assert.equal(parseExternalPick('Köln or draw', kn), '1X', 'diacriticele nu contează');
});

test('weighPick: numele FotMob devin alias-uri pentru pick-urile scores24', () => {
  const fm = { ok: true, home: { name: 'Bodø/Glimt' }, away: { name: 'Internazionale' } };
  const ext = { found: true, news_found: true, picks: [{ kind: 'main', raw: 'Glimt to win' }], fotmob: fm };
  // numele noastre nu conțin „Glimt" → doar alias-ul FotMob îl recunoaște
  const w = weighPick('1', ext, { home: 'FK Bodo', away: 'Inter' });
  assert.equal(w.relations[0]?.selection, '1');
  assert.equal(w.relations[0]?.relation, 'agrees');
});

test('pariuri combinate și echipa doar menționată: nu devin totaluri pe echipă', () => {
  const n = { home: ['Barcelona'], away: ['Getafe'] };
  assert.equal(parseExternalPick('Barcelona to win and Over 2.5', n), '1 & Over 2.5');
  assert.equal(parseExternalPick('Barcelona win & both teams to score', n), '1 & BTTS Yes');
  assert.equal(parseExternalPick('Total Over 2.5 in the Barcelona match', n), 'Over 2.5');
  assert.equal(parseExternalPick('Over 2.5 goals in Mainz 05 vs Augsburg', { home: ['Mainz 05'], away: ['Augsburg'] }), 'Over 2.5');
  assert.equal(parseExternalPick('Barcelona Team Total Goals - Over 1.5', n), '1 Over 1.5');
  assert.equal(parseExternalPick('Getafe over 0.5 goals (individual total)', n), '2 Over 0.5');
  assert.equal(parseExternalPick('Given both teams\' motivation and form, Both Teams to Score', n), 'BTTS Yes', '„and" din frază, o singură piață');
  assert.equal(parseExternalPick('Barcelona to win and Corners Over 9.5', n), null, 'combinat pe dimensiuni diferite → netradus');
  // combinatul se compară ca intersecție: „1 & Over 2.5" implică victoria gazdei
  assert.equal(relation('2', '1 & Over 2.5'), 'contradicts');
  assert.equal(relation('1', '1 & BTTS Yes'), 'agrees', 'ei merg mai agresiv în direcția noastră');
  assert.equal(relation('Over 2.5', '1 & Over 2.5'), 'agrees');
});

test('fotmobAbsences: „Back in training", „Day to day", „Late fitness test" sunt incerți, nu absenți', async () => {
  const { fotmobAbsences } = await import('../src/bot/externalCheck.js');
  const abs = fotmobAbsences({ home: { starters_market_value: 11e6, unavailable: [
    { name: 'A', type: 'injury', expected_return: 'Back in training', market_value: 2e6 },
    { name: 'B', type: 'injury', expected_return: 'Day to day', market_value: 2e6 },
    { name: 'C', type: 'injury', expected_return: 'Late fitness test', market_value: 2e6 },
    { name: 'D', type: 'injury', expected_return: 'Late January 2027', market_value: 2e6 },
  ] } });
  assert.deepEqual(abs.map((x) => [x.player, x.status]), [['A', 'doubtful'], ['B', 'doubtful'], ['C', 'doubtful'], ['D', 'out']]);
  // trei „Back in training" pe partea pick-ului nu mai fac EXTERNAL_KEY_ABSENCE
  const fm = { ok: true, home: { name: 'H', starters_market_value: 11e6, unavailable: ['X', 'Y', 'Z'].map((name) => ({ name, type: 'injury', expected_return: 'Back in training', market_value: 2e6 })) }, away: { name: 'A' } };
  const w = weighPick('1', { found: true, news_found: true, fotmob: fm }, { home: 'H', away: 'A' });
  assert.ok(!w.flags.some((f) => f.code === 'EXTERNAL_KEY_ABSENCE'));
  assert.ok(w.flags.some((f) => f.code === 'EXTERNAL_DOUBTFUL'));
});

test('FotMob: orientarea după nume bate `swapped` lipsă sau greșit; ambiguitatea e semnalată', async () => {
  const { fotmobOrientation } = await import('../src/bot/externalCheck.js');
  // pagina FotMob are Como gazdă, la noi gazda e Real Betis; agentul n-a pus `swapped`
  const fm = { ok: true, kickoff_utc: '2026-12-09T17:45:00Z',
    home: { name: 'Como', starters_market_value: 1.1e8, unavailable: [{ name: 'Moise Kean', type: 'injury', expected_return: 'Unknown', market_value: 3e7 }] },
    away: { name: 'Real Betis', starters_market_value: 1.1e8, unavailable: [] } };
  const o = fotmobOrientation(fm, { home: ['Real Betis'], away: ['Como'] });
  assert.equal(o.how, 'names');
  assert.equal(o.fm.home.name, 'Real Betis');
  assert.equal(o.overrode, true);
  const w = weighPick('1', { found: false, tried: ['x'], fotmob: fm }, { home: 'Real Betis', away: 'Como', kickoff: '2026-12-09T17:45:00Z' });
  assert.ok(!w.flags.some((f) => f.code === 'EXTERNAL_KEY_ABSENCE'), 'Kean e la adversar, nu la Betis');
  assert.ok(w.pro.some((p) => /Moise Kean/.test(p)));
  assert.ok(w.flags.some((f) => f.code === 'FOTMOB_ORIENTATION'), 'contrazicerea cu `swapped` e notată');
  // `swapped: true` corect → niciun conflict
  assert.equal(fotmobOrientation({ ...fm, swapped: true }, { home: ['Real Betis'], away: ['Como'] }).overrode, false);
  // nume care nu decid → rămâne `swapped` manual, cu notă
  const amb = fotmobOrientation({ ok: true, home: { name: 'Alpha' }, away: { name: 'Beta' } }, { home: ['Gamma'], away: ['Delta'] });
  assert.equal(amb.how, 'ambiguous');
  const wa = weighPick('1', { found: true, news_found: true, fotmob: { ok: true, home: { name: 'Alpha' }, away: { name: 'Beta' } } }, { home: 'Gamma', away: 'Delta' });
  assert.ok(wa.flags.some((f) => f.code === 'FOTMOB_ORIENTATION'));
});

test('data paginii: FotMob / scores24 la peste o zi de meciul nostru sunt alt meci — ignorate', () => {
  const ctx = { home: 'Real Betis', away: 'Como', kickoff: '2026-12-09T17:45:00Z' };
  const fm = { ok: true, kickoff_utc: '2026-10-01T18:00:00Z', home: { name: 'Real Betis', starters_market_value: 1.1e8,
    unavailable: [{ name: 'Isco', type: 'injury', market_value: 3e7 }] }, away: { name: 'Como' } };
  const w = weighPick('1', { found: false, tried: ['x'], fotmob: fm }, ctx);
  assert.ok(w.flags.some((f) => f.code === 'FOTMOB_WRONG_DATE'));
  assert.ok(!w.flags.some((f) => f.code === 'EXTERNAL_KEY_ABSENCE'), 'absențele altui meci nu contează');
  assert.equal(w.verified, false);
  assert.equal(w.verdict, 'negăsit');
  // ±1 zi (fus orar, reprogramare) încă e același meci
  assert.equal(weighPick('1', { found: false, fotmob: { ...fm, kickoff_utc: '2026-12-10T12:00:00Z' } }, ctx).verified, true);

  const s24 = { found: true, news_found: true, match_date: '2026-12-05', editor_pick: { raw: 'Como to win' } };
  const ws = weighPick('1', s24, ctx);
  assert.ok(ws.flags.some((f) => f.code === 'EXTERNAL_WRONG_DATE'));
  assert.ok(!ws.flags.some((f) => f.code === 'EXTERNAL_CONTRADICTS'), 'pick-ul de pe pagina altui meci nu contrazice');
  assert.equal(ws.verified, false);
  assert.equal(weighPick('1', { ...s24, match_date: '2026-12-10' }, ctx).verified, true, 'o zi diferență e tolerată');
});

test('mișcarea pieței pe 1X / X2 / 12 / DNB: sumă de-vigată, DNB fără egal; mesajul spune că sunt case diferite', async () => {
  const { resultProb } = await import('../src/bot/externalCheck.js');
  // cote 2 / 4 / 4 → exact [0.50, 0.25, 0.25]; 4 / 4 / 2 → [0.25, 0.25, 0.50]
  const ctx = { home: 'A', away: 'B', marketOdds: [2, 4, 4] };
  const ext = { found: true, news_found: true, odds_1x2: [4, 4, 2] };
  const move = (sel) => weighPick(sel, ext, ctx);
  assert.equal(move('1X').market_move_pp, -25); // 0.75 → 0.50
  assert.equal(move('X2').market_move_pp, 25); // 0.50 → 0.75
  assert.equal(move('12').market_move_pp, 0); // 0.75 → 0.75
  assert.equal(move('DNB 1').market_move_pp, -33.3); // 0.5/0.75 → 0.25/0.75
  assert.equal(move('DNB 2').market_move_pp, 33.3);
  const f = move('1X').flags.find((x) => x.code === 'EXTERNAL_MARKET_MOVED');
  assert.equal(f?.severity, 'downgrade');
  assert.match(f.message, /altă casă/);
  assert.ok(!move('X2').flags.some((x) => x.code === 'EXTERNAL_MARKET_MOVED'));
  assert.equal(move('Over 2.5').market_move_pp, undefined, 'piețele de goluri nu au cote 1X2');
  assert.ok(Math.abs(resultProb('DNB 1', [0.5, 0.25, 0.25]) - 2 / 3) < 1e-12);
  assert.equal(resultProb('BTTS Yes', [0.5, 0.25, 0.25]), null);
});

test('fotmobLineupNote: last_xi cere reverificare, iar golurile necunoscute nu devin „0 goluri"', async () => {
  const { fotmobLineupNote } = await import('../src/bot/externalCheck.js');
  const t = (name) => ({ name, formation: '4-3-3', avg_rating: null, by_line: { att: { avg_rating: null, goals: null }, def: { avg_rating: null } } });
  const n = fotmobLineupNote({ lineup_type: 'last_xi', home: t('A'), away: t('B') });
  assert.match(n.message, /ultimul 11 de start/);
  assert.match(n.message, /Reverifică aproape de start/);
  assert.doesNotMatch(n.message, /\b0 goluri/);
  // câmpurile toate null nu mai apar ca „rating –; atac –, – goluri"
  assert.doesNotMatch(n.message, /–/);
  assert.match(n.message, /A 4-3-3 vs B 4-3-3/);
  assert.match(fotmobLineupNote({ lineup_type: 'unknown', home: t('A'), away: t('B') }).message, /necunoscut/);
});

test('crossCheck --markdown: sita recântărită apare și când doar un meci neverificat coboară', async () => {
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const script = fileURLToPath(new URL('../scripts/crossCheck.js', import.meta.url));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-'));
  const m = (slug) => ({ slug, pick: '1', prob: 0.8, match: { home: `H${slug}`, away: `A${slug}`, kickoff: '2026-12-12T15:00:00Z' } });
  fs.writeFileSync(path.join(dir, 'r.json'), JSON.stringify({ sieve: { play: ['a', 'b', 'c', 'd'].map(m) }, slips: [], candidates: [], excluded: [] }));
  fs.writeFileSync(path.join(dir, 'e.json'), JSON.stringify({ source: 'scores24', matches: Object.fromEntries(['a', 'c', 'd'].map((x) => [x, { found: true, news_found: true }])) }));
  const r = spawnSync(process.execPath, [script, `--report=${path.join(dir, 'r.json')}`, `--external=${path.join(dir, 'e.json')}`, '--markdown'], { encoding: 'utf8', timeout: 10000 });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\*\*Sita recântărită\*\*/);
  assert.match(r.stdout, /4\. Hb – Ab — \*\*1\*\* 80% \(neverificat\)/);
  assert.match(r.stdout, /\| Ora \(RO\) \| Liga \| Meci \| Pick-ul nostru \|/);
  assert.match(r.stdout, /\| sâm 12\.12, 17:00 \| — \| Ha – Aa \| \*\*1\*\* \|/);
  assert.ok(!/Nicio contestare serioasă/.test(r.stdout));
});

test('returnsByKickoff: „Early December 2026" pe 10 dec = incert, nu sigur absent', async () => {
  const { returnsByKickoff, fotmobAbsences } = await import('../src/bot/externalCheck.js');
  const k = '2026-12-10T20:00:00Z';
  assert.equal(returnsByKickoff('Early December 2026', k), true);
  assert.equal(returnsByKickoff('November 2026', k), true);
  assert.equal(returnsByKickoff('Late December 2026', k), false);
  assert.equal(returnsByKickoff('Early January 2027', k), false);
  assert.equal(returnsByKickoff('Out for season', k), false);
  const abs = fotmobAbsences({ kickoff_utc: k, home: { unavailable: [{ name: 'Lewis Schouten', type: 'injury', expected_return: 'Early December 2026' }] } });
  assert.equal(abs[0].status, 'doubtful');
});

test('samePlayer: aceeași persoană scrisă diferit, dar frații rămân separați', () => {
  for (const [a, b] of [['De Bruyne', 'Kevin De Bruyne'], ['van Dijk', 'Virgil van Dijk'], ['N. Williams', 'Nico Williams'], ['Thuram-Ulien', 'Khéphren Thuram-Ulien']]) {
    assert.ok(samePlayer(a, b), `${a} = ${b}`);
  }
  assert.ok(!samePlayer('Nico Williams', 'Iñaki Williams'));
  assert.ok(!samePlayer('N. Williams', 'Iñaki Williams'), 'inițiala nu se potrivește');
});

test('returnsByKickoff: în luna revenirii, incert abia de la ziua ferestrei', async () => {
  const { returnsByKickoff } = await import('../src/bot/externalCheck.js');
  assert.equal(returnsByKickoff('Mid December 2026', '2026-12-02T20:00:00Z'), false);
  assert.equal(returnsByKickoff('Mid December 2026', '2026-12-16T20:00:00Z'), true);
  assert.equal(returnsByKickoff('December 2026', '2026-12-01T20:00:00Z'), false);
  assert.equal(returnsByKickoff('Early December 2026', '2026-12-03T20:00:00Z'), false);
  assert.equal(returnsByKickoff('Early December 2026', '2026-12-10T20:00:00Z'), true);
  assert.equal(returnsByKickoff('Late December 2026', '2026-12-26T20:00:00Z'), true);
});

test('weighPick: rotație masivă scoate și dubla șansă / DNB pe partea rotită', () => {
  const rot = { found: true, rotation: [{ team: 'away', level: 'heavy' }] };
  for (const sel of ['2', 'X2', 'DNB 2']) assert.equal(weighPick(sel, rot, ctx).verdict, 'exclus', sel);
  assert.notEqual(weighPick('Over 1.5', rot, ctx).verdict, 'exclus');
});

test('crossCheck --markdown: un rând din sită fără `match` nu crapă și nu arată slug-ul brut', async () => {
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const script = fileURLToPath(new URL('../scripts/crossCheck.js', import.meta.url));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-'));
  const play = [{ slug: 'cupa-x-vs-y-2026-12-12', pick: '1', prob: 0.8 }, { slug: 'a', pick: '1', prob: 0.8, match: { home: 'Ha', away: 'Aa', kickoff: '2026-12-12T15:00:00Z' } }];
  fs.writeFileSync(path.join(dir, 'r.json'), JSON.stringify({ sieve: { play }, slips: [], candidates: [], excluded: [] }));
  fs.writeFileSync(path.join(dir, 'e.json'), JSON.stringify({ source: 'scores24', matches: {} }));
  const r = spawnSync(process.execPath, [script, `--report=${path.join(dir, 'r.json')}`, `--external=${path.join(dir, 'e.json')}`, '--markdown'], { encoding: 'utf8', timeout: 10000 });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\| — \| — \| Cupa X – Y \| \*\*1\*\* \|/);
  assert.ok(!r.stdout.includes('cupa-x-vs-y'), 'slug-ul brut nu apare');
});
