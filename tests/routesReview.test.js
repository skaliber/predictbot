import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectDayRoutes } from '../src/bot/routeCollect.js';
import { routesSheet, marketsBody } from '../src/bot/betsPayloads.js';
import { evaluateRow } from '../src/bot/marketMatrix.js';
import { optionsParts, MULTI_SHOWN } from '../src/bot/slipOptions.js';
import { tierExtras } from '../src/bot/dataTier.js';

const sources = { listFsLeagues: async () => [], healthCheck: async () => ({ status: 'ok' }) };

test('routes-day.json nu se scrie în directorul pipeline-ului', async () => {
  const prev = process.cwd();
  const tmp = mkdtempSync(join(tmpdir(), 'routes-'));
  process.chdir(tmp);
  try {
    await collectDayRoutes({ sources, date: '2026-12-21' });
    assert.deepEqual(readdirSync(join(tmp, 'data')), ['routes']);
  } finally { process.chdir(prev); }
});

test('predicțiile AI nu intră în fișa trimisă serverului', () => {
  const r = routesSheet({ get_match_ai_analyses: { status: 'ok', data: { recommended_pick: '1' } } });
  assert.doesNotMatch(JSON.stringify(r), /ai_analyses|recommended_pick/);
});

test('batch_simulations singură nu intră în rând', () => {
  const routes = { get_match_batch_simulations: { status: 'ok', data: { status: 'complete', consensus: { avg_btts_pct: 40 } } } };
  const row = evaluateRow('BTTS Yes', { detail: { routes } });
  assert.equal(row.probs.batch_simulations, 0.4);
  assert.equal(row.prob_eval, null);
  assert.deepEqual(marketsBody({ markets: [row] }).rows[0].prob_by_source, {});
});

test('clasa de date nu numără batch_simulations', () => {
  const rows = [{ selection: '1', prob_by_source: { model: 0.5, own: 0.5, batch_simulations: 0.4 } }];
  assert.equal(tierExtras({ rows }).n_sources_1x2, 2);
});

test('biletele de 4–5 leguri se afișează cu plafon', () => {
  const combo = { odds: 2, prob: 0.5, legs: [{ slug: 'a', selection: '1', prob: 0.5, odds: 2, vote_state: 'fara_vot_orb' }] };
  const opts = { legs: [], published: [], counts: {}, in_target: [], near: [], doubles: [], combos: { multi: Array(MULTI_SHOWN + 30).fill(combo) } };
  const md = optionsParts(opts, new Map(), { multiShown: MULTI_SHOWN }).multi;
  assert.match(md, new RegExp(`Total M${MULTI_SHOWN}\\*\\*`));
  assert.doesNotMatch(md, new RegExp(`Total M${MULTI_SHOWN + 1}\\*\\*`));
});
