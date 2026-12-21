/**
 * Colectarea rutelor integrate din registru (spec 005, FR-011/FR-012). Bibliotecă pură: `sources` e injectat
 * (`src/routes/sources.js`), deci testele n-ating rețeaua. Rezultatul intră în fișă prin `routesSheet` (betsPayloads).
 *
 * Parametrii se rezolvă din `/matches/{slug}/data` (`league.public_id`, `league.fs_season_id`, `referee.fs_referee_id`,
 * `home.slug`, `away.slug`). Parametru lipsă ⇒ `unavailable` cu motivul `no_id`, fără apel.
 * `get_lab_backtest` / `list_lab_backtests` / `search_news` / `get_post_match_report` au decizia `ignore` în registru: nu se cheamă.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Rutele per meci: id → rolul din registru (nu se apelează nimic care nu e `integrate`). */
export const MATCH_ROUTES = {
  get_match_ai_analyses: 'info',
  get_match_batch_simulations: 'lower_only',
  get_league: 'info',
  get_league_season: 'info',
  get_fs_referee: 'info',
  get_team_players: 'info',
  get_team_squad: 'info',
  get_team_standings: 'info',
  list_team_matches: 'info',
};
const TEAM_ROUTES = { get_team_players: 'getTeamPlayers', get_team_squad: 'getTeamSquad', get_team_standings: 'getTeamStandings', list_team_matches: 'listTeamMatches' };
// `/teams/{slug}/matches` cere `status` (upcoming | finished): fără el dă BAD_REQUEST. Meciul următor și zilele de pauză au nevoie de ambele.
const TEAM_MATCH_STATUSES = ['upcoming', 'finished'];

const NO_ID = { status: 'unavailable', reason: 'no_id' };
const present = (v) => v !== null && v !== undefined && v !== '';

/** Un apel: 404/null ⇒ `unavailable not_found`; eroare ⇒ `failed` cu motivul (nu oprește celelalte rute). */
async function run(fn) {
  try {
    const data = await fn();
    return data === null || data === undefined ? { status: 'unavailable', reason: 'not_found' } : { status: 'ok', data };
  } catch (err) {
    const code = err?.code ?? (err?.status ? `http_${err.status}` : null);
    return { status: 'failed', reason: `${err?.status ? `HTTP ${err.status}` : 'eroare'}${code ? ` (${code})` : ''}: ${err?.message ?? err}` };
  }
}

/**
 * @param {object} a.sources    `makeSources(...)` + re-exporturile C
 * @param {string} a.slug
 * @param {object|null} a.matchData  răspunsul `/matches/{slug}/data`
 * @returns {Promise<{slug:string, routes:Object<string, {status:string, data?:any, reason?:string}>}>}
 */
export async function collectMatchRoutes({ sources: s, slug, matchData = null }) {
  const leagueId = matchData?.league?.public_id;
  const seasonId = matchData?.league?.fs_season_id;
  const refereeId = matchData?.referee?.fs_referee_id;
  const sides = { home: matchData?.home?.slug, away: matchData?.away?.slug };
  const routes = {};
  const jobs = [
    ['get_match_ai_analyses', () => run(() => s.getMatchAiAnalyses(slug))],
    ['get_match_batch_simulations', () => run(() => s.getMatchBatchSimulations(slug))],
    ['get_league', () => (present(leagueId) ? run(() => s.getLeague(leagueId)) : NO_ID)],
    ['get_league_season', () => (present(leagueId) && present(seasonId) ? run(() => s.getLeagueSeason(leagueId, seasonId)) : NO_ID)],
    ['get_fs_referee', () => (present(refereeId) ? run(() => s.getFsReferee(refereeId)) : NO_ID)],
  ];
  for (const [id, fn] of Object.entries(TEAM_ROUTES)) {
    jobs.push([id, async () => {
      const out = {};
      for (const side of ['home', 'away']) {
        if (!present(sides[side])) { out[side] = NO_ID; continue; }
        if (id !== 'list_team_matches') { out[side] = await run(() => s[fn](sides[side])); continue; }
        const parts = {};
        for (const status of TEAM_MATCH_STATUSES) parts[status] = await run(() => s[fn](sides[side], { status, limit: 5 }));
        const oks = TEAM_MATCH_STATUSES.filter((x) => parts[x].status === 'ok');
        out[side] = oks.length ? { status: 'ok', data: Object.fromEntries(oks.map((x) => [x, parts[x].data])) } : parts.upcoming;
      }
      return out;
    }]);
  }
  for (const [id, job] of jobs) routes[id] = await job();
  return { slug, routes };
}

/** Rutele pe zi: lista ligilor FootyStats (o dată) și starea API-ului. Scrie `<dir>/routes-day.json`. */
export async function collectDayRoutes({ sources: s, date, dir = join('data', 'pipeline', date) }) {
  const out = { date, routes: { list_fs_leagues: await run(() => s.listFsLeagues()), health_check: await run(() => s.healthCheck()) } };
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'routes-day.json'), `${JSON.stringify(out, null, 2)}\n`);
  return out;
}

/** Pasul 0: API-ul nu răspunde ⇒ oprire (regula „API-ul nu răspunde: te oprești și spui”). */
export async function preflightHealth(s) {
  const h = await run(() => s.healthCheck());
  if (h.status !== 'ok') return { ok: false, message: `API-ul nu răspunde (health_check: ${h.reason ?? h.status}): mă opresc, nu există variantă locală.` };
  const st = h.data?.status;
  if (st !== undefined && !['ok', 'healthy', 'up'].includes(String(st).toLowerCase())) return { ok: false, message: `API-ul nu răspunde (health_check: status ${st}): mă opresc, nu există variantă locală.` };
  return { ok: true, message: 'API-ul răspunde.' };
}

export default { collectMatchRoutes, collectDayRoutes, preflightHealth, MATCH_ROUTES };
