#!/usr/bin/env node
/**
 * Ponderea sursei ancorate, măsurată pe predicțiile live — spec 010.
 *
 *   node scripts/withSecrets.js node scripts/calibrateLiveWeight.js results --work=<director>
 *   node scripts/calibrateLiveWeight.js report --predictions=<director> --work=<director> --out=<director> [--iterations=10000]
 *
 * `report` nu folosește rețeaua și doar citește predicțiile. Jurnalul merge pe stderr, rezultatul pe stdout.
 */
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  GRID_LIVE, BOTS, SELECT, CONFIRM, MIN_CONFIRM, MIN_GOAL_MODEL, createCollector, liveShareNoMl, rawWeightNoMl, MEASURED_LAB,
  chooseLive, confirm, decideLive, pickEffect, replayMatch, calibration,
} from '../src/bot/liveWeight.js';
import { personalities } from '../src/bot/personalities.js';
import { logLoss } from '../src/lib/weightStats.js';
import { dateWindows } from '../src/lib/historyData.js';
import { writeJsonAtomic } from '../src/lib/atomicWrite.js';

const RESULTS_FROM = '2026-09-18';
const RESULTS_TO = '2027-01-01';
const MIN_REPLAY = 0.95;
const FIELDS = [
  'slug', 'home_team', 'away_team', 'league_name', 'league_code', 'match_date', 'status', 'match_duration',
  'score_home', 'score_away', 'score_pen_home', 'score_pen_away',
];
const HELP = `Folosire: node scripts/calibrateLiveWeight.js <results|report>
  results --work=<director>   rezultatele din /matches și ligile laboratorului (rețea) → <work>/results.json
  report  --predictions=<director> --work=<director> --out=<director> [--iterations=10000]
          raportul, fără rețea → <out>/live-weight.json și live-weight.md`;

const log = (msg) => process.stderr.write(`${msg}\n`);
const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

/* ---------- căi ---------- */

/** Calea reală: legăturile se rezolvă pe cel mai apropiat părinte existent. */
function realish(path) {
  let head = resolve(path);
  const tail = [];
  while (!existsSync(head) && dirname(head) !== head) {
    tail.unshift(basename(head));
    head = dirname(head);
  }
  return join(existsSync(head) ? realpathSync(head) : head, ...tail);
}

const inside = (child, parent) => child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);

/** FR-001: nimic nu se scrie în directorul predicțiilor. */
export function writable(name, dir, predictions = null) {
  if (typeof dir !== 'string' || !dir) throw new Error(`--${name}=<director> e obligatoriu`);
  const real = realish(dir);
  if (`${real}${sep}`.includes(`${sep}data${sep}predictions${sep}`) || (predictions && inside(real, realish(predictions)))) {
    throw new Error(`--${name} nu poate fi în directorul predicțiilor: ${real}`);
  }
  return dir;
}

/* ---------- results ---------- */

async function cmdResults({ work }) {
  writable('work', work);
  const { listMatchesWithMeta, getLabLeagues } = await import('../src/dataFetcher.js');
  const rows = [];
  for (const w of dateWindows(RESULTS_FROM, RESULTS_TO, 7)) {
    const { matches, meta } = await listMatchesWithMeta({ from: w.from, to: w.to, limit: 3000 });
    if (meta.truncated) throw new Error(`lista ${w.from}…${w.to} e tăiată (${meta.fetched}/${meta.total})`);
    log(`${w.from}…${w.to}: ${matches.length}`);
    for (const m of matches) rows.push(Object.fromEntries(FIELDS.map((k) => [k, m[k] ?? null])));
  }
  const lab_leagues = await getLabLeagues();
  mkdirSync(work, { recursive: true });
  writeJsonAtomic(join(work, 'results.json'), { fetched_at: new Date().toISOString(), rows, lab_leagues });
  return { work, matches: rows.length };
}

/* ---------- predicții ---------- */

export const jsonlFiles = (dir) => readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort();

/** SC-002: suma de control pe numele și conținutul fișierelor. */
export async function checksum(dir) {
  const hash = createHash('sha256');
  const files = jsonlFiles(dir);
  for (const name of files) {
    const one = createHash('sha256');
    for await (const chunk of createReadStream(join(dir, name))) one.update(chunk);
    hash.update(`${name}\0${one.digest('hex')}\n`);
  }
  return { files: files.length, sha256: hash.digest('hex') };
}

