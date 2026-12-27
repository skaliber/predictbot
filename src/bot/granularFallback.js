/**
 * Granular-stats de rezervă, din ultimele meciuri ale echipelor (scores24),
 * când PredictCamp nu are date pe ligă sau pe una dintre echipe.
 *
 * Ieșirea are FORMA răspunsului PredictCamp /granular-stats, ca să treacă prin
 * aceeași fișă (src/bot/granularSheet.js) și aceleași reguli. Diferențe, toate
 * marcate în obiect:
 *  - nu există `shrunk_pct` și nici `league_baseline_pct`: totul e frecvență
 *    BRUTĂ, deci `calibrated: false` în fișă și nicio linie nu confirmă singură;
 *  - `cards` = doar galbene: blocul de statistici scores24 are doar galbenele
 *    (roșiile sunt în lista `cards[]`, dar ea se potrivește mai rar cu FotMob)
 *    → `cards_kind: 'yellow_only'`;
 *  - meciurile cu prelungiri RĂMÂN în liniile de goluri (pe scores24 `FT` e
 *    scorul după 90 de minute), dar ies din colțuri și cartonașe, care pot
 *    acoperi 120 de minute;
 *  - statisticile scores24 greșesc pe ~10% din meciuri (comparat cu FotMob):
 *    încă un motiv pentru care nimic de aici nu confirmă singur.
 *
 * Reguli identice cu PredictCamp, verificate pe răspunsul lor real:
 *  - linia pe meci = media simplă dintre procentul gazdei (meciurile ei) și al
 *    oaspetelui (meciurile lui); `hits` și `sample_size` sunt sumele;
 *  - frecvențele nu sunt probabilități și nu se înmulțesc între piețe.
 */
import { wilson } from './granularSheet.js';
import { nameSimilarity, normalizeName } from '../lib/teamMatch.js';

// Echipe de tineret / rezerve / feminine: același nume de club, alt meci.
// Fiecare variantă de scriere se reduce la o clasă: uNN (vârstă), youth, w, b, c.
const SQUAD_CLASS = {
  b: 'b', ii: 'b', jong: 'b', castilla: 'b', atletic: 'b', reserves: 'b', reserve: 'b',
  iii: 'c',
  w: 'w', women: 'w', womens: 'w', fem: 'w', femenino: 'w', feminino: 'w', femenil: 'w',
  feminin: 'w', femminile: 'w', frauen: 'w', ladies: 'w', damen: 'w',
  youth: 'youth', academy: 'youth', junior: 'youth', juniors: 'youth', primavera: 'youth',
};
/**
 * Numele fără marcajele de lot + clasa lotului. „U-19", „U 19", „Sub-20",
 * „Under 19" devin „u19" / „u20" înainte de orice comparație.
 */
export function squadInfo(name) {
  const t = normalizeName(name)
    .replace(/\b(?:u|sub|under)\s?(\d{2})\b/g, 'u$1')
    .split(' ').filter(Boolean);
  const marks = [], base = [];
  for (const [i, x] of t.entries()) {
    if (/^u\d{2}$/.test(x)) marks.push(x);
    else if (SQUAD_CLASS[x]) marks.push(SQUAD_CLASS[x]);
    // „Sevilla Atlético" = echipa B; „Atlético Madrid", „Club Atlético Tigre",
    // „Real Atlético Garcilaso" nu: doar ultimul cuvânt, după numele clubului.
    else if (x === 'atletico' && i > 0 && i === t.length - 1 && !['club', 'real', 'ca'].includes(t[i - 1])) marks.push('b');
    // „Juventus Next Gen"
    else if (x === 'next' && t[i + 1] === 'gen') marks.push('b');
    else if (x === 'gen' && t[i - 1] === 'next') continue;
    // „Zenit-2", „Spartak 2": sufix numeric după nume = lotul secund / terț.
    else if (i > 0 && i === t.length - 1 && (x === '2' || x === '3')) marks.push(x === '2' ? 'b' : 'c');
    else base.push(x);
  }
  return { base: base.join(' '), marks: [...new Set(marks)].sort().join(' ') };
}
// Sufixe de formă juridică: nu schimbă clubul („Manchester United FC" = „Manchester United").
const LEGAL = new Set(['fc', 'cf', 'afc', 'sc', 'ac', 'cd', 'ud', 'sd', 'fk', 'sk', 'nk', 'club', 'de']);
const strictKey = (base) => base.split(' ').filter((x) => x && !LEGAL.has(x)).join(' ');

