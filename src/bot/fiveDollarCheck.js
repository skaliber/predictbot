/**
 * Cotele Bet365 din 5DollarFootballAPI, aplicate pe lista scurtă din /bets.
 *
 * Ce aduc în plus față de PredictCamp:
 *   - probabilitatea pieței pe Over/Under (scara fixă 0.5…9.5) și BTTS, unde
 *     până acum aveam doar 1X2 → legurile pe goluri pot fi comparate cu piața;
 *   - mișcarea cotei: prima cotă Bet365 (opening) vs cea curentă (closing =
 *     ultima pre-meci), ceea ce prinde știrile de lot deja prețuite.
 *
 * Același principiu ca la scores24: pick-ul NU se schimbă. Rezultatul e doar
 * prudent (`downgrade`) sau informativ (`note`). Totul aici e pur — rețeaua e
 * în src/lib/fiveDollar.js și scripts/fiveDollarOdds.js.
 */
import { devig } from '../betting/odds.js';
import { nameSimilarity, normalizeName, tokens } from '../lib/teamMatch.js';
import { flag } from './screening.js';
import { BudgetExhausted } from '../lib/fiveDollar.js';

/** Pragul de mișcare (pp, de-vigat) a cotei Bet365 de la deschidere, împotriva pick-ului. */
export const DRIFT_PP = 5;
/** Diferența model − piață peste care spunem explicit „suspectează modelul". */
export const MODEL_GAP_PP = 10;

const pct = (x) => `${Math.round(x * 100)}%`;
const ok = (...xs) => xs.every((x) => Number.isFinite(x) && x > 1);

/**
 * Lista scurtă: sita (cu rezervele), apoi legurile biletelor; fiecare meci o dată.
 * Cu `slugs` (meciurile rulării), lista e exact acele meciuri, și cele fără pick în sită.
 */
export function shortlist(report, { max, slugs = null } = {}) {
  const bySlug = new Map();
  const add = (slug, match, selection, modelProb) => {
    if (!slug || !match) return;
    if (!bySlug.has(slug)) bySlug.set(slug, { slug, home: match.home, away: match.away, kickoff: match.kickoff, league: match.league, selections: [] });
    const e = bySlug.get(slug);
    if (selection && !e.selections.some((s) => s.selection === selection)) e.selections.push({ selection, model_prob: modelProb ?? null });
  };
  for (const p of report.sieve?.play ?? []) add(p.slug, p.match, p.pick, null);
  for (const s of report.slips ?? []) for (const l of s.legs ?? []) {
    add(l.slug, l.match, l.pick?.selection, Number.isFinite(l.pick?.prob_pct) ? l.pick.prob_pct / 100 : null);
  }
  if (slugs) for (const c of [...(report.candidates ?? []), ...(report.excluded ?? [])]) if (slugs.includes(c.slug)) add(c.slug, c.match, null, null);
  const all = [...bySlug.values()].filter((e) => e.kickoff && (!slugs || slugs.includes(e.slug)));
  return all.slice(0, max ?? (slugs ? slugs.length : 8));
}

/**
 * Ferestre de max. 24h care acoperă toate kickoff-urile (API-ul refuză ferestre
 * mai lungi). Greedy: fiecare fereastră începe cu o oră înaintea primului meci
 * neacoperit. 48h de meciuri → 2–3 cereri, nu una per meci.
 */
export function windowsFor(items) {
  const ts = items.map((i) => Math.floor(new Date(i.kickoff).getTime() / 1000)).filter(Number.isFinite).sort((a, b) => a - b);
  const out = [];
  for (const t of ts) {
    if (out.length && t < out.at(-1)[1]) continue;
    const start = t - 3600;
    out.push([start, start + 86400]);
  }
  return out;
}

/** Fixture 5Dollar → forma pe care o înțelege matchFixtures. */
export function toFixture(f) {
  const iso = f?.kickoff_utc ?? (Number.isFinite(f?.kickoff_ts) ? new Date(f.kickoff_ts * 1000).toISOString() : null);
  return { id: f?.id, home: f?.teams?.home?.name, away: f?.teams?.away?.name, kickoff_utc: iso, date: iso?.slice(0, 10), league: f?.league?.name ?? null };
}

