/**
 * Acces la date: PredictCamp public API (v1, cu X-Api-Key) + football-data.org.
 *
 * Endpoint-uri PredictCamp folosite:
 *   GET /matches                          — listă cu consensus + ensemble
 *   GET /matches/{slug}                   — meci
 *   GET /matches/{slug}/models            — Poisson, Dixon-Coles, Elo, Glicko2, ensemble
 *   GET /matches/{slug}/context           — H2H, formă, statistici sezon
 *   GET /matches/{slug}/bots              — predicțiile boților PredictCamp
 *
 * Cheile cu `scope: 'admin'` primesc în plus `market_odds` (1X2 de la livescore)
 * pe /matches și /matches/{slug} — de acolo vine edge-ul real al botului.
 *   GET /matches/{slug}/ml-1x2            — probabilități ML calibrate
 *   GET /bots                             — catalogul de boți
 *   13 rute FootyStats (spec 004, contract 173): /matches/{slug}/data|odds, /teams/{slug}/data, /leagues/*, /fs/*
 *   GET /builders, /builders/model, /matches/{slug}/builder — builderele PredictCamp (spec 006, src/bot/matchBuilders.js)
 *   GET /lab/models, /lab/leagues, /matches/{slug}/lab — modelele comune ProphitBet, experimentale (src/bot/labCheck.js)
 */
import config from './config.js';
import log from './lib/log.js';
import { RateLimiter, sleep } from './lib/rateLimiter.js';
import { createLabClient } from './bot/labCheck.js';

/** Un singur limiter pentru tot procesul — API-ul numără per cheie, nu per apel. */
export const limiter = new RateLimiter({
  maxRequests: config.api.maxRequestsPerMinute,
  windowMs: 60_000,
});

export class ApiError extends Error {
  constructor(message, { status, code, url } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.url = url;
  }
}

export async function request(path, { base, query, headers = {}, retries = config.api.retries, timeoutMs = config.api.timeoutMs } = {}) {
  const baseUrl = base ?? config.api.baseUrl;
  const url = new URL(baseUrl + path);
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }

  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    await limiter.acquire();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'X-Locale': config.api.locale,
          ...(config.api.apiKey ? { 'X-Api-Key': config.api.apiKey } : {}),
          ...headers,
        },
      });
      const text = await res.text();
      const body = text ? JSON.parse(text) : null;
      if (!res.ok) {
        const err = new ApiError(body?.error || `HTTP ${res.status}`, {
          status: res.status, code: body?.code, url: url.toString(),
        });
        // 429: serverul ne spune cât să așteptăm — blocăm tot procesul și reîncercăm.
        if (res.status === 429) {
          const resetSec = Number(res.headers.get('ratelimit-reset') ?? res.headers.get('retry-after') ?? 60);
          const waitMs = (Number.isFinite(resetSec) ? resetSec : 60) * 1000 + 500;
          limiter.blockFor(waitMs);
          log.warn('api_rate_limited', { url: url.toString(), wait_ms: waitMs, attempt });
          lastErr = err;
          if (attempt < retries) { await sleep(waitMs); continue; }
          throw err;
        }
        // Restul de 4xx nu se reîncearcă (cheie invalidă, slug inexistent, 404).
        if (res.status < 500) throw err;
        lastErr = err;
      } else {
        return body;
      }
    } catch (err) {
      if (err instanceof ApiError && err.status < 500 && err.status !== 429) throw err;
      lastErr = err;
      log.warn('api_retry', { url: url.toString(), attempt, error: err.message });
    } finally {
      clearTimeout(timer);
    }
    if (attempt < retries) await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
  }
  throw lastErr ?? new ApiError('cerere eșuată', { url: url.toString() });
}

/* ---------- PredictCamp ---------- */

/** Limita maximă acceptată de API pentru o pagină. */
export const MAX_PAGE_LIMIT = 50;

/** O singură pagină. Întoarce și metadatele de paginare. */
export async function listMatchesPage({ status, league, from, to, page = 1, limit = MAX_PAGE_LIMIT } = {}) {
  if (limit > MAX_PAGE_LIMIT) throw new RangeError(`limit maxim ${MAX_PAGE_LIMIT}, primit ${limit}`);
  const body = await request('/matches', { query: { status, league, from, to, page, limit } });
  return {
    matches: body?.matches ?? body?.data ?? [],
    pagination: body?.pagination ?? null,
  };
}

