#!/usr/bin/env node
/**
 * CLI-ul slice-urilor /speckit-bets-*. Cheia vine din mediu: rulează prin
 * `node scripts/withSecrets.js node scripts/bets.js …`.
 *
 *   open --from=<ISO> --to=<ISO> [--slugs=a,b]     deschide rularea (serverul face lista)
 *   status | next | report | history --slug=S      citiri (rularea activă sau --run=N)
 *   dossier --role=council|validator|voter [--round=1] [--member=c1] [--slug=S]
 *   push-engine --report=r.json
 *   push-detail --detail=d.json
 *   push-scores24|push-fotmob|push-news --external=scores24-<data>.json
 *   push-odds --report=r.json --external=s.json [--manual=odds.json] [--bet365=5dollar.json] [--playerelo=p.json]
 *   push-markets --pipeline=data/pipeline/<data>
 *   push-shortlist --council=council-<data>.json
 *   post <council|validation|resolution|vote|slips|placed|alert|alert-check|result> --file=f.json
 *        [--slug=S] [--round=1] [--slip=N] [--leg=N] [--alert=N]
 *   decide | alerts-due | alert-claim --alert=N | close | abandon --reason="…"
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createBetsClient, BetsError } from '../src/lib/betsApi.js';
import * as P from '../src/bot/betsPayloads.js';

const [cmd, ...rest] = process.argv.slice(2);
const args = Object.fromEntries(rest.filter((s) => s.startsWith('--')).map((s) => { const t = s.slice(2); const i = t.indexOf('='); return i < 0 ? [t, true] : [t.slice(0, i), t.slice(i + 1)]; }));
const sub = rest.find((s) => !s.startsWith('--'));
const ACTIVE = '.bets/active-run.json';
const req = (k) => { if (typeof args[k] !== 'string' || !args[k]) throw new Error(`lipsește --${k}=`); return args[k]; };
const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
const runId = () => args.run ?? (existsSync(ACTIVE) ? json(ACTIVE).run_id : (() => { throw new Error('nicio rulare activă: bets.js open sau --run=N'); })());
const out = (v) => process.stdout.write(`${JSON.stringify(v, null, 2)}\n`);
const api = createBetsClient();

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
const runSlugs = async () => (await api.status(runId())).matches.filter((m) => m.data_status !== 'ruled_out').map((m) => m.slug);

const commands = {
  async open() {
    const from = req('from'); const to = req('to');
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const slugs = typeof args.slugs === 'string' ? args.slugs.split(',') : null;
    const r = await api.openRun({ idempotency_key: `${from}|${to}|${slugs?.join(',') ?? '*'}`, window_from: from, window_to: to,
      flow_version: P.SCHEMA_VERSION, code_sha: sha, ...(slugs ? { scope_slugs: slugs } : {}) });
    mkdirSync('.bets', { recursive: true });
    writeFileSync(ACTIVE, JSON.stringify({ run_id: r.run_id, opened_at: new Date().toISOString() }));
    out(r);
  },
  status: async () => out(await api.status(runId())),
  next: async () => out(await api.next(runId())),
  report: async () => out(await api.report(runId())),
  history: async () => out(await api.history(runId(), req('slug'))),
  dossier: async () => out(await api.dossier(runId(), Object.fromEntries(['role', 'round', 'member', 'slug'].filter((k) => args[k]).map((k) => [k, args[k]])))),
  async 'push-engine'() {
    const r = json(req('report'));
    const by = new Map([...(r.candidates ?? []), ...(r.excluded ?? [])].map((c) => [c.slug, c]));
    await each(await runSlugs(), (s) => api.step(runId(), s, 'engine', by.has(s) ? P.engineStep(by.get(s))
      : { agent_id: 'engine', status: 'failed', schema_version: P.SCHEMA_VERSION, reason: 'meciul nu e în raportul motorului' }));
  },
  async 'push-detail'() {
    const d = json(req('detail')).matches ?? {};
    await each(await runSlugs(), (s) => api.step(runId(), s, 'detail', P.detailStep(d[s])));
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
    const pe = args.playerelo ? json(args.playerelo).matches ?? {} : {};
    const at = new Date().toISOString();
    await each(await runSlugs(), (s) => api.step(runId(), s, 'odds', P.oddsStep({ candidate: by.get(s), external: ext[s], manual: manual[s], bet365: bet365[s] ?? null, playerElo: pe[s] ?? null, at })));
  },
  async 'push-markets'() {
    const dir = req('pipeline');
    const records = new Map(readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'index.json').map((f) => { const r = json(path.join(dir, f)); return [r.slug, r]; }));
    await each(await runSlugs(), (s) => { if (!records.has(s)) throw new Error('lipsește din pipeline'); return api.markets(runId(), s, P.marketsBody(records.get(s))); });
  },
  'push-shortlist': async () => out(await api.shortlist(runId(), P.shortlistBody(json(req('council'))))),
  async post() {
    const body = json(req('file'));
    const posts = {
      council: () => api.council(runId(), req('round'), body),
      validation: () => api.validation(runId(), req('slug'), body),
      resolution: () => api.resolution(runId(), req('slug'), body),
      vote: () => api.vote(runId(), req('slug'), body),
      slips: () => api.slips(runId(), body),
      placed: () => api.placed(req('slip'), body),
      alert: () => api.alert(runId(), body),
      'alert-check': () => api.alertCheck(req('alert'), body),
      result: () => api.result(req('slip'), req('leg'), body),
    };
    if (!posts[sub]) throw new Error(`post necunoscut: ${sub}`);
    out(await posts[sub]());
  },
  decide: async () => out(await api.decide(runId())),
  'alerts-due': async () => out(await api.alertsDue()),
  'alert-claim': async () => out(await api.alertClaim(req('alert'))),
  async close() { out(await api.close(runId())); rmSync(ACTIVE, { force: true }); },
  async abandon() { out(await api.abandon(runId(), req('reason'))); rmSync(ACTIVE, { force: true }); },
};

async function pushExternal(name, build) {
  const file = json(req('external'));
  const at = file.fetched_at ?? new Date().toISOString();
  await each(await runSlugs(), (s) => api.step(runId(), s, name, build(file.matches?.[s], { at })));
}

if (!commands[cmd]) { process.stderr.write(`comandă necunoscută: ${cmd ?? ''}\n`); process.exit(2); }
try {
  await commands[cmd]();
} catch (err) {
  process.stderr.write(`${err.message}\n`);
  if (err instanceof BetsError && err.details) process.stderr.write(`${JSON.stringify(err.details)}\n`);
  process.exit(1);
}
