import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  stageStatus, engineExclusion, buildMatchRecord, pipelineGate, picksFromRecords, picksCoverage, explainUnpicked, selectorFamily, OPTIONAL_STAGES,
} from '../src/bot/matchPipeline.js';

const gm = (freq) => ({ freq_pct: freq, n: 20, calibrated: true, one_sided: false, ci: [freq - 10, freq + 8] });
const mk = (slug, kickoff = '2026-12-10T17:45:00Z') => ({
  slug,
  match: { home: 'Saburtalo', away: 'FK Crvena Zvezda', kickoff },
  market_odds: [6.0, 4.4, 1.5],
  sieve_inputs: { market: [0.16, 0.22, 0.62] },
  support: { probabilities: { home_win_pct: 28.8, draw_pct: 25.8, away_win_pct: 45.4, over25_pct: 54, btts_pct: 50 } },
  flags: [],
});
const detailFor = (slug) => ({
  slug,
  match: { home: 'Saburtalo', away: 'FK Crvena Zvezda' },
  errors: {},
  granular_source: 'predictcamp',
  totals_goals: { lines: { '0.5': 94.3, '1.5': 77.9, '2.5': 54.5, '3.5': 32.2, '4.5': 16.2 } },
  own: { home: 27.7, draw: 27.5, away: 44.8, over25: 41.7, btts: 46.8, over35: 20 },
  granular_sheet: { markets: { 'Under 3.5': gm(69.4), 'Over 3.5': gm(30.6) } },
});
const ext = (extra = {}) => ({
  found: true,
  teams: { home: 'Saburtalo', away: 'Crvena Zvezda' },
  odds_1x2: [6.5, 4.5, 1.48],
  picks: [{ section: 'Prediction', raw: 'Total Goals - Under 3.5', odds: 1.53 }],
  news_found: true,
  news_summary: 'Zvezda fără doi titulari.',
  absences: [{ team: 'away', player: 'X', status: 'out' }, { team: 'away', player: 'Y', status: 'returned' }],
  fotmob: { ok: true, lineup_type: 'predicted' },
  ...extra,
});

test('stageStatus: complet când toate sursele sunt citite; bugetele mici sunt opționale', () => {
  const offers = [{ selection: '1', estimated: false }, { selection: 'Under 3.5', estimated: false }];
  const s = stageStatus({ candidate: mk('a'), detail: detailFor('a'), external: ext(), offers });
  for (const k of ['engine', 'detail', 'granular', 'scores24', 'fotmob', 'news', 'odds_1x2', 'odds_goals']) assert.equal(s[k].status, 'ok', k);
  assert.equal(s.bet365.status, 'skipped');
  assert.equal(s.playerelo.status, 'skipped');
  assert.ok(OPTIONAL_STAGES.has('bet365') && OPTIONAL_STAGES.has('playerelo'));
});

test('stageStatus: lipsă vs indisponibil cu motiv', () => {
  // Fără fișă, fără scores24, fără cote pe goluri: missing.
  const bare = stageStatus({ candidate: mk('a'), offers: [{ selection: '1', estimated: false }] });
  assert.equal(bare.detail.status, 'missing');
  assert.equal(bare.scores24.status, 'missing');
  assert.equal(bare.odds_goals.status, 'missing');
  // Negăsit pe scores24, cu ce s-a căutat: unavailable. Fără motiv: tot missing.
  assert.equal(stageStatus({ external: { found: false, tried: ['u1'] } }).scores24.status, 'unavailable');
  assert.equal(stageStatus({ external: { found: false } }).scores24.status, 'missing');
  // Cotele pe goluri marcate explicit ca lipsă la casă.
  assert.equal(stageStatus({ manualOdds: { unavailable: 'Betano n-are piața' } }).odds_goals.status, 'unavailable');
  // Doar cotă estimată (dubla șansă din 1X2) nu e cotă 1X2.
  assert.equal(stageStatus({ offers: [{ selection: '1X', estimated: true }] }).odds_1x2.status, 'unavailable');
  // Granular unilateral fără extragere scores24: missing; căutat și negăsit: unavailable.
  assert.equal(stageStatus({ detail: { granular_source: 'predictcamp_one_sided', granular_fallback_note: 'lipsește extragerea scores24 pentru meci' } }).granular.status, 'missing');
  assert.equal(stageStatus({ detail: { granular_source: 'none', granular_fallback_note: 'scores24 negăsit: fără pagină (căutat: t-x)' } }).granular.status, 'unavailable');
  // Erori parțiale în matchDetail: partial, nu blochează.
  assert.equal(stageStatus({ detail: { errors: { trends: 404 }, granular_source: 'predictcamp' } }).detail.status, 'partial');
});

