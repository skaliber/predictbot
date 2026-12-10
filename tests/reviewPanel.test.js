import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateDossier, reconcile, buildSafeSlip, probFor, median, asFraction, parseNum, coverageGaps, settleCount, REQUIRED_SOURCES,
} from '../src/bot/reviewPanel.js';

const ALL = [...REQUIRED_SOURCES];
const validator = (name, { sources = ALL, checks = [], slug = 'a' } = {}) => ({
  validator: name, matches: [{ slug, sources_checked: sources, data_checks: checks }],
});
const vote = (voter, probs, { picks = [], slug = 'a' } = {}) => ({ voter, predictions: [{ slug, probs, picks }] });
const okDossier = (slug = 'a') => validateDossier([slug], [validator('v1', { slug }), validator('v2', { slug }), validator('v3', { slug })]);

test('asFraction: doar fracții — procentele și valorile peste 1 sunt invalide', () => {
  assert.equal(asFraction(64), null);
  assert.equal(asFraction(1.2), null);
  assert.equal(asFraction('0,64'), 0.64);
  assert.equal(asFraction(0.64), 0.64);
  assert.equal(asFraction(140), null);
  assert.equal(asFraction(undefined), null);
});

test('probFor: complement pe linie, BTTS, dublă șansă', () => {
  assert.equal(probFor({ 'Over 2.5': 0.6 }, 'Under 2.5'), 0.4);
  assert.equal(probFor({ 'Corners Over 9.5': 0.7 }, 'Corners Under 9.5'), 0.3);
  assert.equal(probFor({ 'BTTS Yes': 0.55 }, 'BTTS No'), 0.45);
  assert.equal(probFor({ 1: 0.5, X: 0.25, 2: 0.25 }, '1X'), 0.75);
  assert.equal(probFor({ 'Over 2.5': 0.6 }, 'Under 3.5'), null, 'altă linie nu se deduce');
});

test('median: impar, par, ignoră lipsurile', () => {
  assert.equal(median([0.7, 0.5, 0.6]), 0.6);
  assert.equal(median([0.5, 0.7]), 0.6);
  assert.equal(median([null, 0.4]), 0.4);
  assert.equal(median([]), null);
});

test('coverageGaps: cere toate sursele, inclusiv corner-card-trends și presa', () => {
  assert.deepEqual(coverageGaps(ALL), []);
  assert.deepEqual(coverageGaps(ALL.filter((x) => x !== 'news')), ['news']);
  assert.equal(coverageGaps(['scores24']).length, ALL.length - 1);
});

test('validateDossier: 3 validatori compleți, fără dispute → validated', () => {
  assert.equal(okDossier().a.status, 'validated');
});

test('validateDossier: un validator care a sărit o sursă → incomplete, cu numele sursei', () => {
  const d = validateDossier(['a'], [
    validator('v1'), validator('v2', { sources: ALL.filter((x) => x !== 'fotmob') }), validator('v3'),
  ]);
  assert.equal(d.a.status, 'incomplete');
  assert.match(d.a.reason, /v2 fără fotmob/);
});

test('validateDossier: un meci lipsă la un validator → incomplete', () => {
  const d = validateDossier(['a', 'b'], [validator('v1'), validator('v2'), validator('v3')]);
  assert.equal(d.b.status, 'incomplete');
});

test('validateDossier: disputa blocantă oprește meciul până la rezolvare', () => {
  const vs = [
    validator('v1', { checks: [{ field: 'corners_home', ours: 4, found: 6, source: 'predictcamp_stats', severity: 'blocking' }] }),
    validator('v2'), validator('v3'),
  ];
  assert.equal(validateDossier(['a'], vs).a.status, 'disputed');
  const fixed = validateDossier(['a'], vs, { resolutions: [{ slug: 'a', field: 'corners_home', found: 6, resolved_value: 6, source: 'predictcamp_stats', picks_updated: true }] });
  assert.equal(fixed.a.status, 'validated');
});

test('validateDossier: diferențele minore nu blochează', () => {
  const d = validateDossier(['a'], [validator('v1', { checks: [{ field: 'kickoff', severity: 'minor' }] }), validator('v2'), validator('v3')]);
  assert.equal(d.a.status, 'validated');
  assert.equal(d.a.checks.length, 1);
});

const pick = { slug: 'a', selection: 'Corners Over 9.5', prob: 0.64, odds: 1.81 };

test('reconcile: 3/3 voturi → confirmed, probabilitatea finală e mediana', () => {
  const { rows } = reconcile([pick], [
    vote('a1', { 'Corners Over 9.5': 0.6 }),
    vote('a2', { 'Corners Over 9.5': 0.62 }),
    vote('a3', { 'Corners Under 9.5': 0.35 }),
  ], { dossier: okDossier() });
  assert.equal(rows[0].verdict, 'confirmed');
  // [0.64, 0.6, 0.62, 0.65] → (0.62 + 0.64) / 2
  assert.equal(rows[0].final_prob, 0.63);
  assert.equal(rows[0].ev, Math.round((1.81 * 0.63 - 1) * 1000) / 1000);
});

test('reconcile: fără dosar validat nu se votează, oricât de unanimi', () => {
  const dossier = validateDossier(['a'], [validator('v1'), validator('v2', { sources: ['scores24'] }), validator('v3')]);
  const { rows } = reconcile([pick], [
    vote('a1', { 'Corners Over 9.5': 0.8 }), vote('a2', { 'Corners Over 9.5': 0.8 }), vote('a3', { 'Corners Over 9.5': 0.8 }),
  ], { dossier });
  assert.equal(rows[0].verdict, 'not_validated');
  assert.match(rows[0].reason, /incomplete/);
});

test('reconcile: susținerea se măsoară față de pragul cotei', () => {
  // la 1.81 pragul e 55.2%: 0.54 nu susține
  const half = reconcile([pick], [
    vote('a1', { 'Corners Over 9.5': 0.6 }), vote('a2', { 'Corners Over 9.5': 0.54 }), vote('a3', { 'Corners Over 9.5': 0.52 }),
  ], { dossier: okDossier() });
  assert.equal(half.rows[0].verdict, 'half_stake');
  const none = reconcile([pick], [
    vote('a1', { 'Corners Over 9.5': 0.5 }), vote('a2', { 'Corners Over 9.5': 0.45 }), vote('a3', { 'Corners Over 9.5': 0.4 }),
  ], { dossier: okDossier() });
  assert.equal(none.rows[0].verdict, 'dropped');
});

