/**
 * Proba de disponibilitate a rutelor (spec 005, R8, FR-013): ce rute răspund pe ce ligi.
 * `call(routeId, { slug, league, ids })` e injectat (rețeaua nu e atinsă aici); aruncă o eroare cu `.status` la HTTP != 2xx.
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export const KNOWN_REASONS = ['calibration_gate', 'not_computed', 'admin_scope_only', 'not_found', 'no_models', 'empty_payload', 'not_available', 'bad_request', 'validation_pending', 'post_match_not_available', 'not_validated_for_competition', 'http_500'];

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** Colectează `available: false` + `reason` din orice adâncime (ex. `/totals`: corners / sot). */
function nestedReasons(body, out = []) {
  if (!isObj(body)) return out;
  if (body.available === false) out.push(typeof body.reason === 'string' && body.reason ? body.reason : 'not_available');
  for (const v of Object.values(body)) if (isObj(v)) nestedReasons(v, out);
  return out;
}

/** Răspuns ⇒ `{ ok, reason, partial: string[] }`. */
export function classify(body) {
  if (body?.provider_fields === 'admin_scope_only' || body?.data?.provider_fields === 'admin_scope_only') return { ok: false, reason: 'admin_scope_only', partial: [] };
  if (isObj(body) && body.available === false) {
    return { ok: false, reason: typeof body.reason === 'string' && body.reason ? body.reason : (Array.isArray(body.models) && !body.models.length ? 'no_models' : 'not_available'), partial: [] };
  }
  const data = isObj(body) && 'data' in body ? body.data : body;
  if (data === null || data === undefined) return { ok: false, reason: 'empty_payload', partial: [] };
  if (isObj(data) && Object.keys(data).length && Object.values(data).every((v) => v === null)) return { ok: false, reason: 'empty_payload', partial: [] };
  return { ok: true, reason: null, partial: nestedReasons(data) };
}

const needsSlug = (r) => r.path.includes('{slug}');
const needsLeagueId = (r) => /\{(id|leagueId)\}/.test(r.path);
const needsFsId = (r) => /\{fs\w+Id\}/.test(r.path);
/** Rute pe echipă: `{slug}` e al echipei, nu al meciului (nu se poate deriva din slug-ul meciului). */
const teamRoute = (r) => /^\/teams\/\{slug\}/.test(r.path);

/** Cache simplu pe disc (`.bets/tmp/probe-cache/`), cheie `<rută>:<slug>`. */
export function diskCache(dir) {
  mkdirSync(dir, { recursive: true });
  const day = new Date().toISOString().slice(0, 10); // TTL: o zi calendaristică
  const file = (k) => join(dir, `${day}-${k.replace(/[^a-zA-Z0-9._-]/g, '_')}.json`);
  return {
    get: (k) => (existsSync(file(k)) ? JSON.parse(readFileSync(file(k), 'utf8')) : undefined),
    set: (k, v) => writeFileSync(file(k), JSON.stringify(v)),
  };
}

/**
 * @param {{leagues: {name: string, matches: {slug: string, ids?: object, teamSlug?: string}[]}[], routes: {id: string, path: string}[], call: Function, maxCalls?: number, cache?: {get, set}, now?: () => number}} opts
 * @returns {{leagues_tested: number, calls: number, stopped: string|null, routes: Record<string, object>}}
 */
export async function probeRoutes({ leagues, routes, call, maxCalls = 700, cache = null, now = () => Date.now(), leaguesByRoute = {} }) {
  const out = {};
  let calls = 0;
  let stopped = null;
  for (const r of routes) out[r.id] = { id: r.id, leagues_tested: 0, ok: 0, unavailable: 0, not_probed: 0, partial: 0, reasons: {}, latency_ms: [], per_league: {} };
  const bump = (o, reason) => { o.reasons[reason] = (o.reasons[reason] ?? 0) + 1; };

  outer:
  for (const r of routes) {
    const o = out[r.id];
    const global = !needsSlug(r) && !needsLeagueId(r) && !needsFsId(r);
    const targets = global ? [{ name: '(global)', matches: [{ slug: '' }] }] : (leaguesByRoute[r.id] ?? leagues);
    for (const lg of targets) {
      const m = lg.matches?.[0];
      let id = null;
      if (!global) {
        if (!m) { o.not_probed += 1; o.per_league[lg.name] = 'no_id'; continue; }
        if (needsSlug(r) && teamRoute(r) && !m.teamSlug) { o.not_probed += 1; o.per_league[lg.name] = 'no_id'; continue; }
        if (needsLeagueId(r) && m.ids?.league_id == null) { o.not_probed += 1; o.per_league[lg.name] = 'no_id'; continue; }
        if (needsFsId(r) && !Object.keys(m.ids ?? {}).some((k) => r.path.includes(`{${k}}`) && m.ids[k] != null)) { o.not_probed += 1; o.per_league[lg.name] = 'no_id'; continue; }
        id = m.ids ?? null;
      }
      const key = `${r.id}:${teamRoute(r) ? m?.teamSlug : m?.slug ?? ''}`;
      let res = cache?.get(key);
      if (res === undefined) {
        if (calls >= maxCalls) { stopped = 'max_calls'; break outer; }
        calls += 1;
        const t0 = now();
        try {
          const body = await call(r.id, { slug: teamRoute(r) ? m?.teamSlug : m?.slug, league: lg.name, ids: id, match: m });
          res = { body, ms: now() - t0 };
        } catch (e) {
          if (e?.status === 429) { stopped = '429'; break outer; }
          res = { error: { status: e?.status ?? null, code: e?.code ?? null }, ms: now() - t0 };
        }
        // Erorile tranzitorii (5xx, 429, rețea) nu se țin minte: la reluare se reîncearcă.
        if (!res.error || (res.error.status >= 400 && res.error.status < 500 && res.error.status !== 429)) cache?.set(key, res);
      }
      o.leagues_tested += 1;
      o.latency_ms.push(res.ms);
      let outcome;
      if (res.error) outcome = { ok: false, reason: res.error.status === 404 ? 'not_found' : (res.error.code ? String(res.error.code).toLowerCase() : `http_${res.error.status ?? 'error'}`), partial: [] };
      else if (isObj(res.body) && res.body.__status) outcome = { ok: false, reason: res.body.__status === 404 ? 'not_found' : `http_${res.body.__status}`, partial: [] };
      else outcome = classify(res.body);
      if (outcome.ok) o.ok += 1; else { o.unavailable += 1; bump(o, outcome.reason); }
      if (outcome.partial.length) { o.partial += 1; for (const p of outcome.partial) bump(o, p); }
      o.per_league[lg.name] = outcome.ok ? (outcome.partial.length ? `ok (parțial: ${[...new Set(outcome.partial)].join(', ')})` : 'ok') : outcome.reason;
    }
  }
  for (const o of Object.values(out)) {
    o.latency_ms_mean = o.latency_ms.length ? Math.round(o.latency_ms.reduce((a, b) => a + b, 0) / o.latency_ms.length) : null;
    delete o.latency_ms;
  }
  return { leagues_tested: leagues.length, calls, stopped, routes: out };
}

/** Rezultat al unei rute ⇒ câmpul `availability` din registru. */
export const toAvailability = (o) => ({ leagues_tested: o.leagues_tested, ok: o.ok, unavailable: o.unavailable, reasons: o.reasons });
