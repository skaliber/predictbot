import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate } from '../src/lib/schema.js';
import { schema } from '../src/lib/betsApi.js';
import { detailStep } from '../src/bot/betsPayloads.js';
import { teamsOf } from '../src/bot/teamData.js';

const KO = '2026-12-14T19:45:00.000Z';
const played = (date, league_name) => ({ league_name, status: 'FINISHED', match_date: date, home_name: 'A', away_name: 'B' });
const stats = { matches: [
  played('2026-11-29T19:45:00Z', 'Serie A'),       // 15 zile: în afara ferestrei
  played('2026-12-10T19:45:00Z', 'UEFA Champions League'), // 4 zile: ultimul
  played('2026-12-06T19:45:00Z', 'Serie A'),       // 8 zile
] };
const http = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
const api = (over = {}) => ({ getTeam: async () => ({ form: { last10: 'WWL' }, key_facts: { matches: 21 } }),
  getTeamTrends: async () => ({ groups: [{ lines: [{ text: 'A marcat în 8 din 10.' }, { text: 'Bookmakers see them as favourites.' }] }] }),
  getTeamStats: async () => stats, ...over });
const match = { home: 'Juventus FC', away: 'AC Monza', kickoff_at: KO };
const detail = (teams) => detailStep({ granular_source: 'predictcamp' }, 'detail', teams).payload;

test('zile de pauză și meciuri din 14 zile, față de startul din rulare', async () => {
  const asked = [];
  const t = await teamsOf(match, api({ getTeam: async (s) => { asked.push(s); return {}; } }));
  assert.deepEqual(asked, ['juventus-fc', 'ac-monza']);
  assert.equal(t.home.fatigue.rest_days, 4);
  assert.equal(t.home.fatigue.matches_last_14d, 2);
  assert.equal(t.home.fatigue.last_match.competition, 'UEFA Champions League');
  const p = detail(t);
  assert.deepEqual(validate(schema('step-detail'), p), []);
  assert.doesNotMatch(JSON.stringify(p.teams), /favourites/);
  assert.deepEqual(p.teams.home.trends, ['A marcat în 8 din 10.']);
});

test('fără fișă = null explicit; fără statistici = necunoscut, nu 0', async () => {
  const t = await teamsOf(match, api({
    getTeam: async (s) => { if (s === 'ac-monza') throw http(404); return {}; },
    getTeamStats: async () => { throw http(404); },
  }));
  assert.equal(t.away, null);
  assert.deepEqual([t.home.last10, t.home.fatigue.rest_days, t.home.fatigue.matches_last_14d], [null, null, null]);
  const p = detail(t);
  assert.ok('away' in p.teams);
  assert.deepEqual(validate(schema('step-detail'), p), []);
});

test('altă eroare decât 404 nu devine null și nu rămâne în cache', async () => {
  const cache = new Map();
  await assert.rejects(teamsOf(match, api({ getTeamStats: async () => { throw http(500); } }), cache), /500/);
  assert.equal((await teamsOf(match, api(), cache)).home.fatigue.rest_days, 4);
});

test('schema: client vechi trece; teams cu forma greșită e refuzat', () => {
  assert.deepEqual(validate(schema('step-detail'), { granular_source: 'missing', sheet: {} }), []);
  for (const teams of [{ home: null }, { home: null, away: {} }, { home: null, away: null, extra: 1 }, null]) {
    assert.notDeepEqual(validate(schema('step-detail'), { granular_source: 'missing', sheet: {}, teams }), [], JSON.stringify(teams));
  }
});

test('„&" din nume: 404 pe slug-ul cu „and", a doua încercare fără „and" (Brighton)', async () => {
  const asked = [];
  const m = { home: 'Brighton & Hove Albion FC', away: 'Ipswich Town FC', kickoff_at: KO };
  const t = await teamsOf(m, api({ getTeam: async (s) => { asked.push(s); if (s === 'brighton-and-hove-albion-fc') throw http(404); return {}; } }));
  assert.deepEqual(asked, ['brighton-and-hove-albion-fc', 'brighton-hove-albion-fc', 'ipswich-town-fc']);
  assert.equal(t.home.fatigue.rest_days, 4);
  assert.notEqual(t.away, null);
});

test('„and" în slug: dacă nici varianta fără „and" nu există, rămâne null explicit', async () => {
  const m = { home: 'Brighton & Hove Albion FC', away: 'Ipswich Town FC', kickoff_at: KO };
  const t = await teamsOf(m, api({ getTeam: async (s) => { if (/brighton/.test(s)) throw http(404); return {}; } }));
  assert.equal(t.home, null);
  assert.notEqual(t.away, null);
});
