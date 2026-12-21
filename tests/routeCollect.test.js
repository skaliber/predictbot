import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectMatchRoutes, collectDayRoutes, preflightHealth, MATCH_ROUTES } from '../src/bot/routeCollect.js';
import { ApiError } from '../src/dataFetcher.js';

const DATA = JSON.parse(readFileSync(new URL('./fixtures/footystats/match-data.json', import.meta.url), 'utf8'));
const mkSources = (over = {}) => {
  const calls = [];
  const rec = (name, ret) => (...a) => { calls.push([name, ...a]); return Promise.resolve(typeof ret === 'function' ? ret(...a) : ret); };
  const names = ['getMatchAiAnalyses', 'getMatchBatchSimulations', 'getTeamPlayers', 'getTeamSquad', 'getTeamStandings', 'listTeamMatches', 'getLeague', 'getLeagueSeason', 'getFsReferee', 'listFsLeagues', 'healthCheck'];
  const s = Object.fromEntries(names.map((n) => [n, rec(n, { ok: n })]));
  return { calls, s: { ...s, ...Object.fromEntries(Object.entries(over).map(([k, v]) => [k, rec(k, v)])) } };
};

test('T130: fiecare rută per meci se cheamă cu parametrii rezolvați din /matches/{slug}/data', async () => {
  const { s, calls } = mkSources();
  const r = await collectMatchRoutes({ sources: s, slug: 'serie-a-x-vs-y-2026-12-21', matchData: DATA });
  const names = calls.map((c) => c[0]);
  for (const n of ['getMatchAiAnalyses', 'getMatchBatchSimulations', 'getLeague', 'getLeagueSeason', 'getFsReferee']) assert.ok(names.includes(n), n);
  for (const n of ['getTeamPlayers', 'getTeamSquad', 'getTeamStandings']) assert.equal(names.filter((x) => x === n).length, 2, `${n} pe ambele echipe`);
  // listTeamMatches cere `status`: upcoming + finished pe fiecare echipă
  const ltm = calls.filter((c) => c[0] === 'listTeamMatches');
  assert.equal(ltm.length, 4);
  assert.deepEqual(ltm.map((c) => c[2].status).sort(), ['finished', 'finished', 'upcoming', 'upcoming']);
  assert.deepEqual(Object.keys(r.routes.list_team_matches.home.data).sort(), ['finished', 'upcoming']);
  assert.deepEqual(calls.find((c) => c[0] === 'getLeague').slice(1), [DATA.league.public_id]);
  assert.deepEqual(calls.find((c) => c[0] === 'getLeagueSeason').slice(1), [DATA.league.public_id, DATA.league.fs_season_id]);
  assert.deepEqual(calls.find((c) => c[0] === 'getFsReferee').slice(1), [DATA.referee.fs_referee_id]);
  assert.ok(calls.some((c) => c[0] === 'getTeamSquad' && c[1] === DATA.home.slug));
  assert.equal(r.routes.get_league.status, 'ok');
  assert.equal(r.routes.get_team_squad.home.status, 'ok');
  assert.equal(r.routes.get_team_squad.away.status, 'ok');
  assert.equal(Object.keys(MATCH_ROUTES).length, Object.keys(r.routes).length);
});

test('T130: parametru nerezolvabil ⇒ unavailable cu motivul no_id, fără apel', async () => {
  const { s, calls } = mkSources();
  const md = { ...DATA, referee: null, league: { ...DATA.league, fs_season_id: null } };
  const r = await collectMatchRoutes({ sources: s, slug: 'a-vs-b', matchData: md });
  assert.deepEqual(r.routes.get_fs_referee, { status: 'unavailable', reason: 'no_id' });
  assert.deepEqual(r.routes.get_league_season, { status: 'unavailable', reason: 'no_id' });
  assert.ok(!calls.some((c) => c[0] === 'getFsReferee' || c[0] === 'getLeagueSeason'));
});

test('T130: fără /data (null) ⇒ rutele cu id nerezolvabil sunt unavailable, cele pe slug rulează', async () => {
  const { s, calls } = mkSources();
  const r = await collectMatchRoutes({ sources: s, slug: 'a-vs-b', matchData: null });
  assert.equal(r.routes.get_league.reason, 'no_id');
  assert.equal(r.routes.get_match_batch_simulations.status, 'ok');
  assert.ok(calls.some((c) => c[0] === 'getMatchBatchSimulations'));
});

test('T130: 404 (null) ⇒ unavailable not_found; eroarea unei rute nu oprește celelalte', async () => {
  const { s } = mkSources({ getMatchAiAnalyses: () => null, getMatchBatchSimulations: () => { throw new ApiError('boom', { status: 500, code: 'X' }); } });
  const r = await collectMatchRoutes({ sources: s, slug: 'a-vs-b', matchData: DATA });
  assert.deepEqual(r.routes.get_match_ai_analyses, { status: 'unavailable', reason: 'not_found' });
  assert.equal(r.routes.get_match_batch_simulations.status, 'failed');
  assert.match(r.routes.get_match_batch_simulations.reason, /500/);
  assert.equal(r.routes.get_league.status, 'ok');
});

test('T130: collectDayRoutes scrie routes-day.json (ligile FS + health), fără rețea', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rd-'));
  const { s, calls } = mkSources();
  const r = await collectDayRoutes({ sources: s, date: '2026-12-21', dir });
  assert.deepEqual(calls.map((c) => c[0]).sort(), ['healthCheck', 'listFsLeagues']);
  const file = join(dir, 'routes-day.json');
  assert.ok(existsSync(file));
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).routes.list_fs_leagues.status, 'ok');
  assert.equal(r.date, '2026-12-21');
});

test('T132: preflightHealth oprește cu mesaj când health_check cade, trece când răspunde', async () => {
  const bad = await preflightHealth({ healthCheck: () => Promise.reject(new ApiError('conn', { status: 503 })) });
  assert.equal(bad.ok, false);
  assert.match(bad.message, /API-ul nu răspunde/);
  const bad2 = await preflightHealth({ healthCheck: () => Promise.resolve({ status: 'down' }) });
  assert.equal(bad2.ok, false);
  const good = await preflightHealth({ healthCheck: () => Promise.resolve({ status: 'ok' }) });
  assert.equal(good.ok, true);
});