export async function collect(dir, collector) {
  let bad = 0;
  for (const name of jsonlFiles(dir)) {
    const lines = createInterface({ input: createReadStream(join(dir, name), 'utf8'), crlfDelay: Infinity });
    for await (const line of lines) {
      if (!line.trim()) continue;
      let raw;
      try { raw = JSON.parse(line); } catch { bad++; continue; }
      collector.add(raw);
    }
  }
  return bad;
}

/* ---------- raport ---------- */

function periodData(matches, period) {
  const rows = matches.filter((m) => m.period === period);
  const covered = rows.filter((m) => m.covered);
  const loss = (set) => mean(set.map((m) => logLoss(m.market, m.outcome)));
  return {
    all: rows.length,
    covered: covered.length,
    goal_model: rows.filter((m) => m.goal_model).length,
    goal_model_covered: covered.filter((m) => m.goal_model).length,
    market_log_loss: loss(covered),
    market_log_loss_all: loss(rows),
  };
}

function perLeague(matches) {
  const by = new Map();
  for (const m of matches) {
    const key = `${m.league_code}|${m.league}`;
    const e = by.get(key) ?? { code: m.league_code ?? null, league: m.league ?? null, covered: m.covered, select: 0, confirm: 0 };
    e[m.period]++;
    by.set(key, e);
  }
  return [...by.values()].sort((a, b) => (b.select + b.confirm) - (a.select + a.confirm) || String(a.league).localeCompare(String(b.league)));
}

function person(matches, botId, iterations) {
  const personality = personalities[botId];
  const live = liveShareNoMl(personality);
  const o = { iterations };
  const choice = chooseLive(matches, botId, o);
  const w = choice.w_applied;
  const at = (x, extra = {}) => (Number.isFinite(x) ? confirm(matches, botId, x, { ...o, ...extra }) : null);
  const main = at(w);
  const all = at(w, { population: 'all' });
  const production = at(w, { variant: 'production' });
  const decision = decideLive({ botId, choice, main, all, production });
  const weights = { zero: 0, live, applied: w };
  const picks = {};
  for (const period of ['confirm', 'all']) {
    picks[period] = {};
    for (const population of ['all', 'covered']) {
      picks[period][population] = Object.fromEntries(Object.entries(weights)
        .map(([k, x]) => [k, Number.isFinite(x) ? pickEffect(matches, botId, x, { period, population, iterations }) : null]));
    }
  }
  const prodChoice = chooseLive(matches, botId, { ...o, variant: 'production' });
  const everywhere = chooseLive(matches.map((m) => ({ ...m, covered: true })), botId, o);
  const short = (c) => ({ n: c.n, failed: c.failed, w_star: c.w_star, w_a: c.w_a, w_applied: c.w_applied });
  return {
    id: botId,
    live,
    choice,
    main,
    all,
    production,
    star: at(choice.w_star), // nu decide
    decision,
    raw_now: MEASURED_LAB[botId] ?? personality.weights.lab ?? 0,
    raw_new: decision.change ? rawWeightNoMl(w, personality) : null,
    choice_production: short(prodChoice),
    choice_all_leagues: short(everywhere),
    calibration: Object.fromEntries(Object.entries({ ...weights, one: 1 })
      .map(([k, x]) => [k, Number.isFinite(x) ? calibration(matches, botId, x) : null])),
    picks,
    replay: { confirm: replayMatch(matches, botId, 'confirm'), select: replayMatch(matches, botId, 'select') },
  };
}

export function buildLiveReport(matches, counts, { iterations = 10000 } = {}) {
  return {
    spec: '010-live-lab-weight',
    periods: { select: [...SELECT], confirm: [...CONFIRM] },
    iterations,
    counts,
    data: { select: periodData(matches, 'select'), confirm: periodData(matches, 'confirm') },
    leagues: perLeague(matches),
    personalities: BOTS.map((id) => person(matches, id, iterations)),
  };
}

/* ---------- markdown ---------- */

