/**
 * Consiliul de agenți: pick-urile pornesc din DATE, nu din cote (cerința
 * utilizatorului, 12 dec 2026: „ai date, ele trebuie să decidă; cotele sunt
 * ultima chestie").
 *
 * Fluxul (Pasul 3e în SKILL.md):
 *  1. `councilDossier` — fișa fiecărui meci FĂRĂ nicio cotă și fără
 *     probabilitatea pieței: modele, formă, H2H, medii pe teren, granular
 *     calibrat, clasament, absențe / presă / rotație.
 *  2. Runda 1: trei membri propun independent pick-uri (1X2, dublă șansă,
 *     goluri, BTTS, cornere) cu șansă și argumente din date.
 *  3. Runda 2 (discuția): fiecare membru citește propunerile celorlalți și își
 *     scrie poziția finală (păstrează, schimbă sau renunță, cu motiv).
 *  4. `mergeCouncil` — rămâne ce susțin cel puțin 2 membri în runda finală;
 *     șansa e mediana lor.
 *  5. `councilPicks` — abia acum se atașează cota (cotele de casă, apoi
 *     dutching din 1X2); fără cotă, `odds: 0`. Pick-urile trec apoi prin
 *     validatori (site-uri, presă, FotMob) și votul orb al panelului, ca
 *     orice pick (reviewPanel), iar builderele se compun din ce rămâne.
 *
 * Totul e determinist și testat (tests/council.test.js).
 */
import { oddsBook, normalizeSelection } from './marketSelector.js';

const r1 = (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : null);

/** Chei care țin de cote / piață: nu intră în dosarul consiliului. */
const ODDS_KEY = /odds|market|price|bookmaker|implied|edge|ev_pct|favourite/i;

/** Copie fără nicio cheie de cotă / piață, la orice adâncime. */
export function stripOdds(v) {
  if (Array.isArray(v)) return v.map(stripOdds);
  if (!v || typeof v !== 'object') return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) if (!ODDS_KEY.test(k)) out[k] = stripOdds(x);
  return out;
}

/**
 * Fișa unui meci pentru consiliu, din `matchDetail` (d) și scores24 / FotMob (e).
 * Fără cote: consiliul judecă pe date.
 */
export function councilDossier(d, e = null, extra = {}) {
  if (!d || d.error) return null;
  const sh = d.granular_sheet ?? {};
  const lines = {};
  for (const [k, m] of Object.entries(sh.markets ?? {})) {
    // Sub X = 100 − Peste X: doar Peste, ca dosarul să rămână citibil.
    if (!m || m.one_sided || /\bUnder\b/.test(k)) continue;
    lines[k] = { pct: r1(m.freq_pct), n: m.n ?? null, calibrated: Boolean(m.calibrated), home: r1(m.home_pct), away: r1(m.away_pct), league: r1(m.league_pct) };
  }
  const fm = e?.fotmob?.ok ? e.fotmob : null;
  const unav = (side) => (fm?.[side]?.unavailable ?? []).map((u) => `${u.name} (${u.type ?? '?'})`);
  return stripOdds({
    match: d.match ? { home: d.match.home, away: d.match.away, league: d.match.league, kickoff: d.match.kickoff } : null,
    models: {
      ensemble: d.ensemble ?? null,
      monte_carlo: d.monte_carlo ?? null,
      totals_goals: d.totals_goals ?? null,
      handicap: d.handicap ?? null,
      own_poisson: d.own ?? null,
    },
    form: d.form ?? null,
    h2h: d.h2h ?? null,
    venue: { home_at_home: sh.home_at_home ?? null, away_away: sh.away_away ?? null, venue_avg_goals: sh.venue_avg_goals ?? null },
    table: sh.table ?? null,
    granular_source: d.granular_source ?? null,
    granular_lines: lines,
    teams: extra.teams ?? null,
    predictcamp_bots: extra.bots ?? null,
    ml_1x2: extra.ml1x2 ?? null,
    corners: d.corners ?? null,
    corners_input: d.corners_input ?? null,
    cards: d.cards ?? null,
    press: e ? {
      scores24_found: Boolean(e.found),
      news_summary: e.news_summary ?? e.news_reason ?? null,
      absences: (e.absences ?? []).map((a) => `${a.team}: ${a.player} ${a.status}${a.key ? ' (cheie)' : ''}`),
      rotation: e.rotation ?? [],
      postponed: Boolean(e.postponed),
      fotmob_lineup: fm?.lineup_type ?? null,
      fotmob_unavailable: fm ? { home: unav('home'), away: unav('away') } : null,
    } : null,
  });
}

