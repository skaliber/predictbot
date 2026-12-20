#!/usr/bin/env node
/**
 * FootyStats prin PredictCamp (spec 004): xG, PPG, potențiale, formă pre-meci, cote reale pe case și lotul
 * estimativ (XI-ul din ultimul meci al fiecărei echipe), pe meciurile rulării.
 *
 *   node scripts/withSecrets.js node scripts/footystats.js --slugs=a,b --out=data/external/footystats-<data>.json
 *   node scripts/withSecrets.js node scripts/footystats.js --report=r.json --out=… [--fresh] [--max-calls=250] [--dry-run]
 *
 * Fișierul are `matches[slug] = { ok, block, offers, reference, errors }`:
 *   `block`     → fără cote; merge în fișa meciului (consiliu, validatori, votanți orbi, SubQ) prin `matchDetail --footystats=`;
 *   `offers`    → cote reale pe case; merg doar la pasul `odds` și în matrice (`push-odds --footystats=`);
 *   `reference` → media caselor, doar de afișat.
 * `--fresh` ignoră cache-ul de 30 min (rerularea unei zile). `--dry-run`: o cerere de verificare a scope-ului, nimic scris.
 * Log-urile merg pe stderr; stdout = doar rezumatul.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { getMatchData, getMatchOdds, getTeamStats } from '../src/dataFetcher.js';
import { cached } from '../src/lib/cache.js';
import { collectFootystats } from '../src/bot/footystatsCollect.js';
import { adminScopeMissing } from '../src/bot/footystats.js';

const args = Object.fromEntries(process.argv.slice(2).filter((s) => s.startsWith('--')).map((s) => { const t = s.slice(2); const i = t.indexOf('='); return i < 0 ? [t, true] : [t.slice(0, i), t.slice(i + 1)]; }));
const usage = 'Folosire: node scripts/footystats.js (--slugs=a,b | --report=<betslips.json>) --out=<fișier.json> [--fresh] [--max-calls=250] [--dry-run]\n(~6 cereri pe meci: la peste ~40 de meciuri ridică --max-calls; meciurile rămase iau motivul „max-calls", exit 1)\n';
let slugs = typeof args.slugs === 'string' ? args.slugs.split(',').filter(Boolean) : null;
if (!slugs && typeof args.report === 'string') {
  const r = JSON.parse(readFileSync(args.report, 'utf8'));
  slugs = [...(r.candidates ?? []), ...(r.excluded ?? [])].map((c) => c.slug);
}
if (!slugs?.length || (!args.out && !args['dry-run'])) { process.stderr.write(usage); process.exit(2); }

const TTL = args.fresh ? 1 : 30 * 60 * 1000; // --fresh: cache-ul se rescrie
const memo = (kind, fn) => (arg) => cached(['footystats', kind, arg], async () => (await fn(arg)) ?? { __null: true }, { ttlMs: TTL }).then((v) => (v?.__null ? null : v));
const client = {
  getMatchData: memo('data', getMatchData),
  getMatchOdds: memo('odds', getMatchOdds),
  getTeamStats: memo('stats5', (team) => getTeamStats(team, 'last5')),
};

if (args['dry-run']) {
  const d = await getMatchData(slugs[0]);
  process.stdout.write(`dry-run ${slugs[0]}: ${d ? (adminScopeMissing(d) ? 'FĂRĂ scope admin (provider_fields: admin_scope_only)' : 'scope admin, xG/formă/cote disponibile') : '404'}\n`);
  process.exit(d && !adminScopeMissing(d) ? 0 : 1);
}

const out = await collectFootystats(slugs, client, {
  maxCalls: Number(args['max-calls'] ?? 250),
  onProgress: (i, n, s) => process.stderr.write(`footystats: ${i}/${n} ${s}\n`),
});
const file = { source: 'footystats', fetched_at: out.now, calls: out.calls, stopped: out.stopped, matches: out.matches };
mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
writeFileSync(args.out, `${JSON.stringify(file, null, 2)}\n`);
const all = Object.values(out.matches);
const ok = all.filter((m) => m.ok).length;
const lineups = all.reduce((n, m) => n + ['home', 'away'].filter((s) => m.block?.estimated_lineup?.[s]).length, 0);
process.stdout.write(`FootyStats: ${ok}/${all.length} meciuri cu date pre-meci · ${all.reduce((n, m) => n + (m.offers?.length ?? 0), 0)} cote reale · ${lineups} loturi estimative · ${out.calls} cereri${out.stopped ? ` · oprit: ${out.stopped}` : ''}\n`);
for (const m of all.filter((x) => !x.ok)) process.stderr.write(`footystats: ${m.slug}: ${m.reason}\n`);
if (out.stopped) process.exitCode = 1;