/**
 * Listă de meciuri, cu paginare automată — API-ul refuză limit > 50, deci un
 * `limit` mai mare se traduce în mai multe cereri.
 *
 * Întoarce și dacă au rămas meciuri necitite din cauza lui `limit`
 * (`truncated`), cu `total` din `pagination` când API-ul îl dă. Fără asta,
 * un slate tăiat de `limit` se pierdea tăcut (filtrul pe ore venea după).
 */
export async function listMatchesWithMeta({ status, league, from, to, page, limit = MAX_PAGE_LIMIT } = {}) {
  if (page !== undefined) {
    const r = await listMatchesPage({ status, league, from, to, page, limit: Math.min(limit, MAX_PAGE_LIMIT) });
    const total = Number.isFinite(r.pagination?.total) ? r.pagination.total : null;
    return { matches: r.matches, meta: { total, fetched: r.matches.length, limit, truncated: null } };
  }
  // The page size stays the same on every page: the API computes offset = (page - 1) * limit,
  // so a smaller limit on the last page (60 → 50 + 10) would ask for matches 11–20 again instead of 51–60.
  const pageSize = Math.min(MAX_PAGE_LIMIT, limit);
  const out = [];
  const seen = new Set();
  let total = null;
  let exhausted = false; // am ajuns la ultima pagină a API-ului?
  for (let p = 1; out.length < limit; p++) {
    const { matches, pagination } = await listMatchesPage({ status, league, from, to, page: p, limit: pageSize });
    if (Number.isFinite(pagination?.total)) total = pagination.total;
    for (const m of matches) {
      // safety net: a list that changes between pages must not put the same match in twice
      const key = m?.slug ?? m?.id;
      if (key !== undefined && seen.has(key)) continue;
      if (key !== undefined) seen.add(key);
      out.push(m);
    }
    if (!matches.length) { exhausted = true; break; }
    if (pagination && p >= pagination.pages) { exhausted = true; break; }
    if (!pagination && matches.length < pageSize) { exhausted = true; break; }
  }
  const matches = out.slice(0, limit);
  // Tăiat dacă bucla s-a oprit la `limit` înainte de ultima pagină sau dacă
  // `slice` a aruncat meciuri deja citite. `total` (când există) dă cât lipsește.
  const truncated = !exhausted || out.length > limit;
  return {
    matches,
    meta: {
      total, fetched: matches.length, limit, truncated,
      unread: truncated && total !== null ? Math.max(0, total - matches.length) : null,
    },
  };
}

/** Ca `listMatchesWithMeta`, dar doar lista (forma veche, folosită de scripturi). */
export async function listMatches(opts = {}) {
  return (await listMatchesWithMeta(opts)).matches;
}

export async function getMatch(slug) {
  return request(`/matches/${encodeURIComponent(slug)}`);
}

/**
 * Normalizează `market_odds` din API în forma pe care o așteaptă botul.
 * Prezent doar pentru chei cu scope admin; `null` altfel.
 */
export function extractOdds(match) {
  const o = match?.market_odds;
  const trio = [o?.odds_1, o?.odds_x, o?.odds_2].map(Number);
  if (!trio.every((v) => Number.isFinite(v) && v > 1)) return null;
  return {
    odds: { '1x2': trio },
    meta: {
      source: o.source ?? null,
      fetched_at: o.fetched_at ?? null,
      updated_at: o.updated_at ?? null,
    },
  };
}

export async function getMatchModels(slug) {
  return request(`/matches/${encodeURIComponent(slug)}/models`);
}

export async function getMatchContext(slug) {
  return request(`/matches/${encodeURIComponent(slug)}/context`);
}

/** Calea corectă e /bots — /bot-predictions nu există în spec (întorcea 500). */
export async function getBotPredictions(slug) {
  return request(`/matches/${encodeURIComponent(slug)}/bots`);
}

export async function getMl1x2(slug) {
  return request(`/matches/${encodeURIComponent(slug)}/ml-1x2`);
}

export async function listBots() {
  return request('/bots');
}

/** Statistici granulare (stil footystats): Over/Under, BTTS, colțuri, cartonașe. */
export async function getGranularStats(slug) {
  return request(`/matches/${encodeURIComponent(slug)}/granular-stats`);
}

/** Tendințe istorice de colțuri / cartonașe / șuturi, cu linii și încredere. */
export async function getCornerCardTrends(slug) {
  return request(`/matches/${encodeURIComponent(slug)}/corner-card-trends`);
}

/** Modelele peste/sub (goluri, colțuri, șuturi pe poartă) și scara de handicap. */
export async function getMatchTotals(slug) {
  return request(`/matches/${encodeURIComponent(slug)}/totals`);
}

