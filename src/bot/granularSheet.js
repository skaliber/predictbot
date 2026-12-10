/**
 * Fișa granular-stats completă: toate secțiunile răspunsului PredictCamp
 * (/matches/{slug}/granular-stats) aduse la o singură listă de piețe, cu
 * aceeași denumire de selecții ca în restul /bets.
 *
 * Până pe 10 dec 2026 citeam doar `prediction_summary.markets` (Peste 2.5 și
 * BTTS). Răspunsul are mult mai mult: liniile de goluri 0.5–4.5 cu frecvența
 * calibrată, reprizele, totalurile pe echipă, colțurile, cartonașele, cine
 * marchează, împărțirea acasă/deplasare, forma, clasamentul.
 *
 * Reguli (deterministe, testate în tests/granularSheet.test.js):
 *  - frecvența e istorică, NU probabilitate. Unde API-ul dă `shrunk_pct`
 *    (calibrat spre media ligii), îl folosim; altfel e brută (`calibrated:
 *    false`) și cere confirmare din altă sursă;
 *  - fiecare piață poartă eșantionul (n) și intervalul Wilson 95%; pe
 *    eșantioane mici intervalul e larg și o spune;
 *  - frecvențele a două piețe nu se înmulțesc niciodată (nota API-ului).
 *
 * Toate procentele de aici sunt 0–100, ca în API. Conversia la fracții se face
 * la consumator, o singură dată.
 */

import { nameSimilarity } from '../lib/teamMatch.js';

const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const r1 = (x) => (x === null ? null : Math.round(x * 10) / 10);
const lineKey = (l) => `${l}`;

/** Intervalul Wilson 95% pentru `hits` din `n`, în procente. */
export function wilson(hits, n, z = 1.96) {
  if (!(n > 0) || !(hits >= 0) || hits > n) return null;
  const p = hits / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  // max/min: la 0 sau n lovituri, rotunjirea dădea -0 / 100.0000001.
  return [Math.max(0, r1(((c - m) / d) * 100)), Math.min(100, r1(((c + m) / d) * 100))];
}

/** Piață din frecvență: calibrată dacă există shrunk_pct. */
function entry({ freq, raw, n, ci, source, sides = null, extra = {}, hits = null, prior = null, baseline = null }) {
  const f = num(freq) ?? num(raw);
  if (f === null) return null;
  const nn = num(n);
  const rawCi = Array.isArray(ci) && ci.length === 2 ? ci : (nn ? wilson(Math.round((num(raw) ?? f) / 100 * nn), nn) : null);
  // Valoarea calibrată (shrunk) e media posterioară (hits + k·b) / (n + k);
  // intervalul Wilson al API-ului e pe frecvența brută, deci pe altă scară —
  // shrunk putea ieși în afara propriului interval. Pentru linia calibrată
  // arătăm intervalul pe aceeași scară (n + k pseudo-observații), iar cel brut
  // rămâne în `raw_ci` — pe el se judecă dovada echipelor (safeCandidates).
  const k = num(prior);
  const b = num(baseline);
  const h = num(hits) ?? (nn && num(raw) !== null ? (num(raw) / 100) * nn : null);
  const calibratedCi = num(freq) !== null && k > 0 && b !== null && nn && h !== null
    ? wilson(h + (k * b) / 100, nn + k) : null;
  const sm = sides?.sample_matches;
  const smSum = sm && num(sm.home) !== null && num(sm.away) !== null ? sm.home + sm.away : null;
  // O linie „pe meci" calculată din meciurile unei singure echipe (cealaltă are
  // 0 meciuri în bază — tipic în cupe, cu echipe din ligi neacoperite).
  const oneSided = Boolean(sides && (
    (sides.sample_matches && (num(sides.sample_matches.home) === 0 || num(sides.sample_matches.away) === 0))
    || (sides.pcts && sides.pcts.some((x) => num(x) === null))));
  return {
    one_sided: oneSided,
    freq_pct: r1(f),
    raw_pct: r1(num(raw) ?? f),
    calibrated: num(freq) !== null,
    n: nn,
    ci: calibratedCi ?? rawCi,
    raw_ci: rawCi,
    ...(smSum !== null && nn !== null && smSum !== nn ? { n_mismatch: { sample_size: nn, sample_matches: smSum } } : {}),
    source,
    ...extra,
  };
}