const num = (x, d = 4) => (Number.isFinite(x) ? x.toFixed(d) : '—');
const pc = (x) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : '—');
const iv = (c, d = 4) => (c && Number.isFinite(c.mean) ? `${num(c.mean, d)} [${num(c.lo, d)}; ${num(c.hi, d)}]` : '—');
const both = (c) => (c ? `meci ${iv(c.per_match, 5)}; grup ${iv(c.clustered, 5)}` : '—');
const cell = (x) => String(x ?? '—').replace(/\|/g, '/');
const table = (head, body) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...body.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n');

export const EXCLUSIONS = {
  bad_lines: 'linii care nu se pot citi',
  invalid: 'rânduri fără slug sau cu bot necunoscut',
  lab: 'rânduri cu sursa lab deja în amestec (FR-003)',
  no_candidates: 'rânduri fără șanse 1X2',
  no_odds: 'rânduri fără cotă de la PredictCamp sau fără ora ei',
  no_time: 'rânduri fără start sau fără ora calculului',
  late: 'rânduri calculate după start',
  odds_late: 'rânduri cu cota luată după start',
  odds_after_computed: 'rânduri cu cota luată după calcul',
  margin: 'rânduri cu marjă peste 20%',
  price_mismatch: 'rânduri unde prețul recalculat diferă de cel salvat',
  no_probabilities: 'rânduri fără probabilități',
  late_api: 'rânduri calculate după startul din rezultate',
  odds_late_api: 'rânduri cu cota luată după startul din rezultate',
  odds_after_computed_api: 'rânduri cu cota după calcul (față de startul din rezultate)',
  no_result: 'meciuri fără rezultat în API',
  out_of_period: 'meciuri în afara perioadei',
  moved_period: 'meciuri mutate în altă perioadă',
  removed_competition: 'meciuri din competiții cu prelungiri sau penalty (FR-005)',
  unfinished: 'meciuri neterminate sau fără scor',
  missing_bot: 'meciuri fără toate cele 7 personalități',
  market_mismatch: 'meciuri cu preț diferit între personalități',
  duplicate: 'meciuri dublate',
};

function picksTable(people, period) {
  const names = { zero: '0', live: 'live', applied: 'aplicat' };
  return table(
    ['personalitate', 'la', 'meciuri', 'pariuri', '1X2', 'cu valoare', 'la fel ca live', 'rată (toate)', 'cu cotă: n', 'unități', 'randament % [interval]'],
    people.flatMap((p) => Object.entries(names).map(([key, label]) => {
      const e = p.picks[period].all[key];
      if (!e) return [p.id, label, '—', '—', '—', '—', '—', '—', '—', '—', '—'];
      const roi = e.priced.n ? `${num(e.priced.roi * 100, 1)} [${num(e.priced.roi_ci.lo * 100, 1)}; ${num(e.priced.roi_ci.hi * 100, 1)}]` : '—';
      return [p.id, label, e.n, e.bets, e.picks_1x2, e.value, e.same_as_live, pc(e.all_picks.rate), e.priced.n, num(e.priced.units, 2), roi];
    })),
  );
}

