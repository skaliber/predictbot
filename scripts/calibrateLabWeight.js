#!/usr/bin/env node
/**
 * Măsoară ponderea pieței (proxy pentru sursa `lab`) și clasele de date pe istoric — spec 009.
 *
 *   node scripts/withSecrets.js node scripts/calibrateLabWeight.js fetch --from=2022-07-01 --to=2026-06-30
 *   node scripts/calibrateLabWeight.js sources [--workers=4]
 *   node scripts/calibrateLabWeight.js report --out=specs/009-lab-weight-calibration/validation [--lab-codes=PL,…] [--skip-codes=…]
 *
 * `sources` și `report` nu folosesc rețeaua. Jurnalul merge pe stderr, rezultatul pe stdout.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { CUTOFF, cleanRows, fetchHistory } from '../src/lib/historyData.js';
import { buildSources, finalProbs, liveShare, rawWeight, matchLabLeagues, chooseAlign, checkClosing, identityFailures, withoutBroken, ML_CODES } from '../src/bot/weightReplay.js';
import { activeLabModels } from '../src/bot/labCheck.js';
import { loadMainLeague } from '../src/lib/footballData.js';
import { GRID, logLoss, rps, pairedBootstrap, chooseWeight, decide, below, MIN_ENSEMBLE } from '../src/lib/weightStats.js';
import { proxyScore, compareGroups, MAX_RECONSTRUCTIBLE, MIN_GROUP } from '../src/bot/tierReplay.js';
import { loadTierConfig } from '../src/bot/dataTier.js';
import { personalities } from '../src/bot/personalities.js';
import { buildCandidates, selectPick } from '../src/bot/botLogic.js';
import { wilsonInterval } from '../src/lib/stats.js';
import { writeJsonAtomic } from '../src/lib/atomicWrite.js';

const HISTORY = 'data/cache/history-009.json';
const LEAGUES = 'data/cache/lab-leagues-009.json';
const SOURCES = 'data/cache/sources-009.json';
const CLOSING = 'data/cache/closing-009.json';
const FORMAT = 2; // forma fișierelor din data/cache; un fișier mai vechi se descarcă din nou
const EVAL_FROM = '2024-07-01';
const SPLIT = '2025-07-01';
const SEASONS = [['2024/25', (r) => r.day >= EVAL_FROM && r.day < SPLIT], ['2025/26', (r) => r.day >= SPLIT && r.day < CUTOFF]];
const MIN_PRIOR = 10; // FR-015a
// identitatea echipelor (FR-022): cele două sezoane evaluate și cel dinaintea lor (antrenare) scot liga din măsurare;
// 2022/23 intră doar în H2H, deci de acolo (și de oriunde e stricat) se scot doar rândurile (ligă, sezon) din H2H
const H2H_ONLY_SEASON = '2022/23';
const IDENTITY_SEASONS = [[H2H_ONLY_SEASON, '2022-07-01', '2023-07-01'], ['2023/24', '2023-07-01', EVAL_FROM], ['2024/25', EVAL_FROM, SPLIT], ['2025/26', SPLIT, CUTOFF]];
/** Codul care produce `sources`: dacă se schimbă, `report` cere rularea din nou. */
const SOURCE_CODE = [
  './calibrateLabWeight.js', '../src/lib/historyData.js', '../src/bot/weightReplay.js', '../src/bot/replay.js', '../src/bot/historicalGranular.js',
  '../src/models/dixonColes.js', '../src/models/poisson.js', '../src/models/elo.js', '../src/betting/odds.js',
];
const MIN_LEAGUE = 80;
const HELP = `Folosire: node scripts/calibrateLabWeight.js <fetch|sources|report>
  fetch   --from=2022-07-01 --to=2026-06-30   descarcă istoricul și ligile laboratorului (rețea; cheie admin)
  sources [--workers=4]                       sursele walk-forward, în data/cache (fără rețea)
  report  --out=<director> [--lab-codes=a,b] [--skip-codes=c]
          raportul (fără rețea); la ligile ambigue fiecare cod se trece explicit în --lab-codes (intră) sau --skip-codes`;