/** Statistici de meci (goluri, penalty shootout). */
export async function getMatchStats(slug) {
  return request(`/matches/${encodeURIComponent(slug)}/stats`);
}

/* ---------- Echipe (consiliul de agenți: evoluția fiecărei echipe) ---------- */

/** Fișa echipei: formă, key_facts, meciuri recente. 404 dacă slug-ul nu există. */
export async function getTeam(slug) {
  return request(`/teams/${encodeURIComponent(slug)}`);
}

/** Tendințele echipei, ca text („a marcat și a primit gol în 8 din ultimele 10"). */
export async function getTeamTrends(slug) {
  return request(`/teams/${encodeURIComponent(slug)}/trends`);
}

/** Statisticile echipei pe o perioadă (last5, last10, last20, season_current…), cu lista meciurilor. */
export async function getTeamStats(slug, period = 'last10') {
  return request(`/teams/${encodeURIComponent(slug)}/stats`, { query: { period } });
}

/* ---------- ProphitBet Lab (experimental) — vezi src/bot/labCheck.js ---------- */

/** Laboratorul e opțional și vine după restul bundle-ului: nu are voie să țină meciul în loc (spec 008). */
const LAB_REQUEST = { retries: 1, timeoutMs: 5000 };

/** Modelele de laborator publicate, cu rol și stare pe ligă (lista se schimbă singură: nu o hardcoda). */
export async function getLabModels() {
  return request('/lab/models', { ...LAB_REQUEST, query: { locale: config.api.locale } });
}

export async function getLabModel(id) {
  return request(`/lab/models/${encodeURIComponent(id)}`, { query: { locale: config.api.locale } });
}

/** Ligile laboratorului: pregătire (A / B / C), câte modele se arată. De aici vine legătura nume → id. */
export async function getLabLeagues() {
  return request('/lab/leagues', { ...LAB_REQUEST, query: { locale: config.api.locale } });
}

/** Performanța pe meciuri decontate: Δ log loss față de piață / ML 1X2 / ansamblu. */
export async function getLabModelEvaluation(id) {
  return request(`/lab/models/${encodeURIComponent(id)}/evaluation`, { query: { locale: config.api.locale } });
}

/** Ultima predicție dinainte de start a fiecărui model afișat pe liga meciului; `frozen` după start. */
export async function getMatchLab(slug) {
  return request(`/matches/${encodeURIComponent(slug)}/lab`, { ...LAB_REQUEST, query: { locale: config.api.locale } });
}

/* ---------- Buildere pe meci (spec 006) ---------- */
// Fără `orNull`: 404 poartă un motiv (`BUILDERS_OFF`, `MATCH_NOT_FOUND`, `NO_DATA_SOURCE`) pe care fișa îl arată.

/** Builderele unei zile (Europe/Bucharest; de la −60 la +14 zile). Meciurile fără builder nu apar în listă. */
export const listBuilders = ({ date, competition, limit = 100 } = {}) => request('/builders', { query: { date, competition, limit } });
/** Builderul unui meci sau `available: false` cu motivul (`detailed_reason` doar pe chei admin). */
export const getMatchBuilder = (slug) => request(`/matches/${encodeURIComponent(slug)}/builder`);
/** Versiunea activă și rezultatele ei (test final + live). */
export const getBuilderModel = () => request('/builders/model');

/* ---------- FootyStats (spec 004, contract 173): 13 rute, una la una cu `operationId` ---------- */

const enc = encodeURIComponent;
/** 404 = entitatea nu e (încă) ingerată: `null` explicit; orice altă eroare rămâne eroare. */
export const orNull = (p) => p.catch((err) => { if (err instanceof ApiError && err.status === 404) return null; throw err; });