test('reconcile: prea puține voturi → insufficient_votes', () => {
  const { rows } = reconcile([pick], [vote('a1', { 'Corners Over 9.5': 0.7 }), vote('a2', {})], { dossier: okDossier() });
  assert.equal(rows[0].verdict, 'insufficient_votes');
});

test('reconcile: sugestiile votanților cer ≥2 voturi, meci validat, și nu dublează pick-urile noastre', () => {
  const dossier = { ...okDossier('a'), ...validateDossier(['b'], [validator('v1', { slug: 'b', sources: [] })]) };
  const { panel_suggestions: s } = reconcile([pick], [
    { voter: 'a1', predictions: [{ slug: 'a', probs: { 'Under 4.5': 0.88 }, picks: ['Under 4.5', 'Corners Over 9.5'] }, { slug: 'b', probs: {}, picks: ['1'] }] },
    { voter: 'a2', predictions: [{ slug: 'a', probs: { 'Under 4.5': 0.86 }, picks: ['Under 4.5'] }, { slug: 'b', probs: {}, picks: ['1'] }] },
    vote('a3', { 'BTTS No': 0.6 }, { picks: ['BTTS No'] }),
  ], { dossier });
  assert.equal(s.length, 1);
  assert.equal(s[0].selection, 'Under 4.5');
  assert.deepEqual(s[0].voters, ['a1', 'a2']);
  assert.equal(s[0].median_prob, 0.87);
});

test('buildSafeSlip: din legurile de pe 9 dec, cel sub 80% iese, iar biletul se oprește la prima cotă ≥ 1.6', () => {
  const legs = [
    { slug: 'kolos', selection: 'Under 3.5', prob: 0.78, odds: 1.33 }, // sub 80% → nu intră
    { slug: 'slovan', selection: 'Under 4.5', prob: 0.87, odds: 1.21 },
    { slug: 'lask', selection: 'Over 1.5', prob: 0.88, odds: 1.15 },
    { slug: 'psv', selection: 'Over 1.5', prob: 0.89, odds: 1.15 },
    { slug: 'x', selection: 'Over 1.5', prob: 0.85, odds: 1.12 },
  ];
  const { slip } = buildSafeSlip(legs);
  assert.ok(slip);
  assert.ok(!slip.legs.some((l) => l.slug === 'kolos'));
  assert.ok(slip.odds >= 1.6 && slip.odds <= 2.3);
  const prob = slip.legs.reduce((p, l) => p * l.prob, 1);
  assert.equal(slip.prob, Math.round(prob * 1000) / 1000);
});

test('buildSafeSlip: un leg sub cota corectă nu intră, oricât de „sigur"', () => {
  const { slip, reason } = buildSafeSlip([
    { slug: 'a', selection: 'Over 0.5', prob: 0.93, odds: 1.03 }, // sub minLegOdds
    { slug: 'b', selection: '1', prob: 0.82, odds: 1.15 },        // 0.943 < 0.98
  ]);
  assert.equal(slip, null);
  assert.match(reason, /Nu forțez/);
});

test('buildSafeSlip: un singur leg per meci', () => {
  const { slip } = buildSafeSlip([
    { slug: 'a', selection: 'Over 1.5', prob: 0.85, odds: 1.25 },
    { slug: 'a', selection: 'Under 4.5', prob: 0.85, odds: 1.25 },
    { slug: 'b', selection: 'Over 1.5', prob: 0.85, odds: 1.3 },
  ]);
  assert.equal(new Set(slip.legs.map((l) => l.slug)).size, slip.legs.length);
});

test('settleCount: Betis–Como 9 dec — oficial 11 cornere, FotMob 6 → câștigat, cu diferența raportată', () => {
  const r = settleCount({ official: 11, others: [{ source: 'fotmob', value: 6 }], line: 8.5, side: 'Over' });
  assert.equal(r.verdict, 'won');
  assert.equal(r.mismatches.length, 1);
  assert.match(r.reason, /fotmob 6/);
});

test('settleCount: fără statistică oficială nu dă verdict', () => {
  const r = settleCount({ official: null, others: [{ source: 'fotmob', value: 6 }], line: 8.5, side: 'Over' });
  assert.equal(r.verdict, 'unresolved');
});

test('settleCount: Sub pe linie', () => {
  assert.equal(settleCount({ official: 3, line: 3.5, side: 'Under' }).verdict, 'won');
  assert.equal(settleCount({ official: 4, line: 3.5, side: 'Under' }).verdict, 'lost');
});

test('validateDossier: un singur validator nu ajunge, oricât de complet', () => {
  const d = validateDossier(['a'], [validator('v1')]);
  assert.equal(d.a.status, 'incomplete');
  assert.match(d.a.reason, /1\/3 validatori/);
});

test('reconcile: la cotă peste 2, susținerea e față de 1/cotă, nu față de 50%', () => {
  const draw = { slug: 'a', selection: 'X', prob: 0.32, odds: 3.4 }; // prag 29.4%
  const { rows } = reconcile([draw], [
    vote('a1', { X: 0.31 }), vote('a2', { X: 0.33 }), vote('a3', { X: 0.25 }),
  ], { dossier: okDossier() });
  assert.equal(rows[0].verdict, 'confirmed');
});

test('reconcile: același votant listat de două ori pe meci nu face singur o sugestie', () => {
  const { panel_suggestions: s } = reconcile([pick], [
    { voter: 'a1', predictions: [{ slug: 'a', probs: {}, picks: ['1'] }, { slug: 'a', probs: {}, picks: ['1'] }] },
  ], { dossier: okDossier() });
  assert.equal(s.length, 0);
});

test('settleCount: linie întreagă atinsă exact → void; parte sau linie invalidă → nerezolvat', () => {
  assert.equal(settleCount({ official: 9, line: 9, side: 'Over' }).verdict, 'void');
  assert.equal(settleCount({ official: 9, line: 9, side: 'Under' }).verdict, 'void');
  assert.equal(settleCount({ official: 11, line: 8.5, side: 'over' }).verdict, 'unresolved');
  assert.equal(settleCount({ official: 11, line: undefined, side: 'Over' }).verdict, 'unresolved');
});

test('probFor: în voturi doar fracții — procentele se ignoră, nu se citesc greșit', () => {
  assert.equal(probFor({ 'Over 2.5': 64 }, 'Over 2.5'), null);
  assert.equal(probFor({ 'Over 2.5': 1 }, 'Under 2.5'), 0);
  assert.equal(probFor({ 1: 50, X: 25 }, '1X'), null);
});