/**
 * Tokeni care apar în numele multor echipe (oraș, formă juridică, prefix istoric). O potrivire
 * susținută DOAR de unul dintre ei nu identifică echipa: „Union Berlin" vs „Hertha Berlin",
 * „Real Madrid" vs „Atletico Madrid", „Borussia Dortmund" vs „Borussia M'gladbach".
 */
export const GENERIC_TOKENS = new Set([
  'berlin', 'madrid', 'manchester', 'milan', 'milano', 'munich', 'munchen', 'london', 'lisbon', 'lisboa', 'sevilla', 'seville',
  'glasgow', 'bucuresti', 'bucharest', 'kyiv', 'kiev', 'moscow', 'moskva', 'istanbul', 'athens', 'rome', 'roma', 'genoa', 'sheffield',
  'bristol', 'birmingham', 'nottingham', 'liverpool', 'praha', 'prague', 'sofia', 'zagreb', 'belgrade', 'beograd', 'vienna', 'wien',
  'real', 'atletico', 'athletic', 'inter', 'internazionale', 'dynamo', 'dinamo', 'lokomotiv', 'spartak', 'sparta', 'slavia', 'olympique',
  'olympiacos', 'racing', 'deportivo', 'union', 'borussia', 'hertha', 'eintracht', 'fortuna', 'stade', 'stadium', 'rapid', 'steaua',
  'universitatea', 'politehnica', 'petrolul', 'young', 'boys', 'wanderers', 'rovers', 'albion', 'county', 'athletico', 'olimpia',
  'hapoel', 'maccabi', 'beitar', 'crvena', 'zvezda', 'red', 'star', 'nacional', 'national', 'academica', 'juventud', 'independiente',
]);

/** Similaritatea a două nume de echipă, cu refuzul potrivirii pe un singur token generic. */
export function teamSimilarity(a, b) {
  const s = nameSimilarity(a, b);
  const ta = tokens(a), tb = tokens(b);
  if (s <= 0 || ta.length < 2 || tb.length < 2) return s;
  const match = (x, y) => x === y || (x.length >= 3 && y.startsWith(x)) || (y.length >= 3 && x.startsWith(y));
  const shared = ta.filter((x) => tb.some((y) => match(x, y)));
  // Ambele nume au ≥ 2 tokeni și au în comun UN SINGUR token, generic → nu e aceeași echipă.
  // („Union Berlin" vs „1. FC Union Berlin" au doi tokeni comuni → rămâne potrivire.)
  return shared.length === 1 && GENERIC_TOKENS.has(shared[0]) ? 0 : s;
}

// Prefixe care nu schimbă liga („UEFA Champions League" = „Champions League").
const LEAGUE_FILLER = new Set(['uefa', 'fifa', 'english', 'spanish', 'german', 'italian', 'french', 'portuguese', 'dutch', 'the']);
// Aceeași ligă, nume diferite între surse.
const LEAGUE_ALIASES = { primeradivision: 'laliga', laligaeasports: 'laliga', ligue1mcdonalds: 'ligue1', ligue1ubereats: 'ligue1', seriea: 'seriea', epl: 'premierleague' };

/**
 * Ligile sunt compatibile? Necunoscut (lipsă pe o parte) → da. Incompatibil doar când e clar:
 * nivel diferit („Bundesliga" vs „2. Bundesliga", „Serie A" vs „Serie B") sau nume fără legătură.
 */
// „Germany Bundesliga I” = „Bundesliga”: țara se ignoră doar înaintea ligii ei, iar „I” e prima ligă.
const HOME_LEAGUE = { germany: 'bundesliga', england: 'premierleague', spain: 'laliga', italy: 'seriea', france: 'ligue1' };
const ROMAN = { i: '', ii: '2', iii: '3' };

