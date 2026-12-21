#!/usr/bin/env node
/**
 * Clasa de date pe meci și profilul de date pe ligă (spec 005).
 *
 *   node scripts/dataTiers.js --features=<run-features.json> --markdown
 *   node scripts/dataTiers.js --features=<run-features.json> --calibrate --write   # o singură dată: scrie config/data-tiers.json
 *
 * Fără `--write` doar tipărește. Cuartilele se calculează pe meciurile CU fișă și se îngheață în config.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CONFIG, loadTierConfig, matchDataScore, leagueProfiles, calibrateQuartiles, hasSheet, CONFIG_PATH,
} from '../src/bot/dataTier.js';
import { leagueLabel, mdCell } from '../src/lib/matchInfo.js';

export const USAGE = `Utilizare: node scripts/dataTiers.js --features=<fișier> [--calibrate [--write]] [--markdown] [--json]
  --features   rânduri run-features (scripts/runFeatures.js sau fișierul comis din specs/005-…/data)
  --calibrate  calculează cuartilele pe meciurile cu fișă
  --write      cu --calibrate: scrie config/data-tiers.json (valorile se îngheață; refuză dacă există deja cuartile, fără --force)
  --markdown   tabelul profilului ligilor; --json: ieșire JSON`;

/** Config calibrat din rânduri: cuartile + ponderi + fereastra de clasă. */
export function calibrate(rows, date = new Date().toISOString().slice(0, 10)) {
  const scores = rows.filter(hasSheet).map((r) => matchDataScore(r, DEFAULT_CONFIG).score);
  const q = calibrateQuartiles(scores, date);
  return {
    version: '1', calibrated_at: date, n_matches: q.n, min_league_matches: 3,
    quartiles: { q1: q.q1, median: q.median, q3: q.q3 },
    weights: { ...DEFAULT_CONFIG.weights }, tier_window_pp: DEFAULT_CONFIG.tier_window_pp,
  };
}

const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '—');

/** Tabelul profilului ligilor, cele mai bune întâi; liga cu țara în față, niciodată slug. */
export function profileMarkdown(profiles) {
  const list = [...profiles.values()].sort((a, b) => (b.score_mean ?? 0) - (a.score_mean ?? 0));
  const out = ['| Liga (țara) | Meciuri | Clasă | Scor mediu | Granular PC % | scores24 % | FotMob % | Surse 1X2 | Bet365 % | Cotă reală % |', '|---|---|---|---|---|---|---|---|---|---|'];
  for (const p of list) {
    out.push(`| ${mdCell(leagueLabel(p.league, { slug: p.slug_sample }))} | ${p.n_matches} | ${p.tier} | ${f1(p.score_mean)} | ${f1(p.granular_pc_pct)} | ${f1(p.granular_s24_pct)} | ${f1(p.fotmob_pct)} | ${f1(p.sources_1x2_mean)} | ${f1(p.bet365_pct)} | ${f1(p.odds_1x2_real_pct)} |`);
  }
  return out.join('\n');
}

function main(argv) {
  const args = Object.fromEntries(argv.filter((a) => a.startsWith('--')).map((a) => { const [k, v] = a.slice(2).split('='); return [k, v ?? true]; }));
  if (args.help) { process.stdout.write(`${USAGE}\n`); return 0; }
  if (typeof args.features !== 'string') { process.stderr.write(`Lipsește --features.\n${USAGE}\n`); return 2; }
  const rows = JSON.parse(readFileSync(args.features, 'utf8')).filter((r) => !r.err);
  let config = loadTierConfig();
  if (args.calibrate) {
    config = { ...DEFAULT_CONFIG, ...calibrate(rows) };
    process.stderr.write(`cuartile: ${JSON.stringify(config.quartiles)} pe ${config.n_matches} meciuri\n`);
    if (args.write) {
      const existing = existsSync(CONFIG_PATH) ? JSON.parse(readFileSync(CONFIG_PATH, 'utf8')) : null;
      if (existing?.quartiles && !args.force) { process.stderr.write(`Refuz: ${fileURLToPath(CONFIG_PATH)} are deja cuartile înghețate (R1). Folosește --force pentru recalibrare explicită.\n`); return 2; }
      writeFileSync(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`); process.stderr.write(`scris ${fileURLToPath(CONFIG_PATH)}\n`);
    }
  }
  const profiles = leagueProfiles(rows, config);
  if (args.json) process.stdout.write(`${JSON.stringify({ config, profiles: [...profiles.values()] }, null, 1)}\n`);
  else if (args.markdown || !args.calibrate) process.stdout.write(`${profileMarkdown(profiles)}\n`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
