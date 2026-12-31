/**
 * Reluare walk-forward pentru ponderea pieței (spec 009): sursele pe (ligă, zi) se calculează o singură dată, apoi grila de
 * ponderi e aritmetică. Nimic din aceeași zi sau de după nu intră în istoric (FR-002).
 */
import { fitDixonColes, predictDixonColes } from '../models/dixonColes.js';
import { predictPoisson } from '../models/poisson.js';
import { buildRatings, predictElo } from '../models/elo.js';
import { blend } from '../models/ensemble.js';
import { devig } from '../betting/odds.js';
import { formBefore, sampleFor } from './replay.js';
import { historicalGranular } from './historicalGranular.js';
import { matchFixtures } from '../lib/teamMatch.js';
import { logLoss, pairedBootstrap } from '../lib/weightStats.js';

const DAY_MS = 86_400_000;
/** Cât trebuie să fi trecut de la startul unui meci din istoric până la primul meci al zilei (FR-019). */
const MIN_GAP_MS = 3 * 3_600_000;
/** `ml` există în producție doar în top-5 (FR-017). */
export const ML_CODES = Object.freeze(['PL', 'PD', 'SA', 'BL1', 'FL1']);
/** Cupele, pe coduri interne: europene (CL, EL, ECL) și naționale. */
export const CUP_CODES = Object.freeze(['CL', '245', '446', '150', '179', '198', '212', '320', '334']);
/** Competiții cu eliminare sau grupe: numărul inegal de meciuri e firesc. Sărite DOAR la verificarea de identitate. */
const UNEVEN_CODES = ['112', '171', '329', '350', '387'];
const EURO_CUPS = ['CL', '245', '446'];
/** FR-020: cât poate diferi media încrederii ansamblului de media prețului pe aceeași selecție. */
const MAX_CONFIDENCE_GAP = 0.05;
/** FR-022: peste atât față de mediana ligii, o „echipă” e de fapt două. */
const MAX_TEAM_RATIO = 1.35;
/** Numele pe care potrivirea cu football-data nu le leagă singură. */
const ALIASES = [[/^wolverhampton( wanderers)?( fc)?$/i, 'Wolves'], [/^queens park rangers( fc)?$/i, 'QPR']];
const alias = (name) => ALIASES.find(([re]) => re.test(name))?.[1] ?? name;
/** Pașii părții `s` din varianta egalată: 0 … 1 din 0,05. */
const ALIGN_GRID = Array.from({ length: 21 }, (_, i) => i / 20);
/** football-data.co.uk ↔ codul intern: doar Anglia, două divizii (FR-018). */
export const CLOSING_LEAGUES = Object.freeze({ PL: 'E0', 77: 'E1' });
const MIN_CLOSING = 200;
const trio = (p) => { const s = p.home_win + p.draw + p.away_win; return [p.home_win / s, p.draw / s, p.away_win / s]; };
const obj = (a) => ({ home_win: a[0], draw: a[1], away_win: a[2] });
const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** λ „Poisson naiv” — aceeași formulă ca `averages` din replay.js (neexportată acolo). */
function averages(history, home, away) {
  const stat = (team) => {
    let gf = 0, ga = 0, n = 0;
    for (const m of history) {
      if (m.home === team) { gf += m.homeGoals; ga += m.awayGoals; n++; }
      else if (m.away === team) { gf += m.awayGoals; ga += m.homeGoals; n++; }
    }
    return n ? { gf: gf / n, ga: ga / n } : null;
  };
  const h = stat(home), a = stat(away);
  if (!h || !a) return null;
  return {
    lambdaHome: Math.max(0.15, Math.min(6, (h.gf + a.ga) / 2)),
    lambdaAway: Math.max(0.15, Math.min(6, (a.gf + h.ga) / 2)),
  };
}

/** Ultimele 10 întâlniri directe, numărate din perspectiva gazdei de azi (oriunde s-ar fi jucat). */
export function h2hSummary(meetings, home, day) {
  const last = meetings.filter((m) => m.day < day).slice(-10);
  const out = { home_wins: 0, draws: 0, away_wins: 0, matches_analyzed: last.length };
  for (const m of last) {
    const diff = m.home === home ? m.homeGoals - m.awayGoals : m.awayGoals - m.homeGoals;
    out[diff > 0 ? 'home_wins' : diff < 0 ? 'away_wins' : 'draws']++;
  }
  return out;
}

/**
 * Sursele pentru O ligă. `rows`: meciurile ligii (orice ordine). `h2hRows`: tot istoricul în care se caută întâlnirile directe
 * (implicit `rows`).
 */
