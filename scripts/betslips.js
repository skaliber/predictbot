#!/usr/bin/env node
import { readFileSync } from 'node:fs';
/**
 * Motorul pentru /bets: analizează slate-ul, aplică regulile de screening și
 * propune bilete. Ieșirea e JSON pe stdout (log-urile merg pe stderr).
 *
 *   node scripts/betslips.js --hours=48 [--hours-min=2] [--league=PL] [--legs=3] [--slips=2]
 *                            [--stake=50] [--min-tier=MODERATE] [--limit=500] [--markdown]
 *                            [--slugs=a,b]   doar meciurile astea, inclusiv cele pe care /matches nu le listează
 *   node scripts/betslips.js --from=<report.json> --markdown   (raport salvat, fără rulare)
 *
 * Raportul conține și `decisions` (un rând per meci, cu motivul) și `verify_list`
 * (meciurile care trebuie verificate complet înainte de răspuns — vezi src/bot/decisions.js).
 * `verify_list` include ÎNTOTDEAUNA sita, legurile și rezervele, chiar dacă motorul
 * le-a exclus (`verify_mandatory`). `slate.truncated` vine din paginarea /matches.
 */
import {
  analyseSlateReport, buildSlips, sieveSlate, STAKE, SLATE_LIMIT, truncationNotice, mandatoryVerifySlugs, mergeVerifyList,
} from '../src/bot/betslips.js';
import { decideAll, decisionSummary, decisionsMarkdown, verifyList } from '../src/bot/decisions.js';
import { picksFromSelection } from '../src/bot/marketSelector.js';
import { marketSelectionMarkdown } from '../src/bot/marketReport.js';
import { kickoffRo, leagueLabel, mdCell } from '../src/lib/matchInfo.js';

function parseArgs() {
  const a = { _: [] };
  for (const s of process.argv.slice(2)) {
    if (s.startsWith('--')) { const [k, v] = s.slice(2).split('='); a[k] = v === undefined ? true : v; }
    else a._.push(s);
  }
  return a;
}

