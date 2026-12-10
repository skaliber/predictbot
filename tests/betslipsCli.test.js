import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('sieveMarkdown citește câmpurile aplatizate din raport, nu de sub .sieve', async () => {
  // Regresie: raportul pune sita ca { slug, match, pick, prob, ... }, iar
  // funcția de afișare căuta c.sieve.pick — /bets --markdown crăpa la rulare.
  const src = await readFile(new URL('../scripts/betslips.js', import.meta.url), 'utf8');
  const fn = src.slice(src.indexOf('function sieveMarkdown'), src.indexOf('function markdown('));
  assert.ok(!/c\.sieve\./.test(fn), 'sieveMarkdown nu trebuie să acceseze c.sieve.* — câmpurile sunt aplatizate');
  assert.ok(!/leaveReason/.test(fn), 'în raport, motivul de „lasă" e în câmpul `reason`');
  // Și forma raportului chiar e aplatizată.
  assert.match(src, /play: sieve\.play\.map\(\(c\) => \(\{ slug: c\.slug, match: c\.match, \.\.\.c\.sieve/);
  assert.match(src, /leave: sieve\.leave\.map\(\(c\) => \(\{ slug: c\.slug, match: c\.match, reason: c\.leaveReason/);
});

test('--hours-min: fereastra invalidă oprește scriptul cu cod 2, înainte de rețea', async () => {
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const script = fileURLToPath(new URL('../scripts/betslips.js', import.meta.url));
  for (const argv of [['--hours=24', '--hours-min=30'], ['--hours-min=abc'], ['--hours=24', '--hours-min=-1'], ['--hours-min'], ['--hours-min=']]) {
    const r = spawnSync(process.execPath, [script, ...argv], {
      encoding: 'utf8', timeout: 10000, env: { ...process.env, PREDICTCAMP_API_KEY: '', PREDICT_KEY: '' },
    });
    assert.equal(r.status, 2, `${argv.join(' ')} → cod ${r.status}, stderr: ${r.stderr}`);
    assert.match(r.stderr, /fereastră invalidă/);
    assert.equal(r.stdout, '', 'nimic pe stdout');
  }
});

test('--from=<report.json> --markdown: prezintă un raport salvat, fără rețea', async () => {
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const script = fileURLToPath(new URL('../scripts/betslips.js', import.meta.url));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-from-'));
  const f = path.join(dir, 'report.json');
  const m = (slug, k) => ({ slug, match: { home: `H${slug}`, away: `A${slug}`, league: 'L', kickoff: k } });
  fs.writeFileSync(f, JSON.stringify({
    window: { hours: 48, hours_min: 2 },
    slate: { analyzed: 2, truncated: null },
    sieve: { play: [{ ...m('a', '2026-12-12T15:00:00Z'), pick: '1', prob: 0.8, fairOdds: 1.25, probs: [0.8, 0.12, 0.08], source: 'piață', notes: [] }], leave: [], slip2: null, slip3: null },
    slips: [], build: { incomplete: 'Doar 0 candidați eligibili.' },
    excluded: [{ ...m('z', '2026-12-12T13:00:00Z'), flags: [{ severity: 'exclude', message: 'm | n' }] }, { slug: 'fara-meci', match: {}, flags: [] , no_bet_reason: 'x' }],
    decisions: [],
  }));
  const r = spawnSync(process.execPath, [script, `--from=${f}`, '--markdown'], { encoding: 'utf8', timeout: 10000, env: { ...process.env, PREDICTCAMP_API_KEY: '', PREDICT_KEY: '' } });
  const bad = spawnSync(process.execPath, [script, `--from=${path.join(dir, 'lipsa.json')}`], { encoding: 'utf8', timeout: 10000 });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Ha – Aa/);
  // Sita începe cu Ora (RO) | Liga | Meci: sâmbătă 12.12, 17:00 în România.
  assert.match(r.stdout, /\| Ora \(RO\) \| Liga \| Meci \| Loc \| Pick \|/);
  assert.match(r.stdout, /\| sâm 12\.12, 17:00 \| L \| Ha – Aa \| 1 \| \*\*1\*\* \|/);
  // Excluse: „|" din motiv scăpat (4 celule), fără slug ca nume când meciul lipsește.
  const ex = r.stdout.split('\n').filter((l) => l.startsWith('| sâm 12.12, 15:00') || l.startsWith('| — |'));
  assert.equal(ex.length, 2);
  for (const l of ex) assert.equal(l.split(/(?<!\\)\|/).length - 2, 4, l);
  assert.ok(!/fara-meci/.test(r.stdout));
  assert.match(r.stdout, /Niciun bilet\. Doar 0 candidați/);
  // 12 dec 2026 e sâmbătă: reperul de weekend nu primește nota „în timpul săptămânii"
  assert.ok(!/în timpul săptămânii/.test(r.stdout));
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /nu pot citi --from/);
});
