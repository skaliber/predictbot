import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSources, h2hSummary, finalProbs, effectiveShare, localBase, chooseAlign, checkClosing, identityFailures, withoutBroken, liveShare, rawWeight, matchLabLeagues } from '../src/bot/weightReplay.js';
import { replaySources } from '../src/bot/replay.js';
import { personalities } from '../src/bot/personalities.js';
import { blend } from '../src/models/ensemble.js';
import { makeRng } from '../src/models/monteCarlo.js';
import { buildReport } from '../scripts/calibrateLabWeight.js';

const TEAMS = ['A', 'B', 'C', 'D'];
const day = (i) => new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
const match = (i, home, away, homeGoals, awayGoals, hour = 12) => ({
  slug: `${day(i)}-${home}-${away}`, league: 'L', league_code: '1', home, away, homeGoals, awayGoals,
  day: day(i), date: `${day(i)}T${hour}:00:00.000Z`, odds: [2, 3.4, 3.8],
});
/** 40 de zile cu câte două meciuri; scorurile vin dintr-o regulă fixă. */
const season = () => Array.from({ length: 40 }, (_, i) => {
  const [a, b, c, d] = [0, 1, 2, 3].map((k) => TEAMS[(i + k) % 4]);
  return i % 2
    ? [match(i, a, b, i % 3, i % 2), match(i, c, d, (i + 1) % 4, 1, 15)]
    : [match(i, b, a, (i + 2) % 3, 0), match(i, d, c, 1, i % 3, 15)];
}).flat();
const opts = { evalFrom: day(30), minTrain: 20 };

test('nimic din aceeași zi sau din viitor nu schimbă sursele unui meci', () => {
  const rows = season();
  const base = buildSources(rows, opts);
  assert.equal(base.length, 20);
  const target = base.find((r) => r.day === day(35));
  // Se schimbă scorurile tuturor meciurilor din ziua 35 încolo.
  const changed = buildSources(rows.map((m) => (m.day >= day(35) ? { ...m, homeGoals: 9, awayGoals: 0 } : m)), opts);
  const same = changed.find((r) => r.slug === target.slug);
  for (const k of ['src', 'context', 'sample_home', 'sample_away', 'granular_n']) assert.deepEqual(same[k], target[k], k);
});

test('sursele coincid cu cele din replay.js', () => {
  const rows = season();
  const row = buildSources(rows, opts)[0];
  const [, home, away] = row.slug.match(/-(\w)-(\w)$/);
  const ref = replaySources({ history: rows.filter((m) => m.day < row.day), target: { home, away, date: row.day }, simulations: 10 });
  for (const k of ['dixonColes', 'poisson', 'elo']) {
    const p = ref[k];
    const s = p.home_win + p.draw + p.away_win;
    [p.home_win / s, p.draw / s, p.away_win / s].forEach((v, i) => assert.ok(Math.abs(v - row.src[k][i]) < 1e-12, k));
  }
});

test('sub minTrain ziua e sărită, iar echipa fără trecut la fel', () => {
  assert.equal(buildSources(season(), { evalFrom: day(30), minTrain: 1000 }).length, 0);
  const rows = [...season(), match(39, 'NOU', 'A', 1, 1, 18)];
  assert.ok(!buildSources(rows, opts).some((r) => r.slug.includes('NOU')));
});

test('H2H se numără din perspectiva gazdei de azi, doar din zile anterioare, ultimele 10', () => {
  const m = [match(1, 'A', 'B', 2, 0), match(2, 'B', 'A', 3, 0), match(3, 'B', 'A', 0, 1), match(4, 'A', 'B', 1, 1), match(5, 'A', 'B', 5, 0)];
  assert.deepEqual(h2hSummary(m, 'A', day(5)), { home_wins: 2, draws: 1, away_wins: 1, matches_analyzed: 4 });
  const many = Array.from({ length: 12 }, (_, i) => match(i, 'A', 'B', i < 2 ? 0 : 1, i < 2 ? 1 : 0));
  assert.deepEqual(h2hSummary(many, 'A', day(20)), { home_wins: 10, draws: 0, away_wins: 0, matches_analyzed: 10 });
});

