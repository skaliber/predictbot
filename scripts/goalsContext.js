#!/usr/bin/env node
/**
 * Contextul pe goluri (src/bot/goalsContext.js) pentru pick-urile pe linii de goluri.
 *
 *   node scripts/goalsContext.js --detail=.bets/tmp/detail.json --shortlist=.bets/tmp/shortlist.out [--markdown]
 *   node scripts/goalsContext.js --detail=… --pick="slug|Under 4.5" --pick="slug2|Over 1.5"
 *
 * `--shortlist`: ieșirea `push-shortlist` (`{shortlist:[{slug,selection}], reserves:[…]}`) sau un raport de bilete.
 * Spune, pentru fiecare pick, ce susține și ce contrazice linia (forma pe teren, frecvența liniei, H2H, liga)
 * și cât de aplecată e lista spre linii extreme / Sub (`lineBias`).
 */
import { readFileSync } from 'node:fs';
import { goalsContext, lineBias, tightestLines } from '../src/bot/goalsContext.js';
import { matchIndex, matchCells, byKickoff, mdCell } from '../src/lib/matchInfo.js';

const args = process.argv.slice(2);
const val = (k) => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const all = (k) => args.filter((a) => a.startsWith(`--${k}=`)).map((a) => a.slice(k.length + 3));
if (!val('detail')) { console.error('folosire: goalsContext.js --detail=<json> (--shortlist=<json> | --pick="slug|Under 4.5") [--markdown]'); process.exit(2); }

const detail = JSON.parse(readFileSync(val('detail'), 'utf8')).matches ?? {};
let picks = all('pick').map((p) => { const [slug, ...rest] = p.split('|'); return { slug, selection: rest.join('|') }; });
if (val('shortlist')) {
  const j = JSON.parse(readFileSync(val('shortlist'), 'utf8'));
  const rows = [...(j.shortlist ?? []), ...(j.reserves ?? []), ...(j.slips ?? []).flatMap((s) => s.legs ?? [])];
  picks = picks.concat(rows.filter((r) => r?.slug && r?.selection).map((r) => ({ slug: r.slug, selection: r.selection })));
}

const results = picks.map((p) => ({ ...p, ctx: goalsContext(p.selection, detail[p.slug]) })).filter((r) => r.ctx);
const bias = lineBias(picks.map((p) => p.selection));
const out = { picks: results.map((r) => ({ slug: r.slug, selection: r.selection, verdict: r.ctx.verdict, extreme: r.ctx.extreme, supports: r.ctx.supports, against: r.ctx.against, sources: r.ctx.sources, tightest: tightestLines(detail[r.slug]) })), bias };

if (args.includes('--markdown')) {
  const index = matchIndex({ matches: detail });
  const tl = (r) => { const t = tightestLines(detail[r.slug]); return [t.under && `${t.under.selection} (min ${t.under.min_pct}%)`, t.over && `${t.over.selection} (min ${t.over.min_pct}%)`].filter(Boolean).join(' · ') || '—'; };
  const lines = ['| Ora (RO) | Liga | Meci | Pick | Context | Cea mai strânsă linie susținută | Pro | Contra |', '|---|---|---|---|---|---|---|---|'];
  for (const r of [...results].sort(byKickoff(index))) {
    const c = matchCells(r.slug, index);
    lines.push(`| ${c.when} | ${mdCell(c.league)} | ${mdCell(c.name)} | ${r.selection}${r.ctx.extreme ? ' (linie extremă)' : ''} | ${r.ctx.verdict} | ${tl(r)} | ${mdCell(r.ctx.supports.join('; ') || '—')} | ${mdCell(r.ctx.against.join('; ') || '—')} |`);
  }
  if (bias.biased) lines.push('', `⚠️ Lista e aplecată spre linii sigure: ${bias.under_share}% Sub, ${bias.extreme_share}% linii extreme. Alegerea o face pragul de șansă, nu contextul: verifică fiecare pick pe forma actuală, istoric și ligă.`);
  console.log(lines.join('\n'));
} else console.log(JSON.stringify(out, null, 2));