/** Opusul unei piețe binare pe linie .5 (Sub = 100 − Peste). */
function complement(e, source) {
  if (!e) return null;
  return {
    ...e,
    freq_pct: r1(100 - e.freq_pct),
    raw_pct: r1(100 - e.raw_pct),
    ci: e.ci ? [r1(100 - e.ci[1]), r1(100 - e.ci[0])] : null,
    raw_ci: e.raw_ci ? [r1(100 - e.raw_ci[1]), r1(100 - e.raw_ci[0])] : null,
    // Componentele pe echipă / media ligii sunt și ele ale părții opuse.
    ...Object.fromEntries(['home_pct', 'away_pct', 'league_pct', 'scored_pct', 'opp_conceded_pct']
      .filter((k) => k in e).map((k) => [k, num(e[k]) === null ? e[k] : r1(100 - e[k])])),
    source,
  };
}

const HALF = { fh: '1H', '2h': '2H' };

/**
 * @param {object} g  răspunsul /granular-stats (fără învelișul `data`)
 * @returns {{ ok, warnings, markets, venue, will_score, form, table, context }}
 */
export function granularSheet(g, { home = null, away = null } = {}) {
  const warnings = [];
  if (!g || typeof g !== 'object') return { ok: false, warnings: ['granular-stats lipsă'], markets: {} };
  const markets = {};
  const put = (sel, e) => { if (e) markets[sel] = e; };

  if (g.kickoff_changed_at) {
    warnings.push(g.previous_match_date
      ? `ora de start s-a schimbat (${g.previous_match_date} → ${g.match_date}) — verifică meciul`
      : `ora de start s-a schimbat (pe ${g.kickoff_changed_at}; acum ${g.match_date ?? '?'}, ora veche nu e în sursă) — verifică meciul`);
  }

  // 1. Goluri pe meci, liniile 0.5–4.5 (calibrate).
  const ou = g.over_under_btts ?? {};
  for (const o of Array.isArray(ou.over) ? ou.over : []) {
    const line = num(o?.line);
    if (line === null) continue;
    put(`Over ${lineKey(line)}`, entry({
      freq: o.shrunk_pct, raw: o.avg_pct, n: o.sample_size, ci: o.wilson_ci_95_pct,
      hits: o.hits, prior: o.shrink_prior_strength, baseline: o.league_baseline_pct, source: 'over_under_btts.over',
      sides: { sample_matches: o.sample_matches, pcts: [o.home_pct, o.away_pct] },
      extra: { home_pct: num(o.home_pct), away_pct: num(o.away_pct), league_pct: num(o.league_baseline_pct) },
    }));
  }
  for (const u of Array.isArray(ou.under) ? ou.under : []) {
    const line = num(u?.line);
    if (line === null) continue;
    put(`Under ${lineKey(line)}`, entry({
      freq: u.shrunk_pct, raw: u.avg_pct, n: u.sample_size, ci: u.wilson_ci_95_pct,
      hits: u.hits, prior: u.shrink_prior_strength, baseline: u.league_baseline_pct, source: 'over_under_btts.under',
      sides: { sample_matches: u.sample_matches, pcts: [u.home_pct, u.away_pct] },
      extra: { home_pct: num(u.home_pct), away_pct: num(u.away_pct), league_pct: num(u.league_baseline_pct) },
    }));
  }
  // Dacă lipsește o parte, o deducem din cealaltă (linii .5: binar).
  for (const sel of Object.keys(markets)) {
    const m = /^(Over|Under) (\d+\.5)$/.exec(sel);
    if (!m) continue;
    const other = `${m[1] === 'Over' ? 'Under' : 'Over'} ${m[2]}`;
    if (!markets[other]) put(other, complement(markets[sel], `${markets[sel].source} (complement)`));
  }

  // 2. BTTS (calibrat, din prediction_summary).
  const btts = (g.prediction_summary?.markets ?? []).find((x) => x?.market === 'btts');
  if (btts) {
    const e = entry({
      freq: btts.shrunk_pct, raw: btts.value_pct, n: btts.sample_size, ci: btts.wilson_ci_95_pct,
      hits: btts.hits, prior: btts.shrink_prior_strength, baseline: btts.league_baseline_pct,
      source: 'prediction_summary.btts', sides: { sample_matches: btts.sample_matches },
      extra: { league_pct: num(btts.league_baseline_pct) },
    });
    put('BTTS Yes', e);
    put('BTTS No', complement(e, 'prediction_summary.btts (complement)'));
  }

  // 3. Reprize: under_L_fh / under_L_2h (brute).
  for (const h of Array.isArray(ou.half) ? ou.half : []) {
    const m = /^under_(\d+)_5_(fh|2h)$/.exec(h?.market ?? '');
    if (!m) continue;
    const line = `${m[1]}.5`;
    const e = entry({
      freq: h.shrunk_pct, raw: h.avg_pct, n: h.sample_size, ci: h.wilson_ci_95_pct,
      hits: h.hits, prior: h.shrink_prior_strength, baseline: h.league_baseline_pct, source: `over_under_btts.half.${h.market}`,
      sides: { sample_matches: h.sample_matches, pcts: [h.home_pct, h.away_pct] },
    });
    put(`${HALF[m[2]]} Under ${line}`, e);
    put(`${HALF[m[2]]} Over ${line}`, complement(e, `over_under_btts.half.${h.market} (complement)`));
  }

  // 4. Totaluri pe echipă: golurile marcate de echipă și primite de adversar,
  //    pe aceeași linie. Sunt două frecvențe brute; le cumulăm (hits / n), o
  //    estimare simplă, NU un produs. Componentele rămân vizibile.
  for (const side of ['home', 'away']) {
    const opp = side === 'home' ? 'away' : 'home';
    const scored = g.goals_scored?.[side]?.full_time?.over_lines;
    const conceded = g.goals_conceded?.[opp]?.full_time?.over_lines;
    if (!Array.isArray(scored)) continue;
    for (const s of scored) {
      const line = num(s?.line);
      if (line === null || num(s.pct) === null) continue;
      const c = Array.isArray(conceded) ? conceded.find((x) => num(x?.line) === line) : null;
      const parts = [num(s.pct), num(c?.pct)].filter((x) => x !== null);
      const n = (num(s.sample_size) ?? 0) + (c ? num(c.sample_size) ?? 0 : 0);
      // `hits` lipsă: din procent × n, nu 0 (altfel intervalul ar ieși [0, x]).
      const hitsOf = (x) => num(x?.hits) ?? (num(x?.pct) !== null && num(x?.sample_size) ? Math.round((x.pct / 100) * x.sample_size) : 0);
      const hits = hitsOf(s) + (c ? hitsOf(c) : 0);
      const label = side === 'home' ? 'Home' : 'Away';
      const e = entry({
        // Frecvența comună (hits / n), pe aceeași bază ca intervalul: media celor
        // două procente ar da altă cifră când eșantioanele diferă (scores24: 4 vs 6).
        raw: n ? (hits / n) * 100 : parts.reduce((a, b) => a + b, 0) / parts.length, n, ci: n ? wilson(hits, n) : null,
        sides: { pcts: [s.pct, c?.pct] },
        source: `goals_scored.${side} + goals_conceded.${opp}`,
        extra: { scored_pct: num(s.pct), opp_conceded_pct: num(c?.pct) },
      });
      put(`${label} Over ${lineKey(line)}`, e);
      put(`${label} Under ${lineKey(line)}`, complement(e, `${e?.source} (complement)`));
    }
  }

  // 5. Colțuri și cartonașe: liniile pe meci (brute) + medii pe echipă.
  for (const [key, label] of [['corners', 'Corners'], ['cards', 'Cards']]) {
    const sec = g[key];
    const lines = sec?.full_time?.over_lines ?? sec?.over_lines;
    for (const l of Array.isArray(lines) ? lines : []) {
      const line = num(l?.line);
      if (line === null) continue;
      const e = entry({
        raw: l.avg_pct, n: l.sample_size, source: `${key}.over_lines`,
        sides: { sample_matches: l.sample_matches, pcts: [l.home_pct, l.away_pct] },
        extra: { home_pct: num(l.home_pct), away_pct: num(l.away_pct), ...(sec.cards_kind ? { kind: sec.cards_kind } : {}) },
      });
      put(`${label} Over ${lineKey(line)}`, e);
      // Doar galbene (sursa de rezervă): „Peste" e o margine de jos, corectă;
      // „Sub" ar fi optimist (roșiile se numără la casă), deci nu-l dăm.
      if (sec.cards_kind !== 'yellow_only') put(`${label} Under ${lineKey(line)}`, complement(e, `${key}.over_lines (complement)`));
    }
  }

  // 6. Cine marchează: doar context. „Marchează gazda" e exact „Gazda peste 0.5"
  //    (aceleași meciuri pe teren), deci nu-l punem a doua oară printre piețe.
  const willScore = {};
  for (const [side, key] of [['home', 'will_score_home'], ['away', 'will_score_away']]) {
    const p = g[key]?.periods;
    if (p) willScore[side] = p;
  }

  // 7. Împărțirea acasă/deplasare: gazda ACASĂ, oaspetele în DEPLASARE.
  const tc = g.team_comparison ?? {};
  const venue = {
    home_at_home: tc.home?.home ?? null,
    away_away: tc.away?.away ?? null,
    home_overall: tc.home?.overall ?? null,
    away_overall: tc.away?.overall ?? null,
  };
  if (num(venue.home_at_home?.avg_goals) !== null && num(venue.away_away?.avg_goals) !== null) {
    venue.venue_avg_goals = r1((venue.home_at_home.avg_goals + venue.away_away.avg_goals) / 2);
  }

  // 8. Forma și clasamentul.
  const cf = g.current_form ?? {};
  const form = {
    home_ppg: num(cf.home?.ppg), away_ppg: num(cf.away?.ppg),
    home_results: cf.home?.results ?? null, away_results: cf.away?.results ?? null,
    results_order: cf.results_order ?? null, scope: cf.competition_scope ?? null,
  };
  if (form.results_order && form.results_order !== 'oldest_first' && form.results_order !== 'newest_first') {
    warnings.push(`ordinea rezultatelor necunoscută: ${form.results_order}`);
  }
  const rows = g.league_table_position?.rows;
  const mine = Array.isArray(rows) ? rows.filter((r) => r?.is_match_team) : [];
  // Rândurile vin în ordinea clasamentului; le legăm de gazdă / oaspete după nume.
  let table = null;
  if (mine.length === 2) {
    const row = (r) => ({ team: r.team_name, position: r.position, played: r.played });
    let [h, a] = mine;
    let resolved = false;
    if (home && away) {
      const st = Math.min(nameSimilarity(h.team_name, home), nameSimilarity(a.team_name, away));
      const cr = Math.min(nameSimilarity(h.team_name, away), nameSimilarity(a.team_name, home));
      if (Math.max(st, cr) >= 0.5 && st !== cr) { if (cr > st) [h, a] = [a, h]; resolved = true; }
    }
    table = resolved ? { home: row(h), away: row(a), size: rows.length } : { teams: mine.map(row), size: rows.length };
  }

  const context = {
    who_scores_first: g.who_scores_first ?? null,
    shots: g.shots_discipline ?? null,
    goals_by_minute: g.goals_by_minute?.buckets ? { buckets: g.goals_by_minute.buckets, n: num(g.goals_by_minute.sample_size) } : null,
  };

  const oneSided = Object.entries(markets).filter(([, e]) => e.one_sided).map(([k]) => k);
  if (oneSided.length) {
    const ask = (g.source ?? 'predictcamp') === 'predictcamp' ? '; cere sursa de rezervă (scores24)' : '';
    warnings.push(`${oneSided.length} linii calculate din meciurile unei singure echipe (cealaltă nu are istoric în sursă) — nu sunt frecvențe pe meci${ask}`);
  }
  const mism = Object.entries(markets).find(([, e]) => e.n_mismatch);
  if (mism) {
    const { sample_size: a, sample_matches: b } = mism[1].n_mismatch;
    warnings.push(`sample_size (${a}) ≠ suma sample_matches (${b}) la ${mism[0]} — inconsistență în sursă, n e cel declarat`);
  }
  if (g.cards?.cards_kind === 'yellow_only') warnings.push('cartonașe = doar galbene (roșiile nu intră în statistica sursei)');
  const source = g.source ?? 'predictcamp';
  if (source !== 'predictcamp') warnings.push(`sursă de rezervă: ${source} — frecvențe brute, necalibrate`);
  for (const w of Array.isArray(g.warnings) ? g.warnings : []) warnings.push(`${source}: ${w}`);
  if (!Object.keys(markets).length) warnings.push('nicio piață citibilă în granular-stats');
  return {
    // Liniile de goluri pe meci decid dacă fișa e utilizabilă; o altă familie
    // unilaterală (ex. colțurile) nu aruncă golurile calibrate.
    // Aceeași regulă ca în motor (lineUsable): pe ambele echipe și n ≥ 10.
    goals_usable: Boolean(markets['Over 2.5'] && !markets['Over 2.5'].one_sided && (markets['Over 2.5'].n ?? 0) >= CHECK.minN),
    ok: Object.keys(markets).length > 0, source, one_sided: oneSided.length > 0,
    warnings, markets, venue, will_score: willScore, form, table, context,
  };
}