test('liveShare și rawWeight sunt inverse', () => {
  assert.ok(Math.abs(liveShare(personalities['ai-analyst']) - 0.15 / 1.15) < 1e-12);
  assert.ok(Math.abs(liveShare(personalities['forma-zilei']) - 0.43 / 1.43) < 1e-12);
  assert.equal(liveShare(personalities.matematicianul), 0);
  for (const p of Object.values(personalities)) assert.ok(Math.abs(rawWeight(liveShare(p), p) - (p.weights.lab ?? 0)) < 1e-12, p.id);
});

const row = {
  src: { dixonColes: [0.5, 0.3, 0.2], poisson: [0.4, 0.3, 0.3], elo: [0.6, 0.25, 0.15] },
  market: [0.45, 0.28, 0.27],
  context: {
    home_form: [{ result: 'W', goals_for: 2, goals_against: 0 }],
    away_form: [{ result: 'L', goals_for: 0, goals_against: 2 }],
    h2h: { home_wins: 3, draws: 1, away_wins: 1, matches_analyzed: 5 },
  },
};
const o = (a) => ({ home_win: a[0], draw: a[1], away_win: a[2] });

test('la w = liveShare iese exact amestecul de producție cu lab = piața, cu ml doar în top-5', () => {
  for (const league_code of ['PL', '196']) {
    for (const p of Object.values(personalities)) {
      const sources = { dixonColes: o(row.src.dixonColes), poisson: o(row.src.poisson), elo: o(row.src.elo), predictcamp: o(row.market), lab: o(row.market) };
      if (league_code === 'PL') sources.ml = o(row.market);
      const e = blend(sources, p.weights);
      const base = { home_win: e.home_win, draw: e.draw, away_win: e.away_win };
      const want = p.adjust(base, row.context) ?? base;
      const got = finalProbs({ ...row, league_code }, p, liveShare(p), { prudent: true });
      [want.home_win, want.draw, want.away_win].forEach((v, i) => assert.ok(Math.abs(v - got[i]) < 1e-12, `${p.id} ${league_code}`));
      assert.ok(Math.abs(got.reduce((s, x) => s + x, 0) - 1) < 1e-12, p.id);
    }
  }
});

test('partea efectivă e pe meci: ponderea brută fixă, renormalizată peste sursele existente', () => {
  const p = personalities['ai-analyst']; // lab 0,15; restul 1,0, din care ml 0,15
  const w = 0.15 / 1.15;
  assert.ok(Math.abs(effectiveShare(w, p, 'PL') - w) < 1e-12);
  assert.ok(Math.abs(effectiveShare(w, p, '196') - 0.15) < 1e-12); // 0,15 / (0,15 + 0,85)
  assert.equal(effectiveShare(0, p, '196'), 0);
  assert.equal(effectiveShare(1, p, '196'), 1);
});

test('egalarea: cea mai mică parte s la care baza locală nu mai e mai slabă decât ansamblul', () => {
  const m = personalities.matematicianul;
  const flat = { dixonColes: [0.2, 0.3, 0.5], poisson: [0.2, 0.3, 0.5] };
  // Rezultatul e mereu „1”, piața îi dă 0,8, baza locală 0,2, ansamblul 0,5 ⇒ 0,2 + 0,6·s ≥ 0,5 ⇒ s = 0,5.
  const rows = [{ src: flat, market: [0.8, 0.1, 0.1], league_code: '1', outcome: '1', ens: { pick: '1', conf: 0.5 } }];
  const out = chooseAlign(rows, m);
  assert.deepEqual([out.s, out.reached, out.n], [0.5, true, 1]);
  assert.deepEqual(localBase(rows[0], m).map((x) => Math.round(x * 100)), [20, 30, 50]);
  assert.equal(chooseAlign([{ ...rows[0], ens: { pick: '1', conf: 0.95 } }], m).reached, false);
  assert.equal(chooseAlign([{ ...rows[0], ens: null }], m).s, null);
});

