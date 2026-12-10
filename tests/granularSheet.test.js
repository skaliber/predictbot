import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { granularSheet, granularCheck, safeCandidates, sheetKey, wilson, CHECK } from '../src/bot/granularSheet.js';

// Răspuns real /granular-stats (Radnički 1923 – Partizan, 10 dec 2026), cu
// listele de meciuri din formă scurtate. Fără rețea.
const G = JSON.parse(readFileSync(new URL('./fixtures/granular-radnicki-partizan.json', import.meta.url), 'utf8'));
const S = granularSheet(G);

test('wilson: valori analitice și margini', () => {
  // 19/20: centrul (p + z²/2n)/(1 + z²/n), raza z·√(p(1−p)/n + z²/4n²)/(1 + z²/n)
  assert.deepEqual(wilson(19, 20), [76.4, 99.1]);   // aceleași cifre ca API-ul
  assert.deepEqual(wilson(9, 10), [59.6, 98.2]);
  const zero = wilson(0, 20);
  assert.ok(Object.is(zero[0], 0), 'fără -0');
  assert.equal(wilson(20, 20)[1], 100);
  assert.equal(wilson(3, 0), null);
  assert.equal(wilson(5, 3), null);
});

test('granularSheet: liniile pe meci folosesc frecvența calibrată (shrunk_pct)', () => {
  const o = S.markets['Over 2.5'];
  assert.equal(o.freq_pct, 52.9);   // shrunk_pct din over_under_btts.over
  assert.equal(o.raw_pct, 55);      // avg_pct
  assert.equal(o.calibrated, true);
  assert.equal(o.n, 20);
  assert.deepEqual(o.raw_ci, [34.2, 74.2]); // Wilson-ul API-ului, pe brut
  assert.deepEqual(o.ci, [42.1, 63.5]);     // pe scara calibrată: (11 + 60·0.522) / 80
  assert.equal(S.markets['Over 0.5'].freq_pct, 90.6);
  assert.equal(S.markets['Under 4.5'].calibrated, true);
});

test('granularSheet: Peste + Sub pe aceeași linie calibrată însumează ~100', () => {
  for (const l of [0.5, 1.5, 2.5, 3.5, 4.5]) {
    const sum = S.markets[`Over ${l}`].freq_pct + S.markets[`Under ${l}`].freq_pct;
    assert.ok(Math.abs(sum - 100) <= 0.2, `linia ${l}: ${sum}`);
  }
});

test('granularSheet: BTTS din prediction_summary, calibrat, cu complement', () => {
  assert.equal(S.markets['BTTS Yes'].calibrated, true);
  assert.equal(S.markets['BTTS Yes'].freq_pct + S.markets['BTTS No'].freq_pct, 100);
  assert.match(S.markets['BTTS No'].source, /complement/);
});

test('granularSheet: reprizele sunt brute și complementare', () => {
  const u = S.markets['1H Under 0.5'];
  assert.equal(u.freq_pct, 20);
  assert.equal(u.calibrated, false);
  assert.equal(S.markets['1H Over 0.5'].freq_pct, 80);
  assert.deepEqual(S.markets['1H Over 0.5'].ci, [58.4, 91.9]); // complementul intervalului [8.1, 41.6]
  assert.equal(S.markets['2H Under 2.5'].freq_pct, 75);
});

test('granularSheet: totalul pe echipă = media dintre marcate și primite de adversar, nu produs', () => {
  // gazda marchează peste 1.5 în 70%, oaspetele primește peste 1.5 în 60% → 65
  const e = S.markets['Home Over 1.5'];
  assert.equal(e.freq_pct, 65);
  assert.equal(e.scored_pct, 70);
  assert.equal(e.opp_conceded_pct, 60);
  assert.equal(e.n, 20);
  assert.equal(e.calibrated, false);
  assert.equal(S.markets['Home Under 1.5'].freq_pct, 35);
});

test('granularSheet: colțuri și cartonașe pe linii, brute', () => {
  assert.equal(S.markets['Corners Over 9.5'].freq_pct, 60);
  assert.equal(S.markets['Corners Under 9.5'].freq_pct, 40);
  assert.equal(S.markets['Cards Over 3.5'].freq_pct, 85);
  assert.equal(S.markets['Cards Over 3.5'].calibrated, false);
});

test('granularSheet: „marchează gazda" nu e a doua piață (e chiar Gazda peste 0.5); împărțirea pe teren', () => {
  assert.equal(S.markets['Home to score'], undefined);
  assert.equal(S.will_score.home.overall.scored_pct, 90);
  assert.equal(S.markets['Home Over 0.5'].freq_pct, 90);
  assert.equal(S.venue.home_at_home.scope, 'home');
  assert.equal(S.venue.away_away.scope, 'away');
  assert.equal(S.venue.venue_avg_goals, Math.round(((S.venue.home_at_home.avg_goals + S.venue.away_away.avg_goals) / 2) * 10) / 10);
});