export function buildSources(rows, { evalFrom, windowDays = 365, minTrain = 80, h2hRows = rows } = {}) {
  const byDate = (a, b) => a.date.localeCompare(b.date) || a.slug.localeCompare(b.slug);
  const all = [...rows].sort(byDate);
  const meetings = new Map();
  for (const m of [...h2hRows].sort(byDate)) {
    const k = pairKey(m.home, m.away);
    if (!meetings.has(k)) meetings.set(k, []);
    meetings.get(k).push(m);
  }

  const out = [];
  let known = 0; // rândurile terminate „sigur” înainte de ziua curentă
  for (let start = 0, end; start < all.length; start = end) {
    const day = all[start].day;
    for (end = start; end < all.length && all[end].day === day;) end++;
    if (day < evalFrom) continue;
    const limit = Date.parse(all[start].date) - MIN_GAP_MS; // `all[start]` e primul meci al zilei
    while (known < start && Date.parse(all[known].date) <= limit) known++;
    const past = all.slice(0, known); // zile anterioare și cu minim 3 ore înainte
    const minDay = new Date(Date.parse(`${day}T00:00:00Z`) - windowDays * DAY_MS).toISOString().slice(0, 10);
    const history = past.filter((m) => m.day >= minDay);
    if (history.length < minTrain) continue;

    let fit;
    try { fit = fitDixonColes(history, { referenceDate: day, xi: 0.0065 }); } catch { continue; }
    const ratings = buildRatings(history);

    for (const m of all.slice(start, end)) {
      const avg = averages(history, m.home, m.away);
      if (!avg || !Number.isFinite(ratings[m.home]) || !Number.isFinite(ratings[m.away])) continue; // echipă fără trecut
      const g = historicalGranular(history, m.home, m.away);
      out.push({
        slug: m.slug, league: m.league, league_code: m.league_code, day, date: m.date,
        outcome: m.homeGoals > m.awayGoals ? '1' : m.homeGoals === m.awayGoals ? 'X' : '2',
        odds: m.odds,
        ens: m.ens ?? null,
        market: m.odds ? devig(m.odds, { method: 'shin' }).fair_probabilities : null,
        src: {
          dixonColes: trio(predictDixonColes({ fit, home: m.home, away: m.away })),
          poisson: trio(predictPoisson(avg)),
          elo: trio(predictElo({ ratingHome: ratings[m.home], ratingAway: ratings[m.away] })),
        },
        context: {
          home_form: formBefore(past, m.home),
          away_form: formBefore(past, m.away),
          h2h: h2hSummary((meetings.get(pairKey(m.home, m.away)) ?? []).filter((x) => Date.parse(x.date) <= limit), m.home, day),
        },
        sample_home: sampleFor(history, m.home),
        sample_away: sampleFor(history, m.away),
        granular_n: g ? Math.min(20, g._meta.home_sample + g._meta.away_sample) : 0,
      });
    }
  }
  return out;
}

const otherWeights = (personality) => Object.entries(personality.weights).filter(([k]) => k !== 'lab').reduce((s, [, w]) => s + w, 0);

/** Partea efectivă a sursei `lab` în amestecul de producție, cu toate sursele prezente (FR-003). */
export function liveShare(personality) {
  const lab = personality.weights.lab ?? 0;
  return lab / (lab + otherWeights(personality));
}

/** Inversa lui `liveShare`: ponderea brută care dă partea efectivă `w`. */
export function rawWeight(w, personality) {
  return (w / (1 - w)) * otherWeights(personality);
}

/**
 * Partea efectivă pe un meci (FR-017). `w` e valoarea nominală (toate sursele); ponderea brută `rawWeight(w)` rămâne fixă și se
 * renormalizează peste sursele care există în producție pe liga aceea (`ml` doar în top-5).
 */
export function effectiveShare(w, personality, leagueCode) {
  if (!(w > 0)) return 0;
  const all = otherWeights(personality);
  const here = all - (ML_CODES.includes(leagueCode) ? 0 : personality.weights.ml ?? 0);
  return (w * all) / (w * all + (1 - w) * here);
}

/** Amestecul surselor locale, fără `lab` și înainte de ajustare. `prudent`: `predictcamp` / `ml` devin prețul (FR-008). */
export function localBase(row, personality, { prudent = false } = {}) {
  const { lab, ...weights } = personality.weights;
  const sources = Object.fromEntries(Object.entries(row.src).map(([k, v]) => [k, obj(v)]));
  if (prudent && row.market) {
    sources.predictcamp = obj(row.market); // `blend` ignoră sursele fără pondere
    if (ML_CODES.includes(row.league_code)) sources.ml = obj(row.market);
  }
  return trio(blend(sources, weights));
}