test('reconcile: majoritatea votanților peste prag, dar mediana finală sub prag → half_stake, nu confirmed', () => {
  // la 1.81 pragul e 55.2%; [0.40, 0.50, 0.56, 0.57] → mediana 0.53, EV negativ
  const { rows } = reconcile([{ ...pick, prob: 0.5 }], [
    vote('a1', { 'Corners Over 9.5': 0.56 }), vote('a2', { 'Corners Over 9.5': 0.57 }), vote('a3', { 'Corners Over 9.5': 0.4 }),
  ], { dossier: okDossier() });
  assert.equal(rows[0].final_prob, 0.53);
  assert.ok(rows[0].ev < 0);
  assert.equal(rows[0].verdict, 'half_stake');
});

test('validateDossier: validatorul reluat (fișier nou, același nume) înlocuiește intrarea incompletă', () => {
  const vs = [
    validator('v1'), validator('v2', { sources: ALL.filter((x) => x !== 'fotmob') }), validator('v3'),
    validator('v2'), // reluarea, scrisă în review-<data>-v4.json
  ];
  const d = validateDossier(['a'], vs);
  assert.equal(d.a.status, 'validated');
  assert.match(d.a.reason, /^3\/3 validatori/);
});

test('validateDossier: două fișiere cu același validator nu fac din 2 validatori 3', () => {
  const d = validateDossier(['a'], [validator('v1'), validator('v1'), validator('v2')]);
  assert.equal(d.a.status, 'incomplete');
  assert.match(d.a.reason, /2\/3 validatori/);
});

test('reconcile: același votant în două fișiere contează o singură dată', () => {
  const { rows } = reconcile([pick], [
    vote('a1', { 'Corners Over 9.5': 0.7 }), vote('a1', { 'Corners Over 9.5': 0.7 }),
  ], { dossier: okDossier() });
  assert.equal(rows[0].verdict, 'insufficient_votes');
  assert.equal(rows[0].votes.length, 1);
});

test('validateDossier: reluarea care nu mai menționează câmpul nu șterge disputa blocantă veche', () => {
  const dispute = { field: 'absences_home', ours: 'Salah apt', found: 'Salah OUT', source: 'fotmob', severity: 'blocking' };
  const vs = [
    validator('v1'), validator('v2', { sources: ALL.filter((x) => x !== 'fotmob'), checks: [dispute] }), validator('v3'),
    validator('v2'), // reluarea: acoperire completă, fără data_checks
  ];
  const d = validateDossier(['a'], vs);
  assert.equal(d.a.status, 'disputed');
  assert.match(d.a.reason, /absences_home/);
  const fixed = validateDossier(['a'], vs, { resolutions: [{ slug: 'a', field: 'absences_home', found: 'Salah OUT', resolved_value: 'OUT', source: 'club', picks_updated: true }] });
  assert.equal(fixed.a.status, 'validated');
});

