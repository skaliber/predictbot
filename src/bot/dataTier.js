/**
 * Clasa de date a unui meci și profilul de date al unei ligi (spec 005, R1–R2).
 *
 * Scor 0–10 = suma ponderilor surselor PREZENTE pe meci (nu numele ligii). Clasa vine din cuartilele
 * scorurilor măsurate o singură dată (`config/data-tiers.json`): A ≥ Q3, B ≥ mediană, C ≥ Q1, D sub Q1.
 * Funcții pure, fără rețea. Intrarea unui meci are forma rândului din `run-features` (vezi
 * `scripts/runFeatures.js`); `matchInputFromDetail` o produce din fișa `matchDetail`.
 */
import { readFileSync, existsSync } from 'node:fs';

export const CONFIG_PATH = new URL('../../config/data-tiers.json', import.meta.url);

/** Ponderile din R1. Cheile din MAX_WEIGHT_KEYS însumează 10,0; scores24 și FotMob estimat sunt alternative. */
export const DEFAULT_CONFIG = Object.freeze({
  version: '1',
  min_league_matches: 3,
  tier_window_pp: 10,
  quartiles: null, // necalibrat: `tierOf` întoarce „necalibrat”, nu A–D
  calibrated_at: null,
  n_matches: 0,
  weights: Object.freeze({
    granular_pc_calibrated: 3.0, granular_scores24: 1.0,
    fotmob_official: 2.0, fotmob_estimated: 1.0,
    sources_1x2_ge5: 1.5, sources_1x2_ge4: 1.0, sources_1x2_ge3: 0.5,
    odds_1x2_real: 1.0, bet365: 1.0, footystats_xg_verified: 0.5, news_verified: 0.5, lab_or_ml1x2: 0.5,
  }),
});

/** Cheile care se pot aduna simultan (maximul = 10,0). */
export const MAX_WEIGHT_KEYS = ['granular_pc_calibrated', 'fotmob_official', 'sources_1x2_ge5', 'odds_1x2_real', 'bet365', 'footystats_xg_verified', 'news_verified', 'lab_or_ml1x2'];

/** Config din fișier (cuartile calibrate), altfel `DEFAULT_CONFIG`. */
export function loadTierConfig(path = CONFIG_PATH) {
  if (!existsSync(path)) return DEFAULT_CONFIG;
  // JSON corupt: aruncă (config-ul înghețat stricat nu trebuie să facă clasele să dispară tăcut).
  const c = JSON.parse(readFileSync(path, 'utf8'));
  return { ...DEFAULT_CONFIG, ...c, weights: { ...DEFAULT_CONFIG.weights, ...c.weights } };
}

const UNAVAILABLE = new Set(['unavailable', 'failed', 'blocked_budget']);
const round = (x, d = 1) => Math.round(x * 10 ** d) / 10 ** d;
const sel1 = (row) => (row.rows ?? []).find((r) => r[0] === '1');

/** Starea unei surse lipsă: „indisponibilă” (cu motivul) sau „lipsă”. */
function absent(source, status, reason) {
  return UNAVAILABLE.has(status)
    ? { source, state: 'indisponibilă', reason: reason ?? `sursă indisponibilă (stare server: ${status})` }
    : { source, state: 'lipsă', reason: reason ?? 'nu există date pe meci' };
}

/** Meciul are fișă dacă pasul `detail` e ok (fixture-urile vechi fără `steps` nu au). */
export const hasSheet = (row) => row.steps?.detail === 'ok';

/**
 * @returns {{slug, league, kickoff_at, score, tier, present: object[], missing: object[], league_prior_used: boolean}}
 * `profiles` (Map liga → profil) activează priorul de ligă, doar pentru meciuri fără fișă și cu ≥ 3 meciuri în ligă.
 */