test('istoricul și H2H cer minim 3 ore până la primul meci al zilei', () => {
  const at = (time) => ({ ...match(38, 'B', 'D', 7, 0), slug: 'tarziu', date: `${day(38)}T${time}.000Z` });
  const target = { ...match(39, 'B', 'D', 1, 1), slug: 'tinta', date: `${day(39)}T01:00:00.000Z` };
  const rest = [...season().filter((m) => m.day < day(38)), target];
  const run = (extra) => buildSources([...rest, ...extra], opts).find((r) => r.slug === 'tinta');
  const without = run([]);
  const near = run([at('22:00:01')]); // cu o secundă sub 3 ore: nu există pentru țintă
  assert.deepEqual([near.src, near.context], [without.src, without.context]);
  const far = run([at('22:00:00')]); // exact 3 ore
  assert.notDeepEqual(far.src, without.src);
  assert.notDeepEqual(far.context.h2h, without.context.h2h);
  assert.equal(far.context.home_form[0].goals_for, 7);
});

test('finalProbs: w=1 e piața, w=0 e amestecul fără lab; valori de mână', () => {
  const m = personalities.matematicianul; // 0,85 DC + 0,15 Poisson, fără ajustare
  const zero = finalProbs(row, m, 0);
  [0.485, 0.3, 0.215].forEach((v, i) => assert.ok(Math.abs(zero[i] - v) < 1e-12));
  finalProbs(row, m, 1).forEach((v, i) => assert.ok(Math.abs(v - row.market[i]) < 1e-12));
});

test('ligile: ambiguitatea se rezolvă doar explicit, cupele ies pe cod, contează doar modelele ancorate', () => {
  const rows = [
    { league: 'Premier League', league_code: 'PL' }, { league: 'Premier League', league_code: '99' },
    { league: 'Eredivisie', league_code: '196' }, { league: 'UEFA Europa League', league_code: '245' },
    { league: 'HNL', league_code: '17' }, { league: 'Ekstraklasa', league_code: '60' },
  ];
  const lab = [
    { name: 'Premier League', anchored_shown: 11 }, { name: 'Eredivisie', anchored_shown: 5 }, { name: 'UEFA Europa League', anchored_shown: 5 },
    { name: 'HNL', models_shown: 11, anchored_shown: 0 }, { name: 'Ligue 9', anchored_shown: 2 },
    { name: 'Ekstraklasa', anchored_shown: 1 }, { name: 'Ekstraklasa', anchored_shown: 0 }, // repetat în laborator
  ];
  const out = matchLabLeagues(rows, lab);
  assert.deepEqual([...out.prepared], ['196']);
  assert.deepEqual(out.ambiguous.map((a) => [a.name, a.codes, a.resolved]), [['Ekstraklasa', ['60'], false], ['Premier League', ['99', 'PL'], false]]);
  assert.deepEqual(out.unmatched, ['Ligue 9']);
  assert.deepEqual(out.cups, ['UEFA Europa League']);
  assert.deepEqual([...out.cupCodes], ['245']);
  assert.throws(() => matchLabLeagues(rows, lab, { include: ['17'] }), /FR-023/); // HNL nu e ambiguu
  assert.throws(() => matchLabLeagues(rows, lab, { skip: ['196'] }), /FR-023/);
  const fixed = matchLabLeagues(rows, lab, { include: ['PL', '60'], skip: ['99'] });
  assert.deepEqual([...fixed.prepared].sort(), ['196', '60', 'PL']);
  assert.ok(fixed.ambiguous.every((a) => a.resolved));
});

/* ---------- buildReport pe date sintetice cu răspuns cunoscut ---------- */

