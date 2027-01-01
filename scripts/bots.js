#!/usr/bin/env node
/**
 * Predicțiile celor 7 boți (spec 011). Fișa le ia singură (`matchDetail.js`); aici se refac sau se arată.
 *
 *   collect --detail=<detail.json>   recitește fișierele crawler-ului, recalculează ce lipsește, scrie `<detail>-bots.json`
 *   show --detail=<detail.json>      secțiunea 12 întreagă, fără rețea
 *
 * `collect` cere cheia: `node scripts/withSecrets.js node scripts/bots.js collect …`. Nu scrie nimic pe server.
 * Dosarul deja trimis se actualizează cu `bets.js push-detail --slug=<slug>` (sau `--resend`), doar înainte de runda 1.
 */
import { existsSync, readFileSync } from 'node:fs';
import { botsFile, botsSection } from '../src/bot/botTable.js';
import { collectFromDetail } from '../src/bot/botSources.js';
import { writeJsonAtomic } from '../src/lib/atomicWrite.js';
import { matchIndex } from '../src/lib/matchInfo.js';

const [cmd, ...rest] = process.argv.slice(2);
const args = Object.fromEntries(rest.filter((s) => s.startsWith('--')).map((s) => { const t = s.slice(2); const i = t.indexOf('='); return i < 0 ? [t, true] : [t.slice(0, i), t.slice(i + 1)]; }));
const json = (f) => JSON.parse(readFileSync(f, 'utf8'));

try {
  if (!['collect', 'show'].includes(cmd) || typeof args.detail !== 'string') throw new Error('folosire: node scripts/bots.js collect|show --detail=<detail.json>');
  const detail = json(args.detail);
  const file = botsFile(args.detail);
  if (cmd === 'collect') {
    const collected = await collectFromDetail(detail);
    writeJsonAtomic(file, collected);
    const n = Object.values(collected.matches);
    process.stderr.write(`bots: ${n.length} meciuri, ${n.filter((e) => e.status === 'ok').length} complete → ${file}\n`);
    if (collected.source.status === 'failed') process.stderr.write(`bots: ${collected.source.reason}\n`);
  } else {
    process.stdout.write(`${botsSection({ collected: existsSync(file) ? json(file) : null, index: matchIndex(detail), full: true }).md}\n`);
  }
} catch (err) {
  process.stderr.write(`${err.message}\n`);
  process.exitCode = 1;
}
