import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateDossier, reconcile, buildSafeBuilders, probFor, median, asFraction, parseNum, coverageGaps, settleCount, REQUIRED_SOURCES,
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
  const r = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, '--no-pipeline'], { encoding: 'utf8', timeout: 10000 });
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
  const run = (dir) => spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, '--no-pipeline'], { encoding: 'utf8', timeout: 10000 });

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
  assert.equal(out.safe_builders.builders.length, 0);
  assert.match(out.safe_builders.reason, /provizorie/);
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
  const r = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, '--no-pipeline'], { encoding: 'utf8', timeout: 10000 });
  write(`picks-${date}.json`, [null]);
  const bad = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, '--no-pipeline'], { encoding: 'utf8', timeout: 10000 });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.dossier.a.status, 'validated');
  assert.equal(out.stage, 'awaiting_votes');
  assert.equal(out.safe_builders.builders.length, 0);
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
    const r = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, '--no-pipeline'], { encoding: 'utf8', timeout: 10000 });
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
  assert.equal(disputed.safe_builders.builders.length, 0);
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
    const r = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, '--no-pipeline'], { encoding: 'utf8', timeout: 10000 });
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
  assert.equal(out.safe_builders.builders.length, 0);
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
    const r = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, '--no-pipeline'], { encoding: 'utf8', timeout: 10000 });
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
    const r = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, '--no-pipeline'], { encoding: 'utf8', timeout: 10000 });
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

const sleg = (slug, prob, odds) => ({ slug, selection: 'Over 1.5', prob, odds, label: slug });

test('buildSafeBuilders: un leg sigur la 1.20 nu se exclude pentru marjă; marja se arată ca notă', () => {
  // 0.82 × 1.20 = 0.984 pe leg: sub zero, dar sigur → intră, cu notă
  const { builders } = buildSafeBuilders([sleg('a', 0.82, 1.2), sleg('b', 0.83, 1.2), sleg('c', 0.84, 1.2)]);
  assert.equal(builders.length, 1);
  assert.equal(builders[0].legs.length, 3);
  assert.equal(builders[0].odds, 1.73);
  assert.ok(builders[0].ev_pct < 0);
  assert.match(builders[0].margin_note, /marja casei/);
  // și pe fiecare leg sub preț (a: 0.984, b: 0.996); c (1.008) e pe plus, fără notă
  assert.deepEqual(builders[0].legs.filter((l) => /marja casei: EV -\d/.test(l.margin_note ?? '')).map((l) => l.slug).sort(), ['a', 'b']);
});

test('buildSafeBuilders: nota de marjă pe leg rămâne chiar când builderul iese pe plus', () => {
  // 0.95 × 1.2 = 1.14 (plus), 0.82 × 1.2 = 0.984 (minus) → builder pe plus, leg-ul b tot cu notă
  const { builders } = buildSafeBuilders([sleg('a', 0.95, 1.2), sleg('b', 0.82, 1.2)]);
  assert.ok(builders[0].ev_pct > 0);
  assert.equal(builders[0].margin_note, null);
  const b = builders[0].legs.find((l) => l.slug === 'b');
  assert.match(b.margin_note, /marja casei/);
  assert.equal(builders[0].legs.find((l) => l.slug === 'a').margin_note, null);
});

test('buildSafeBuilders: biletul din 9 dec — legurile ≥ 80% intră toate, oricât de mică e cota', () => {
  const { builders, leftover } = buildSafeBuilders([
    sleg('kolos', 0.78, 1.33), sleg('slovan', 0.87, 1.21), sleg('lask', 0.88, 1.15), sleg('psv', 0.89, 1.15),
  ]);
  assert.deepEqual(builders.flatMap((b) => b.legs.map((l) => l.slug)).sort(), ['lask', 'psv', 'slovan']);
  assert.equal(leftover.length, 0);
});

test('buildSafeBuilders: împarte în 2–3 leguri, fără un leg rămas singur', () => {
  const legs = (n) => Array.from({ length: n }, (_, k) => sleg(`m${k}`, 0.95 - k * 0.01, 1.2));
  const sizes = (n) => buildSafeBuilders(legs(n)).builders.map((b) => b.legs.length);
  assert.deepEqual(sizes(2), [2]);
  assert.deepEqual(sizes(3), [3]);
  assert.deepEqual(sizes(4), [2, 2]);
  assert.deepEqual(sizes(5), [3, 2]);
  assert.deepEqual(sizes(7), [3, 2, 2]);
  assert.equal(buildSafeBuilders(legs(1)).builders.length, 0);
});

