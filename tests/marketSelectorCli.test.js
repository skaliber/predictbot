import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { selectorInput } from '../src/bot/marketSelector.js';

const script = new URL('../scripts/marketSelector.js', import.meta.url).pathname;
const line = (freq, calibrated = true) => ({ freq_pct: freq, raw_pct: freq, calibrated, n: 20, one_sided: false });

test('scripts/marketSelector: scrie picks-<data>.json din selector; rotația și cotele scores24 se aplică', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'selector-'));
  const input = selectorInput({
    slug: 'juve-x', match: { home: 'Juventus', away: 'Pafos' },
    dc: { lambda_home: 2.2, lambda_away: 0.6 }, own: { home: 2.0, away: 0.7 },
    sheet: { source: 'predictcamp', goals_usable: true, markets: { 'Over 1.5': line(80), 'Under 4.5': line(88), 'Corners Over 8.5': line(70, false) } },
    cornersInput: { home: { for: 6.5, against: 3, n: 10 }, away: { for: 3.5, against: 6, n: 10 } },
    market1x2: [1.3, 5.5, 9],
  });
  const report = { candidates: [{ slug: 'juve-x', match: input.match, selector_input: input }], excluded: [{ slug: 'early', match: { home: 'C', away: 'D' }, flags: [{ code: 'NO_ENSEMBLE', severity: 'exclude' }] }] };
  const ext = { matches: { 'juve-x': { found: true, teams: { home: 'Juventus', away: 'Pafos' }, rotation: [{ team: 'home', changes: 8 }],
    picks: [{ raw: 'Juventus to win', odds: 1.35 }, { raw: 'Total corners Over 8.5', odds: 1.6 }] } } };
  fs.writeFileSync(path.join(dir, 'r.json'), JSON.stringify(report));
  fs.writeFileSync(path.join(dir, 'e.json'), JSON.stringify(ext));
  const r = spawnSync(process.execPath, [script, `--report=${path.join(dir, 'r.json')}`, `--external=${path.join(dir, 'e.json')}`, '--date=2026-12-10', `--dir=${dir}`, '--write'], { encoding: 'utf8', timeout: 20000 });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  const picks = JSON.parse(fs.readFileSync(path.join(dir, 'picks-2026-12-10.json'), 'utf8'));
  assert.ok(!fs.existsSync(path.join(dir, 'picks-2026-12-10.json.tmp')));
  const m = out.matches.find((x) => x.slug === 'juve-x');
  // Juventus cu 8 schimbări: nicio piață de rezultat pe gazde
  assert.ok(!picks.some((p) => ['1', '1X', 'DNB 1'].includes(p.selection) || /^AH 1 /.test(p.selection)));
  assert.match(out.notes.join(' '), /rotație masivă pe home/);
  assert.ok(m.decisions.length > 0);
  // cota scores24 pe cornere a ajuns în carte
  assert.ok(picks.every((p) => p.odds === 0 || p.odds > 1));
  assert.equal(out.matches.find((x) => x.slug === 'early').safe, null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('scripts/marketSelector: raport fără --markets=all → cod 2 cu mesaj', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'selector-'));
  fs.writeFileSync(path.join(dir, 'r.json'), JSON.stringify({ candidates: [{ slug: 'a' }], excluded: [] }));
  const r = spawnSync(process.execPath, [script, `--report=${path.join(dir, 'r.json')}`, '--date=2026-12-10'], { encoding: 'utf8' });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--markets=all/);
});
