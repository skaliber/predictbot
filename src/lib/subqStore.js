/** Fișierele locale ale rulărilor cu SubQ: data/subq/<rulare>/<meci>.json. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

export const SUBQ_ROOT = 'data/subq';
export const runDir = (runId, root = SUBQ_ROOT) => path.join(root, String(runId));

export function activeState(file = '.bets/active-run.json') {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}

export function readRecords(runId, root = SUBQ_ROOT) {
  const dir = runDir(runId, root);
  if (!existsSync(dir)) return {};
  return Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.json') && !f.startsWith('_'))
    .map((f) => { const r = JSON.parse(readFileSync(path.join(dir, f), 'utf8')); return [r.slug, r]; }));
}

export const pushedFile = (runId, root = SUBQ_ROOT) => path.join(runDir(runId, root), '_pushed.json');