test('buildSafeBuilders: cele mai sigure leguri în primul builder, un singur leg per meci', () => {
  const { builders } = buildSafeBuilders([
    sleg('a', 0.85, 1.2), { ...sleg('a', 0.93, 1.1), selection: 'Under 4.5' }, sleg('b', 0.9, 1.15), sleg('c', 0.81, 1.25),
  ]);
  const b1 = builders[0].legs;
  assert.equal(new Set(b1.map((l) => l.slug)).size, b1.length);
  assert.equal(b1[0].selection, 'Under 4.5');
  assert.equal(b1[0].prob, 0.93);
});

test('scripts/reviewPanel: un vot dat înainte de ultima rezolvare nu se numără', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const script = fileURLToPath(new URL('../scripts/reviewPanel.js', import.meta.url));
  const date = '2026-12-09';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-panel-'));
  const write = (f, x) => fs.writeFileSync(path.join(dir, f), JSON.stringify(x));
  write(`picks-${date}.json`, [{ slug: 'a', selection: 'Over 1.5', prob: 0.9, odds: 1.2 }]);
  for (const v of ['v1', 'v2', 'v3']) write(`review-${date}-${v}.json`, validator(v));
  for (const a of ['a1', 'a2', 'a3']) write(`vote-${date}-${a}.json`, vote(a, { 'Over 1.5': 0.9 }));
  const old = new Date(Date.now() - 60000);
  for (const a of ['a1', 'a2', 'a3']) fs.utimesSync(path.join(dir, `vote-${date}-${a}.json`), old, old);
  write(`review-${date}-resolutions.json`, []);
  const r = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, '--no-pipeline'], { encoding: 'utf8', timeout: 10000 });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.stage, 'awaiting_votes');
  assert.equal(out.stale_votes.length, 3);
});

test('scripts/reviewPanel: decizia finală are secțiunea de valoare și builderele sigure', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const script = fileURLToPath(new URL('../scripts/reviewPanel.js', import.meta.url));
  const date = '2026-12-09';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-panel-'));
  const write = (f, x) => fs.writeFileSync(path.join(dir, f), JSON.stringify(x));
  const slugs = ['a', 'b', 'c', 'd'];
  write(`picks-${date}.json`, [
    { slug: 'a', selection: 'Corners Over 9.5', prob: 0.64, odds: 1.82, label: 'A cornere' },
    // 85% la cota 1.14 (prag 87.7%): EV negativ, „dropped" la valoare, dar sigur → intră în builder
    { slug: 'd', selection: '1', prob: 0.85, odds: 1.14, label: 'D gazda' },
    { slug: 'b', selection: 'Over 1.5', prob: 0.88, odds: 1.15, label: 'B Peste 1.5' },
    { slug: 'c', selection: 'Under 4.5', prob: 0.87, odds: 1.21, label: 'C Sub 4.5' },
  ]);
  for (const v of ['v1', 'v2', 'v3']) {
    write(`review-${date}-${v}.json`, { validator: v, matches: slugs.map((slug) => ({ slug, sources_checked: ALL, data_checks: [] })) });
  }
  const probs = { 'Corners Over 9.5': 0.63, 'Over 1.5': 0.9, 'Over 4.5': 0.1, '1': 0.85, X: 0.1, '2': 0.05 };
  for (const a of ['a1', 'a2', 'a3']) write(`vote-${date}-${a}.json`, { voter: a, predictions: slugs.map((slug) => ({ slug, probs })) });
  const detail = path.join(dir, 'detail.json');
  fs.writeFileSync(detail, JSON.stringify({ matches: { a: { granular_source: 'predictcamp' }, b: { granular_source: 'predictcamp' }, c: { granular_source: 'scores24' }, d: { granular_source: 'none' } } }));
  const r = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, `--detail=${detail}`, '--no-pipeline'], { encoding: 'utf8', timeout: 10000 });
  // Fără --detail: legurile pe goluri (b, c) nu intră nici în buildere, nici la valoare; colțurile (a) da.
  const r0 = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, '--no-pipeline'], { encoding: 'utf8', timeout: 10000 });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r0.status, 0, r0.stderr);
  const out0 = JSON.parse(r0.stdout);
  // fără --detail: doar legul 1X2 sigur (d) — singur nu face builder
  assert.equal(out0.safe_builders.builders.length, 0);
  assert.ok(out0.safe_builders.leftover.some((l) => l.slug === 'd'));
  assert.deepEqual(out0.granular_gate.goals_unchecked.map((l) => l.slug).sort(), ['b', 'c']);
  assert.ok(out0.value_bets.every((v) => v.slug === 'a'));
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.stage, 'decided');
  const evs = out.value_bets.map((v) => v.ev_pct);
  assert.deepEqual(evs, [...evs].sort((x, y) => y - x), 'valoarea e ordonată după EV');
  assert.ok(out.value_bets.some((v) => v.slug === 'a'));
  assert.equal(out.decision.rows.find((r) => r.slug === 'd').verdict !== 'confirmed', true);
  assert.ok(!out.value_bets.some((v) => v.slug === 'd'), 'EV negativ: nu e valoare');
  const inBuilders = out.safe_builders.builders.flatMap((b) => b.legs.map((l) => l.slug)).sort();
  assert.deepEqual(inBuilders, ['b', 'c', 'd'], 'sigurele nu se exclud pentru marjă');
});