test('stageStatus: după start, etapele de browser lipsă devin unavailable', () => {
  const s = stageStatus({ candidate: mk('a', '2026-12-10T12:00:00Z'), now: Date.parse('2026-12-10T13:00:00Z') });
  assert.equal(s.scores24.status, 'unavailable');
  assert.match(s.scores24.reason, /a început/);
  assert.equal(s.detail.status, 'missing'); // fișa PredictCamp nu e o etapă de browser
});

test('engineExclusion: doar pe pick-ul exclus, cu codurile', () => {
  assert.equal(engineExclusion(mk('a')), null);
  const c = { ...mk('a'), excluded: true, pick: { selection: '2' }, flags: [{ code: 'NO_ENSEMBLE', severity: 'exclude' }, { code: 'X', severity: 'note' }] };
  assert.deepEqual(engineExclusion(c), { selection: '2', codes: ['NO_ENSEMBLE'] });
});

test('buildMatchRecord + picksFromRecords: Sub 3.5 ajunge în pick-uri; absențele recuperate nu se numără', () => {
  const r = buildMatchRecord({ slug: 'a', candidate: mk('a'), detail: detailFor('a'), external: ext() });
  assert.equal(r.complete, true);
  assert.equal(r.context.absences.length, 1);
  assert.equal(r.summary.evaluated, r.markets.length);
  const picks = picksFromRecords([r]);
  const u = picks.find((p) => p.selection === 'Under 3.5');
  assert.ok(u, 'Sub 3.5 lipsește din pick-uri');
  assert.equal(u.kind, 'valoare');
  assert.equal(u.odds, 1.53);
  assert.ok(u.prob > 0.6 && u.prob < 0.7);
});

test('pipelineGate și picksCoverage: un candidat lipsă din picks e refuzat', () => {
  const ok = buildMatchRecord({ slug: 'a', candidate: mk('a'), detail: detailFor('a'), external: ext() });
  const missing = buildMatchRecord({ slug: 'b', candidate: mk('b') });
  const g = pipelineGate([ok, missing]);
  assert.equal(g.complete, false);
  assert.equal(g.incomplete, 1);
  assert.ok(g.blocking.every((b) => b.slug === 'b'));
  assert.ok(g.blocking.some((b) => b.stage === 'detail'));
  // Exact greșeala din 10 dec: picks doar cu 1X2, fără Sub 3.5.
  const cov = picksCoverage([{ slug: 'a', selection: 'X2' }], [ok]);
  assert.equal(cov.ok, false);
  assert.deepEqual(cov.missing.map((m) => m.selection), ['Under 3.5']);
  assert.deepEqual(cov.extra, [{ slug: 'a', selection: 'X2' }]);
  assert.equal(picksCoverage(picksFromRecords([ok]), [ok]).ok, true);
});