const SHARP = [[0.7, 0.2, 0.1], [0.15, 0.2, 0.65], [0.55, 0.27, 0.18]];
const FLAT = [0.45, 0.3, 0.25]; // media prețului pe „1” în SHARP e 0,467: încrederea 0,45 e la sub 5 pp
const OUT = ['1', 'X', '2'];

/** 1.100 de meciuri pe sezon; rezultatele vin din `truth`, iar `price` / `model` spun ce știe piața și ce știu modelele. */
function world({ price, model, closing = price, ens, confidence = model, results = (t) => t }) {
  const rng = makeRng(5);
  const rows = [], history = [], fd = [];
  for (const start of [Date.UTC(2024, 6, 1), Date.UTC(2025, 6, 1)]) {
    for (let i = 0; i < 1100; i++) {
      const d = new Date(start + Math.floor((i * 360) / 1100) * 86_400_000).toISOString().slice(0, 10);
      const truth = SHARP[i % 3];
      const u = rng();
      const actual = results(truth);
      const outcome = u < actual[0] ? '1' : u < actual[0] + actual[1] ? 'X' : '2';
      const p = price(truth), m = model(truth), c = confidence(truth);
      const id = `${d.slice(0, 4)}n${rows.length}z`;
      const odds = p.map((x) => 1 / x);
      const home = `h${id}`, away = `a${id}`;
      const top = m.indexOf(Math.max(...m));
      rows.push({
        slug: id, league: 'Premier League', league_code: 'PL', day: d, date: `${d}T12:00:00.000Z`, outcome, odds, market: p,
        src: { dixonColes: m, poisson: m, elo: m }, context: { home_form: [], away_form: [], h2h: { matches_analyzed: 0 } },
        sample_home: 20, sample_away: 20, granular_n: 20, ens: ens === null ? null : { pick: OUT[top], conf: c[top] },
      });
      history.push({ league: 'Premier League', league_code: 'PL', day: d, home, away, homeGoals: outcome === '1' ? 1 : 0, awayGoals: outcome === '2' ? 1 : 0, odds });
      fd.push({ league: 'E0', date: d, home, away, outcome, closingOdds: closing(truth).map((x) => 1 / x), closingSource: 'pinnacle' });
    }
  }
  return { rows, history, fd };
}
const report = ({ rows, history, fd }) => buildReport(rows, history, [{ name: 'Premier League', anchored_shown: 3 }], { closing: fd, iterations: 300 }).weight;
const byId = (w, id) => w.personalities.find((p) => p.id === id);
const marketBetter = () => world({ price: (t) => t, model: () => FLAT });

test('piață clar mai bună decât modelele ⇒ ponderea se schimbă', () => {
  const w = report(marketBetter());
  assert.equal(w.market_check.status, 'ok');
  for (const id of ['ai-analyst', 'statisticianul', 'value-hunter']) {
    const p = byId(w, id);
    assert.equal(p.w_star, 0.5, id);
    assert.equal(p.align.s, 0, id);
    assert.equal(p.decision.change, true, `${id}: ${p.decision.reason}`);
    assert.ok(p.diff_min10.hi < 0 && p.diff_equalized.hi < 0, id);
  }
  assert.equal(byId(w, 'matematicianul').decision.change, false);
});

test('fără ansamblul PredictCamp ⇒ rămâne, neconfirmat', () => {
  const w = report(world({ price: (t) => t, model: () => FLAT, ens: null }));
  assert.match(byId(w, 'ai-analyst').decision.reason, /neconfirmat/);
  assert.ok(w.personalities.every((p) => !p.decision.change));
});

test('modele egale cu piața ⇒ rămâne', () => {
  const w = report(world({ price: (t) => t, model: (t) => t }));
  assert.equal(byId(w, 'ai-analyst').w_star, 0); // egalitate ⇒ cea mai mică pondere
  assert.ok(w.personalities.every((p) => !p.decision.change));
});