const log = (msg) => process.stderr.write(`${msg}\n`);
const read = (file) => {
  if (!existsSync(file)) throw new Error(`lipsește ${file}: rulează pasul anterior`);
  return JSON.parse(readFileSync(file, 'utf8'));
};
const save = (file, data) => writeJsonAtomic(file, data);
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const codeHash = () => SOURCE_CODE.reduce((h, f) => h.update(readFileSync(new URL(f, import.meta.url))), createHash('sha256')).digest('hex');
const readCache = (file) => {
  const data = read(file);
  if (data.format !== FORMAT) throw new Error(`${file} e în formatul vechi: rulează din nou fetch și sources`);
  return data;
};

/* ---------- fetch ---------- */

async function cmdFetch({ from, to }) {
  const { getLabLeagues, getLabModels } = await import('../src/dataFetcher.js');
  const rows = await fetchHistory({ from, to, onWindow: (w, n) => log(`${w.from}…${w.to}: ${n}`) });
  const resp = await getLabLeagues();
  const anchored = activeLabModels(await getLabModels()).filter((m) => m.role === 'anchored');
  if (!anchored.length) throw new Error('/lab/models nu a întors niciun model ancorat activ');
  const leagues = (resp?.leagues ?? resp?.data?.leagues ?? []).map(({ league_id, name, models_shown }) => ({
    league_id, name, models_shown,
    anchored_shown: anchored.filter((m) => (m.leagues ?? []).some((l) => l.league_id === league_id && l.state === 'shown')).length,
  }));
  if (!leagues.length) throw new Error('/lab/leagues nu a întors nicio ligă');
  const withOdds = rows.filter((r) => r.odds).length;
  if (!withOdds) throw new Error('niciun meci cu cotă: cheia are scope admin?');
  const closing = [];
  for (const code of ['E0', 'E1']) {
    for (const season of ['2425', '2526']) {
      for (const r of await loadMainLeague(code, season)) {
        if (r.date < CUTOFF) closing.push({ league: code, date: r.date, home: r.home, away: r.away, outcome: r.outcome, closingOdds: r.closingOdds, closingSource: r.closingSource });
      }
    }
  }
  mkdirSync('data/cache', { recursive: true });
  save(HISTORY, { format: FORMAT, from, to, rows });
  save(LEAGUES, { format: FORMAT, leagues });
  save(CLOSING, { format: FORMAT, rows: closing });
  return {
    matches: rows.length, with_odds: withOdds, with_ensemble: rows.filter((r) => r.ens).length,
    without_league_code: rows.filter((r) => r.league_code == null).length, lab_leagues: leagues.length, closing_rows: closing.length,
  };
}

/* ---------- sources ---------- */

async function cmdSources({ workers = 4 }) {
  const codeAtStart = codeHash(); // fișierele pot fi editate cât rulează workerii
  const stored = readCache(HISTORY).rows.filter((r) => r.day < CUTOFF);
  const all = cleanRows(stored);
  log(`curățare: ${stored.length} → ${all.length} meciuri`);
  const historyHash = sha256(HISTORY);
  const byCode = new Map();
  for (const r of all) {
    if (r.league_code == null) continue;
    if (!byCode.has(r.league_code)) byCode.set(r.league_code, []);
    byCode.get(r.league_code).push(r);
  }
  const queue = [...byCode].filter(([, rows]) => rows.length >= MIN_LEAGUE).sort((a, b) => b[1].length - a[1].length);
  if (!queue.length) throw new Error(`nicio ligă cu cel puțin ${MIN_LEAGUE} meciuri (lipsește league_code?)`);
  const total = queue.length;
  const h2hHistory = withoutBroken(all, identityFailures(all, IDENTITY_SEASONS), IDENTITY_SEASONS);
  log(`H2H: ${all.length - h2hHistory.length} meciuri scoase (identitate stricată)`);
  const out = [];
  let done = 0;
  const size = Math.max(1, Math.min(4, Number(workers) || 4, total));

  await Promise.all(Array.from({ length: size }, () => new Promise((resolve, reject) => {
    const w = new Worker(fileURLToPath(import.meta.url));
    let code = null;
    const feed = () => {
      const job = queue.shift();
      if (!job) { w.terminate().then(resolve); return; }
      const [c, rows] = job;
      code = c;
      const teams = new Set(rows.flatMap((r) => [r.home, r.away]));
      w.postMessage({ rows, h2hRows: h2hHistory.filter((r) => teams.has(r.home) && teams.has(r.away)) });
    };
    w.on('message', (rows) => { for (const r of rows) out.push(r); log(`[${++done}/${total}] liga ${code}: ${rows.length}`); feed(); });
    w.on('error', reject);
    feed();
  })));

  out.sort((a, b) => a.date.localeCompare(b.date) || a.slug.localeCompare(b.slug));
  if (codeHash() !== codeAtStart) throw new Error('codul s-a schimbat în timpul rulării: nimic salvat, rulează din nou sources');
  save(SOURCES, { format: FORMAT, history_sha256: historyHash, code_sha256: codeAtStart, eval_from: EVAL_FROM, window_days: 365, min_train: MIN_LEAGUE, rows: out });
  return { leagues: total, matches: out.length };
}

