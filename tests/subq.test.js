import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../src/bot/subq.js';
import { createSubqClient } from '../src/lib/subq.js';
import { loadSubqKey } from '../src/lib/secrets.js';
import { composeSlips } from '../src/bot/betsCompose.js';

const DETAIL = { slug: 'a-b', match: { home: 'A', away: 'B' }, granular_source: 'predictcamp', favourite: { side: '1' },
  engine_pick: { selection: '1' }, own_vs_engine_pick: 1, own: { home: 55.5, draw: 25 }, market_odds: { odds_1: 1.5 } };
const MATCH = { home: 'A', away: 'B', league: 'L', kickoff_at: '2026-12-15T18:00:00Z' };

test('intrarea n-are cote, piață sau pick-ul nostru', () => {
  const input = S.buildInput({ detail: DETAIL, external: { odds_1x2: [1.5, 3, 5], picks: ['1'] } });
  const text = JSON.stringify(input);
  for (const word of ['favourite', 'engine_pick', 'market_odds', 'odds', 'picks', 'own_vs_engine']) assert.ok(!text.includes(word), word);
  assert.equal(input.detail.sheet.own.home, 55.5);
  assert.match(S.toLines(input), /^\/detail\/sheet\/own\/home\t55\.5$/m);
  assert.throws(() => S.buildInput({ detail: undefined }), /matchDetail/);
});

test('grupul e determinist și --subq-all îi pune pe toți în `with`', () => {
  const slugs = Array.from({ length: 200 }, (_, i) => `m-${i}`);
  const first = slugs.map((s) => S.cohortOf(7, s));
  assert.deepEqual(first, slugs.map((s) => S.cohortOf(7, s)));
  const treated = first.filter((c) => c === 'with').length;
  assert.ok(treated > 70 && treated < 130, String(treated));
  assert.ok(slugs.every((s) => S.cohortOf(7, s, { all: true }) === 'with'));
});

test('Snap: 1X și X2 ies din aceleași probabilități 1X2', () => {
  const p = S.parseSnap({ result: { probabilities: { 1: 0.5, X: 0.3, 2: 0.2 } }, 'Over 2.5': { noul: 0.55 }, rău: { noul: 7 } });
  assert.deepEqual(p, { 1: 0.5, X: 0.3, 2: 0.2, '1X': 0.8, X2: 0.5, 'Over 2.5': 0.55 });
  assert.throws(() => S.parseSnap({}), /nicio probabilitate/);
  const q = S.snapQuestions();
  assert.equal(q.result.type, 'choice');
  assert.equal(q['Over 2.5'].type, 'noul');
  assert.equal(q['1X'], undefined);
});

test('Savant: cifra care nu e la calea citată se aruncă', () => {
  const input = { detail: { sheet: { n: 8, form: 'WWL', obj: { a: 1 } } } };
  const fact = (path, value) => ({ path, value, why: 'w', side: 'pro', selection: 'Over 2.5' });
  const r = S.parseSavant({ data_issues: [], key_facts: [fact('/detail/sheet/n', '8'), fact('/detail/sheet/form', 'WWL'), fact('/detail/sheet/n', '9'),
    fact('/detail/sheet/x', '8'), fact('/detail/sheet/obj', '1')], opinion: [{ selection: 'Over 2.5', prob: 0.6 }, { selection: 'Over 9', prob: 0.6 }, { selection: '1', prob: 60 }] },
  input);
  assert.deepEqual(r.key_facts.map((f) => f.value), [8, 'WWL']);
  assert.equal(r.dropped_facts, 3);
  assert.deepEqual(r.opinion.map((o) => o.selection), ['Over 2.5']);
});

test('un model care cade devine unavailable, celălalt rămâne', async () => {
  const client = { decide: async () => { throw new Error('SubQ /systemone: 503'); }, generate: async () => ({ data_issues: [], key_facts: [], opinion: [] }) };
  const r = await S.askMatch(client, { match: MATCH, input: {} });
  assert.equal(r.snap.status, 'unavailable');
  assert.match(r.snap.reason, /503/);
  assert.equal(r.savant.status, 'ok');
  const slate = await S.askSlate({ generate: async () => ({ notes: [{ slug: 'a-b', kind: 'anomaly', note: 'n' }, { slug: 'inventat', kind: 'anomaly', note: 'n' }] }) },
    [{ slug: 'a-b', match: MATCH, input: {} }]);
  assert.deepEqual(slate.notes.map((n) => n.slug), ['a-b']);
});

test('dovezile de sub subq sunt refuzate, oriunde ar fi', () => {
  const e = (path) => ({ path, value: 1 });
  assert.deepEqual(S.subqEvidence({ picks: [{ evidence: [e('/detail/sheet/subq/snap/probs/1'), e('/detail/sheet/own/home')] }] }), ['/detail/sheet/subq/snap/probs/1']);
  assert.equal(S.subqEvidence({ evidence: [e('/detail/sheet/subq/x')], reasons: [{ evidence: [e('/detail/sheet/subq/y')] }] }).length, 2);
});