/** Tot ce are un meci stocat: identitate, scor, statistici, xG pre-meci, loturi, evenimente, H2H, forma echipelor. */
export const getMatchData = (slug) => orNull(request(`/matches/${enc(slug)}/data`));
/** Toate piețele de cote: medii cu `fetched_at` / `recorded_before_kickoff`, istoric, preț pe casă, probabilități de-vigate. */
export const getMatchOdds = (slug) => orNull(request(`/matches/${enc(slug)}/odds`));
/** Agregatele de sezon și ferestrele de formă ale echipei (≈ 3 MB: nu se cheamă pe fiecare meci). */
export const getTeamData = (slug) => orNull(request(`/teams/${enc(slug)}/data`));
export const getLeague = (id) => orNull(request(`/leagues/${enc(id)}`));
export const getLeagueSeason = (id, fsSeasonId) => orNull(request(`/leagues/${enc(id)}/seasons/${enc(fsSeasonId)}`));
export const getFsMatch = (fsMatchId) => orNull(request(`/fs/matches/${enc(fsMatchId)}`));
export const getFsTeam = (fsTeamId) => orNull(request(`/fs/teams/${enc(fsTeamId)}`));
export const getFsSeason = (fsSeasonId, { page, perPage } = {}) => orNull(request(`/fs/seasons/${enc(fsSeasonId)}`, { query: { page, per_page: perPage } }));
export const listFsLeagues = () => request('/fs/leagues');
export const listFsCountries = () => request('/fs/countries');
export const getFsPlayer = (fsPlayerId) => orNull(request(`/fs/players/${enc(fsPlayerId)}`));
export const getFsReferee = (fsRefereeId) => orNull(request(`/fs/referees/${enc(fsRefereeId)}`));
export const getFsManager = (fsManagerId) => orNull(request(`/fs/managers/${enc(fsManagerId)}`));

/** `operationId` din contract → funcția clientului și calea; testul de contract le compară cu YAML-ul. */
export const FOOTYSTATS_ROUTES = {
  get_match_data: { fn: getMatchData, path: '/matches/{slug}/data' },
  get_match_odds: { fn: getMatchOdds, path: '/matches/{slug}/odds' },
  get_team_data: { fn: getTeamData, path: '/teams/{slug}/data' },
  get_league: { fn: getLeague, path: '/leagues/{id}' },
  get_league_season: { fn: getLeagueSeason, path: '/leagues/{id}/seasons/{fsSeasonId}' },
  get_fs_match: { fn: getFsMatch, path: '/fs/matches/{fsMatchId}' },
  get_fs_team: { fn: getFsTeam, path: '/fs/teams/{fsTeamId}' },
  get_fs_season: { fn: getFsSeason, path: '/fs/seasons/{fsSeasonId}' },
  list_fs_leagues: { fn: listFsLeagues, path: '/fs/leagues' },
  list_fs_countries: { fn: listFsCountries, path: '/fs/countries' },
  get_fs_player: { fn: getFsPlayer, path: '/fs/players/{fsPlayerId}' },
  get_fs_referee: { fn: getFsReferee, path: '/fs/referees/{fsRefereeId}' },
  get_fs_manager: { fn: getFsManager, path: '/fs/managers/{fsManagerId}' },
};

/** `from`/`to` din API acceptă doar YYYY-MM-DD, nu ISO 8601 complet. */
export function toApiDate(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) throw new TypeError(`dată invalidă: ${value}`);
  return d.toISOString().slice(0, 10);
}

/**
 * Meciurile care intră în fereastra de predicție (implicit 2–48h înainte de start).
 * Filtrul de zi merge la API; fereastra exactă în ore se aplică local, fiindcă
 * API-ul are granularitate de zi.
 *
 * `meta.truncated` spune dacă `limit` a lăsat meciuri necitite ÎNAINTE de filtrul
 * pe ore — numărul de după filtru nu poate spune asta (trunc.mjs, review 10 dec 2026).
 */
export async function getUpcomingMatchesWithMeta({ hoursAhead = config.cron.hoursAhead, hoursMin = config.cron.hoursMin, league, limit = 100 } = {}) {
  const now = Date.now();
  const from = toApiDate(now + hoursMin * 3600_000);
  const to = toApiDate(now + hoursAhead * 3600_000);
  const { matches, meta } = await listMatchesWithMeta({ status: 'TIMED', league, from, to, limit });
  const inWindow = matches.filter((m) => {
    const t = new Date(m.match_date).getTime();
    return t >= now + hoursMin * 3600_000 && t <= now + hoursAhead * 3600_000;
  });
  return { matches: inWindow, meta: { ...meta, in_window: inWindow.length } };
}

export async function getUpcomingMatches(opts = {}) {
  return (await getUpcomingMatchesWithMeta(opts)).matches;
}

/** Sursele opționale ale bundle-ului și funcțiile care le aduc. */
const OPTIONAL_SOURCES = {
  match: getMatch,
  context: getMatchContext,
  bot_predictions: getBotPredictions,
  ml_1x2: getMl1x2,
  granular_stats: getGranularStats,
  corner_card_trends: getCornerCardTrends,
};

// Laboratorul (spec 008) are nevoie de liga meciului și de listele zilei: modelele suspendate sau ascunse pe ligă ies, iar o ligă
// neacoperită nu costă nicio cerere. Un singur client pe proces, ca listele să se ceară o dată pe oră.
const labClient = createLabClient({ fetchModels: getLabModels, fetchLeagues: getLabLeagues, fetchMatchLab: getMatchLab });

