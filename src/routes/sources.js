/**
 * Clienți pentru rutele cu decizia finală `integrate` din `config/route-registry.json` (spec 005, FR-011).
 * Convenția numelui: camelCase din numele uneltei (`get_match_batch_simulations` ⇒ `getMatchBatchSimulations`).
 * Rutele cu fetcher existent în `src/dataFetcher.js` nu se dublează: cele 4 rute C se re-exportă.
 * `makeSources({ request, orNull })` primește dependențele (testele nu ating rețeaua, fără `mock.module`).
 */
import { request as defaultRequest, orNull as defaultOrNull } from '../dataFetcher.js';

export { getLeague, getLeagueSeason, listFsLeagues, getFsReferee } from '../dataFetcher.js';

const enc = encodeURIComponent;

export function makeSources({ request = defaultRequest, orNull = defaultOrNull } = {}) {
  const get = (path, opts) => orNull(request(path, opts));
  return {
    getMatchAiAnalyses: (slug) => get(`/matches/${enc(slug)}/ai-analyses`),
    getMatchBatchSimulations: (slug) => get(`/matches/${enc(slug)}/batch-simulations`),
    getTeamPlayers: (slug) => get(`/teams/${enc(slug)}/players`),
    getTeamSquad: (slug) => get(`/teams/${enc(slug)}/squad`),
    getTeamStandings: (slug) => get(`/teams/${enc(slug)}/standings`),
    // `status` (upcoming | finished) e obligatoriu pe server; `query` poate aduce și `competition`, `venue`, `limit`, `page`
    listTeamMatches: (slug, query = {}) => get(`/teams/${enc(slug)}/matches`, { query }),
    // `/health` nu e rută de date: 404 nu e „lipsă”, ci eroare, deci fără orNull
    healthCheck: () => request('/health'),
  };
}

const bound = makeSources();
export const { getMatchAiAnalyses, getMatchBatchSimulations, getTeamPlayers, getTeamSquad, getTeamStandings, listTeamMatches, healthCheck } = bound;

export default { makeSources, ...bound };
