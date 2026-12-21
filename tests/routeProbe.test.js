import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { probeRoutes, classify, toAvailability } from '../src/routes/probe.js';

const FIX = JSON.parse(readFileSync(new URL('./fixtures/route-probe-sample.json', import.meta.url), 'utf8'));
const ROUTES = [
  { id: 'get_match_totals', path: '/matches/{slug}/totals' },
  { id: 'get_match_granular_stats', path: '/matches/{slug}/granular-stats' },
  { id: 'get_match_corner_card_trends', path: '/matches/{slug}/corner-card-trends' },
  { id: 'get_match_ml_1x2', path: '/matches/{slug}/ml-1x2' },
  { id: 'get_match_lab', path: '/matches/{slug}/lab' },
];
const fixtureCall = (log = []) => async (id, { slug }) => {
  log.push(id);
  const body = FIX.responses[`${id}:${slug}`];
  if (body?.__status) { const e = new Error('http'); e.status = body.__status; throw e; }
  if (body === undefined) { const e = new Error('lipsă'); e.status = 404; throw e; }
  return body;
};

test('calibration_gate și not_computed apar cu motiv, nu „lipsă”', async () => {
  const r = await probeRoutes({ leagues: FIX.leagues, routes: ROUTES, call: fixtureCall() });
  const t = r.routes.get_match_totals;
  assert.equal(t.leagues_tested, 3);
  assert.equal(t.ok, 3); // goals răspunde
  assert.equal(t.partial, 3);
  assert.ok(t.reasons.not_computed >= 2 && t.reasons.calibration_gate >= 1);
  assert.match(t.per_league['Super Lig'], /calibration_gate/);
  assert.equal(r.routes.get_match_corner_card_trends.ok, 3);
});

test('404 ⇒ unavailable cu motiv not_found; lab fără modele ⇒ no_models; granular gol ⇒ empty_payload', async () => {
  const r = await probeRoutes({ leagues: FIX.leagues, routes: ROUTES, call: fixtureCall() });
  const ml = r.routes.get_match_ml_1x2;
  assert.equal(ml.ok, 2);
  assert.equal(ml.unavailable, 1);
  assert.deepEqual(ml.reasons, { not_found: 1 });
  assert.equal(ml.per_league['Azerbaijan Premier League'], 'not_found');
  assert.deepEqual(r.routes.get_match_lab.reasons, { no_models: 3 });
  assert.deepEqual(r.routes.get_match_granular_stats.reasons, { empty_payload: 3 });
  assert.deepEqual(toAvailability(ml), { leagues_tested: 3, ok: 2, unavailable: 1, reasons: { not_found: 1 } });
});

test('fără id ⇒ not_probed: no_id, fără apel', async () => {
  const log = [];
  const routes = [{ id: 'get_league', path: '/leagues/{id}' }, { id: 'get_fs_referee', path: '/fs/referees/{fsRefereeId}' }, { id: 'get_team_squad', path: '/teams/{slug}/squad' }];
  const r = await probeRoutes({ leagues: FIX.leagues, routes, call: fixtureCall(log) });
  assert.deepEqual(log, []);
  for (const id of ['get_league', 'get_fs_referee', 'get_team_squad']) {
    assert.equal(r.routes[id].not_probed, 3);
    assert.equal(r.routes[id].leagues_tested, 0);
    assert.equal(r.routes[id].per_league['Super Lig'], 'no_id');
  }
});

test('cu id-uri: apelează o dată pe ligă; ruta globală (health_check) o singură dată', async () => {
  const log = [];
  const leagues = FIX.leagues.map((l, i) => ({ ...l, matches: l.matches.map((m) => ({ ...m, ids: { league_id: i + 1, fsRefereeId: 9 } })) }));
  const call = async (id) => { log.push(id); return { data: { ok: true } }; };
  const r = await probeRoutes({ leagues, routes: [{ id: 'get_league', path: '/leagues/{id}' }, { id: 'health_check', path: '/health' }], call });
  assert.equal(log.filter((x) => x === 'get_league').length, 3);
  assert.equal(log.filter((x) => x === 'health_check').length, 1);
  assert.equal(r.routes.health_check.ok, 1);
});

