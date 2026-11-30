#!/usr/bin/env node
/**
 * Cântărește raportul /bets cu a doua opinie de pe scores24.live.
 * Pick-urile rămân ale noastre — scores24 doar adaugă argumente pro/contra,
 * absențe și mișcarea cotei, cu efect prudent pe ordinea sitei și pe miză.
 *
 *   node scripts/betslips.js --hours=48 --top=6 > /tmp/report.json
 *   node scripts/crossCheck.js --report=/tmp/report.json --external=data/external/scores24-2026-11-30.json [--top=4] [--markdown]
 */
import { readFileSync } from 'node:fs';
import { crossCheck } from '../src/bot/externalCheck.js';

const args = Object.fromEntries(process.argv.slice(2).filter((s) => s.startsWith('--'))
  .map((s) => { const [k, v] = s.slice(2).split('='); return [k, v ?? true]; }));
if (!args.report || !args.external) {
  process.stderr.write('Folosire: node scripts/crossCheck.js --report=<betslips.json> --external=<scores24.json> [--top=4] [--markdown]\n');
  process.exit(2);
}

const report = JSON.parse(readFileSync(args.report, 'utf8'));
const external = JSON.parse(readFileSync(args.external, 'utf8'));
const res = crossCheck(report, external, { top: Number(args.top ?? 4) });

function markdown() {
  const name = new Map((report.sieve?.play ?? []).map((p) => [p.slug, `${p.match.home} – ${p.match.away}`]));
  const L = ['## A doua opinie — scores24', ''];
  L.push('| Meci | Pick-ul nostru | Verdict | Pentru | Împotrivă |');
  L.push('|---|---|---|---|---|');
  for (const p of report.sieve?.play ?? []) {
    const w = res.weighed[p.slug];
    L.push(`| ${name.get(p.slug)} | **${p.pick}** | ${w.verdict} | ${w.pro.join('; ') || '—'} | ${w.contra.join('; ') || '—'} |`);
  }
  L.push('');
  const b = res.sieve_balanced;
  if (b.moved_down.length) {
    L.push('**Sita recântărită** (aceleași pick-uri; cele cu prudență coboară):');
    b.play.forEach((p, i) => L.push(`${i + 1}. ${name.get(p.slug) ?? p.slug} — **${p.pick}** ${(p.prob * 100).toFixed(0)}%${p.caution ? ' ⚠️' : ''}`));
    const parts = [];
    if (b.slip2) parts.push(`primele 2: **${(b.slip2 * 100).toFixed(0)}%**`);
    if (b.slip3) parts.push(`primele 3: **${(b.slip3 * 100).toFixed(0)}%**`);
    if (parts.length) L.push('', parts.join(' · '));
  } else L.push('_Nicio contestare serioasă — ordinea sitei rămâne._');
  const changed = res.stakes.filter((s) => s.suggested_stake_ron !== s.stake_ron);
  if (changed.length) {
    L.push('', '**Miză:**');
    for (const s of changed) L.push(`- Tabel ${s.id}: ${s.stake_ron} → **${s.suggested_stake_ron} RON** (prudență pe ${s.reasons.join(', ')})`);
  }
  const warn = Object.entries(res.weighed).flatMap(([, w]) => w.flags.filter((f) => f.severity === 'downgrade').map((f) => `- ${f.message}`));
  if (warn.length) L.push('', '**De cântărit:**', ...[...new Set(warn)]);
  L.push('', '_scores24 nu e validat pe istoricul nostru: acordul lor nu urcă niciun pick, doar dezacordul cere prudență._');
  return L.join('\n');
}

process.stdout.write(args.markdown ? `${markdown()}\n` : `${JSON.stringify(res, null, 2)}\n`);