export function leagueCompatible(a, b) {
  const toks = (x) => {
    let t = normalizeName(x).split(' ').filter((w) => w && !LEAGUE_FILLER.has(w)).map((w) => ROMAN[w] ?? w).filter(Boolean);
    const home = HOME_LEAGUE[t[0]];
    if (home && (LEAGUE_ALIASES[t.slice(1).join('')] ?? t.slice(1).join('')).replace(/\d+$/, '') === home) t = t.slice(1);
    return t;
  };
  const ta = toks(a), tb = toks(b);
  if (!ta.length || !tb.length) return true;
  const markers = (ts) => ts.filter((t) => /^\d+$/.test(t) || t.length === 1).sort().join(',');
  if (markers(ta) !== markers(tb)) return false;
  const key = (ts) => { const k = ts.join(''); return LEAGUE_ALIASES[k] ?? k; };
  const ka = key(ta), kb = key(tb);
  return ka === kb || ka.includes(kb) || kb.includes(ka);
}

/**
 * Perechi candidat ↔ fixture, cu motivul pentru fiecare candidat nepotrivit:
 *   - `paired`        → { fixture, score };
 *   - `not_covered`   → nicio echipă asemănătoare în ziua lui (±1) — de obicei liga nu e în planul cheii;
 *   - `ambiguous`     → două fixture-uri aproape la fel de bune; nu ghicim (`candidates`);
 *   - `name_mismatch` → cel mai bun candidat e sub prag (`best` cu numele și scorul, ca să se vadă de ce);
 *   - `league_mismatch` → echipele se potrivesc, dar liga diferă clar (`best`).
 * Filtrul de ligă se aplică doar când ambele părți au ligă.
 */
export function pairFixturesDetailed(items, fixtures, { minScore = 0.5, ambiguityGap = 0.15 } = {}) {
  const right = fixtures.map(toFixture).filter((f) => f.home && f.away && f.date);
  const dayMs = 86400000;
  const out = new Map();
  for (const it of items) {
    const t = new Date(it.kickoff).getTime();
    const day = new Date(`${new Date(t).toISOString().slice(0, 10)}T12:00:00Z`).getTime();
    const pool = right.filter((f) => Math.abs(new Date(`${f.date}T12:00:00Z`).getTime() - day) <= dayMs);
    const scored = pool.map((f) => ({
      f, s: Math.min(teamSimilarity(it.home, f.home), teamSimilarity(it.away, f.away)),
      // potrivire parțială (media, fără refuzul pe token generic) — doar ca să arătăm cel mai apropiat candidat
      partial: (nameSimilarity(it.home, f.home) + nameSimilarity(it.away, f.away)) / 2,
      league_ok: !it.league || !f.league || leagueCompatible(it.league, f.league),
    })).sort((x, y) => y.s - x.s || y.partial - x.partial);
    const r2 = (x) => Math.round(x * 100) / 100;
    const desc = (x) => ({ id: x.f.id, home: x.f.home, away: x.f.away, league: x.f.league, score: r2(x.s), partial: r2(x.partial) });
    const ok = scored.filter((x) => x.league_ok);
    const best = ok[0];
    if (!best || best.s < minScore) {
      const wrongLeague = scored.find((x) => !x.league_ok && x.s >= minScore);
      if (wrongLeague) { out.set(it.slug, { status: 'league_mismatch', best: desc(wrongLeague) }); continue; }
      const near = [...scored].sort((x, y) => y.partial - x.partial)[0];
      out.set(it.slug, near && near.partial > 0 ? { status: 'name_mismatch', best: desc(near) } : { status: 'not_covered' });
      continue;
    }
    if (ok[1] && ok[1].s >= minScore && best.s - ok[1].s < ambiguityGap) {
      out.set(it.slug, { status: 'ambiguous', candidates: ok.filter((x) => x.s >= minScore && best.s - x.s < ambiguityGap).map(desc) });
      continue;
    }
    out.set(it.slug, { status: 'paired', fixture: best.f, score: best.s });
  }
  return out;
}

/** Motivul în limbaj uman, pentru `reason` din JSON. */
export function pairReason(p) {
  const b = p?.best ? `${p.best.home} – ${p.best.away}${p.best.league ? ` (${p.best.league})` : ''}, potrivire ${p.best.score} (parțial ${p.best.partial})` : '';
  switch (p?.status) {
    case 'not_covered': return 'meciul nu apare în ligile acoperite de planul cheii (Free: top-5 europene)';
    case 'ambiguous': return `potrivire ambiguă: ${p.candidates.map((c) => `${c.home} – ${c.away}`).join(' / ')}`;
    case 'name_mismatch': return `niciun meci cu ambele echipe; cel mai apropiat: ${b}`;
    case 'league_mismatch': return `echipe asemănătoare, dar altă ligă: ${b}`;
    default: return null;
  }
}