test('oprire la 429 și la maxCalls', async () => {
  let n = 0;
  const call = async () => { n += 1; if (n === 2) { const e = new Error('429'); e.status = 429; throw e; } return { data: { x: 1 } }; };
  const r = await probeRoutes({ leagues: FIX.leagues, routes: ROUTES, call });
  assert.equal(r.stopped, '429');
  assert.equal(r.calls, 2);
  const limited = await probeRoutes({ leagues: FIX.leagues, routes: ROUTES, call: fixtureCall(), maxCalls: 4 });
  assert.equal(limited.stopped, 'max_calls');
  assert.equal(limited.calls, 4);
});

test('cache: al doilea apel nu mai lovește rețeaua', async () => {
  const store = new Map();
  const cache = { get: (k) => store.get(k), set: (k, v) => store.set(k, v) };
  const log = [];
  await probeRoutes({ leagues: FIX.leagues, routes: ROUTES, call: fixtureCall(log), cache });
  const first = log.length;
  await probeRoutes({ leagues: FIX.leagues, routes: ROUTES, call: fixtureCall(log), cache });
  assert.equal(log.length, first);
});

test('classify: admin_scope_only și available:false cu motiv', () => {
  assert.deepEqual(classify({ data: { provider_fields: 'admin_scope_only' } }), { ok: false, reason: 'admin_scope_only', partial: [] });
  assert.equal(classify({ available: false, reason: 'calibration_gate' }).reason, 'calibration_gate');
  assert.equal(classify({ data: { a: 1 } }).ok, true);
});

test('429 lasă rezultatul parțial: rutele neajunse nu au ligi testate', async () => {
  let n = 0;
  const call = async () => { n += 1; if (n === 4) { const e = new Error('429'); e.status = 429; throw e; } return { data: { x: 1 } }; };
  const r = await probeRoutes({ leagues: FIX.leagues, routes: ROUTES, call });
  assert.equal(r.stopped, '429');
  assert.equal(r.routes.get_match_totals.leagues_tested, 3);
  assert.equal(r.calls, 4); // a 4-a cerere primește 429 și oprește proba
  assert.equal(r.routes.get_match_lab.leagues_tested, 0);
});

test('rută pe echipă: folosește teamSlug, nu slug-ul meciului; fără el ⇒ no_id', async () => {
  const seen = [];
  const call = async (id, { slug }) => { seen.push(slug); return { data: { ok: 1 } }; };
  const leagues = [{ name: 'L', matches: [{ slug: 'meci-1', teamSlug: 'echipa-a' }] }, { name: 'M', matches: [{ slug: 'meci-2' }] }];
  const r = await probeRoutes({ leagues, routes: [{ id: 'get_team_standings', path: '/teams/{slug}/standings' }], call });
  assert.deepEqual(seen, ['echipa-a']);
  assert.equal(r.routes.get_team_standings.ok, 1);
  assert.equal(r.routes.get_team_standings.per_league.M, 'no_id');
});

test('leaguesByRoute: ruta post-meci se probează pe meciuri terminate', async () => {
  const seen = [];
  const call = async (id, { slug }) => { seen.push(slug); return { data: { ok: 1 } }; };
  const finished = [{ name: 'L', matches: [{ slug: 'terminat-1' }] }];
  await probeRoutes({ leagues: FIX.leagues, routes: [{ id: 'get_post_match_report', path: '/matches/{slug}/post-match-report' }], call, leaguesByRoute: { get_post_match_report: finished } });
  assert.deepEqual(seen, ['terminat-1']);
});

test('cache: erorile 5xx / 429 nu se țin minte, 404 da; motivele de eroare sunt cu litere mici', async () => {
  const store = new Map();
  const cache = { get: (k) => store.get(k), set: (k, v) => store.set(k, v) };
  const leagues = [{ name: 'L', matches: [{ slug: 'a' }] }];
  const route = [{ id: 'get_match_totals', path: '/matches/{slug}/totals' }];
  const err = (status, code) => async () => { const e = new Error('x'); e.status = status; e.code = code; throw e; };
  await probeRoutes({ leagues, routes: route, call: err(500), cache });
  assert.equal(store.size, 0);
  const r = await probeRoutes({ leagues, routes: route, call: err(400, 'BAD_REQUEST'), cache });
  assert.equal(store.size, 1);
  assert.deepEqual(r.routes.get_match_totals.reasons, { bad_request: 1 });
});
