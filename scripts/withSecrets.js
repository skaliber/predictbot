#!/usr/bin/env node
/**
 * Rulează o comandă cu cheile de comunicare în mediu.
 *   node scripts/withSecrets.js node scripts/betslips.js --hours=48
 */
import { spawnSync } from 'node:child_process';
import { loadSecrets } from '../src/lib/secrets.js';

const [cmd, ...args] = process.argv.slice(2);
if (!cmd) { process.stderr.write('Folosire: node scripts/withSecrets.js <comandă> [argumente]\n'); process.exit(2); }
let loaded;
try {
  loaded = loadSecrets();
} catch (err) {
  process.stderr.write(`${err.message}\n`);
  process.exit(1);
}
if (loaded.source === 'server') process.stderr.write(`chei luate de pe server: ${loaded.loaded.join(', ')}\n`);
const r = spawnSync(cmd, args, { stdio: 'inherit', env: loaded.env });
process.exit(r.status ?? 1);
