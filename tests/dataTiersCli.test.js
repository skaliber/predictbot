import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { calibrate, profileMarkdown } from '../scripts/dataTiers.js';
import { leagueProfiles, DEFAULT_CONFIG } from '../src/bot/dataTier.js';

const FEATURES = 'specs/005-data-led-weighing/data/run-features-1-26.json';

test('profileMarkdown: coloanele cerute, liga cu țara în față, fără slug', () => {
  const rows = JSON.parse(readFileSync(FEATURES, 'utf8'));
  const md = profileMarkdown(leagueProfiles(rows, { ...DEFAULT_CONFIG, ...calibrate(rows, '2026-12-21') }));
  const [head] = md.split('\n');
  assert.equal(head, '| Liga (țara) | Meciuri | Clasă | Scor mediu | Granular PC % | scores24 % | FotMob % | Surse 1X2 | Bet365 % | Cotă reală % |');
  assert.match(md, /Spania – La Liga/);
  assert.doesNotMatch(md, /-vs-/);
});

test('calibrate: cuartile pe meciurile cu fișă, ponderi și fereastra', () => {
  const rows = JSON.parse(readFileSync(FEATURES, 'utf8'));
  const c = calibrate(rows, '2026-12-21');
  assert.equal(c.n_matches, 250);
  assert.equal(c.tier_window_pp, 10);
  assert.equal(c.thresholds, undefined);
  assert.deepEqual(Object.keys(c.quartiles), ['q1', 'median', 'q3']);
});

test('CLI: fără --features ieșire 2; fără --write nu scrie nimic', () => {
  const before = readFileSync('config/data-tiers.json', 'utf8');
  assert.equal(spawnSync(process.execPath, ['scripts/dataTiers.js']).status, 2);
  const r = spawnSync(process.execPath, ['scripts/dataTiers.js', `--features=${FEATURES}`, '--calibrate', '--markdown'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Liga \(țara\)/);
  assert.equal(readFileSync('config/data-tiers.json', 'utf8'), before);
});

test('CLI: --calibrate --write refuză peste cuartile înghețate, fără --force', () => {
  const before = readFileSync('config/data-tiers.json', 'utf8');
  const r = spawnSync(process.execPath, ['scripts/dataTiers.js', `--features=${FEATURES}`, '--calibrate', '--write'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /înghețate/);
  assert.equal(readFileSync('config/data-tiers.json', 'utf8'), before);
});