/* ---------- report ---------- */

const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const weekKey = (r) => `${r.league_code}|${Math.floor((Date.parse(`${r.day}T00:00:00Z`) / 86_400_000 + 3) / 7)}`; // săptămâni de luni
const countBy = (rows, key) => {
  const out = {};
  for (const r of rows) out[key(r)] = (out[key(r)] ?? 0) + 1;
  return out;
};
const losses = (rows, p, w, opts) => rows.map((r) => logLoss(finalProbs(r, p, w, opts), r.outcome));
const minus = (a, b) => a.map((x, i) => x - b[i]);

/** Selecția 1X2 prin codul de producție, ca în replay.js. */
function picksFor(rows, p, w) {
  const one = { ...p, policy: { ...p.policy, markets: ['1x2'] } };
  return rows.map((r) => {
    const [home_win, draw, away_win] = finalProbs(r, p, w);
    const candidates = buildCandidates({ probs: { home_win, draw, away_win }, secondary: {}, odds: { '1x2': r.odds }, personality: one });
    return selectPick(candidates, one, { hasOdds: true }).pick?.selection ?? null;
  });
}

function pickSummary(rows, picks, iterations) {
  const profit = [];
  let wins = 0;
  picks.forEach((s, i) => {
    if (!s) return;
    const hit = s === rows[i].outcome;
    if (hit) wins++;
    profit.push(hit ? rows[i].odds[['1', 'X', '2'].indexOf(s)] - 1 : -1);
  });
  const n = profit.length;
  const roi = pairedBootstrap(profit, { iterations });
  return {
    picks: n, wins,
    hit_pct: n ? (wins / n) * 100 : null,
    hit_ci95: n ? wilsonInterval(wins, n) : null,
    roi_pct: n ? { mean: roi.mean * 100, lo: roi.lo * 100, hi: roi.hi * 100 } : null,
  };
}

function overlap(picks) {
  const ids = Object.keys(picks);
  const out = [];
  ids.forEach((a, i) => ids.slice(i + 1).forEach((b) => {
    let both = 0, same = 0;
    picks[a].forEach((s, k) => {
      if (s && picks[b][k]) { both++; if (s === picks[b][k]) same++; }
    });
    out.push({ a, b, both, same });
  }));
  return out;
}

/** Proveniența cotelor, așa cum o dă API-ul (FR-018). */
function provenance(rows) {
  const priced = rows.filter((r) => r.odds);
  const range = (key) => {
    const xs = priced.map((r) => r.odds_meta?.[key]).filter(Boolean).map(String).sort();
    return { present: xs.length, min: xs[0] ?? null, max: xs.at(-1) ?? null };
  };
  return { priced: priced.length, source: countBy(priced, (r) => r.odds_meta?.source ?? 'necunoscut'), fetched_at: range('fetched_at'), updated_at: range('updated_at') };
}

