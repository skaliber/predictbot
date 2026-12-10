/**
 * Client minimal pentru 5DollarFootballAPI (https://api.5dollarfootballapi.com/v1).
 *
 * Planul Free are **60 de cereri pe oră** (plus un plafon de 20/min) pe tot
 * contul, deci clientul e construit în jurul unui buget:
 *   - `maxCalls` per rulare (implicit 20) — /bets îl folosește doar pe lista
 *     scurtă de candidați, nu pe tot slate-ul;
 *   - se oprește când `X-RateLimit-Remaining` scade sub `reserve` (implicit 10),
 *     ca să rămână loc pentru o rulare manuală;
 *   - pe 429 nu așteaptă o oră: aruncă `BudgetExhausted`, iar apelantul
 *     continuă cu ce a strâns;
 *   - răspunsurile se țin în cache pe disc (data/cache/), ca o rulare repetată
 *     în aceeași oră să nu mai consume buget.
 *
 * Cheia: `FIVE_DOLLAR_APIKEY` (cu doi de L, numele din env-ul proiectului), cu
 * fallback pe vechiul `FIVE_DOLAR_APIKEY`. În sandbox-ul cloud, fetch din Node trece prin proxy
 * doar cu `NODE_USE_ENV_PROXY=1`.
 */
import { cached } from './cache.js';
import log from './log.js';

export const BASE_URL = 'https://api.5dollarfootballapi.com/v1';

export class BudgetExhausted extends Error {
  constructor(message, meta = {}) { super(message); this.name = 'BudgetExhausted'; Object.assign(this, meta); }
}

export function apiKey(env = process.env) {
  return env.FIVE_DOLLAR_APIKEY?.trim() || env.FIVE_DOLAR_APIKEY?.trim() || null;
}

/**
 * @param {object} o
 * @param {string} o.key
 * @param {number} [o.maxCalls=20]  cereri de rețea permise în rularea asta
 * @param {number} [o.reserve=10]   cât lăsăm neatins din fereastra orară
 * @param {Function} [o.fetchImpl]  pentru teste
 * @param {boolean} [o.useCache=true]
 */
export function createClient({ key, maxCalls = 20, reserve = 10, fetchImpl = globalThis.fetch, useCache = true, baseUrl } = {}) {
  if (!key) throw new Error('5DollarFootballAPI: lipsește cheia (FIVE_DOLLAR_APIKEY).');
  const state = { calls: 0, cacheHits: 0, remaining: null, limit: null, reset: null, stopped: null };

  async function raw(path, query = {}) {
    if (state.stopped) throw new BudgetExhausted(state.stopped, { state });
    if (state.calls >= maxCalls) {
      state.stopped = `buget de rulare atins (${maxCalls} cereri)`;
      throw new BudgetExhausted(state.stopped, { state });
    }
    if (state.remaining !== null && state.remaining <= reserve) {
      state.stopped = `fereastra orară aproape consumată (${state.remaining} rămase, rezervă ${reserve})`;
      throw new BudgetExhausted(state.stopped, { state });
    }
    const url = new URL((baseUrl || BASE_URL) + path);
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    state.calls++;
    const res = await fetchImpl(url.toString(), { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } });
    const num = (h) => { const v = res.headers?.get?.(h); return v === null || v === undefined || v === '' ? null : Number(v); };
    state.remaining = num('x-ratelimit-remaining') ?? state.remaining;
    state.limit = num('x-ratelimit-limit') ?? state.limit;
    state.reset = num('x-ratelimit-reset') ?? state.reset;
    if (res.status === 429) {
      const retry = num('retry-after');
      state.stopped = `429 de la 5DollarFootballAPI${retry ? `, reîncearcă peste ${retry}s` : ''}`;
      throw new BudgetExhausted(state.stopped, { state, retryAfter: retry });
    }
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.success === 0) {
      const err = new Error(`5DollarFootballAPI ${res.status}: ${body?.error?.code ?? 'eroare'} — ${body?.error?.message ?? ''}`.trim());
      err.status = res.status; err.code = body?.error?.code ?? null;
      throw err;
    }
    log.debug('fivedollar_call', { path, remaining: state.remaining, calls: state.calls });
    return body;
  }

  async function get(path, query = {}, { ttlMs = 30 * 60 * 1000 } = {}) {
    if (!useCache) return raw(path, query);
    let hit = true;
    const data = await cached(['fivedollar', path, ...Object.entries(query).flat()], async () => { hit = false; return raw(path, query); }, { ttlMs });
    if (hit) state.cacheHits++;
    return data;
  }

  return {
    state,
    /** Meciurile dintr-o fereastră de max. 24h (doar ligile din planul cheii). 1 cerere per pagină. */
    async fixturesWindow(startTs, endTs) {
      const out = [];
      for (let page = 1; page <= 3; page++) {
        const body = await get('/fixtures', { start_time: startTs, end_time: endTs, status: 'scheduled', per_page: 100, page }, { ttlMs: 6 * 3600 * 1000 });
        out.push(...(body?.data ?? []));
        if (!body?.pagination?.has_more) return { fixtures: out, notice: body?.notice ?? null };
      }
      return { fixtures: out, notice: null };
    },
    /** Cotele Bet365 complete pentru un meci (1X2, goal line, scara fixă Over/Under, BTTS). 1 cerere. */
    async fixtureOdds(id) {
      const body = await get(`/fixtures/${id}/odds`, {}, { ttlMs: 30 * 60 * 1000 });
      return body?.data ?? null;
    },
  };
}

export default { createClient, apiKey, BudgetExhausted, BASE_URL };
