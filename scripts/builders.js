#!/usr/bin/env node
/**
 * Builderele PredictCamp (spec 006). Fișa le ia singură (`matchDetail.js`); aici se recitesc, se arată și se reglează.
 *
 *   collect --detail=<detail.json>     recitește builderele meciurilor din fișă și le scrie în ea (prețuri și selecții noi)
 *   show --detail=<detail.json> [--pipeline=data/pipeline/<data>] [--external=scores24-<data>.json]     secțiunea, fără rețea
 *   settle     reglează din /matches/{slug}/stats ce s-a jucat (data/builders/)
 *   report     rata observată față de șansa declarată
 *
 * Cheia vine din mediu: `node scripts/withSecrets.js node scripts/builders.js …` (`show` și `report` nu cer cheie).
 * Nu scrie nimic pe server.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as api from '../src/dataFetcher.js';
import { attachBuilders, buildersSection, collectBuilders } from '../src/bot/matchBuilders.js';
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
    attachBuilders(detail, await collectBuilders({ sources: api, matches }));
    writeFileSync(file, JSON.stringify(detail, null, 2));
    const ok = matches.filter((m) => detail.matches[m.slug].builder.status === 'ok').length;
    print(JSON.stringify({ matches: matches.length, with_builder: ok, saved: saveBuilders(detail) }));
  },
  async show() {
    const records = args.pipeline ? Object.fromEntries(readdirSync(req('pipeline')).filter((f) => f.endsWith('.json') && f !== 'index.json').map((f) => { const r = json(path.join(args.pipeline, f)); return [r.slug, r]; })) : {};
    print(buildersSection({ detail: json(req('detail')), records, externals: args.external ? json(req('external')).matches ?? {} : {} }).md);
  },
  async settle() {
    const r = await settleBuilders({ sources: api });
    for (const e of r.errors) process.stderr.write(`${e}\n`);
    print(`${r.checked} meciuri verificate\n\n${resultsMarkdown(summarizeBuilders(readStore()))}`);
    if (r.errors.length) process.exitCode = 1;
  },
  async report() { print(resultsMarkdown(summarizeBuilders(readStore()))); },
};

if (!commands[cmd]) { process.stderr.write('Folosire: node scripts/builders.js collect|show --detail=<detail.json> | settle | report\n'); process.exit(2); }
try { await commands[cmd](); } catch (err) { process.stderr.write(`${err.message}\n`); process.exitCode = 1; }