const r1 = (x) => Math.round(x * 10) / 10;
const meciuri = (k) => (k === 1 ? '1 meci' : `${k} meciuri`);
const GOAL_LINES = [0.5, 1.5, 2.5, 3.5, 4.5];
const TEAM_LINES = [0.5, 1.5, 2.5, 3.5];
const CORNER_LINES = [6.5, 7.5, 8.5, 9.5, 10.5, 11.5, 12.5];
const CARD_LINES = [2.5, 3.5, 4.5, 5.5, 6.5];

const pair = (x) => Array.isArray(x) && Number.isFinite(x[0]) && Number.isFinite(x[1]);

/** Un meci din perspectiva echipei: goluri marcate/primite, la pauză și final. */
export function perspective(e, teamSlug) {
  const side = e.home_slug === teamSlug ? 0 : e.away_slug === teamSlug ? 1 : null;
  if (side === null || !Array.isArray(e.ft)) return null;
  const o = 1 - side;
  const ht = Array.isArray(e.ht) ? e.ht : null;
  return {
    slug: e.slug,
    date: e.date,
    venue: side === 0 ? 'home' : 'away',
    gf: e.ft[side], ga: e.ft[o],
    ht_total: ht ? ht[0] + ht[1] : null,
    sh_total: ht ? e.ft[0] + e.ft[1] - ht[0] - ht[1] : null,
    // Doar cu ambele părți numerice: [null, 5] nu e un total de 5.
    corners_total: pair(e.corners) ? e.corners[0] + e.corners[1] : null,
    corners_for: pair(e.corners) ? e.corners[side] : null,
    corners_against: pair(e.corners) ? e.corners[o] : null,
    yellow_total: Array.isArray(e.yellow) ? e.yellow[0] + e.yellow[1] : null,
    extra_time: Boolean(e.extra_time),
    tournament: e.tournament ?? null,
  };
}

/** Frecvență pe o listă: câte îndeplinesc condiția, din câte au valoarea. */
function freq(rows, val, test) {
  const have = rows.filter((r) => val(r) !== null && val(r) !== undefined);
  const hits = have.filter((r) => test(val(r))).length;
  return { n: have.length, hits, pct: have.length ? r1((hits / have.length) * 100) : null };
}

/** Linie pe meci: media procentelor celor două echipe, sumele lui hits / n. */
function matchLine(H, A, val, test, line) {
  const h = freq(H, val, test), a = freq(A, val, test);
  const parts = [h.pct, a.pct].filter((x) => x !== null);
  if (!parts.length) return null;
  const n = h.n + a.n, hits = h.hits + a.hits;
  return {
    kind: 'historical_frequency', line,
    home_pct: h.pct, away_pct: a.pct,
    avg_pct: r1(parts.reduce((s, x) => s + x, 0) / parts.length),
    sample_size: n, hits, wilson_ci_95_pct: wilson(hits, n),
    sample_matches: { home: h.n, away: a.n },
  };
}

/**
 * Media cornerelor câștigate / concedate pe echipă (forma PredictCamp
 * `team_for_against`), pentru modelul de cornere (src/models/corners.js).
 * Doar meciurile cu cornere pe ambele părți; fără ele, null.
 */
function cornersForAgainst(H, A) {
  const side = (rows) => {
    const have = rows.filter((r) => Number.isFinite(r.corners_for) && Number.isFinite(r.corners_against));
    if (!have.length) return null;
    return {
      for_per_match: r1(have.reduce((s, r) => s + r.corners_for, 0) / have.length),
      against_per_match: r1(have.reduce((s, r) => s + r.corners_against, 0) / have.length),
      sample_size: have.length,
    };
  };
  const home = side(H), away = side(A);
  return home && away ? { home, away } : null;
}

