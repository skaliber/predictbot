#!/usr/bin/env node
/**
 * Builderele PredictCamp (spec 006). Fișa le ia singură (`matchDetail.js`); aici se recitesc, se arată și se reglează.
 *
 *   collect --detail=<detail.json>     recitește builderele meciurilor din fișă în `<detail>-builders.json` (prețuri și selecții noi)
 *   show --detail=<detail.json> [--pipeline=data/pipeline/<data>] [--external=scores24-<data>.json]     secțiunea, fără rețea
 *   settle     reglează din /matches/{slug}/stats ce s-a jucat (data/builders/)
 *   report     rata observată față de șansa declarată
 *
 * Cheia vine din mediu: `node scripts/withSecrets.js node scripts/builders.js …` (`show` și `report` nu cer cheie).
 * Nu scrie nimic pe server.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import * as api from '../src/dataFetcher.js';
import { attachBuilders, buildersFile, buildersSection, collectBuilders } from '../src/bot/matchBuilders.js';
import { writeJsonAtomic } from '../src/lib/atomicWrite.js';
import { readStore, resultsMarkdown, saveBuilders, settleBuilders, summarizeBuilders } from '../src/bot/builderResults.js';

const [cmd, ...rest] = process.argv.slice(2);
const args = Object.fromEntries(rest.filter((s) => s.startsWith('--')).map((s) => { const t = s.slice(2); const i = t.indexOf('='); return i < 0 ? [t, true] : [t.slice(0, i), t.slice(i + 1)]; }));
const req = (k) => { if (typeof args[k] !== 'string' || !args[k]) throw new Error(`lipsește --${k}=`); return args[k]; };
const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
const print = (s) => process.stdout.write(`${s}\n`);

const commands = {
  async collect() {
    const file = req('detail');
    const detail = json(file);
    const matches = Object.entries(detail.matches ?? {}).filter(([, d]) => !d.error).map(([slug, d]) => ({ slug, kickoff: d.match?.kickoff ?? null }));
    const collected = await collectBuilders({ sources: api, matches });
    writeJsonAtomic(buildersFile(file), collected);
    const ok = Object.values(collected.matches).filter((b) => b.status === 'ok').length;
    print(JSON.stringify({ matches: matches.length, with_builder: ok, saved: saveBuilders(attachBuilders(detail, collected)) }));
  },
  async show() {
    const records = args.pipeline ? Object.fromEntries(readdirSync(req('pipeline')).filter((f) => f.endsWith('.json') && f !== 'index.json').map((f) => { const r = json(path.join(args.pipeline, f)); return [r.slug, r]; })) : {};
    const bf = buildersFile(req('detail'));
    print(buildersSection({ detail: attachBuilders(json(req('detail')), existsSync(bf) ? json(bf) : null), records, externals: args.external ? json(req('external')).matches ?? {} : {} }).md);
  },
  async settle() {
    const r = await settleBuilders({ sources: api });
    for (const e of [...r.notes, ...r.errors]) process.stderr.write(`${e}\n`);
    print(`${r.checked} meciuri verificate\n\n${resultsMarkdown(summarizeBuilders(readStore()))}`);
    if (r.errors.length) process.exitCode = 1;
  },
  async report() { print(resultsMarkdown(summarizeBuilders(readStore()))); },
};

if (!commands[cmd]) { process.stderr.write('Folosire: node scripts/builders.js collect|show --detail=<detail.json> | settle | report\n'); process.exit(2); }
try { await commands[cmd](); } catch (err) { process.stderr.write(`${err.message}\n`); process.exitCode = 1; }