test('scripts/reviewPanel: fișierele se citesc în ordine numerică (v10 după v9), nu lexicografică', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-panel-'));
  const date = '2026-12-10';
  const write = (f, x) => fs.writeFileSync(path.join(dir, f), JSON.stringify(x));
  write(`picks-${date}.json`, [{ slug: 'a', selection: 'Over 1.5', prob: 0.85, odds: 1.25 }]);
  write(`review-${date}-v1.json`, validator('v1'));
  write(`review-${date}-v2.json`, validator('v2', { sources: ALL.filter((x) => x !== 'fotmob') }));
  write(`review-${date}-v3.json`, validator('v3'));
  write(`review-${date}-v10.json`, validator('v2')); // reluarea lui v2
  const script = new URL('../scripts/reviewPanel.js', import.meta.url).pathname;
  const r = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`], { encoding: 'utf8', timeout: 10000 });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.dossier.a.status, 'validated');
  assert.equal(out.counts.validators, 3);
  assert.equal(out.counts.validator_files, 4);
});

test('probFor: pe linie întreagă nu se deduce din complement (rămâne masa de push)', () => {
  assert.equal(probFor({ 'Over 3': 0.4 }, 'Under 3'), null);
  assert.equal(probFor({ 'Corners Over 9': 0.6 }, 'Corners Under 9'), null);
  assert.equal(probFor({ 'Over 2.5': 0.6 }, 'Under 2.5'), 0.4);
});

test('probFor: dubla șansă dintr-o grilă care nu se închide (1 + X > 1) → null', () => {
  assert.equal(probFor({ 1: 0.6, X: 0.5, 2: 0.3 }, '1X'), null);
  assert.equal(probFor({ 1: 0.6, X: 0.4 }, '1X'), 1);
});

test('reconcile: cota și șansa scrise ca text se citesc ca numere', () => {
  const { rows } = reconcile([{ ...pick, prob: '0.64', odds: '1.81' }], [
    vote('a1', { 'Corners Over 9.5': 0.54 }), vote('a2', { 'Corners Over 9.5': 0.53 }), vote('a3', { 'Corners Over 9.5': 0.52 }),
  ], { dossier: okDossier() });
  assert.equal(rows[0].odds, 1.81);
  assert.equal(rows[0].our_prob, 0.64);
  assert.equal(rows[0].verdict, 'dropped', 'la 1.81 pragul e 55.2%, nu 50%');
  assert.ok(rows[0].ev !== null);
});

test('reconcile: fără șansa noastră (lipsă sau text nenumeric) → invalid_pick, nu confirmat pe voturi singure', () => {
  const votes3 = [vote('a1', { 'Corners Over 9.5': 0.9 }), vote('a2', { 'Corners Over 9.5': 0.9 }), vote('a3', { 'Corners Over 9.5': 0.9 })];
  for (const prob of [undefined, null, '64%', 'abc']) {
    const { rows } = reconcile([{ ...pick, prob }], votes3, { dossier: okDossier() });
    assert.equal(rows[0].verdict, 'invalid_pick', `prob=${prob}`);
  }
});

test('probFor: o selecție cu nume din prototip nu aruncă', () => {
  assert.equal(probFor({ 1: 0.5, X: 0.3 }, 'constructor'), null);
  assert.equal(probFor({ 1: 0.5, X: 0.3 }, 'toString'), null);
});

test('reconcile / validateDossier: liste malformate (nu array, intrări null) nu aruncă', () => {
  assert.doesNotThrow(() => reconcile([pick], [{ voter: 'a1', predictions: { slug: 'a' } }, { voter: 'a2', predictions: [null] }]));
  assert.doesNotThrow(() => validateDossier(['a'], [{ validator: 'v1', matches: 'x' }, { validator: 'v2', matches: [{ slug: 'a', data_checks: {} }] }], { resolutions: [null] }));
});

test('validateDossier: disputa purtată din reluări păstrează ultima citire, nu prima', () => {
  const V = (name, checks) => ({ validator: name, matches: [{ slug: 'a', sources_checked: [...REQUIRED_SOURCES], data_checks: checks }] });
  const blk = (found) => ({ field: 'F', ours: 'x', found, source: 's', severity: 'blocking' });
  const d = validateDossier(['a'], [V('v1', [blk('OLD')]), V('v1', [blk('NEW')]), V('v1', []), V('v2', []), V('v3', [])]);
  assert.equal(d.a.status, 'disputed');
  assert.match(d.a.reason, /v1 NEW/);
  assert.doesNotMatch(d.a.reason, /OLD/);
});

test('settleCount: linie asiatică (x.25 / x.75) → nerezolvat, nu won/lost', () => {
  assert.equal(settleCount({ official: 9, line: 8.75, side: 'Over' }).verdict, 'unresolved');
  assert.equal(settleCount({ official: 9, line: 9.25, side: 'Under' }).verdict, 'unresolved');
});

test('buildSafeSlip: când lacomul blochează plafonul, căutarea completă găsește combinația validă', () => {
  // lacomul ia a @1.5 (EV mai mare), apoi 1.5 × 1.6 = 2.4 > 2.3 → ar rămâne la 1.5
  const { slip } = buildSafeSlip([
    { slug: 'a', selection: 'Over 1.5', prob: 0.9, odds: 1.5 },
    { slug: 'b', selection: '1X', prob: 0.81, odds: 1.6 },
  ]);
  assert.ok(slip);
  assert.equal(slip.odds, 1.6);
  assert.deepEqual(slip.legs.map((l) => l.slug), ['b']);
});

test('buildSafeSlip: varianta a doua de pe același meci rămâne disponibilă în căutare', () => {
  // a @1.5 + b @1.6 = 2.4 (prea mult); b mai are Under 4.5 @1.3 → 1.95
  const { slip } = buildSafeSlip([
    { slug: 'a', selection: 'Over 1.5', prob: 0.9, odds: 1.5 },
    { slug: 'b', selection: 'Over 2.5', prob: 0.62, odds: 1.6 }, // sub 80%, nu intră
    { slug: 'b', selection: 'Under 4.5', prob: 0.82, odds: 1.25 },
    { slug: 'b', selection: '1X', prob: 0.8, odds: 1.6 },
  ]);
  assert.ok(slip);
  assert.ok(slip.odds >= 1.6 && slip.odds <= 2.3);
  assert.equal(new Set(slip.legs.map((l) => l.slug)).size, slip.legs.length);
});

test('reconcile: `picks` scris ca șir nu se sparge în litere', () => {
  const { panel_suggestions: s } = reconcile([], [
    { voter: 'a1', predictions: [{ slug: 'a', probs: { 'Over 1.5': 0.8 }, picks: 'Over 1.5' }] },
    { voter: 'a2', predictions: [{ slug: 'a', probs: { 'Over 1.5': 0.82 }, picks: 'Over 1.5' }] },
  ], { dossier: okDossier() });
  assert.deepEqual(s.map((x) => x.selection), ['Over 1.5']);
});

test('reconcile: cota cu virgulă zecimală („1,81") se citește ca 1.81', () => {
  const { rows } = reconcile([{ ...pick, odds: '1,81' }], [
    vote('a1', { 'Corners Over 9.5': 0.54 }), vote('a2', { 'Corners Over 9.5': 0.53 }), vote('a3', { 'Corners Over 9.5': 0.52 }),
  ], { dossier: okDossier() });
  assert.equal(rows[0].odds, 1.81);
  assert.equal(rows[0].verdict, 'dropped');
});

test('scripts/reviewPanel: fișier de vot fără nume → eroare; cu 2 votanți biletul sigur e provizoriu', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const date = '2026-12-10';
  const script = new URL('../scripts/reviewPanel.js', import.meta.url).pathname;
  const setup = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-panel-'));
    const write = (f, x) => fs.writeFileSync(path.join(dir, f), JSON.stringify(x));
    write(`picks-${date}.json`, [{ slug: 'a', selection: 'Over 1.5', prob: 0.9, odds: 1.7 }]);
    for (const v of ['v1', 'v2', 'v3']) write(`review-${date}-${v}.json`, validator(v));
    write(`vote-${date}-a1.json`, vote('a1', { 'Over 1.5': 0.9 }));
    write(`vote-${date}-a2.json`, vote('a2', { 'Over 1.5': 0.88 }));
    return { dir, write };
  };
  const run = (dir) => spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`], { encoding: 'utf8', timeout: 10000 });

  const a = setup();
  a.write(`vote-${date}-a3.json`, { predictions: [] });
  const bad = run(a.dir);
  fs.rmSync(a.dir, { recursive: true, force: true });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /"voter"/);

  const b = setup();
  const prov = run(b.dir);
  fs.rmSync(b.dir, { recursive: true, force: true });
  assert.equal(prov.status, 0, prov.stderr);
  const out = JSON.parse(prov.stdout);
  assert.equal(out.stage, 'awaiting_votes');
  assert.equal(out.safe_slip.slip, null);
  assert.match(out.safe_slip.reason, /provizorie/);
});

test('buildSafeSlip: alege combinația cu șansa cea mai mare în țintă, nu ordinea după EV', () => {
  const { slip } = buildSafeSlip([
    { slug: 'A', selection: 'Over 1.5', prob: 0.82, odds: 1.3 },
    { slug: 'C', selection: 'Over 1.5', prob: 0.95, odds: 1.1 },
    { slug: 'B', selection: 'Over 1.5', prob: 0.81, odds: 1.28 },
  ]);
  // A+B: 1.664, șansă 0.664 > A+C+B: 1.83, șansă 0.631
  assert.deepEqual(slip.legs.map((l) => l.slug).sort(), ['A', 'B']);
  assert.equal(slip.prob, 0.664);
});