function teamLines(rows, key) {
  return TEAM_LINES.map((line) => {
    const f = freq(rows, (r) => r[key], (v) => v > line);
    return f.n ? { line, pct: f.pct, kind: 'historical_frequency', sample_size: f.n, hits: f.hits, wilson_ci_95_pct: wilson(f.hits, f.n) } : null;
  }).filter(Boolean);
}

function summary(rows, scope) {
  if (!rows.length) return null;
  const n = rows.length;
  const s = (f) => rows.reduce((a, r) => a + f(r), 0);
  const pct = (f) => r1((rows.filter(f).length / n) * 100);
  return {
    scope,
    win_pct: pct((r) => r.gf > r.ga),
    avg_goals: r1(s((r) => r.gf + r.ga) / n),
    scored_per_match: r1(s((r) => r.gf) / n),
    conceded_per_match: r1(s((r) => r.ga) / n),
    btts_pct: pct((r) => r.gf > 0 && r.ga > 0),
    clean_sheet_pct: pct((r) => r.ga === 0),
    failed_to_score_pct: pct((r) => r.gf === 0),
    sample_size: n,
  };
}

const points = (r) => (r.gf > r.ga ? 3 : r.gf === r.ga ? 1 : 0);
const result = (r) => (r.gf > r.ga ? 'W' : r.gf === r.ga ? 'D' : 'L');

/**
 * @param {{ home:{slug,name}, away:{slug,name}, home_matches:object[], away_matches:object[],
 *           match_slug?:string, kickoff_utc?:string, url?:string }} form  ieșirea scores24-form-extract.js
 * @param {{ n?: number, minPerTeam?: number }} [opts]
 * @returns {object|null}  obiect în forma PredictCamp /granular-stats, sau null fără date
 */
