import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BOT_IDS, blindBlock, botsFile, botsSection, collectBots, normalizeBot, selectLatest } from '../src/bot/botTable.js';
import { runBot } from '../src/bot/botLogic.js';
import * as P from '../src/bot/betsPayloads.js';
import { advisoryEvidence, buildInput } from '../src/bot/subq.js';
import { buildMatchRecord } from '../src/bot/matchPipeline.js';
import { composeShortlist, composeSlips } from '../src/bot/betsCompose.js';
import { dayReport, SECTION_TITLES } from '../src/bot/dayReport.js';

const load = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));
const bundle = load('./fixtures/match-bundle.json');
const lab = load('./fixtures/lab-joint-sample.json').matches.leeds;

const NOW = new Date('2027-01-01T10:00:00Z');
const KO = '2027-01-02T18:00:00Z';
const AT = '2027-01-01T06:00:00Z';
const rowsFor = (slug, opts = {}, b = bundle) => BOT_IDS.map((personalityId) => ({ ...runBot(b, { personalityId, ...opts }), slug, computed_at: opts.at ?? AT }));
const ROWS = rowsFor('m', { odds: { '1x2': [1.3, 5.5, 9] } });
const M = [{ slug: 'm', kickoff: KO }];
const noCompute = () => assert.fail('nu se calculează');
const one = async (over) => (await collectBots({ matches: M, now: NOW, readStored: () => ROWS, compute: noCompute, ...over })).matches.m;

test('7 predicții salvate: 7 rânduri pe meci, fără calcul; forma din plan', async () => {
  const e = await one({});
  assert.deepEqual([e.status, e.origin, e.reason, Object.keys(e.bots)], ['ok', 'crawler', null, BOT_IDS]);
  assert.equal(e.agreement.of, 7);
  assert.ok(Math.abs(e.market['1'] + e.market.X + e.market['2'] - 1) < 1e-9);
  const b = e.bots['ai-analyst'];
  assert.ok(Math.abs(b.probs['1'] + b.probs.X + b.probs['2'] - 1) < 0.005 && b.blind && b.computed_at === AT);
  assert.equal(normalizeBot({ ...ROWS[0], error: 'x' }), null);
  assert.equal(normalizeBot({ ...ROWS[0], probabilities: {} }), null);
});

test('ultima predicție dinaintea startului curent, și când meciul s-a mutat', () => {
  const r = (at) => ({ ...ROWS[0], computed_at: at });
  const rows = [r('2027-01-01T06:00:00Z'), r('2027-01-02T06:00:00Z'), r('2027-01-03T06:00:00Z')];
  const at = (kickoff) => selectLatest(rows, [{ slug: 'm', kickoff }]).m['ai-analyst']?.computed_at;
  assert.equal(at(KO), '2027-01-02T06:00:00Z');
  assert.equal(at('2027-01-04T18:00:00Z'), '2027-01-03T06:00:00Z'); // amânat
  assert.equal(at('2027-01-01T12:00:00Z'), '2027-01-01T06:00:00Z'); // devansat
  assert.equal(at(null), undefined);
});

test('lipsă un bot: se recalculează toți 7; calcul mai slab rămâne pe cele salvate; fără amestec de ore', async () => {
  const live = rowsFor('m', { at: '2027-01-01T09:59:00Z' });
  const part = { readStored: () => ROWS.slice(0, 3) };
  const full = await one({ ...part, compute: async () => live });
  assert.deepEqual([full.status, full.origin], ['ok', 'live']);
  assert.ok(Object.values(full.bots).every((b) => b.computed_at === '2027-01-01T09:59:00Z'));
  const more = await one({ ...part, compute: async () => [...live.slice(0, 5), { slug: 'm', bot: { id: BOT_IDS[5] }, error: 'fără model' }] });
  assert.deepEqual([more.status, more.origin, Object.keys(more.bots).length], ['partial', 'live', 5]);
  assert.match(more.reason, /lipsesc 2 din 7: calcul incomplet: fără model/);
  const fewer = await one({ ...part, compute: async () => live.slice(0, 2) });
  assert.deepEqual([fewer.origin, Object.keys(fewer.bots).length], ['crawler', 3]);
});

