#!/usr/bin/env node
/**
 * Extrage din serverul `/bets` (`history`) trăsăturile fiecărui meci dintr-o rulare:
 * pașii, sursele de granular, sursele pe selecții, cotele reale. Rezultatul alimentează
 * `scripts/dataTiers.js` și `scripts/coverage.js` (spec 005, R11). Înlocuiește
 * `specs/005-data-led-weighing/data/extract-features.mjs`, care cerea un fișier local.
 *
 *   node scripts/withSecrets.js node scripts/runFeatures.js --runs=1-26 --out=features.json
 *
 * Log pe stderr, JSON pe stdout când lipsește `--out`.
 */
import { writeFileSync } from 'node:fs';
import { LAB_SOURCE, labConfirms } from '../src/bot/marketMatrix.js';
import { fileURLToPath } from 'node:url';

export const USAGE = `Utilizare: node scripts/runFeatures.js --runs=<1-26 | 3,5,26> [--out=<fișier>] [--concurrency=5]
  --runs   rulările de pe serverul /bets (interval sau listă)
  --out    scrie JSON-ul aici (altfel pe stdout)
  --help   acest mesaj`;

const has = (o, k) => o?.[k] !== undefined && o?.[k] !== null;
const pick = (o, ks) => Object.fromEntries(ks.map((k) => [k, has(o, k)]));
const SHEET_KEYS = ['h2h', 'own', 'form', 'cards', 'corners', 'granular', 'handicap', 'monte_carlo', 'ensemble', 'favourite', 'models', 'ml_1x2', 'lab', 'footystats', 'granular_sheet', 'totals_goals', 'bots', 'subq', 'table', 'trends', 'totals', 'team_stats'];

/** 'confirmed' / 'official' ⇒ official; 'predicted' / 'probable' ⇒ predicted; 'last_xi' ⇒ last_xi; altfel null. */
export function lineupTypeOf(raw) {
  const v = String(raw ?? '').toLowerCase();
  if (['confirmed', 'official'].includes(v)) return 'official';
  if (['predicted', 'probable', 'expected'].includes(v)) return 'predicted';
  if (['last_xi', 'laststarting11', 'last_starting_11'].includes(v)) return 'last_xi';
  return null;
}

/** n-ul liniei de granular, din motivele de respingere („… (n=20) — …”): maximul găsit, sau null. */
export function granularNLine(rows) {
  let best = null;
  for (const r of rows ?? []) {
    const m = /granular[^|]*?\(n=(\d+)\)/.exec(String(r?.[4] ?? ''));
    const n = m ? Number(m[1]) : null;
    if (n !== null && (best === null || n > best)) best = n;
  }
  return best;
}

