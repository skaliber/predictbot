#!/usr/bin/env node
/**
 * `node --check` pe fiecare .js din src/, scripts/, tests/ și din skill-uri.
 * Înainte verifica doar src/index.js, iar o eroare de sintaxă din scripts/ scăpa.
 * Fără glob-ul lui Node 22 (serverul are Node 20).
 */
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const roots = ['src', 'scripts', 'tests', '.claude/skills/bets'];
const files = [];
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) { if (f !== 'node_modules') walk(p); } else if (p.endsWith('.js')) files.push(p);
  }
};
for (const r of roots) { try { walk(r); } catch { /* director lipsă */ } }
const bad = files.filter((f) => spawnSync(process.execPath, ['--check', f], { stdio: 'inherit' }).status !== 0);
process.stderr.write(`lint: ${files.length} fișiere, ${bad.length} cu erori\n`);
process.exit(bad.length ? 1 : 0);
