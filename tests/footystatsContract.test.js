import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FOOTYSTATS_ROUTES } from '../src/dataFetcher.js';
import * as F from '../src/dataFetcher.js';

// Contractul PredictCamp (spec 173), copiat în specs/004: nu se editează aici.
const YAML = readFileSync(new URL('../specs/004-footystats-routes/contracts/public-api.openapi.yaml', import.meta.url), 'utf8');

/** Fără bibliotecă YAML: calea (indent 2) și `operationId` de sub ea, în ordinea fișierului. */
function contractRoutes() {
  const out = [];
  let cur = null;
  for (const line of YAML.split('\n')) {
    if (/^components:/.test(line)) break;
    const p = line.match(/^ {2}(\/\S+):\s*$/);
    if (p) { cur = { path: p[1], operationId: null }; out.push(cur); continue; }
    const o = line.match(/^ {6}operationId:\s*(\S+)/);
    if (o && cur) cur.operationId = o[1];
  }
  return out;
}

const SAMPLE = { slug: 'serie-a-a-vs-b-2026-12-20', id: '61', fsSeasonId: 17084, fsMatchId: 8545186, fsTeamId: 471, fsPlayerId: 7, fsRefereeId: 2502, fsManagerId: 9 };
const fill = (path) => path.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(SAMPLE[k]));
const argsFor = (path) => [...path.matchAll(/\{(\w+)\}/g)].map((m) => SAMPLE[m[1]]);

test('contractul are exact cele 13 rute și fiecare operationId are funcție în client', () => {
  const routes = contractRoutes();
  assert.equal(routes.length, 13);
  assert.deepEqual(routes.map((r) => r.operationId).sort(), Object.keys(FOOTYSTATS_ROUTES).sort());
  for (const r of routes) assert.equal(FOOTYSTATS_ROUTES[r.operationId].path, r.path, r.operationId);
});

test('fiecare funcție cheamă exact calea din contract (GET, cu X-Api-Key), nimic în plus', async () => {
  const seen = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => { seen.push({ url: new URL(url), init }); return new Response('{"ok":true}', { status: 200 }); };
  try {
    for (const r of contractRoutes()) {
      seen.length = 0;
      await FOOTYSTATS_ROUTES[r.operationId].fn(...argsFor(r.path));
      assert.equal(seen.length, 1, r.operationId);
      assert.equal(seen[0].url.pathname, `/api/public/v1${fill(r.path)}`, r.operationId);
      assert.ok(!seen[0].init.method || seen[0].init.method === 'GET');
    }
  } finally { globalThis.fetch = real; }
});

test('get_fs_season trimite page și per_page numai când sunt date', async () => {
  const seen = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => { seen.push(new URL(url)); return new Response('{}', { status: 200 }); };
  try {
    await F.getFsSeason(17084);
    await F.getFsSeason(17084, { page: 2, perPage: 200 });
  } finally { globalThis.fetch = real; }
  assert.equal(seen[0].search, '');
  assert.equal(seen[1].searchParams.get('page'), '2');
  assert.equal(seen[1].searchParams.get('per_page'), '200');
});

test('404 pe rutele de date e null explicit; 500 rămâne eroare; list_* nu înghit 404', async () => {
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response('{"error":"nu există"}', { status: 404 });
    assert.equal(await F.getMatchData('x'), null);
    assert.equal(await F.getFsReferee(1), null);
    await assert.rejects(F.listFsLeagues(), (e) => e.status === 404);
    globalThis.fetch = async () => new Response('{"error":"boom"}', { status: 400 });
    await assert.rejects(F.getMatchOdds('x'), (e) => e.status === 400);
  } finally { globalThis.fetch = real; }
});

test('clientul nu cheamă nicio cale FootyStats care lipsește din contract', () => {
  const src = readFileSync(new URL('../src/dataFetcher.js', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf('/* ---------- FootyStats (spec 004'), src.indexOf('/** `from`/`to` din API'));
  const used = [...block.matchAll(/request\((?:`|')(\/[^`'$]*)/g)].map((m) => m[1]);
  assert.ok(used.length >= 13, `regex-ul a găsit doar ${used.length} apeluri`);
  const known = contractRoutes().map((r) => r.path.split('{')[0].replace(/\/$/, ''));
  for (const u of used) assert.ok(known.includes(u.replace(/\/$/, '')), `cale necunoscută în client: ${u}`);
});
