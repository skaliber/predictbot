#!/usr/bin/env node
/**
 * Raportul zilei (spec 005, secțiunile 0–6 și 10) dintr-un fișier, fără rețea.
 *
 *   node scripts/dayReport.js --funnel=tests/fixtures/run-26-funnel.json [--features=<run-features.json>] --markdown [--out=data/reports/<data>/]
 *
 * `--funnel`   rularea (forma fixture-ului run-26-funnel.json: council_passed, shortlist_*, excluded, decisions, slips)
 * `--features` rânduri run-features pentru secțiunile 2–3 (profilul ligilor, meciurile pe clase)
 * `--out`      scrie report.md + cards.json (exportul integral); fără el doar tipărește
 * Nu înlocuiește `scripts/report.js` (leaderboardul de acuratețe) și nu cheamă serverul.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { dayReport, writeDayExport } from '../src/bot/dayReport.js';
import { funnel } from '../src/bot/funnel.js';
import { legCards } from '../src/bot/legCards.js';
import { slipOptions } from '../src/bot/slipOptions.js';
import { loadTierConfig, matchDataScore, leagueProfiles, hasSheet } from '../src/bot/dataTier.js';
import { combosSection, coverageSection, routesSection } from '../src/bot/dayReportExtra.js';
import { allowlistStatus } from '../src/bot/marketValidation.js';
import { loadRegistry, loadSnapshot } from '../src/lib/routeRegistry.js';
import { slugName } from '../src/lib/matchInfo.js';

export const USAGE = 'Utilizare: node scripts/dayReport.js --funnel=<fișier> [--features=<fișier>] [--date=YYYY-MM-DD] [--markdown] [--out=<dir>] [--routes-day=<routes-day.json>]';

export function run(argv) {
  const args = Object.fromEntries(argv.filter((a) => a.startsWith('--')).map((a) => { const i = a.indexOf('='); return i < 0 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)]; }));
  if (args.help) { process.stdout.write(`${USAGE}\n`); return 0; }
  if (typeof args.funnel !== 'string') { process.stderr.write(`Lipsește --funnel.\n${USAGE}\n`); return 2; }
  let fx;
  let rows = [];
  try {
    fx = JSON.parse(readFileSync(args.funnel, 'utf8'));
    if (typeof args.features === 'string') rows = JSON.parse(readFileSync(args.features, 'utf8')).filter((r) => !r.err && hasSheet(r));
  } catch (err) { process.stderr.write(`nu pot citi fișierul: ${err.message}\n`); return 1; }
  const date = typeof args.date === 'string' ? args.date : (fx.date ?? new Date().toISOString().slice(0, 10));
  let f;
  try { f = funnel(fx); } catch (err) { process.stderr.write(`${err.message}\n`); return 1; }
  const cfg = loadTierConfig();
  const index = new Map(rows.map((r) => [r.slug, { ...(slugName(r.slug).split(' – ').length === 2 ? { home: slugName(r.slug).split(' – ')[0], away: slugName(r.slug).split(' – ')[1] } : {}), league: r.league, kickoff: r.kickoff }]));
  for (const p of fx.council_passed ?? []) if (!index.has(p.slug)) { const [home, away] = slugName(p.slug).split(' – '); index.set(p.slug, { home, away, league: null, kickoff: null }); }
  const scored = rows.map((r) => ({ slug: r.slug, league: r.league, kickoff: r.kickoff, result: matchDataScore(r, cfg) }));
  // Fără rețea și fără matrice DC în fișier: combinațiile pe același meci rămân goale offline (se spune în secțiunea 7); `--routes-day` aduce starea zilei.
  let routesDay = null;
  if (typeof args['routes-day'] === 'string') { try { routesDay = JSON.parse(readFileSync(args['routes-day'], 'utf8')); } catch (err) { process.stderr.write(`nu pot citi --routes-day: ${err.message}\n`); return 1; } }
  const opts = slipOptions({ eligible: fx.council_passed ?? [], decisions: fx.decisions ?? [], published: fx.slips ?? [] });
  const cards = legCards({ legs: opts.legs, eligible: fx.council_passed ?? [], excluded: fx.excluded ?? [], shortlist: [...(fx.shortlist_main ?? []), ...(fx.shortlist_reserve ?? [])], decisions: fx.decisions ?? [] });
  const report = dayReport({ date, funnel: f, scored, profiles: rows.length ? leagueProfiles(rows, cfg) : null, cards, opts, index,
    extra: [combosSection(opts, index), coverageSection(rows, allowlistStatus()), routesSection(loadRegistry(), loadSnapshot(), { leagues: [...new Set(rows.map((r) => r.league).filter(Boolean))], routesDay })] });
  if (typeof args.out === 'string') { const files = writeDayExport(report, { dir: path.resolve(args.out), date }); process.stderr.write(`scris ${files.md} și ${files.cards}\n`); }
  if (args.markdown || typeof args.out !== 'string') process.stdout.write(`${report.markdown}\n`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = run(process.argv.slice(2));