/** Normalizează o selecție la cheia din fișă („Corners Over 9.5", „Home Over 1.5"). */
export function sheetKey(selection) {
  const s = String(selection ?? '').trim();
  const m = /^(?:(1H|2H|Home|Away|Corners|Cards)\s+)?(Over|Under)\s+(\d+(?:\.\d+)?)$/i.exec(s);
  if (m) {
    const pre = m[1] ? `${m[1].length === 2 ? m[1].toUpperCase() : m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()} ` : '';
    return `${pre}${m[2][0].toUpperCase()}${m[2].slice(1).toLowerCase()} ${Number(m[3])}`;
  }
  if (/^btts\s+(yes|da)$/i.test(s)) return 'BTTS Yes';
  if (/^btts\s+(no|nu)$/i.test(s)) return 'BTTS No';
  return s;
}

export const CHECK = {
  minN: 10,          // sub atât, doar notă
  gapPp: 15,         // diferență față de estimarea noastră care cere atenție
  safeFreq: 85,      // candidat sigur: frecvență ≥ 85%
  safeCiLow: 65,     // și marginea de jos Wilson ≥ 65%
};

/**
 * Compară un pick cu fișa granular. Nu decide singur pick-ul: dă semnale
 * deterministe pe care SKILL.md le interpretează.
 *
 * @param {object} sheet  granularSheet(...)
 * @param {{ selection: string, prob: number }} pick  prob = fracție (0–1), estimarea noastră
 */