export function buildReport(rows, historyRows, labLeagues, { include = [], skip = [], closing = [], iterations = 10000 } = {}) {
  const lab = matchLabLeagues(historyRows, labLeagues, { include, skip });
  const open = lab.ambiguous.filter((a) => !a.resolved);
  if (open.length) {
    throw new Error(`ligi ambigue, de confirmat cu --lab-codes / --skip-codes: ${open.map((a) => `${a.name} [${a.codes.join(', ')}; de ${a.lab_entries} ori în laborator]`).join('; ')}`);
  }
  const boot = (diffs, extra = {}) => pairedBootstrap(diffs, { iterations, ...extra });
  const marketCheck = checkClosing(historyRows.filter((r) => r.day >= EVAL_FROM && r.day < CUTOFF), closing, { iterations });
  const identity = identityFailures(historyRows, IDENTITY_SEASONS);
  const broken = new Set(identity.filter((x) => x.season !== H2H_ONLY_SEASON).map((x) => x.code));
  const inSeason = rows.filter((r) => SEASONS.some(([, f]) => f(r)));
  const priced = inSeason.filter((r) => r.market && !broken.has(r.league_code)); // ligile cu identitate stricată ies peste tot
  const main = priced.filter((r) => lab.prepared.has(r.league_code));
  const [train, test] = SEASONS.map(([, f]) => main.filter(f));
  if (!train.length || !test.length) throw new Error(`populația principală e goală (alegere ${train.length}, confirmare ${test.length})`);
  const clusters = test.map(weekKey);
  const seasoned = test.filter((r) => r.sample_home >= MIN_PRIOR && r.sample_away >= MIN_PRIOR);
  const top5 = priced.filter((r) => ML_CODES.includes(r.league_code) && SEASONS[1][1](r));
  const picksLive = {}, picksStar = {};

  const people = Object.values(personalities).map((p) => {
    const live = liveShare(p);
    const curve = GRID.map((w) => ({ w, train: mean(losses(train, p, w)), test: mean(losses(test, p, w)) }));
    const wStar = chooseWeight(Object.fromEntries(curve.map((c) => [c.w, c.train])));
    const excluded = p.id === 'matematicianul';
    const align = chooseAlign(train, p); // ales doar pe 2024/25
    const eqValid = align.n >= MIN_ENSEMBLE && align.usable && align.reached;
    const wEqualized = eqValid ? chooseWeight(Object.fromEntries(GRID.map((w) => [w, mean(losses(train, p, w, { align: align.s }))]))) : null;
    const applied = eqValid ? Math.min(wStar, wEqualized) : wStar; // FR-021; toate intervalele sunt pe ea
    const diffOn = (set, opts, w = applied) => minus(losses(set, p, w, opts), losses(set, p, live, opts));
    const atLive = losses(test, p, live), atApplied = losses(test, p, applied);
    const diffs = minus(atApplied, atLive);
    const perMatch = boot(diffs);
    const byWeek = boot(diffs, { clusters });
    const prudent = boot(diffOn(test, { prudent: true }));
    const min10 = boot(diffOn(seasoned));
    const equalized = align.s === null ? null : boot(diffOn(test, { align: align.s }));
    const score = (w) => test.map((r) => rps(finalProbs(r, p, w), r.outcome));
    const rpsDiff = boot(minus(score(applied), score(live)));
    const decision = decide({ wStar: applied, live, main: perMatch, prudent, min10, equalized, align, marketStatus: marketCheck.status, excluded });
    // Informativ: ce ar fi dat FR-007 singură, pe w* din FR-006 (FR-020).
    const baseMain = applied === wStar ? perMatch : boot(diffOn(test, undefined, wStar));
    const basePrudent = applied === wStar ? prudent : boot(diffOn(test, { prudent: true }, wStar));
    const baseRule = { informative: true, w: wStar, main: baseMain, prudent: basePrudent, change: Math.abs(wStar - live) > 1e-9 && below(baseMain) && below(basePrudent) };
    const starSel = excluded ? live : applied; // cel exclus rămâne la live și în selecție
    picksLive[p.id] = picksFor(test, p, live);
    picksStar[p.id] = picksFor(test, p, starSel);
    return {
      id: p.id, live, w_star: wStar, w_star_equalized: wEqualized, w_applied: applied, raw_lab: rawWeight(applied, p), base_rule: baseRule,
      at_grid_edge: applied === 0 || applied === GRID.at(-1),
      loss: { live: mean(atLive), star: mean(atApplied), zero: mean(losses(test, p, 0)), one: mean(losses(test, p, 1)) },
      diff: perMatch, diff_week: byWeek, diff_prudent: prudent, diff_min10: min10, align, diff_equalized: equalized, diff_rps: rpsDiff, decision,
      curve,
      top5: top5.length ? { n: top5.length, live: mean(losses(top5, p, live)), star: mean(losses(top5, p, applied)), diff: boot(diffOn(top5)) } : null,
      selection: { live: pickSummary(test, picksLive[p.id], iterations), star: pickSummary(test, picksStar[p.id], iterations) },
    };
  });

  const counts = SEASONS.map(([season, f]) => {
    const m = main.filter(f);
    return {
      season, main: m.length, all: inSeason.filter(f).length, without_odds: inSeason.filter((r) => f(r) && !r.market).length,
      with_ensemble: m.filter((r) => r.ens).length,
      market_log_loss: mean(m.map((r) => logLoss(r.market, r.outcome))),
      market_log_loss_all: mean(priced.filter(f).map((r) => logLoss(r.market, r.outcome))),
    };
  });
  const names = Object.fromEntries(rows.map((r) => [r.league_code, r.league]));
  const perLeague = Object.entries(countBy(main, (r) => r.league_code))
    .map(([code, n]) => ({ code, league: names[code], n, train: train.filter((r) => r.league_code === code).length, test: test.filter((r) => r.league_code === code).length }))
    .sort((a, b) => b.n - a.n || a.code.localeCompare(b.code));

  const weight = {
    cutoff: CUTOFF,
    market_check: marketCheck,
    identity,
    provenance: provenance(historyRows),
    leagues: { prepared: [...lab.prepared].sort(), ambiguous: lab.ambiguous, unmatched: lab.unmatched, cups: lab.cups, include, skip },
    counts, per_league: perLeague, test_min10: seasoned.length, personalities: people,
    overlap: { live: overlap(picksLive), star: overlap(picksStar) },
  };

  const analyst = personalities['ai-analyst'];
  const probsFn = (r) => finalProbs(r, analyst, liveShare(analyst));
  const weights = loadTierConfig().weights;
  const withLabModels = new Set([...lab.prepared, ...lab.cupCodes]); // cupele europene cu modele ancorate contează aici
  const scored = new Map(priced.map((r) => [r, proxyScore(r, { labLeagueCodes: withLabModels, weights })]));
  const maxSeen = Math.max(...scored.values());
  const splits = [
    ['scor maxim observat față de rest', (r) => scored.get(r) >= maxSeen],
    ['granular prezent (min. 6 meciuri pe echipă) față de absent', (r) => r.granular_n >= 10],
    ['ligă cu laborator față de fără', (r) => withLabModels.has(r.league_code)],
  ];
  const periods = [['ambele sezoane', priced], ...SEASONS.map(([s, f]) => [s, priced.filter(f)])];
  const tiers = {
    identity,
    provenance: weight.provenance,
    max_reconstructible: MAX_RECONSTRUCTIBLE,
    max_observed: maxSeen,
    quartiles: loadTierConfig().quartiles,
    min_group: MIN_GROUP,
    score_distribution: countBy(priced, (r) => scored.get(r)),
    comparisons: splits.flatMap(([split, isHigh]) => periods.map(([period, set]) => ({ split, period, ...compareGroups(set, probsFn, isHigh) }))),
    thresholds: { change: false, reason: `scorul întreg nu se poate reconstitui (maxim ${MAX_RECONSTRUCTIBLE} din 10, sub pragurile din config/data-tiers.json), deci clasele A–D nu se pot verifica (FR-013)` },
  };
  return { weight, tiers };
}

