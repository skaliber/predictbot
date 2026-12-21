#!/usr/bin/env node
/**
 * Registrul rutelor API (spec 005, FR-011..FR-013).
 *   node scripts/routeRegistry.js --check [--sources=src/routes/sources.js]
 *   node scripts/routeRegistry.js --markdown
 *   node scripts/routeRegistry.js --snapshot --tools=<fișier cu un nume de unealtă pe linie sau JSON array> [--write]
 *   node scripts/withSecrets.js node scripts/routeRegistry.js --probe [--max-calls=700] [--out=<fișier>] [--write]
 * `--check` iese 1 la rută neclasificată / dispărută / integrate fără consumator.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadRegistry, loadSnapshot, validateRegistry, FETCHER_TABLE, extractContractRoutes, CONTRACT_PATH, REGISTRY_PATH, SNAPSHOT_PATH,
  registryMarkdown, groupCounts,
} from '../src/lib/routeRegistry.js';

export const USAGE = `Utilizare: node scripts/routeRegistry.js --check | --markdown | --snapshot --tools=<fișier> [--write] | --probe [--max-calls=700] [--out=<fișier>] [--write]`;

async function sourcesExports(path) {
  if (!path || !existsSync(path)) return null;
  const mod = await import(new URL(path, `file://${process.cwd()}/`).href);
  return Object.keys(mod);
}

export async function fetcherTable() {
  const { FOOTYSTATS_ROUTES } = await import('../src/dataFetcher.js');
  return { ...FETCHER_TABLE, ...Object.fromEntries(Object.entries(FOOTYSTATS_ROUTES).map(([k, v]) => [k, { fn: v.fn.name, path: v.path }])) };
}

const fill = (path, p) => path.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(p[k] ?? p.id ?? ''));

async function probe(args, registry) {
  const { request, listMatches } = await import('../src/dataFetcher.js');
  const { probeRoutes, diskCache, toAvailability } = await import('../src/routes/probe.js');
  const maxCalls = Number(args['max-calls'] ?? 700);
  const routes = registry.routes.filter((r) => r.group !== 'bets_server' && r.proposed != null);
  const from = new Date().toISOString().slice(0, 10);
  const to = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
  const matches = await listMatches({ from, to, limit: 500 });
  const byLeague = new Map();
  for (const m of matches) {
    const name = m.league_name ?? m.league?.name ?? 'necunoscută';
    if (!byLeague.has(name)) byLeague.set(name, []);
    byLeague.get(name).push(m);
  }
  const { getMatchData } = await import('../src/dataFetcher.js');
  const leagues = [];
  for (const [name, ms] of byLeague) {
    const m = ms[0];
    const ids = {};
    let teamSlug = null;
    // Id-urile vin din /matches/{slug}/data (1 cerere pe ligă); fără scope admin rămân goale ⇒ not_probed: no_id.
    const d = await getMatchData(m.slug).catch(() => null);
    if (d?.league?.public_id != null) ids.league_id = d.league.public_id;
    if (d?.league?.fs_season_id != null) ids.fsSeasonId = d.league.fs_season_id;
    const ref = d?.referee?.fs_referee_id ?? d?.referee?.id ?? d?.fs_referee_id;
    if (ref != null) ids.fsRefereeId = ref;
    teamSlug = d?.home?.slug ?? null;
    leagues.push({ name, matches: [{ slug: m.slug, ids, teamSlug }] });
  }
  const call = async (id, { slug, ids }) => {
    const r = routes.find((x) => x.id === id);
    return request(fill(r.path, { slug, id: ids?.league_id, leagueId: ids?.league_id, ...ids }));
  };
  const result = await probeRoutes({ leagues, routes, call, maxCalls: maxCalls - leagues.length, cache: diskCache('.bets/tmp/probe-cache') });
  const doc = { measured_at: from, ...result };
  const out = args.out ?? `data/reports/${from}/route-probe.json`;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(doc, null, 2)}\n`);
  process.stderr.write(`probă: ${result.calls} cereri, ${leagues.length} ligi, oprire: ${result.stopped ?? 'nu'} → ${out}\n`);
  if (args.write) {
    for (const r of registry.routes) {
      const o = result.routes[r.id];
      if (o && o.leagues_tested > 0) r.availability = toAvailability(o);
    }
    writeFileSync(REGISTRY_PATH, `${JSON.stringify(registry, null, 2)}\n`);
    process.stderr.write('availability scrisă în config/route-registry.json\n');
  }
  return 0;
}

async function main(argv) {
  const args = Object.fromEntries(argv.filter((a) => a.startsWith('--')).map((a) => { const [k, ...v] = a.slice(2).split('='); return [k, v.length ? v.join('=') : true]; }));
  const registry = loadRegistry();
  if (args.help || !Object.keys(args).length) { process.stdout.write(`${USAGE}\n`); return args.help ? 0 : 2; }
  if (args.markdown) { process.stdout.write(registryMarkdown(registry)); return 0; }
  if (args.snapshot) {
    if (typeof args.tools !== 'string') { process.stderr.write(`Lipsește --tools=<fișier>.\n${USAGE}\n`); return 2; }
    const raw = readFileSync(args.tools, 'utf8').trim();
    const tools = raw.startsWith('[') ? JSON.parse(raw) : raw.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    const cur = new Set(loadSnapshot().tools);
    const added = tools.filter((t) => !cur.has(t));
    const removed = [...cur].filter((t) => !tools.includes(t));
    process.stdout.write(`${JSON.stringify({ added, removed })}\n`);
    if (args.write) writeFileSync(SNAPSHOT_PATH, `${JSON.stringify({ taken_at: new Date().toISOString().slice(0, 10), source: 'lista de unelte MCP PredictCamp', tools }, null, 2)}\n`);
    return added.length || removed.length ? 1 : 0;
  }
  if (args.probe) return probe(args, registry);
  if (args.check) {
    const table = await fetcherTable();
    const sources = await sourcesExports(typeof args.sources === 'string' ? args.sources : 'src/routes/sources.js');
    const v = validateRegistry(registry, loadSnapshot(), table, extractContractRoutes(readFileSync(CONTRACT_PATH, 'utf8')), sources);
    process.stdout.write(`${JSON.stringify({ counts: groupCounts(registry), ...v }, null, 1)}\n`);
    return v.ok ? 0 : 1;
  }
  process.stderr.write(`${USAGE}\n`);
  return 2;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { process.stderr.write(`${e.message}\n`); process.exit(1); });