export function matchDataScore(row, config = DEFAULT_CONFIG, profiles = null) {
  const w = config.weights ?? DEFAULT_CONFIG.weights;
  const base = { slug: row.slug, league: row.league, kickoff_at: row.kickoff ?? row.kickoff_at ?? null };
  const tier = (s) => tierOf(s, config.quartiles);
  if (!hasSheet(row)) {
    const p = profiles?.get?.(row.league);
    if (p && p.n_matches >= (config.min_league_matches ?? 3)) {
      return { ...base, score: p.score_mean, tier: tier(p.score_mean), present: [], league_prior_used: true,
        missing: [{ source: 'fișă', state: 'lipsă', reason: `meciul n-are pasul detail; scorul e media ligii ${row.league} (${p.score_mean.toFixed(1)}/10, ${p.n_matches} meciuri)` }] };
    }
    return { ...base, score: 0, tier: tier(0), present: [], league_prior_used: false,
      missing: [{ source: 'fișă', state: 'lipsă', reason: `fără fișă și fără profil de ligă (liga ${row.league} are sub ${config.min_league_matches ?? 3} meciuri măsurate)` }] };
  }
  const present = [];
  const missing = [];
  const add = (source, weight, detail) => present.push({ source, weight, detail });

  // 1. granular
  const gs = row.granular_source;
  if (gs === 'predictcamp' && (row.granular_n_line == null || row.granular_n_line >= 10)) add('granular', w.granular_pc_calibrated, `PredictCamp calibrat${row.granular_n_line != null ? `, n=${row.granular_n_line}` : ''}`);
  else if (gs === 'predictcamp') missing.push(absent('granular', 'ok', `granular PredictCamp cu n=${row.granular_n_line} < 10 (necalibrat)`));
  else if (gs === 'scores24') add('granular', w.granular_scores24, 'rezervă scores24, necalibrat');
  else missing.push(absent('granular', row.steps?.detail, 'fără granular utilizabil'));

  // 2. lot FotMob
  const fm = row.steps?.fotmob;
  if (fm === 'ok') {
    const est = row.lineup_type === 'last_xi' || row.lineup_type === 'predicted';
    add('fotmob', est ? w.fotmob_estimated : w.fotmob_official, est ? `lot estimat (${row.lineup_type})` : 'lot oficial');
  } else missing.push(absent('fotmob', fm, UNAVAILABLE.has(fm) ? `FotMob indisponibil${row.fotmob_reason ? `: ${row.fotmob_reason}` : ' (pagină blocată / 404)'}` : undefined));

  // 3. surse independente pe 1X2
  const r1 = sel1(row);
  // `market_lab` e cota citită a doua oară, nu o sursă în plus (ca în `tierExtras`).
  const n1 = r1 ? (r1[1] ?? []).filter((x) => x !== 'market_lab').length : 0;
  const k = n1 >= 5 ? 'sources_1x2_ge5' : n1 >= 4 ? 'sources_1x2_ge4' : n1 >= 3 ? 'sources_1x2_ge3' : null;
  if (k) add('sources_1x2', w[k], `${n1} surse pe 1X2`);
  else missing.push(absent('sources_1x2', 'ok', `${n1} surse pe 1X2 (sub 3)`));

  // 4. cotă 1X2 reală
  if (r1 && r1[3] === 1) add('odds_1x2_real', w.odds_1x2_real, 'cotă 1X2 reală');
  else missing.push(absent('odds_1x2_real', row.steps?.odds, row.steps?.odds === 'ok' ? 'fără cotă 1X2 reală' : undefined));

  // 5. Bet365
  if ((row.src_keys ?? []).includes('bet365')) add('bet365', w.bet365, 'Bet365 pe goluri / BTTS');
  else missing.push(absent('bet365', 'ok', 'fără piață Bet365'));

  // 6. FootyStats xG verificat
  if ((row.src_keys ?? []).includes('footystats_xg')) add('footystats_xg', w.footystats_xg_verified, 'xG verificat');
  else if (row.fs_available === false) missing.push({ source: 'footystats_xg', state: 'indisponibilă', reason: row.fs_reason ?? 'FootyStats indisponibil' });
  else missing.push(absent('footystats_xg', 'ok', 'fără xG verificat'));

  // 7. presă
  if (row.steps?.news === 'ok') add('news', w.news_verified, 'presă / absențe verificate');
  else missing.push(absent('news', row.steps?.news));

  // 8. Lab sau ml-1x2
  if (row.lab?.available === true || row.sheet_has?.ml_1x2 || row.sheet_has?.lab) add('lab_or_ml1x2', w.lab_or_ml1x2, 'Lab / ml-1x2 disponibil');
  else missing.push(absent('lab_or_ml1x2', 'ok', 'Lab / ml-1x2 indisponibil pe această ligă'));

  const score = round(present.reduce((a, p) => a + p.weight, 0), 4);
  return { ...base, score, tier: tier(score), present, missing, league_prior_used: false };
}