export function fallbackGranular(form, { n = 10, minPerTeam = 5 } = {}) {
  if (!form?.home?.slug || !form?.away?.slug) return null;
  const warnings = [];
  const rowsFor = (list, slug, who) => {
    // Doar meciuri dinaintea startului și din ultimele 400 de zile (fără H2H vechi
    // care ar umple „ultimele 10" când cererea /rapi a picat).
    const ko = Date.parse(form.kickoff_utc ?? '');
    const recent = (e) => {
      const d = Date.parse(e.date ?? '');
      if (!Number.isFinite(ko) || !Number.isFinite(d)) return true;
      return d < ko && ko - d <= 400 * 864e5;
    };
    const src = Array.isArray(list) ? list : [];
    // Amicalele (tournament „…friendly…") nu spun nimic despre meciurile oficiale.
    const friendly = (e) => /friendl|club-friendly|amical/i.test(String(e?.tournament ?? ''));
    const kept = src.filter((e) => e && e.finished !== false && e.slug !== form.match_slug && !friendly(e));
    const friendlies = src.filter(friendly).length;
    const timely = kept.filter(recent);
    const all = timely.map((e) => perspective(e, slug)).filter(Boolean);
    // dubluri (același meci de două ori) și cel mult n, cele mai noi
    const seen = new Set();
    const rows = all.filter((r) => (seen.has(r.slug) ? false : seen.add(r.slug)))
      .sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? ''))).slice(0, n);
    const unfinished = src.length - kept.length - friendlies;
    if (friendlies > 0) warnings.push(`${who}: ${friendlies === 1 ? '1 amical' : `${friendlies} amicale`}, ignorate`);
    const stale = kept.length - timely.length;
    const foreign = timely.length - all.length;
    if (unfinished > 0) warnings.push(`${who}: ${meciuri(unfinished)} neterminate sau chiar meciul analizat, ignorate`);
    if (stale > 0) warnings.push(`${who}: ${meciuri(stale)} după start sau mai vechi de 400 de zile, ignorate`);
    if (foreign > 0) warnings.push(`${who}: ${meciuri(foreign)} fără echipa „${slug}", ignorate`);
    const et = rows.filter((r) => r.extra_time).length;
    if (et) warnings.push(`${who}: ${meciuri(et)} cu prelungiri — golurile după 90', fără colțuri / cartonașe`);
    const sus = (Array.isArray(list) ? list : []).filter((e) => e?.stats_suspect && rows.some((r) => r.slug === e.slug)).length;
    if (sus) warnings.push(`${who}: ${meciuri(sus)} cu statistici incomplete pe scores24, scoase din colțuri / cartonașe`);
    return rows;
  };
  const H = rowsFor(form.home_matches, form.home.slug, 'gazda');
  const A = rowsFor(form.away_matches, form.away.slug, 'oaspetele');
  if (H.length < minPerTeam || A.length < minPerTeam) {
    warnings.push(`eșantion insuficient: gazda ${H.length}, oaspetele ${A.length} (minim ${minPerTeam} pe echipă)`);
    return { source: 'scores24', ok: false, warnings, sample_matches: { home: H.length, away: A.length } };
  }
  // Goluri: toate meciurile (FT = 90 de minute pe scores24).
  const HG = H, AG = A;
  // Colțuri / cartonașe: fără meciurile cu prelungiri (pot fi pe 120 de minute).
  const HS = H.filter((r) => !r.extra_time), AS = A.filter((r) => !r.extra_time);
  const total = (r) => r.gf + r.ga;

  const over = GOAL_LINES.map((l) => matchLine(HG, AG, total, (v) => v > l, l));
  const under = GOAL_LINES.map((l) => matchLine(HG, AG, total, (v) => v < l, l));
  const half = [];
  for (const [key, val] of [['fh', (r) => r.ht_total], ['2h', (r) => r.sh_total]]) {
    for (const l of [0, 1, 2]) {
      const m = matchLine(HG, AG, val, (v) => v < l + 0.5, l + 0.5);
      if (m) half.push({ market: `under_${l}_5_${key}`, ...m });
    }
  }
  const btts = matchLine(HG, AG, (r) => (r.gf > 0 && r.ga > 0 ? 1 : 0), (v) => v === 1, null);
  const o25 = over[2];

  const corners = CORNER_LINES.map((l) => matchLine(HS, AS, (r) => r.corners_total, (v) => v > l, l)).filter(Boolean);
  const cards = CARD_LINES.map((l) => matchLine(HS, AS, (r) => r.yellow_total, (v) => v > l, l)).filter(Boolean);
  const cornerN = { home: HS.filter((r) => r.corners_total !== null).length, away: AS.filter((r) => r.corners_total !== null).length };
  if (cornerN.home < minPerTeam || cornerN.away < minPerTeam) warnings.push(`colțuri doar pe ${cornerN.home} / ${cornerN.away} meciuri`);

  const HV = HG.filter((r) => r.venue === 'home'), AV = AG.filter((r) => r.venue === 'away');
  const venueTeam = (rows, key) => (rows.length
    ? { avg_per_match: r1(rows.reduce((a, r) => a + r[key], 0) / rows.length), sample_size: rows.length, over_lines: teamLines(rows, key) }
    : { avg_per_match: null, sample_size: 0, over_lines: [] });
  if (HV.length < 3 || AV.length < 3) warnings.push(`pe teren: gazda ${HV.length} meciuri acasă, oaspetele ${AV.length} în deplasare — totalurile pe echipă au eșantion mic`);
  const willScore = (own, opp) => {
    const scored = freq(own, (r) => r.gf, (v) => v > 0).pct;
    const oppCs = freq(opp, (r) => r.ga, (v) => v === 0).pct;
    return { periods: { overall: { scored_pct: scored, opponent_clean_sheet_pct: oppCs } } };
  };
  const recent5 = (rows) => rows.slice(0, 5);
  const form5 = (rows) => ({
    ppg: r1(recent5(rows).reduce((s, r) => s + points(r), 0) / Math.max(1, recent5(rows).length)),
    ppg_last_n: recent5(rows).length,
    // ordinea PredictCamp: cel mai vechi primul
    results: recent5(rows).map(result).reverse(),
  });

  return {
    source: 'scores24',
    ok: true,
    calibrated: false,
    match_slug: form.match_slug ?? null,
    match_date: form.kickoff_utc ?? null,
    url: form.url ?? null,
    warnings,
    frequency_note: 'Frecvențe brute din ultimele meciuri (scores24), fără calibrare spre media ligii. Nu sunt probabilități și nu se înmulțesc între piețe.',
    sample_matches: { home: H.length, away: A.length },
    prediction_summary: {
      markets: [
        o25 && { market: 'over_2_5', value_pct: o25.avg_pct, sample_size: o25.sample_size, hits: o25.hits, wilson_ci_95_pct: o25.wilson_ci_95_pct, kind: 'historical_frequency' },
        btts && { market: 'btts', value_pct: btts.avg_pct, sample_size: btts.sample_size, hits: btts.hits, wilson_ci_95_pct: btts.wilson_ci_95_pct, kind: 'historical_frequency' },
      ].filter(Boolean),
    },
    team_comparison: {
      home: { overall: summary(H, 'overall'), home: summary(H.filter((r) => r.venue === 'home'), 'home'), away: summary(H.filter((r) => r.venue === 'away'), 'away') },
      away: { overall: summary(A, 'overall'), home: summary(A.filter((r) => r.venue === 'home'), 'home'), away: summary(A.filter((r) => r.venue === 'away'), 'away') },
    },
    current_form: { results_order: 'oldest_first', competition_scope: 'all_competitions', home: form5(H), away: form5(A) },
    // Ca la PredictCamp (`sample_scope: "fixture"`): gazda pe meciurile ei ACASĂ,
    // oaspetele pe meciurile lui ÎN DEPLASARE. Eșantionul e mai mic; n-ul o spune.
    goals_scored: {
      sample_scope: 'fixture',
      home: { full_time: venueTeam(HV, 'gf') },
      away: { full_time: venueTeam(AV, 'gf') },
    },
    goals_conceded: {
      sample_scope: 'fixture',
      home: { full_time: venueTeam(HV, 'ga') },
      away: { full_time: venueTeam(AV, 'ga') },
    },
    over_under_btts: { sample_scope: 'overall', over: over.filter(Boolean), under: under.filter(Boolean), half },
    corners: corners.length ? { sample_scope: 'overall', full_time: { over_lines: corners, team_for_against: cornersForAgainst(HS, AS) } } : null,
    cards: cards.length ? { sample_scope: 'overall', cards_kind: 'yellow_only', full_time: { over_lines: cards } } : null,
    will_score_home: willScore(HV, AV),
    will_score_away: willScore(AV, HV),
    league_table_position: null,
  };
}