export function granularCheck(sheet, { selection, prob, aligned = false }) {
  const key = sheetKey(selection);
  const e = sheet?.markets?.[key];
  const out = { selection: key, entry: e ?? null, signals: [] };
  const sig = (code, severity, message) => out.signals.push({ code, severity, message });
  if (!e) {
    sig('GRANULAR_LINE_MISSING', 'note', `granular-stats nu are linia „${key}" — confirmarea vine din altă sursă`);
    return out;
  }
  if (e.one_sided) sig('GRANULAR_ONE_SIDED', 'note', `„${key}" vine din meciurile unei singure echipe — nu confirmă și nu contrazice`);
  if (!e.calibrated) sig('GRANULAR_RAW_ONLY', 'note', `„${key}" e frecvență brută (${e.freq_pct}%, n=${e.n ?? '?'}), necalibrată — nu confirmă singură`);
  if (e.n !== null && e.n < CHECK.minN) sig('GRANULAR_SMALL_SAMPLE', 'note', `eșantion mic pentru „${key}" (n=${e.n})`);
  const ours = typeof prob === 'number' && prob >= 0 && prob <= 1 ? prob * 100 : null;
  if (ours !== null && e.one_sided) {
    out.gap_pp = r1(e.freq_pct - ours);
  } else if (ours !== null) {
    const gap = r1(e.freq_pct - ours);
    out.gap_pp = gap;
    if (e.freq_pct < 50 && ours >= 50) {
      // Ca în motor: exclude doar pe linie calibrată cu n ≥ 10, când rezumatul
      // (prediction_summary) nu confirmă pick-ul; altfel doar coboară.
      sig('GRANULAR_LINE_AGAINST', e.calibrated && (e.n ?? 0) >= CHECK.minN && !aligned ? 'exclude' : 'downgrade', `granular dă „${key}" sub 50% (${e.freq_pct}%) față de estimarea noastră ${r1(ours)}%`);
    } else if (gap <= -CHECK.gapPp) {
      sig('GRANULAR_LINE_LOWER', 'downgrade', `granular dă „${key}" cu ${-gap}pp sub estimarea noastră (${e.freq_pct}% vs ${r1(ours)}%)`);
    } else if (gap >= CHECK.gapPp) {
      sig('GRANULAR_LINE_HIGHER', 'note', `granular dă „${key}" cu ${gap}pp peste estimarea noastră`);
    } else {
      sig('GRANULAR_LINE_AGREES', 'note', `granular și estimarea noastră sunt apropiate pe „${key}" (${e.freq_pct}% vs ${r1(ours)}%)`);
    }
  }
  return out;
}