/* ---------- markdown ---------- */

const num = (x, d = 4) => (Number.isFinite(x) ? x.toFixed(d) : '—');
const pc = (x) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : '—');
const iv = (c, d = 4) => (c && Number.isFinite(c.mean) ? `${num(c.mean, d)} [${num(c.lo, d)}; ${num(c.hi, d)}]` : '—');
const table = (head, body) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...body.map((r) => `| ${r.join(' | ')} |`)].join('\n');

const limits = (prov) => 'Prețul de-vigat (Shin) ține locul medianei ancorate: **e un proxy**, nu modelul din laborator. **Nicio sursă live nu e reconstituită fidel**: '
  + 'producția ia λ și ratingurile din API, reluarea le estimează local (Dixon-Coles, Poisson, Elo), iar `predictcamp` și `ml` lipsesc. Un singur preț istoric '
  + `pe meci, cu orele importului (fetched_at ${prov.fetched_at.min ?? 'necunoscut'} … ${prov.fetched_at.max ?? 'necunoscut'}), nu ale pieței; `
  + 'ponderea e aceeași pe toate ligile; 2025/26 a mai fost folosit în BACKTEST.md pentru alte întrebări. Nimic de aici nu arată că botul sau laboratorul bate piața.';

const identityLines = (list) => list.map((x) => `${x.league} (${x.code}), ${x.season}: ${x.team} cu ${x.matches} meciuri, mediana ${x.median}`).join('; ') || 'niciuna';
const identityText = (list) => `Ligi scoase pentru identitatea echipelor (o echipă peste 1,35 × mediana meciurilor, FR-022): ${
  identityLines(list.filter((x) => x.season !== H2H_ONLY_SEASON))}. Scoase doar din istoricul H2H (${H2H_ONLY_SEASON}): ${identityLines(list.filter((x) => x.season === H2H_ONLY_SEASON))}.`;