test('granularGate: legurile pe goluri fără granular utilizabil nu intră în buildere', async () => {
  const { granularGate, isGoalsSelection } = await import('../src/bot/reviewPanel.js');
  assert.ok(isGoalsSelection('Over 1.5') && isGoalsSelection('BTTS Yes') && isGoalsSelection('Home Under 2.5'));
  assert.ok(!isGoalsSelection('1') && !isGoalsSelection('1X'));
  assert.ok(isGoalsSelection('O2.5') && isGoalsSelection('U 3.5'));
  assert.ok(!isGoalsSelection('Corners Over 9.5') && !isGoalsSelection('Cards Over 3.5'));
  assert.ok(isGoalsSelection('Over2.5') && isGoalsSelection('Ambele marchează') && isGoalsSelection('Both teams to score'));
  const legs = [
    { slug: 'a', selection: '1', prob: 0.85, odds: 1.2 },
    { slug: 'b', selection: 'Over 1.5', prob: 0.86, odds: 1.2 },
    { slug: 'c', selection: 'Over 0.5', prob: 0.95, odds: 1.05 },
    { slug: 'd', selection: 'Under 4.5', prob: 0.9, odds: 1.1 },
    { slug: 'e', selection: 'BTTS No', prob: 0.82, odds: 1.25 },
  ];
  const detail = { matches: { a: { granular_source: 'none' }, b: { granular_source: 'predictcamp' },
    c: { granular_source: 'scores24' }, d: { granular_source: 'predictcamp_one_sided' } } };
  const g = granularGate(legs, detail);
  assert.deepEqual(g.kept.map((l) => l.slug), ['a', 'b', 'c']);   // 1X2 nu cere granular
  assert.deepEqual(g.dropped.map((l) => l.slug), ['d', 'e']);
  assert.match(g.dropped[1].reason, /lipsește din matchDetail/);
  assert.equal(granularGate(legs, null).unchecked, true);
});

test('scripts/reviewPanel: leg sigur cu EV negativ intră doar cu majoritatea votanților ≥ 80%; --detail gol oprește', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const script = fileURLToPath(new URL('../scripts/reviewPanel.js', import.meta.url));
  const date = '2026-12-11';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-panel-'));
  const write = (f, x) => fs.writeFileSync(path.join(dir, f), JSON.stringify(x));
  const slugs = ['p', 'q', 'r'];
  write(`picks-${date}.json`, [
    { slug: 'p', selection: '1', prob: 0.97, odds: 1.2, label: 'P' },   // un singur votant mare
    { slug: 'q', selection: '1', prob: 0.86, odds: 1.14, label: 'Q' },  // toți 85%: intră
    { slug: 'r', selection: '1', prob: 0.86, odds: 1.14, label: 'R' },
  ]);
  for (const v of ['v1', 'v2', 'v3']) {
    write(`review-${date}-${v}.json`, { validator: v, matches: slugs.map((slug) => ({ slug, sources_checked: ALL, data_checks: [] })) });
  }
  const pp = [0.95, 0.65, 0.65];
  ['a1', 'a2', 'a3'].forEach((a, i) => write(`vote-${date}-${a}.json`, { voter: a, predictions: [
    { slug: 'p', probs: { '1': pp[i], X: 0.2, '2': 0.1 } },
    { slug: 'q', probs: { '1': 0.85, X: 0.1, '2': 0.05 } },
    { slug: 'r', probs: { '1': 0.85, X: 0.1, '2': 0.05 } },
  ] }));
  const r = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, '--no-pipeline'], { encoding: 'utf8', timeout: 10000 });
  const bad = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, '--detail=', '--no-pipeline'], { encoding: 'utf8', timeout: 10000 });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  const legs = out.safe_builders.builders.flatMap((b) => b.legs.map((l) => l.slug));
  assert.ok(!legs.includes('p'), 'P: 2 din 3 votanți la 65%');
  assert.deepEqual(legs.sort(), ['q', 'r']);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--detail cere cel puțin un fișier/);
});