test('modele mai bune decât piața ⇒ w* sub live se raportează, nu se aplică', () => {
  const p = byId(report(world({ price: () => FLAT, model: (t) => t })), 'ai-analyst');
  assert.equal(p.w_star, 0);
  assert.equal(p.decision.change, false);
  assert.match(p.decision.reason, /FR-016/);
});

test('datele din 2025/26 nu schimbă nici w*, nici partea s', () => {
  const base = marketBetter();
  const changed = { ...base, rows: base.rows.map((r) => (r.day >= '2025-07-01' ? { ...r, outcome: 'X', market: SHARP[0], src: { dixonColes: FLAT, poisson: FLAT, elo: FLAT } } : r)) };
  const a = report(base).personalities, b = report(changed).personalities;
  assert.deepEqual(b.map((p) => [p.id, p.w_star, p.align.s]), a.map((p) => [p.id, p.w_star, p.align.s]));
  assert.ok(b.every((p) => !p.decision.change));
});

test('preț mai bun decât închiderea ⇒ măsurare invalidă, nimic nu se schimbă', () => {
  const w = report(world({ price: (t) => t, model: () => FLAT, closing: () => FLAT }));
  assert.equal(w.market_check.status, 'invalid');
  assert.ok(w.personalities.every((p) => !p.decision.change));
  assert.match(byId(w, 'ai-analyst').decision.reason, /invalidă/);
});

test('ligă ambiguă neconfirmată ⇒ raportul se oprește', () => {
  const { rows, history, fd } = marketBetter();
  const twice = [{ name: 'Premier League', anchored_shown: 3 }, { name: 'Premier League', anchored_shown: 3 }];
  assert.throws(() => buildReport(rows, history, twice, { closing: fd, iterations: 10 }), /--lab-codes/);
});

test('egalare neatinsă (s = 1) ⇒ rămâne, deși regula de bază ar fi schimbat', () => {
  // Ansamblul (adevărul) e mai bun decât prețul (jumătate de drum spre model), deci nici s = 1 nu ajunge.
  const half = (t) => t.map((x, i) => (x + FLAT[i]) / 2);
  const pick1 = () => FLAT; // toate modelele aleg „1”
  const p = byId(report(world({ price: half, model: pick1, confidence: (t) => t })), 'ai-analyst');
  assert.deepEqual([p.align.usable, p.align.reached, p.align.s], [true, false, 1]);
  assert.equal(p.decision.change, false);
  assert.match(p.decision.reason, /nu a fost atinsă/);
  assert.equal(p.base_rule.change, true);
  assert.equal(p.w_applied, p.w_star);
});

test('încrederea care nu e o șansă ⇒ rămâne, neconfirmat, cu ambele medii', () => {
  const p = byId(report(world({ price: (t) => t, model: () => FLAT, confidence: () => [0.63, 0.2, 0.17] })), 'ai-analyst');
  assert.equal(p.align.usable, false);
  assert.ok(Math.abs(p.align.mean_confidence - 0.63) < 1e-9);
  assert.ok(Math.abs(p.align.mean_price - (0.7 + 0.15 + 0.55) / 3) < 1e-3);
  assert.match(p.decision.reason, /FR-020/);
  assert.equal(p.w_star_equalized, null);
});

test('egalare validă cu s > 0 ⇒ w* egalat e sub w* și se aplică el', () => {
  // Rezultatele cer 40% piață peste model; ansamblul e la 20%, deci baza se egalează și rămâne mai puțin de adăugat.
  const mix = (share) => (t) => t.map((x, i) => (1 - share) * FLAT[i] + share * x);
  const w = report(world({ price: (t) => t, model: () => FLAT, confidence: mix(0.2), results: mix(0.4) }));
  const valid = w.personalities.filter((p) => p.align.reached && p.align.usable);
  assert.ok(valid.length > 0);
  for (const p of valid) assert.equal(p.w_applied, Math.min(p.w_star, p.w_star_equalized), p.id);
  const p = byId(w, 'ai-analyst');
  assert.ok(p.align.s > 0, `s = ${p.align.s}`);
  assert.ok(p.w_star_equalized < p.w_star, `${p.w_star_equalized} < ${p.w_star}`);
  assert.equal(p.w_applied, p.w_star_equalized);
});