export function weightMarkdown(w) {
  const P = w.personalities;
  const sel = (s) => [s.picks, s.hit_pct == null ? '—' : `${num(s.hit_pct, 1)}% [${num(s.hit_ci95[0], 1)}; ${num(s.hit_ci95[1], 1)}]`, s.roi_pct ? `${iv(s.roi_pct, 1)}%` : '—'];
  return [
    '# Ponderea sursei ancorate, măsurată pe istoric (spec 009)',
    limits(w.provenance),
    '## Verificarea prețului (FR-018)',
    `Stare: **${w.market_check.status}**. ${w.market_check.n} meciuri potrivite cu închiderea football-data.co.uk (Anglia, două divizii; nepotrivite ${w.market_check.unmatched}, ambigue ${w.market_check.ambiguous}); log loss al nostru − închidere: ${iv(w.market_check.diff, 5)}. Surse de închidere: ${JSON.stringify(w.market_check.closing_sources)}.`,
    `Proveniență (${w.provenance.priced} meciuri cu cotă): sursă ${JSON.stringify(w.provenance.source)}; fetched_at ${w.provenance.fetched_at.present} (${w.provenance.fetched_at.min} … ${w.provenance.fetched_at.max}); updated_at ${w.provenance.updated_at.present} (${w.provenance.updated_at.min} … ${w.provenance.updated_at.max}).`,
    '**Verificarea acoperă doar Anglia (Premier League și Championship)**; celelalte ligi nu sunt verificate față de închidere.',
    identityText(w.identity),
    '## Date (populația principală: ligi interne pregătite, cu cotă)',
    table(['sezon', 'meciuri principale', 'cu ansamblu', 'toate ligile', 'fără cotă', 'log loss piață (principal)', 'log loss piață (toate)'],
      w.counts.map((c) => [c.season, c.main, c.with_ensemble, c.all, c.without_odds, num(c.market_log_loss), num(c.market_log_loss_all)])),
    table(['cod', 'ligă', 'n', '2024/25', '2025/26'], w.per_league.map((l) => [l.code, l.league, l.n, l.train, l.test])),
    `Nume ambigue, confirmate explicit: ${w.leagues.ambiguous.map((a) => `${a.name} (${a.codes.join(', ')})`).join('; ') || 'niciunul'}. --lab-codes: ${w.leagues.include.join(', ') || '—'}; --skip-codes: ${w.leagues.skip.join(', ') || '—'}.`,
    `Ligi pregătite (modele ancorate arătate) fără potrivire în istoric: ${w.leagues.unmatched.join(', ') || 'niciuna'}. Cupe excluse: ${w.leagues.cups.join(', ') || 'niciuna'}.`,
    '## Ponderea aleasă pe 2024/25 și confirmarea pe 2025/26',
    'Diferența = L(w aplicat) − L(live), negativ = mai bine; interval bootstrap 95%. w aplicat = w*, sau minimul dintre w* și w* egalat unde egalarea e validă (FR-021).',
    table(['personalitate', 'live', 'w*', 'w* egalat', 'aplicat', 'L(live)', 'L(aplicat)', 'L(w=0)', 'L(w=1)', 'diferență pe meci', 'pe ligă×săptămână', 'prudent', 'RPS', 'decizie', 'motiv'],
      P.map((p) => [p.id, pc(p.live), pc(p.w_star), pc(p.w_star_equalized), `${pc(p.w_applied)}${p.at_grid_edge ? ' (margine)' : ''}`, num(p.loss.live), num(p.loss.star), num(p.loss.zero), num(p.loss.one),
        iv(p.diff, 5), iv(p.diff_week, 5), iv(p.diff_prudent, 5), iv(p.diff_rps, 5),
        p.decision.change ? `schimbă (lab = ${num(p.raw_lab, 3)})` : 'rămâne', p.decision.reason])),
    '### Condițiile suplimentare (FR-015)',
    `Partea efectivă e pe meci (FR-017). Minim 10 meciuri pe echipă: ${w.test_min10} meciuri din 2025/26. Egalare: \`s\` ales pe 2024/25.`,
    table(['personalitate', 'min. 10 meciuri', 'meciuri cu ansamblu', 's', 'LL ansamblu', 'LL local la s', 'egalat'],
      P.map((p) => [p.id, iv(p.diff_min10, 5), p.align.n, p.align.s === null ? '—' : `${num(p.align.s, 2)}${p.align.reached ? '' : ' (neatins)'}`, num(p.align.ensemble_loss), num(p.align.local_loss), iv(p.diff_equalized, 5)])),
    '### Încrederea ansamblului față de preț (FR-020)',
    table(['personalitate', 'media ensemble_confidence', 'media prețului pe aceeași selecție', 'utilizabil'],
      P.map((p) => [p.id, pc(p.align.mean_confidence), pc(p.align.mean_price), p.align.usable ? 'da' : 'nu'])),
    '### Regula de bază (FR-007) singură — informativ, nu decide',
    table(['personalitate', 'w*', 'principal', 'prudent', 'ar fi schimbat'],
      P.map((p) => [p.id, pc(p.base_rule.w), iv(p.base_rule.main, 5), iv(p.base_rule.prudent, 5), p.base_rule.change ? 'da' : 'nu'])),
    'Oricum nu s-ar aplica scăderile (FR-016) și nimic pentru Matematicianul (FR-010), chiar unde scrie „da”.',
    '## Curba log loss pe grilă',
    ...SEASONS.map(([season], i) => `### ${season}\n\n${table(['w', ...P.map((p) => p.id)], GRID.map((g, k) => [pc(g), ...P.map((p) => num(p.curve[k][i ? 'test' : 'train']))]))}`),
    '## Top-5 (PL, PD, SA, BL1, FL1), 2025/26',
    table(['personalitate', 'n', 'L(live)', 'L(aplicat)', 'diferență'], P.filter((p) => p.top5).map((p) => [p.id, p.top5.n, num(p.top5.live), num(p.top5.star), iv(p.top5.diff, 5)])),
    '## Efectul asupra selecției 1X2 pe 2025/26 (informativ, nu criteriu)',
    table(['personalitate', 'pick-uri live', 'rată live', 'ROI flat live', 'pick-uri aplicat', 'rată aplicat', 'ROI flat aplicat'],
      P.map((p) => [p.id, ...sel(p.selection.live), ...sel(p.selection.star)])),
    '## Pick-uri identice între personalități (aceeași selecție / meciuri unde ambele aleg)',
    table(['pereche', 'la live', 'la aplicat'], w.overlap.live.map((o, i) => {
      const s = w.overlap.star[i];
      return [`${o.a} – ${o.b}`, `${o.same}/${o.both}`, `${s.same}/${s.both}`];
    })),
  ].join('\n\n') + '\n';
}