/**
 * Extragerea scores24 e chiar meciul nostru? Fără verificarea asta, o pagină
 * greșită (alt adversar, altă rundă) ar da fișa altui meci.
 *  - ambele echipe trebuie să se potrivească pe nume (≥ 0.6: „Real Oviedo" vs
 *    „Real Betis" dă 0.5 și e respins);
 *  - dacă potrivirea e încrucișată, gazda și oaspetele se inversează;
 *  - startul nu poate fi la mai mult de 36h de al nostru.
 * @returns {{ ok: boolean, reason?: string, form?: object, swapped?: boolean }}
 */
/**
 * Același club sub nume prea diferite pentru `nameSimilarity`. Doar perechi verificate pe
 * rezultate, nu pe asemănare de nume. 22 dec 2026, cupa Turciei: „Adana 1954" (scores24) și
 * „Adana 01" au aceleași meciuri de cupă (Esenler Erokspor 3–1 pe 2 dec, Kütahyaspor pe 28 oct);
 * „Anagold 24erzincanspor" = „24 Erzincanspor" (Pendikspor 3–1 pe 2 dec), la noi „Erzincan Refahiyespor".
 */
const CLUB_ALIASES = [
  ['Adana 1954', 'Adana 01'],
  ['Amed Sportif Faaliyetler', 'Amedspor'],
  ['Anagold 24erzincanspor', 'Erzincan Refahiyespor'],
].map((p) => p.map((n) => n.toLowerCase()));
const sameClub = (a, b) => {
  const [x, y] = [a, b].map((n) => String(n ?? '').trim().toLowerCase());
  return CLUB_ALIASES.some(([p, q]) => (x === p && y === q) || (x === q && y === p));
};

