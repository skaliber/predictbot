#!/usr/bin/env node
/**
 * Cântărește raportul /bets cu a doua opinie de pe scores24.live.
 * Pick-urile rămân ale noastre — scores24 doar adaugă argumente pro/contra,
 * absențe și mișcarea cotei, cu efect prudent pe ordinea sitei și pe miză.
 *
 *   node scripts/betslips.js --hours=48 --top=6 > /tmp/report.json
 *   node scripts/crossCheck.js --report=/tmp/report.json --external=data/external/scores24-2026-11-30.json \
 *     [--fivedollar=data/external/5dollar-2026-11-30.json] [--playerelo=data/external/playerelo-2026-11-30.json] [--top=4] [--markdown]
 * Cel puțin una dintre --external, --fivedollar și --playerelo.
 */
import { readFileSync } from 'node:fs';
import { crossCheck } from '../src/bot/externalCheck.js';
import { decisionsMarkdown } from '../src/bot/decisions.js';
import { mergeFiveDollar } from '../src/bot/fiveDollarCheck.js';
import { mergePlayerElo } from '../src/bot/playerEloCheck.js';
import { kickoffRo, leagueLabel, mdCell, slugName } from '../src/lib/matchInfo.js';

const args = Object.fromEntries(process.argv.slice(2).filter((s) => s.startsWith('--'))
  .map((s) => { const [k, v] = s.slice(2).split('='); return [k, v ?? true]; }));
if (!args.report || (!args.external && !args.fivedollar && !args.playerelo)) {
  process.stderr.write('Folosire: node scripts/crossCheck.js --report=<betslips.json> [--external=<scores24.json>] [--fivedollar=<5dollar.json>] [--playerelo=<playerelo.json>] [--top=4] [--markdown]\n');
  process.exit(2);
}

// Un fișier lipsă sau stricat: o linie clară și cod 1, nu un stack trace.
const readJson = (f, what) => {
  try { return JSON.parse(readFileSync(f, 'utf8')); } catch (err) {
    console.error(`nu pot citi ${what} (${f}): ${err.message}`);
    process.exit(1);
  }
};
const report = readJson(args.report, '--report');
const scores24 = args.external ? readJson(args.external, '--external') : { source: 'scores24', matches: {} };
const withFd = args.fivedollar ? mergeFiveDollar(scores24, readJson(args.fivedollar, '--fivedollar')) : scores24;
const external = args.playerelo ? mergePlayerElo(withFd, readJson(args.playerelo, '--playerelo')) : withFd;
const res = crossCheck(report, external, { top: Number(args.top ?? 4) });