export function tiersMarkdown(t) {
  const group = (g) => (g.n ? `${g.n}${g.insufficient ? ' (insuficient)' : ''}: ${num(g.accuracy_pct, 1)}% [${num(g.accuracy_ci95[0], 1)}; ${num(g.accuracy_ci95[1], 1)}], cal ${num(g.calibration_pp, 1)} pp, LL ${num(g.log_loss)}, exces ${num(g.excess_log_loss)}` : '0 (insuficient)');
  return [
    '# Clasele de date pe istoric (spec 009, FR-012/013)',
    limits(t.provenance),
    identityText(t.identity),
    `Componente reconstituibile: maxim ${t.max_reconstructible} din 10 după ponderi; maximul observat e ${t.max_observed} (reluarea are 3 modele + piața, deci nu atinge 5 surse). Cuartile înghețate: ${JSON.stringify(t.quartiles)}.`,
    table(['scor', 'meciuri'], Object.entries(t.score_distribution).sort((a, b) => a[0] - b[0])),
    `Probabilități: ai-analyst la ponderea live. Diferențe = mare − mic; un grup sub ${t.min_group} meciuri e insuficient.`,
    table(['împărțire', 'perioadă', 'mare', 'mic', 'Δ acuratețe (pp)', 'Δ |calibrare| (pp)', 'Δ exces log loss'],
      t.comparisons.map((c) => [c.split, c.period, group(c.high), group(c.low), iv(c.diff?.accuracy_pp, 1), iv(c.diff?.abs_calibration_pp, 1), `${iv(c.diff?.excess_log_loss)}${c.insufficient ? ' (insuficient)' : ''}`])),
    `**Praguri**: rămân. Motiv: ${t.thresholds.reason}.`,
  ].join('\n\n') + '\n';
}

