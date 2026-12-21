import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as sources from '../src/routes/sources.js';
import * as df from '../src/dataFetcher.js';
import { ApiError } from '../src/dataFetcher.js';

const CASES = [
  ['getMatchAiAnalyses', ['m-1'], '/matches/m-1/ai-analyses'],
  ['getMatchBatchSimulations', ['m-1'], '/matches/m-1/batch-simulations'],
  ['getTeamPlayers', ['t-1'], '/teams/t-1/players'],
  ['getTeamSquad', ['t-1'], '/teams/t-1/squad'],
  ['getTeamStandings', ['t-1'], '/teams/t-1/standings'],
  ['listTeamMatches', ['t-1'], '/teams/t-1/matches'],
];

const mk = (impl) => {
  const calls = [];
  const request = async (path, opts) => { calls.push({ path, opts }); return impl(path); };
  const orNull = (p) => p.catch((e) => { if (e instanceof ApiError && e.status === 404) return null; throw e; });
  return { calls, s: sources.makeSources({ request, orNull }) };
};

for (const [fn, args, path] of CASES) {
  test(`T128: ${fn} cheamă ${path}`, async () => {
    const { s, calls } = mk(() => ({ ok: true }));
    assert.deepEqual(await s[fn](...args), { ok: true });
    assert.equal(calls[0].path, path);
  });
  test(`T128: ${fn} dă null pe 404 și aruncă pe alte erori`, async () => {
    assert.equal(await mk(() => { throw new ApiError('nu există', { status: 404 }); }).s[fn](...args), null);
    await assert.rejects(mk(() => { throw new ApiError('boom', { status: 500 }); }).s[fn](...args), /boom/);
  });
}

test('T128: slug-ul e codat în cale', async () => {
  const { s, calls } = mk(() => ({}));
  await s.getTeamSquad('a/b c');
  assert.equal(calls[0].path, '/teams/a%2Fb%20c/squad');
});

test('T128: healthCheck nu ascunde un 404 (nu e rută de date)', async () => {
  const { s, calls } = mk(() => ({ status: 'ok' }));
  assert.deepEqual(await s.healthCheck(), { status: 'ok' });
  assert.equal(calls[0].path, '/health');
  await assert.rejects(mk(() => { throw new ApiError('nu există', { status: 404 }); }).s.healthCheck(), /nu există/);
});

test('T128: cele 4 re-exporturi C sunt identice cu fetcherele din dataFetcher', () => {
  for (const n of ['getLeague', 'getLeagueSeason', 'listFsLeagues', 'getFsReferee']) assert.equal(sources[n], df[n], n);
});

test('T128: exporturile numite sunt legate la valorile implicite', () => {
  for (const n of ['getMatchAiAnalyses', 'getMatchBatchSimulations', 'getTeamPlayers', 'getTeamSquad', 'getTeamStandings', 'listTeamMatches', 'healthCheck']) assert.equal(typeof sources[n], 'function', n);
});

import { refereeCaution, compactReferee } from '../src/bot/routeSources.js';
test('arbitru fără medie cunoscută: caution fără cifră inventată; media ignoră sezoanele fără cards_overall; idempotent', () => {
  const ok = (data) => ({ status: 'ok', data });
  for (const d of [{ name: 'X', seasons: [] }, { name: 'X', seasons: [{ stats: { appearances_overall: 0, cards_overall: 0 } }] }]) {
    const c = refereeCaution('Cards Over 4.5', { get_fs_referee: ok(d) });
    assert.ok(!/cartonașe\/meci/.test(c), c);
  }
  const d = { name: 'X', bio: { age: 0 }, seasons: [{ stats: { appearances_overall: 3, cards_overall: null } }, { stats: { appearances_overall: 2, cards_overall: 10 } }] };
  const c = compactReferee(d);
  assert.equal(c.cards_per_match, 5);
  assert.equal(c.age, null);
  assert.deepEqual(compactReferee(c), c);
});