test('după start nu se calculează; sursă căzută și calcul căzut nu aruncă', async () => {
  const started = await one({ readStored: () => [], now: new Date(KO) });
  assert.deepEqual([started.status, started.origin], ['missing', null]);
  assert.match(started.reason, /a început/);
  const r = await collectBots({ matches: M, now: NOW, readStored: () => { throw new Error('ssh'); }, compute: async () => { throw new Error('timeout'); } });
  assert.deepEqual(r.source, { status: 'failed', reason: 'ssh' });
  assert.match(r.matches.m.reason, /calcul eșuat: timeout/);
});

test('întrerupătorul: după două căderi de rețea la rând nu se mai cere; una singură sau un 422 nu oprește', async () => {
  const matches = ['slug-a', 'slug-b', 'slug-c'].map((slug) => ({ slug, kickoff: KO }));
  const run = async (status) => {
    const calls = [];
    const r = await collectBots({ matches, now: NOW, readStored: () => [], compute: async (s) => { calls.push(s); throw Object.assign(new Error(`indisponibil pentru ${s}`), { status }); } });
    assert.ok(!/slug-/.test(JSON.stringify(Object.values(r.matches))), 'niciun slug în motive');
    return calls.length;
  };
  for (const s of [undefined, 500, 429]) assert.equal(await run(s), 2);
  assert.equal(await run(422), 3);
  // primul meci căzut, restul bune: se calculează
  const r = await collectBots({ matches, now: NOW, readStored: () => [], compute: async (s) => { if (s === 'slug-a') throw Object.assign(new Error('x'), { status: 500 }); return ROWS; } });
  assert.deepEqual(matches.map((m) => r.matches[m.slug].status), ['missing', 'ok', 'ok']);
});

/** Orice cheie de preț / alegere, la orice adâncime. */
function badKeys(v, out = []) {
  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (/pick|selection|confidence|edge|^ev|kelly|odds|price|market|reason|bullet/i.test(k)) out.push(k); badKeys(x, out); }
  return out;
}

test('SC-002: cote, laborator și ansamblu diferite dau exact același bloc orb, fără preț și fără text', async () => {
  const other = { ...bundle, lab, models: { ...bundle.models, ensemble: { ...bundle.models.ensemble, home_win_prob: 5, draw_prob: 5, away_win_prob: 90 } } };
  const a = await one({ readStored: () => rowsFor('m', { odds: { '1x2': [1.3, 5.5, 9] } }) });
  const b = await one({ readStored: () => rowsFor('m', { odds: { '1x2': [9, 5.5, 1.3] } }, other) });
  assert.notDeepEqual(a, b);
  const block = blindBlock(a);
  assert.deepEqual(block, blindBlock(b));
  assert.deepEqual([block.available, Object.keys(block)], [true, ['available', 'notice', 'computed_at', 'bots', 'agreement', 'mean', 'missing']]);
  assert.deepEqual(Object.keys(block.bots['ai-analyst']), ['home', 'draw', 'away', 'direction']);
  assert.deepEqual(badKeys(block), []);
  // singurul text liber e notița, iar filtrul de proză de piață o lasă întreagă
  assert.equal(P.scrubMarketText(block.notice), block.notice);
  const strings = JSON.stringify({ ...block, notice: '', computed_at: '' }).match(/"[^"]*"/g);
  assert.ok(strings.every((s) => s.length <= 20), strings.join());
  assert.deepEqual(blindBlock(undefined), { available: false, reason: 'predicțiile boților nu au fost colectate' });
  assert.equal(blindBlock({ bots: {} }).available, false);
});

