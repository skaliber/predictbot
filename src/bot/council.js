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
import { loadTierConfig } from './dataTier.js';
import { oddsBook, normalizeSelection, matrixProb, sideOfSelection } from './marketSelector.js';
import { dixonColesMatrix } from '../models/dixonColes.js';
import { scoreMatrix } from '../models/poisson.js';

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
    // FootyStats (spec 004): xG pre-meci, formă, lot estimativ; blocul n-are cote (se taie și proza de piață).
    footystats: d.footystats ?? null,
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

/** Slug PredictCamp al echipei din nume („Málaga CF" → malaga-cf); punctul se scoate, nu devine cratimă („St.Truiden" → sttruiden). */
export function teamSlug(name) {
  return String(name ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/&/g, 'and').replace(/\./g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/**
 * Slug-urile de încercat, în ordine. PredictCamp scoate „&" din slug-ul echipei
 * („Brighton & Hove Albion FC" → brighton-hove-albion-fc, nu brighton-and-hove-albion-fc,
 * care dă 404), dar păstrăm întâi forma cu „and" ca să nu stricăm echipele care o au.
 */
export function teamSlugCandidates(name) {
  const first = teamSlug(name);
  const noAmp = teamSlug(String(name ?? '').replace(/&/g, ' '));
  return [...new Set([first, noAmp].filter(Boolean))];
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
  const in14 = stats && Number.isFinite(ko) ? played.filter((m) => ko - Date.parse(m.match_date) <= 14 * DAY).length : null;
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
      last_match: last ? { date: String(last.match_date).slice(0, 10), match: `${last.home_name} – ${last.away_name}`, competition: last.league_name ?? last.league_code ?? '' } : null,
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
 * Probabilitățile modelelor pentru o selecție, din intrarea selectorului (`selector_input`):
 * motorul (matricea Dixon-Coles, din care eșantionează și Monte Carlo) și calculul propriu
 * (Poisson din mediile acasă / deplasare). Între ligi diferite, calculul propriu nu intră
 * pe piețele de rezultat, ca în selector. Cornerele și cartonașele nu au matrice: [].
 */
export function modelProbs(input, selection) {
  if (!input || /^(Corners|Cards) /.test(String(selection))) return [];
  const out = [];
  const dc = input.dc;
  if (dc && Number.isFinite(dc.lambda_home) && Number.isFinite(dc.lambda_away)) {
    const p = matrixProb(dixonColesMatrix(dc.lambda_home, dc.lambda_away, dc.rho ?? -0.03, 10), selection);
    if (Number.isFinite(p)) out.push({ source: 'motor', prob: Math.round(p * 1000) / 1000 });
  }
  const own = input.own;
  const sideMarket = sideOfSelection(selection) !== null || /^(X|12)$/.test(String(selection));
  if (own && Number.isFinite(own.home) && Number.isFinite(own.away) && !(input.cross_league && sideMarket)) {
    const p = matrixProb(scoreMatrix(own.home, own.away, 10), selection);
    if (Number.isFinite(p)) out.push({ source: 'own', prob: Math.round(p * 1000) / 1000 });
  }
  return out;
}

/**
 * Cota se atașează abia acum. `books[slug]` = cotele de casă (odds-<data>.json → odds),
 * `market1x2[slug]` = [1, X, 2] pentru dutching. Fără cotă → odds 0.
 *
 * `models[slug]` = `selector_input` din raport. Probabilitatea pick-ului e minimul dintre
 * mediana consiliului și modele, ca în selector: pe 12 dec 2026 consiliul a dat 80% pe
 * Brest / Heerenveen / Corvinul 1X, cu motorul la 76–77%, și pick-urile au ocolit pragul
 * de 78% al listei scurte. Mediana consiliului rămâne în `council_prob`.
 */
export function councilPicks(merged, { books = {}, market1x2 = {}, names = {}, models = {} } = {}) {
  return (merged ?? []).map((m) => {
    const price = oddsBook({ market1x2: market1x2[m.slug] ?? null, bookmaker: books[m.slug] ?? null })[m.selection] ?? null;
    const mp = modelProbs(models[m.slug], m.selection);
    const prob = Math.min(m.prob, ...mp.map((x) => x.prob));
    return {
      slug: m.slug, selection: m.selection, prob,
      council_prob: m.prob, model_probs: mp,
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

/**
 * Lista scurtă (12 dec 2026, cerința utilizatorului): consiliul propune zeci de
 * candidați, dar la panel și în buildere merg cel mult `top` (implicit 6), bine
 * verificați. Reguli:
 * - doar acord unanim (`minSupport`, implicit 3/3), șansă ≥ `minProb`, fără filtru pe cotă (informativă; lipsa ei
 *   se completează cu o cotă estimată 1/prob);
 * - un singur pick pe meci; pe un meci cu pick de rezultat eligibil, rezultatul are prioritate;
 * - plafon pe tip (`caps`): altfel lista devine iar „Sub 4.5 peste tot";
 * - clasa de date A–D a meciului (`src/bot/dataTier.js`, spec 005) ordonează candidații aflați la cel mult `tier_window_pp`
 *   (10 pp, din `config/data-tiers.json`) de cel mai bun: întâi clasa, apoi șansa; în afara ferestrei decide șansa. Nimeni nu e
 *   exclus pe clasă. Fără `tiers`, ordinea e doar după șansă.
 */
// sameSelection: aceeași selecție pe goluri / altele (ex. „Under 4.5") cel mult o dată
// pe lista scurtă + rezerve (12 dec 2026: „tot Sub 4.5 peste tot").
export const SHORTLIST = { top: 6, reserves: 2, minSupport: 3, minProb: 0.78,
  caps: { result: 3, under: 2, over: 2, other: 1 }, sameSelection: 1 };

/**
 * Cota e informativă (13 dec 2026): când nu există o cotă reală utilizabilă, se derivă una
 * estimată din probabilitate (1/prob), marcată „estimată". Nu filtrează nimic.
 */
export const ESTIMATED = 'estimată';
export function withOdds(p) {
  if (p.odds > 1 && p.odds_source !== ESTIMATED) return { odds: p.odds, odds_source: p.odds_source ?? null, odds_estimated: false };
  const prob = Number(p.prob);
  return prob > 0 && prob <= 1 ? { odds: Math.max(1.01, Math.round(100 / prob) / 100), odds_source: ESTIMATED, odds_estimated: true } : { odds: 0, odds_source: null, odds_estimated: false };
}

export function pickClass(sel) {
  const s = String(sel);
  if (/^([1X2]|1X|X2|12|DNB [12]|AH [12] [+-][\d.]+)$/.test(s)) return 'result';
  if (/^Corners|^Cards/.test(s)) return 'other';
  if (/(^|\s)Under\s/.test(s) || s === 'BTTS No') return 'under';
  if (/(^|\s)Over\s/.test(s) || s === 'BTTS Yes') return 'over';
  return 'other';
}

const TIER_RANK = { A: 0, B: 1, C: 2, D: 3 };
const tierOfSlug = (tiers, slug) => (tiers instanceof Map ? tiers.get(slug) : tiers?.[slug]) ?? null;
const rankOf = (t) => TIER_RANK[t] ?? 4; // fără clasă (necalibrat / necunoscut) ⇒ după D, dar tot la vot

export function shortlistCouncil(picks, opts = {}) {
  const { tiers = null, ...rest0 } = opts;
  const o = { ...SHORTLIST, tier_window_pp: loadTierConfig().tier_window_pp ?? 10, ...rest0, caps: { ...SHORTLIST.caps, ...(opts.caps ?? {}) } };
  const why = [];
  const eligible = [];
  for (const p of picks ?? []) {
    const reasons = [];
    if ((p.council_support ?? 0) < o.minSupport) reasons.push(`consiliu ${p.council_support ?? 0}/3 < ${o.minSupport}/3`);
    if (!(p.prob >= o.minProb)) reasons.push(`șansă ${Math.round((p.prob ?? 0) * 100)}% < ${Math.round(o.minProb * 100)}%`);
    if (reasons.length) why.push({ slug: p.slug, selection: p.selection, reason: reasons.join('; ') });
    else eligible.push({ ...p, ...withOdds(p), class: pickClass(p.selection), score: p.prob, ...(tiers ? { data_tier: tierOfSlug(tiers, p.slug) } : {}) });
  }
  // Un pick pe meci: rezultatul eligibil întâi, apoi cel mai sigur.
  const bySlug = new Map();
  for (const p of eligible) bySlug.set(p.slug, [...(bySlug.get(p.slug) ?? []), p]);
  const perMatch = [];
  for (const list of bySlug.values()) {
    list.sort((a, b) => Number(b.class === 'result') - Number(a.class === 'result') || b.prob - a.prob);
    // Alternativele meciului rămân la îndemână: dacă linia lui e deja pe listă, se ia următoarea.
    perMatch.push({ ...list[0], alts: list.slice(1) });
  }
  perMatch.sort((a, b) => b.score - a.score || b.prob - a.prob || a.slug.localeCompare(b.slug));
  if (tiers && perMatch.length) {
    // Fereastra: candidații la ≤ tier_window_pp de cel mai bun se ordonează întâi pe clasă, apoi pe șansă.
    const floor = perMatch[0].score - o.tier_window_pp / 100 - 1e-9;
    const inWin = perMatch.filter((x) => x.score >= floor).sort((a, b) => rankOf(a.data_tier) - rankOf(b.data_tier) || b.score - a.score || a.slug.localeCompare(b.slug));
    perMatch.splice(0, inWin.length, ...inWin);
  }
  const used = { result: 0, under: 0, over: 0, other: 0 };
  const sameSel = new Map();
  // Rezultatul (1, 1X…) e pe echipe diferite; doar liniile de goluri / altele se repetă identic.
  const selFull = (p) => p.class !== 'result' && (sameSel.get(p.selection) ?? 0) >= o.sameSelection;
  const take = (p) => { used[p.class] += 1; sameSel.set(p.selection, (sameSel.get(p.selection) ?? 0) + 1); };
  const chosen = [];
  const rest = [];
  const dropAlts = (p, kept) => {
    for (const x of [p, ...(p.alts ?? [])]) {
      if (x === kept || x.selection === kept?.selection) continue;
      why.push({ slug: x.slug, selection: x.selection, reason: selFull(x) && !kept ? `„${x.selection}" e deja pe listă (max. ${o.sameSelection})` : `un pick pe meci: rămâne ${kept?.selection ?? '—'}` });
    }
  };
  // Primul pick al meciului care nu repetă o linie deja aleasă (rezultatul întâi, apoi cel mai sigur).
  const firstFree = (p) => [p, ...(p.alts ?? [])].find((x) => !selFull(x)) ?? null;
  const clean = ({ alts, ...x }) => x;
  for (const p of perMatch) {
    const c = firstFree(p);
    if (!c) { dropAlts(p, null); continue; }
    if (chosen.length < o.top && used[c.class] < (o.caps[c.class] ?? 0)) { take(c); chosen.push(clean(c)); dropAlts(p, c); } else rest.push(p);
  }
  // Rezervele: următoarele, tot cu plafonul pe tip (pe lista scurtă + rezerve).
  const reserves = [];
  for (const p of rest) {
    if (reserves.length >= o.reserves) { why.push({ slug: p.slug, selection: p.selection, reason: 'în afara listei scurte (scor mai mic)' }); dropAlts(p, p); continue; }
    const c = firstFree(p);
    if (!c) { dropAlts(p, null); continue; }
    if (used[c.class] < (o.caps[c.class] ?? 0) + 1) { take(c); reserves.push(clean(c)); dropAlts(p, c); } else { why.push({ slug: c.slug, selection: c.selection, reason: `plafon pe tip „${c.class}" atins` }); dropAlts(p, c); }
  }
  return { shortlist: chosen, reserves, excluded: why, eligible: eligible.map(clean), rules: o };
}

export default { stripOdds, teamSlug, teamSlugCandidates, teamEvolution, botsSummary, councilDossier, asProb, mergeCouncil, councilPicks, modelProbs, mergePicks, shortlistCouncil, pickClass, SHORTLIST, withOdds, ESTIMATED };
