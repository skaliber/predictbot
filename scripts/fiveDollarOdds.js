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
import { createClient, apiKey, BudgetExhausted } from '../src/lib/fiveDollar.js';
import { shortlist, windowsFor, pairFixtures, marketFromOdds } from '../src/bot/fiveDollarCheck.js';

const args = Object.fromEntries(process.argv.slice(2).filter((s) => s.startsWith('--'))
  .map((s) => { const [k, v] = s.slice(2).split('='); return [k, v ?? true]; }));
if (!args.report || !args.out) {
  process.stderr.write('Folosire: node scripts/fiveDollarOdds.js --report=<betslips.json> --out=<fișier.json> [--max=8] [--max-calls=20] [--reserve=10]\n');
  process.exit(2);
}
const key = apiKey();
if (!key) {
  process.stderr.write('Lipsește FIVE_DOLAR_APIKEY — pasul 5DollarFootballAPI se sare.\n');
  process.exit(3);
}

const report = JSON.parse(readFileSync(args.report, 'utf8'));
const items = shortlist(report, { max: Number(args.max ?? 8) });
// FIVE_DOLLAR_BASE_URL: doar pentru teste cu server local
const client = createClient({ key, baseUrl: process.env.FIVE_DOLLAR_BASE_URL || undefined, maxCalls: Number(args['max-calls'] ?? 20), reserve: Number(args.reserve ?? 10) });
const matches = {};
let stopped = null;

try {
  const fixtures = [];
  for (const [s, e] of windowsFor(items)) fixtures.push(...(await client.fixturesWindow(s, e)).fixtures);
  const pairs = pairFixtures(items, fixtures);
  for (const it of items) {
    const fx = pairs.get(it.slug);
    if (!fx) {
      matches[it.slug] = { found: false, reason: 'meciul nu apare în ligile acoperite de planul cheii (Free: top-5 europene) sau potrivirea e ambiguă' };
      continue;
    }
    if (stopped) { matches[it.slug] = { found: false, fixture_id: fx.id, reason: `buget oprit: ${stopped}` }; continue; }
    try {
      const market = marketFromOdds(await client.fixtureOdds(fx.id));
      matches[it.slug] = market
        ? { found: true, fixture_id: fx.id, league: fx.league, kickoff_utc: fx.kickoff_utc, teams: { home: fx.home, away: fx.away }, market }
        : { found: false, fixture_id: fx.id, reason: 'Bet365 n-are cote pe meciul ăsta' };
    } catch (err) {
      if (!(err instanceof BudgetExhausted)) throw err;
      stopped = err.message;
      matches[it.slug] = { found: false, fixture_id: fx.id, reason: `buget oprit: ${stopped}` };
    }
  }
} catch (err) {
  if (!(err instanceof BudgetExhausted)) throw err;
  stopped = err.message;
  for (const it of items) matches[it.slug] ??= { found: false, reason: `buget oprit: ${stopped}` };
}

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