export const DEFAULT_INCLUDE = ['context', 'bot_predictions', 'ml_1x2', 'corner_card_trends', 'match', 'lab'];

/**
 * Pachetul complet pentru un meci. `models` e obligatoriu; restul surselor nu
 * blochează predicția dacă lipsesc — se raportează în `partial`.
 *
 * `fallbackMatch`: obiectul din lista /matches; cotele lui se folosesc când
 * /matches/{slug} eșuează sau nu are cote.
 *
 * ml_1x2 dă 404 în afara celor 5 ligi mari (sau când modelul e oprit), iar
 * corner_card_trends poate întoarce `eligible: false` — ambele sunt normale.
 * `lab` (experimental) vine după restul, deja normalizat (`normalizeMatchLab`); pe ligile neacoperite nu se cere nimic.
 */
export async function fetchMatchBundle(slug, { include = DEFAULT_INCLUDE, fallbackMatch = null } = {}) {
  const wanted = include.filter((name) => OPTIONAL_SOURCES[name]);
  const [modelsResult, ...rest] = await Promise.allSettled([
    getMatchModels(slug),
    ...wanted.map((name) => OPTIONAL_SOURCES[name](slug)),
  ]);

  if (modelsResult.status === 'rejected') {
    const reason = modelsResult.reason;
    throw new ApiError(`models indisponibile pentru ${slug}: ${reason?.message}`, {
      code: reason?.code, status: reason?.status,
    });
  }

  const bundle = { slug, models: modelsResult.value };
  const failed = [];
  wanted.forEach((name, i) => {
    const r = rest[i];
    bundle[name] = r.status === 'fulfilled' ? r.value : null;
    if (r.status === 'rejected') {
      failed.push({ source: name, error: r.reason?.message, code: r.reason?.code, status: r.reason?.status ?? null });
    }
  });
  if (include.includes('lab')) {
    const m = bundle.match?.data ?? bundle.match;
    bundle.lab = await labClient.forMatch(slug, m?.league_name ? m : fallbackMatch);
    // Nu intră în `partial`: lipsa laboratorului nu schimbă nimic din ce a văzut botul; motivul rămâne în `bundle.lab.reason`.
    if (bundle.lab.reason?.startsWith('error')) log.warn('lab_unavailable', { slug, reason: bundle.lab.reason });
  }
  bundle.partial = failed.length ? failed : null;
  bundle.fetched_at = new Date().toISOString();

  // Cotele de piață vin pe /matches/{slug}, doar pentru chei cu scope admin.
  // Dacă cererea per meci a picat, folosim cotele deja primite în lista
  // /matches (`fallbackMatch`) — altfel un 503 schimba tăcut pick-ul.
  const own = extractOdds(bundle.match);
  const odds = own ?? extractOdds(fallbackMatch);
  bundle.market_odds = odds?.odds ?? null;
  bundle.market_odds_meta = odds ? { ...odds.meta, from_listing: !own } : null;
  return bundle;
}

/* ---------- football-data.org (opțional) ---------- */

export async function getFootballDataFixtures({ competition, dateFrom, dateTo } = {}) {
  if (!config.footballData.token) {
    throw new ApiError('FOOTBALL_DATA_TOKEN lipsește — sursa football-data.org e dezactivată');
  }
  const path = competition ? `/competitions/${competition}/matches` : '/matches';
  return request(path, {
    base: config.footballData.baseUrl,
    query: { dateFrom, dateTo },
    headers: { 'X-Auth-Token': config.footballData.token },
  });
}

export default {
  toApiDate, listMatches, listMatchesWithMeta, listMatchesPage, MAX_PAGE_LIMIT, getMatch,
  getGranularStats, getCornerCardTrends, getMatchStats, getMatchTotals, limiter, DEFAULT_INCLUDE, extractOdds, getMatchModels, getMatchContext, getBotPredictions,
  getMl1x2, listBots, getMatchData, getMatchOdds, getTeamData, getLeague, getLeagueSeason, getFsMatch, getFsTeam, getFsSeason, listFsLeagues, listFsCountries, getFsPlayer, getFsReferee, getFsManager, FOOTYSTATS_ROUTES, getLabModels, getLabLeagues, getLabModel, getLabModelEvaluation, getMatchLab, listBuilders, getMatchBuilder, getBuilderModel, getUpcomingMatches, getUpcomingMatchesWithMeta, fetchMatchBundle, getFootballDataFixtures, ApiError,
};
