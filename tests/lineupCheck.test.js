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