function markdown() {
  const nm0 = (slug, m) => (m?.home && m?.away ? `${m.home} – ${m.away}` : slugName(slug));
  const name = new Map((report.sieve?.play ?? []).map((p) => [p.slug, nm0(p.slug, p.match)]));
  const L = [`## A doua opinie — ${[args.external && 'scores24', args.fivedollar && 'Bet365 (5DollarFootballAPI)', args.playerelo && 'PlayerElo'].filter(Boolean).join(' + ')}`, ''];
  L.push('| Ora (RO) | Liga | Meci | Pick-ul nostru | Verdict | Pentru | Împotrivă |');
  L.push('|---|---|---|---|---|---|---|');
  const t = (p) => Date.parse(p.match?.kickoff ?? '') || Infinity;
  for (const p of [...(report.sieve?.play ?? [])].sort((a, b) => t(a) - t(b))) {
    const w = res.weighed[p.slug];
    // Fără scores24 / FotMob citite, verdictul nu poate fi „verificat": o spunem pe rând
    const verdict = w.verified ? w.verdict : `${w.verdict} — **neverificat** (presa / lotul n-au fost citite)`;
    L.push(`| ${kickoffRo(p.match?.kickoff)} | ${mdCell(leagueLabel(p.match?.league, { slug: p.slug }))} | ${mdCell(name.get(p.slug))} | **${p.pick}** | ${mdCell(verdict)} | ${mdCell(w.pro.join('; ') || '—')} | ${mdCell(w.contra.join('; ') || '—')} |`);
  }
  L.push('');
  const b = res.sieve_balanced;
  if (b.excluded?.length) {
    L.push('**Scoase din sită** (echipa joacă cu rezervele, fără 1X2 pe ea):');
    for (const slug of b.excluded) L.push(`- ${name.get(slug) ?? slugName(slug)}`);
    L.push('');
  }
  if (b.moved_down.length || b.excluded?.length || b.unverified?.length) {
    L.push('**Sita recântărită** (aceleași pick-uri; cele cu prudență coboară, cele neverificate rămân cu ele în ordinea pieței, cele excluse ies):');
    const unv = new Set(b.unverified ?? []);
    b.play.forEach((p, i) => L.push(`${i + 1}. ${name.get(p.slug) ?? slugName(p.slug)} — **${p.pick}** ${(p.prob * 100).toFixed(0)}%${p.caution ? ' ⚠️' : unv.has(p.slug) ? ' (neverificat)' : ''}`));
    const parts = [];
    if (b.slip2) parts.push(`primele 2: **${(b.slip2 * 100).toFixed(0)}%**`);
    if (b.slip3) parts.push(`primele 3: **${(b.slip3 * 100).toFixed(0)}%**`);
    if (parts.length) L.push('', parts.join(' · '));
  } else L.push('_Nicio contestare serioasă — ordinea sitei rămâne._');
  const changed = res.stakes.filter((s) => s.suggested_stake_ron !== s.stake_ron);
  if (changed.length) {
    L.push('', '**Miză:**');
    for (const s of changed) {
      L.push(s.do_not_play
        ? `- Tabel ${s.id}: **nu se joacă așa** — leg exclus: ${s.excluded_legs.join(', ')}`
        : `- Tabel ${s.id}: ${s.stake_ron} → **${s.suggested_stake_ron} RON** (prudență pe ${s.reasons.join(', ')})`);
    }
  }
  const warn = Object.entries(res.weighed).flatMap(([, w]) => w.flags.filter((f) => f.severity === 'downgrade' || f.severity === 'exclude').map((f) => `- ${f.message}`));
  if (warn.length) L.push('', '**De cântărit:**', ...[...new Set(warn)]);
  const bud = external.fivedollar_budget;
  if (bud) L.push('', `_Bet365 via 5DollarFootballAPI: ${bud.calls} cereri (${bud.cache_hits ?? 0} din cache), rămase în fereastra orară: ${bud.remaining ?? '?'}${bud.stopped ? ` — oprit: ${bud.stopped}` : ''}._`);
  const peb = external.playerelo_budget;
  if (peb) L.push('', `_PlayerElo: ${peb.calls} cereri (${peb.cache_hits ?? 0} din cache), buget azi ${peb.allowance_today ?? '?'}, cotă lunară rămasă: ${peb.usage?.remaining ?? '?'}${peb.stopped ? ` — oprit: ${peb.stopped}` : ''}._`);
  if (res.unverified.length) {
    const nm = new Map([...(report.candidates ?? []), ...(report.excluded ?? [])].map((c) => [c.slug, `${nm0(c.slug, c.match)}${c.match?.league ? ` (${leagueLabel(c.match.league)})` : ''}`]));
    L.push('', `**⚠️ NEVERIFICATE (${res.unverified.length} din ${res.verify_list.length} de pe lista obligatorie)** — deschide-le în browser înainte de răspuns:`);
    for (const slug of res.unverified) L.push(`- ${nm.get(slug) ?? slugName(slug)}${res.unverified_reasons?.[slug] ? ` — ${res.unverified_reasons[slug]}` : ''}`);
  } else if (res.verify_list.length) {
    L.push('', `_Toate cele ${res.verify_list.length} meciuri de pe lista obligatorie au fost citite (scores24 și/sau FotMob)._`);
  }
  L.push('', decisionsMarkdown(res.decisions));
  L.push('', '_Sursele externe nu sunt validate pe istoricul nostru: acordul lor nu urcă niciun pick, doar dezacordul cere prudență._');
  return L.join('\n');
}

process.stdout.write(args.markdown ? `${markdown()}\n` : `${JSON.stringify(res, null, 2)}\n`);
