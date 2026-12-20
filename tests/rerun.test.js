import test from 'node:test';
import assert from 'node:assert/strict';
import { executeRerun, archivePlan, genKey, windowDays } from '../src/lib/rerun.js';

const OLD = { run_id: 20, status: 'collecting', scope: 'window', window_from: '2026-12-17T06:51:48.000Z', window_to: '2026-12-17T21:59:59.000Z', matches: [] };

/** API și sistem de fișiere false: jurnal de apeluri în ordinea în care s-au făcut. */
function world({ status = OLD, files = [], pipeline = true, openReplies = null } = {}) {
  const log = [];
  const replies = [...(openReplies ?? [{ run_id: 31, status: 'collecting' }])];
  const api = {
    status: async () => status,
    openRun: async (b) => { log.push(['open', b.idempotency_key, b.scope_slugs ?? null]); const r = replies.shift(); if (r instanceof Error) throw r; return r; },
    abandon: async (id, reason) => { log.push(['abandon', id, reason]); },
  };
  const fsx = {
    list: () => files, exists: (p) => (p.startsWith('data/pipeline') ? pipeline : true),
    copy: (a, b) => log.push(['copy', a, b]), remove: (p) => log.push(['remove', p]),
    read: (p) => (p.endsWith('spec.md') ? '## Cererea\nbilete azi' : null), writeActive: (s) => log.push(['active', s]),
  };
  return { api, fsx, log };
}
const base = { date: '2026-12-17', reason: 'lipsea forma pre-meci' };
const files = ['scores24-2026-12-17.json', 'odds-2026-12-17.json', 'footystats-2026-12-17.json', 'picks-2026-12-17.json', 'shortlist-2026-12-17.json', 'scores24-2026-12-16.json'];