export function liveMarkdown(r) {
  const P = r.personalities;
  const c = r.counts;
  const d = r.data;
  const removed = Object.entries(c.removed_competitions ?? {});
  const state = (x) => (x.share >= MIN_REPLAY ? 'în regulă' : 'nesigur');
  const shares = P.map((p) => p.replay.select.share).filter(Number.isFinite).map((x) => Math.round(x * 100));
  const range = shares.length ? ` (pick-urile salvate coincid doar în ${Math.min(...shares)}–${Math.max(...shares)}%)` : '';
  const replayNote = `În perioada de alegere regulile de selecție erau altele decât în codul de azi${range}: tabelul pe toată perioada arată `
    + 'regulile de azi reluate, nu ce a publicat botul. Doar tabelul din decembrie corespunde pick-urilor salvate.';
  return [
    '# Ponderea sursei ancorate, măsurată pe predicțiile live (spec 010)',
    '## Ce e proxy și ce limite are',
    'Prețul de-vigat (Shin) ține locul medianei ancorate din laborator: **e un proxy**. Predicții live cu `lab` nu intră în măsurare, deci sursa însăși nu se poate măsura. '
      + 'Un singur sezon; personalitățile împart aceleași meciuri, deci cele 7 teste nu sunt independente și nu se corectează pentru multiplicitate. '
      + 'Modelele PredictCamp s-au schimbat în noiembrie (`goal_model`). Prețul e cel văzut de bot la calcul, nu cel de închidere. '
      + 'Randamentul e simulat, în unități; nimic de aici nu arată că botul sau laboratorul bate piața.',
    '## Date',
    `Alegere: ${r.periods.select.join('…')}. Confirmare: ${r.periods.confirm.join('…')}. Rânduri citite: ${c.rows ?? 0}. Meciuri intrate: ${c.matches ?? 0}. Reeșantionări: ${r.iterations}.`,
    table(['excludere', 'număr'], Object.entries(EXCLUSIONS).map(([k, label]) => [label, c[k] ?? 0])),
    table(['perioadă', 'toate meciurile', 'ligi acoperite (principal)', 'goal_model (toate)', 'goal_model (principal)', 'log loss preț (principal)', 'log loss preț (toate)'],
      [['alegere', d.select], ['confirmare', d.confirm]].map(([n, x]) => [n, x.all, x.covered, x.goal_model, x.goal_model_covered, num(x.market_log_loss), num(x.market_log_loss_all)])),
    removed.length
      ? `Competiții scoase pentru prelungiri sau penalty:\n\n${table(['cod', 'ligă', 'meciuri cu prelungiri', 'meciuri scoase'], removed.map(([code, x]) => [code, x.league, x.long_matches, x.matches]))}`
      : 'Competiții scoase pentru prelungiri sau penalty: niciuna.',
    r.checksum
      ? `Fișierele de predicții (${r.checksum.files}) au aceeași sumă de control înainte și după: \`${r.checksum.sha256}\` (SC-002).`
      : 'Suma de control a fișierelor de predicții nu a fost luată.',
    '## Ponderea și decizia',
    `Diferența = L(aplicat) − L(live) pe confirmare, negativ = mai bine; interval bootstrap 95%. Minim ${MIN_CONFIRM} meciuri de confirmare și ${MIN_GOAL_MODEL} meciuri goal_model în alegere.`,
    table(['personalitate', 'live', 'w*', 'w_a', 'w* goal_model', 'aplicat', 'n', 'L(0)', 'L(live)', 'L(aplicat)', 'L(preț)', 'pe meci', 'pe ligă×săptămână', 'toate meciurile', 'producție', 'RPS', 'decizie', 'motiv'],
      P.map((p) => [p.id, pc(p.live), pc(p.choice.w_star), pc(p.choice.w_a), pc(p.choice.goal_model.w_star), pc(p.choice.w_applied), p.main?.n ?? 0,
        num(p.main?.loss_0), num(p.main?.loss_live), num(p.main?.loss_w), num(p.main?.loss_1), iv(p.main?.per_match, 5), iv(p.main?.clustered, 5),
        both(p.all), both(p.production), iv(p.main?.rps, 5), p.decision.change ? 'schimbă' : 'rămâne', p.decision.reason])),
    '## Ponderea brută `lab`',
    table(['personalitate', 'acum → nou'], P.map((p) => [p.id, `${num(p.raw_now, 2)} → ${p.raw_new === null ? 'neschimbat' : num(p.raw_new, 2)}`])),
    '## w* pe confirmare (nu decide)',
    table(['personalitate', 'w*', 'n', 'pe meci', 'pe ligă×săptămână'],
      P.map((p) => [p.id, pc(p.choice.w_star), p.star?.n ?? 0, iv(p.star?.per_match, 5), iv(p.star?.clustered, 5)])),
    '## Ponderi alese altfel (informativ)',
    table(['personalitate', 'producție: n', 'producție: ieșite', 'producție: w*', 'producție: w_a', 'toate ligile: n', 'toate ligile: w*', 'toate ligile: w_a', 'goal_model: n', 'goal_model: w*'],
      P.map((p) => [p.id, p.choice_production.n, p.choice_production.failed, pc(p.choice_production.w_star), pc(p.choice_production.w_a),
        p.choice_all_leagues.n, pc(p.choice_all_leagues.w_star), pc(p.choice_all_leagues.w_a), p.choice.goal_model.n, pc(p.choice.goal_model.w_star)])),
    '## Curba log loss pe alegere',
    table(['w', ...P.map((p) => p.id)], GRID_LIVE.map((w) => [pc(w), ...P.map((p) => num(p.choice.curve[w]))])),
    '## Calibrare pe confirmare (șansa favoritului − rata lui, pp)',
    table(['personalitate', 'la 0', 'la live', 'la aplicat', 'la 1'],
      P.map((p) => [p.id, ...['zero', 'live', 'applied', 'one'].map((k) => num(p.calibration[k]?.gap_pp, 1))])),
    '## Alegeri pe confirmare, toate meciurile (informativ, nu criteriu)',
    'Miză fixă de o unitate; randamentul e simulat, în unități, doar pe pick-urile cu cotă.',
    picksTable(P, 'confirm'),
    '## Alegeri pe toată perioada, toate meciurile (informativ, nu criteriu)',
    replayNote,
    picksTable(P, 'all'),
    '## Controlul reluării (FR-019)',
    replayNote,
    table(['personalitate', 'confirmare', 'stare confirmare', 'alegere', 'stare alegere'],
      P.map((p) => [p.id, `${p.replay.confirm.same}/${p.replay.confirm.n} (${pc(p.replay.confirm.share)})`, state(p.replay.confirm),
        `${p.replay.select.same}/${p.replay.select.n} (${pc(p.replay.select.share)})`, state(p.replay.select)])),
    `Unde starea unei perioade e „nesigur” (sub ${MIN_REPLAY * 100}% potrivire), alegerile reluate din acea perioadă nu sunt cele publicate.`,
    '## Ligi',
    table(['cod', 'ligă', 'acoperită', 'alegere', 'confirmare'], r.leagues.map((l) => [l.code, l.league, l.covered ? 'da' : 'nu', l.select, l.confirm])),
  ].join('\n\n') + '\n';
}

