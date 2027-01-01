#!/usr/bin/env node
/**
 * Pipeline-ul /bets pe fiecare meci: etape + matricea completă de piețe,
 * câte un JSON per meci (src/bot/matchPipeline.js, src/bot/marketMatrix.js).
 *
 *   node scripts/matchPipeline.js --report=<betslips.json> --detail=<matchDetail.json> --date=YYYY-MM-DD \
 *     [--dir=data/external] [--out=data/pipeline] [--markdown] [--now=<ISO>]
 *
 * Citește din --dir, dacă există: scores24-<data>.json, 5dollar-<data>.json, footystats-<data>.json,
 * playerelo-<data>.json și odds-<data>.json (cotele citite la casă:
 * { "<slug>": { "source": "betano", "odds": { "Under 3.5": 1.56 } } } sau
 * { "<slug>": { "unavailable": "<motiv>" } }).
 *
 * Scrie <out>/<data>/<slug>.json și <out>/<data>/index.json. Pick-urile le scrie
 * selectorul (scripts/marketSelector.js); reviewPanel --pipeline compară
 * candidații de aici cu ele și cere motivul selectorului pentru fiecare lipsă.
 * Ieșire: 0 = complet, 3 = etape lipsă (lista e pe stderr și în index.json).
 */
import fs from 'node:fs';
import path from 'node:path';
import { withLab } from '../src/lib/labStore.js';
import { buildMatchRecord, pipelineGate, picksFromRecords, STAGES } from '../src/bot/matchPipeline.js';
import { botsFile } from '../src/bot/botTable.js';
import { matchIndex, matchCells, byKickoff, mdCell } from '../src/lib/matchInfo.js';

const args = Object.fromEntries(process.argv.slice(2).filter((s) => s.startsWith('--'))
  .map((s) => { const t = s.slice(2); const i = t.indexOf('='); return i < 0 ? [t, true] : [t.slice(0, i), t.slice(i + 1)]; }));
const date = args.date;
if (typeof args.report !== 'string' || typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
  process.stderr.write('Folosire: node scripts/matchPipeline.js --report=<betslips.json> --detail=<matchDetail.json> --date=YYYY-MM-DD [--dir=data/external] [--out=data/pipeline] [--markdown] [--now=<ISO>]\n');
  process.exit(2);
}
const dir = typeof args.dir === 'string' ? args.dir : 'data/external';
const outDir = path.join(typeof args.out === 'string' ? args.out : 'data/pipeline', date);
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const optional = (f) => (fs.existsSync(path.join(dir, f)) ? readJson(path.join(dir, f)) : null);

const report = readJson(args.report);
// --detail poate primi mai multe fișiere (ex. o rerulare cu --slugs): ultimul câștigă.
const detail = {};
const bots = {}; // spec 011: doar în fișierul meciului, matricea nu-i vede
for (const f of typeof args.detail === 'string' ? args.detail.split(',') : []) {
  Object.assign(detail, withLab(readJson(f).matches, f));
  try { if (fs.existsSync(botsFile(f))) Object.assign(bots, readJson(botsFile(f)).matches); } catch (err) { process.stderr.write(`boți: ${err.message}\n`); }
}
const s24 = optional(`scores24-${date}.json`)?.matches ?? {};
const fd = optional(`5dollar-${date}.json`)?.matches ?? {};
const pe = optional(`playerelo-${date}.json`)?.matches ?? {};
const manual = optional(`odds-${date}.json`) ?? {};
const fsAll = optional(`footystats-${date}.json`)?.matches ?? {};
const now = typeof args.now === 'string' ? Date.parse(args.now) : Date.now();

const all = [...(report.candidates ?? []), ...(report.excluded ?? [])];
const decisions = new Map((report.decisions ?? []).map((d) => [d.slug, d]));
// Toate meciurile: din raport, plus orice meci din fișă care n-ar fi în raport.
const slugs = [...new Set([...all.map((c) => c.slug), ...Object.keys(detail)])];

