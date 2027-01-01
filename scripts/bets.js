#!/usr/bin/env node
/**
 * CLI-ul slice-urilor /speckit-bets-*. Cheia vine din mediu: rulează prin
 * `node scripts/withSecrets.js node scripts/bets.js …`.
 *
 *   open [--from=<ISO> --to=<ISO>] [--slugs=a,b] [--with-subq] [--subq-all]   deschide rularea; implicit următoarele 48 h
 *   status | next | report | history --slug=S      citiri (rularea activă sau --run=N)
 *   seat --role=council|validator|voter --seat=c1|v1|a1 --name="…" [--takeover-reason="…"]
 *        agentul își generează secretul și ocupă locul; îl dă apoi în --agent=
 *   dossier --role=council|validator|voter --member=c1|v1|a1 --agent=SECRET [--round=1] [--slug=S] [--paths]
 *   push-engine --report=r.json
 *   push-detail --detail=d.json [--subq]     --subq: retrimite meciurile care primesc opinia SubQ
 *   push-scores24|push-fotmob|push-news --external=scores24-<data>.json
 *   push-odds --report=r.json --external=s.json [--manual=odds.json] [--bet365=5dollar.json] [--playerelo=p.json] [--footystats=footystats.json]
 *   push-markets --pipeline=data/pipeline/<data>
 *   (orice push-* primește --slug=S sau --resend, ca să retrimită un pas deja acceptat)
 *   push-shortlist --report=r.json --external=s.json --pipeline=data/pipeline/<data> [--detail=d.json]   cu --detail lista se ordonează și pe clasa de date
 *   compose-slips --detail=d.json --external=s.json --out=slips.json
 *   slip-options --report=r.json --external=s.json --pipeline=data/pipeline/<data> [--detail=d.json] [--builders=d-builders.json, implicit lângă --detail] [--markdown [--date=YYYY-MM-DD] [--no-export]] [--out=f.json]   toate opțiunile de bilete; --markdown = raportul zilei (secțiunile 0–12) + export în data/reports/<data>/
 *   step --slug=S --step=scores24 --status=failed|blocked_budget --reason="…"
 *   lineup --external=s.json --slug=S [--footystats=f.json] | alert-email --alert=N --check=N --message-id=ID
 *   post <council|validation|resolution|vote|slips|placed|alert|alert-check|result|docs-review> --file=f.json
 *   docs --request="…" [--note="cerință"] [--reset-notes] [--show]   spec, plan și taskuri ale rulării (.bets/runs/<id>/)
 *        [--slug=S] [--round=1] [--slip=N] [--leg=N] [--alert=N] [--agent=SECRET]; --file=- citește stdin
 *   rerun --date=YYYY-MM-DD [--run=N] --reason="…" [--slugs=a,b] [--fresh] [--force] [--abandon-first] [--replace-active] [--dry-run]   rerulează o zi (doar la cererea utilizatorului)
 *   decide | alerts-due | alert-claim --alert=N | close | abandon --reason="…"
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createBetsClient, BetsError } from '../src/lib/betsApi.js';
import * as P from '../src/bot/betsPayloads.js';
import { teamsOf } from '../src/bot/teamData.js';
import { withLab } from '../src/lib/labStore.js';
import { getTeam, getTeamStats, getTeamTrends, listMatches } from '../src/dataFetcher.js';
import { flatten } from '../src/lib/evidence.js';
import { buildDocs, checkDocs, readSpec, renderTasks } from '../src/bot/runDocs.js';
import { slipOptions, optionsMarkdown, MULTI_SHOWN } from '../src/bot/slipOptions.js';
import { legCards, validationFromHistory } from '../src/bot/legCards.js';
import { composeShortlist, composeSlips } from '../src/bot/betsCompose.js';
import { tierDetailsForMatches, tiersForMatches, scoreDetails, tierExtras } from '../src/bot/dataTier.js';
import { dayReport, writeDayExport } from '../src/bot/dayReport.js';
import { funnel as buildFunnel, funnelInputFromRun } from '../src/bot/funnel.js';
import { advisoryEvidence, dossierBlock, pushable, subqEvidence } from '../src/bot/subq.js';
import { activeState, readRecords, runDir, pushedFile } from '../src/lib/subqStore.js';
import { preflightHealth } from '../src/bot/routeCollect.js';
import * as routeSources from '../src/routes/sources.js';
import { matricesFor, rotationsFor, coverageRowsFromRecords } from '../src/bot/comboInputs.js';
import { combosSection, coverageSection, routesSection } from '../src/bot/dayReportExtra.js';
import { attachBuilders, buildersFile, buildersSection } from '../src/bot/matchBuilders.js';
import { blindBlock, botsFile, botsSection } from '../src/bot/botTable.js';
import { allowlistStatus } from '../src/bot/marketValidation.js';
import { loadRegistry, loadSnapshot } from '../src/lib/routeRegistry.js';
import { executeRerun } from '../src/lib/rerun.js';

const [cmd, ...rest] = process.argv.slice(2);
const args = Object.fromEntries(rest.filter((s) => s.startsWith('--')).map((s) => { const t = s.slice(2); const i = t.indexOf('='); return i < 0 ? [t, true] : [t.slice(0, i), t.slice(i + 1)]; }));
const sub = rest.find((s) => !s.startsWith('--'));
const ACTIVE = '.bets/active-run.json';
const req = (k) => { if (typeof args[k] !== 'string' || !args[k]) throw new Error(`lipsește --${k}=`); return args[k]; };
const json = (f) => JSON.parse(readFileSync(f === '-' ? 0 : f, 'utf8'));
const runId = () => args.run ?? (existsSync(ACTIVE) ? json(ACTIVE).run_id : (() => { throw new Error('nicio rulare activă: bets.js open sau --run=N'); })());
// Închiderea unei rulări vechi nu atinge starea celei active (garda se sprijină pe ea).
const forget = () => { if (existsSync(ACTIVE) && String(json(ACTIVE).run_id) === String(runId())) rmSync(ACTIVE); };
const out = (v) => process.stdout.write(`${JSON.stringify(v, null, 2)}\n`);
const api = createBetsClient();
// `bets.js report | head`: cititorul închide țeava; nu e o eroare a comenzii.
process.stdout.on('error', (e) => { if (e.code !== 'EPIPE') throw e; process.exit(process.exitCode ?? 0); });
mkdirSync('.bets/tmp', { recursive: true });
const records = () => { const dir = req('pipeline'); return Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'index.json').map((f) => { const r = json(path.join(dir, f)); return [r.slug, r]; })); };
// Rularea activă cu SubQ (--with-subq); null pentru orice altă rulare.
const subqRun = () => { const a = activeState(ACTIVE); return a?.with_subq && String(a.run_id) === String(runId()) ? a : null; };
const subqDone = () => existsSync(pushedFile(runId()));
// Boții (spec 011) stau lângă fișă; fișier lipsă sau stricat = null.
const botsOf = (detailFile) => { const f = detailFile && botsFile(detailFile); if (!f || !existsSync(f)) return null; try { return json(f); } catch (err) { process.stderr.write(`boți: ${err.message}\n`); return null; } };
const candidatesOf = (r) => [...(r.candidates ?? []), ...(r.excluded ?? [])];

/** Trimite pe fiecare meci și raportează toate eșecurile; cod de ieșire 1 dacă e vreunul. */
async function each(slugs, fn) {
  const failed = [];
  let sent = 0;
  for (const slug of slugs) {
    try { await fn(slug); sent += 1; } catch (err) { failed.push({ slug, error: err.message }); }
  }
  out({ sent, failed });
  if (failed.length) process.exitCode = 1;
}
const activeSlugs = (s) => s.matches.filter((m) => m.data_status !== 'ruled_out').map((m) => m.slug);
const runSlugs = async () => activeSlugs(await api.status(runId()));
/** Doar meciurile cărora le lipsește pasul (server: `missing`). */
const missing = async (name) => { if (typeof args.slug === 'string') return [args.slug]; if (args.resend) return runSlugs(); const s = await api.status(runId()); const want = s.missing?.[name]; return want ? activeSlugs(s).filter((x) => want.includes(x)) : activeSlugs(s); };

