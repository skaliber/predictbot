import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Extractorul rulează în pagină; în Node întoarce parserul pur.
const P = eval(readFileSync(new URL('../.claude/skills/bets/scores24-form-extract.js', import.meta.url), 'utf8'));
const RAPI = JSON.parse(readFileSync(new URL('./fixtures/scores24-rapi-team-matches.json', import.meta.url), 'utf8'));

test('normEvent: starea paginii (camelCase), HT/FT după tip, statistici după tip', () => {
  const e = P.normEvent({
    slug: '06-12-2026-cordoba-cf-las-palmas', matchDate: '2026-12-07T17:30:00.000000Z',
    teams: [{ slug: 'cordoba-cf', name: 'Cordoba CF' }, { slug: 'las-palmas-ud', name: 'Las Palmas' }],
    // ordinea inversă (FT înaintea HT) apare pe pagina reală
    resultScores: [{ type: 'FT', value: '4:1' }, { type: 'HT', value: '0:0' }],
    status: { code: '100', name: 'Ended' }, isFinished: true,
    uniqueTournament: { slug: 'spain-laliga-2-' },
    statistic: { items: [
      { type: 'fouls', team1Value: '25', team2Value: '9' },
      { type: 'yellow_cards', team1Value: '0', team2Value: '3' },
      { type: 'corner_kicks', team1Value: '3', team2Value: '3' },
    ] },
  });
  assert.deepEqual(e.ft, [4, 1]);
  assert.deepEqual(e.ht, [0, 0]);
  assert.deepEqual(e.corners, [3, 3]);
  assert.deepEqual(e.yellow, [0, 3]);
  assert.equal(e.xg, null);
  assert.equal(e.date, '2026-12-07T17:30:00.000000Z'); // nu data din slug
  assert.equal(e.finished, true);
  assert.equal(e.tournament, 'spain-laliga-2-');
});

test('normEvent: răspunsul /rapi real (snake_case)', () => {
  const evs = P.collect(RAPI);
  assert.equal(evs.length, 2);
  const e = evs[0];
  assert.equal(e.finished, true);
  assert.ok(Array.isArray(e.ft) && e.ft.length === 2);
  assert.ok(Array.isArray(e.corners), 'colțurile citite din team1_value / team2_value');
  assert.ok(Array.isArray(e.yellow));
  assert.match(e.date, /^2026-/);
});

test('normEvent: meci nejucat, scor lipsă, prelungiri, obiecte care nu sunt meciuri', () => {
  const base = { slug: 's', teams: [{ slug: 'a' }, { slug: 'b' }] };
  const nj = P.normEvent({ ...base, resultScore: '-:-', resultScores: [{ type: 'FT', value: '0:0' }], status: { code: 0, name: 'Not started' }, isFinished: false });
  assert.equal(nj.finished, false);
  const et = P.normEvent({ ...base, isFinished: true, resultScores: [{ type: 'FT', value: '2:2' }, { type: 'ET', value: '3:2' }] });
  assert.equal(et.extra_time, true);
  assert.equal(P.normEvent({ slug: 'x', teams: [] }), null);
  assert.equal(P.normEvent({ name: 'Cordoba' }), null);
  assert.equal(P.parseScore('-:-'), null);
  assert.equal(P.num('-'), null);
});

test('collect: dubluri → varianta cu statistici; teamMatches: doar echipa, terminate, cele mai noi', () => {
  const mk = (slug, date, h, a, extra = {}) => ({ slug, matchDate: date, teams: [{ slug: h }, { slug: a }], resultScores: [{ type: 'FT', value: '1:0' }], isFinished: true, ...extra });
  const tree = {
    q: [{ data: { edges: [{ node: mk('m1', '2026-12-01', 'x', 'y') }] } }],
    r: { items: [{ matches: [
      mk('m1', '2026-12-01', 'x', 'y', { statistic: { items: [{ type: 'corner_kicks', team1Value: '5', team2Value: '2' }] } }),
      mk('m2', '2026-12-05', 'y', 'x'),
      mk('m3', '2026-12-03', 'q', 'w'),                     // forma altei echipe
      mk('m4', '2026-12-09', 'x', 'y', { isFinished: false, status: { code: 0 } }),
      mk('target', '2026-12-13', 'x', 'y'),
    ] }] },
  };
  const evs = P.collect(tree);
  assert.deepEqual(evs.find((e) => e.slug === 'm1').corners, [5, 2]);
  const tm = P.teamMatches(evs, 'x', { exclude: 'target' });
  assert.deepEqual(tm.map((e) => e.slug), ['m2', 'm1']);
});