const towards = (base, market, s) => base.map((p, i) => (1 - s) * p + s * market[i]);

/**
 * Probabilitățile finale [1, X, 2]: baza locală, apoi (1−w)·bază + w·piață cu partea efectivă a meciului, apoi ajustarea
 * personalității. `align`: partea `s` cu care baza se apropie de preț (varianta egalată, FR-015). Fără cotă nu se amestecă nimic.
 */
export function finalProbs(row, personality, w, { prudent = false, align = 0 } = {}) {
  let base = localBase(row, personality, { prudent });
  if (row.market && align > 0) base = towards(base, row.market, align);
  const share = effectiveShare(w, personality, row.league_code);
  if (row.market && share > 0) base = towards(base, row.market, share);
  const mixed = obj(base);
  return trio(personality.adjust(mixed, row.context) ?? mixed);
}

const binaryLoss = (p, hit) => -Math.log(Math.max(1e-15, hit ? p : 1 - p));

/**
 * Cea mai mică parte `s` la care baza locală apropiată de preț nu mai e mai slabă decât ansamblul PredictCamp, pe log loss
 * binar al selecției lui (FR-015b). `rows` = doar perioada de alegere. Dacă nu se atinge nici la 1, `reached: false`.
 */
export function chooseAlign(rows, personality) {
  const usable = rows.filter((r) => r.ens && r.market);
  const n = usable.length;
  if (!n) return { s: null, reached: false, usable: false, n: 0, mean_confidence: null, mean_price: null, ensemble_loss: null, local_loss: null };
  const idx = { '1': 0, X: 1, '2': 2 };
  const ensemble = usable.reduce((a, r) => a + binaryLoss(r.ens.conf, r.outcome === r.ens.pick), 0) / n;
  const bases = usable.map((r) => localBase(r, personality));
  const at = (s) => usable.reduce((a, r, k) => a + binaryLoss(towards(bases[k], r.market, s)[idx[r.ens.pick]], r.outcome === r.ens.pick), 0) / n;
  const found = ALIGN_GRID.find((s) => at(s) <= ensemble + 1e-12);
  const s = found ?? 1;
  const meanConfidence = usable.reduce((a, r) => a + r.ens.conf, 0) / n;
  const meanPrice = usable.reduce((a, r) => a + r.market[idx[r.ens.pick]], 0) / n;
  return {
    s, reached: found !== undefined, n, ensemble_loss: ensemble, local_loss: at(s),
    usable: Math.abs(meanConfidence - meanPrice) <= MAX_CONFIDENCE_GAP + 1e-12, // FR-020: altfel nu e o șansă
    mean_confidence: meanConfidence, mean_price: meanPrice,
  };
}

/**
 * FR-018: prețul nostru față de închiderea football-data.co.uk, pe aceleași meciuri. `invalid` dacă log loss-ul nostru e
 * semnificativ mai mic; `neverificat` sub 200 de meciuri potrivite.
 */
export function checkClosing(historyRows, fdRows, { iterations = 10000 } = {}) {
  const diffs = [], sources = {};
  let unmatched = 0, ambiguous = 0;
  for (const [code, fd] of Object.entries(CLOSING_LEAGUES)) {
    const ours = historyRows.filter((r) => r.league_code === code && r.odds)
      .map((r) => ({ home: alias(r.home), away: alias(r.away), date: r.day, odds: r.odds, outcome: r.homeGoals > r.awayGoals ? '1' : r.homeGoals === r.awayGoals ? 'X' : '2' }));
    const found = matchFixtures(ours, (fdRows ?? []).filter((r) => r.league === fd && r.closingOdds));
    unmatched += found.unmatched;
    ambiguous += found.ambiguous;
    for (const { left, right } of found.pairs) {
      if (left.outcome !== right.outcome) { unmatched++; continue; }
      const loss = (odds) => logLoss(devig(odds, { method: 'shin' }).fair_probabilities, left.outcome);
      diffs.push(loss(left.odds) - loss(right.closingOdds));
      sources[right.closingSource] = (sources[right.closingSource] ?? 0) + 1;
    }
  }
  const diff = pairedBootstrap(diffs, { iterations });
  const status = diffs.length < MIN_CLOSING ? 'neverificat' : diff.hi < 0 ? 'invalid' : 'ok';
  return { status, n: diffs.length, unmatched, ambiguous, diff, closing_sources: sources };
}