export const FORM_MATCH = { minSim: 0.6, maxHours: 36 };
export function formForMatch(form, match) {
  if (!form || !match) return { ok: false, reason: 'lipsește extragerea sau meciul' };
  // Agentul notează așa un meci fără pagină pe scores24 (încă nepublicată, ligă neacoperită).
  if (form.found === false) {
    return { ok: false, reason: `scores24 negăsit: ${form.reason ?? 'fără pagină'}${Array.isArray(form.tried) && form.tried.length ? ` (căutat: ${form.tried.join(', ')})` : ''}` };
  }
  if (form.ok === false) return { ok: false, reason: `extragerea a eșuat: ${form.error ?? (form.warnings ?? []).join('; ')}` };
  const fh = form.home?.name ?? form.home?.slug, fa = form.away?.name ?? form.away?.slug;
  // Comparăm cluburile fără marcajele de lot; lotul se compară separat.
  const [H, A, OH, OA] = [fh, fa, match.home, match.away].map((n) => ({ ...squadInfo(n), raw: n }));
  const sim = (a, b) => (sameClub(a.raw, b.raw) ? 1 : nameSimilarity(a.base, b.base));
  const straight = Math.min(sim(H, OH), sim(A, OA));
  const crossed = Math.min(sim(H, OA), sim(A, OH));
  const refuse = { ok: false, reason: `echipele nu se potrivesc: scores24 „${fh} – ${fa}" vs „${match.home} – ${match.away}"` };
  if (Math.max(straight, crossed) < FORM_MATCH.minSim) return refuse;
  let swapped = crossed > straight;
  if (straight === crossed) {
    // Derby cu nume care diferă doar prin cuvinte-zgomot („Manchester United" /
    // „Manchester City"): decide potrivirea exactă a numelor (fără FC/CF…), altfel nu ghicim.
    const eq = (a, b) => strictKey(a.base) === strictKey(b.base);
    if (eq(H, OH) && eq(A, OA)) swapped = false;
    else if (eq(H, OA) && eq(A, OH)) swapped = true;
    else return refuse;
  }
  // „Real Madrid U19" nu e „Real Madrid": clasa lotului trebuie să fie aceeași.
  const [oh, oa] = swapped ? [OA, OH] : [OH, OA];
  if (H.marks !== oh.marks || A.marks !== oa.marks) {
    return { ok: false, reason: `alt lot (tineret / rezerve / feminin): scores24 „${fh} – ${fa}" vs „${match.home} – ${match.away}"` };
  }
  const k1 = Date.parse(form.kickoff_utc ?? ''), k2 = Date.parse(match.kickoff ?? match.match_date ?? '');
  if (!Number.isFinite(k1) || !Number.isFinite(k2)) return { ok: false, reason: 'data meciului lipsește (scores24 sau a noastră) — nu pot confirma că e același meci' };
  const hours = Math.abs(k1 - k2) / 3.6e6;
  if (hours > FORM_MATCH.maxHours) return { ok: false, reason: `alt meci: startul scores24 e la ${Math.round(hours)}h de al nostru` };
  const f = swapped ? { ...form, home: form.away, away: form.home, home_matches: form.away_matches, away_matches: form.home_matches } : form;
  return { ok: true, form: f, swapped };
}

export default { fallbackGranular, perspective, formForMatch };