test('scripts/reviewPanel: un leg „confirmed" fără majoritatea votanților ≥ 80% nu intră în builder', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const script = fileURLToPath(new URL('../scripts/reviewPanel.js', import.meta.url));
  const date = '2026-12-10';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-panel-'));
  const write = (f, x) => fs.writeFileSync(path.join(dir, f), JSON.stringify(x));
  const slugs = ['din', 'e', 'f'];
  write(`picks-${date}.json`, [
    // Dinamo: noi 90%, votanții 78/79/95 → mediana 85%, confirmed, dar doar 1 din 3 votanți ≥ 80%
    { slug: 'din', selection: '1', prob: 0.9, odds: 1.3, label: 'Dinamo' },
    { slug: 'e', selection: '1', prob: 0.88, odds: 1.2, label: 'E' },
    { slug: 'f', selection: '1', prob: 0.88, odds: 1.2, label: 'F' },
  ]);
  for (const v of ['v1', 'v2', 'v3']) {
    write(`review-${date}-${v}.json`, { validator: v, matches: slugs.map((slug) => ({ slug, sources_checked: ALL, data_checks: [] })) });
  }
  const dinP = { a1: 0.78, a2: 0.79, a3: 0.95 };
  for (const a of ['a1', 'a2', 'a3']) {
    write(`vote-${date}-${a}.json`, { voter: a, predictions: slugs.map((slug) => {
      const p1 = slug === 'din' ? dinP[a] : 0.88;
      return { slug, probs: { '1': p1, X: (1 - p1) / 2, '2': (1 - p1) / 2 } };
    }) });
  }
  const r = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, '--no-pipeline'], { encoding: 'utf8', timeout: 10000 });
  const missing = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${path.join(dir, 'nu-exista')}`, '--no-pipeline'], { encoding: 'utf8', timeout: 10000 });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.stage, 'decided');
  assert.equal(out.decision.rows.find((x) => x.slug === 'din').verdict, 'confirmed');
  const inBuilders = out.safe_builders.builders.flatMap((b) => b.legs.map((l) => l.slug)).sort();
  assert.deepEqual(inBuilders, ['e', 'f']);
  assert.equal(missing.status, 2, 'un --dir inexistent e eroare, nu „awaiting_validators"');
});

test('scripts/reviewPanel --cross: 1X2 pe echipa cu rezervele iese din valoare și buildere; golurile rămân', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const script = fileURLToPath(new URL('../scripts/reviewPanel.js', import.meta.url));
  const date = '2026-12-11';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-panel-'));
  const write = (f, x) => fs.writeFileSync(path.join(dir, f), JSON.stringify(x));
  const slugs = ['bou', 'e', 'f'];
  write(`picks-${date}.json`, [
    { slug: 'bou', selection: '1', prob: 0.9, odds: 1.3, label: 'Bournemouth' },
    { slug: 'bou', selection: '1X', prob: 0.95, odds: 1.08, label: 'Bournemouth 1X' },
    { slug: 'e', selection: '1', prob: 0.88, odds: 1.2, label: 'E' },
    { slug: 'f', selection: '1', prob: 0.88, odds: 1.2, label: 'F' },
  ]);
  for (const v of ['v1', 'v2', 'v3']) {
    write(`review-${date}-${v}.json`, { validator: v, matches: slugs.map((slug) => ({ slug, sources_checked: ALL, data_checks: [] })) });
  }
  for (const a of ['a1', 'a2', 'a3']) {
    write(`vote-${date}-${a}.json`, { voter: a, predictions: slugs.map((slug) => ({ slug, probs: { '1': 0.9, X: 0.06, '2': 0.04, '1X': 0.96 } })) });
  }
  const cross = path.join(dir, 'cross.json');
  fs.writeFileSync(cross, JSON.stringify({ external_excluded: [{ slug: 'bou', side: 'home', reason: 'rotation' }], unverified: ['f'] }));
  const r = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, `--cross=${cross}`, '--no-pipeline'], { encoding: 'utf8', timeout: 10000 });
  const md = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, '--markdown', '--no-pipeline'], { encoding: 'utf8', timeout: 10000 });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.cross_excluded.filter((x) => x.reason === 'rotation').map((x) => x.selection).sort(), ['1', '1X']);
  // meciul rămas neverificat în crossCheck nu intră nici el
  assert.ok(out.cross_excluded.some((x) => x.slug === 'f' && x.reason === 'unverified'));
  assert.ok(!out.safe_builders.builders.flatMap((b) => b.legs).some((l) => l.slug === 'f'));
  assert.ok(!out.value_bets.some((v) => v.slug === 'bou'));
  assert.ok(!out.safe_builders.builders.flatMap((b) => b.legs).some((l) => l.slug === 'bou'));
  // fără --cross, markdown-ul spune că excluderile nu sunt aplicate
  assert.match(md.stdout, /fără --cross/);
});

test('probFor: handicap pe .5 din complement, ±0.5 din 1X2, DNB = P(1) / (P(1) + P(2))', () => {
  const g = { '1': 0.5, X: 0.3, '2': 0.2, 'AH 1 -1.5': 0.22 };
  assert.equal(probFor(g, 'AH 2 +1.5'), 0.78);
  assert.equal(probFor(g, 'AH 1 -1.5'), 0.22);
  assert.equal(probFor(g, 'AH 1 -0.5'), 0.5);
  assert.equal(probFor(g, 'AH 2 +0.5'), 0.5);  // X2
  assert.equal(probFor(g, 'DNB 1'), round(0.5 / 0.7));
  assert.equal(probFor(g, 'AH 1 -1'), null);    // linie întreagă: are push
  assert.equal(probFor({ 'Home Over 1.5': 0.4 }, 'Home Under 1.5'), 0.6);
});
const round = (x) => Math.round(x * 1000) / 1000;

test('voteGrid: liniile standard + liniile pick-urilor, cu partea deductibilă', async () => {
  const { voteGrid, STANDARD_GRID } = await import('../src/bot/reviewPanel.js');
  const g = voteGrid([{ selection: 'Corners Under 9.5' }, { selection: 'AH 2 +2.5' }, { selection: 'Under 4.5' }, { selection: 'DNB 1' }]);
  for (const k of STANDARD_GRID) assert.ok(g.includes(k));
  assert.ok(g.includes('Corners Over 9.5'));
  assert.ok(g.includes('AH 1 -2.5'));
  assert.ok(g.includes('DNB 1'));
  assert.ok(!g.includes('Under 4.5'));
});

test('scripts/reviewPanel: valoarea pe piață nevalidată merge în umbră; sigurul fără cotă apare cu break-even', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const date = '2026-12-10';
  const script = new URL('../scripts/reviewPanel.js', import.meta.url).pathname;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-panel-'));
  const write = (f, x) => fs.writeFileSync(path.join(dir, f), JSON.stringify(x));
  write(`picks-${date}.json`, [
    { slug: 'a', selection: 'Corners Under 9.5', prob: 0.7, odds: 1.71, unvalidated: true },
    { slug: 'a', selection: 'AH 2 +2.5', prob: 0.9, odds: 0 },
  ]);
  for (const v of ['v1', 'v2', 'v3']) write(`review-${date}-${v}.json`, validator(v));
  const probs = { 'Corners Over 9.5': 0.33, 'AH 1 -2.5': 0.08 };
  for (const a of ['a1', 'a2', 'a3']) write(`vote-${date}-${a}.json`, vote(a, probs));
  const r = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, '--no-pipeline'], { encoding: 'utf8', timeout: 10000 });
  const grid = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, '--grid'], { encoding: 'utf8', timeout: 10000 });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.stage, 'decided');
  assert.equal(out.value_bets.length, 0);
  assert.equal(out.value_unvalidated[0].selection, 'Corners Under 9.5');
  assert.equal(out.safe_unpriced[0].selection, 'AH 2 +2.5');
  assert.ok(out.safe_unpriced[0].break_even_odds > 1);
  assert.ok(JSON.parse(grid.stdout).includes('AH 1 -2.5'));
});

test('scripts/reviewPanel --markdown: tabelele au Ora (RO) | Liga | Meci, din --detail, în ordine cronologică', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const date = '2026-12-10';
  const script = new URL('../scripts/reviewPanel.js', import.meta.url).pathname;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-panel-md-'));
  try {
    const write = (f, x) => fs.writeFileSync(path.join(dir, f), JSON.stringify(x));
    write(`picks-${date}.json`, [
      { slug: 'late', selection: '1X', prob: 0.85, odds: 1.3, label: 'Genk – OHL: 1X' },
      { slug: 'early', selection: 'X2', prob: 0.86, odds: 1.3, label: 'Celje – Olympiacos: X2' },
    ]);
    const v = (id) => ({ validator: id, matches: ['late', 'early'].map((slug) => ({ slug, sources_checked: [...REQUIRED_SOURCES], data_checks: [] })) });
    for (const id of ['v1', 'v2', 'v3']) write(`review-${date}-${id}.json`, v(id));
    for (const id of ['a1', 'a2', 'a3']) {
      write(`vote-${date}-${id}.json`, { voter: id, predictions: [
        { slug: 'late', probs: { '1X': 0.86, X2: 0.4 } }, { slug: 'early', probs: { X2: 0.87, '1X': 0.4 } }] });
    }
    const detailFile = path.join(dir, 'detail.json');
    fs.writeFileSync(detailFile, JSON.stringify({ matches: {
      late: { match: { home: 'Genk', away: 'OHL', league: 'First Division A', kickoff: '2026-12-11T19:45:00Z' } },
      early: { match: { home: 'Celje', away: 'Olympiacos', league: 'Europa League', kickoff: '2026-12-10T17:45:00Z' } },
    } }));
    const r = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, '--no-pipeline', `--detail=${detailFile}`, '--markdown'], { encoding: 'utf8', timeout: 10000 });
    assert.equal(r.status, 0, r.stderr);
    const md = r.stdout;
    assert.match(md, /\| Ora \(RO\) \| Liga \| Meci \| Pick \| Cotă \| Noi \|/);
    const rows = md.split('\n').filter((l) => /^\| (joi|vin) /.test(l));
    assert.ok(rows.length >= 4, md);
    const decision = md.slice(md.indexOf('Etapa 2–3'));
    const first = decision.split('\n').find((l) => /^\| (joi|vin) /.test(l));
    assert.match(first, /^\| joi 10\.12, 19:45 \| Europa League \| Celje – Olympiacos \| X2 \|/, 'cronologic: Celje înaintea lui Genk');
    assert.match(md, /\| vin 11\.12, 21:45 \| Belgia – First Division A \(Jupiler Pro League\) \| Genk – OHL \| 1X \|/);
    assert.ok(!/\| (late|early) \|/.test(md), 'slug-urile nu mai apar ca nume de meci');
    // Fără --detail: ora și liga „—", numele din eticheta pick-ului, și în dosarul din Etapa 1.
    const bare = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, '--no-pipeline', '--markdown'], { encoding: 'utf8', timeout: 10000 });
    assert.equal(bare.status, 0, bare.stderr);
    assert.match(bare.stdout, /\| — \| — \| Celje – Olympiacos \| validated/);
    assert.ok(!/\b(late|early)\b/.test(bare.stdout), 'niciun slug, nici fără --detail');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('12 dec 2026: builderele iau întâi legurile confirmate; dropped / half_stake doar completează', () => {
  const legs = [
    { slug: 'brest', selection: '1X', prob: 0.805, odds: 1.24, verdict: 'half_stake' },
    { slug: 'utrecht', selection: 'Over 1.5', prob: 0.818, odds: 1.18, verdict: 'dropped' },
    { slug: 'preston', selection: 'Under 4.5', prob: 0.882, odds: 1.21, verdict: 'confirmed' },
    { slug: 'fcsb', selection: 'Under 4.5', prob: 0.9, odds: 1.19, verdict: 'confirmed' },
    { slug: 'qpr', selection: 'Under 4.5', prob: 0.879, odds: 1.17, verdict: 'confirmed' },
    { slug: 'qpr', selection: '1X', prob: 0.95, odds: 1.12, verdict: 'dropped' },
  ];
  const r = buildSafeBuilders(legs);
  assert.deepEqual(r.builders[0].legs.map((l) => l.slug), ['fcsb', 'preston', 'qpr']);
  assert.ok(r.builders[0].legs.every((l) => l.verdict === 'confirmed'));
  // Pe același meci rămâne legul confirmat, nu cel cu șansă mai mare dar dropped.
  assert.equal(r.builders[0].legs.find((l) => l.slug === 'qpr').selection, 'Under 4.5');
  // Nu se exclud: completează al doilea builder.
  assert.deepEqual(r.builders[1].legs.map((l) => l.slug), ['utrecht', 'brest']);
});

test('buildSafeBuilders --target: cota totală în 1.5–1.7, cea mai probabilă combinație, meciuri diferite (12 dec 2026)', () => {
  const L = (slug, selection, prob, odds, verdict) => ({ slug, selection, prob, odds, verdict });
  const legs = [
    L('a', 'Under 4.5', 0.9, 1.1), L('a', '1X', 0.85, 1.25),
    L('b', 'Under 4.5', 0.89, 1.12), L('c', 'Over 1.5', 0.84, 1.22),
    L('d', '1', 0.82, 1.3), L('e', '1X', 0.86, 1.24),
  ];
  const { builders } = buildSafeBuilders(legs, { targetOdds: [1.5, 1.7] });
  assert.ok(builders.length >= 1);
  for (const b of builders) {
    assert.ok(b.odds >= 1.5 && b.odds <= 1.7, `cota ${b.odds}`);
    assert.equal(new Set(b.legs.map((l) => l.slug)).size, b.legs.length);
    // „Under 4.5" cel mult o dată pe builder.
    assert.ok(b.legs.filter((l) => l.selection === 'Under 4.5').length <= 1);
    assert.equal(b.target_note, null);
  }
  // Un meci intră într-un singur builder.
  const used = builders.flatMap((b) => b.legs.map((l) => l.slug));
  assert.equal(new Set(used).size, used.length);
  // Primul builder e cel mai probabil dintre combinațiile din țintă.
  assert.ok(builders[0].prob >= (builders[1]?.prob ?? 0));
});

test('buildSafeBuilders --target: două „Under 4.5" nu fac un builder; fără combinație în țintă → cea mai apropiată, cu notă', () => {
  const L = (slug, selection, prob, odds) => ({ slug, selection, prob, odds });
  const only = buildSafeBuilders([L('a', 'Under 4.5', 0.9, 1.25), L('b', 'Under 4.5', 0.9, 1.25)], { targetOdds: [1.5, 1.7] });
  assert.equal(only.builders.length, 0);
  // 1 pe două echipe diferite e voie (rezultatul nu e o linie repetată).
  const res = buildSafeBuilders([L('a', '1', 0.86, 1.14), L('b', '1', 0.86, 1.14)], { targetOdds: [1.5, 1.7] });
  assert.equal(res.builders.length, 1);
  assert.equal(res.builders[0].odds, 1.3);
  assert.match(res.builders[0].target_note, /nicio combinație în ținta 1.5–1.7: cea mai apropiată are cota 1.3/);
  // Confirmatele întâi doar la șanse apropiate (≤ 3pp pe leg neconfirmat).
  const conf = buildSafeBuilders([
    { slug: 'x', selection: '1', prob: 0.86, odds: 1.25, verdict: 'half_stake' },
    { slug: 'y', selection: '1X', prob: 0.85, odds: 1.25, verdict: 'confirmed' },
    { slug: 'z', selection: 'X2', prob: 0.85, odds: 1.25, verdict: 'confirmed' },
  ], { targetOdds: [1.5, 1.7] });
  assert.deepEqual(conf.builders[0].legs.map((l) => l.slug).sort(), ['y', 'z']);
});

test('scripts/reviewPanel --markdown: builder cu „De ce (motive din date)" și sita supusă la vot', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const script = fileURLToPath(new URL('../scripts/reviewPanel.js', import.meta.url));
  const date = '2026-12-11';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-panel-'));
  const write = (f, x) => fs.writeFileSync(path.join(dir, f), JSON.stringify(x));
  const slugs = ['q', 'r', 's'];
  write(`picks-${date}.json`, [
    { slug: 'q', selection: '1', prob: 0.86, odds: 1.25, label: 'Q', council_support: 3 },
    { slug: 'r', selection: '1', prob: 0.86, odds: 1.27, label: 'R', council_support: 3 },
    { slug: 's', selection: '1', prob: 0.5, odds: 2.1, label: 'S', council_support: 3 },
  ]);
  for (const v of ['v1', 'v2', 'v3']) {
    write(`review-${date}-${v}.json`, { validator: v, matches: slugs.map((slug) => ({ slug, sources_checked: ALL, data_checks: [] })) });
  }
  ['a1', 'a2', 'a3'].forEach((a) => write(`vote-${date}-${a}.json`, { voter: a, predictions: slugs.map((slug) => (
    { slug, probs: slug === 's' ? { '1': 0.5, X: 0.3, '2': 0.2 } : { '1': 0.86, X: 0.09, '2': 0.05 } })) }));
  const detailFile = path.join(dir, 'detail.json');
  fs.writeFileSync(detailFile, JSON.stringify({ matches: {
    q: { match: { home: 'Q', away: 'Q2', league: 'L', kickoff: '2026-12-11T18:00:00Z' }, own: { home: 70, draw: 18, away: 12 } },
    r: { match: { home: 'R', away: 'R2', league: 'L', kickoff: '2026-12-11T19:00:00Z' }, monte_carlo: { home: 72, draw: 16, away: 12 } },
    s: { match: { home: 'S', away: 'S2', league: 'L', kickoff: '2026-12-11T20:00:00Z' } },
  } }));
  const r = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, '--no-pipeline', `--detail=${detailFile}`, '--markdown'], { encoding: 'utf8', timeout: 10000 });
  const j = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, '--no-pipeline', `--detail=${detailFile}`], { encoding: 'utf8', timeout: 10000 });
  const bad = spawnSync(process.execPath, [script, `--date=${date}`, `--dir=${dir}`, '--no-pipeline', '--target=2'], { encoding: 'utf8', timeout: 10000 });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\*\*Builder 1\*\* → cotă 1\.59 \(țintă 1\.5–1\.7\)/);
  assert.match(r.stdout, /\| Ora \(RO\) \| Liga \| Meci \| Pick \| Cotă \| Șansă \| De ce \(motive din date\) \|/);
  assert.match(r.stdout, /1\) panel orb: 86% \/ 86% \/ 86%/);
  assert.match(r.stdout, /Poisson propriu: 1 70%/);
  assert.match(r.stdout, /### Sita — meciurile supuse la vot/);
  assert.match(r.stdout, /\| Panel \| De ce a ajuns în sită \|/);
  assert.match(r.stdout, /→ Builder 1 \| consiliu 3\/3, șansă 86%, cotă 1\.25/);
  const out = JSON.parse(j.stdout);
  assert.deepEqual(out.target_odds, [1.5, 1.7]);
  assert.equal(out.sieve.length, 3);
  assert.ok(out.safe_builders.builders[0].legs.every((l) => Array.isArray(l.reasons) && Array.isArray(l.cautions)));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--target cere două cote/);
});

test('buildSafeBuilders --target: o șansă clar mai mare bate „confirmat"; un meci cu multe linii nu-i împinge pe ceilalți afară', () => {
  const pick = buildSafeBuilders([
    { slug: 'x', selection: '1', prob: 0.95, odds: 1.25, verdict: 'half_stake' },
    { slug: 'y', selection: '1X', prob: 0.85, odds: 1.25, verdict: 'confirmed' },
    { slug: 'z', selection: 'X2', prob: 0.85, odds: 1.25, verdict: 'confirmed' },
  ], { targetOdds: [1.5, 1.7] });
  assert.ok(pick.builders[0].legs.some((l) => l.slug === 'x'));
  const many = [];
  for (let i = 0; i < 30; i++) many.push({ slug: 'big', selection: `Over ${i}.5`, prob: 0.99 - i / 1000, odds: 1.11 });
  many.push({ slug: 'm1', selection: '1', prob: 0.85, odds: 1.25 }, { slug: 'm2', selection: '1', prob: 0.85, odds: 1.27 });
  const r = buildSafeBuilders(many, { targetOdds: [1.5, 1.7], poolSize: 3 });
  assert.deepEqual(r.builders[0].legs.map((l) => l.slug).sort(), ['m1', 'm2']);
});
