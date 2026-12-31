/**
 * Istoricul de meciuri terminate pentru măsurarea din spec 009. Nicio citire cu data meciului de la `CUTOFF` încolo
 * (FR-001): intervalul e refuzat, iar rândurile scăpate de API sunt aruncate.
 */
import { listMatchesWithMeta, extractOdds } from '../dataFetcher.js';

export const CUTOFF = '2026-07-01';
const DAY_MS = 86_400_000;
const WINDOW_DAYS = 14;
const PAGE_CAP = 3000;
const DUPLICATE_DAYS = 2;
const MAX_MARGIN = 0.2; // FR-023

const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
  && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

export function assertBeforeCutoff(from, to) {
  if (!isDay(to)) throw new Error(`interval refuzat: „to” lipsește sau e invalid (${to})`);
  if (to >= CUTOFF) throw new Error(`interval refuzat: to=${to} trebuie să fie înainte de ${CUTOFF}`);
  if (from !== undefined && (!isDay(from) || from > to)) throw new Error(`interval refuzat: from=${from} invalid pentru to=${to}`);
}

/** Ansamblul PredictCamp de pe rând: selecția și șansa ei (fracție), sau null (FR-015b). */
function ensembleOf(m) {
  const pick = String(m.ensemble_prediction ?? '').toUpperCase();
  let conf = Number(m.ensemble_confidence);
  if (conf > 1) conf /= 100;
  return ['1', 'X', '2'].includes(pick) && conf > 0 && conf <= 1 ? { pick, conf } : null;
}

/**
 * Dubluri, pe rânduri cronologice: aceleași echipe și același scor la cel mult 2 zile (FR-019), sau aceeași ligă, aceeași oră,
 * același scor și o echipă comună (FR-022: același meci sub două nume).
 */
function dedupeFixtures(sorted) {
  const byPair = new Map(), bySlot = new Map();
  const out = [];
  for (const r of sorted) {
    const pair = JSON.stringify([r.home, r.away, r.homeGoals, r.awayGoals]);
    const slot = JSON.stringify([r.league_code ?? r.league, r.date.slice(0, 13), r.homeGoals, r.awayGoals]);
    const recent = byPair.get(pair);
    const prev = recent && (Date.parse(r.day) - Date.parse(recent.day)) / DAY_MS <= DUPLICATE_DAYS
      ? recent
      : bySlot.get(slot)?.find((x) => [x.home, x.away].some((t) => t === r.home || t === r.away));
    if (prev) {
      // dubla poate fi singura cu cotă sau cu ansamblu
      if (!prev.odds && r.odds) Object.assign(prev, { odds: r.odds, odds_meta: r.odds_meta });
      prev.ens ??= r.ens;
      continue;
    }
    byPair.set(pair, r);
    if (!bySlot.has(slot)) bySlot.set(slot, []);
    bySlot.get(slot).push(r);
    out.push(r);
  }
  return out;
}

const margin = (odds) => odds.reduce((s, o) => s + 1 / o, 0) - 1;

/**
 * Curățarea rândurilor deja normalizate: cota cu marjă peste 20% se respinge (meciul rămâne), apoi dublurile. Idempotentă și
 * fără să atingă intrarea, deci se aplică și pe istoricul deja salvat, fără o nouă descărcare.
 */
export function cleanRows(rows) {
  const sorted = rows
    .map((r) => (r.odds && margin(r.odds) > MAX_MARGIN ? { ...r, odds: null, odds_meta: null } : { ...r }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.slug.localeCompare(b.slug));
  return dedupeFixtures(sorted);
}

/** Rândurile API → forma reluării: terminate, cu scor, înainte de `CUTOFF`, fără dubluri, cronologic. */
export function normalizeRows(rows) {
  const bySlug = new Map();
  for (const m of rows ?? []) {
    if (m?.status !== 'FINISHED' || !Number.isFinite(m.score_home) || !Number.isFinite(m.score_away)) continue;
    const t = new Date(m.match_date ?? NaN);
    if (Number.isNaN(t.getTime())) continue;
    const day = t.toISOString().slice(0, 10);
    if (day >= CUTOFF || !m.slug || bySlug.has(m.slug)) continue;
    const odds = extractOdds(m);
    bySlug.set(m.slug, {
      slug: m.slug,
      league: m.league_name ?? null,
      league_code: m.league_code == null ? null : String(m.league_code), // cheia de grupare: numele se repetă între țări
      home: m.home_team,
      away: m.away_team,
      homeGoals: m.score_home,
      awayGoals: m.score_away,
      date: t.toISOString(),
      day,
      odds: odds?.odds['1x2'] ?? null,
      odds_meta: odds?.meta ?? null, // source, fetched_at, updated_at (FR-018)
      ens: ensembleOf(m),
    });
  }
  return cleanRows([...bySlug.values()]);
}

/** Ferestre de `days` zile, cu capetele incluse și fără suprapunere. */
export function dateWindows(from, to, days = WINDOW_DAYS) {
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  const end = Date.parse(`${to}T00:00:00Z`);
  const out = [];
  for (let s = Date.parse(`${from}T00:00:00Z`); s <= end; s += days * DAY_MS) {
    out.push({ from: iso(s), to: iso(Math.min(end, s + (days - 1) * DAY_MS)) });
  }
  return out;
}

export async function fetchHistory({ from, to, concurrency = 6, fetchPage = listMatchesWithMeta, onWindow } = {}) {
  assertBeforeCutoff(from, to);
  if (!from) throw new Error('fetchHistory: „from” e obligatoriu');
  const windows = dateWindows(from, to);
  const results = new Array(windows.length);
  let next = 0, failed = false;
  const worker = async () => {
    while (!failed && next < windows.length) {
      const i = next++;
      const w = windows[i];
      try {
        const { matches, meta } = await fetchPage({ status: 'FINISHED', from: w.from, to: w.to, limit: PAGE_CAP });
        if (meta?.truncated) throw new Error(`listă trunchiată pe ${w.from}…${w.to} (peste ${PAGE_CAP} meciuri)`);
        results[i] = matches;
        onWindow?.(w, matches.length);
      } catch (err) { failed = true; throw err; }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  return normalizeRows(results.flat());
}

export default { CUTOFF, assertBeforeCutoff, cleanRows, normalizeRows, dateWindows, fetchHistory };
