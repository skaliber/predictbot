#!/usr/bin/env node
/**
 * Matricea de acoperire pe familii de piețe (spec 005, FR-014..FR-017).
 *   node scripts/coverage.js --features=<run-features.json> [--probe=<route-probe.json>] [--markdown | --json]
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { coverageMatrix, coverageSummary, coverageMarkdown, unusedFields } from '../src/bot/coverageMatrix.js';

export const USAGE = 'Utilizare: node scripts/coverage.js --features=<fișier> [--totals=<fișier>] [--trends=<fișier>] [--lab=<fișier>] [--markdown | --json]\n  --totals: un răspuns /totals sau o listă de răspunsuri / rezumate de probă (nota despre Cornere); --trends, --lab: câte un răspuns (câmpuri nefolosite, FR-014)';

function main(argv) {
  const args = Object.fromEntries(argv.filter((a) => a.startsWith('--')).map((a) => { const [k, ...v] = a.slice(2).split('='); return [k, v.length ? v.join('=') : true]; }));
  if (typeof args.features !== 'string') { process.stderr.write(`Lipsește --features.\n${USAGE}\n`); return 2; }
  const rows = JSON.parse(readFileSync(args.features, 'utf8'));
  const read = (k) => (typeof args[k] === 'string' ? JSON.parse(readFileSync(args[k], 'utf8')) : null);
  const totals = read('totals');
  const totalsSamples = totals ? (Array.isArray(totals) ? totals : [totals]) : null;
  const matrix = coverageMatrix(rows, { totalsSamples });
  const unused = unusedFields({ totals: totalsSamples?.[0]?.totals ? totalsSamples[0] : null, cornerCardTrends: read('trends'), lab: read('lab') });
  const summary = coverageSummary(matrix);
  if (args.json) { process.stdout.write(`${JSON.stringify({ summary, matrix, unused_fields: unused }, null, 1)}\n`); return 0; }
  const nf = (n) => n.toLocaleString('ro-RO');
  process.stdout.write(`${coverageMarkdown(matrix)}\n**${nf(summary.no_second_source_rows)} de rânduri (${summary.pct_no_second_source}%)** din ${nf(summary.total_rows)} aparțin familiilor fără a doua sursă; candidați: ${summary.candidates} (${summary.sigur} siguri, ${summary.valoare} valoare).\n`);
  if (unused.length) process.stdout.write(`\n**Câmpuri nefolosite (FR-014):**\n${unused.map((u) => `- ${u.route} \`${u.field}\`${u.reason ? ` (${u.reason})` : ''}`).join('\n')}\n`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
