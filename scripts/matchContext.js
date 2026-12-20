#!/usr/bin/env node
/**
 * Cele 6 întrebări obligatorii pe fiecare meci (src/bot/matchContext.js), din fișiere.
 *   node scripts/matchContext.js --detail=.bets/tmp/detail.json --external=data/external/scores24-<data>.json
 *        [--teams=teams.json] [--fixtures=fixtures.json] [--slug=<slug>] [--json]
 * `--teams` = { slug: { home, away } } (teamEvolution); fără el, meciul dinainte și miza următoare rămân „necunoscut".
 */
import { readFileSync } from 'node:fs';
import { matchContext, contextMarkdown } from '../src/bot/matchContext.js';
import { leagueLabel, kickoffRo } from '../src/lib/matchInfo.js';

const args = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const [k, ...v] = a.slice(2).split('='); return [k, v.length ? v.join('=') : true]; }));
const read = (f) => (f && f !== true ? JSON.parse(readFileSync(f, 'utf8')) : null);
const detail = read(args.detail)?.matches ?? {};
const ext = read(args.external)?.matches ?? {};
const teams = read(args.teams) ?? {};
const fixtures = read(args.fixtures) ?? [];

const out = [];
for (const [slug, d] of Object.entries(detail)) {
  if (args.slug && args.slug !== slug) continue;
  if (!d?.match) continue;
  const ctx = matchContext({ match: d.match, kickoff: d.match.kickoff, fotmob: ext[slug]?.fotmob?.ok ? ext[slug].fotmob : null, teams: teams[slug] ?? {}, table: d.granular_sheet?.table ?? null, fixtures, footystats: d.footystats ?? null });
  out.push({ slug, label: `${kickoffRo(d.match.kickoff)} | ${leagueLabel(d.match.league)} | ${d.match.home} – ${d.match.away}`, ...ctx });
}
if (args.json) console.log(JSON.stringify(out, null, 1));
else for (const x of out) console.log(contextMarkdown(x, x.label), '\n');
console.error(`${out.length} meciuri; complete: ${out.filter((x) => x.complete).length}`);