test('matchSlugFromUrl', () => {
  assert.equal(P.matchSlugFromUrl('https://scores24.live/en/soccer/m-13-12-2026-cordoba-cf-castellon#odds'), '13-12-2026-cordoba-cf-castellon');
  assert.equal(P.matchSlugFromUrl('https://scores24.live/en/soccer/t-cd-castellon'), null);
});

// Cazuri reale din /rapi, verificate cu FotMob (10 dec 2026).
const EDGE = JSON.parse(readFileSync(new URL('./fixtures/scores24-rapi-edge-cases.json', import.meta.url), 'utf8'));

test('normEvent: prelungiri — FT e scorul după 90 de minute, OT separat, status 110', () => {
  const e = P.normEvent(EDGE.aet);   // Mirandés–Leganés: FT 4:4, OT 5:4 (FotMob la fel)
  assert.deepEqual(e.ft, [4, 4]);
  assert.equal(e.extra_time, true);
  assert.equal(e.finished, true);
});

test('normEvent: bloc de statistici gol (0 galbene, dar 6 în cards[]) → colțuri / galbene ignorate', () => {
  const e = P.normEvent(EDGE.empty_stats);   // Eibar–Almería: statistic 1-0 / 0-0, FotMob 5-3 / 3-3
  assert.equal(e.stats_suspect, true);
  assert.equal(e.corners, null);
  assert.equal(e.yellow, null);
  assert.deepEqual(e.ft, [1, 1]);   // scorul rămâne
});

test('normEvent: lista cards[] mai lungă decât statistica NU invalidează statistica', () => {
  const ok = P.normEvent({
    slug: 's', teams: [{ slug: 'a' }, { slug: 'b' }], isFinished: true, resultScores: [{ type: 'FT', value: '1:0' }],
    statistic: { items: [{ type: 'yellow_cards', team1Value: '2', team2Value: '3' }, { type: 'corner_kicks', team1Value: '2', team2Value: '4' }] },
    cards: Array.from({ length: 6 }, () => ({ color: 'Yellow', team: '1' })),
  });
  assert.equal(ok.stats_suspect, false);
  assert.deepEqual(ok.yellow, [2, 3]);
});

test('merge: o copie fără cards[] nu readuce statisticile suspecte', () => {
  const noCards = { ...EDGE.empty_stats, cards: [] };
  for (const order of [[noCards, EDGE.empty_stats], [EDGE.empty_stats, noCards]]) {
    const [e] = P.collect({ a: order[0], b: order[1] });
    assert.equal(e.stats_suspect, true);
    assert.equal(e.corners, null);
    assert.equal(e.yellow, null);
  }
});

test('normEvent: după prelungiri fără FT, resultScore (120 de minute) nu ține loc de FT', () => {
  const e = P.normEvent({ slug: 's', teams: [{ slug: 'a' }, { slug: 'b' }], resultScore: '3:2', resultScores: [{ type: 'OT', value: '3:2' }], status: { code: '110', name: 'AET' } });
  assert.equal(e.extra_time, true);
  assert.equal(e.ft, null);
  // „Suspended" nu e prelungire
  const s = P.normEvent({ slug: 't', teams: [{ slug: 'a' }, { slug: 'b' }], resultScores: [{ type: 'FT', value: '1:0' }], status: { code: '60', name: 'Suspended' } });
  assert.equal(s.extra_time, false);
});

test('merge: câmp cu câmp — colțurile dintr-o copie, galbenele din cealaltă', () => {
  const a = { slug: 'x', ft: [1, 0], corners: [5, 3], yellow: null, ht: null };
  const b = { slug: 'x', ft: [1, 0], corners: null, yellow: [2, 1], ht: [0, 0] };
  const m = P.merge(a, b);
  assert.deepEqual([m.corners, m.yellow, m.ht], [[5, 3], [2, 1], [0, 0]]);
});