/** Perechi candidat ↔ fixture (doar cele sigure). Ambiguu / nume diferit / altă ligă → nepotrivit, nu ghicim. */
export function pairFixtures(items, fixtures, opts) {
  const out = new Map();
  for (const [slug, p] of pairFixturesDetailed(items, fixtures, opts)) if (p.status === 'paired') out.set(slug, p.fixture);
  return out;
}

/**
 * Din răspunsul /fixtures/{id}/odds: piețele Bet365, opening și curent (closing = ultima pre-meci).
 * Fără Bet365 se ia prima casă din listă, dar se spune care: `bookmaker` (slug), `bookmaker_name`
 * (pentru mesaje) și `is_bet365`. Flag-urile nu mai pretind „Bet365" pe cotele altei case.
 */
export function marketFromOdds(data) {
  const books = data?.bookmakers ?? [];
  const isB365 = (b) => b?.slug === 'bet365' || /^bet\s*365$/i.test(String(b?.name ?? ''));
  const book = books.find(isB365) ?? books[0];
  const o = book?.odds;
  if (!o) return null;
  const stage = (x, k) => x?.[k] ?? null;
  const tri = (s) => (s && ok(s.home, s.draw, s.away) ? devig([s.home, s.draw, s.away], { method: 'shin' }).fair_probabilities : null);
  const two = (a, b) => (ok(a, b) ? devig([a, b], { method: 'proportional' }).fair_probabilities : null);
  const x12 = o['1x2'];
  const ladder = {};
  for (const l of o.goal_line_fixed ?? []) {
    if (!Number.isFinite(l?.line)) continue;
    const cur = l.closing ?? l.opening;
    ladder[l.line] = {
      current: cur ? two(cur.over, cur.under) : null,
      opening: l.opening ? two(l.opening.over, l.opening.under) : null,
    };
  }
  const bt = o.btts;
  // Cotele brute (nu doar probabilitățile de-vigate): selectorul multi-piață are
  // nevoie de prețul real pe Peste/Sub și BTTS ca să calculeze valoarea.
  const overUnderOdds = {};
  for (const l of o.goal_line_fixed ?? []) {
    const cur = l?.closing ?? l?.opening;
    if (Number.isFinite(l?.line) && cur && ok(cur.over, cur.under)) overUnderOdds[l.line] = { over: cur.over, under: cur.under };
  }
  const btCur = bt?.closing ?? bt?.opening;
  return {
    bookmaker: book.slug ?? book.name ?? null,
    bookmaker_name: isB365(book) ? 'Bet365' : (book.name ?? book.slug ?? 'casă necunoscută'),
    is_bet365: isB365(book),
    x12: { current: tri(stage(x12, 'closing') ?? stage(x12, 'opening')), opening: tri(stage(x12, 'opening')), opened_at: x12?.opening?.opened_at ?? null },
    x12_odds: stage(x12, 'closing') ?? stage(x12, 'opening'),
    over_under: ladder, // { 2.5: { current: [pOver, pUnder], opening: [...] } }
    over_under_odds: overUnderOdds, // { 2.5: { over, under } } — cotele curente
    btts_odds: btCur && ok(btCur.yes, btCur.no) ? { yes: btCur.yes, no: btCur.no } : null,
    btts: {
      current: (() => { const s = bt?.closing ?? bt?.opening; return s ? two(s.yes, s.no) : null; })(),
      opening: bt?.opening ? two(bt.opening.yes, bt.opening.no) : null,
    },
  };
}

/** Probabilitatea pieței pentru selecția noastră, la etapa cerută ('current' | 'opening'). */
export function marketProb(selection, m, at = 'current') {
  if (!m) return null;
  const s = String(selection ?? '');
  const x = m.x12?.[at];
  if (x) {
    const [h, d, a] = x;
    const map = { '1': h, X: d, '2': a, '1X': h + d, X2: d + a, '12': h + a };
    if (s in map) return map[s];
  }
  let mm = s.match(/^(Over|Under) (\d+(?:\.\d+)?)$/);
  if (mm) {
    const p = m.over_under?.[Number(mm[2])]?.[at];
    return p ? (mm[1] === 'Over' ? p[0] : p[1]) : null;
  }
  mm = s.match(/^BTTS (Yes|No)$/);
  if (mm) { const p = m.btts?.[at]; return p ? (mm[1] === 'Yes' ? p[0] : p[1]) : null; }
  return null;
}

