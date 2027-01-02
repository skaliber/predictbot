#!/usr/bin/env node
/**
 * Consiliul de agenți (Pasul 3e din SKILL.md): pick-urile pornesc din date, cotele vin la final.
 *
 *   # 1. dosarul fără cote, pentru membrii consiliului
 *   node scripts/council.js --dossier --report=<betslips.json> --detail=<matchDetail.json>
 *     --external=data/external/scores24-<data>.json --date=YYYY-MM-DD --out=<dosar.json> [--no-teams]
 *   Cu rețea (implicit): evoluția fiecărei echipe (/teams/{slug}, /trends, /stats?period=last10),
 *   boții PredictCamp (/matches/{slug}/bots) și ML 1X2. Cache: <out>.cache.json.
 *
 *   # 2. după runda 2: împacă pozițiile finale și le adaugă în picks-<data>.json
 *   node scripts/council.js --merge --report=<betslips.json> --date=YYYY-MM-DD [--dir=data/external] [--write] [--markdown]
 *     [--exclude=slug:motiv,…] [--reserves=N] [--no-status-check]
 *   La --merge recitește statusul fiecărui meci (/matches/{slug}): anulat, amânat sau început → scos.
 *
 * Runda 1: <dir>/council-<data>-r1-c<N>.json; runda 2 (finală): <dir>/council-<data>-r2-c<N>.json,
 * fiecare { member: "c1", picks: [{ slug, selection, prob, argument }] }.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, renameSync } from 'node:fs';
import path from 'node:path';
import { councilDossier, mergeCouncil, councilPicks, mergePicks, teamSlug, teamSlugCandidates, teamEvolution, botsSummary, shortlistCouncil, SHORTLIST } from '../src/bot/council.js';
import { getTeam, getTeamTrends, getTeamStats, getBotPredictions, getMl1x2, getMatch } from '../src/dataFetcher.js';
import { statusExclusions } from '../src/bot/matchStatus.js';
import { kickoffRo, leagueLabel } from '../src/lib/matchInfo.js';
import { tiersForMatches, tierExtras, stepsOfRecord } from '../src/bot/dataTier.js';
import { marketsBody } from '../src/bot/betsPayloads.js';

const args = Object.fromEntries(process.argv.slice(2).filter((s) => s.startsWith('--'))
  .map((s) => { const t = s.slice(2); const i = t.indexOf('='); return i < 0 ? [t, true] : [t.slice(0, i), t.slice(i + 1)]; }));
const usage = 'Folosire: node scripts/council.js (--dossier --detail=… --out=… | --merge [--write] [--markdown]) --report=<betslips.json> --date=YYYY-MM-DD [--external=…] [--detail=<detail.json> --pipeline=<dir>, doar la --merge: ordonare pe clasa de date] [--dir=data/external]\n';
if (typeof args.report !== 'string' || typeof args.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(args.date) || (!args.dossier && !args.merge)) {
  process.stderr.write(usage); process.exit(2);
}
const readJson = (f, what) => {
  try { return JSON.parse(readFileSync(f, 'utf8')); } catch (err) { process.stderr.write(`nu pot citi ${what} (${f}): ${err.message}\n`); process.exit(1); }
};
const atomic = (f, data) => { writeFileSync(`${f}.tmp`, `${JSON.stringify(data, null, 2)}\n`); renameSync(`${f}.tmp`, f); };
const report = readJson(args.report, '--report');
const all = [...(report.candidates ?? []), ...(report.excluded ?? [])];
const dir = typeof args.dir === 'string' ? args.dir : 'data/external';

if (args.dossier) {
  if (typeof args.detail !== 'string' || typeof args.out !== 'string') { process.stderr.write(usage); process.exit(2); }
  const detail = {};
  for (const f of args.detail.split(',').filter(Boolean)) Object.assign(detail, readJson(f, '--detail').matches ?? {});
  const ext = typeof args.external === 'string' ? readJson(args.external, '--external').matches ?? {} : {};
  const out = {};
  const skipped = [];
  const cacheFile = `${args.out}.cache.json`;
  const cache = existsSync(cacheFile) ? readJson(cacheFile, 'cache') : {};
  const safe = async (key, fn) => {
    if (key in cache) return cache[key];
    try { cache[key] = await fn(); } catch (err) { cache[key] = null; process.stderr.write(`council: ${key}: ${err.message}\n`); }
    return cache[key];
  };
  const teamData = async (name) => {
    let slug = null; let team = null;
    for (const s of teamSlugCandidates(name)) { slug = s; if ((team = await safe(`team:${s}`, () => getTeam(s)))) break; }
    if (!team) return {};
    return { team, trends: await safe(`trends:${slug}`, () => getTeamTrends(slug)), stats: await safe(`stats:${slug}`, () => getTeamStats(slug, 'last10')) };
  };
  let done = 0;
  for (const c of all) {
    const e = ext[c.slug] ?? null;
    if (e?.postponed) { skipped.push(`${c.slug}: amânat`); continue; }
    let extra = {};
    if (!args['no-teams'] && c.match) {
      const [h, a] = [await teamData(c.match.home), await teamData(c.match.away)];
      extra = {
        teams: { home: teamEvolution(h, c.match.kickoff) ?? `fără fișă PredictCamp (/teams/${teamSlug(c.match.home)})`,
          away: teamEvolution(a, c.match.kickoff) ?? `fără fișă PredictCamp (/teams/${teamSlug(c.match.away)})` },
        bots: botsSummary(await safe(`bots:${c.slug}`, () => getBotPredictions(c.slug))),
        ml1x2: await safe(`ml:${c.slug}`, () => getMl1x2(c.slug)),
      };
      if (++done % 10 === 0) { atomic(cacheFile, cache); process.stderr.write(`council: ${done} meciuri\n`); }
    }
    const d = councilDossier(detail[c.slug], e, extra);
    if (!d) { skipped.push(`${c.slug}: lipsește din matchDetail`); continue; }
    out[c.slug] = d;
  }
  if (!args['no-teams']) atomic(cacheFile, cache);
  atomic(args.out, out);
  process.stderr.write(`council: dosar fără cote pentru ${Object.keys(out).length} meciuri în ${args.out}${skipped.length ? `; sărite: ${skipped.join('; ')}` : ''}\n`);
  process.exitCode = 0;
} else {

// --merge
const files = existsSync(dir) ? readdirSync(dir).filter((f) => new RegExp(`^council-${args.date}-r2-c\\d+\\.json$`).test(f)).sort() : [];
if (files.length < 3) {
  process.stderr.write(`council: runda 2 are ${files.length} membri în ${dir} (trebuie 3: council-${args.date}-r2-c1..c3.json)\n`);
  process.exit(3);
}
const rounds = files.map((f) => readJson(path.join(dir, f), f));
const merged = mergeCouncil(rounds);
const books = {};
const oddsFile = path.join(dir, `odds-${args.date}.json`);
if (existsSync(oddsFile)) for (const [slug, v] of Object.entries(readJson(oddsFile, 'odds'))) if (v?.odds) books[slug] = v.odds;
const market1x2 = {};
const names = {};
const info = {};
const models = {};
for (const c of all) {
  if (c.selector_input) models[c.slug] = c.selector_input;
  if (c.selector_input?.market1x2) market1x2[c.slug] = c.selector_input.market1x2;
  if (c.match) { names[c.slug] = `${c.match.home} – ${c.match.away}`; info[c.slug] = c.match; }
}
const picks = councilPicks(merged, { books, market1x2, names, models });
const out = { date: args.date, generated_at: new Date().toISOString(), members: rounds.map((r) => r.member), merged: picks };
// Lista scurtă: cel mult 6 merg la panel și în buildere (shortlistCouncil, testat).
const topN = args.top !== undefined ? Number(args.top) : SHORTLIST.top;
// --exclude=slug:motiv[,slug:motiv] — meci scos după validare (date greșite, dispută
// nerezolvabilă). Locul lui îl iau rezervele; motivul rămâne în shortlist-<data>.json.
const excludeArg = typeof args.exclude === 'string' ? args.exclude.split(',').filter(Boolean) : [];
const excludedBy = new Map(excludeArg.map((e) => { const i = e.indexOf(':'); return i > 0 ? [e.slice(0, i), e.slice(i + 1)] : [e, 'scos după validare']; }));
// Statusul de acum: slate-ul s-a citit dimineața (TIMED), dar un meci poate fi anulat sau
// amânat până la start (12 dec 2026: Corvinul – Botoșani CANCELLED, leg pe bilet).
// --no-status-check doar explicit (fără rețea).
if (!args['no-status-check']) {
  const want = [...new Set(picks.filter((p) => (p.council_support ?? 0) >= SHORTLIST.minSupport && !excludedBy.has(p.slug)).map((p) => p.slug))];
  const bySlug = new Map();
  for (const slug of want) {
    try { bySlug.set(slug, { status: (await getMatch(slug))?.status ?? null }); } catch (err) { bySlug.set(slug, { error: err.message }); }
  }
  for (const [slug, reason] of statusExclusions(want, bySlug)) excludedBy.set(slug, reason);
}
const slOpts = Number.isFinite(topN) && topN > 0 ? { top: topN } : {};
if (typeof args.detail === 'string') {
  // Fișa singură n-are FotMob, presă, cotă, Bet365: clasa ar ieși D și ar fi falsă. Fără --pipeline (rânduri + pași) nu ordonăm pe clasă.
  if (typeof args.pipeline !== 'string') process.stderr.write('council: --detail fără --pipeline: ordonarea pe clasa de date e omisă (doar șansa)\n');
  else {
    const det = {};
    for (const f of args.detail.split(',').filter(Boolean)) Object.assign(det, readJson(f, '--detail').matches ?? {});
    const extMatches = typeof args.external === 'string' ? readJson(args.external, '--external').matches ?? {} : {};
    const extras = {};
    for (const f of readdirSync(args.pipeline).filter((x) => x.endsWith('.json') && x !== 'index.json')) {
      const r = readJson(path.join(args.pipeline, f), '--pipeline');
      extras[r.slug] = tierExtras({ rows: marketsBody(r).rows, steps: stepsOfRecord(r), external: extMatches[r.slug] });
    }
    slOpts.tiers = tiersForMatches(det, undefined, extras);
  }
}
if (args.reserves !== undefined && Number.isInteger(Number(args.reserves)) && Number(args.reserves) >= 0) slOpts.reserves = Number(args.reserves);
const sl = shortlistCouncil(picks.filter((p) => !excludedBy.has(p.slug)), slOpts);
for (const [slug, reason] of excludedBy) sl.excluded.unshift({ slug, selection: '*', reason: `scos: ${reason}` });
out.shortlist = sl.shortlist; out.reserves = sl.reserves; out.excluded = sl.excluded;
if (args.write) {
  const pf = path.join(dir, `picks-${args.date}.json`);
  const existing = existsSync(pf) ? readJson(pf, 'picks') : [];
  const combined = mergePicks(existing, picks);
  atomic(path.join(dir, `council-${args.date}.json`), out);
  atomic(pf, combined);
  atomic(path.join(dir, `shortlist-${args.date}.json`), {
    date: args.date, rules: sl.rules,
    picks: sl.shortlist.map((p) => ({ slug: p.slug, selection: p.selection })),
    reserves: sl.reserves.map((p) => ({ slug: p.slug, selection: p.selection })),
    removed: [...excludedBy].map(([slug, reason]) => ({ slug, reason })),
  });
  process.stderr.write(`council: ${picks.length} pick-uri ale consiliului; picks-${args.date}.json are acum ${combined.length}\n`);
}
if (args.markdown) {
  const row = (p) => { const m = info[p.slug] ?? {}; return `| ${kickoffRo(m.kickoff)} | ${leagueLabel(m.league, { slug: p.slug })} | ${names[p.slug] ?? '—'} | ${p.selection} | ${Math.round(p.prob * 100)}% | ${p.council_support}/3 | ${p.odds > 1 ? `${p.odds} (${p.odds_source})` : 'fără cotă'} |`; };
  const byTime = (a, b) => String(info[a.slug]?.kickoff).localeCompare(String(info[b.slug]?.kickoff));
  const H = ['| Ora (RO) | Liga | Meci | Pick | Șansă | Consiliu | Cotă |', '|---|---|---|---|---|---|---|'];
  process.stdout.write(`### Lista scurtă (${sl.shortlist.length} din ${picks.length} candidați)\n\n${[...H, ...[...sl.shortlist].sort(byTime).map(row)].join('\n')}\n\n`);
  if (sl.reserves.length) process.stdout.write(`### Rezerve\n\n${[...H, ...[...sl.reserves].sort(byTime).map(row)].join('\n')}\n\n### Toți candidații consiliului\n\n`);
  const rows = [...picks].sort((a, b) => String(info[a.slug]?.kickoff).localeCompare(String(info[b.slug]?.kickoff)));
  const L = ['| Ora (RO) | Liga | Meci | Pick | Șansă | Consiliu | Cotă |', '|---|---|---|---|---|---|---|'];
  for (const p of rows) {
    const m = info[p.slug] ?? {};
    L.push(`| ${kickoffRo(m.kickoff)} | ${leagueLabel(m.league, { slug: p.slug })} | ${names[p.slug] ?? '—'} | ${p.selection} | ${Math.round(p.prob * 100)}% | ${p.council_support}/3 | ${p.odds > 1 ? `${p.odds} (${p.odds_source})` : 'fără cotă'} |`);
  }
  process.stdout.write(`${L.join('\n')}\n`);
} else if (!args.write) process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
}
