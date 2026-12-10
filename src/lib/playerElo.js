/**
 * Client minimal pentru PlayerElo (https://data-api.playerelo.football/v1).
 *
 * Cota e **500 de cereri pe LUNĂ**, deci bugetul se calculează per zi:
 *   - `/v1/usage` nu consumă din cotă → îl citim la început (used / cap / remaining);
 *   - bugetul zilei = rămase / zile rămase în lună (rotunjit în jos), plafonat la
 *     `maxCalls` (implicit 8) și fără să atingă `reserve` (implicit 20);
 *   - răspunsurile stau în cache pe disc (data/cache/), deci o a doua rulare în
 *     aceeași zi nu mai costă nimic pe aceleași meciuri;
 *   - pe 429 sau buget atins aruncă `BudgetExhausted`; apelantul păstrează ce are;
 *   - reverificarea de la start − 55 min NU are voie să primească predicția provizorie din
 *     cache după ce echipele au apărut: `fresh: true` (pe client sau pe cerere) ocolește citirea
 *     din cache, iar `accept(body)` pe cerere refuză un răspuns din cache care nu mai e bun
 *     (ex. provizoriu când `lineup_available` e deja true). Ambele trec prin bugetul zilei.
 *
 * Cheia: `PLAYERELO_API_KEY`. În sandbox-ul cloud: `NODE_USE_ENV_PROXY=1`.
 */
import { cached } from './cache.js';
import log from './log.js';
import { BudgetExhausted } from './fiveDollar.js';

export { BudgetExhausted };
export const BASE_URL = 'https://data-api.playerelo.football/v1';

export function apiKey(env = process.env) {
  return env.PLAYERELO_API_KEY || null;
}

/** Zile rămase din luna curentă (UTC), inclusiv azi. */
export function daysLeftInMonth(now = new Date()) {
  const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  return last - now.getUTCDate() + 1;
}

/** Câte cereri ne permitem azi, din cota lunară rămasă. */
export function dailyAllowance({ remaining, maxCalls = 8, reserve = 20, now = new Date() }) {
  if (!Number.isFinite(remaining)) return maxCalls; // fără /v1/usage: doar plafonul rulării
  const spendable = Math.max(0, remaining - reserve);
  return Math.max(0, Math.min(maxCalls, Math.floor(spendable / daysLeftInMonth(now))));
}

/** Citește used/cap/remaining din /v1/usage, oricum ar fi împachetat. */
export function parseUsage(body) {
  const u = body?.data ?? body?.usage ?? body ?? {};
  const n = (...ks) => { for (const k of ks) if (Number.isFinite(Number(u?.[k])) && u?.[k] !== null && u?.[k] !== '') return Number(u[k]); return null; };
  const cap = n('cap', 'limit', 'quota', 'monthly_cap');
  const used = n('used', 'count', 'requests', 'used_this_month');
  const remaining = n('remaining', 'left') ?? (cap !== null && used !== null ? cap - used : null);
  return { cap, used, remaining };
}

export function createClient({ key, maxCalls = 8, reserve = 20, fetchImpl = globalThis.fetch, useCache = true, fresh = false, baseUrl, now = new Date() } = {}) {
  if (!key) throw new Error('PlayerElo: lipsește cheia (PLAYERELO_API_KEY).');
  const state = { calls: 0, cacheHits: 0, cacheRejected: 0, usage: null, allowance: maxCalls, stopped: null };

  async function http(path, query = {}) {
    const url = new URL((baseUrl || BASE_URL) + path);
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    const res = await fetchImpl(url.toString(), { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } });
    if (res.status === 429) {
      state.stopped = 'PlayerElo a răspuns 429 (cotă depășită)';
      throw new BudgetExhausted(state.stopped, { state });
    }
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const err = new Error(`PlayerElo ${res.status}: ${body?.detail ?? body?.error ?? 'eroare'}`);
      err.status = res.status;
      throw err;
    }
    return body;
  }

  // ttl negativ = intrarea din cache e mereu „expirată" → se cere din nou și se rescrie (cache.js: `now - saved_at < ttl`)
  const FORCE_REFRESH = -1;

  /**
   * @param {object} [o]
   * @param {number} [o.ttlMs]
   * @param {boolean} [o.fresh]       ocolește citirea din cache (răspunsul nou se scrie în cache)
   * @param {Function} [o.accept]     (body) => bool; un răspuns din cache respins se cere din nou
   */
  async function get(path, query = {}, { ttlMs = 3 * 3600 * 1000, fresh: freshCall = false, accept = null } = {}) {
    const fetchCounted = async () => {
      if (state.stopped) throw new BudgetExhausted(state.stopped, { state });
      if (state.calls >= state.allowance) {
        state.stopped = `bugetul zilei atins (${state.allowance} cereri din cota lunară)`;
        throw new BudgetExhausted(state.stopped, { state });
      }
      state.calls++;
      const body = await http(path, query);
      log.debug('playerelo_call', { path, calls: state.calls });
      return body;
    };
    if (!useCache) return fetchCounted();
    const parts = ['playerelo', path, ...Object.entries(query).flat()];
    let hit = true;
    const produce = async () => { hit = false; return fetchCounted(); };
    let data = await cached(parts, produce, { ttlMs: fresh || freshCall ? FORCE_REFRESH : ttlMs });
    if (hit && accept && !accept(data)) {
      state.cacheRejected++;
      hit = true;
      data = await cached(parts, produce, { ttlMs: FORCE_REFRESH });
    }
    if (hit) state.cacheHits++;
    return data;
  }

  return {
    state,
    /** /v1/usage — nu consumă din cotă. Setează bugetul zilei. */
    async usage() {
      try {
        state.usage = parseUsage(await http('/usage'));
      } catch (err) {
        if (err instanceof BudgetExhausted) throw err;
        log.warn('playerelo_usage_failed', { error: err.message });
        state.usage = { cap: null, used: null, remaining: null };
      }
      state.allowance = dailyAllowance({ remaining: state.usage.remaining, maxCalls, reserve, now });
      return state.usage;
    },
    /** O pagină (100 de rânduri) din meciurile unei zile (UTC). 1 cerere; apelantul decide dacă mai cere. */
    async fixturesPage(date, page = 0, { fresh: f = false } = {}) {
      // `lineup_available` din rânduri îmbătrânește în 3h: la reverificare se cere cu `fresh`.
      return listRows(await get('/fixtures', { date, limit: 100, offset: page * 100 }, { ttlMs: 3 * 3600 * 1000, fresh: f }));
    },
    /**
     * Predicția unui meci (1X2 + cotele pe scor exact). Lineup-based după anunțarea echipelor.
     * `accept`: ex. „doar lineup-based" când fixture-ul spune deja `lineup_available` — altfel
     * cache-ul de 30 min ar da predicția provizorie de dinainte de echipe.
     */
    async fixturePrediction(id, { fresh: f = false, accept = null } = {}) {
      return get(`/fixtures/${id}/prediction`, {}, { ttlMs: 30 * 60 * 1000, fresh: f, accept });
    },
  };
}

/** Rândurile unei liste, oricum ar fi împachetate. */
export function listRows(body) {
  if (Array.isArray(body)) return body;
  for (const k of ['data', 'fixtures', 'items', 'results', 'predictions']) if (Array.isArray(body?.[k])) return body[k];
  return [];
}

export default { createClient, apiKey, dailyAllowance, daysLeftInMonth, parseUsage, listRows, BASE_URL };
