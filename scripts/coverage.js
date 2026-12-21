#!/usr/bin/env node
/**
 * Matricea de acoperire pe familii de piețe (spec 005, FR-014..FR-017).
 *   node scripts/coverage.js --features=<run-features.json> [--probe=<route-probe.json>] [--markdown | --json]
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { coverageMatrix, coverageSummary, coverageMarkdown } from '../src/bot/coverageMatrix.js';

export const USAGE = 'Utilizare: node scripts/coverage.js --features=<fișier> [--probe=<fișier>] [--markdown | --json]';

function main(argv) {
  const args = Object.fromEntries(argv.filter((a) => a.startsWith('--')).map((a) => { const [k, ...v] = a.slice(2).split('='); return [k, v.length ? v.join('=') : true]; }));
  if (typeof args.features !== 'string') { process.stderr.write(`Lipsește --features.\n${USAGE}\n`); return 2; }
  const rows = JSON.parse(readFileSync(args.features, 'utf8'));
  const probe = typeof args.probe === 'string' ? JSON.parse(readFileSync(args.probe, 'utf8')) : null;
  const matrix = coverageMatrix(rows, { probe });
  const summary = coverageSummary(matrix);
  if (args.json) { process.stdout.write(`${JSON.stringify({ summary, matrix }, null, 1)}\n`); return 0; }
  const nf = (n) => n.toLocaleString('ro-RO');
  process.stdout.write(`${coverageMarkdown(matrix)}\n**${nf(summary.no_second_source_rows)} de rânduri (${summary.pct_no_second_source}%)** din ${nf(summary.total_rows)} aparțin familiilor fără a doua sursă; candidați: ${summary.candidates} (${summary.sigur} siguri, ${summary.valoare} valoare).\n`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
