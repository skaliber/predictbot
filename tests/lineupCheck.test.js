import test from 'node:test';
import assert from 'node:assert/strict';
import { rotationCheck, shape, goalsShapeSignal } from '../src/bot/lineupCheck.js';

const prev = ['Dominik Kotarski', 'Moris Valinčić', 'Sergi Domínguez', 'Scott McKenna', 'Bruno Goda', 'Josip Mišić',
  'Dani Rodríguez', 'Lukas Kačavenda', 'Luka Stojković', 'Arbër Hoxha', 'Dion Drena Beljo'];

test('rotationCheck: Dinamo 6 dec 2026 — 4 schimbări, nu e rotație mare', () => {
  const now = ['Dominik Kotarski', 'Moris Valincic', 'Sergi Domínguez', 'Niko Galešić', 'Bruno Goda', 'Josip Mišić',
    'Fran Topić', 'Luka Stojković', 'Luka Ivanušec', 'Mislav Oršić', 'Dion Drena Beljo'];
  const r = rotationCheck(prev, now);
  assert.equal(r.changes, 4);
  assert.equal(r.level, 'medium');
  assert.equal(r.no_1x2, false);
  assert.ok(r.out.includes('Scott McKenna') && r.in.includes('Mislav Oršić'));
});

test('rotationCheck: ≥5 schimbări = heavy, fără 1X2', () => {
  const now = [...prev.slice(0, 6), 'A One', 'B Two', 'C Three', 'D Four', 'E Five'];
  const r = rotationCheck(prev, now);
  assert.equal(r.changes, 5);
  assert.equal(r.no_1x2, true);
  assert.equal(rotationCheck(prev, prev).level, 'none');
  assert.equal(rotationCheck([], prev), null);
});

test('shape și goalsShapeSignal: 5 fundași / un vârf susțin Sub', () => {
  assert.deepEqual(shape('5-3-2'), { defenders: 5, forwards: 2 });
  assert.deepEqual(shape('4-2-3-1'), { defenders: 4, forwards: 1 });
  assert.equal(shape('?'), null);
  // Loko–Levski 6 dec 2026: 5-3-2 vs 4-2-3-1 → Sub susținut
  assert.equal(goalsShapeSignal('under', '5-3-2', '4-2-3-1'), 'susține');
  assert.equal(goalsShapeSignal('over', '5-3-2', '4-2-3-1'), 'slăbește');
  assert.equal(goalsShapeSignal('under', '3-4-3', '4-3-3'), 'slăbește');
  assert.equal(goalsShapeSignal('under', '4-4-2', '4-4-2'), 'neutru');
});

test('rotationCheck: omonimii (Iñaki și Nico Williams) nu se contopesc — 5 schimbări rămân 5', () => {
  const ath = ['Unai Simón', 'Óscar de Marcos', 'Dani Vivian', 'Aitor Paredes', 'Yuri Berchiche', 'Mikel Vesga',
    'Oihan Sancet', 'Iñaki Williams', 'Nico Williams', 'Gorka Guruzeta', 'Alex Berenguer'];
  // ies Iñaki Williams + alți 4; Nico Williams rămâne
  const now = ['Unai Simón', 'Óscar de Marcos', 'Dani Vivian', 'Aitor Paredes', 'Yuri Berchiche', 'Mikel Jauregizar',
    'Unai Gómez', 'Álex Padilla', 'Nico Williams', 'Maroan Sannadi', 'Robert Navarro'];
  const r = rotationCheck(ath, now);
  assert.equal(r.changes, 5);
  assert.equal(r.no_1x2, true);
  assert.ok(r.out.includes('Iñaki Williams') && !r.out.includes('Nico Williams'));
  // numele de familie rămâne rezervă când e unic: „M. Vesga" = „Mikel Vesga"
  const short = rotationCheck(ath, ath.map((n) => (n === 'Mikel Vesga' ? 'M. Vesga' : n)));
  assert.equal(short.changes, 0);
  // dar nu când e dublu: „Williams" singur nu se poate atribui
  const amb = rotationCheck(ath, ath.map((n) => (n === 'Iñaki Williams' ? 'I. Williams' : n)));
  assert.equal(amb.changes, 1);
});

import { marketFamily, styleOf, lineupRisk, cashoutFairValue, cashoutVerdict } from '../src/bot/lineupCheck.js';

const xi = (prefix, n = 11) => Array.from({ length: n }, (_, i) => `${prefix} Player${String.fromCharCode(97 + i)}`);
const rot = (base, k) => [...base.slice(0, 11 - k), ...Array.from({ length: k }, (_, i) => `New Rotated${String.fromCharCode(97 + i)}`)];

test('marketFamily: rezultat, goluri, BTTS, restul', () => {
  assert.equal(marketFamily('1X'), 'result');
  assert.equal(marketFamily('Under 4.5'), 'under');
  assert.equal(marketFamily('Over 0.5'), 'over');
  assert.equal(marketFamily('BTTS Da'), 'btts');
  assert.equal(marketFamily('Cornere Peste 9.5'), 'other');
});