/** Normalizator pur: (meciul din status, răspunsul `history`) ⇒ rândul de trăsături. */
export function normalizeMatch(m, h) {
  const st = Object.fromEntries((h.steps ?? []).map((s) => [s.step, s]));
  const sheet = st.detail?.payload?.sheet ?? {};
  const rows = h.markets?.at?.(-1)?.rows ?? [];
  const oddsP = st.odds?.payload ?? {};
  const realOdds = (r) => r.odds > 1 && r.odds_source && r.odds_source !== 'estimată';
  const fm = st.fotmob?.payload?.fotmob ?? st.fotmob?.payload ?? sheet.fotmob ?? null;
  const rowArr = rows.map((r) => [r.selection, Object.keys(r.prob_by_source ?? {}).filter((k) => k !== LAB_SOURCE || labConfirms(r.prob_by_source)), r.verdict, realOdds(r) ? 1 : 0, (r.reason ?? '').slice(0, 70), r.prob_eval ?? null]);
  return {
    slug: m.slug, league: m.league, run: m.run, kickoff: m.kickoff_at ?? m.kickoff,
    steps: Object.fromEntries(Object.entries(st).map(([k, s]) => [k, s.status])),
    granular_source: st.detail?.payload?.granular_source ?? null,
    splits_source: sheet.splits?.source ?? null, sample: sheet.splits?.sample ?? null,
    sheet_keys: Object.keys(sheet), // `lab` e scris pe fiecare meci; contează doar dacă liga e acoperită (`covered`; rulările vechi au doar `available`).
    sheet_has: { ...pick(sheet, SHEET_KEYS), lab: Boolean(sheet.lab?.covered ?? sheet.lab?.available) },
    granular_n: Array.isArray(sheet.granular) ? sheet.granular.length : 0,
    errors: Object.keys(sheet.errors ?? {}), single_source: sheet.ensemble?.single_source ?? null,
    fs_available: sheet.footystats?.available ?? null, fs_reason: sheet.footystats?.reason ?? null,
    lab: sheet.lab ? { available: sheet.lab.covered ?? sheet.lab.available ?? null, n: sheet.lab.n ?? sheet.lab.models?.length ?? null } : null,
    odds_keys: Object.keys(oddsP), odds_sources: Object.keys(oddsP.offers ?? oddsP.odds ?? {}).slice(0, 5),
    n_rows: rows.length,
    families: rows.reduce((a, r) => { const f = r.family ?? (/^Over|^Under/.test(r.selection) ? 'goals' : 'other'); a[f] = (a[f] ?? 0) + 1; return a; }, {}),
    src_n: rows.map((r) => Object.keys(r.prob_by_source ?? {}).length),
    verdicts: rows.reduce((a, r) => { a[r.verdict] = (a[r.verdict] ?? 0) + 1; return a; }, {}),
    real_odds: rows.filter(realOdds).length,
    src_keys: [...new Set(rows.flatMap((r) => Object.keys(r.prob_by_source ?? {})))],
    rows: rowArr,
    lineup_type: lineupTypeOf(fm?.lineup_type),
    granular_n_line: granularNLine(rows.map((r) => [null, null, null, null, r.reason ?? ''])),
  };
}

/** `1-26` ⇒ [1..26]; `3,5,26` ⇒ [3,5,26]. */
export function parseRuns(spec) {
  const out = [];
  for (const part of String(spec).split(',')) {
    const r = /^(\d+)-(\d+)$/.exec(part.trim());
    if (r) for (let i = Number(r[1]); i <= Number(r[2]); i += 1) out.push(i);
    else if (/^\d+$/.test(part.trim())) out.push(Number(part));
    else throw new Error(`--runs invalid: „${part}”`);
  }
  return out;
}

async function main(argv) {
  const args = Object.fromEntries(argv.filter((a) => a.startsWith('--')).map((a) => { const [k, v] = a.slice(2).split('='); return [k, v ?? true]; }));
  if (args.help) { process.stdout.write(`${USAGE}\n`); return 0; }
  if (!args.runs || args.runs === true) { process.stderr.write(`Lipsește --runs.\n${USAGE}\n`); return 2; }
  const { createBetsClient } = await import('../src/lib/betsApi.js');
  const api = createBetsClient();
  const out = [];
  const queue = [];
  for (const run of parseRuns(args.runs)) {
    const status = await api.status(run);
    for (const m of status.matches ?? []) queue.push({ ...m, run });
  }
  process.stderr.write(`runFeatures: ${queue.length} meciuri\n`);
  const one = async (m) => {
    try { out.push(normalizeMatch(m, await api.history(m.run, m.slug))); } catch (e) { out.push({ slug: m.slug, league: m.league, run: m.run, err: String(e.message).slice(0, 80) }); }
  };
  await Promise.all(Array.from({ length: Number(args.concurrency) || 5 }, async () => { while (queue.length) await one(queue.shift()); }));
  const json = JSON.stringify(out);
  if (typeof args.out === 'string') writeFileSync(args.out, json); else process.stdout.write(`${json}\n`);
  process.stderr.write(`runFeatures: ${out.length} rânduri, ${out.filter((x) => x.err).length} cu eroare\n`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { process.stderr.write(`${e.message}\n`); process.exit(1); });