test('granularSheet: forma, ordinea și clasamentul celor două echipe', () => {
  assert.equal(S.form.results_order, 'oldest_first');
  assert.deepEqual(S.form.home_results, ['L', 'W', 'W', 'L', 'W']);
  // fără nume: ordinea clasamentului, cu numele alături
  assert.deepEqual(S.table.teams.map((t) => t.team), ['FK Radnicki 1923', 'Partizan Beograd']);
  // cu nume: legate de gazdă / oaspete, oricare ar fi ordinea din clasament
  const named = granularSheet(G, { home: 'Partizan', away: 'Radnički 1923' });
  assert.equal(named.table.home.team, 'Partizan Beograd');
  assert.equal(named.table.away.team, 'FK Radnicki 1923');
  assert.equal(S.warnings.length, 0);
});

test('granularSheet: ora de start schimbată → avertisment', () => {
  const s = granularSheet({ ...G, kickoff_changed_at: '2026-12-09T10:00:00Z', previous_match_date: '2026-12-09T18:00:00Z' });
  assert.match(s.warnings[0], /ora de start s-a schimbat/);
});

test('granularSheet: răspuns gol sau secțiuni null nu aruncă', () => {
  assert.equal(granularSheet(null).ok, false);
  const s = granularSheet({ over_under_btts: null, corners: null, cards: null, prediction_summary: null });
  assert.equal(s.ok, false);
  assert.match(s.warnings.at(-1), /nicio piață/);
  // doar Peste, fără Sub: Sub se deduce
  const only = granularSheet({ over_under_btts: { over: [{ line: 2.5, shrunk_pct: 60, avg_pct: 62, sample_size: 20 }] } });
  assert.equal(only.markets['Under 2.5'].freq_pct, 40);
});

test('sheetKey: aceleași chei ca selecțiile din /bets', () => {
  assert.equal(sheetKey('over 2.5'), 'Over 2.5');
  assert.equal(sheetKey('Under 3.50'), 'Under 3.5');
  assert.equal(sheetKey('corners over 9.5'), 'Corners Over 9.5');
  assert.equal(sheetKey('1h under 1.5'), '1H Under 1.5');
  assert.equal(sheetKey('home over 1.5'), 'Home Over 1.5');
  assert.equal(sheetKey('BTTS Da'), 'BTTS Yes');
  assert.equal(sheetKey('1'), '1');
});

test('granularCheck: sub estimarea noastră cu ≥15pp → downgrade', () => {
  const c = granularCheck(S, { selection: 'Over 2.5', prob: 0.70 });
  assert.equal(c.gap_pp, -17.1);
  assert.deepEqual(c.signals.map((s) => [s.code, s.severity]), [['GRANULAR_LINE_LOWER', 'downgrade']]);
});

test('granularCheck: sub 50% când noi zicem peste 50% → AGAINST', () => {
  const c = granularCheck(S, { selection: 'Under 2.5', prob: 0.55 }); // granular 47.1
  assert.equal(c.signals[0].code, 'GRANULAR_LINE_AGAINST');
});

test('granularCheck: apropiat → AGREES; brut → notă RAW_ONLY', () => {
  assert.equal(granularCheck(S, { selection: 'Over 1.5', prob: 0.72 }).signals.at(-1).code, 'GRANULAR_LINE_AGREES');
  const raw = granularCheck(S, { selection: 'Corners Over 8.5', prob: 0.68 });
  assert.deepEqual(raw.signals.map((s) => s.code), ['GRANULAR_RAW_ONLY', 'GRANULAR_LINE_AGREES']);
});

test('granularCheck: linie lipsă, eșantion mic, prob invalidă', () => {
  assert.equal(granularCheck(S, { selection: 'Over 5.5', prob: 0.2 }).signals[0].code, 'GRANULAR_LINE_MISSING');
  const small = granularSheet({ over_under_btts: { over: [{ line: 2.5, shrunk_pct: 60, avg_pct: 62, sample_size: 6 }] } });
  assert.ok(granularCheck(small, { selection: 'Over 2.5', prob: 0.6 }).signals.some((s) => s.code === 'GRANULAR_SMALL_SAMPLE'));
  // 62 (fracție greșită, în procente) nu se compară
  const bad = granularCheck(S, { selection: 'Over 2.5', prob: 62 });
  assert.equal(bad.gap_pp, undefined);
  assert.equal(bad.signals.length, 0);
});

test('safeCandidates: o singură linie pe familie, cea mai strânsă care trece', () => {
  const c = safeCandidates(S);
  const sel = c.map((x) => x.selection);
  // Colțuri Peste 6.5 (95%, Wilson 76.4) trece; 7.5 (85%, Wilson 64) nu.
  assert.ok(sel.includes('Corners Over 6.5'));
  // Oaspeți Sub: 3.5 (95%) bate 4.5 (100%) — linia mai mică are cotă.
  assert.ok(sel.includes('Away Under 3.5'));
  assert.ok(!sel.includes('Away Under 4.5'));
  // nicio familie de două ori
  const fam = sel.map((s) => s.replace(/ \d+(\.\d+)?$/, ''));
  assert.equal(new Set(fam).size, fam.length);
  // toate trec pragurile
  for (const x of c) {
    assert.ok(x.freq_pct >= CHECK.safeFreq && x.ci_low >= CHECK.safeCiLow && x.n >= CHECK.minN, x.selection);
  }
  // calibratele primele
  assert.equal(c[0].calibrated, true);
  assert.equal(c[0].selection, 'Over 0.5');
});

