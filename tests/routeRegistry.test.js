import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validate } from '../src/lib/schema.js';
import * as fetcher from '../src/dataFetcher.js';
import { toAvailability } from '../src/routes/probe.js';
import {
  loadRegistry, loadSnapshot, validateRegistry, groupCounts, GROUP_COUNTS, FETCHER_TABLE, extractContractRoutes,
  CONTRACT_PATH, normPath, registryMarkdown,
} from '../src/lib/routeRegistry.js';

const registry = loadRegistry();
const snapshot = loadSnapshot();
const contractMd = readFileSync(CONTRACT_PATH, 'utf8');
const contract = extractContractRoutes(contractMd);
const SCHEMA = JSON.parse(readFileSync(new URL('../specs/005-data-led-weighing/contracts/route-registry.schema.json', import.meta.url), 'utf8'));
const table = {
  ...FETCHER_TABLE,
  ...Object.fromEntries(Object.entries(fetcher.FOOTYSTATS_ROUTES).map(([k, v]) => [k, { fn: v.fn.name, path: v.path }])),
};
const run = (reg = registry, snap = snapshot, sources = null, opts) => validateRegistry(reg, snap, table, contract, sources, opts);

test('registrul are 80 de intrări: 50 de unelte (20 / 14 / 16) + 30 de rute /bets', () => {
  assert.equal(registry.routes.length, 80);
  assert.deepEqual(groupCounts(registry), GROUP_COUNTS);
  assert.deepEqual(GROUP_COUNTS, { used: 20, client_unused: 14, no_client: 16, bets_server: 30 });
  assert.equal(snapshot.tools.length, 50);
  assert.equal(new Set(registry.routes.map((r) => r.id)).size, 80);
});

test('JSON-ul respectă contracts/route-registry.schema.json', () => {
  assert.deepEqual(validate(SCHEMA, registry), []);
});

test('19 rute provin din probe: 15 propuse integrate, 4 ignore (A 1 + C 7 + D 11)', () => {
  const p = registry.routes.filter((r) => r.proposed != null);
  assert.equal(p.length, 19);
  assert.equal(p.filter((r) => r.proposed === 'integrate').length, 15);
  assert.equal(p.filter((r) => r.proposed === 'ignore').length, 4);
  assert.deepEqual(['used', 'client_unused', 'no_client'].map((g) => p.filter((r) => r.group === g).length), [1, 7, 11]);
  for (const r of p) assert.ok(['probe', 'integrate', 'ignore'].includes(r.decision), r.id);
});

test('registrul comis e valid (fără rute neclasificate, dispărute sau fără consumator)', () => {
  const v = run();
  assert.deepEqual(v, { ok: true, unclassified: [], missing: [], noConsumer: [], duplicates: [], pathMismatch: [], clientMissing: [], betsUnclassified: [], betsMissing: [] });
});

test('pică când snapshot-ul are o unealtă fără intrare în registru, cu numele rutei', () => {
  const v = run(registry, { ...snapshot, tools: [...snapshot.tools, 'get_unealta_noua'] });
  assert.equal(v.ok, false);
  assert.deepEqual(v.unclassified, ['get_unealta_noua']);
});

test('pică când registrul are o unealtă dispărută din snapshot (și când se scoate o intrare)', () => {
  const v = run(registry, { ...snapshot, tools: snapshot.tools.filter((t) => t !== 'get_match_totals') });
  assert.deepEqual(v.missing, ['get_match_totals']);
  const w = run({ ...registry, routes: registry.routes.filter((r) => r.id !== 'get_match_totals') });
  assert.deepEqual(w.unclassified, ['get_match_totals']);
  assert.equal(w.ok, false);
});

test('consumator: integrate / used fără consumator pică; probe / ignore fără client trec cu null', () => {
  const strip = (id, consumer) => ({ ...registry, routes: registry.routes.map((r) => (r.id === id ? { ...r, consumer } : r)) });
  assert.deepEqual(run(strip('get_match_data', null)).noConsumer, ['get_match_data']); // used
  assert.deepEqual(run(strip('get_match_bot_predictions', '')).noConsumer, ['get_match_bot_predictions']); // integrate
  assert.deepEqual(run(strip('get_match_data', 'src/nu/exista.js')).noConsumer, ['get_match_data']);
  const planned = registry.routes.filter((r) => r.consumer === 'src/routes/sources.js').map((r) => r.id);
  assert.ok(planned.length === 11);
  assert.deepEqual(run().noConsumer, []); // src/routes/sources.js există pe disc: nu mai e nevoie de excepție
  assert.deepEqual(run(registry, snapshot, null, { exists: () => false }).noConsumer.includes('get_league'), true); // fișier lipsă ⇒ pică
  assert.deepEqual(run(registry, snapshot, []).clientMissing.sort(), [...planned].sort()); // sources.js există, dar nu exportă clientul
  assert.deepEqual(run(registry, snapshot, ['getLeague']).clientMissing.includes('get_league'), false);
  const nul = registry.routes.filter((r) => ['probe', 'ignore'].includes(r.decision) && r.group === 'no_client');
  assert.ok(nul.length > 0 && nul.every((r) => r.consumer === null));
});