fs.mkdirSync(outDir, { recursive: true });
const records = slugs.map((slug) => {
  const rec = buildMatchRecord({
    slug,
    candidate: all.find((c) => c.slug === slug) ?? null,
    detail: detail[slug] ?? null,
    external: s24[slug] ?? null,
    fiveDollar: fd[slug] ?? null,
    playerElo: pe[slug] ?? null,
    manualOdds: manual[slug] ?? null,
    footystats: fsAll[slug] ?? null,
    decision: decisions.get(slug) ?? null,
    now,
  });
  fs.writeFileSync(path.join(outDir, `${slug}.json`), JSON.stringify({ generated_at: new Date().toISOString(), date, ...rec, ...(bots[slug] ? { bots: bots[slug] } : {}) }, null, 2));
  return rec;
});
const gate = pipelineGate(records);
const picks = picksFromRecords(records);
const index = {
  generated_at: new Date().toISOString(),
  date,
  gate,
  totals: records.reduce((t, r) => { for (const [k, v] of Object.entries(r.summary)) t[k] = (t[k] ?? 0) + v; return t; }, {}),
  matches: records.map((r) => ({ slug: r.slug, match: r.match, complete: r.complete, blocking: r.blocking, summary: r.summary,
    stages: Object.fromEntries(Object.entries(r.stages).map(([k, v]) => [k, v.status])) })),
  candidates: picks,
  no_odds_high: records.flatMap((r) => r.markets.filter((m) => m.verdict === 'fara_cota').map((m) => ({ slug: r.slug, selection: m.selection, prob: m.prob_eval, min_odds: m.min_odds }))),
};
fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(index, null, 2));

if (args.markdown) {
  const mark = { ok: '✅', partial: '◐', unavailable: '—', skipped: '·', missing: '❌' };
  // Fiecare tabel începe cu „Ora (RO) | Liga | Meci", cronologic, fără slug-uri.
  const idx = matchIndex(records);
  const cells = (slug, label) => { const c = matchCells(slug, idx, label); return `${c.when} | ${mdCell(c.league)} | ${mdCell(c.name)}`; };
  const sorted = (rows) => [...rows].sort(byKickoff(idx));
  const L = [`### Pipeline ${date}: ${records.length} meciuri, ${gate.complete ? 'toate etapele făcute' : `${gate.incomplete} incomplete`}`, '',
    `| Ora (RO) | Liga | Meci | ${STAGES.join(' | ')} | valoare | sigur | fără cotă | respins |`, `|---|---|---|${STAGES.map(() => '---').join('|')}|---|---|---|---|`];
  for (const r of sorted(records)) {
    L.push(`| ${cells(r.slug)} | ${STAGES.map((k) => mark[r.stages[k].status] ?? r.stages[k].status).join(' | ')} | ${r.summary.candidat_valoare} | ${r.summary.candidat_sigur} | ${r.summary.fara_cota} | ${r.summary.respins} |`);
  }
  L.push('', '`✅` făcut · `◐` parțial · `—` sursa n-are date (motiv în JSON) · `·` în afara listei scurte · `❌` lipsă, blochează panelul');
  if (picks.length) {
    L.push('', '### Candidați din matrice', '', '| Ora (RO) | Liga | Meci | Selecție | Tip | Cotă | Sursa cotei | Șansă prudentă | EV |', '|---|---|---|---|---|---|---|---|---|');
    for (const p of sorted(picks)) L.push(`| ${cells(p.slug, p.label)} | ${p.selection} | ${p.kind} | ${p.odds}${p.odds_estimated ? '*' : ''} | ${p.odds_source} | ${Math.round(p.prob * 1000) / 10}% | ${p.ev_pct}% |`);
    L.push('', '`*` cotă calculată din 1X2 — se verifică la casă.');
  }
  if (index.no_odds_high.length) {
    L.push('', '### Șansă ≥ 80%, fără cotă găsită', '', '| Ora (RO) | Liga | Meci | Selecție | Șansă prudentă | Cotă minimă pentru valoare |', '|---|---|---|---|---|---|');
    for (const x of sorted(index.no_odds_high)) L.push(`| ${cells(x.slug)} | ${x.selection} | ${Math.round(x.prob * 1000) / 10}% | ${x.min_odds} |`);
  }
  if (!gate.complete) {
    L.push('', '### Etape lipsă (blochează panelul)', '');
    for (const b of gate.blocking) L.push(`- ${matchCells(b.slug, idx).name} · **${b.stage}**: ${b.reason}`);
  }
  process.stdout.write(`${L.join('\n')}\n`);
}
process.stderr.write(`matchPipeline: ${records.length} meciuri, ${index.totals.evaluated ?? 0} piețe evaluate, ${picks.length} candidați, ${gate.incomplete} incomplete → ${outDir}\n`);
process.exit(gate.complete ? 0 : 3);
