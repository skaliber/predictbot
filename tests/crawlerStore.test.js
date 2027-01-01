import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { crawlerDays, readCrawlerPredictions } from '../src/lib/crawlerStore.js';
import { SERVER } from '../src/lib/secrets.js';

const NOW = new Date('2027-01-02T08:00:00Z');
const line = (slug) => JSON.stringify({ slug, bot: { id: 'ai-analyst' } });
const TEXT = [line('a-vs-b'), line('alt-meci'), '{"slug":"a-vs-b", trunchiat', '', line('c-vs-d')].join('\n');
const args = { slugs: ['a-vs-b', 'c-vs-d'], from: '2027-01-01T18:00:00Z', to: '2027-01-03T18:00:00Z', now: NOW };

test('zilele: de la primul start − 3 până la min(azi, ultimul start)', () => {
  assert.deepEqual(crawlerDays(args.from, args.to, NOW), ['2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  assert.deepEqual(crawlerDays(null, null, NOW), []);
});

test('de la distanță: comanda conține doar date și nu scrie nimic; liniile corupte se sar', () => {
  let call;
  const rows = readCrawlerPredictions({ ...args, env: {}, exists: () => false, run: (cmd, a, o) => { call = { cmd, a, o }; return gzipSync(TEXT); } });
  assert.deepEqual(rows.map((r) => r.slug), ['a-vs-b', 'c-vs-d']);
  assert.equal(call.cmd, 'ssh');
  assert.ok(call.a.includes(SERVER) && call.o.maxBuffer > 1e7 && call.o.timeout > 0);
  const remote = call.a.at(-1);
  assert.doesNotMatch(remote, /a-vs-b|c-vs-d|>|\b(rm|mv|cp|tee|touch|sed)\b/);
  assert.match(remote, /for f in (\d{4}-\d\d-\d\d\.jsonl ){4}\d{4}-\d\d-\d\d\.jsonl; do/);
  assert.match(remote, /cat "\$f"; done \| gzip -c$/);
});

test('local (PREDICTBOT_DATA_DIR): citește fără SSH și nu schimbă fișierele (SC-003)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'crawl-'));
  writeFileSync(join(dir, '2027-01-01.jsonl'), TEXT);
  const rows = readCrawlerPredictions({ ...args, dir, env: { PREDICTBOT_DATA_DIR: dir }, run: () => assert.fail('SSH') });
  assert.equal(rows.length, 2);
  assert.equal(readFileSync(join(dir, '2027-01-01.jsonl'), 'utf8'), TEXT);
  assert.deepEqual(readdirSync(dir), ['2027-01-01.jsonl']);
});

test('SSH căzut: eroare fără ieșirea comenzii', () => {
  assert.throws(() => readCrawlerPredictions({ ...args, env: {}, exists: () => false, run: () => { throw Object.assign(new Error('secret'), { status: 255 }); } }),
    (e) => /cod 255/.test(e.message) && !/secret/.test(e.message));
});

test('director local lipsă: eroare, nu „nicio predicție”', () => {
  assert.throws(() => readCrawlerPredictions({ slugs: ['a'], from: '2026-12-30T10:00:00Z', to: '2026-12-30T10:00:00Z', env: { PREDICTBOT_DATA_DIR: 'x' }, dir: '/nu/exista' }), /nu există/);
});