test('fișa: doar blocul dat explicit ajunge în sheet.bots; SubQ nu îl primește; dovada de sub el e refuzată', async () => {
  const d = { granular_source: 'predictcamp', bots: { price: 1 }, bots_full: { x: 1 } };
  assert.equal(P.detailStep(d).payload.sheet.bots, undefined);
  assert.equal(P.detailStep(d).payload.sheet.bots_full, undefined);
  const block = blindBlock(await one({}));
  assert.deepEqual(P.detailStep(d, 'detail', undefined, block).payload.sheet.bots, block);
  assert.ok(!JSON.stringify(buildInput({ detail: d })).includes('bots'));
  assert.deepEqual(advisoryEvidence({ picks: [{ evidence: [{ path: '/detail/sheet/bots/mean/home' }] }] }, ['/detail/sheet/bots']), ['/detail/sheet/bots/mean/home']);

  const dir = mkdtempSync(join(tmpdir(), 'ev-'));
  writeFileSync(join(dir, 'v.json'), JSON.stringify({ evidence: [{ path: '/detail/sheet/bots/agreement/n' }] }));
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/bets.js', import.meta.url)), 'post', 'vote', '--run=1', '--slug=m', '--file=v.json'],
    { cwd: dir, encoding: 'utf8', timeout: 20000, env: { ...process.env, PREDICTCAMP_API_BASE_URL: 'http://127.0.0.1:1', PREDICT_KEY: 'test' } });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /predicțiile boților nu sunt dovadă/);
});

test('FR-026: matricea, lista scurtă și biletele sunt identice cu și fără boți', async () => {
  const bots = await one({});
  const withBots = (d) => ({ ...d, bots, sheet: { bots: blindBlock(bots) } });
  const detail = { match: { kickoff: KO }, granular_source: 'predictcamp' };
  const rec = (d) => buildMatchRecord({ slug: 'm', candidate: { slug: 'm', match: { home: 'A', away: 'B' } }, detail: d, now: NOW.getTime() });
  assert.deepEqual(rec(withBots(detail)), rec(detail));
  const slugs = ['a', 'b'];
  const rounds = ['c1', 'c2', 'c3'].flatMap((member) => slugs.map((slug) => ({ member, slug, picks: [{ selection: '1', prob: 0.85, argument: 'x' }] })));
  const sl = (d) => composeShortlist({ rounds, candidates: slugs.map((slug) => ({ slug })), rows: { a: [], b: [] }, externals: {}, allowlist: [],
    steps: { a: { scores24: 'ok' }, b: { scores24: 'ok' } }, active: slugs, detail: { matches: Object.fromEntries(slugs.map((s) => [s, d])) } });
  assert.deepEqual(sl(withBots(detail)), sl(detail));
  const report = { shortlist: slugs.map((slug) => ({ slug, selection: '1', odds: 1.3 })),
    decisions: slugs.map((slug) => ({ slug, selection: '1', verdict: 'confirmed', final_prob: 0.85, ballots: [{ prob: 0.85 }, { prob: 0.85 }] })) };
  const slips = (d) => composeSlips({ report, details: { a: d, b: d }, externals: {} });
  assert.deepEqual(slips(withBots(detail)), slips(detail));
});

test('FR-010/026: matchPipeline adaugă `bots` doar în fișierul meciului', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pl-'));
  const report = join(dir, 'report.json');
  const detail = join(dir, 'detail.json');
  writeFileSync(report, JSON.stringify({ candidates: [{ slug: 'm', match: { home: 'A', away: 'B', kickoff: KO } }], excluded: [] }));
  writeFileSync(detail, JSON.stringify({ matches: { m: { match: { home: 'A', away: 'B', kickoff: KO } } } }));
  const run = (out) => {
    mkdirSync(join(dir, out), { recursive: true });
    spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/matchPipeline.js', import.meta.url)), `--report=${report}`, `--detail=${detail}`, '--date=2027-01-01', `--dir=${join(dir, 'ext')}`, `--out=${join(dir, out)}`, `--now=${AT}`], { timeout: 20000 });
    return Object.fromEntries(['m', 'index'].map((f) => { const { generated_at, ...x } = JSON.parse(readFileSync(join(dir, out, '2027-01-01', `${f}.json`), 'utf8')); return [f, x]; }));
  };
  const without = run('p1');
  assert.equal(botsFile(detail), join(dir, 'detail-bots.json'));
  writeFileSync(botsFile(detail), JSON.stringify({ matches: { m: await one({}) } }));
  const { m: { bots, ...m }, index } = run('p2');
  assert.equal(bots.agreement.of, 7);
  assert.deepEqual([m, index], [without.m, without.index]);
  assert.ok(!existsSync(join(dir, 'p1', '2027-01-01', 'detail-bots.json')));
});