const args = parseArgs();
if (args.help || args.h) {
  // Fără --help, scriptul ar porni o rulare reală pe tot slate-ul (15–20 min).
  process.stdout.write(`node scripts/betslips.js --hours=48 [--hours-min=2] [--league=PL] [--legs=3] [--slips=2]
  [--stake=50] [--min-tier=MODERATE] [--limit=500] [--top=6] [--markets=all] [--markdown]
  --slugs=a,b    doar meciurile astea (și cele pe care /matches nu le listează, citite pe slug)
  --markets=all  selectorul multi-piață pe fiecare meci (1X2, DC, DNB, AH, goluri, echipe, BTTS, cornere)
node scripts/betslips.js --from=<report.json> --markdown   (prezintă un raport salvat, fără rulare)
JSON pe stdout, log-uri și progres pe stderr. Vezi .claude/skills/bets/SKILL.md.\n`);
  process.exit(0);
}
// `--hours-min` fără valoare dă `true` (→ 1) și `--hours-min=` dă '' (→ 0):
// le tratăm ca invalide, nu ca o fereastră aleasă tacit.
const numArg = (v, dflt) => (v === undefined ? dflt : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
const hoursAhead = numArg(args.hours, 48);
const hoursMin = numArg(args['hours-min'], 2);
if (!Number.isFinite(hoursAhead) || !Number.isFinite(hoursMin) || hoursMin < 0 || hoursMin >= hoursAhead) {
  console.error(`fereastră invalidă: --hours=${args.hours ?? 48} și --hours-min=${args['hours-min'] ?? 2} trebuie să fie numere, cu 0 ≤ --hours-min < --hours`);
  process.exit(2);
}
const legsPerSlip = Number(args.legs ?? STAKE.legsPerSlip);
const maxSlips = Number(args.slips ?? STAKE.slips);
const stake = Number(args.stake ?? STAKE.perSlip);
const minTier = String(args['min-tier'] ?? 'MODERATE').toUpperCase();
if (args.markets !== undefined && args.markets !== 'all') {
  console.error(`--markets acceptă doar „all" (primit: ${args.markets})`);
  process.exit(2);
}
const allMarkets = args.markets === 'all';
const slugs = typeof args.slugs === 'string' ? args.slugs.split(',').map((x) => x.trim()).filter(Boolean) : null;
if (args.slugs !== undefined && !slugs?.length) {
  console.error('--slugs cere cel puțin un slug (ex. --slugs=a,b)');
  process.exit(2);
}

// Tabelele încep cu „Ora (RO) | Liga | Meci" (regula din SKILL.md, Pasul 4).
const cells = (m, slug = null) => `${kickoffRo(m?.kickoff)} | ${mdCell(leagueLabel(m?.league, { slug }))} | ${m?.home && m?.away ? mdCell(`${m.home} – ${m.away}`) : '—'}`;
const byTime = (get) => (a, b) => (Date.parse(get(a)?.kickoff ?? '') || Infinity) - (Date.parse(get(b)?.kickoff ?? '') || Infinity);

function sieveMarkdown(sv, total) {
  const L = [];
  L.push(`## Sita — ${sv.play.length} din ${total} meciuri`);
  L.push('');
  if (!sv.play.length) { L.push('> Niciun meci peste prag azi.'); return L.join('\n'); }
  // Ordinea e locul în sită (cel mai sigur sus): „primele 2 / 3" de mai jos depind de ea.
  L.push('| Ora (RO) | Liga | Meci | Loc | Pick | Șansă | Cotă corectă | Cota ta | Marja casei | Sursă | Notă |');
  L.push('|---|---|---|---|---|---|---|---|---|---|---|');
  // În raport, câmpurile sitei sunt aplatizate direct pe obiect.
  sv.play.forEach((s, i) => {
    const c = s;
    const k = { '1': 0, X: 1, '2': 2 }[s.pick];
    const mine = c.market_odds?.[k];
    // Cota corectă vine din ACELEAȘI cote, fără marjă — deci diferența e pur
    // marja casei pe acel rezultat, nu un semnal de valoare.
    const margin = mine ? ((s.fairOdds / mine - 1) * 100).toFixed(1) + '%' : '—';
    L.push(`| ${cells(c.match, c.slug)} | ${i + 1} | **${s.pick}** | ` +
      `${(s.prob * 100).toFixed(0)}% | ${s.fairOdds.toFixed(2)} | ${mine ? mine.toFixed(2) : '—'} | ${margin} | ${mdCell(s.source)} | ${mdCell(s.notes.join('; ') || '—')} |`);
  });
  L.push('');
  const parts = [];
  if (sv.slip2) parts.push(`primele 2 împreună: **${(sv.slip2 * 100).toFixed(0)}%**`);
  if (sv.slip3) parts.push(`primele 3 împreună: **${(sv.slip3 * 100).toFixed(0)}%**`);
  if (parts.length) L.push(`**Șanse pentru biletele de azi** — ${parts.join(' · ')}`);
  L.push('');
  const fromModel = sv.play.filter((c) => c.source === 'model').length;
  // Reperul a fost măsurat pe zile de weekend; după ziua meciurilor din sită (nu după ziua rulării)
  // spunem când majoritatea cad în timpul săptămânii (cupe, ligi mici).
  const days = sv.play.map((c) => c.match?.kickoff).filter(Boolean)
    .map((k) => new Date(k).toLocaleDateString('en-GB', { timeZone: 'Europe/Bucharest', weekday: 'short' }));
  const midweek = days.filter((d) => !['Sat', 'Sun'].includes(d)).length;
  const mostlyMidweek = days.length > 0 && midweek * 2 > days.length;
  L.push('_Reper istoric, măsurat pe zile de weekend cu favoriți puternici (~36 meciuri): top 4 ies 80.5%, ' +
    'bilet de 2 → 71%, bilet de 3 → 56%.' + (mostlyMidweek ? ` ${midweek} din ${days.length} meciuri din sită sunt în timpul săptămânii: reperul e doar orientativ.` : '') +
    ' Cifrele de mai sus sunt ale meciurilor de azi — contează ele._');
  if (fromModel) {
    L.push(`_${fromModel} din ${sv.play.length} pick-uri n-au cote: probabilitatea e doar din model, validat mai slab (77% vs 80.5%)._`);
  }
  L.push('_„Marja casei" = cât sub valoarea reală plătește casa pe acel rezultat. Nu e un semnal — e costul pariului._');
  if (sv.leave.length) {
    L.push('');
    L.push(`<details><summary>Lasă (${sv.leave.length})</summary>`);
    L.push('');
    for (const c of sv.leave.slice(0, 20)) L.push(`- ${kickoffRo(c.match?.kickoff)} · ${leagueLabel(c.match?.league, { slug: c.slug })} · ${c.match?.home && c.match?.away ? `${c.match.home} – ${c.match.away}` : '—'}: ${c.reason}`);
    if (sv.leave.length > 20) L.push(`- _… încă ${sv.leave.length - 20} (lista completă în JSON, \`sieve.leave\`)_`);
    L.push('</details>');
  }
  return L.join('\n');
}

function markdown(report) {
  const L = [];
  // Avertismentul de trunchiere sus, nu doar la final: sita e incompletă.
  if (report.slate.truncated) L.push(`> ⚠️ ${report.slate.truncated}`, '');
  L.push(sieveMarkdown(report.sieve, report.slate.analyzed));
  L.push('');
  L.push('---');
  L.push('');
  L.push(`## Bilete — fereastră ${report.window.hours_min}–${report.window.hours}h (${report.slate.analyzed} meciuri analizate)`);
  L.push('');
  if (!report.slips.length) {
    L.push(`> Niciun bilet. ${report.build.incomplete ?? 'Nu sunt candidați eligibili.'}`);
  }
  for (const s of report.slips) {
    L.push(`### Tabel ${s.id} — ${s.stake_ron} RON`);
    L.push('');
    L.push('| Ora (RO) | Liga | Meci | Pick | Cotă | Model | Edge | Tier | Susținere |');
    L.push('|---|---|---|---|---|---|---|---|---|');
    for (const l of [...s.legs].sort(byTime((x) => x.match))) {
      const p = l.pick;
      const cons = l.support.consensus;
      // Consensul e pe 1X2: lângă un pick pe goluri ar părea că susține golurile.
      const sup = !cons?.available ? '—'
        : p.market === '1x2' ? `${cons.models_for}/${cons.models_count} ${cons.signal}`
          : `1X2: ${cons.models_for}/${cons.models_count} (nu e pe piața aleasă)`;
      L.push(`| ${cells(l.match, l.slug)} | **${p.selection}** | ${p.odds?.toFixed(2) ?? '—'} | ${p.prob_pct}% | ${Number.isFinite(p.edge_pct) ? `${p.edge_pct > 0 ? '+' : ''}${p.edge_pct}pp` : '—'} | ${l.tier} | ${sup} |`);
    }
    L.push('');
    const parts = [`Probabilitate combinată: **${s.combined_prob_pct}%** — sursa: ${s.prob_source}`];
    if (s.value) parts.push(`valoare ${s.value.ev_pct > 0 ? '+' : ''}${s.value.ev_pct}% (${s.value.verdict})`);
    if (s.combined_odds) parts.push(`cotă combinată **${s.combined_odds}** → potențial **${s.potential_return_ron} RON**`);
    else parts.push('_cote indisponibile pentru toate legurile — returul nu poate fi calculat_');
    L.push(parts.join(' · '));
    L.push('');
    const warned = s.legs.flatMap((l) => l.flags.filter((f) => f.severity !== 'note').map((f) => `- **${l.match?.home && l.match?.away ? `${l.match.home}–${l.match.away}` : '—'}**: ${f.message}`));
    if (warned.length) { L.push('**Avertismente:**'); L.push(...warned); L.push(''); }
  }
  if (report.excluded.length) {
    L.push('### Excluse');
    L.push('');
    L.push('| Ora (RO) | Liga | Meci | Motiv |');
    L.push('|---|---|---|---|');
    for (const e of report.excluded.slice(0, 15).sort(byTime((x) => x.match))) {
      const why = e.flags.filter((f) => f.severity === 'exclude').map((f) => f.message).join(' ') || e.no_bet_reason || '—';
      L.push(`| ${cells(e.match, e.slug)} | ${mdCell(why)} |`);
    }
    if (report.excluded.length > 15) L.push('', `_… încă ${report.excluded.length - 15} excluse — motivul fiecăruia e în tabelul de decizii de mai jos._`);
    L.push('');
  }
  L.push(decisionsMarkdown(report.decisions));
  if (report.market_selection) L.push('', marketSelectionMarkdown(report.market_selection));
  return L.join('\n');
}

async function buildReport() {
  const { candidates, listing } = await analyseSlateReport({ hoursAhead, hoursMin, league: args.league, limit: Number(args.limit ?? SLATE_LIMIT), markets: allMarkets, slugs });
  const build = buildSlips(candidates, { legsPerSlip, maxSlips, stake, minTier });
  const sieve = sieveSlate(candidates, { top: Number(args.top ?? 4) });

  const report = {
    generated_at: new Date().toISOString(),
    window: { hours: hoursAhead, hours_min: hoursMin, league: args.league ?? null },
    slate: {
      total: candidates.length,
      analyzed: candidates.length,
      eligible: candidates.filter((c) => c.pick && !c.excluded).length,
      excluded: candidates.filter((c) => c.excluded).length,
      no_bet: candidates.filter((c) => !c.excluded && !c.pick).length,
      // Din paginarea /matches (înainte de filtrul pe ore): numărul de după filtru
      // nu poate spune dacă `limit` a lăsat meciuri necitite.
      truncated: truncationNotice(listing),
      listing,
    },
    stake_policy: { ...STAKE, per_slip_ron: stake, legs_per_slip: legsPerSlip, min_tier: minTier },
    sieve: {
      play: sieve.play.map((c) => ({ slug: c.slug, match: c.match, ...c.sieve, market_odds: c.market_odds })),
      leave: sieve.leave.map((c) => ({ slug: c.slug, match: c.match, reason: c.leaveReason })),
      slip2: sieve.slip2, slip3: sieve.slip3,
    },
    slips: build.slips,
    build: { incomplete: build.incomplete, unused_candidates: build.unused_candidates, reserves: build.reserves, weak_goals_dropped: build.weak_goals_dropped },
    candidates: candidates.filter((c) => !c.excluded),
    excluded: candidates.filter((c) => c.excluded),
  };
  // Sita, legurile și rezervele se verifică întotdeauna, chiar dacă motorul le-a exclus.
  report.verify_mandatory = mandatoryVerifySlugs({ sieve: report.sieve, slips: report.slips, reserves: build.reserves });
  // Și excluse: un favorit ≥60% cu pick-ul de model exclus (ex. goluri fără granular) se verifică.
  report.verify_list = mergeVerifyList(verifyList([...report.candidates, ...report.excluded]), report.verify_mandatory);
  report.decisions = decideAll(report);
  report.decision_summary = decisionSummary(report.decisions);
  if (allMarkets) {
    // Pe fiecare meci analizat complet (și pe cele cu pick-ul motorului exclus): ce a ales
    // selectorul și de ce. Meciurile excluse devreme (fără modele) n-au selecție — se spune.
    const all = [...report.candidates, ...report.excluded];
    report.market_selection = {
      matches: all.map((c) => c.market_selection ?? { slug: c.slug, match: c.match, safe: null, value: null, value_unvalidated: null,
        summary: `fără selecție: ${(c.flags ?? []).filter((f) => f.severity === 'exclude').map((f) => f.code).join(', ') || 'meci neanalizat'}`, decisions: [] }),
      picks: picksFromSelection(all.map((c) => c.market_selection).filter(Boolean)),
    };
  }
  return report;
}

// --from=<report.json>: prezintă un raport salvat (ex. markdown din JSON-ul de la Pasul 1), fără o nouă rulare a motorului.
let report;
if (args.from) {
  try { report = JSON.parse(readFileSync(args.from, 'utf8')); } catch (err) {
    console.error(`nu pot citi --from=${args.from}: ${err.message}`);
    process.exit(1);
  }
} else report = await buildReport();

process.stdout.write(args.markdown ? `${markdown(report)}\n` : `${JSON.stringify(report, null, 2)}\n`);