async function cmdReport({ predictions, work, out, iterations }) {
  if (typeof predictions !== 'string') throw new Error('report: --predictions=<director> e obligatoriu');
  writable('work', work, predictions);
  writable('out', out, predictions);
  const n = iterations === undefined ? 10000 : Number(iterations);
  if (!Number.isInteger(n) || n < 1) throw new Error('--iterations trebuie să fie un întreg pozitiv');
  const resultsFile = join(work, 'results.json');
  if (!existsSync(resultsFile)) throw new Error(`lipsește ${resultsFile}: rulează întâi results`);
  const results = JSON.parse(readFileSync(resultsFile, 'utf8'));

  const before = await checksum(predictions);
  const collector = createCollector();
  const bad = await collect(predictions, collector);
  const { matches, counts } = collector.finish(results.rows, results.lab_leagues);
  log(`${counts.rows ?? 0} rânduri, ${matches.length} meciuri`);
  const report = buildLiveReport(matches, { ...counts, bad_lines: bad }, { iterations: n });

  const unchanged = async () => {
    const after = await checksum(predictions);
    if (after.sha256 !== before.sha256) throw new Error('fișierele de predicții s-au schimbat în timpul rulării (SC-002)');
  };
  await unchanged();
  report.checksum = before;
  report.results_fetched_at = results.fetched_at ?? null;
  mkdirSync(out, { recursive: true });
  writeJsonAtomic(join(out, 'live-weight.json'), report);
  writeFileSync(join(out, 'live-weight.md'), liveMarkdown(report));
  await unchanged();
  return {
    out,
    matches: matches.length,
    decisions: report.personalities.map((p) => ({ id: p.id, live: p.live, w_star: p.choice.w_star, w_applied: p.choice.w_applied, change: p.decision.change, reason: p.decision.reason })),
  };
}

/* ---------- intrare ---------- */

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const args = Object.fromEntries(rest.filter((a) => a.startsWith('--')).map((a) => {
    const i = a.indexOf('=');
    return i < 0 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
  }));
  const run = { results: cmdResults, report: cmdReport }[cmd];
  if (args.help || cmd === '--help' || !run) {
    process.stdout.write(`${HELP}\n`);
    if (!run && cmd && cmd !== '--help') process.exitCode = 1;
    return;
  }
  process.stdout.write(`${JSON.stringify(await run(args), null, 2)}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => { log(`Eșuat: ${err.message}`); process.exitCode = 1; });
}
