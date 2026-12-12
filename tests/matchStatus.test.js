import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statusBlockReason, statusExclusions, settleBlock } from '../src/bot/matchStatus.js';

test('statusBlockReason: TIMED/SCHEDULED trec, CANCELLED/POSTPONED/început nu, lipsa e prudentă', () => {
  assert.equal(statusBlockReason('TIMED'), null);
  assert.equal(statusBlockReason('scheduled'), null);
  assert.match(statusBlockReason('CANCELLED'), /nu se mai joacă.*CANCELLED/);
  assert.match(statusBlockReason('POSTPONED'), /POSTPONED/);
  assert.match(statusBlockReason('IN_PLAY'), /început/);
  assert.match(statusBlockReason('FINISHED'), /terminat/);
  assert.match(statusBlockReason(undefined), /necunoscut/);
});

test('statusExclusions: scoate anulatele și ce nu s-a putut citi (12 dec 2026: Corvinul CANCELLED)', () => {
  const by = new Map([
    ['liga-i-corvinul-hunedoara-vs-botosani-2026-12-12', { status: 'CANCELLED' }],
    ['ligue-1-brest-vs-troyes-2026-12-12', { status: 'TIMED' }],
    ['x', { error: 'HTTP 500' }],
  ]);
  const ex = statusExclusions(['liga-i-corvinul-hunedoara-vs-botosani-2026-12-12', 'ligue-1-brest-vs-troyes-2026-12-12', 'x', 'y', 'x'], by);
  assert.deepEqual([...ex.keys()], ['liga-i-corvinul-hunedoara-vs-botosani-2026-12-12', 'x', 'y']);
  assert.match(ex.get('x'), /HTTP 500/);
  assert.equal(ex.get('y'), 'status necitit');
  // Merge și cu un obiect simplu.
  assert.equal(statusExclusions(['a'], { a: { status: 'TIMED' } }).size, 0);
});

test('settleBlock: doar FINISHED se reglează; CANCELLED nu devine void automat (Corvinul jucat 2–1)', () => {
  assert.equal(settleBlock('FINISHED'), null);
  assert.equal(settleBlock('CANCELLED').verdict, 'nerezolvat');
  assert.match(settleBlock('CANCELLED').reason, /void/);
  assert.equal(settleBlock('POSTPONED').verdict, 'nerezolvat');
  assert.equal(settleBlock(null).verdict, 'nerezolvat');
  assert.equal(settleBlock('AWARDED').verdict, 'nerezolvat');
});
