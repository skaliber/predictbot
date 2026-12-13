import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSecrets, missingSecrets } from '../src/lib/secrets.js';

const FULL = { PREDICT_KEY: 'a', FIVE_DOLLAR_APIKEY: 'b', PLAYERELO_API_KEY: 'c' };

test('cu toate cheile în mediu nu se cheamă serverul', () => {
  const r = loadSecrets(FULL, { run: () => { throw new Error('nu trebuie'); } });
  assert.equal(r.source, 'env');
});

test('de pe local ia doar cheile lipsă, prin SSH; mediul câștigă', () => {
  let called;
  const r = loadSecrets({ PREDICT_KEY: 'local' }, { exists: () => false, run: (cmd) => { called = cmd; return JSON.stringify(FULL); } });
  assert.equal(called, 'ssh');
  assert.equal(r.env.PREDICT_KEY, 'local');
  assert.deepEqual(r.loaded, ['FIVE_DOLLAR_APIKEY', 'PLAYERELO_API_KEY']);
});

test('pe server citește direct, fără SSH', () => {
  let called;
  loadSecrets({}, { exists: () => true, run: (cmd) => { called = cmd; return JSON.stringify(FULL); } });
  assert.equal(called, 'node');
});

test('eroarea nu conține ieșirea comenzii', () => {
  assert.throws(() => loadSecrets({}, { exists: () => false, run: () => { throw Object.assign(new Error('pc_live_secret'), { status: 255 }); } }),
    (e) => !e.message.includes('pc_live') && /255/.test(e.message));
});

test('o cheie lipsă din secret-manager oprește', () => {
  assert.throws(() => loadSecrets({}, { exists: () => true, run: () => JSON.stringify({ FIVE_DOLLAR_APIKEY: 'a' }) }), /PREDICT_KEY/);
  assert.equal(loadSecrets({}, { exists: () => true, run: () => JSON.stringify({ PREDICT_KEY: 'a' }) }).env.PREDICT_KEY, 'a');
  assert.deepEqual(missingSecrets({ PREDICT_KEY: ' ' }).length, 3);
});