/** Cuartile cu interpolare liniară (tip 7). Sortarea e pe copie. */
export function calibrateQuartiles(scores, date = null) {
  const s = [...scores].sort((a, b) => a - b);
  const q = (p) => { const i = (s.length - 1) * p; const lo = Math.floor(i); const hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); };
  return { q1: round(q(0.25), 6), median: round(q(0.5), 6), q3: round(q(0.75), 6), n: s.length, date };
}

/** A ≥ Q3, B ≥ mediană, C ≥ Q1, D sub Q1; fără cuartile: „necalibrat”. */
export function tierOf(score, quartiles) {
  if (!quartiles || quartiles.q1 == null) return 'necalibrat';
  if (score >= quartiles.q3) return 'A';
  if (score >= quartiles.median) return 'B';
  if (score >= quartiles.q1) return 'C';
  return 'D';
}

const pct = (n, d) => (d ? (100 * n) / d : 0);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/**
 * Profilul unei ligi din rândurile ei (doar meciurile cu fișă; fără prior).
 * `tier = "insuficient"` sub `min_league_matches` (3) meciuri măsurate.
 */
export function leagueProfile(rows, config = DEFAULT_CONFIG) {
  const sheet = rows.filter(hasSheet);
  const n = sheet.length;
  const scores = sheet.map((r) => matchDataScore(r, config));
  const pc = round(pct(sheet.filter((r) => r.granular_source === 'predictcamp').length, n));
  const s24 = round(pct(sheet.filter((r) => r.granular_source === 'scores24').length, n));
  const keys = (r) => r.src_keys ?? [];
  const n2 = (r, sel) => ((r.rows ?? []).find((x) => x[0] === sel)?.[1] ?? []).length;
  const score_mean = n ? round(mean(scores.map((s) => s.score)), 4) : null;
  return {
    league: rows[0]?.league ?? null,
    // un slug reprezentativ: doar pentru etichete de țară ambigue (ex. „Super League”), nu se afișează
    slug_sample: rows.find((r) => r.slug)?.slug ?? null,
    n_matches: n,
    granular_pc_pct: pc, granular_s24_pct: s24, granular_none_pct: n ? round(100 - pc - s24) : null,
    fotmob_pct: round(pct(sheet.filter((r) => r.steps?.fotmob === 'ok').length, n)),
    bet365_pct: round(pct(sheet.filter((r) => keys(r).includes('bet365')).length, n)),
    footystats_xg_pct: round(pct(sheet.filter((r) => keys(r).includes('footystats_xg')).length, n)),
    odds_1x2_real_pct: round(pct(sheet.filter((r) => (r.rows ?? []).find((x) => x[0] === '1')?.[3] === 1).length, n)),
    sources_1x2_mean: round(mean(sheet.map((r) => n2(r, '1'))), 2),
    sources_over25_mean: round(mean(sheet.map((r) => n2(r, 'Over 2.5'))), 2),
    score_mean,
    tier: n < (config.min_league_matches ?? 3) ? 'insuficient' : tierOf(score_mean, config.quartiles),
    measured_at: config.calibrated_at ?? null,
    runs: [...new Set(rows.map((r) => r.run).filter((x) => x != null))].sort((a, b) => a - b),
  };
}