test('secțiunea 12: toate meciurile, peste 15 tabelul pe bot doar pe cele cu pariuri; bare verticale scăpate', async () => {
  const slugs = Array.from({ length: 17 }, (_, i) => `gazde${i}-vs-oaspeti${i}-2027-01-02`);
  const collected = await collectBots({ matches: slugs.map((slug) => ({ slug, kickoff: KO })), now: NOW, compute: async () => { throw Object.assign(new Error('a|b'), { status: 422 }); },
    readStored: () => slugs.slice(0, 16).flatMap((slug) => ROWS.map((r) => ({ ...r, slug }))) });
  const index = new Map(slugs.map((s, i) => [s, { home: `Gaz|de ${i}`, away: 'Oaspeți', league: 'Liga I', kickoff: `2027-01-02T${String(23 - i).padStart(2, '0')}:00:00Z` }]));
  const active = [...slugs, 'x-vs-y-2027-01-02'];
  const screen = botsSection({ collected, index, active, focus: [slugs[0], slugs[16]] }).md;
  const full = botsSection({ collected, index, active, focus: [], full: true }).md;
  const rows = (md, i) => md.split('\n\n').filter((b) => b.startsWith('| Ora (RO) | Liga | Meci |'))[i].split('\n').slice(2);
  assert.equal(rows(screen, 0).length, 18);
  assert.equal(rows(screen, 1).length, 14);
  assert.equal(rows(full, 1).length, 18 * 7);
  assert.match(screen, /16 meciuri au rândurile pe bot doar în export/);
  assert.match(full, /informativ, nu schimbă alegerea: nu intră în niciun calcul, iar consiliul vede doar varianta fără preț/);
  assert.match(full, /Gaz\\\|de 0/);
  assert.match(full, /calcul eșuat: a\\\|b/);
  assert.match(full, /necolectat/);
  assert.match(full, /lipsește/);
  assert.doesNotMatch(full, /-vs-/);
  for (const row of [...rows(full, 0), ...rows(full, 1)]) assert.ok([12, 10].includes(row.split(/(?<!\\)\|/).length), row);
  assert.ok(rows(full, 0)[0].includes('Gaz\\|de 16') && rows(full, 0).at(-1).includes('necolectat')); // cronologic, fără oră la final
  assert.match(botsSection({ collected: null }).md, /bots\.js collect --detail=<detail\.json>/);
  const r = dayReport({ date: '2027-01-01', index, extra: [{ n: 12, md: 'TEXT12' }] });
  assert.ok(r.markdown.endsWith(`## 12. ${SECTION_TITLES[12]}\n\nTEXT12`));
  assert.equal(SECTION_TITLES[12], 'Predicțiile boților (informativ, nu schimbă alegerea)');
});

test('ore diferite între boți: raportul o spune', async () => {
  const old = ROWS.map((r, i) => (i ? r : { ...r, computed_at: '2026-12-31T06:00:00Z' }));
  const md = async (rows) => botsSection({ collected: { matches: { m: await one({ readStored: () => rows }) } } }).md;
  assert.match(await md(old), /ore diferite: cea mai veche/);
  assert.doesNotMatch(await md(ROWS), /ore diferite/);
});