test('path_verified: calea se potrivește cu FOOTYSTATS_ROUTES / FETCHER_TABLE (placeholdere normalizate)', () => {
  assert.equal(normPath('/fs/matches/{fsMatchId}'), normPath('/fs/matches/{id}'));
  for (const r of registry.routes.filter((x) => x.path_verified && x.group !== 'bets_server')) {
    const t = table[r.id];
    assert.ok(t, r.id);
    assert.equal(normPath(t.path), normPath(r.path), r.id);
    assert.equal(typeof fetcher[t.fn], 'function', `${r.id}: ${t.fn} nu e export al dataFetcher.js`);
  }
  for (const r of registry.routes.filter((x) => !x.path_verified)) assert.equal(r.group === 'no_client' || r.group === 'bets_server', true, r.id);
  const bad = { ...registry, routes: registry.routes.map((r) => (r.id === 'get_team' ? { ...r, path: '/echipe/{slug}' } : r)) };
  assert.equal(run(bad).pathMismatch.length, 1);
});

test('contract /bets: extragere + 30 de rute, cu cele 29 de metode din betsApi.js', () => {
  assert.equal(contract.length, 30);
  assert.ok(contract.includes('POST /runs/{id}/matches/{slug}/steps/{step}'));
  assert.ok(contract.includes('POST /runs/{id}/matches/{slug}/resolutions')); // din proză, adăugată explicit
  assert.ok(!contract.includes('POST /docs'));
  const bets = registry.routes.filter((r) => r.group === 'bets_server');
  assert.equal(bets.length, 30);
  assert.ok(bets.every((r) => r.id.startsWith('bets:')));
  const api = readFileSync(new URL('../src/lib/betsApi.js', import.meta.url), 'utf8');
  const methods = [...api.matchAll(/^\s{4}(\w+): /gm)].map((m) => m[1]);
  assert.equal(methods.length, 29);
  const noMethod = bets.filter((r) => r.consumer === null);
  assert.deepEqual(noMethod.map((r) => r.id), ['bets:GET /runs?date=']);
  const v = run({ ...registry, routes: registry.routes.filter((r) => r.id !== 'bets:POST /runs/{id}/close') });
  assert.deepEqual(v.betsUnclassified, ['POST /runs/{id}/close']);
});

test('rol: nicio rută lower_only nu e consumator-sursă independentă (R9)', () => {
  for (const r of registry.routes) if (r.source_role === 'lower_only') assert.notEqual(r.decision, 'keep', r.id);
});

test('registryMarkdown: o linie pe rută', () => {
  assert.equal(registryMarkdown(registry).trim().split('\n').length, 82);
});

test('SC-005: availability din registru = proba live comisă (cifrele nu se pot strica pe tăcute)', () => {
  const live = JSON.parse(readFileSync(new URL('../specs/005-data-led-weighing/data/route-probe-live.json', import.meta.url), 'utf8'));
  const withAv = registry.routes.filter((r) => r.availability);
  assert.ok(withAv.length >= 15);
  for (const r of withAv) assert.deepEqual(r.availability, toAvailability(live.routes[r.id]), r.id);
  // deciziile finale: 12 integrate, 6 ignore, 1 rămasă probe (get_fs_player: fără id în probă)
  const fin = registry.routes.filter((r) => r.proposed != null);
  const n = (d) => fin.filter((r) => r.decision === d).length;
  assert.deepEqual([n('integrate'), n('ignore'), n('probe')], [12, 6, 1]);
  assert.equal(fin.find((r) => r.decision === 'probe').id, 'get_fs_player');
});

test('registryMarkdown: rândul unei rute are consumator, decizie și disponibilitate', () => {
  const line = registryMarkdown(registry).split('\n').find((l) => l.startsWith('| get_match_batch_simulations'));
  assert.match(line, /integrate/);
  assert.match(line, /src\/routes\/sources\.js/);
  assert.match(line, /18\/18/);
});

// ---- T137 (Faza 8): clienții din src/routes/sources.js ----
import * as realSources from '../src/routes/sources.js';
const NEW_CLIENTS = registry.routes.filter((r) => r.decision === 'integrate' && r.consumer === 'src/routes/sources.js' && !['get_league', 'get_league_season', 'list_fs_leagues', 'get_fs_referee'].includes(r.id));

test('T137: fiecare rută integrate fără fetcher are client exportat din sources.js (camelCase)', () => {
  const exp = Object.keys(realSources);
  assert.equal(run(registry, snapshot, exp).clientMissing.length, 0);
  assert.ok(NEW_CLIENTS.length >= 7);
  for (const r of NEW_CLIENTS) {
    const name = r.id.split('_').map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w)).join('');
    assert.equal(typeof realSources[name], 'function', `${r.id} ⇒ ${name}`);
    assert.deepEqual(run(registry, snapshot, exp.filter((e) => e !== name)).clientMissing, [r.id]);
  }
});

test('T137: pică și când lipsește unul din cele 4 re-exporturi C', () => {
  const exp = Object.keys(realSources);
  for (const [id, n] of [['get_league', 'getLeague'], ['get_league_season', 'getLeagueSeason'], ['list_fs_leagues', 'listFsLeagues'], ['get_fs_referee', 'getFsReferee']]) {
    assert.deepEqual(run(registry, snapshot, exp.filter((e) => e !== n)).clientMissing, [id]);
  }
});