/** Un profil pe fiecare ligă din rânduri (fără slug, cheia e numele ligii din API). */
export function leagueProfiles(rows, config = DEFAULT_CONFIG) {
  const by = new Map();
  for (const r of rows) { if (!by.has(r.league)) by.set(r.league, []); by.get(r.league).push(r); }
  return new Map([...by].map(([lg, rs]) => [lg, leagueProfile(rs, config)]));
}

/**
 * Fișa `matchDetail` ⇒ intrarea lui `matchDataScore`. `extras` aduce ce fișa n-are (lotul FotMob, presa, cotele):
 * `{ fotmob: {ok, lineup_type}, news, odds_1x2_real, bet365, n_sources_1x2 }`. Lipsa lor = sursă lipsă.
 */
const granularNFromDetail = (d) => {
  const m = d.granular_sheet?.markets;
  const list = Array.isArray(m) ? m : Object.values(m ?? {});
  const ns = list.filter((x) => x && x.calibrated && Number.isFinite(x.n)).map((x) => x.n);
  return ns.length ? Math.max(...ns) : null;
};

export function matchInputFromDetail(detail, extras = {}) {
  const fs = detail.footystats ?? {};
  const xgOk = fs.available === true && (fs.prematch?.xg?.verified === true || fs.xg?.verified === true);
  const own = detail.own ? 1 : 0;
  const n1 = extras.n_sources_1x2 ?? (own + (detail.ensemble ? 1 : 0) + (detail.monte_carlo ? 1 : 0));
  const srcKeys = [...(extras.bet365 ? ['bet365'] : []), ...(xgOk ? ['footystats_xg'] : [])];
  return {
    slug: detail.slug, league: detail.match?.league ?? detail.league ?? null, kickoff: detail.match?.kickoff ?? null,
    steps: {
      detail: 'ok',
      ...(extras.fotmob ? { fotmob: extras.fotmob.ok === false ? 'unavailable' : 'ok' } : {}),
      ...(extras.news ? { news: 'ok' } : {}),
      ...(extras.odds_1x2_real !== undefined ? { odds: 'ok' } : {}),
    },
    granular_source: detail.granular_source ?? null, granular_n_line: detail.granular_n_line ?? granularNFromDetail(detail),
    // Pe live `lineup_type` lipsă = lot necunoscut: se socotește estimat (1,0), nu oficial (2,0).
    lineup_type: extras.fotmob?.ok === false ? null : ({ confirmed: 'official', official: 'official' }[extras.fotmob?.lineup_type] ?? extras.fotmob?.lineup_type ?? (extras.fotmob ? 'predicted' : null)),
    fotmob_reason: extras.fotmob?.reason,
    // `lab` e per meci în fișă (`covered`); ml-1x2 nu e în fișă: vine prin `extras.ml_1x2` (bundle).
    sheet_has: { lab: Boolean(detail.lab?.covered ?? detail.lab?.available), ml_1x2: Boolean(extras.ml_1x2 ?? detail.ml_1x2) },
    lab: detail.lab ? { available: Boolean(detail.lab.covered ?? detail.lab.available) } : null,
    fs_available: fs.available ?? null, fs_reason: fs.reason ?? null,
    src_keys: srcKeys,
    rows: [['1', Array.from({ length: n1 }, (_, i) => `s${i}`), 'respins', extras.odds_1x2_real ? 1 : 0, '', null]],
  };
}

/** Pașii dintr-o înregistrare `data/pipeline/<data>/<slug>.json`: `stages: { fotmob: { status } }` ⇒ `{ fotmob: 'ok' }`. */
export const stepsOfRecord = (record) => Object.fromEntries(Object.entries(record?.stages ?? {}).map(([k, v]) => [k, v?.status]));

/** Ca la calibrare (`scripts/runFeatures.js`): litere mici, sinonime; necunoscut ⇒ undefined. */
const lineupKind = (raw) => {
  const v = String(raw ?? '').toLowerCase();
  if (['confirmed', 'official'].includes(v)) return 'official';
  if (['predicted', 'probable', 'expected'].includes(v)) return 'predicted';
  if (['last_xi', 'laststarting11', 'last_starting_11'].includes(v)) return 'last_xi';
  return undefined;
};

