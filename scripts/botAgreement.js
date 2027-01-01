#!/usr/bin/env node
/**
 * Acordul și media boților față de preț — spec 011.
 *
 *   node scripts/botAgreement.js report --predictions=<director> --work=<director> --out=<director> [--iterations=10000]
 *
 * Fără rețea; doar citește predicțiile. `<work>/results.json` îl scrie `scripts/calibrateLiveWeight.js results`.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writable, checksum, collect, EXCLUSIONS } from './calibrateLiveWeight.js';
import { createCollector, BOTS } from '../src/bot/liveWeight.js';
import {
  buildAgreementReport, passes, HYPOTHESES, VARIANTS, GRID_PARAM, GRID_GAMMA, CHECK_LABELS, MIN_CONFIRM, MIN_BETS,
  TOL_DIRECT, TOL_SOLVED, MAX_FAILED_SHARE,
} from '../src/bot/botAgreement.js';
import { writeJsonAtomic } from '../src/lib/atomicWrite.js';

const HELP = `Folosire: node scripts/botAgreement.js report --predictions=<director> --work=<director> --out=<director> [--iterations=10000]
  → <out>/bot-agreement.json și bot-agreement.md (fără rețea; <work>/results.json vine din calibrateLiveWeight.js results)`;

const log = (msg) => process.stderr.write(`${msg}\n`);
const num = (x, d = 5) => (Number.isFinite(x) ? x.toFixed(d) : '—');
const pc = (x) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : '—');
const iv = (c) => (c && Number.isFinite(c.mean) ? `${num(c.mean)} [${num(c.lo)}; ${num(c.hi)}]` : '—');
const cell = (x) => String(x ?? '—').replace(/\|/g, '/');
const table = (head, body) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...body.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n');

const NAMES = { M: 'M (media)', A: 'A (acordul)', blind: 'oarbă', saved: 'salvată', select: 'alegere', confirm: 'confirmare' };
const DECIDING = { blind: '(a) oarbă 1X2 − preț', saved: '(b) salvată 1X2 − preț', bets: '(c) /bets, boți orbi − preț', control: '(d) oarbă − control' };

export function agreementMarkdown(r) {
  const H = HYPOTHESES.map((h) => r.hypotheses[h]);
  const rec = r.reconstruction;
  const informative = H.flatMap((e) => VARIANTS.map((v) => {
    const i = e.informative[v];
    return [NAMES[e.hypothesis], NAMES[v], i.goal_model.n, iv(i.goal_model.per_match), i.covered.n, iv(i.covered.per_match), iv(i.rps.per_match),
      num(e.variants[v].select_diff)];
  }));
  return [
    '# Acordul celor 7 boți față de preț (spec 011)',
    '## Ce se măsoară',
    'Dacă media boților (ipoteza M) sau câți dintre ei au aceeași direcție (ipoteza A) aduc informație peste prețul de-vigat (Shin). Parametrul se alege pe perioada '
      + 'de alegere și se verifică pe confirmare. „Oarbă” = boții refăcuți fără `lab`, `predictcamp` și `ml`, cu ponderile de azi; „salvată” = ce a publicat botul. '
      + 'Diferențele sunt L(p) − L(comparație), log loss; negativ = mai bine. Intervale bootstrap 95%.',
    '## Limite',
    'Un singur sezon; decembrie e o singură lună. Două ipoteze, oricare poate trece: eroarea pe familie nu e corectată. Varianta oarbă nu adaugă o sursă nouă: '
      + 'amestecă altfel λ și Elo ale PredictCamp. Contextul (formă, H2H) se reface din textul salvat. Modelele PredictCamp s-au schimbat în noiembrie. Prețul e cel '
      + 'văzut dimineața, nu închiderea. În varianta /bets motorul e AI Analyst salvat; calculul propriu, `market_lab` și consiliul nu se pot reface pe istoric. '
      + 'Nimic de aici nu arată că boții bat piața.',
    '## Date și excluderi',
    `Alegere: ${r.periods.select.join('…')}. Confirmare: ${r.periods.confirm.join('…')}. Rânduri citite: ${r.counts.rows ?? 0}. Reeșantionări: ${r.iterations}.`,
    table(['excludere', 'număr'], [...Object.entries(EXCLUSIONS).map(([k, label]) => [label, r.counts[k] ?? 0]), ['meciuri fără 7 variante oarbe', r.counts.no_blind]]),
    table(['perioadă', 'meciuri', 'ligi acoperite', 'goal_model', 'log loss preț'],
      ['select', 'confirm'].map((p) => [NAMES[p], r.data[p].n, r.data[p].covered, r.data[p].goal_model, num(r.data[p].price_log_loss)])),
    r.checksum
      ? `Fișierele de predicții (${r.checksum.files}) au aceeași sumă de control înainte și după: \`${r.checksum.sha256}\` (SC-003).`
      : 'Suma de control a fișierelor de predicții nu a fost luată.',
    '## Controlul reconstituirii (FR-020)',
    `Toleranță: ${TOL_DIRECT} pp fără predictcamp, ${TOL_SOLVED} pp cu ansamblul rezolvat; maximum ${pc(MAX_FAILED_SHARE)} abateri pe bot. Stare: **${rec.ok ? 'trece' : 'nu trece'}**. La botul din al cărui amestec se rezolvă ansamblul PredictCamp, coloana „amestec” e 0 prin construcție; testul real sunt ceilalți.`,
    table(['bot', 'meciuri', 'abateri amestec', 'abateri ajustare', 'abateri total', 'parte'],
      BOTS.map((id) => { const s = rec.bots[id]; return [id, s.n, s.blend_failed, s.adjust_failed, s.failed, pc(s.failed_share)]; })),
    '## Parametrii aleși (FR-017)',
    table(['ipoteză', 'variantă', 'meciuri de alegere', 'parametru', 'L(p) − L(preț) pe alegere'], H.flatMap((e) => [
      ...VARIANTS.map((v) => [NAMES[e.hypothesis], NAMES[v], e.variants[v].n, num(e.variants[v].param, 2), num(e.variants[v].select_diff)]),
      [NAMES[e.hypothesis], e.hypothesis === 'M' ? 'control (γ)' : 'control (β)', e.control.n, num(e.control.param, 2), num(e.control.select_diff)],
    ])),
    '## Intervalele care decid (confirmare)',
    `Minime: ${MIN_CONFIRM} meciuri de confirmare (sunt ${r.n_confirm}), ${MIN_BETS} meciuri în varianta /bets.`,
    table(['ipoteză', 'condiție', 'n', 'pe meci', 'pe ligă×săptămână', 'stare'], H.flatMap((e) => Object.entries(DECIDING).map(([k, label]) => {
      const c = e.confirm[k];
      return [NAMES[e.hypothesis], label, c.n, iv(c.per_match), iv(c.clustered), passes(c) ? 'trece' : 'nu trece'];
    }))),
    table(['condiție', ...HYPOTHESES.map((h) => NAMES[h])],
      Object.entries(CHECK_LABELS).map(([k, failed]) => [failed, ...HYPOTHESES.map((h) => (r.decision.checks[h][k] ? 'în regulă' : 'da'))])),
    'În ultimul tabel, „da” = problema din rând există.',
    '## Decizia (FR-024, FR-025)',
    r.decision.change
      ? `**Intră ipoteza ${r.decision.hypothesis}, parametru ${num(r.decision.param, 2)}** (doar verdictul „sigur” din matrice). Motiv: ${r.decision.reason}.`
      : `**Nicio pondere.** Motiv: ${r.decision.reason}.`,
    '## Calibrare pe clase de acord (FR-021)',
    ...['select', 'confirm'].flatMap((p) => VARIANTS.map((v) => `### ${NAMES[p]}, varianta ${NAMES[v]}\n\n${table(
      ['acord din 7', 'n', 'declarat', 'preț', 'rată reală [Wilson]', 'rată − declarat: meci', 'grup', 'rată − preț: meci', 'grup'],
      r.agreement[p][v].map((c) => [c.class, c.n, pc(c.declared), pc(c.price), c.n ? `${pc(c.rate)} [${pc(c.wilson[0])}; ${pc(c.wilson[1])}]` : '—',
        iv(c.vs_declared.per_match), iv(c.vs_declared.clustered), iv(c.vs_price.per_match), iv(c.vs_price.clustered)]))}`)),
    '## Calibrare pe pick-uri (FR-022, informativ)',
    ...['select', 'confirm'].map((p) => `### ${NAMES[p]} (pick-uri fără șansă salvată: ${r.picks[p].skipped})\n\n${table(
      ['boți pe aceeași selecție', 'n', 'încredere medie', 'rată reală [Wilson]'],
      r.picks[p].classes.map((c) => [c.bots, c.n, pc(c.confidence), `${pc(c.rate)} [${pc(c.wilson[0])}; ${pc(c.wilson[1])}]`]))}`),
    '## Subseturi informative (FR-023, fără rol în decizie)',
    table(['ipoteză', 'variantă', 'goal_model: n', 'goal_model − preț', 'ligi cu laborator: n', 'ligi cu laborator − preț', 'RPS − preț', 'alegere − preț'], informative),
    '## Curbele log loss pe alegere',
    table(['parametru', 'M oarbă', 'M salvată', 'A oarbă', 'A salvată', 'control A'], GRID_PARAM.map((x) => [num(x, 2),
      ...H.flatMap((e) => VARIANTS.map((v) => num(e.variants[v].curve[x]))), num(r.hypotheses.A.control.curve[x])])),
    table(['γ', 'control M'], GRID_GAMMA.map((g) => [num(g, 2), num(r.hypotheses.M.control.curve[g])])),
  ].join('\n\n') + '\n';
}

async function cmdReport({ predictions, work, out, iterations }) {
  if (typeof predictions !== 'string') throw new Error('report: --predictions=<director> e obligatoriu');
  writable('work', work, predictions);
  writable('out', out, predictions);
  const n = iterations === undefined ? 10000 : Number(iterations);
  if (!Number.isInteger(n) || n < 1) throw new Error('--iterations trebuie să fie un întreg pozitiv');
  const resultsFile = join(work, 'results.json');
  if (!existsSync(resultsFile)) throw new Error(`lipsește ${resultsFile}: rulează întâi calibrateLiveWeight.js results`);
  const results = JSON.parse(readFileSync(resultsFile, 'utf8'));

  const before = await checksum(predictions);
  const collector = createCollector();
  const bad = await collect(predictions, collector);
  const { matches, counts } = collector.finish(results.rows, results.lab_leagues);
  log(`${counts.rows ?? 0} rânduri, ${matches.length} meciuri`);
  const report = buildAgreementReport(matches, { ...counts, bad_lines: bad }, { iterations: n });

  const unchanged = async () => {
    if ((await checksum(predictions)).sha256 !== before.sha256) throw new Error('fișierele de predicții s-au schimbat în timpul rulării (SC-003)');
  };
  await unchanged();
  report.checksum = before;
  report.results_fetched_at = results.fetched_at ?? null;
  mkdirSync(out, { recursive: true });
  writeJsonAtomic(join(out, 'bot-agreement.json'), report);
  writeFileSync(join(out, 'bot-agreement.md'), agreementMarkdown(report));
  await unchanged();
  const { change, hypothesis, param, reason } = report.decision;
  return { out, matches: matches.length, confirm: report.n_confirm, decision: { change, hypothesis, param, reason } };
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const args = Object.fromEntries(rest.filter((a) => a.startsWith('--')).map((a) => {
    const i = a.indexOf('=');
    return i < 0 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
  }));
  if (args.help || cmd !== 'report') {
    process.stdout.write(`${HELP}\n`);
    if (cmd && cmd !== '--help' && cmd !== 'report') process.exitCode = 1;
    return;
  }
  process.stdout.write(`${JSON.stringify(await cmdReport(args), null, 2)}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => { log(`Eșuat: ${err.message}`); process.exitCode = 1; });
}