test('identitatea echipelor: peste 1,35 × mediană scoate liga din măsurare; cupele nu se verifică', () => {
  const m = (home, away, league_code = '8') => ({ league: 'Primeira', league_code, home, away, day: '2025-01-01' });
  const rows = [m('A', 'B'), m('A', 'C'), m('A', 'D'), m('B', 'C'), m('B', 'D')]; // A:3 B:3 C:2 D:2, mediana 2,5
  const seasons = [['2024/25', '2024-07-01', '2025-07-01']];
  assert.equal(identityFailures(rows, seasons).length, 0); // 3 ≤ 3,375
  const bad = [...rows, m('A', 'E'), m('F', 'G')]; // A:4, mediana 2
  assert.deepEqual(identityFailures(bad, seasons), [{ code: '8', league: 'Primeira', season: '2024/25', team: 'A', matches: 4, median: 2 }]);
  assert.equal(identityFailures(bad.map((r) => ({ ...r, league_code: 'CL' })), seasons).length, 0);

  const w = marketBetter();
  const extra = w.history.slice(0, 3).map((r, i) => ({ ...r, league_code: '8', league: 'Primeira', home: 'A', away: `x${i}y` }))
    .concat({ ...w.history[0], league_code: '8', league: 'Primeira', home: 'm1', away: 'm2' }, { ...w.history[0], league_code: '8', league: 'Primeira', home: 'm3', away: 'm4' });
  const rows8 = w.rows.slice(0, 5).map((r, i) => ({ ...r, slug: `p${i}`, league: 'Primeira', league_code: '8' }));
  const rep = buildReport([...w.rows, ...rows8], [...w.history, ...extra], [{ name: 'Premier League', anchored_shown: 3 }, { name: 'Primeira', anchored_shown: 3 }], { closing: w.fd, iterations: 10 });
  assert.deepEqual(rep.weight.identity.map((x) => x.code), ['8']);
  assert.ok(rep.weight.per_league.every((l) => l.code !== '8'));
  assert.equal(Object.values(rep.tiers.score_distribution).reduce((s, n) => s + n, 0), w.rows.length);
});

test('Wolves și QPR se potrivesc cu football-data', () => {
  const history = [{ league_code: 'PL', home: 'Wolverhampton Wanderers FC', away: 'Queens Park Rangers FC', day: '2025-01-01', homeGoals: 1, awayGoals: 0, odds: [2, 3.4, 3.8] }];
  const fd = [{ league: 'E0', date: '2025-01-01', home: 'Wolves', away: 'QPR', outcome: '1', closingOdds: [2, 3.4, 3.8], closingSource: 'pinnacle' }];
  assert.equal(checkClosing(history, fd, { iterations: 10 }).n, 1);
});

test('competițiile cu grupe nu se verifică, iar (ligă, sezon) stricat iese doar din H2H', () => {
  const m = (home, away, day, league_code = '8') => ({ league: 'L', league_code, home, away, day });
  const seasons = [['2022/23', '2022-07-01', '2023-07-01'], ['2023/24', '2023-07-01', '2024-07-01']];
  const bad = [m('A', 'B', '2022-08-01'), m('A', 'C', '2022-08-08'), m('A', 'D', '2022-08-15'), m('E', 'F', '2022-08-01'), m('G', 'H', '2022-08-01')];
  const rows = [...bad, m('A', 'B', '2023-08-01')];
  const failures = identityFailures(rows, seasons);
  assert.deepEqual(failures.map((f) => [f.code, f.season]), [['8', '2022/23']]);
  assert.deepEqual(withoutBroken(rows, failures, seasons), [rows.at(-1)]);
  for (const code of ['112', '171', '329', '350', '387']) assert.equal(identityFailures(bad.map((r) => ({ ...r, league_code: code })), seasons).length, 0, code);
});