/** Slug PredictCamp al echipei din nume („Málaga CF" → malaga-cf). */
export function teamSlug(name) {
  return String(name ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

const DAY = 86400000;

/**
 * Evoluția unei echipe din /teams/{slug}, /trends și /stats?period=last10:
 * forma, golurile, scorurile recente, oboseala (zile de pauză, meciuri în 14 zile,
 * ultimul meci de cupă) — materia pentru discuția despre rotație.
 */
export function teamEvolution({ team = null, trends = null, stats = null } = {}, kickoff = null) {
  if (!team && !trends && !stats) return null;
  const ko = kickoff ? Date.parse(kickoff) : NaN;
  const played = (stats?.matches ?? [])
    .filter((m) => m && m.status === 'FINISHED' && (!Number.isFinite(ko) || Date.parse(m.match_date) < ko))
    .sort((a, b) => Date.parse(b.match_date) - Date.parse(a.match_date));
  const last = played[0] ?? null;
  const restDays = last && Number.isFinite(ko) ? Math.round((ko - Date.parse(last.match_date)) / DAY * 10) / 10 : null;
  const in14 = Number.isFinite(ko) ? played.filter((m) => ko - Date.parse(m.match_date) <= 14 * DAY).length : null;
  const comp = (m) => String(m?.slug ?? '').replace(/-\d{4}-\d{2}-\d{2}$/, '').split('-vs-')[0].split('-').slice(0, 2).join('-');
  const ou = (stats?.over_under?.all?.lines ?? stats?.over_under?.selection?.lines ?? []);
  const n = stats?.results?.matches ?? null;
  return {
    form_last10: team?.form?.last10 ?? null,
    season: team?.key_facts ?? null,
    last10: stats ? {
      results: stats.results ?? null,
      goals_for_pm: stats.goals_for?.per_match ?? null,
      goals_against_pm: stats.goals_against?.per_match ?? null,
      btts: stats.btts ? `${stats.btts.yes}/${stats.btts.matches}` : null,
      clean_sheets: stats.clean_sheets ? `${stats.clean_sheets.count}/${stats.clean_sheets.matches}` : null,
      over: Object.fromEntries(ou.map((l) => [l.line, n ? `${l.over}/${n}` : l.over])),
      scores: (stats.trend ?? []).slice(-8).map((t) => `${t.for}-${t.against}`),
    } : null,
    fatigue: {
      rest_days: restDays,
      matches_last_14d: in14,
      last_match: last ? { date: String(last.match_date).slice(0, 10), match: `${last.home_name} – ${last.away_name}`, competition: comp(last) } : null,
    },
    trends: (trends?.groups ?? []).flatMap((g) => (g.lines ?? []).map((l) => l.text)).filter(Boolean).slice(0, 8),
  };
}

/** Boții PredictCamp pe meci: câte predicții pe fiecare rezultat și încrederea medie. */
export function botsSummary(res) {
  const bots = Array.isArray(res?.bots) ? res.bots : [];
  if (!bots.length) return null;
  const by = {};
  for (const b of bots) {
    const k = `${b.market ?? '1x2'}:${b.prediction}`;
    by[k] = by[k] ?? { n: 0, conf: 0 };
    by[k].n += 1; by[k].conf += Number(b.confidence) || 0;
  }
  return Object.fromEntries(Object.entries(by).map(([k, v]) => [k, { bots: v.n, avg_confidence: Math.round(v.conf / v.n) }]));
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Șansa ca fracție: acceptă 0–1 sau 0–100 (procente, doar dacă > 1). */
export function asProb(p) {
  const x = Number(p);
  if (!Number.isFinite(x) || x <= 0) return null;
  const f = x > 1 ? x / 100 : x;
  return f > 0 && f <= 1 ? f : null;
}

/**
 * Împacă pozițiile finale ale membrilor.
 * @param {{ member: string, picks: { slug, selection, prob, argument? }[] }[]} rounds
 * @returns {{ slug, selection, prob, support, members, arguments }[]}
 */
export function mergeCouncil(rounds, { minSupport = 2, minProb = 0 } = {}) {
  const groups = new Map();
  const seen = new Set();
  for (const r of Array.isArray(rounds) ? rounds : []) {
    const member = String(r?.member ?? '');
    if (!member || seen.has(member)) continue; // un singur vot pe membru
    seen.add(member);
    const mine = new Set();
    for (const p of Array.isArray(r.picks) ? r.picks : []) {
      const sel = normalizeSelection(p?.selection);
      const prob = asProb(p?.prob);
      if (!p?.slug || !sel || prob === null) continue;
      const key = `${p.slug}\u0000${sel}`;
      if (mine.has(key)) continue;
      mine.add(key);
      const g = groups.get(key) ?? { slug: p.slug, selection: sel, probs: [], members: [], arguments: [] };
      g.probs.push(prob); g.members.push(member);
      if (p.argument) g.arguments.push(`${member}: ${p.argument}`);
      groups.set(key, g);
    }
  }
  return [...groups.values()]
    .filter((g) => g.members.length >= minSupport)
    .map((g) => ({ slug: g.slug, selection: g.selection, prob: Math.round(median(g.probs) * 1000) / 1000, support: g.members.length, members: g.members, arguments: g.arguments }))
    .filter((g) => g.prob >= minProb)
    .sort((a, b) => a.slug.localeCompare(b.slug) || b.prob - a.prob);
}

/**
 * Cota se atașează abia acum. `books[slug]` = cotele de casă (odds-<data>.json → odds),
 * `market1x2[slug]` = [1, X, 2] pentru dutching. Fără cotă → odds 0.
 */
export function councilPicks(merged, { books = {}, market1x2 = {}, names = {} } = {}) {
  return (merged ?? []).map((m) => {
    const price = oddsBook({ market1x2: market1x2[m.slug] ?? null, bookmaker: books[m.slug] ?? null })[m.selection] ?? null;
    return {
      slug: m.slug, selection: m.selection, prob: m.prob,
      odds: price ? price.odds : 0, odds_source: price?.source ?? null,
      label: `${names[m.slug] ?? m.slug}: ${m.selection}`,
      role: 'council', council_support: m.support, council_members: m.members,
      sources: `consiliu ${m.support}/3: ${m.arguments.join(' | ')}`.slice(0, 600),
    };
  });
}

/** Unește pick-urile consiliului cu cele existente (selector), fără dubluri. */
export function mergePicks(existing, council) {
  const out = (existing ?? []).filter((p) => p && p.role !== 'council').map((p) => ({ ...p }));
  const idx = new Map(out.map((p, i) => [`${p.slug}\u0000${p.selection}`, i]));
  for (const c of council ?? []) {
    const k = `${c.slug}\u0000${c.selection}`;
    if (idx.has(k)) {
      const p = out[idx.get(k)];
      p.role = String(p.role ?? '').includes('council') ? p.role : `${p.role ?? ''}+council`.replace(/^\+/, '');
      p.council_support = c.council_support;
      if (!(p.odds > 1) && c.odds > 1) { p.odds = c.odds; p.odds_source = c.odds_source; }
    } else {
      idx.set(k, out.length);
      out.push(c);
    }
  }
  return out;
}

export default { stripOdds, teamSlug, teamEvolution, botsSummary, councilDossier, asProb, mergeCouncil, councilPicks, mergePicks };
