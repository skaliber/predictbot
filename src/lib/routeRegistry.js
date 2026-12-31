/**
 * Registrul rutelor API (spec 005, FR-011..FR-013): funcții pure + încărcarea fișierelor.
 * `validateRegistry` nu face rețea; singurul acces la disc e verificarea consumatorilor (`exists`).
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const REGISTRY_PATH = join(ROOT, 'config/route-registry.json');
export const SNAPSHOT_PATH = join(ROOT, 'config/api-tools.snapshot.json');
export const CONTRACT_PATH = join(ROOT, 'specs/001-bets-pipeline/contracts/contract.md');
/** Consumatorul rutelor `integrate` fără fetcher în dataFetcher.js (fișierul există; `--check` cere clienții exportați). */
export const PLANNED_CONSUMER = 'src/routes/sources.js';
export const GROUP_COUNTS = { used: 20, client_unused: 15, no_client: 16, bets_server: 30 };

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
export const loadRegistry = (p = REGISTRY_PATH) => readJson(p);
export const loadSnapshot = (p = SNAPSHOT_PATH) => readJson(p);

/** Unealtă ⇒ funcția din `src/dataFetcher.js` și calea; rutele FootyStats sunt în `FOOTYSTATS_ROUTES`, fără dublură. */
export const FETCHER_TABLE = {
  list_matches: { fn: 'listMatches', path: '/matches' },
  get_match: { fn: 'getMatch', path: '/matches/{slug}' },
  get_match_bot_predictions: { fn: 'getBotPredictions', path: '/matches/{slug}/bots' },
  get_match_ml_1x2: { fn: 'getMl1x2', path: '/matches/{slug}/ml-1x2' },
  get_match_models: { fn: 'getMatchModels', path: '/matches/{slug}/models' },
  get_match_context: { fn: 'getMatchContext', path: '/matches/{slug}/context' },
  get_match_granular_stats: { fn: 'getGranularStats', path: '/matches/{slug}/granular-stats' },
  get_match_corner_card_trends: { fn: 'getCornerCardTrends', path: '/matches/{slug}/corner-card-trends' },
  get_match_totals: { fn: 'getMatchTotals', path: '/matches/{slug}/totals' },
  get_match_stats: { fn: 'getMatchStats', path: '/matches/{slug}/stats' },
  get_team: { fn: 'getTeam', path: '/teams/{slug}' },
  get_team_trends: { fn: 'getTeamTrends', path: '/teams/{slug}/trends' },
  get_team_stats: { fn: 'getTeamStats', path: '/teams/{slug}/stats' },
  list_lab_models: { fn: 'getLabModels', path: '/lab/models' },
  list_lab_leagues: { fn: 'getLabLeagues', path: '/lab/leagues' },
  get_lab_model: { fn: 'getLabModel', path: '/lab/models/{id}' },
  get_lab_model_evaluation: { fn: 'getLabModelEvaluation', path: '/lab/models/{id}/evaluation' },
  get_match_lab: { fn: 'getMatchLab', path: '/matches/{slug}/lab' },
  list_bots: { fn: 'listBots', path: '/bots' },
  list_builders: { fn: 'listBuilders', path: '/builders' },
  get_match_builder: { fn: 'getMatchBuilder', path: '/matches/{slug}/builder' },
  get_builder_model: { fn: 'getBuilderModel', path: '/builders/model' },
};

export const normPath = (p) => String(p).replace(/\{[^}]*\}/g, '{}');
const camel = (name) => name.replace(/^get_/, 'get_').split('_').map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w)).join('');

/** Rutele din proză fără verb, adăugate la mână (contractul n-are tabel de rute). */
export const CONTRACT_EXTRA = ['POST /runs/{id}/matches/{slug}/resolutions'];
/** Apariții în contract care nu sunt rute reale ale serverului (exemple din text). */
export const CONTRACT_EXCLUDE = ['POST /docs'];