test('explainUnpicked: motivul selectorului pe selecție, pe familie sau din notă; fără motiv = scăpare', () => {
  const cov = { missing: [
    { slug: 'a', selection: 'Under 3.5', kind: 'valoare' },
    { slug: 'a', selection: 'X2', kind: 'sigur' },
    { slug: 'a', selection: 'Corners Over 9.5', kind: 'sigur' },
    { slug: 'b', selection: '1', kind: 'valoare' },
    { slug: 'c', selection: '1X', kind: 'sigur' },
  ], extra: [] };
  const selector = {
    notes: ['b: rotație masivă pe home — fără piețe de rezultat pe ea'],
    matches: [{ slug: 'a', decisions: [
      { family: 'Under', selection: 'Under 4.5', decision: 'sigur', reason: 'cea mai strânsă linie ≥ 80%' },
      { family: 'double_chance', selection: 'X2', decision: 'nimic', reason: 'cota 1.04 < 1.1' },
    ] }],
  };
  const r = explainUnpicked(cov, selector);
  const by = Object.fromEntries(r.unpicked.map((u) => [`${u.slug}|${u.selection}`, u]));
  assert.match(by['a|Under 3.5'].reason, /Under 4.5/); // aceeași familie
  assert.match(by['a|X2'].reason, /cota 1.04/); // aceeași selecție
  assert.equal(by['a|Corners Over 9.5'].explained, false);
  assert.match(by['b|1'].reason, /rotație/);
  assert.equal(by['c|1X'].explained, false);
  assert.equal(r.ok, false);
  assert.equal(explainUnpicked(cov, null).unpicked.every((u) => !u.explained), true);
  assert.equal(selectorFamily('Home Over 1.5'), 'Home Over');
  assert.equal(selectorFamily('AH 2 +1.5'), 'AH away');
});

test('selectorFamily folosește aceleași nume de familie ca selectorul (12 dec 2026: AH 2 vs AH away)', async () => {
  const { familyOf, selectionUniverse } = await import('../src/bot/marketSelector.js');
  for (const sel of selectionUniverse()) assert.equal(selectorFamily(sel), familyOf(sel).family, sel);
});

test('explainUnpicked: „valoare (a doua)" e o decizie a selectorului, nu o scăpare', () => {
  const cov = { missing: [{ slug: 'a', selection: 'BTTS No', role: 'value' }] };
  const selector = { matches: [{ slug: 'a', decisions: [
    { family: 'BTTS', selection: 'BTTS No', decision: 'valoare (a doua)', reason: 'EV +4% la 1.9' },
  ] }] };
  const r = explainUnpicked(cov, selector);
  assert.equal(r.ok, true);
  assert.match(r.unpicked[0].reason, /valoare \(a doua\)/);
});

