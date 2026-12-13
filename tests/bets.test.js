import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate } from '../src/lib/schema.js';
import { createBetsClient, check, schema } from '../src/lib/betsApi.js';
import * as P from '../src/bot/betsPayloads.js';

const AT = '2026-12-13T08:00:00Z';
const fm = { ok: true, url: 'https://www.fotmob.com/match/1', kickoff_utc: AT, lineup_type: 'last_xi',
  home: { name: 'A', formation: '4-3-3', starters: [{ name: 'x' }], unavailable: [] }, away: { name: 'B', formation: null, starters: [{ name: 'y' }] } };
const ext = { found: true, url: 'https://scores24.live/m', match_date: '2026-12-13', odds_1x2: [1.5, 4, 6], news_summary: 'ok',
  absences: [{ team: 'home', player: 'z', status: 'out', key: true }], fotmob: fm };
const res = (status, body) => ({ status, ok: status < 400, headers: { get: () => '0' }, text: async () => JSON.stringify(body) });

test('pașii construiți din fișiere respectă schemele', () => {
  const steps = {
    engine: P.engineStep({ slug: 's', tier: 'SAFE', flags: [{ code: 'NO_ODDS', severity: 'note' }], pick: { selection: '1', prob_pct: 71, odds: 1.4 } }),
    detail: P.detailStep({ granular_source: 'predictcamp_one_sided' }),
    scores24: P.scores24Step(ext, { at: AT }),
    fotmob: P.fotmobStep(ext, { at: AT }),
    news: P.newsStep(ext),
    odds: P.oddsStep({ candidate: { market_odds: [1.5, 4, 6] }, manual: { source: 'betano', odds: { 'Under 3.5': 1.5 } }, at: AT }),
  };
  for (const [name, s] of Object.entries(steps)) {
    assert.deepEqual(validate(schema('step'), s), [], name);
    assert.deepEqual(validate(schema(`step-${name}`), s.payload), [], name);
  }
  assert.equal(steps.engine.payload.pick.prob, 0.71);
  assert.equal(steps.detail.payload.granular_source, 'missing');
});

test('nu se completează ce lipsește', () => {
  assert.throws(() => P.scores24Step({ found: false, reason: 'x' }, { at: AT }), /tried/);
  assert.throws(() => P.fotmobStep({ fotmob: { ...fm, home: { name: 'A' } } }, { at: AT }), /starters/);
  assert.throws(() => P.newsStep({ news_summary: 'x', absences: [{ team: 'home', player: 'z', status: 'out' }] }), /source_url/);
  assert.throws(() => P.oddsStep({ candidate: { market_odds: [1.5, 4, 6] }, at: AT }), /cote/);
  const u = P.scores24Step({ found: false, reason: 'x', tried: ['https://scores24.live/a'] }, { at: AT });
  assert.equal(u.status, 'unavailable');
  assert.deepEqual(validate(schema('step'), u), []);
});

test('schema refuză câmpurile de ocolire și voturile în procente', () => {
  assert.throws(() => check('run', { idempotency_key: 'k', window_from: AT, window_to: AT, flow_version: '1', code_sha: 'a', skip: true }), /nepermis skip/);
  assert.throws(() => check('vote', { voter: 'a1', dossier_sha256: '0'.repeat(64), probs: { 1: 55 }, picks: [], rationale: 'r' }), /> 1/);
  assert.throws(() => check('council', { member: 'c1', slug: 's', rationale: 'r', picks: [] }), /no_pick_reason/);
});

test('clientul reia pe 500, apoi raportează codul serverului; validează înainte de trimitere', async () => {
  let n = 0;
  const api = createBetsClient({ base: 'http://x/bets', apiKey: 'k', sleep: async () => {},
    fetchImpl: async () => (++n === 1 ? res(500, {}) : res(409, { code: 'STEP_OUT_OF_ORDER', error: 'detail lipsește' })) });
  await assert.rejects(api.decide(1), (e) => e.code === 'STEP_OUT_OF_ORDER' && n === 2);
  assert.throws(() => api.vote(1, 's', {}), /lipsește voter/);
  assert.equal(n, 2);
});

test('marketsBody: EV ca fracție, cotă lipsă = 0', () => {
  const b = P.marketsBody({ markets: [{ selection: '1', probs: { engine: 0.6 }, prob_eval: 0.6, odds: null, ev_pct: 5.5, verdict: 'respins', reasons: ['a', 'b'] }] });
  assert.equal(b.rows[0].ev, 0.055);
  assert.equal(b.rows[0].odds, 0);
  assert.deepEqual(validate(schema('markets'), b), []);
});

test('betsGuard: blochează cât sunt sarcini, se oprește fără progres, păzește emailul', async () => {
  const { decide } = await import('../scripts/hooks/betsGuard.js');
  const api = { next: async () => ({ tasks: [{ step: 'vote', slug: 's' }, { step: 'placed', waits_owner: true }] }), status: async () => ({ status: 'voting' }) };
  let state = { run_id: 1 };
  for (let i = 0; i < 3; i += 1) { const r = await decide({ hook_event_name: 'Stop' }, { state, api }); assert.equal(r.code, 2); state = r.save; }
  assert.equal((await decide({ hook_event_name: 'Stop' }, { state, api })).code, 0);
  assert.equal((await decide({ hook_event_name: 'Stop' }, { state: null, api })).code, 0);
  assert.equal((await decide({}, { state, api: { next: async () => ({ tasks: [{ step: 'placed', waits_owner: true }] }) } })).code, 0);
  const mail = (subject) => decide({ hook_event_name: 'PreToolUse', tool_input: { subject } }, { state, api });
  assert.equal((await mail('[PredictBot] Biletele de azi')).code, 2);
  assert.equal((await mail('[PredictBot] Reverificare 18:00 RO')).code, 0);
  assert.equal((await mail('altceva')).code, 0);
});

test('extensia speckit: fiecare pas din next are un slice instalat', async () => {
  const { existsSync, readFileSync } = await import('node:fs');
  const run = readFileSync(new URL('../extensions/bets/commands/speckit.bets.run.md', import.meta.url), 'utf8');
  for (const step of ['engine', 'detail', 'scores24', 'fotmob', 'news', 'odds', 'markets', 'council1', 'council2', 'shortlist', 'validation', 'vote', 'decide', 'slips', 'alert', 'alert_check', 'result']) {
    assert.ok(run.includes(`| \`${step}\` |`), step);
  }
  for (const [, name] of run.matchAll(/`\/speckit-bets-([a-z0-9-]+)`/g)) {
    assert.ok(existsSync(new URL(`../extensions/bets/commands/speckit.bets.${name}.md`, import.meta.url)), name);
  }
});