test('buildSafeSlip: cu peste 30 de leguri eligibile, plafonul păstrează legurile cele mai sigure', () => {
  // 30 de leguri cu EV mare, dar șansă mică, plus două foarte sigure cu EV mai mic.
  const filler = Array.from({ length: 30 }, (_, i) => ({ slug: `f${i}`, selection: 'Over 1.5', prob: 0.81, odds: 1.6 }));
  const { slip } = buildSafeSlip([
    ...filler,
    { slug: 'S1', selection: 'Over 0.5', prob: 0.97, odds: 1.27 },
    { slug: 'S2', selection: 'Over 0.5', prob: 0.97, odds: 1.27 },
  ]);
  assert.deepEqual(slip.legs.map((l) => l.slug).sort(), ['S1', 'S2']);
});

test('reconcile: pick-uri null se ignoră; EV doar unde există decizie', () => {
  const p = { slug: 'a', selection: 'Over 1.5', prob: 0.85, odds: 1.25 };
  const votes = [vote('a1', { 'Over 1.5': 0.9 }), vote('a2', { 'Over 1.5': 0.9 }), vote('a3', { 'Over 1.5': 0.9 })];
  let res;
  assert.doesNotThrow(() => { res = reconcile([null, p], votes, { dossier: okDossier() }); });
  assert.equal(res.rows.length, 1);
  assert.ok(res.rows[0].ev !== null);
  const nv = reconcile([p], votes, { dossier: validateDossier(['a'], [validator('v1')]) });
  assert.equal(nv.rows[0].verdict, 'not_validated');
  assert.equal(nv.rows[0].ev, null);
  const inv = reconcile([{ ...p, prob: 'x' }], votes, { dossier: okDossier() });
  assert.equal(inv.rows[0].verdict, 'invalid_pick');
  assert.equal(inv.rows[0].ev, null);
});

test('settleCount: cifrele scrise ca text se citesc ca numere', () => {
  const r = settleCount({ official: '11', others: [{ source: 'fotmob', value: '6' }], line: '8.5', side: 'Over' });
  assert.equal(r.verdict, 'won');
  assert.equal(r.mismatches.length, 1);
});

test('scripts/reviewPanel: un votant fără meciul pick-ului nu încheie votul; intrări null nu aruncă', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const date = '2026-12-10';
  const script = new URL('../scripts/reviewPanel.js', import.meta.url).pathname;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-panel-'));
  const write = (f, x) => fs.writeFileSync(path.join(dir, f), JSON.stringify(x));
  write(`picks-${date}.json`, [{ slug: 'a', selection: 'Over 1.5', prob: 0.9, odds: 1.7 }]);
  write(`review-${date}-v1.json`, { validator: 'v1', matches: [...validator('v1').matches, null] });
  for (const v of ['v2', 'v3']) write(`review-${date}-${v}.json`, validator(v));
  write(`vote-${date}-a1.json`, vote('a1', { 'Over 1.5': 0.9 }));
  write(`vote-${date}-a2.json`, vote('a2', { 'Over 1.5': 0.88 }));
  write(`vote-${date}-a3.json`, { voter: 'a3', predictions: [] });
  const r = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`], { encoding: 'utf8', timeout: 10000 });
  write(`picks-${date}.json`, [null]);
  const bad = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`], { encoding: 'utf8', timeout: 10000 });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.dossier.a.status, 'validated');
  assert.equal(out.stage, 'awaiting_votes');
  assert.equal(out.safe_slip.slip, null);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /intrarea 0/);
});

test('validateDossier: severitate lipsă, cu majuscule sau necunoscută blochează (doar „minor" trece)', () => {
  const chk = (severity) => validator('v1', { checks: [{ field: 'absences_home', ours: 'apt', found: 'OUT', source: 'fotmob', severity }] });
  for (const sev of ['Blocking', 'BLOCKING', undefined, null, 'critical']) {
    assert.equal(validateDossier(['a'], [chk(sev), validator('v2'), validator('v3')]).a.status, 'disputed', String(sev));
  }
  assert.equal(validateDossier(['a'], [chk('Minor'), validator('v2'), validator('v3')]).a.status, 'validated');
});

test('reconcile: voturile scrise ca text („0.78", „0,78") se numără', () => {
  const { rows } = reconcile([{ slug: 'a', selection: 'Over 1.5', prob: 0.8, odds: 1.5 }], [
    vote('a1', { 'Over 1.5': '0.78' }), vote('a2', { 'Over 1.5': '0,8' }), vote('a3', { 'Over 1.5': 0.82 }),
  ], { dossier: okDossier() });
  assert.deepEqual(rows[0].votes.map((b) => b.prob), [0.78, 0.8, 0.82]);
  assert.equal(rows[0].verdict, 'confirmed');
});

test('buildSafeSlip: meciurile cu multe linii nu ocupă tot plafonul de 30', () => {
  const legs = [];
  for (const s of ['a', 'b', 'c']) for (let i = 0; i < 10; i++) legs.push({ slug: s, selection: `L${i}`, prob: 0.95, odds: 1.1 });
  for (const s of ['d', 'e']) legs.push({ slug: s, selection: 'Over 1.5', prob: 0.85, odds: 1.2 });
  const r = buildSafeSlip(legs);
  assert.ok(r.slip, r.reason);
  assert.deepEqual(new Set(r.slip.legs.map((l) => l.slug)).size, r.slip.legs.length);
  assert.ok(r.slip.odds >= 1.6 && r.slip.odds <= 2.3);
});

test('settleCount: virgula zecimală în linie se citește ca punct', () => {
  assert.equal(settleCount({ official: 11, line: '8,5', side: 'Over' }).verdict, 'won');
});

test('validateDossier: rezolvarea acoperă doar valoarea contestată, nu tot câmpul', () => {
  const vs = [
    validator('v1', { checks: [{ field: 'absences_home', ours: '-', found: 'Van Dijk OUT', source: 'fotmob', severity: 'blocking' }] }),
    validator('v2'), validator('v3'),
  ];
  const d = validateDossier(['a'], vs, { resolutions: [{ slug: 'a', field: 'absences_home', found: 'Salah OUT', resolved_value: 'OUT' }] });
  assert.equal(d.a.status, 'disputed');
});

test('validateDossier: disputa fără câmp rămâne blocantă și cere reluarea validatorului', () => {
  const d = validateDossier(['a'], [validator('v1', { checks: [{ found: 'amânat', severity: 'blocking' }] }), validator('v2'), validator('v3')]);
  assert.equal(d.a.status, 'disputed');
  assert.match(d.a.reason, /fără câmp/);
});