/** Copia locală a documentelor rulării; bifele vin de la server. */
function saveDocs(current) {
  if (!current) return null;
  const dir = `.bets/runs/${runId()}`;
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of [['spec', current.spec], ['plan', current.plan], ['tasks', renderTasks(current.tasks)]]) writeFileSync(`${dir}/${name}.md`, `${text.trimEnd()}\n`);
  return dir;
}

const commands = {
  // Rerularea unei zile (spec 004, R17): doar la cererea utilizatorului, ca `abandon`.
  async rerun() {
    const fsx = {
      list: (d) => (existsSync(d) ? readdirSync(d) : []),
      exists: (p) => existsSync(p),
      copy: (from, to) => { mkdirSync(path.dirname(to), { recursive: true }); cpSync(from, to, { recursive: statSync(from).isDirectory() }); },
      remove: (p) => rmSync(p, { recursive: true, force: true }),
      read: (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null),
      writeActive: (state) => writeFileSync(ACTIVE, JSON.stringify(state)),
    };
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    out(await executeRerun({ api, args, activeState: activeState(ACTIVE), fsx, sha, flowVersion: P.SCHEMA_VERSION }));
  },
  async docs() {
    const { current } = await api.docs(runId());
    if (!args.show) {
      const prev = readSpec(current?.spec);
      // --request=- citește de pe stdin (heredoc): shell-ul nu atinge `$` sau backtick-urile.
      const request = args.request === '-' ? readFileSync(0, 'utf8').trim() : typeof args.request === 'string' ? args.request.trim() : prev.request;
      if (!request) throw new Error('lipsește --request="<cererea utilizatorului, cuvânt cu cuvânt>": review-ul se face față de ea');
      // --reset-notes: o cerință greșită se scoate; altfel se adună.
      const notes = [...(args['reset-notes'] ? [] : prev.notes), ...(typeof args.note === 'string' ? [args.note] : [])];
      const run = await api.status(runId());
      // și când spec-ul curent are deja secțiunea (reluare cu --run=N sau după forget)
      const withSubq = Boolean(subqRun()) || (current?.spec ?? '').includes('## Rulare cu SubQ');
      const docs = buildDocs(run, { window: [run.window_from, run.window_to], request, notes, withSubq });
      const gaps = checkDocs(run, docs, { withSubq });
      if (gaps.length) throw new Error(`documente incomplete: ${gaps.slice(0, 5).join('; ')}`);
      await api.pushDocs(runId(), docs);
    }
    const now = await api.docs(runId());
    out({ dir: saveDocs(now.current), version: now.current.version, sha256: now.current.sha256, review: now.current.review,
      open_tasks: now.current.tasks.filter((t) => !t.done).length, tasks: now.current.tasks.length });
  },
  async open() {
    // Pasul 0 (spec 005, health_check = integrate): API-ul nu răspunde ⇒ oprire, fără variantă locală.
    const pre = await preflightHealth(routeSources);
    if (!pre.ok) throw new Error(pre.message);
    // Fără interval cerut: următoarele 48 de ore (ca /bets).
    const from = typeof args.from === 'string' ? args.from : new Date().toISOString();
    const to = typeof args.to === 'string' ? args.to : new Date(Date.parse(from) + 48 * 3600e3).toISOString();
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const slugs = typeof args.slugs === 'string' ? args.slugs.split(',') : null;
    if (existsSync(ACTIVE)) {
      const a = json(ACTIVE);
      // Cu biletele publicate, rularea veche rămâne accesibilă cu --run=N (rezultate, reverificări).
      const settledLater = a.window !== `${from}|${to}` && ['published', 'monitoring', 'closed', 'abandoned'].includes((await api.status(a.run_id)).status);
      if (settledLater) process.stderr.write(`rularea ${a.run_id} rămâne deschisă: folosește --run=${a.run_id} pentru ea\n`);
      else if (a.window !== `${from}|${to}`) throw new Error(`rularea ${a.run_id} (${a.window}) e încă activă: termin-o, închide-o (close) sau, la cererea utilizatorului, abandon`);
    }
    let r;
    // O rulare abandonată păstrează cheia; fereastra se redeschide cu o generație nouă.
    for (let gen = 1; gen < 10; gen += 1) {
      r = await api.openRun({ idempotency_key: `${from}|${to}|${slugs?.join(',') ?? '*'}${gen > 1 ? `#${gen}` : ''}`, window_from: from, window_to: to,
        flow_version: P.SCHEMA_VERSION, code_sha: sha, ...(slugs ? { scope_slugs: slugs } : {}) });
      if (!['abandoned', 'closed'].includes(r.status)) break;
    }
    // Reluarea cu `open` nu pierde flagul rulării.
    const prev = activeState(ACTIVE);
    const same = prev && String(prev.run_id) === String(r.run_id) ? prev : null;
    const subqAll = Boolean(args['subq-all'] || same?.subq_all);
    const withSubq = Boolean(args['with-subq'] || args['with-withsubq'] || same?.with_subq || subqAll);
    writeFileSync(ACTIVE, JSON.stringify({ run_id: r.run_id, window: `${from}|${to}`, opened_at: new Date().toISOString(),
      ...(withSubq ? { with_subq: true } : {}), ...(subqAll ? { subq_all: true } : {}) }));
    out({ ...r, with_subq: withSubq });
  },
  status: async () => out(await api.status(runId())),
  next: async () => {
    const n = await api.next(runId());
    saveDocs((await api.docs(runId())).current);
    // Pasul SubQ e al clientului: serverul nu-l știe.
    if (subqRun() && !subqDone() && n.tasks?.[0]?.step === 'council1') n.tasks.unshift({ step: 'subq', slug: null, agent_id: null });
    out(n);
  },
  report: async () => out(await api.report(runId())),
  // Meciurile rulării, pentru --slugs= la sursele de cote.
  slugs: async () => process.stdout.write(`${activeSlugs(await api.status(runId())).join(',')}\n`),
  history: async () => out(await api.history(runId(), req('slug'))),
  dossier: async () => {
    const agent = req('agent'); req('role'); req('member');
    const d = await api.dossier(runId(), Object.fromEntries(['role', 'round', 'member', 'slug'].filter((k) => args[k]).map((k) => [k, args[k]])), agent);
    if (!args.paths) return out(d);
    // Liniile citabile drept dovezi: calea (relativă la `steps`) și valoarea exactă.
    for (const m of (d.matches ?? [d]).filter((x) => !args.slug || x.slug === args.slug)) {
      process.stdout.write(`# ${m.slug}\n`);
      for (const { path: p, value } of flatten(m.steps ?? {})) process.stdout.write(`${p}\t${JSON.stringify(value)}\n`);
    }
    return undefined;
  },
  async seat() {
    // Secretul nu se scrie pe disc: rămâne doar în contextul agentului care l-a generat.
    const secret = typeof args.agent === 'string' ? args.agent : randomBytes(32).toString('hex');
    const body = { role: req('role'), seat: req('seat'), name: req('name'), ...(typeof args['takeover-reason'] === 'string' ? { takeover_reason: args['takeover-reason'] } : {}) };
    out({ ...(await api.seat(runId(), body, secret)), secret });
  },
  async 'push-engine'() {
    const r = json(req('report'));
    const by = new Map([...(r.candidates ?? []), ...(r.excluded ?? [])].map((c) => [c.slug, c]));
    await each(await missing('engine'), (s) => api.step(runId(), s, 'engine', by.has(s) ? P.engineStep(by.get(s))
      : { agent_id: 'engine', status: 'failed', schema_version: P.SCHEMA_VERSION, reason: 'meciul nu e în raportul motorului' }));
  },
  async 'push-detail'() {
    // Programul următoarelor 10 zile, o singură dată: de aici vine „ce meci urmează" (src/bot/matchContext.js).
    let fx;
    const fixturesOnce = async (ms) => {
      if (fx !== undefined) return fx;
      const ko = [...ms.values()].map((m) => Date.parse(m.kickoff_at)).filter(Number.isFinite);
      if (!ko.length) return (fx = null);
      const iso = (t) => new Date(t).toISOString().slice(0, 10);
      try { fx = await listMatches({ from: iso(Math.min(...ko)), to: iso(Math.max(...ko) + 10 * 86400000), limit: 500 }); } catch (e) { console.error(`program indisponibil (${e.message}): „meciul următor" rămâne necunoscut`); fx = null; }
      return fx;
    };
    const d = json(req('detail')).matches ?? {};
    const matches = new Map((await api.status(runId())).matches.map((m) => [m.slug, m]));
    const cache = new Map();
    const bots = botsOf(req('detail'));
    // Opinia SubQ rămâne atașată la orice retrimitere a fișei, dar doar pe grupul `with`.
    const subq = Object.fromEntries(Object.entries(readRecords(runId())).filter(([, r]) => r.cohort === 'with'));
    if (args.subq && !existsSync(runDir(runId()))) throw new Error('nicio opinie SubQ salvată: rulează întâi scripts/subq.js ask');
    const slugs = args.subq ? pushable(subq, (await api.status(runId())).matches) : await missing('detail');
    await each(slugs, async (s) => {
      if (!matches.has(s)) throw new Error('meciul nu e în rulare');
      const teams = d[s] && !d[s].error ? await teamsOf(matches.get(s), { getTeam, getTeamTrends, getTeamStats }, cache, await fixturesOnce(matches)) : undefined;
      const body = P.detailStep(d[s], 'detail', teams, blindBlock(bots?.matches?.[s]));
      if (subq[s] && body.payload) body.payload.sheet.subq = dossierBlock(subq[s]);
      return api.step(runId(), s, 'detail', body);
    });
    if (args.subq && !process.exitCode) writeFileSync(pushedFile(runId()), JSON.stringify({ at: new Date().toISOString(), slugs }));
  },
  'push-scores24': () => pushExternal('scores24', P.scores24Step),
  'push-fotmob': () => pushExternal('fotmob', P.fotmobStep),
  'push-news': () => pushExternal('news', P.newsStep),
  async 'push-odds'() {
    const r = json(req('report'));
    const by = new Map([...(r.candidates ?? []), ...(r.excluded ?? [])].map((c) => [c.slug, c]));
    const ext = json(req('external')).matches ?? {};
    const manual = args.manual ? json(args.manual) : {};
    const bet365 = args.bet365 ? json(args.bet365).matches ?? {} : {};
    const fsx = args.footystats ? json(args.footystats).matches ?? {} : {};
    const pe = args.playerelo ? json(args.playerelo).matches ?? {} : {};
    const at = new Date().toISOString();
    await each(await missing('odds'), (s) => api.step(runId(), s, 'odds', P.oddsStep({ candidate: by.get(s), external: ext[s], manual: manual[s], bet365: bet365[s] ?? null, playerElo: pe[s] ?? null, footystats: fsx[s]?.offers ?? null, at })));
  },
  async 'push-markets'() {
    const by = records();
    await each(await missing('markets'), (s) => { if (!by[s]) throw new Error('lipsește din pipeline'); return api.markets(runId(), s, P.marketsBody(by[s])); });
  },
  async 'push-shortlist'() {
    const rounds = (await api.councilPositions(runId())).positions;
    const rows = Object.fromEntries(Object.entries(records()).map(([s, r]) => [s, P.marketsBody(r).rows]));
    const list = composeShortlist({ rounds, candidates: candidatesOf(json(req('report'))), rows, externals: json(req('external')).matches ?? {}, detail: args.detail ? json(args.detail) : null,
      ...(await api.status(runId()).then((s) => ({ active: activeSlugs(s), steps: Object.fromEntries(s.matches.map((m) => [m.slug, m.steps ?? {}])) }))) });
    out({ ...(await api.shortlist(runId(), P.shortlistBody(list))), ...list });
  },
  // Toate opțiunile de bilete (nu doar lista scurtă), în tabele; alternativele nu se trimit serverului.
  async 'slip-options'() {
    const rounds = (await api.councilPositions(runId())).positions;
    const rows = Object.fromEntries(Object.entries(records()).map(([s, r]) => [s, P.marketsBody(r).rows]));
    const st = await api.status(runId());
    const list = composeShortlist({ rounds, candidates: candidatesOf(json(req('report'))), rows, externals: json(req('external')).matches ?? {}, detail: args.detail ? json(args.detail) : null,
      active: activeSlugs(st), steps: Object.fromEntries(st.matches.map((m) => [m.slug, m.steps ?? {}])) });
    const rep = await api.report(runId());
    // Combinațiile (spec 005, FR-019/FR-020): matricea DC a meciului, clasa de date și rotația din scores24; fără ele combinațiile pe
    // același meci ar fi goale, iar rotația n-ar scoate nimic.
    const extAll = json(req('external')).matches ?? {};
    const detMatches = args.detail ? json(args.detail).matches ?? {} : {};
    const stepsAll = Object.fromEntries(st.matches.map((m) => [m.slug, m.steps ?? {}]));
    const extrasAll = Object.fromEntries(Object.entries(rows).map(([s, r]) => [s, tierExtras({ rows: r, steps: stepsAll[s] ?? {}, external: extAll[s] })]));
    const opts = slipOptions({ eligible: list.eligible, decisions: rep.decisions ?? [], published: rep.slips ?? [],
      matrices: matricesFor(list.eligible, candidatesOf(json(req('report')))),
      tiers: args.detail ? tiersForMatches(detMatches, undefined, extrasAll) : null,
      rotations: rotationsFor(list.eligible.map((e) => e.slug), extAll) });
    const index = new Map(st.matches.map((m) => [m.slug, { home: m.home, away: m.away, league: m.league, kickoff: m.kickoff_at }]));
    // Fișa fiecărui pariu din pool (și al celor care nu pot fi la vot orb): date, motive, încredere.
    const stepsOf = Object.fromEntries(st.matches.map((m) => [m.slug, m.steps ?? {}]));
    const extMatches = json(req('external')).matches ?? {};
    const extrasBySlug = Object.fromEntries(Object.entries(rows).map(([s, r]) => [s, tierExtras({ rows: r, steps: stepsOf[s] ?? {}, external: extMatches[s] })]));
    // Cifra de la validare: doar pentru pariurile de pe listă care n-au primit vot (au picat la validare).
    const voted = new Set((rep.decisions ?? []).map((d) => `${d.slug}|${d.selection}`));
    const validations = {};
    if (voted.size) for (const slug of new Set([...list.shortlist, ...list.reserves].filter((p) => !voted.has(`${p.slug}|${p.selection}`)).map((p) => p.slug))) {
      try { const v = validationFromHistory(await api.history(runId(), slug)); if (v) validations[slug] = v; } catch (err) { process.stderr.write(`history ${slug}: ${err.message}\n`); }
    }
    const cards = legCards({ legs: opts.legs, rows: Object.fromEntries(Object.entries(records()).map(([s, r]) => [s, r.markets ?? []])), details: args.detail ? withLab(json(args.detail).matches, args.detail) : {}, externals: json(req('external')).matches ?? {},
      decisions: rep.decisions ?? [], eligible: list.eligible, excluded: list.excluded, shortlist: [...list.shortlist, ...list.reserves],
      tiers: args.detail ? tierDetailsForMatches(json(args.detail).matches ?? {}, undefined, extrasBySlug) : null, validations });
    if (args.out) writeFileSync(args.out, JSON.stringify({ ...opts, cards }, null, 2));
    if (args.markdown) {
      // Raportul zilei: secțiunile 0–6 și 10 (spec 005); exportul integral rămâne în data/reports/<data>/ (FR-007).
      const details = args.detail ? json(args.detail).matches ?? {} : {};
      const scored = scoreDetails(details, undefined, extrasBySlug).map((x) => ({ ...x, league: x.league ?? index.get(x.slug)?.league, kickoff: x.kickoff ?? index.get(x.slug)?.kickoff }));
      let f = null;
      try { f = buildFunnel(funnelInputFromRun({ rep, list })); } catch (err) { process.stderr.write(`pâlnie: ${err.message}\n`); }
      const date = args.date ?? new Date().toISOString().slice(0, 10);
      const dayFile = path.join('data', 'routes', date, 'routes-day.json');
      // Builderele (spec 006) stau lângă fișă, în `<detail>-builders.json`; lipsa lor se spune în secțiunea 11.
      const builders = () => { const bf = args.builders ?? (args.detail && buildersFile(args.detail)); if (!bf || !existsSync(bf)) return null; try { return json(bf); } catch (err) { process.stderr.write(`buildere: ${err.message}\n`); return null; } };
      // Boții (spec 011, secțiunea 12): un fișier stricat nu strică raportul.
      const botsCollected = botsOf(args.detail);
      const botsPart = (shown) => { try { return botsSection({ collected: botsCollected, index, active: activeSlugs(st), focus: list.eligible.map((e) => e.slug), full: !shown }); } catch (err) { process.stderr.write(`boți: ${err.message}\n`); return { n: 12, md: '_Predicțiile boților nu pot fi afișate (fișier stricat)._' }; } };
      const build = (shown) => dayReport({ date, takeovers: rep.takeovers ?? st.takeovers ?? [], funnel: f, scored, profiles: null, cards, opts, index,
        extra: [combosSection(opts, index, shown), coverageSection(coverageRowsFromRecords(records()), allowlistStatus()),
          routesSection(loadRegistry(), loadSnapshot(), { leagues: [...new Set(st.matches.map((m) => m.league).filter(Boolean))], routesDay: existsSync(dayFile) ? json(dayFile) : null }),
          buildersSection({ detail: attachBuilders({ matches: Object.fromEntries([...index.keys()].map((s) => [s, details[s] ?? {}])) }, builders()), records: records(), externals: extMatches, decisions: rep.decisions ?? [], active: activeSlugs(st), index }), botsPart(shown)] });
      // Fără export n-ar mai exista lista integrală nicăieri: atunci ecranul rămâne neplafonat.
      if (!args['no-export']) { const files = writeDayExport(build(), { dir: args['report-dir'] ?? path.join('data', 'reports', date) }); process.stderr.write(`raport integral: ${files.md}\n`); }
      process.stdout.write(`${build(args['no-export'] ? undefined : { multiShown: MULTI_SHOWN }).markdown}\n`);
    } else out({ ...opts, cards });
  },
  async 'compose-slips'() {
    const body = composeSlips({ report: await api.report(runId()), details: withLab(json(req('detail')).matches, args.detail), externals: json(req('external')).matches ?? {}, subq: Object.fromEntries(Object.entries(readRecords(runId())).filter(([, r]) => r.cohort === 'with')) });
    // Serverul primește doar `{ slips }` (toate legurile confirmate la vot, FR-021); restul rămâne local, cu motivul.
    writeFileSync(req('out'), JSON.stringify({ slips: body.slips }, null, 2));
    mkdirSync('.bets/tmp', { recursive: true });
    writeFileSync('.bets/tmp/slips-unvoted.json', JSON.stringify(body.unvoted, null, 2));
    for (const u of body.unvoted) process.stderr.write(`nu se publică: ${u.reason}\n`);
    if (body.note) process.stderr.write(`${body.note}\n`);
    out({ slips: body.slips, unvoted: body.unvoted.length, note: body.note });
  },
  async step() {
    const status = req('status');
    if (!['failed', 'blocked_budget'].includes(status)) throw new Error('--status=failed|blocked_budget (unavailable se trimite din fișier, cu tried[])');
    out(await api.step(runId(), req('slug'), req('step'), { agent_id: req('step'), status, schema_version: P.SCHEMA_VERSION, reason: req('reason') }));
  },
  async lineup() {
    const fm = (json(req('external')).matches ?? {})[req('slug')]?.fotmob;
    if (fm?.ok && fm.home?.starters) return out(P.lineupOf(fm));
    // Fără XI FotMob: lotul estimat din meciul precedent (FootyStats), marcat ca estimare.
    const fs = args.footystats ? (json(args.footystats).matches ?? {})[req('slug')] : null;
    return out(fs?.ok ? P.lineupFromEstimate(fs.block) : null);
  },
  'alert-email': async () => out(await api.alertEmail(req('alert'), req('check'), req('message-id'))),
  async post() {
    const body = json(req('file'));
    const posts = {
      council: () => api.council(runId(), req('round'), body, req('agent')),
      validation: () => api.validation(runId(), req('slug'), body, req('agent')),
      resolution: () => api.resolution(runId(), req('slug'), body),
      vote: () => api.vote(runId(), req('slug'), body, req('agent')),
      slips: () => api.slips(runId(), body),
      placed: () => api.placed(req('slip'), body),
      alert: () => api.alert(runId(), body),
      'alert-check': () => api.alertCheck(req('alert'), body),
      'docs-review': () => api.docsReview(runId(), body, req('agent')),
      result: () => api.result(req('slip'), req('leg'), body),
    };
    if (!posts[sub]) throw new Error(`post necunoscut: ${sub}`);
    if (sub === 'council' || sub === 'vote') {
      const botPaths = advisoryEvidence(body, ['/detail/sheet/bots']);
      if (botPaths.length) throw new Error(`predicțiile boților nu sunt dovadă: ${botPaths.join(', ')}; citează calea originală din dosar`);
      const bad = subqEvidence(body);
      if (bad.length) throw new Error(`opinia SubQ nu e dovadă: ${bad.join(', ')}; citează calea originală din dosar`);
      if (sub === 'council' && String(args.round) === '1' && subqRun() && !subqDone()) throw new Error('rulare cu SubQ: întâi pasul `subq` (/speckit-bets-subq)');
    }
    out(await posts[sub]());
  },
  decide: async () => out(await api.decide(runId())),
  'alerts-due': async () => out(await api.alertsDue()),
  'alert-claim': async () => out(await api.alertClaim(req('alert'))),
  async close() {
    const r = await api.close(runId());
    saveDocs((await api.docs(runId())).current); // toate bifele, înainte să uităm rularea
    out(r); forget();
  },
  async abandon() { out(await api.abandon(runId(), req('reason'))); forget(); },
};

async function pushExternal(name, build) {
  const file = json(req('external'));
  const at = file.fetched_at ?? new Date().toISOString();
  await each(await missing(name), (s) => api.step(runId(), s, name, build(file.matches?.[s], { at })));
}

if (!commands[cmd]) { process.stderr.write(`comandă necunoscută: ${cmd ?? ''}\n`); process.exit(2); }
try {
  await commands[cmd]();
} catch (err) {
  process.stderr.write(`${err.message}\n`);
  if (err instanceof BetsError && err.details) process.stderr.write(`${JSON.stringify(err.details)}\n`);
  process.exit(1);
}
