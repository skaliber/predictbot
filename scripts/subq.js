#!/usr/bin/env node
/**
 * A doua opinie SubQ pentru rularea activă (specs/003-subq-advisory).
 *   node scripts/withSecrets.js node scripts/subq.js check
 *   … subq.js ask --detail=detail.json --external=scores24.json [--refresh]
 *   … subq.js table [--run=N]      comparația pe deciziile rulării
 *   … subq.js report               Brier / acuratețe pe toate rulările cu rezultate
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createSubqClient, SNAP, SAVANT } from '../src/lib/subq.js';
import { loadSubqKey } from '../src/lib/secrets.js';
import * as S from '../src/bot/subq.js';
import { teamsOf } from '../src/bot/teamData.js';
import { createBetsClient } from '../src/lib/betsApi.js';
import { getMatch, getTeam, getTeamStats, getTeamTrends } from '../src/dataFetcher.js';
import { activeState, runDir, readRecords, SUBQ_ROOT } from '../src/lib/subqStore.js';

const [cmd, ...rest] = process.argv.slice(2);
const args = Object.fromEntries(rest.filter((s) => s.startsWith('--')).map((s) => { const t = s.slice(2); const i = t.indexOf('='); return i < 0 ? [t, true] : [t.slice(0, i), t.slice(i + 1)]; }));
const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
const out = (v) => process.stdout.write(`${typeof v === 'string' ? v : JSON.stringify(v, null, 2)}\n`);
const runId = () => args.run ?? activeState()?.run_id ?? (() => { throw new Error('nicio rulare activă: --run=N'); })();
const client = () => createSubqClient({ apiKey: loadSubqKey() });

async function pool(items, size, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: size }, async () => { while (queue.length) await fn(queue.shift()); }));
}

const commands = {
  async check() {
    const models = await client().models();
    const missing = [SNAP, SAVANT].filter((m) => !models.includes(m));
    if (missing.length) throw new Error(`modele indisponibile pentru cheie: ${missing.join(', ')}`);
    out({ ok: true, models: [SNAP, SAVANT] });
  },
  async ask() {
    const id = runId();
    const state = activeState();
    const detail = json(args.detail).matches ?? {};
    const external = json(args.external).matches ?? {};
    const run = await createBetsClient().status(id);
    const matches = run.matches.filter((m) => m.data_status !== 'ruled_out');
    const dir = runDir(id);
    mkdirSync(dir, { recursive: true });
    const api = client();
    const cache = new Map();
    const previous = readRecords(id);
    const items = [];
    const failed = [];
    // Fiecare meci se salvează imediat: o întrerupere nu pierde ce s-a primit.
    const save = (slug, record) => { previous[slug] = record; writeFileSync(path.join(dir, `${slug}.json`), JSON.stringify(record, null, 2)); };
    const head = (slug) => ({ slug, run_id: id, cohort: S.cohortOf(id, slug, { all: state?.subq_all }), asked_at: new Date().toISOString() });
    for (const m of matches) {
      try {
        const teams = await teamsOf(m, { getTeam, getTeamTrends, getTeamStats }, cache);
        items.push({ slug: m.slug, match: m, input: S.buildInput({ detail: detail[m.slug], teams, external: external[m.slug] }) });
      } catch (err) {
        failed.push({ slug: m.slug, error: err.message });
        const gone = { status: 'unavailable', reason: err.message };
        // O eroare trecătoare la reluare nu șterge răspunsurile deja primite.
        if (!previous[m.slug]?.input_sha256) save(m.slug, { ...head(m.slug), snap: gone, savant: gone });
      }
    }
    await pool(items, 4, async (i) => {
      const hash = S.inputHash(i.input);
      const old = previous[i.slug];
      if (!args.refresh && old?.input_sha256 === hash && old.snap?.status === 'ok' && old.savant?.status === 'ok') return;
      save(i.slug, { ...head(i.slug), input_sha256: hash, ...(await S.askMatch(api, { match: i.match, input: i.input })) });
      process.stderr.write(`subq ${i.slug}: snap ${previous[i.slug].snap.status}, savant ${previous[i.slug].savant.status}\n`);
    });
    // Doar grupul `with`: o notă între meciuri nu trebuie să vorbească despre unul de control.
    const treated = items.filter((i) => previous[i.slug].cohort === 'with');
    const slate = treated.length ? await S.askSlate(api, treated) : { status: 'unavailable', reason: 'niciun meci în grupul with', notes: [] };
    for (const i of treated) save(i.slug, { ...previous[i.slug], slate_notes: slate.notes.filter((n) => n.slug === i.slug) });
    const count = (k) => items.filter((i) => previous[i.slug][k].status === 'ok').length;
    out({ run_id: id, matches: matches.length, asked: items.length, snap_ok: count('snap'), savant_ok: count('savant'), slate: slate.status,
      with: treated.length, unavailable: failed });
  },
  async table() {
    const id = runId();
    const records = readRecords(id);
    const report = await createBetsClient().report(id);
    const by = Object.fromEntries(report.matches.map((m) => [m.slug, m]));
    const cell = (v) => (Number.isFinite(v) ? `${Math.round(v * 100)}%` : '—');
    const lines = ['| Ora (RO) | Liga | Meci | Pick | Final | Snap | Savant | Dosar |', '|---|---|---|---|---|---|---|---|'];
    const sorted = [...report.decisions].sort((a, b) => Date.parse(by[a.slug].kickoff_at) - Date.parse(by[b.slug].kickoff_at));
    for (const d of sorted) {
      const m = by[d.slug];
      const r = records[d.slug];
      const hour = new Date(m.kickoff_at).toLocaleTimeString('ro-RO', { timeZone: 'Europe/Bucharest', hour: '2-digit', minute: '2-digit' });
      const p = (src) => S.rowsOf(r, src).find((x) => x.selection === d.selection)?.prob;
      lines.push(`| ${hour} | ${m.league} | ${m.home} – ${m.away} | ${d.selection} | ${cell(d.final_prob)} (${d.verdict}) | ${cell(p('snap'))} | ${cell(p('savant'))} | ${r?.cohort === 'with' ? 'cu SubQ' : 'control'} |`);
    }
    out(lines.join('\n'));
  },
  async report() {
    const api = createBetsClient();
    const runs = existsSync(SUBQ_ROOT) ? readdirSync(SUBQ_ROOT) : [];
    const rows = [];
    let pending = 0;
    for (const id of runs) {
      for (const [slug, r] of Object.entries(readRecords(id))) {
        const m = await getMatch(slug).then((x) => x?.data ?? x);
        if (m?.status !== 'FINISHED' || !Number.isFinite(m.score_home)) { pending += 1; continue; }
        const h = await api.history(id, slug);
        const last = h.rounds?.at(-1)?.positions?.filter((p) => !p.superseded) ?? [];
        // `votes[]` e grupat pe versiunea fiecărui votant, nu pe rundă: se adună toate cele valabile.
        const ballots = (h.votes ?? []).flatMap((v) => v.ballots).filter((b) => !b.superseded);
        rows.push({ cohort: r.cohort, score: { home: m.score_home, away: m.score_away }, sources: {
          snap: S.rowsOf(r, 'snap'), savant: S.rowsOf(r, 'savant'),
          consiliu: last.flatMap((p) => p.picks ?? []).map(({ selection, prob }) => ({ selection, prob })),
          votanti: ballots.flatMap((b) => Object.entries(b.probs ?? {}).map(([selection, prob]) => ({ selection, prob }))),
        } });
      }
    }
    // `scores`: fiecare sursă pe selecțiile ei; `paired`: doar selecțiile comune, comparabile între surse.
    out({ matches: rows.length, pending, scores: S.scoreSources(rows), paired: Object.fromEntries(S.PAIRS.map((p) => [p.join('-'), S.scoreSources(S.paired(rows, p))])) });
  },
};

if (!commands[cmd]) { process.stderr.write(`comandă necunoscută: ${cmd ?? ''}\n`); process.exit(2); }
try {
  await commands[cmd]();
} catch (err) {
  process.stderr.write(`${err.message}\n`);
  process.exit(1);
}
