#!/usr/bin/env node
/**
 * Cotele Bet365 din 5DollarFootballAPI, DOAR pe lista scurtă din /bets.
 * Planul Free are 60 de cereri pe oră, deci scriptul nu atinge tot slate-ul:
 *   1–3 cereri pentru lista meciurilor (ferestre de 24h) + 1 cerere per candidat.
 * Rulări repetate în aceeași oră vin din cache (data/cache/) și nu consumă buget.
 *
 *   NODE_USE_ENV_PROXY=1 node scripts/fiveDollarOdds.js --report=$TMP/report.json \
 *     --out=data/external/5dollar-2026-11-30.json [--max=8] [--max-calls=20] [--reserve=10]
 *
 * Ieșirea (JSON) se dă apoi lui crossCheck.js cu --fivedollar=<fișier>.
 * Log-urile merg pe stderr; stdout = doar rezumatul.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { createClient, apiKey } from '../src/lib/fiveDollar.js';
import { shortlist, collectFiveDollar } from '../src/bot/fiveDollarCheck.js';

const args = Object.fromEntries(process.argv.slice(2).filter((s) => s.startsWith('--'))
  .map((s) => { const [k, v] = s.slice(2).split('='); return [k, v ?? true]; }));
if (!args.report || !args.out) {
  process.stderr.write('Folosire: node scripts/fiveDollarOdds.js --report=<betslips.json> --out=<fișier.json> [--slugs=a,b] [--max=8] [--max-calls=20] [--reserve=10]\n');
  process.exit(2);
}
const key = apiKey();
if (!key) {
  process.stderr.write('Lipsește FIVE_DOLLAR_APIKEY — pasul 5DollarFootballAPI se sare.\n');
  process.exit(3);
}

const report = JSON.parse(readFileSync(args.report, 'utf8'));
const items = shortlist(report, { max: args.max ? Number(args.max) : undefined, slugs: typeof args.slugs === 'string' ? args.slugs.split(',').filter(Boolean) : null });
// FIVE_DOLLAR_BASE_URL: doar pentru teste cu server local
const client = createClient({ key, baseUrl: process.env.FIVE_DOLLAR_BASE_URL || undefined, maxCalls: Number(args['max-calls'] ?? 20), reserve: Number(args.reserve ?? 10) });
// Bugetul oprit la a doua fereastră nu mai șterge perechile din prima (vezi collectFiveDollar).
const { matches, stopped } = await collectFiveDollar(items, client);

const out = {
  source: '5dollarfootballapi',
  fetched_at: new Date().toISOString(),
  budget: { calls: client.state.calls, cache_hits: client.state.cacheHits, remaining: client.state.remaining, limit: client.state.limit, stopped },
  shortlist: items.map((i) => i.slug),
  matches,
};
mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
writeFileSync(args.out, `${JSON.stringify(out, null, 2)}\n`);
const found = Object.values(matches).filter((m) => m.found).length;
process.stdout.write(`5DollarFootballAPI: ${found}/${items.length} candidați cu cote Bet365 · ${client.state.calls} cereri` +
  ` (${client.state.cacheHits} din cache) · rămase în fereastră: ${client.state.remaining ?? '?'}${stopped ? ` · oprit: ${stopped}` : ''}\n`);
