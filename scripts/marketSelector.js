#!/usr/bin/env node
/**
 * Selectorul multi-piață peste un raport /bets rulat cu `--markets=all`,
 * reluat cu tot ce s-a adunat după motor: fișa completă (matchDetail, inclusiv
 * rezerva scores24), cotele Bet365 (5DollarFootballAPI), cotele și rotația de
 * pe scores24. Scrie `picks-<data>.json` pentru panel (Pasul 3d) — pick-urile
 * vin din selector, nu alese de mână.
 *
 *   node scripts/marketSelector.js --report=<betslips.json> --date=YYYY-MM-DD
 *     [--detail=<matchDetail.json>[,b.json]] [--external=<scores24.json>] [--fivedollar=<5dollar.json>]
 *     [--odds=<odds-<data>.json>] [--rotated=slug:home,slug2:away] [--dir=data/external] [--write] [--markdown]
 *
 * Cotele citite la casă se iau din --odds; fără el, din <dir>/odds-<data>.json dacă există.
 *
 * Fără --write doar afișează (JSON pe stdout, sau markdown). Cu --write scrie
 * <dir>/picks-<data>.json (și <dir>/selector-<data>.json, rezultatul complet).
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import path from 'node:path';
import { selectorInput, selectMarkets, picksFromSelection } from '../src/bot/marketSelector.js';
import { compactSelection } from '../src/bot/betslips.js';
import { classifyExternalPick, rotationOf, wrongDate } from '../src/bot/externalCheck.js';
import { withLab } from '../src/lib/labStore.js';
import { loadAllowlist } from '../src/bot/marketValidation.js';
import { marketSelectionMarkdown } from '../src/bot/marketReport.js';

const args = Object.fromEntries(process.argv.slice(2).filter((s) => s.startsWith('--'))
  .map((s) => { const t = s.slice(2); const i = t.indexOf('='); return i < 0 ? [t, true] : [t.slice(0, i), t.slice(i + 1)]; }));
const usage = 'Folosire: node scripts/marketSelector.js --report=<betslips.json> --date=YYYY-MM-DD [--detail=a.json[,b.json]] [--external=<scores24.json>] [--fivedollar=<5dollar.json>] [--odds=<odds.json>] [--footystats=<footystats.json>] [--rotated=slug:home] [--dir=data/external] [--write] [--markdown]\n';
if (typeof args.report !== 'string' || typeof args.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(args.date)) {
  process.stderr.write(usage);
  process.exit(2);
}
const readJson = (f, what) => {
  try { return JSON.parse(readFileSync(f, 'utf8')); } catch (err) {
    process.stderr.write(`nu pot citi ${what} (${f}): ${err.message}\n`);
    process.exit(1);
  }
};
const report = readJson(args.report, '--report');
const all = [...(report.candidates ?? []), ...(report.excluded ?? [])];
if (!all.some((c) => c.selector_input)) {
  process.stderr.write('raportul n-are selector_input — rulează betslips cu --markets=all\n');
  process.exit(2);
}
const detail = {};
for (const f of typeof args.detail === 'string' ? args.detail.split(',').filter(Boolean) : []) Object.assign(detail, withLab(readJson(f, '--detail').matches, f));
const ext = typeof args.external === 'string' ? readJson(args.external, '--external').matches ?? {} : {};
const fdAll = typeof args.fivedollar === 'string' ? readJson(args.fivedollar, '--fivedollar').matches ?? {} : {};
const oddsPath = typeof args.odds === 'string' ? args.odds
  : path.join(typeof args.dir === 'string' ? args.dir : 'data/external', `odds-${args.date}.json`);
const bookAll = typeof args.odds === 'string' || existsSync(oddsPath) ? readJson(oddsPath, '--odds') : {};
if (Object.keys(bookAll).length) process.stderr.write(`marketSelector: cote de casă din ${oddsPath} (${Object.keys(bookAll).length} meciuri)\n`);
// FootyStats (spec 004): blocul pre-meci (fără cote) și ofertele reale, din fișierul scris de scripts/footystats.js.
const fsPath = typeof args.footystats === 'string' ? args.footystats
  : path.join(typeof args.dir === 'string' ? args.dir : 'data/external', `footystats-${args.date}.json`);
const fsAll = typeof args.footystats === 'string' || existsSync(fsPath) ? readJson(fsPath, '--footystats').matches ?? {} : {};
if (Object.keys(fsAll).length) process.stderr.write(`marketSelector: FootyStats din ${fsPath} (${Object.keys(fsAll).length} meciuri)\n`);
const manualRot = new Map();
for (const part of typeof args.rotated === 'string' ? args.rotated.split(',').filter(Boolean) : []) {
  const [slug, side] = part.split(':');
  if (side !== 'home' && side !== 'away') { process.stderr.write(`--rotated: „${part}" trebuie să fie slug:home sau slug:away\n`); process.exit(2); }
  manualRot.set(slug, [...(manualRot.get(slug) ?? []), side]);
}
const allowlist = loadAllowlist();

const results = [];
const notes = [];
for (const c of all) {
  if (!c.selector_input) { results.push(c.market_selection ?? { slug: c.slug, match: c.match, safe: null, value: null, value_unvalidated: null, summary: 'fără selecție: meci exclus înainte de analiză', decisions: [] }); continue; }
  const base = c.selector_input;
  const d = detail[c.slug];
  // Fișa din matchDetail (cu rezerva scores24) are prioritate față de cea din motor.
  const input = d && !d.error ? selectorInput({
    slug: c.slug, match: base.match,
    dc: base.dc ? { lambda_home: base.dc.lambda_home, lambda_away: base.dc.lambda_away, rho: base.dc.rho, data_sufficiency: { homeIsFallback: base.dc.fallback?.home, awayIsFallback: base.dc.fallback?.away } } : null,
    own: d.splits ?? base.own,
    sheet: d.granular_sheet ? { source: d.granular_sheet.source, goals_usable: Boolean(d.goals_usable ?? ['predictcamp', 'scores24'].includes(d.granular_source)), markets: d.granular_sheet.markets } : base.sheet,
    cornersInput: d.corners_input ?? base.corners,
    market1x2: base.market1x2, form: base.form, singleSource: base.single_source, crossLeague: base.cross_league,
    routes: d.routes ?? null, lab: d.lab_full ?? null, // cu fișă, ea decide: după `--no-lab` nu revine blocul motorului
  }) : { ...base };
  // Blocul FootyStats: din fișă (matchDetail --footystats=) sau direct din fișierul FootyStats; cotele doar din fișier.
  const fsEntry = fsAll[c.slug] ?? null;
  const fsBlock = d?.footystats && d.footystats.available !== false ? d.footystats : (fsEntry?.ok ? fsEntry.block : null);
  if (fsBlock) input.footystats = fsBlock;
  // Ca în crossCheck: o pagină scores24 negăsită sau de altă dată (tur/retur, amânat)
  // nu aduce nici cote, nici rotație.
  const raw = ext[c.slug] ?? null;
  const other = raw?.found ? wrongDate(raw, c.match?.kickoff) : null;
  if (other) notes.push(`${c.slug}: pagina scores24 e din ${other}, nu din ziua meciului — ignorată`);
  const e = raw?.found && !other ? raw : null;
  const names = { home: [c.match?.home, e?.teams?.home].filter(Boolean), away: [c.match?.away, e?.teams?.away].filter(Boolean) };
  // Doar pick-urile scores24 cu cotă: ele aduc prețul; textul fără cotă nu ajută la valoare.
  const s24 = e ? [
    ...(e.editor_pick?.raw ? [{ raw: e.editor_pick.raw, odds: e.editor_pick.odds, side: e.editor_pick.side }] : []),
    ...(e.picks ?? []),
  ].filter((p) => Number(p?.odds) > 1).map((p) => ({ selection: classifyExternalPick(p.raw, names, { side: p.side }).selection, odds: Number(p.odds), raw: p.raw }))
    .filter((p) => p.selection && !p.selection.includes(' & ')) : [];
  const rotated = [...new Set([...(manualRot.get(c.slug) ?? []), ...['home', 'away'].filter((t) => rotationOf(e, t)?.heavy)])];
  if (rotated.length) notes.push(`${c.slug}: rotație masivă pe ${rotated.join(', ')} — fără piețe de rezultat pe ea`);
  const fd = fdAll[c.slug]?.found ? fdAll[c.slug].market : (e?.fivedollar?.found ? e.fivedollar.market : null);
  results.push(compactSelection(selectMarkets(input, { fd, scores24Picks: s24, rotated, allowlist, bookmakerOdds: bookAll[c.slug]?.odds ?? null, footystatsOffers: fsEntry?.offers ?? [] })));
}

const picks = picksFromSelection(results.filter((r) => r && (r.safe || r.safe_result || r.value || r.value_unvalidated)));
const out = { date: args.date, generated_at: new Date().toISOString(), notes, matches: results, picks };
if (args.write) {
  const dir = typeof args.dir === 'string' ? args.dir : 'data/external';
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  // Scriere atomică: reviewPanel citește doar .json.
  const write = (name, data) => {
    const f = path.join(dir, name);
    writeFileSync(`${f}.tmp`, `${JSON.stringify(data, null, 2)}\n`);
    renameSync(`${f}.tmp`, f);
    return f;
  };
  const pf = write(`picks-${args.date}.json`, picks);
  write(`selector-${args.date}.json`, out);
  process.stderr.write(`marketSelector: ${picks.length} pick-uri scrise în ${pf}\n`);
}
process.stdout.write(args.markdown ? `${marketSelectionMarkdown(out)}\n${notes.length ? `\n${notes.map((n) => `- ${n}`).join('\n')}\n` : ''}` : `${JSON.stringify(out, null, 2)}\n`);