/**
 * FR-022: (ligă, sezon) în care o echipă are peste 1,35 × mediana meciurilor pe echipă. Cupele nu se verifică: acolo
 * numărul inegal de meciuri e firesc. `seasons`: [eticheta, de la (inclusiv), până la (exclusiv)].
 */
export function identityFailures(historyRows, seasons) {
  const out = [];
  for (const [season, from, to] of seasons) {
    const leagues = new Map();
    for (const r of historyRows) {
      if (r.league_code == null || CUP_CODES.includes(r.league_code) || UNEVEN_CODES.includes(r.league_code) || r.day < from || r.day >= to) continue;
      if (!leagues.has(r.league_code)) leagues.set(r.league_code, { league: r.league, teams: new Map() });
      const { teams } = leagues.get(r.league_code);
      for (const t of [r.home, r.away]) teams.set(t, (teams.get(t) ?? 0) + 1);
    }
    for (const [code, { league, teams }] of leagues) {
      const counts = [...teams.values()].sort((a, b) => a - b);
      const k = counts.length >> 1;
      const median = counts.length % 2 ? counts[k] : (counts[k - 1] + counts[k]) / 2;
      const [team, matches] = [...teams].sort((a, b) => b[1] - a[1])[0];
      if (matches > MAX_TEAM_RATIO * median) out.push({ code, league, season, team, matches, median });
    }
  }
  return out;
}

/** Istoricul pentru H2H, fără rândurile (ligă, sezon) în care identitatea echipelor e stricată. */
export function withoutBroken(rows, failures, seasons) {
  const bounds = new Map(seasons.map(([season, from, to]) => [season, [from, to]]));
  return rows.filter((r) => !failures.some((f) => {
    const [from, to] = bounds.get(f.season);
    return f.code === r.league_code && r.day >= from && r.day < to;
  }));
}

const nameKey = (x) => String(x ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Potrivește ligile din istoric cu `/lab/leagues` (doar nume). Pregătită = are modele ancorate arătate (`anchored_shown`).
 * Un nume cu mai multe coduri în istoric sau repetat în laborator e ambiguu: se rezolvă doar explicit, punând fiecare cod al
 * lui în `include` sau `skip`. Cupele ies pe cod.
 */
export function matchLabLeagues(rows, labLeagues, { include = [], skip = [] } = {}) {
  const codesByName = new Map();
  const names = new Map();
  for (const r of rows) {
    if (!r.league || r.league_code == null) continue;
    const k = nameKey(r.league);
    if (!codesByName.has(k)) codesByName.set(k, new Set());
    codesByName.get(k).add(r.league_code);
    names.set(k, r.league);
  }
  const labByName = new Map();
  for (const l of labLeagues ?? []) {
    if (!l?.name) continue;
    const k = nameKey(l.name);
    const e = labByName.get(k) ?? { name: l.name, entries: 0, shown: false };
    e.entries++;
    e.shown ||= Number(l.anchored_shown) > 0;
    labByName.set(k, e);
  }
  const prepared = new Set(include);
  const ambiguous = [], unmatched = [], cups = [];
  const cupCodes = new Set(); // cupele europene cu modele ancorate (doar pentru comparația claselor)
  for (const [k, lab] of [...labByName].sort()) {
    if (!lab.shown) continue;
    const found = [...(codesByName.get(k) ?? [])].sort();
    const codes = found.filter((c) => !CUP_CODES.includes(c));
    if (!found.length) unmatched.push(lab.name);
    else if (!codes.length) {
      cups.push(lab.name);
      for (const c of found) if (EURO_CUPS.includes(c)) cupCodes.add(c);
    }
    else if (codes.length > 1 || lab.entries > 1) {
      const resolved = codes.every((c) => include.includes(c) || skip.includes(c));
      ambiguous.push({ name: names.get(k), codes, lab_entries: lab.entries, resolved });
    } else prepared.add(codes[0]);
  }
  const allowed = new Set(ambiguous.flatMap((a) => a.codes));
  const foreign = [...include, ...skip].filter((c) => !allowed.has(c));
  if (foreign.length) throw new Error(`--lab-codes / --skip-codes acceptă doar coduri ale unui nume ambiguu; în plus: ${foreign.join(', ')} (FR-023)`);
  for (const c of [...skip, ...CUP_CODES]) prepared.delete(c);
  return { prepared, ambiguous, unmatched, cups, cupCodes };
}

export default { buildSources, h2hSummary, identityFailures, withoutBroken, effectiveShare, localBase, finalProbs, chooseAlign, checkClosing, liveShare, rawWeight, matchLabLeagues };