test('reconcile: implicit cere 3 voturi utilizabile — două nu confirmă', () => {
  const { rows } = reconcile([pick], [
    vote('a1', { 'Corners Over 9.5': 0.7 }), vote('a2', { 'Corners Over 9.5': 0.7 }), vote('a3', { 'Over 2.5': 78 }),
  ], { dossier: okDossier() });
  assert.equal(rows[0].verdict, 'insufficient_votes');
});

test('parseNum: doar numere și text zecimal; true, liste și hex nu devin numere', () => {
  assert.equal(parseNum(1.81), 1.81);
  assert.equal(parseNum(' 1,81 '), 1.81);
  assert.ok(Number.isNaN(parseNum(true)));
  assert.ok(Number.isNaN(parseNum([1.8])));
  assert.ok(Number.isNaN(parseNum('0x1')));
  assert.ok(Number.isNaN(parseNum('')));
  assert.equal(asFraction(true), null);
  assert.equal(asFraction('0x1'), null);
});

test('reconcile: prob: true nu devine certitudine — invalid_pick', () => {
  const { rows } = reconcile([{ ...pick, prob: true }], [
    vote('a1', { 'Corners Over 9.5': 0.7 }), vote('a2', { 'Corners Over 9.5': 0.7 }), vote('a3', { 'Corners Over 9.5': 0.7 }),
  ], { dossier: okDossier() });
  assert.equal(rows[0].verdict, 'invalid_pick');
  assert.equal(rows[0].final_prob, null);
});

test('reconcile: pe un meci nevalidat nu se raportează șansă finală', () => {
  const dossier = validateDossier(['a'], [validator('v1')]);
  const { rows } = reconcile([pick], [
    vote('a1', { 'Corners Over 9.5': 0.7 }), vote('a2', { 'Corners Over 9.5': 0.7 }), vote('a3', { 'Corners Over 9.5': 0.7 }),
  ], { dossier });
  assert.equal(rows[0].verdict, 'not_validated');
  assert.equal(rows[0].final_prob, null);
});

test('validateDossier: disputa fără câmp nu se închide cu o rezolvare fără câmp', () => {
  const d = validateDossier(['a'], [validator('v1', { checks: [{ found: 'amânat', severity: 'blocking' }] }), validator('v2'), validator('v3')],
    { resolutions: [{ slug: 'a', found: 'amânat', resolved_value: 'se joacă' }] });
  assert.equal(d.a.status, 'disputed');
});

test('buildSafeSlip: cota scrisă ca text se citește ca număr', () => {
  const r = buildSafeSlip([
    { slug: 'a', prob: 0.9, odds: '1,3' }, { slug: 'b', prob: 0.9, odds: '1.3' },
  ]);
  assert.ok(r.slip);
  assert.equal(r.slip.legs.length, 2);
});

test('validateDossier: rezolvarea care dă dreptate validatorului cere recalcularea pick-ului', () => {
  const vs = [
    validator('v1', { checks: [{ field: 'absences_home', ours: 'Salah apt', found: 'Salah OUT', source: 'fotmob', severity: 'blocking' }] }),
    validator('v2'), validator('v3'),
  ];
  const res = { slug: 'a', field: 'absences_home', found: 'Salah OUT', resolved_value: 'Salah OUT', source: 'club' };
  const d = validateDossier(['a'], vs, { resolutions: [res] });
  assert.equal(d.a.status, 'stale_pick');
  assert.match(d.a.reason, /recalculează/);
  const { rows } = reconcile([pick], [
    vote('a1', { 'Corners Over 9.5': 0.7 }), vote('a2', { 'Corners Over 9.5': 0.7 }), vote('a3', { 'Corners Over 9.5': 0.7 }),
  ], { dossier: d });
  assert.equal(rows[0].verdict, 'not_validated');
  assert.equal(validateDossier(['a'], vs, { resolutions: [{ ...res, picks_updated: true }] }).a.status, 'validated');
});

test('validateDossier: rezolvarea care confirmă datele noastre validează direct', () => {
  const vs = [
    validator('v1', { checks: [{ field: 'corners_home', ours: 6, found: 4, source: 'fotmob', severity: 'blocking' }] }),
    validator('v2'), validator('v3'),
  ];
  const d = validateDossier(['a'], vs, { resolutions: [{ slug: 'a', field: 'corners_home', found: 4, resolved_value: 6, source: 'predictcamp_stats' }] });
  assert.equal(d.a.status, 'validated');
});

test('validateDossier: 4 și „4" sunt aceeași citire — rezolvarea găsește disputa, ours egal nu dă stale_pick', () => {
  const vs = [
    validator('v1', { checks: [{ field: 'corners_home', ours: 6, found: 4, source: 'fotmob', severity: 'blocking' }] }),
    validator('v2'), validator('v3'),
  ];
  const d = validateDossier(['a'], vs, { resolutions: [{ slug: 'a', field: 'corners_home', found: '4', resolved_value: '6', source: 'predictcamp_stats' }] });
  assert.equal(d.a.status, 'validated');
});

test('validateDossier: pe aceeași dispută câștigă ultima rezolvare (picks_updated adăugat ulterior)', () => {
  const vs = [
    validator('v1', { checks: [{ field: 'absences_home', ours: 'Salah apt', found: 'Salah OUT', source: 'fotmob', severity: 'blocking' }] }),
    validator('v2'), validator('v3'),
  ];
  const res = { slug: 'a', field: 'absences_home', found: 'Salah OUT', resolved_value: 'Salah OUT', source: 'club' };
  assert.equal(validateDossier(['a'], vs, { resolutions: [res] }).a.status, 'stale_pick');
  assert.equal(validateDossier(['a'], vs, { resolutions: [res, { ...res, picks_updated: true }] }).a.status, 'validated');
});

test('reconcile: o cotă ≤ 1 se tratează ca lipsă, nu ca prag de 50% cu EV −100%', () => {
  const p = { slug: 'a', selection: 'Over 1.5', prob: 0.85, odds: 0 };
  const votes = [vote('a1', { 'Over 1.5': 0.9 }), vote('a2', { 'Over 1.5': 0.9 }), vote('a3', { 'Over 1.5': 0.9 })];
  const { rows } = reconcile([p], votes, { dossier: okDossier() });
  assert.equal(rows[0].odds, null);
  assert.equal(rows[0].ev, null);
});