test('safeCandidates: eșantion sub minN nu intră', () => {
  const s = granularSheet({ over_under_btts: { over: [{ line: 0.5, shrunk_pct: 97, avg_pct: 100, sample_size: 8, wilson_ci_95_pct: [67.6, 100] }] } });
  assert.deepEqual(safeCandidates(s), []);
});

test('granularSheet: o familie unilaterală (colțuri) nu face golurile calibrate inutilizabile', () => {
  const g = JSON.parse(JSON.stringify(G));
  for (const l of g.corners.full_time.over_lines) l.away_pct = null;
  const s = granularSheet(g);
  assert.equal(s.one_sided, true);
  assert.equal(s.goals_usable, true);
  assert.equal(s.markets['Over 2.5'].calibrated, true);
  assert.equal(s.markets['Corners Over 9.5'].one_sided, true);
  assert.equal(granularSheet(JSON.parse(readFileSync(new URL('./fixtures/granular-one-sided-mirandes.json', import.meta.url), 'utf8'))).goals_usable, false);
});

test('granularSheet: hits lipsă la totalul pe echipă → din procent, nu 0', () => {
  const g = JSON.parse(JSON.stringify(G));
  for (const side of ['home', 'away']) {
    for (const l of g.goals_scored[side].full_time.over_lines) delete l.hits;
    for (const l of g.goals_conceded[side].full_time.over_lines) delete l.hits;
  }
  assert.deepEqual(granularSheet(g).markets['Home Over 0.5'].ci, S.markets['Home Over 0.5'].ci);
});

test('linia calibrată: intervalul e pe scara shrunk (n + k), brutul rămâne în raw_ci', () => {
  // Over 1.5: 15/20, prior k=120, bază 74% → shrunk (15 + 88.8) / 140 = 74.1
  const e = S.markets['Over 1.5'];
  assert.equal(e.freq_pct, 74.1);
  assert.deepEqual(e.raw_ci, G.over_under_btts.over.find((o) => o.line === 1.5).wilson_ci_95_pct);
  assert.deepEqual(e.ci, wilson(15 + 120 * 0.74, 140));
  // Valoarea calibrată stă în propriul interval (înainte: 76.1 vs [76.4, 99.1]).
  for (const [sel, m] of Object.entries(S.markets)) {
    if (m.calibrated && m.ci) assert.ok(m.ci[0] <= m.freq_pct && m.freq_pct <= m.ci[1], sel);
  }
  // Complementul inversează ambele intervale.
  const u = S.markets['Under 1.5'];
  assert.ok(u.raw_ci && u.ci[0] <= u.freq_pct && u.freq_pct <= u.ci[1]);
});

test('sample_size ≠ suma sample_matches → avertisment, n rămâne cel declarat', () => {
  const M = JSON.parse(readFileSync(new URL('./fixtures/granular-one-sided-mirandes.json', import.meta.url), 'utf8'));
  const s = granularSheet(M);
  assert.ok(s.warnings.some((w) => /sample_size \(11\) ≠ suma sample_matches \(10\)/.test(w)));
  assert.equal(s.markets['Over 0.5'].n, 11);
  assert.deepEqual(s.markets['Over 0.5'].n_mismatch, { sample_size: 11, sample_matches: 10 });
});

test('complementul răstoarnă și componentele: BTTS No are media ligii pentru „Nu"', () => {
  assert.equal(S.markets['BTTS No'].league_pct, 47.9);
  assert.equal(S.markets['BTTS Yes'].league_pct, 52.1);
  const o = S.markets['Over 2.5'], u = S.markets['Under 2.5'];
  if (u.source.endsWith('(complement)')) assert.equal(u.home_pct, 100 - o.home_pct);
});

test('ora de start schimbată fără ora veche: fără „?", cu data schimbării', () => {
  const s = granularSheet({ ...G, kickoff_changed_at: '2026-12-08T10:00:00Z', previous_match_date: null });
  const w = s.warnings.find((x) => /ora de start/.test(x));
  assert.ok(w && !/\(\? →/.test(w) && /2026-12-08T10:00:00Z/.test(w), w);
});

test('granularCheck: LINE_AGAINST exclude doar fără confirmare din rezumat', () => {
  // Under 2.5 calibrat 47.1%, n=20; noi 60%
  const a = granularCheck(S, { selection: 'Under 2.5', prob: 0.6 });
  assert.equal(a.signals.find((x) => x.code === 'GRANULAR_LINE_AGAINST')?.severity, 'exclude');
  const b = granularCheck(S, { selection: 'Under 2.5', prob: 0.6, aligned: true });
  assert.equal(b.signals.find((x) => x.code === 'GRANULAR_LINE_AGAINST')?.severity, 'downgrade');
});
