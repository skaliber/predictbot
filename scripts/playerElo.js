#!/usr/bin/env node
/**
 * PlayerElo DOAR pe lista scurtă din /bets. Cota e 500 de cereri pe lună, deci:
 *   - /v1/usage (gratuit) → bugetul zilei = rămase / zile rămase din lună (max --max-calls);
 *   - /v1/fixtures?date= pe zilele listei scurte (paginare oprită de îndată ce toți
 *     candidații zilei au fost găsiți);
 *   - /v1/fixtures/{id}/prediction doar unde contează: echipe deja anunțate
 *     (lineup-based) sau leguri pe goluri (scoruri exacte → Over/BTTS).
 * Cache pe disc: o rulare repetată în aceeași zi nu mai consumă cotă.
 *
 *   NODE_USE_ENV_PROXY=1 node scripts/playerElo.js --report=$TMP/report.json \
 *     --out=data/external/playerelo-2026-11-30.json [--max=8] [--max-calls=8] [--reserve=20] [--fresh]
 *
 * `--fresh` = reverificarea de la start − 55 min: ocolește cache-ul (fixtures 3h, predicții 30 min),
 * ca `lineup_available` și predicția lineup-based să fie cele de acum. Consumă din bugetul zilei.
 * Și fără `--fresh`, o predicție provizorie din cache e cerută din nou când fixture-ul spune deja
 * că echipele sunt anunțate.
 *
 * Ieșirea se dă lui crossCheck.js cu --playerelo=<fișier>.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { createClient, apiKey, BudgetExhausted } from '../src/lib/playerElo.js';
import { shortlist } from '../src/bot/fiveDollarCheck.js';
import { normFixture, normPrediction, pairPlayerElo } from '../src/bot/playerEloCheck.js';

const args = Object.fromEntries(process.argv.slice(2).filter((s) => s.startsWith('--'))
  .map((s) => { const [k, v] = s.slice(2).split('='); return [k, v ?? true]; }));
if (!args.report || !args.out) {
  process.stderr.write('Folosire: node scripts/playerElo.js --report=<betslips.json> --out=<fișier.json> [--slugs=a,b] [--max=8] [--max-calls=8] [--reserve=20]\n');
  process.exit(2);
}
const key = apiKey();
if (!key) { process.stderr.write('Lipsește PLAYERELO_API_KEY — pasul PlayerElo se sare.\n'); process.exit(3); }

const report = JSON.parse(readFileSync(args.report, 'utf8'));
const items = shortlist(report, { max: args.max ? Number(args.max) : undefined, slugs: typeof args.slugs === 'string' ? args.slugs.split(',').filter(Boolean) : null });
// PLAYERELO_BASE_URL: doar pentru teste cu server local
const client = createClient({ key, baseUrl: process.env.PLAYERELO_BASE_URL || undefined, maxCalls: Number(args['max-calls'] ?? 8), reserve: Number(args.reserve ?? 20), fresh: !!args.fresh });
const matches = {};
let stopped = null;
let formatWarning = null;
const isGoals = (s) => /^(Over|Under) |^BTTS /.test(s);

try {
  await client.usage();
  const byDate = new Map();
  for (const it of items) {
    const d = new Date(it.kickoff).toISOString().slice(0, 10);
    if (!byDate.has(d)) byDate.set(d, []);
    byDate.get(d).push(it);
  }
  const rows = [];
  for (const [date, its] of byDate) {
    const seen = [];
    for (let page = 0; page < Number(args['max-pages'] ?? 3); page++) {
      const got = await client.fixturesPage(date, page);
      seen.push(...got);
      const paired = pairPlayerElo(its, seen);
      if (paired.size === its.length || got.length < 100) break;
    }
    rows.push(...seen);
  }
  if (rows.length && !rows.map(normFixture).some((f) => f.home && f.away && f.date)) {
    formatWarning = { message: 'format necunoscut: niciun rând n-are echipe + dată recunoscute — actualizează normFixture', keys: Object.keys(rows[0] ?? {}), sample: rows[0] };
  }
  const pairs = pairPlayerElo(items, rows);
  for (const it of items) {
    const fx = pairs.get(it.slug);
    matches[it.slug] = fx
      ? { found: true, fixture_id: fx.id, teams: { home: fx.home, away: fx.away }, home_elo: fx.home_elo, away_elo: fx.away_elo,
          provisional: fx.provisional, lineup_available: fx.lineup_available }
      : { found: false, reason: formatWarning ? formatWarning.message : 'meciul nu apare în fixtures PlayerElo pe ziua lui (sau potrivire ambiguă)' };
  }
  // Predicția per meci: doar unde aduce ceva în plus, în ordinea listei scurte
  for (const it of items) {
    const m = matches[it.slug];
    if (!m.found || !(m.lineup_available || it.selections.some((s) => isGoals(s.selection)))) continue;
    try {
      // Echipele sunt anunțate → un răspuns provizoriu din cache nu e bun; se cere din nou.
      const accept = m.lineup_available ? (b) => normPrediction(b).lineup_based : null;
      m.lineup = normPrediction(await client.fixturePrediction(m.fixture_id, { accept }));
    } catch (err) {
      // 404 „prediction not found": PlayerElo n-are încă predicție pe meci — nu oprește restul listei
      if (err?.status === 404) { m.prediction_missing = err.message; continue; }
      if (!(err instanceof BudgetExhausted)) throw err;
      stopped = err.message;
      m.lineup_skipped = `buget: ${stopped}`;
      break;
    }
  }
} catch (err) {
  if (!(err instanceof BudgetExhausted)) throw err;
  stopped = err.message;
  for (const it of items) matches[it.slug] ??= { found: false, reason: `buget oprit: ${stopped}` };
}

const out = {
  source: 'playerelo',
  fetched_at: new Date().toISOString(),
  budget: { calls: client.state.calls, cache_hits: client.state.cacheHits, allowance_today: client.state.allowance, usage: client.state.usage, stopped },
  ...(formatWarning ? { format_warning: formatWarning } : {}),
  shortlist: items.map((i) => i.slug),
  matches,
};
mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
writeFileSync(args.out, `${JSON.stringify(out, null, 2)}\n`);
const found = Object.values(matches).filter((m) => m.found).length;
const u = client.state.usage;
process.stdout.write(`PlayerElo: ${found}/${items.length} candidați · ${client.state.calls} cereri (${client.state.cacheHits} din cache), buget azi ${client.state.allowance}` +
  ` · cotă lunară rămasă: ${u?.remaining ?? '?'}${u?.cap ? `/${u.cap}` : ''}${stopped ? ` · oprit: ${stopped}` : ''}${formatWarning ? ' · ATENȚIE: format necunoscut, vezi format_warning' : ''}\n`);