test('Brier și acuratețe pe valori analitice', () => {
  const rows = S.scoreSources([{ cohort: 'with', score: { home: 2, away: 1 }, sources: { snap: [{ selection: '1', prob: 0.8 }, { selection: 'Under 2.5', prob: 0.6 }, { selection: 'Corners Over 9.5', prob: 0.5 }] } }]);
  // (0.8−1)² = 0.04 și (0.6−0)² = 0.36 → 0.2; un corect din două; cornerele nu se pot regla din scor.
  assert.deepEqual(rows, [{ source: 'snap', cohort: 'with', n: 2, brier: 0.2, accuracy: 0.5 }]);
});

test('dezacordul de 15pp ajunge la cautions, sub el nu', () => {
  const record = { snap: { probs: { 1: 0.5 } }, savant: { opinion: [{ selection: '1', prob: 0.8 }] } };
  assert.deepEqual(S.subqCautions(record, '1', 0.82), ['SubQ Snap dă 50%, noi 82%']);
  assert.deepEqual(S.subqCautions(undefined, '1', 0.82), []);
  const slips = composeSlips({ details: {}, externals: {}, subq: { 'a-b': record },
    report: { shortlist: [{ slug: 'a-b', selection: '1', odds: 1.6 }], decisions: [{ slug: 'a-b', selection: '1', verdict: 'confirmed', final_prob: 0.82, ballots: [] }] } });
  assert.ok(slips.slips[0].legs[0].cautions.includes('SubQ Snap dă 50%, noi 82%'));
});

test('clientul: store=false, reluare la 429, eroare fără cheie', async () => {
  const seen = [];
  const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
  const answers = [reply(429, {}), reply(200, { status: 'completed', output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: '{"a":1}' }] }] })];
  const client = createSubqClient({ apiKey: 'sk-secret', sleep: async () => {}, fetchImpl: async (url, init) => { seen.push(JSON.parse(init.body)); return answers.shift(); } });
  assert.deepEqual(await client.generate({ input: 'x', name: 'n', schema: {} }), { a: 1 });
  assert.equal(seen.length, 2);
  assert.equal(seen[1].store, false);
  const failing = createSubqClient({ apiKey: 'sk-secret', fetchImpl: async () => reply(401, { error: { code: 'invalid_api_key' } }) });
  await assert.rejects(failing.decide({ state: 's', questions: {} }), (e) => /401 invalid_api_key/.test(e.message) && !e.message.includes('sk-secret'));
});

test('cheia SubQ: din mediu, altfel doar ea de pe server', () => {
  assert.equal(loadSubqKey({ SUBQ_API_KEY: ' k ' }, { run: () => { throw new Error('nu trebuie'); } }), 'k');
  let call;
  assert.equal(loadSubqKey({}, { exists: () => false, run: (cmd, args) => { call = [cmd, args.at(-1)]; return '{"SUBQ_API_KEY":"s"}'; } }), 's');
  assert.equal(call[0], 'ssh');
  assert.match(call[1], /dosarjust-prd\.token \| node -e .*SUBQ_API_KEY/);
  assert.throws(() => loadSubqKey({}, { exists: () => true, run: () => '{}' }), /lipsește/);
  assert.throws(() => loadSubqKey({}, { exists: () => true, run: () => { throw Object.assign(new Error('sk-x'), { status: 1 }); } }), (e) => !e.message.includes('sk-x'));
});

test('granularul păstrează numele liniei; piața cu cote tot nu trece', () => {
  const input = S.buildInput({ detail: { ...DETAIL, granular: [{ market: 'Over 2.5', freq_pct: 50.8 }],
    granular_sheet: { markets: { 'BTTS Yes': { freq_pct: 40, odds: 1.9 } }, market_odds: { 1: 2 } }, own: { home: 50, market: { home: 61 } } } });
  assert.equal(input.detail.sheet.granular[0].market, 'Over 2.5');
  assert.equal(input.detail.sheet.granular_sheet.markets['BTTS Yes'].freq_pct, 40);
  assert.deepEqual(Object.keys(input.detail.sheet.granular_sheet.markets['BTTS Yes']), ['freq_pct']);
  assert.equal(input.detail.sheet.granular_sheet.market_odds, undefined);
  assert.equal(input.detail.sheet.own.market, undefined);
});

test('comparația pereche ține selecțiile comune celor două surse, celelalte nu contează', () => {
  const row = (selection) => ({ selection, prob: 0.5 });
  const [m] = S.paired([{ cohort: 'with', score: { home: 0, away: 0 }, sources: { snap: [row('1'), row('X')], consiliu: [row('X'), row('X'), row('2')], votanti: [] } }], ['consiliu', 'snap']);
  assert.deepEqual(m.sources.snap.map((r) => r.selection), ['X']);
  assert.deepEqual(m.sources.consiliu.map((r) => r.selection), ['X', 'X']);
});

test('se retrimit doar meciurile care pot trece: grupul with, cu intrare și detail ok', () => {
  const rec = (cohort, hash = 'h') => ({ cohort, input_sha256: hash });
  const match = (slug, detail = 'ok', data_status = 'collecting') => ({ slug, data_status, steps: { detail } });
  const records = { ok: rec('with'), control: rec('control'), picat: rec('with', null), blocat: rec('with'), scos: rec('with') };
  assert.deepEqual(S.pushable(records, [match('ok'), match('control'), match('picat'), match('blocat', 'missing'), match('scos', 'ok', 'ruled_out'), match('fara')]), ['ok']);
});