/** Familia unei selecții = selecția fără linie („Corners Over 9.5" → „Corners Over"). */
const family = (sel) => {
  const m = /^(.*\b(Over|Under)) (\d+(?:\.\d+)?)$/.exec(sel);
  return m ? { name: m[1], dir: m[2], line: Number(m[3]) } : { name: sel, dir: null, line: null };
};

/**
 * Liniile cu frecvență mare și interval strâns: candidați pentru builderele
 * sigure. NU sunt pick-uri: trec prin estimarea proprie, cotă și panel.
 *
 * Din fiecare familie rămâne doar linia cea mai strânsă care trece: cea mai
 * mare la Peste, cea mai mică la Sub. „Oaspeți Sub 4.5" la 100% nu are cotă
 * de jucat; „Colțuri Peste 7.5" spune tot ce spune și „Peste 6.5", la o cotă
 * mai bună.
 */
export function safeCandidates(sheet, { minFreq = CHECK.safeFreq, minCiLow = CHECK.safeCiLow } = {}) {
  const pass = Object.entries(sheet?.markets ?? {})
    .filter(([, e]) => !e.one_sided && e.freq_pct >= minFreq && ((e.raw_ci ?? e.ci)?.[0] ?? -1) >= minCiLow && (e.n ?? 0) >= CHECK.minN);
  const best = new Map();
  for (const [selection, e] of pass) {
    const f = family(selection);
    const cur = best.get(f.name);
    const tighter = !cur || (f.dir === 'Over' ? f.line > cur.f.line : f.dir === 'Under' ? f.line < cur.f.line : false);
    if (tighter) best.set(f.name, { f, selection, e });
  }
  return [...best.values()]
    .map(({ selection, e }) => ({ selection, freq_pct: e.freq_pct, ci_low: (e.raw_ci ?? e.ci)[0], n: e.n, calibrated: e.calibrated, source: e.source }))
    .sort((a, b) => Number(b.calibrated) - Number(a.calibrated) || b.ci_low - a.ci_low || a.selection.localeCompare(b.selection));
}

export default { granularSheet, granularCheck, safeCandidates, sheetKey, wilson, CHECK };