test('scripturile cap-coadă: matchPipeline scrie JSON per meci; reviewPanel cere gate complet și motiv pentru fiecare candidat nepus', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pipeline-'));
  const date = '2026-12-10';
  const dir = path.join(tmp, 'ext');
  const out = path.join(tmp, 'pipeline');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(tmp, 'report.json'), JSON.stringify({ candidates: [mk('a')], excluded: [mk('b')], decisions: [] }));
  fs.writeFileSync(path.join(tmp, 'detail.json'), JSON.stringify({ matches: { a: detailFor('a') } }));
  fs.writeFileSync(path.join(dir, `scores24-${date}.json`), JSON.stringify({ matches: { a: ext() } }));
  const script = new URL('../scripts/matchPipeline.js', import.meta.url).pathname;
  const panel = new URL('../scripts/reviewPanel.js', import.meta.url).pathname;
  const run = (...extra) => spawnSync(process.execPath, [script, `--report=${path.join(tmp, 'report.json')}`, `--detail=${path.join(tmp, 'detail.json')}`,
    `--date=${date}`, `--dir=${dir}`, `--out=${out}`, '--now=2026-12-10T08:00:00Z', ...extra], { encoding: 'utf8', timeout: 10000 });
  const runPanel = (...extra) => spawnSync(process.execPath, [panel, `--date=${date}`, `--dir=${dir}`, ...extra], { encoding: 'utf8', timeout: 10000 });

  // b n-are fișă și nici scores24: incomplet, exit 3; pipeline-ul nu scrie pick-uri.
  const r1 = run();
  assert.equal(r1.status, 3, r1.stderr);
  assert.ok(fs.existsSync(path.join(out, date, 'a.json')));
  assert.ok(fs.existsSync(path.join(out, date, 'b.json')));
  assert.ok(!fs.existsSync(path.join(dir, `picks-${date}.json`)));
  const p1 = runPanel(`--pipeline=${path.join(out, date)}`);
  assert.equal(p1.status, 3);
  assert.match(p1.stderr, /pipeline incomplet/);
  // Fără --pipeline și fără --no-pipeline, panelul nu pornește.
  assert.equal(runPanel().status, 2);

  // b primește fișa și scores24, iar casa n-are cote pe goluri: indisponibil, cu motiv.
  fs.writeFileSync(path.join(tmp, 'detail.json'), JSON.stringify({ matches: { a: detailFor('a'), b: detailFor('b') } }));
  fs.writeFileSync(path.join(dir, `scores24-${date}.json`), JSON.stringify({ matches: { a: ext(), b: ext({ picks: [] }) } }));
  fs.writeFileSync(path.join(dir, `odds-${date}.json`), JSON.stringify({ b: { unavailable: 'casa n-are liniile de goluri' } }));
  const r2 = run('--markdown');
  assert.equal(r2.status, 0, r2.stderr);
  assert.match(r2.stdout, /Candidați din matrice/);
  // Fiecare tabel începe cu Ora (RO) | Liga | Meci și nu arată slug-uri ca nume.
  for (const h of r2.stdout.split('\n').filter((l) => /^\| [^-|]/.test(l) && /Meci/.test(l))) assert.match(h, /^\| Ora \(RO\) \| Liga \| Meci \|/);
  assert.ok(!r2.stdout.split('\n').some((l) => /^\| (a|b) [|–]/.test(l)), 'niciun rând nu începe cu slug-ul');
  const rec = JSON.parse(fs.readFileSync(path.join(out, date, 'a.json'), 'utf8'));
  assert.equal(rec.complete, true);
  assert.ok(rec.markets.length >= 18);
  const index = JSON.parse(fs.readFileSync(path.join(out, date, 'index.json'), 'utf8'));
  assert.ok(index.candidates.some((p) => p.slug === 'a' && p.selection === 'Under 3.5'));

  // Selectorul a scris doar X2 pe a, fără selector-<data>.json: Sub 3.5 n-are motiv → refuz.
  fs.writeFileSync(path.join(dir, `picks-${date}.json`), JSON.stringify([{ slug: 'a', selection: 'X2', prob: 0.84, odds: 1.12 }]));
  const bad = runPanel(`--pipeline=${path.join(out, date)}`);
  assert.equal(bad.status, 3);
  assert.match(bad.stderr, /Under 3\.5/);
  // Cu motivul selectorului pe fiecare candidat nepus, panelul pornește și raportează lista.
  const decisions = index.candidates.map((p) => ({ family: selectorFamily(p.selection), selection: p.selection, decision: 'nimic', reason: 'test' }));
  fs.writeFileSync(path.join(dir, `selector-${date}.json`), JSON.stringify({ matches: [{ slug: 'a', decisions }, { slug: 'b', decisions }] }));
  const ok = runPanel(`--pipeline=${path.join(out, date)}`);
  assert.equal(ok.status, 0, ok.stderr);
  const outJson = JSON.parse(ok.stdout);
  assert.ok(outJson.pipeline.unpicked.some((u) => u.selection === 'Under 3.5' && u.explained));
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('news: fără pagină scores24 (cu motiv) nu blochează; absențele FotMob țin loc de presă', () => {
  assert.equal(stageStatus({ external: { found: false, reason: 'Liga II, fără pagină' } }).news.status, 'unavailable');
  assert.equal(stageStatus({ external: { found: true, fotmob: { ok: true, home: { unavailable: [] } } } }).news.status, 'ok');
  assert.equal(stageStatus({ external: { found: true, news_reason: 'pagina nu se deschide' } }).news.status, 'unavailable');
  assert.equal(stageStatus({ external: { found: true } }).news.status, 'missing');
});

test('explainUnpicked: un pick ales de selector și șters din picks nu e explicat', () => {
  const cov = { missing: [{ slug: 'a', selection: 'Under 3.5', kind: 'valoare' }], extra: [] };
  const sel = { matches: [{ slug: 'a', decisions: [{ family: 'Under', selection: 'Under 3.5', decision: 'valoare', reason: 'EV +4.9%' }] }] };
  const r = explainUnpicked(cov, sel);
  assert.equal(r.ok, false);
  assert.match(r.unpicked[0].reason, /a ales-o/);
  const nimic = { matches: [{ slug: 'a', decisions: [{ family: 'Under', selection: 'Under 3.5', decision: 'nimic', reason: 'cota sub minim' }] }] };
  assert.equal(explainUnpicked(cov, nimic).ok, true);
});
