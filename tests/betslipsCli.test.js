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
      encoding: 'utf8', timeout: 10000, env: { ...process.env, PREDICTCAMP_API_KEY: '' },
    });
    assert.equal(r.status, 2, `${argv.join(' ')} → cod ${r.status}, stderr: ${r.stderr}`);
    assert.match(r.stderr, /fereastră invalidă/);
    assert.equal(r.stdout, '', 'nimic pe stdout');
  }
});
