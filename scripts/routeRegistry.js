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
  if (!path || !existsSync(path)) return [];  // fișier lipsă = niciun client exportat ⇒ `--check` pică
  const mod = await import(new URL(path, `file://${process.cwd()}/`).href);
  return Object.keys(mod);
}

export async function fetcherTable() {
  const { FOOTYSTATS_ROUTES } = await import('../src/dataFetcher.js');
  return { ...FETCHER_TABLE, ...Object.fromEntries(Object.entries(FOOTYSTATS_ROUTES).map(([k, v]) => [k, { fn: v.fn.name, path: v.path }])) };
}

const fill = (path, p) => path.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(p[k] ?? p.id ?? ''));

/** Parametri obligatorii ai rutelor care cer mai mult decât id-ul din cale (din schemele uneltelor MCP). */
const QUERY = {
  list_team_matches: () => ({ status: 'upcoming' }),
  search_news: ({ match }) => ({ q: match?.homeName ?? 'football' }),
};

async function probe(args, registry) {
  const { request, listMatches, getMatchData } = await import('../src/dataFetcher.js');
  const { probeRoutes, diskCache, toAvailability } = await import('../src/routes/probe.js');
  const maxCalls = Number(args['max-calls'] ?? 700);
  const routes = registry.routes.filter((r) => r.group !== 'bets_server' && r.proposed != null);
  const day = (offset) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
  const from = day(0);
  let spent = 0; // cererile de pregătire (liste, /data) intră în același plafon
  const list = async (opts) => { const ms = await listMatches({ limit: 500, ...opts }); spent += Math.max(1, Math.ceil(ms.length / 50)); return ms; };
  const groupBy = (ms) => { const g = new Map(); for (const m of ms) { const n = m.league_name ?? m.league?.name ?? 'necunoscută'; if (!g.has(n)) g.set(n, []); g.get(n).push(m); } return g; };
  const upcoming = groupBy(await list({ from, to: day(21) }));
  const finished = groupBy(await list({ status: 'FINISHED', from: day(-14), to: from }));
  const build = async (byLeague, withIds) => {
    const leagues = [];
    for (const [name, ms] of byLeague) {
      const m = ms[0];
      const ids = {};
      let teamSlug = null;
      if (withIds) {
        // Id-urile vin din /matches/{slug}/data (1 cerere pe ligă); fără scope admin rămân goale ⇒ not_probed: no_id.
        spent += 1;
        const d = await getMatchData(m.slug).catch(() => null);
        if (d?.league?.public_id != null) ids.league_id = d.league.public_id;
        if (d?.league?.fs_season_id != null) ids.fsSeasonId = d.league.fs_season_id;
        const ref = d?.referee?.fs_referee_id ?? d?.referee?.id ?? d?.fs_referee_id;
        if (ref != null) ids.fsRefereeId = ref;
        teamSlug = d?.home?.slug ?? null;
      }
      leagues.push({ name, matches: [{ slug: m.slug, ids, teamSlug, homeName: m.home_team }] });
    }
    return leagues;
  };
  const leagues = await build(upcoming, true);
  const finishedLeagues = await build(finished, false);
  const call = async (id, { slug, ids, match }) => {
    const r = routes.find((x) => x.id === id);
    const q = QUERY[id]?.({ match });
    return request(fill(r.path, { slug, id: ids?.league_id, leagueId: ids?.league_id, ...ids }), q ? { query: q } : {});
  };
  const result = await probeRoutes({
    leagues, routes, call, maxCalls: maxCalls - spent, cache: diskCache('.bets/tmp/probe-cache'),
    leaguesByRoute: { get_post_match_report: finishedLeagues },
  });
  const doc = { measured_at: from, prep_calls: spent, ...result };
  const out = args.out ?? `data/reports/${from}/route-probe.json`;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(doc, null, 2)}\n`);
  process.stderr.write(`probă: ${result.calls}+${spent} cereri, ${leagues.length} ligi (viitoare), ${finishedLeagues.length} (terminate), oprire: ${result.stopped ?? 'nu'} → ${out}\n`);
  if (args.write) {
    if (result.stopped) { process.stderr.write(`Refuz --write: proba s-a oprit (${result.stopped}), cifrele sunt parțiale.\n`); return 1; }
    for (const r of registry.routes) {
      const o = result.routes[r.id];
      if (o && o.leagues_tested > 0) r.availability = toAvailability(o);
    }
    writeFileSync(REGISTRY_PATH, `${JSON.stringify(registry, null, 2)}\n`);
    process.stderr.write('availability scrisă în config/route-registry.json\n');
  }
  return result.stopped ? 1 : 0;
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
    if (!tools.length) { process.stderr.write('Fișierul --tools nu conține nicio unealtă: refuz.\n'); return 2; }
    const cur = new Set(loadSnapshot().tools);
    const added = tools.filter((t) => !cur.has(t));
    const removed = [...cur].filter((t) => !tools.includes(t));
    process.stdout.write(`${JSON.stringify({ added, removed })}\n`);
    // Cu --write snapshot-ul se reîmprospătează și ieșirea 0 spune că scrierea a reușit; fără --write, diferența dă 1.
    if (args.write) { writeFileSync(SNAPSHOT_PATH, `${JSON.stringify({ taken_at: new Date().toISOString().slice(0, 10), source: 'lista de unelte MCP PredictCamp', tools }, null, 2)}\n`); return 0; }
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