/**
 * Cântărirea pe Bet365 pentru un pick. `fd` e intrarea meciului din JSON-ul
 * scris de scripts/fiveDollarOdds.js; `modelProb` = probabilitatea modelului
 * nostru (doar la legurile din bilete — sita e deja pe piață).
 */
export function weighFiveDollar(ours, fd, { modelProb = null } = {}) {
  const out = { flags: [], pro: [], contra: [], market_prob: null, opening_prob: null, drift_pp: null, bookmaker: null };
  if (!fd?.found) {
    out.flags.push(flag('FIVEDOLLAR_NOT_COVERED', 'note',
      `Fără cote Bet365 din 5DollarFootballAPI: ${fd?.reason ?? 'meciul nu e pe lista scurtă verificată'}.`));
    return out;
  }
  // Casa reală a cotelor: Bet365 de regulă, altfel prima casă din răspuns (vezi marketFromOdds).
  // Datele vechi (fără bookmaker_name) erau doar Bet365 sau aveau slug-ul casei în `bookmaker`.
  const bk = fd.market?.bookmaker_name ?? (!fd.market?.bookmaker || fd.market.bookmaker === 'bet365' ? 'Bet365' : fd.market.bookmaker);
  const bkData = { bookmaker: fd.market?.bookmaker ?? null, is_bet365: bk === 'Bet365' };
  out.bookmaker = bk;
  const now = marketProb(ours, fd.market, 'current');
  const open = marketProb(ours, fd.market, 'opening');
  out.market_prob = now; out.opening_prob = open;
  if (now === null) {
    out.flags.push(flag('FIVEDOLLAR_NO_MARKET', 'note', `${bk} n-are preț pe „${ours}" la meciul ăsta.`, bkData));
    return out;
  }
  if (!bkData.is_bet365) {
    out.flags.push(flag('FIVEDOLLAR_NOT_BET365', 'note', `5DollarFootballAPI n-are Bet365 pe meciul ăsta; cotele de mai jos sunt de la ${bk}.`, bkData));
  }
  // Codurile BET365_* rămân (le citesc regulile și SKILL.md); casa reală e în mesaj și în `bookmaker`.
  out.flags.push(flag('BET365_PRICE', 'note', `${bk} (de-vigat): „${ours}" ${pct(now)}${open !== null ? `, la deschidere ${pct(open)}` : ''}.`,
    { market_prob: now, opening_prob: open, ...bkData }));

  if (open !== null) {
    const drift = (now - open) * 100;
    out.drift_pp = Math.round(drift * 10) / 10;
    if (drift <= -DRIFT_PP) {
      out.flags.push(flag('BET365_DRIFT', 'downgrade',
        `${bk} a coborât „${ours}" de la ${pct(open)} la ${pct(now)} de la deschidere — de obicei știri de lot deja prețuite.`,
        { opening_prob: open, market_prob: now, ...bkData }));
      out.contra.push(`${bk}: „${ours}" ${pct(open)} → ${pct(now)} de la deschidere`);
    } else if (drift >= DRIFT_PP) out.pro.push(`${bk}: „${ours}" ${pct(open)} → ${pct(now)} de la deschidere`);
  }

  if (now < 0.5) {
    out.flags.push(flag('BET365_NOT_FAVOURED', 'downgrade',
      `Pentru ${bk}, „${ours}" are doar ${pct(now)} — piața nu-l vede probabil. Nu poate fi SAFE.`, { market_prob: now, ...bkData }));
    out.contra.push(`${bk} dă „${ours}" doar ${pct(now)}`);
  } else out.pro.push(`${bk} dă „${ours}" ${pct(now)}`);

  if (Number.isFinite(modelProb) && (modelProb - now) * 100 >= MODEL_GAP_PP) {
    out.flags.push(flag('BET365_MODEL_GAP', 'note',
      `Modelul dă „${ours}" ${pct(modelProb)}, ${bk} ${pct(now)}. La diferențe mari, de obicei greșește modelul (BACKTEST.md), nu piața.`,
      { model_prob: modelProb, market_prob: now, ...bkData }));
  }
  return out;
}