test('ordinea: copie → open → abandon → stare activă → ștergere; sursele de browser rămân', async () => {
  const w = world({ files });
  const r = await executeRerun({ api: w.api, args: base, activeState: { run_id: 20, with_subq: true }, fsx: w.fsx, sha: 'abc', flowVersion: '1.0.7' });
  assert.deepEqual(w.log.map((l) => l[0]), ['copy', 'copy', 'copy', 'copy', 'open', 'abandon', 'active', 'remove', 'remove', 'remove', 'remove']);
  const copied = w.log.filter((l) => l[0] === 'copy').map((l) => l[1]);
  assert.deepEqual(copied.sort(), ['data/external/footystats-2026-12-17.json', 'data/external/picks-2026-12-17.json', 'data/external/shortlist-2026-12-17.json', 'data/pipeline/2026-12-17']);
  assert.ok(!copied.some((c) => /scores24|odds-/.test(c)), 'fără --fresh rămân sursele de browser');
  assert.equal(r.new_run, 31);
  assert.equal(r.with_subq, true);
  assert.equal(w.log.find((l) => l[0] === 'active')[1].with_subq, true);
  assert.equal(w.log.find((l) => l[0] === 'active')[1].rerun_of, 20);
  assert.match(w.log.find((l) => l[0] === 'open')[1], /#2$/);
  assert.equal(r.request_from, '.bets/runs/20/spec.md');
});

test('--fresh arhivează tot ce e al zilei, nu și zilele vecine', async () => {
  const p = archivePlan({ date: '2026-12-17', names: files, fresh: true });
  assert.deepEqual(p.external.sort(), ['footystats-2026-12-17.json', 'odds-2026-12-17.json', 'picks-2026-12-17.json', 'scores24-2026-12-17.json', 'shortlist-2026-12-17.json']);
});

test('un eșec la open nu schimbă nimic: nu abandonează și nu șterge', async () => {
  const w = world({ files, openReplies: [Object.assign(new Error('POST /runs: 500'), { status: 500 })] });
  await assert.rejects(executeRerun({ api: w.api, args: { ...base, run: 20 }, activeState: null, fsx: w.fsx, sha: 'a', flowVersion: '1' }), /500/);
  assert.ok(!w.log.some((l) => ['abandon', 'remove', 'active'].includes(l[0])));
});

test('rularea cu bilete publicate cere --force; fără motiv sau fără rulare veche = eroare', async () => {
  const pub = world({ status: { ...OLD, status: 'published' } });
  await assert.rejects(executeRerun({ api: pub.api, args: { ...base, run: 20 }, activeState: null, fsx: pub.fsx, sha: 'a', flowVersion: '1' }), /--force/);
  assert.ok(!pub.log.length, 'nimic nu s-a făcut');
  await assert.rejects(executeRerun({ api: pub.api, args: { date: '2026-12-17' }, activeState: { run_id: 20 }, fsx: pub.fsx, sha: 'a', flowVersion: '1' }), /--reason/);
  const none = world();
  await assert.rejects(executeRerun({ api: none.api, args: base, activeState: null, fsx: none.fsx, sha: 'a', flowVersion: '1' }), /nicio rulare activă/);
  const forced = await executeRerun({ api: pub.api, args: { ...base, force: true }, activeState: { run_id: 20 }, fsx: pub.fsx, sha: 'a', flowVersion: '1' });
  assert.equal(forced.new_run, 31);
});

test('rularea închisă nu se abandonează; ziua trebuie să fie în fereastră', async () => {
  const w = world({ status: { ...OLD, status: 'closed' }, files });
  await executeRerun({ api: w.api, args: { ...base, run: 20 }, activeState: null, fsx: w.fsx, sha: 'a', flowVersion: '1' });
  assert.ok(!w.log.some((l) => l[0] === 'abandon'));
  await assert.rejects(executeRerun({ api: w.api, args: { ...base, date: '2026-12-19' }, activeState: { run_id: 20 }, fsx: w.fsx, sha: 'a', flowVersion: '1' }), /nu acoperă/);
});

test('generația: o cheie care întoarce rularea veche sau una închisă trece la următoarea', async () => {
  const w = world({ files, openReplies: [{ run_id: 20, status: 'collecting' }, { run_id: 25, status: 'closed' }, { run_id: 40, status: 'collecting' }] });
  const r = await executeRerun({ api: w.api, args: base, activeState: { run_id: 20 }, fsx: w.fsx, sha: 'a', flowVersion: '1' });
  assert.equal(r.new_run, 40);
  assert.deepEqual(w.log.filter((l) => l[0] === 'open').map((l) => l[1].split('#')[1]), ['2', '3', '4']);
});

test('--dry-run nu face nimic; domeniul pe meciuri cere --slugs; serverul care refuză a doua rulare → --abandon-first', async () => {
  const w = world({ files });
  const d = await executeRerun({ api: w.api, args: { ...base, 'dry-run': true }, activeState: { run_id: 20 }, fsx: w.fsx, sha: 'a', flowVersion: '1' });
  assert.equal(d.dry_run, true);
  assert.equal(d.archive.length, 4);
  assert.deepEqual(w.log, []);
  const sc = world({ status: { ...OLD, scope: 'slugs' } });
  await assert.rejects(executeRerun({ api: sc.api, args: base, activeState: { run_id: 20 }, fsx: sc.fsx, sha: 'a', flowVersion: '1' }), /--slugs/);
  const ov = world({ files, openReplies: [Object.assign(new Error('POST /runs: 409 OVERLAP'), { status: 409 })] });
  await assert.rejects(executeRerun({ api: ov.api, args: base, activeState: { run_id: 20 }, fsx: ov.fsx, sha: 'a', flowVersion: '1' }), /--abandon-first/);
  const af = world({ files });
  await executeRerun({ api: af.api, args: { ...base, 'abandon-first': true }, activeState: { run_id: 20 }, fsx: af.fsx, sha: 'a', flowVersion: '1' });
  const order = af.log.map((l) => l[0]);
  assert.ok(order.indexOf('abandon') < order.indexOf('open'));
  assert.equal(order.filter((x) => x === 'abandon').length, 1);
});

test('windowDays / genKey', () => {
  assert.ok(windowDays(OLD.window_from, OLD.window_to).has('2026-12-17'));
  assert.equal(genKey({ from: 'a', to: 'b', slugs: ['x', 'y'], gen: 3 }), 'a|b|x,y#3');
});

test('abandon eșuat: starea activă NU se mută pe rularea nouă; reluarea adoptă rularea nouă încă goală', async () => {
  const w = world({ files });
  w.api.abandon = async () => { throw new Error('abandon: 500'); };
  await assert.rejects(executeRerun({ api: w.api, args: base, activeState: { run_id: 20 }, fsx: w.fsx, sha: 'a', flowVersion: '1' }), /abandon/);
  assert.ok(!w.log.some((l) => l[0] === 'active' || l[0] === 'remove'), 'nici stare nouă, nici ștergere');
});

test('o cheie care întoarce o rulare în mers nu se adoptă; --run diferit de cea activă cere --replace-active', async () => {
  const w = world({ files, openReplies: [{ run_id: 22, status: 'council1' }] });
  await assert.rejects(executeRerun({ api: w.api, args: base, activeState: { run_id: 20 }, fsx: w.fsx, sha: 'a', flowVersion: '1' }), /nu o adopt/);
  assert.ok(!w.log.some((l) => ['abandon', 'remove', 'active'].includes(l[0])));
  const other = world({ files });
  await assert.rejects(executeRerun({ api: other.api, args: { ...base, run: 20 }, activeState: { run_id: 22 }, fsx: other.fsx, sha: 'a', flowVersion: '1' }), /--replace-active/);
  await assert.rejects(executeRerun({ api: other.api, args: { ...base, run: true }, activeState: null, fsx: other.fsx, sha: 'a', flowVersion: '1' }), /--run=N/);
  const ok = await executeRerun({ api: other.api, args: { ...base, run: 20, 'replace-active': true }, activeState: { run_id: 22 }, fsx: other.fsx, sha: 'a', flowVersion: '1' });
  assert.equal(ok.new_run, 31);
});