function cmdReport({ out, 'lab-codes': labCodes, 'skip-codes': skipCodes }) {
  if (typeof out !== 'string') throw new Error('report: --out=<director> e obligatoriu');
  const sources = readCache(SOURCES);
  if (sources.history_sha256 !== sha256(HISTORY)) throw new Error('istoricul s-a schimbat după `sources`: rulează din nou sources');
  if (sources.code_sha256 !== codeHash()) throw new Error('codul care produce `sources` s-a schimbat: rulează din nou sources');
  const list = (x) => (typeof x === 'string' ? x.split(',').map((s) => s.trim()).filter(Boolean) : []);
  const history = cleanRows(readCache(HISTORY).rows.filter((r) => r.day < CUTOFF));
  const { weight, tiers } = buildReport(sources.rows.filter((r) => r.day < CUTOFF), history, readCache(LEAGUES).leagues, {
    include: list(labCodes), skip: list(skipCodes), closing: readCache(CLOSING).rows.filter((r) => r.date < CUTOFF),
  });
  mkdirSync(out, { recursive: true });
  save(join(out, 'lab-weight.json'), weight);
  save(join(out, 'tiers.json'), tiers);
  writeFileSync(join(out, 'lab-weight.md'), weightMarkdown(weight));
  writeFileSync(join(out, 'tiers.md'), tiersMarkdown(tiers));
  return { out, market_check: weight.market_check.status, decisions: weight.personalities.map((p) => ({ id: p.id, live: p.live, w_star: p.w_star, change: p.decision.change, reason: p.decision.reason })) };
}

/* ---------- intrare ---------- */

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const args = Object.fromEntries(rest.filter((a) => a.startsWith('--')).map((a) => {
    const [k, v] = a.slice(2).split('=');
    return [k, v ?? true];
  }));
  const run = { fetch: cmdFetch, sources: cmdSources, report: cmdReport }[cmd];
  if (args.help || cmd === '--help' || !run) {
    process.stdout.write(`${HELP}\n`);
    if (!run && cmd && cmd !== '--help') process.exitCode = 1;
    return;
  }
  process.stdout.write(`${JSON.stringify(await run(args), null, 2)}\n`);
}

if (!isMainThread) {
  parentPort.on('message', ({ rows, h2hRows }) => parentPort.postMessage(buildSources(rows, { evalFrom: EVAL_FROM, minTrain: MIN_LEAGUE, h2hRows })));
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => { log(`Eșuat: ${err.message}`); process.exitCode = 1; });
}