test('scripts/reviewPanel: un pick pe meci disputat sau fără vot pe linie ține decizia provizorie', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const date = '2026-12-10';
  const script = new URL('../scripts/reviewPanel.js', import.meta.url).pathname;
  const run = (setup) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-panel-'));
    const write = (f, x) => fs.writeFileSync(path.join(dir, f), JSON.stringify(x));
    setup(write);
    const r = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`], { encoding: 'utf8', timeout: 10000 });
    fs.rmSync(dir, { recursive: true, force: true });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const both = (sl) => ({ slug: sl, sources_checked: ALL, data_checks: [] });
  const disputed = run((write) => {
    write(`picks-${date}.json`, [{ slug: 'a', selection: 'Over 1.5', prob: 0.9, odds: 1.3 }, { slug: 'b', selection: 'Over 1.5', prob: 0.9, odds: 1.3 }]);
    write(`review-${date}-v1.json`, { validator: 'v1', matches: [both('a'), { ...both('b'), data_checks: [{ field: 'x', ours: 1, found: 2, source: 'fotmob', severity: 'blocking' }] }] });
    for (const v of ['v2', 'v3']) write(`review-${date}-${v}.json`, { validator: v, matches: [both('a'), both('b')] });
    for (const a of ['a1', 'a2', 'a3']) write(`vote-${date}-${a}.json`, { voter: a, predictions: [{ slug: 'a', probs: { 'Over 1.5': 0.9 } }, { slug: 'b', probs: { 'Over 1.5': 0.9 } }] });
  });
  assert.equal(disputed.stage, 'awaiting_validation');
  assert.equal(disputed.safe_slip.slip, null);
  const noLine = run((write) => {
    write(`picks-${date}.json`, [{ slug: 'a', selection: 'Under 4.5', prob: 0.9, odds: 1.3 }]);
    for (const v of ['v1', 'v2', 'v3']) write(`review-${date}-${v}.json`, { validator: v, matches: [both('a')] });
    for (const a of ['a1', 'a2', 'a3']) write(`vote-${date}-${a}.json`, { voter: a, predictions: [{ slug: 'a', probs: { 'Over 1.5': 0.9 } }] });
  });
  assert.equal(noLine.decision.rows[0].verdict, 'insufficient_votes');
  assert.equal(noLine.stage, 'awaiting_votes');
});

test('reconcile: pick fără selecție → invalid_pick, nu insufficient_votes', () => {
  const votes = ['a1', 'a2', 'a3'].map((a) => vote(a, { 'Over 1.5': 0.9 }));
  const { rows } = reconcile([{ slug: 'a', prob: 0.9, odds: 1.3 }], votes, { dossier: okDossier() });
  assert.equal(rows[0].verdict, 'invalid_pick');
  assert.match(rows[0].reason, /selecția lipsește/);
});

test('validateDossier: aceeași dispută de la doi validatori apare o singură dată în motivul stale_pick', () => {
  const chk = [{ field: 'corners', ours: 4, found: 6, source: 'fotmob', severity: 'blocking' }];
  const d = validateDossier(['a'], [validator('v1', { checks: chk }), validator('v2', { checks: chk }), validator('v3')], {
    resolutions: [{ slug: 'a', field: 'corners', found: 6, resolved_value: 6, source: 'predictcamp' }],
  });
  assert.equal(d.a.status, 'stale_pick');
  assert.equal(d.a.reason.match(/corners:/g).length, 1);
});

test('scripts/reviewPanel: pick fără selecție → eroare; invalid_pick ține stadiul pe awaiting_picks', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const date = '2026-12-10';
  const script = new URL('../scripts/reviewPanel.js', import.meta.url).pathname;
  const run = (picks) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-panel-'));
    const write = (f, x) => fs.writeFileSync(path.join(dir, f), JSON.stringify(x));
    write(`picks-${date}.json`, picks);
    for (const v of ['v1', 'v2', 'v3']) write(`review-${date}-${v}.json`, validator(v));
    for (const a of ['a1', 'a2', 'a3']) write(`vote-${date}-${a}.json`, vote(a, { 'Over 1.5': 0.9 }));
    const r = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`], { encoding: 'utf8', timeout: 10000 });
    fs.rmSync(dir, { recursive: true, force: true });
    return r;
  };
  const noSel = run([{ slug: 'a', prob: 0.9, odds: 1.3 }]);
  assert.equal(noSel.status, 1);
  assert.match(noSel.stderr, /selection/);
  const inv = run([{ slug: 'a', selection: 'Over 1.5', prob: 'x', odds: 1.3 }]);
  assert.equal(inv.status, 0, inv.stderr);
  const out = JSON.parse(inv.stdout);
  assert.equal(out.stage, 'awaiting_picks');
  assert.equal(out.safe_slip.slip, null);
});

test('coverageGaps: sources_checked care nu e listă (obiect, număr, șir) = nimic verificat, fără TypeError', () => {
  for (const bad of [{ scores24: true }, 5, 'scores24', null]) {
    assert.deepEqual(coverageGaps(bad), ALL, JSON.stringify(bad));
  }
  const d = validateDossier(['a'], [
    { validator: 'v1', matches: [{ slug: 'a', sources_checked: { scores24: true } }] }, validator('v2'), validator('v3'),
  ]);
  assert.equal(d.a.status, 'incomplete');
});

test('reconcile: o cotă scrisă greșit („@1.33") → invalid_pick, nu confirmat pe pragul de 50%', () => {
  const votes = [vote('a1', { 'Over 1.5': 0.9 }), vote('a2', { 'Over 1.5': 0.9 }), vote('a3', { 'Over 1.5': 0.9 })];
  for (const odds of ['@1.33', true, [1.3]]) {
    const { rows } = reconcile([{ slug: 'a', selection: 'Over 1.5', prob: 0.9, odds }], votes, { dossier: okDossier() });
    assert.equal(rows[0].verdict, 'invalid_pick', JSON.stringify(odds));
    assert.match(rows[0].reason, /cota nu e număr/);
  }
  // Lipsa cotei (sau 0 pus în loc de „lipsește") rămâne „fără cotă", nu invalid.
  for (const odds of [undefined, null, '', 0]) {
    const { rows } = reconcile([{ slug: 'a', selection: 'Over 1.5', prob: 0.9, odds }], votes, { dossier: okDossier() });
    assert.equal(rows[0].verdict, 'confirmed', JSON.stringify(odds));
  }
});