/**
 * Strânge cotele pentru lista scurtă cu un client deja construit (src/lib/fiveDollar.js).
 * Nu face rețea singur — o face clientul, cu buget și cache — deci se testează cu un client fals.
 *
 * Bugetul se poate termina oriunde; ce s-a strâns rămâne:
 *   - lista de meciuri vine pe ferestre de 24h; dacă bugetul se termină la a doua fereastră,
 *     candidații deja potriviți din prima își păstrează perechea (și cotele, din cache sau nu);
 *   - doar candidații din ferestrele neaduse primesc „buget oprit", cu fereastra respectivă;
 *   - după oprire clientul mai poate servi din cache, deci încercăm totuși fiecare cerere.
 * @returns {{ matches: object, stopped: string|null }}
 */
export async function collectFiveDollar(items, client) {
  const matches = {};
  let stopped = null;
  const fixtures = [];
  const missing = []; // ferestrele care n-au putut fi aduse
  for (const [s, e] of windowsFor(items)) {
    try {
      fixtures.push(...(await client.fixturesWindow(s, e)).fixtures);
    } catch (err) {
      if (!(err instanceof BudgetExhausted)) throw err;
      stopped ??= err.message;
      missing.push([s, e]);
    }
  }
  const inMissing = (it) => {
    const t = Math.floor(new Date(it.kickoff).getTime() / 1000);
    return missing.some(([s, e]) => t >= s && t < e);
  };
  const detailed = pairFixturesDetailed(items, fixtures);
  for (const it of items) {
    const p = detailed.get(it.slug);
    if (p?.status !== 'paired') {
      // Nepotrivit DIN CAUZA bugetului doar dacă fereastra lui n-a venit; altfel motivul real.
      matches[it.slug] = inMissing(it)
        ? { found: false, status: 'budget', reason: `buget oprit: ${stopped} (lista de meciuri pentru fereastra lui n-a fost adusă)` }
        : { found: false, status: p?.status ?? 'not_covered', reason: pairReason(p), ...(p?.best ? { best_candidate: p.best } : {}), ...(p?.candidates ? { candidates: p.candidates } : {}) };
      continue;
    }
    const fx = p.fixture;
    try {
      const market = marketFromOdds(await client.fixtureOdds(fx.id));
      matches[it.slug] = market
        ? { found: true, fixture_id: fx.id, league: fx.league, kickoff_utc: fx.kickoff_utc, teams: { home: fx.home, away: fx.away }, market }
        : { found: false, status: 'no_odds', fixture_id: fx.id, reason: 'nicio casă n-are cote pe meciul ăsta' };
    } catch (err) {
      if (!(err instanceof BudgetExhausted)) throw err;
      stopped ??= err.message;
      matches[it.slug] = { found: false, status: 'budget', fixture_id: fx.id, teams: { home: fx.home, away: fx.away }, reason: `buget oprit: ${err.message}` };
    }
  }
  return { matches, stopped };
}

/**
 * Lipește rezultatul 5Dollar în JSON-ul extern (scores24), pe slug, sub cheia `fivedollar`.
 * Meciurile verificate doar de 5Dollar apar ca intrări noi, cu `found: false` pe scores24.
 */
export function mergeFiveDollar(external, fd) {
  const matches = { ...(external?.matches ?? {}) };
  for (const [slug, m] of Object.entries(fd?.matches ?? {})) matches[slug] = { ...(matches[slug] ?? { found: false }), fivedollar: m };
  return { ...external, matches, fivedollar_budget: fd?.budget ?? null };
}

export default { mergeFiveDollar, collectFiveDollar, shortlist, windowsFor, toFixture, pairFixtures, pairFixturesDetailed, pairReason, teamSimilarity, leagueCompatible, marketFromOdds, marketProb, weighFiveDollar, DRIFT_PP, MODEL_GAP_PP };
