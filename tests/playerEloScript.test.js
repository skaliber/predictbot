// scripts/playerElo.js nu trebuie să cadă când PlayerElo n-are încă predicție pentru un meci (404).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('playerElo.js: 404 „prediction not found" pe un meci nu oprește rularea', async () => {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    res.setHeader('content-type', 'application/json');
    if (u.pathname.endsWith('/usage')) return res.end(JSON.stringify({ used: 10, cap: 500, remaining: 490 }));
    if (u.pathname.endsWith('/fixtures')) {
      return res.end(JSON.stringify({ data: [
        { id: 1, home: 'Alfa', away: 'Beta', kickoff_utc: '2031-03-03T18:00:00Z' },
        { id: 2, home: 'Gama', away: 'Delta', kickoff_utc: '2031-03-03T20:00:00Z' },
      ] }));
    }
    if (u.pathname.includes('/fixtures/1/prediction')) { res.statusCode = 404; return res.end(JSON.stringify({ detail: 'prediction not found' })); }
    if (u.pathname.includes('/fixtures/2/prediction')) return res.end(JSON.stringify({ probabilities: { home: 0.5, draw: 0.3, away: 0.2 } }));
    res.statusCode = 404; res.end('{}');
  });
  await new Promise((r) => server.listen(0, r));
  const dir = mkdtempSync(path.join(tmpdir(), 'pe-'));
  const leg = (slug, home, away, kickoff) => ({ slug, match: { home, away, kickoff, league: 'L' }, pick: { selection: 'Over 2.5', prob_pct: 60 } });
  writeFileSync(path.join(dir, 'report.json'), JSON.stringify({ sieve: { play: [] }, slips: [{ legs: [
    leg('a-b', 'Alfa', 'Beta', '2031-03-03T18:00:00Z'), leg('g-d', 'Gama', 'Delta', '2031-03-03T20:00:00Z'),
  ] }] }));
  const out = path.join(dir, 'out.json');
  const res = await new Promise((resolve) => execFile(process.execPath,
    ['scripts/playerElo.js', `--report=${path.join(dir, 'report.json')}`, `--out=${out}`],
    { env: { ...process.env, PLAYERELO_API_KEY: 'test', PLAYERELO_BASE_URL: `http://127.0.0.1:${server.address().port}/v1`, PREDICTBOT_CACHE_DIR: path.join(dir, 'cache') } },
    (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stderr })));
  server.close();
  assert.equal(res.code, 0, res.stderr);
  const data = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(data.matches['a-b'].found, true);
  assert.match(data.matches['a-b'].prediction_missing, /404/);
  assert.ok(data.matches['g-d'].lineup, 'al doilea meci primește predicția');
});