/** Extrage rutele `/bets` din contract.md: regex pe verb + cale, normalizare și dedup. */
export function extractContractRoutes(md) {
  const found = new Set();
  for (const m of md.matchAll(/\b(GET|POST|PUT|DELETE) (\/[A-Za-z0-9_{}/?=<>.:-]*)/g)) {
    let path = m[2].replace(/[?].*$/, '').replace(/\/+$/, '').replace(/\/steps\/detail$/, '/steps/{step}').replace(/[<>].*$/, '');
    if (path === '/runs:') continue;
    path = path.replace(/:$/, '');
    found.add(`${m[1]} ${path}`);
  }
  for (const x of CONTRACT_EXCLUDE) found.delete(x);
  for (const x of CONTRACT_EXTRA) found.add(x);
  return [...found].sort();
}

const betsKey = (r) => `${r.method} ${r.path.replace(/^\/bets/, '').replace(/\?.*$/, '')}`;

export function groupCounts(registry) {
  const out = {};
  for (const r of registry.routes) out[r.group] = (out[r.group] ?? 0) + 1;
  return out;
}

/**
 * @returns {{ok:boolean, unclassified:string[], missing:string[], noConsumer:string[], duplicates:string[],
 *   pathMismatch:string[], clientMissing:string[], betsUnclassified:string[], betsMissing:string[]}}
 */
export function validateRegistry(registry, snapshot, table = {}, contract = null, sourcesExports = null, { exists = (f) => existsSync(join(ROOT, f)) } = {}) {
  const routes = registry.routes ?? [];
  const ids = routes.map((r) => r.id);
  const duplicates = ids.filter((id, i) => ids.indexOf(id) !== i);
  const tools = new Set(snapshot.tools ?? []);
  const dataRoutes = routes.filter((r) => r.group !== 'bets_server');
  const dataIds = new Set(dataRoutes.map((r) => r.id));
  const unclassified = [...tools].filter((t) => !dataIds.has(t));
  const missing = dataRoutes.map((r) => r.id).filter((id) => !tools.has(id));
  const noConsumer = [];
  const clientMissing = [];
  const pathMismatch = [];
  for (const r of routes) {
    if (r.decision === 'integrate' || r.group === 'used') {
      if (typeof r.consumer !== 'string' || !r.consumer) noConsumer.push(r.id);
      else if (!exists(r.consumer)) noConsumer.push(r.id);
      else if (r.consumer === PLANNED_CONSUMER && sourcesExports && !sourcesExports.includes(table[r.id]?.fn ?? camel(r.id))) clientMissing.push(r.id);
    }
    if (r.path_verified && r.group !== 'bets_server' && table[r.id]) {
      const t = table[r.id];
      if (normPath(t.path) !== normPath(r.path)) pathMismatch.push(`${r.id}: registru ${r.path} ≠ cod ${t.path}`);
    }
    if (r.path_verified && r.group !== 'bets_server' && !table[r.id]) pathMismatch.push(`${r.id}: fără funcție în tabel`);
  }
  let betsUnclassified = [];
  let betsMissing = [];
  if (contract) {
    const have = new Set(routes.filter((r) => r.group === 'bets_server').map(betsKey));
    const want = new Set(contract);
    betsUnclassified = [...want].filter((k) => !have.has(k));
    betsMissing = [...have].filter((k) => !want.has(k));
  }
  const ok = ![unclassified, missing, noConsumer, duplicates, pathMismatch, clientMissing, betsUnclassified, betsMissing].some((a) => a.length);
  return { ok, unclassified, missing, noConsumer, duplicates, pathMismatch, clientMissing, betsUnclassified, betsMissing };
}

/** Tabel markdown: folosite / neintegrate / indisponibile (FR-012). */
export function registryMarkdown(registry) {
  const lines = ['| Rută | Grup | Decizie | Consumator | Disponibilitate | Motiv |', '|---|---|---|---|---|---|'];
  for (const r of registry.routes) {
    const a = r.availability ? `${r.availability.ok}/${r.availability.leagues_tested}` : '—';
    lines.push(`| ${r.id.replace(/\|/g, '\\|')} | ${r.group} | ${r.decision}${r.proposed ? ` (propus ${r.proposed})` : ''} | ${r.consumer ?? '—'} | ${a} | ${String(r.reason).replace(/\|/g, '\\|')} |`);
  }
  return `${lines.join('\n')}\n`;
}