test('styleOf: 5 fundași / un vârf = defensiv, 3 fundași / 3 vârfuri = ofensiv', () => {
  assert.equal(styleOf('5-4-1'), 'defensiv');
  assert.equal(styleOf('3-4-3'), 'ofensiv');
  assert.equal(styleOf('4-4-2'), 'echilibrat');
  assert.equal(styleOf('?'), null);
});

test('lineupRisk: Sub 4.5, 5 schimbări la un oaspete → risc high pe goluri, nu doar pe 1X2', () => {
  const home = xi('H'), away = xi('A');
  const r = lineupRisk({
    selection: 'Under 4.5',
    baseline: { home: { formation: '4-2-3-1', starters: home }, away: { formation: '4-2-3-1', starters: away } },
    observed: { home: { formation: '4-2-3-1', starters: rot(home, 1) }, away: { formation: '4-2-3-1', starters: rot(away, 5) } },
  });
  assert.equal(r.level, 'high');
  assert.equal(r.invalid, false);
  assert.equal(r.teams.away.rotation.changes, 5);
  // rotație pe o echipă, stil neschimbat: se spune riscul, dar cashout-ul neverificat nu se sugerează
  assert.equal(r.cashout.suggest, false);
  assert.ok(r.reasons.some((x) => x.includes('5 schimbări')));
});

test('lineupRisk: ultimul XI defensiv + rotație masivă + trece pe ofensiv → Sub: high și cashout de verificat', () => {
  const home = xi('H'), away = xi('A');
  const r = lineupRisk({
    selection: 'Under 2.5',
    baseline: { home: { formation: '5-4-1', starters: home }, away: { formation: '4-4-2', starters: away } },
    observed: { home: { formation: '3-4-3', starters: rot(home, 6) }, away: { formation: '4-4-2', starters: away } },
  });
  assert.equal(r.level, 'high');
  assert.equal(r.teams.home.style_from, 'defensiv');
  assert.equal(r.teams.home.style_to, 'ofensiv');
  assert.equal(r.cashout.suggest, true);
  assert.equal(r.cashout.verified, false);
  assert.ok(r.cashout.must_verify.length >= 2);
});

test('lineupRisk: rotație pe ambele echipe = semnal contrar și pe Peste', () => {
  const home = xi('H'), away = xi('A');
  const r = lineupRisk({
    selection: 'Over 2.5',
    baseline: { home: { formation: '4-3-3', starters: home }, away: { formation: '4-3-3', starters: away } },
    observed: { home: { formation: '4-3-3', starters: rot(home, 5) }, away: { formation: '4-3-3', starters: rot(away, 6) } },
  });
  assert.equal(r.level, 'high');
  assert.equal(r.cashout.suggest, true);
});

test('lineupRisk: rezultat pe echipa aleasă cu rotație masivă = invalid; pe cealaltă echipă nu', () => {
  const home = xi('H'), away = xi('A');
  const base = { home: { formation: '4-4-2', starters: home }, away: { formation: '4-4-2', starters: away } };
  const obs = { home: { formation: '4-4-2', starters: home }, away: { formation: '4-4-2', starters: rot(away, 6) } };
  assert.equal(lineupRisk({ selection: '1X', pickedSide: 'away', baseline: base, observed: obs }).invalid, true);
  const r = lineupRisk({ selection: '1X', pickedSide: 'home', baseline: base, observed: obs });
  assert.equal(r.invalid, false);
  assert.equal(r.level, 'none');
});

test('lineupRisk: fără schimbări = none, fără cashout', () => {
  const home = xi('H'), away = xi('A');
  const x = { home: { formation: '4-4-2', starters: home }, away: { formation: '4-4-2', starters: away } };
  const r = lineupRisk({ selection: 'Under 4.5', baseline: x, observed: x });
  assert.equal(r.level, 'none');
  assert.equal(r.cashout.suggest, false);
});

test('cashoutFairValue / cashoutVerdict: valoare corectă = miză × cotă × șansa de acum', () => {
  assert.equal(cashoutFairValue({ stake: 50, placedOdds: 2, probNow: 0.4 }), 40);
  assert.equal(cashoutVerdict({ stake: 50, placedOdds: 2, probNow: 0.4, offered: 45 }).worth_it, true);
  assert.equal(cashoutVerdict({ stake: 50, placedOdds: 2, probNow: 0.4, offered: 35 }).worth_it, false);
  const v = cashoutVerdict({ stake: 50, placedOdds: 2 });
  assert.equal(v.verified, false);
  assert.equal(v.worth_it, null);
});

test('lineupRisk: Petrolul–Voluntari 19 dec 2026 — 1 schimbare + 4-2-3-1 → 4-4-2 la gazde și 5 schimbări la oaspeți: high, cashout de verificat', () => {
  const home = xi('H'), away = xi('A');
  const r = lineupRisk({
    selection: 'Under 4.5',
    baseline: { home: { formation: '4-2-3-1', starters: home }, away: { formation: '4-2-3-1', starters: away } },
    observed: { home: { formation: '4-4-2', starters: rot(home, 1) }, away: { formation: '4-2-3-1', starters: rot(away, 5) } },
  });
  assert.equal(r.level, 'high');
  assert.equal(r.teams.home.style_from, 'defensiv');
  assert.equal(r.teams.home.style_to, 'echilibrat');
  assert.equal(r.cashout.suggest, true);
  assert.equal(r.cashout.verified, false);
});
