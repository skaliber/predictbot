import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AH_LINES, ahSelection, parseAh, handicapDistribution, handicapEV, fairOdds, effectiveProb, handicapLadder,
} from '../src/models/handicap.js';
import { dixonColesMatrix } from '../src/models/dixonColes.js';
import { settleHandicap } from '../src/lib/asianHandicap.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);
const sumD = (d) => d.win + d.half_win + d.push + d.half_loss + d.loss;

// Matrice de test: P(1-0) = 0.5, P(0-0) = 0.3, P(0-1) = 0.2
const M = [[0.3, 0.2], [0.5, 0]];

test('DNB (linia 0): câștig 1-0, push 0-0, pierdere 0-1; cota corectă (1 − push) / câștig', () => {
  const d = handicapDistribution(M, 0, 'home');
  close(d.win, 0.5); close(d.push, 0.3); close(d.loss, 0.2);
  close(fairOdds(d), 0.7 / 0.5);
  close(effectiveProb(d), 0.5 / 0.7);
  close(handicapEV(d, 1.4), 0);
});

test('linia de sfert −0.25 gazde: 0-0 e jumătate pierdere', () => {
  const d = handicapDistribution(M, -0.25, 'home');
  close(d.win, 0.5); close(d.half_loss, 0.3); close(d.loss, 0.2);
  close(sumD(d), 1);
  // EV la cota 2: 2·0.5 + 0.5·0.3 − 1 = 0.15
  close(handicapEV(d, 2), 0.15);
  close(fairOdds(d), 0.85 / 0.5);
});

test('linia de sfert +0.25 oaspeți: 0-0 e jumătate câștig', () => {
  const d = handicapDistribution(M, 0.25, 'away');
  close(d.win, 0.2); close(d.half_win, 0.3); close(d.loss, 0.5);
  close(fairOdds(d), 0.85 / 0.35);
  // EV direct din decontare: 0.2·(o − 1) + 0.3·(o − 1)/2 − 0.5
  const o = 2.5;
  close(handicapEV(d, o), 0.2 * (o - 1) + 0.3 * (o - 1) / 2 - 0.5);
});

test('EV-ul din distribuție = media decontărilor reale (settleHandicap) pe matrice', () => {
  const m = dixonColesMatrix(1.7, 0.9, -0.05, 10);
  for (const line of [-1.75, -1, -0.5, 0, 0.75, 1.25]) {
    for (const side of ['home', 'away']) {
      const odds = 1.9;
      let ev = 0;
      for (let h = 0; h < m.length; h++) for (let a = 0; a < m.length; a++) {
        // settleHandicap ține linia din perspectiva gazdelor
        ev += m[h][a] * settleHandicap({ homeGoals: h, awayGoals: a, line: side === 'home' ? line : -line, side, odds }).profit;
      }
      close(handicapEV(handicapDistribution(m, line, side), odds), ev, 1e-12);
    }
  }
});

test('pe .5: complementul exact (AH 1 −1.5 câștig = AH 2 +1.5 pierdere), prob_eq = P(câștig)', () => {
  const m = dixonColesMatrix(1.9, 0.8, -0.04, 10);
  const h = handicapDistribution(m, -1.5, 'home');
  const a = handicapDistribution(m, 1.5, 'away');
  close(h.win, a.loss, 1e-12);
  close(h.win + a.win, 1, 1e-12);
  close(effectiveProb(h), h.win, 1e-12);
  // AH 1 −0.5 = victoria gazdelor din matrice
  let homeWin = 0;
  for (let x = 0; x < m.length; x++) for (let y = 0; y < x; y++) homeWin += m[x][y];
  close(handicapDistribution(m, -0.5, 'home').win, homeWin, 1e-12);
});

test('fiecare distribuție din scară însumează 1; liniile întregi n-au jumătăți, cele .5 n-au push', () => {
  const ladder = handicapLadder(dixonColesMatrix(1.4, 1.1, -0.05, 10));
  assert.equal(ladder.length, AH_LINES.length * 2);
  for (const r of ladder) {
    close(sumD(r), 1, 1e-9);
    if (Number.isInteger(r.line)) { assert.equal(r.half_win, 0); assert.equal(r.half_loss, 0); }
    if (Number.isInteger(r.line - 0.5)) assert.equal(r.push, 0);
  }
});

test('selecțiile au numele din externalCheck și se citesc înapoi', () => {
  assert.equal(ahSelection('home', -1.5), 'AH 1 -1.5');
  assert.equal(ahSelection('away', 0.25), 'AH 2 +0.25');
  assert.equal(ahSelection('home', 0), 'DNB 1');
  assert.deepEqual(parseAh('AH 2 +0.75'), { side: 'away', line: 0.75 });
  assert.deepEqual(parseAh('DNB 2'), { side: 'away', line: 0 });
  assert.equal(parseAh('AH 1 -1.3'), null);
  assert.equal(parseAh('Over 2.5'), null);
});

test('intrări invalide: linie care nu e multiplu de 0.25 sau parte necunoscută → null', () => {
  assert.equal(handicapDistribution(M, -0.3, 'home'), null);
  assert.equal(handicapDistribution(M, 0, 'draw'), null);
  assert.equal(handicapEV(null, 2), null);
});
