import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { coverageMatrix, coverageSummary, unusedFields, totalsNote, familyOf, coverageMarkdown, FAMILY_DECISIONS } from '../src/bot/coverageMatrix.js';

const load = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const ALL = load('../specs/005-data-led-weighing/data/run-features-1-26.json');
const M = coverageMatrix(ALL);
const by = (f) => M.find((r) => r.family === f);

test('M2: 19.406 de rânduri, 13.597 (70%) fără a doua sursă, 195 siguri, 36 valoare, 231 candidați', () => {
  assert.deepEqual(coverageSummary(M), { total_rows: 19406, no_second_source_rows: 13597, pct_no_second_source: 70, sigur: 195, valoare: 36, candidates: 231 });
});

test('M2: tabelul pe familii (selecții, rânduri, surse medii, ≥ 2 surse, cotă reală, siguri, valoare)', () => {
  const exp = {
    'Goluri pe echipă': [23, 4818, 0.21, 0, 3, 0, 0],
    Cornere: [14, 3486, 0, 0, 1, 0, 0],
    Reprize: [12, 2988, 0, 0, 0, 0, 0],
    Cartonașe: [10, 2305, 0, 0, 1, 0, 0],
    'Goluri total': [25, 2827, 3.26, 86, 48, 160, 24],
    'Handicap asiatic': [14, 975, 1.94, 97, 5, 2, 4],
    '1X2': [3, 750, 5.27, 100, 98, 1, 4],
    'Dublă șansă': [3, 750, 5.27, 100, 97, 32, 1],
    BTTS: [2, 500, 4.36, 99, 51, 0, 3],
    DNB: [2, 7, 0, 0, 100, 0, 0],
  };
  for (const [f, e] of Object.entries(exp)) {
    const r = by(f);
    assert.deepEqual([r.distinct_selections, r.rows, r.mean_sources, r.pct_ge2_sources, r.pct_real_odds, r.sigur, r.valoare], e, f);
  }
});

test('FR-016: decizie scrisă pe cele 5 familii fără a doua sursă, status informativ fără confirmare', () => {
  for (const f of ['Goluri pe echipă', 'Reprize', 'Cornere', 'Cartonașe', 'DNB']) {
    assert.ok(by(f).proposed_source, f);
    assert.equal(by(f).status, 'informativ_fara_confirmare', f);
    assert.ok(FAMILY_DECISIONS[f]);
  }
  assert.match(by('Goluri pe echipă').proposed_source, /λ/);
  assert.match(by('Cornere').proposed_source, /\/totals/);
  assert.match(by('Cartonașe').proposed_source, /arbitr/);
  assert.match(by('DNB').proposed_source, /dutching/);
  assert.equal(by('Goluri pe echipă').pct_ge2_sources, 0);
  assert.equal(by('Goluri total').status, 'confirmabil');
});

test('FR-017: jucătorii apar mereu neacoperit, chiar fără rânduri; DNB nu intră în cele 13.597', () => {
  const p = M.find((r) => /^Jucători/.test(r.family));
  assert.equal(p.status, 'neacoperit');
  assert.equal(p.rows, 0);
  assert.match(p.proposed_source, /get_team_players/);
  assert.equal(coverageMatrix([]).filter((r) => r.status === 'neacoperit').length, 1);
  assert.equal(coverageSummary(M).no_second_source_rows, 4818 + 3486 + 2988 + 2305);
});

test('familyOf: selecțiile cunoscute ajung în familia corectă', () => {
  const cases = { 'Home Over 1.5': 'Goluri pe echipă', 'Corners Over 9.5': 'Cornere', '1H Under 1.5': 'Reprize', 'Cards Over 4.5': 'Cartonașe', 'Over 2.5': 'Goluri total', 'AH 1 -1.5': 'Handicap asiatic', '1X': 'Dublă șansă', X: '1X2', 'BTTS Yes': 'BTTS', 'DNB 2': 'DNB' };
  for (const [s, f] of Object.entries(cases)) assert.equal(familyOf(s), f, s);
});

test('unused_fields: corners / sot / handicap din /totals, câmpurile nefolosite din corner-card-trends, modelele Lab', () => {
  const u = unusedFields({ totals: load('./fixtures/totals-sample.json'), cornerCardTrends: load('./fixtures/corner-card-trends-sample.json'), lab: load('./fixtures/lab-sample.json') });
  const fields = (route) => u.filter((x) => x.route === route).map((x) => x.field);
  assert.ok(fields('/totals').includes('totals.corners') && fields('/totals').includes('totals.sot') && fields('/totals').includes('handicap'));
  assert.equal(u.find((x) => x.field === 'totals.corners').reason, 'not_computed');
  assert.ok(!fields('/totals').some((f) => f.startsWith('totals.goals.lines'))); // goals e folosit
  const cct = fields('/corner-card-trends');
  assert.ok(cct.some((f) => f.startsWith('home_team.shots')));
  assert.ok(cct.some((f) => f.startsWith('league_coverage')));
  assert.ok(!cct.includes('home_team.corners.avg') && !cct.includes('eligible')); // folosite: nu apar
  assert.deepEqual(fields('/lab'), []); // fără modele pe liga eșantionului: nimic de raportat
  const withModels = unusedFields({ lab: { experimental: true, available: true, models: [{ model_id: 'm1' }] } });
  assert.deepEqual(withModels.map((x) => x.field), ['models']);
});

test('nota Cornere: /totals corners 0/14 cu not_computed / calibration_gate din proba comisă; din răspunsuri brute', () => {
  const probe14 = load('../specs/005-data-led-weighing/data/route-probe-2026-12-21.json');
  const note = totalsNote(probe14);
  assert.match(note, /disponibil pe 0\/14/);
  assert.match(note, /not_computed/);
  assert.match(note, /calibration_gate/);
  assert.match(totalsNote([load('./fixtures/totals-sample.json')]), /0\/1.*(not_computed|calibration_gate)/);
  assert.equal(totalsNote([]), null);
  const m = coverageMatrix(ALL, { totalsSamples: probe14 });
  assert.match(m.find((r) => r.family === 'Cornere').probe_note, /0\/14/);
  assert.match(coverageMarkdown(m), /Cornere: \/totals corners disponibil pe 0\/14/);
});

test('coverageMarkdown: o linie pe familie + antet', () => {
  assert.equal(coverageMarkdown(M).trim().split('\n').length, 2 + M.length);
});

test('CLI scripts/coverage.js reproduce M2 (cifre din --json, nu din formatul locale)', () => {
  const base = ['scripts/coverage.js', '--features=specs/005-data-led-weighing/data/run-features-1-26.json'];
  const j = spawnSync(process.execPath, [...base, '--json', '--totals=specs/005-data-led-weighing/data/route-probe-2026-12-21.json', '--trends=tests/fixtures/corner-card-trends-sample.json'], { encoding: 'utf8' });
  assert.equal(j.status, 0, j.stderr);
  const out = JSON.parse(j.stdout);
  assert.equal(out.summary.no_second_source_rows, 13597);
  assert.equal(out.matrix.find((r) => r.family === 'Goluri pe echipă').rows, 4818);
  assert.match(out.matrix.find((r) => r.family === 'Cornere').probe_note, /0\/14/);
  assert.ok(out.unused_fields.some((u) => u.route === '/corner-card-trends'));
  const md = spawnSync(process.execPath, [...base, '--markdown'], { encoding: 'utf8' });
  assert.equal(md.status, 0);
  assert.match(md.stdout, /Goluri pe echipă/);
  assert.equal(spawnSync(process.execPath, ['scripts/coverage.js']).status, 2);
});