test('settleCount: o statistică oficială care nu e numărătoare (8.5, −1) → nerezolvat', () => {
  assert.equal(settleCount({ official: 8.5, line: 8.5, side: 'Over' }).verdict, 'unresolved');
  assert.equal(settleCount({ official: -1, line: 0.5, side: 'Under' }).verdict, 'unresolved');
  assert.equal(settleCount({ official: '11', line: '8.5', side: 'Over' }).verdict, 'won');
});

test('scripts/reviewPanel: fără picks-<data>.json sau cu pick invalid înainte de vot → awaiting_picks, nu decided / awaiting_votes', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const date = '2026-12-10';
  const script = new URL('../scripts/reviewPanel.js', import.meta.url).pathname;
  const run = ({ picks, votes = true }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-panel-'));
    const write = (f, x) => fs.writeFileSync(path.join(dir, f), JSON.stringify(x));
    if (picks) write(`picks-${date}.json`, picks);
    for (const v of ['v1', 'v2', 'v3']) write(`review-${date}-${v}.json`, validator(v));
    if (votes) for (const a of ['a1', 'a2', 'a3']) write(`vote-${date}-${a}.json`, vote(a, { 'Over 1.5': 0.9 }));
    const r = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`], { encoding: 'utf8', timeout: 10000 });
    fs.rmSync(dir, { recursive: true, force: true });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  assert.equal(run({}).stage, 'awaiting_picks');
  const early = run({ picks: [{ slug: 'a', selection: 'Over 1.5', prob: 64, odds: 1.3 }], votes: false });
  assert.equal(early.stage, 'awaiting_picks');
  assert.deepEqual(early.decision.rows, [], 'fără voturi, decizia rămâne goală');
  assert.equal(run({ picks: [{ slug: 'a', selection: 'Over 1.5', prob: 0.9, odds: 1.3 }] }).stage, 'decided');
});

test('validateDossier: o rezolvare fără resolved_value nu închide disputa', () => {
  const vs = [
    validator('v1', { checks: [{ field: 'corners_home', ours: 6, found: 4, source: 'fotmob', severity: 'blocking' }] }),
    validator('v2'), validator('v3'),
  ];
  const d = validateDossier(['a'], vs, { resolutions: [{ slug: 'a', field: 'corners_home', found: 4, note: 'ale noastre corecte' }] });
  assert.equal(d.a.status, 'disputed');
});

test('validateDossier: o dispută fără câmp se închide la reluarea validatorului, nu rămâne moștenită', () => {
  const first = validator('v1', { checks: [{ ours: 6, found: 4, source: 'fotmob', severity: 'blocking' }] });
  const rerun = validator('v1', { checks: [{ field: 'corners_home', ours: 6, found: 4, source: 'fotmob', severity: 'blocking' }] });
  const res = { slug: 'a', field: 'corners_home', found: 4, resolved_value: 6, source: 'predictcamp_stats' };
  assert.equal(validateDossier(['a'], [first, validator('v2'), validator('v3')]).a.status, 'disputed');
  assert.equal(validateDossier(['a'], [first, validator('v2'), validator('v3'), rerun], { resolutions: [res] }).a.status, 'validated');
  assert.equal(validateDossier(['a'], [first, validator('v2'), validator('v3'), validator('v1')]).a.status, 'validated');
});

test('validateDossier: un check „blocking" care găsește valoarea noastră nu e dispută', () => {
  const vs = [
    validator('v1', { checks: [{ field: 'corners_home', ours: 6, found: '6', source: 'predictcamp', severity: 'blocking' }] }),
    validator('v2'), validator('v3'),
  ];
  assert.equal(validateDossier(['a'], vs).a.status, 'validated');
  // fără `ours` nu se poate spune că e acord: rămâne dispută
  const noOurs = [validator('v1', { checks: [{ field: 'status', found: 'postponed', source: 'fotmob', severity: 'blocking' }] }), validator('v2'), validator('v3')];
  assert.equal(validateDossier(['a'], noOurs).a.status, 'disputed');
});

test('reconcile: o cotă scrisă între 0 și 1 (sau 1) → invalid_pick; doar 0 înseamnă fără cotă', () => {
  const votes = [vote('a1', { 'Over 1.5': 0.9 }), vote('a2', { 'Over 1.5': 0.9 }), vote('a3', { 'Over 1.5': 0.9 })];
  for (const odds of [0.81, 1, '1', -1.5]) {
    const { rows } = reconcile([{ slug: 'a', selection: 'Over 1.5', prob: 0.85, odds }], votes, { dossier: okDossier() });
    assert.equal(rows[0].verdict, 'invalid_pick', `odds=${odds}`);
  }
  const { rows } = reconcile([{ slug: 'a', selection: 'Over 1.5', prob: 0.85, odds: 0 }], votes, { dossier: okDossier() });
  assert.equal(rows[0].verdict, 'confirmed');
});

test('probFor: o grilă în procente e ignorată întreagă — un „1" din ea nu devine certitudine', () => {
  assert.equal(probFor({ 'Over 1.5': 78, 'Over 4.5': 1 }, 'Over 4.5'), null);
  assert.equal(probFor({ 'Over 1.5': 78, 'Over 4.5': 1 }, 'Under 4.5'), null);
  assert.equal(probFor({ 'Over 1.5': 0.78, 'Over 4.5': 0.1 }, 'Under 4.5'), 0.9);
});

test('scripts/reviewPanel: listă de pick-uri goală → awaiting_picks; pick-ul invalid e numit înainte de vot', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const date = '2026-12-10';
  const script = new URL('../scripts/reviewPanel.js', import.meta.url).pathname;
  const run = ({ picks, votes = true }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-panel-'));
    const write = (f, x) => fs.writeFileSync(path.join(dir, f), JSON.stringify(x));
    write(`picks-${date}.json`, picks);
    for (const v of ['v1', 'v2', 'v3']) write(`review-${date}-${v}.json`, validator(v));
    if (votes) for (const a of ['a1', 'a2', 'a3']) write(`vote-${date}-${a}.json`, vote(a, { 'Over 1.5': 0.9 }));
    const r = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`], { encoding: 'utf8', timeout: 10000 });
    fs.rmSync(dir, { recursive: true, force: true });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  assert.equal(run({ picks: [] }).stage, 'awaiting_picks');
  const early = run({ picks: [{ slug: 'a', selection: 'Over 1.5', prob: 64, odds: 1.3 }], votes: false });
  assert.equal(early.stage, 'awaiting_picks');
  assert.equal(early.invalid_picks.length, 1);
  assert.equal(early.invalid_picks[0].slug, 'a');
});
