#!/usr/bin/env node
/**
 * Riscul de echipă la reverificare, pe ORICE piață (src/bot/lineupCheck.js, `lineupRisk`).
 *
 *   node scripts/lineupRisk.js --selection="Under 4.5" --baseline=alert.json --observed=check.json \
 *        [--picked-side=home|away] [--stake=50 --odds=1.16 --prob-now=0.8 --offered=55]
 *
 * `--baseline` / `--observed`: JSON cu `lineup: {home:{formation,starters}, away:{…}}` (forma din
 * alert.json / alert-check.json) sau direct `{home, away}`. Ieșirea e JSON pe stdout; `cashout.verdict`
 * apare doar când dai miza, cota pusă, șansa recalculată și oferta casei.
 */
import { readFileSync } from 'node:fs';
import { lineupRisk, cashoutVerdict } from '../src/bot/lineupCheck.js';

const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const lineupOf = (file) => {
  const j = JSON.parse(readFileSync(file, 'utf8'));
  return j.observed?.lineup ?? j.baseline?.lineup ?? j.lineup ?? j;
};

const selection = arg('selection');
if (!selection || !arg('baseline') || !arg('observed')) {
  console.error('folosire: lineupRisk.js --selection="Under 4.5" --baseline=<json> --observed=<json> [--picked-side=home|away] [--stake= --odds= --prob-now= --offered=]');
  process.exit(2);
}
const out = lineupRisk({ selection, pickedSide: arg('picked-side') ?? null, baseline: lineupOf(arg('baseline')), observed: lineupOf(arg('observed')) });
if (arg('offered') || arg('prob-now')) {
  out.cashout.verdict = cashoutVerdict({ stake: Number(arg('stake')), placedOdds: Number(arg('odds')), probNow: Number(arg('prob-now')), offered: Number(arg('offered')) });
}
console.log(JSON.stringify(out, null, 2));