/**
 * `extras` pentru `matchInputFromDetail` din ce are rularea live, în același fel în care s-au măsurat cuartilele
 * (`scripts/runFeatures.js`): sursele pe 1X2 și cota reală din rândurile matricei, Bet365 din sursele rândurilor,
 * statusurile pașilor de pe server, lotul FotMob din scores24-json. Fără ele fișa singură nu are FotMob, presă,
 * cotă sau Bet365 și clasa iese aproape mereu D.
 * @param {{rows?: object[], steps?: object, external?: object}} a  rows = `marketsBody(record).rows`; steps = `status.matches[].steps`
 */
export function tierExtras({ rows = [], steps = {}, external = null } = {}) {
  const one = rows.find((r) => r.selection === '1') ?? null;
  const out = {};
  if (one) {
    out.n_sources_1x2 = Object.keys(one.prob_by_source ?? {}).filter((k) => !['batch_simulations', 'market_lab'].includes(k)).length;
    out.odds_1x2_real = one.odds > 1 && Boolean(one.odds_source) && one.odds_source !== 'estimată';
  }
  if (rows.some((r) => 'bet365' in (r.prob_by_source ?? {}))) out.bet365 = true;
  if (steps.fotmob) out.fotmob = steps.fotmob === 'ok' ? { ok: true, lineup_type: lineupKind(external?.fotmob?.lineup_type) } : { ok: false, reason: external?.fotmob?.reason };
  if (steps.news === 'ok') out.news = true;
  if (!('odds_1x2_real' in out) && steps.odds === 'ok') out.odds_1x2_real = false;
  return out;
}

/** Clasa, scorul și numărul de surse prezente ale unui meci din fișa `matchDetail` (pentru motive: „clasa A: 9,5/10, 6 surse”). */
export function tierInfoFromDetail(detail, config = loadTierConfig(), extras = {}) {
  // Fișa singură n-are FotMob, presă, cotă, Bet365: fără `extras` clasa ar ieși D cu o cifră falsă ⇒ nu o calculăm.
  if (!extras || !Object.keys(extras).length) return null;
  const r = matchDataScore(matchInputFromDetail(detail, extras), config);
  return { tier: r.tier, score: r.score, n_sources: r.present.length };
}

/** `Map<slug, 'A'|'B'|'C'|'D'>`: interfața cerută de `shortlistCouncil(picks, { tiers })` (R3). */
/** Fișele zilei ⇒ `[{ slug, league, kickoff, result }]`, intrarea secțiunilor 2–3 din raportul zilei. */
export function scoreDetails(details, config = loadTierConfig(), extrasBySlug = {}) {
  const list = Array.isArray(details) ? details : Object.values(details?.matches ?? details ?? {});
  return list.map((d) => ({ slug: d.slug, league: d.match?.league ?? d.league ?? null, kickoff: d.match?.kickoff_at ?? d.match?.kickoff ?? d.kickoff ?? null, result: matchDataScore(matchInputFromDetail(d, extrasBySlug[d.slug] ?? {}), config) }));
}

/** Ca `tiersForMatches`, dar cu scorul și sursele lipsă: slug → `{ tier, score, missing[] }` (fișa pariului, FR-006). */
export function tierDetailsForMatches(details, config = loadTierConfig(), extrasBySlug = {}) {
  const list = Array.isArray(details) ? details : Object.values(details?.matches ?? details ?? {});
  const out = new Map();
  for (const d of list) {
    const r = matchDataScore(matchInputFromDetail(d, extrasBySlug[d.slug] ?? {}), config);
    out.set(d.slug, { tier: r.tier, score: r.score, missing: r.missing });
  }
  return out;
}

export function tiersForMatches(details, config = loadTierConfig(), extrasBySlug = {}) {
  const list = Array.isArray(details) ? details : Object.values(details?.matches ?? details ?? {});
  const out = new Map();
  for (const d of list) out.set(d.slug, matchDataScore(matchInputFromDetail(d, extrasBySlug[d.slug] ?? {}), config).tier);
  return out;
}
