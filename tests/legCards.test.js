import test from 'node:test';
import assert from 'node:assert/strict';
import { confidence, sourceProbs, granularText, legCards, legCardsMarkdown } from '../src/bot/legCards.js';

const goalsRow = (o = {}) => ({ selection: 'Over 1.5', family: 'goals', probs: { own: 0.92, granular: 0.8, bet365: 0.81 }, granular: { freq_pct: 80, n: 20, calibrated: true, ci: [64, 95] }, sources_n: 3, spread_pp: 12, prob_eval: 0.8, ...o });

test('sourceProbs: sursele ordonate crescător, în procente', () => {
  assert.equal(sourceProbs(goalsRow()), 'granular 80% · Bet365 81% · propriu 92%');
  assert.equal(sourceProbs(null), '');
});

test('granularText: n, calibrat și intervalul', () => {
  assert.equal(granularText(goalsRow()), '80% pe 20 meciuri, calibrat, interval 64–95%');
  assert.equal(granularText({ granular: { freq_pct: 95, n: 19, calibrated: false, ci: [75, 99] } }), '95% pe 19 meciuri, necalibrat, interval 75–99%');
  assert.equal(granularText(null), 'fără granular');
});

test('confidence: vot orb respins sau dezacord mare = scăzută, cu motiv', () => {
  assert.equal(confidence({ row: goalsRow(), verdict: 'dropped' }).level, 'scăzută');
  assert.match(confidence({ row: goalsRow(), verdict: 'dropped' }).why, /vot orb: dropped/);
  const wide = confidence({ row: goalsRow({ spread_pp: 22 }), verdict: 'confirmed' });
  assert.equal(wide.level, 'scăzută');
  assert.match(wide.why, /22 pp/);
});

test('confidence: rotația din cautions coboară încrederea', () => {
  const c = confidence({ row: goalsRow({ spread_pp: 3 }), verdict: 'confirmed', cautions: ['rotație probabilă: cupă în 3 zile'] });
  assert.equal(c.level, 'scăzută');
  assert.match(c.why, /rotație/);
});

test('confidence: confirmat 3 surse, dezacord mic, granular calibrat = ridicată', () => {
  assert.equal(confidence({ row: goalsRow({ spread_pp: 5 }), verdict: 'confirmed' }).level, 'ridicată');
});

test('confidence: fără vot orb rămâne medie, nu ridicată', () => {
  const c = confidence({ row: goalsRow({ spread_pp: 5 }), verdict: null, prob: 0.8 });
  assert.equal(c.level, 'medie');
  assert.match(c.why, /fără vot orb/);
});

test('confidence: pe rezultat granularul nu se cere', () => {
  const row = { selection: 'X2', family: 'result', probs: { model: 0.9, own: 0.88, pc_mc: 0.9 }, granular: null, sources_n: 3, spread_pp: 2 };
  assert.equal(confidence({ row, verdict: 'confirmed' }).level, 'ridicată');
  assert.ok(!/granular/.test(confidence({ row, verdict: null }).why));
});

test('confidence: o singură sursă = scăzută', () => {
  assert.equal(confidence({ row: goalsRow({ sources_n: 1 }), verdict: 'confirmed' }).level, 'scăzută');
});

test('legCards: pariul din afara listei scurte primește motivul, nu dispare', () => {
  const legs = [{ slug: 'a', selection: 'Over 1.5', prob: 0.8, odds: 1.17, odds_estimated: false, status: 'fără vot orb' }];
  const cards = legCards({ legs, rows: { a: [goalsRow()] }, excluded: [{ slug: 'a', selection: 'Over 1.5', reason: '„Over 1.5" e deja pe listă (max. 1)' }] });
  assert.equal(cards.length, 1);
  assert.match(cards[0].not_voted_reason, /deja pe listă/);
  assert.equal(cards[0].rejection_reason, null);
  assert.equal(cards[0].confidence.level, 'medie');
  assert.ok(Math.abs(cards[0].threshold - 1 / 1.17) < 1e-9);
});

test('legCards: respingerea votului are motiv cu șansă, cotă și prag', () => {
  const legs = [{ slug: 'a', selection: 'X2', prob: 0.87, odds: 1.07, odds_estimated: false, status: 'votat: dropped' }];
  const decisions = [{ slug: 'a', selection: 'X2', verdict: 'dropped', reason: '0/3 votanți peste pragul cotei (93%)', final_prob: 0.9, ballots: [{ prob: 0.9 }, { prob: 0.91 }, { prob: 0.9 }] }];
  const [c] = legCards({ legs, rows: { a: [{ selection: 'X2', family: 'result', probs: { model: 0.9 }, sources_n: 2, spread_pp: 1 }] }, decisions });
  assert.match(c.rejection_reason, /0\/3 votanți/);
  assert.match(c.rejection_reason, /cotă 1\.07/);
  assert.match(c.rejection_reason, /prag 93%/);
  assert.equal(c.confidence.level, 'scăzută');
});

test('legCardsMarkdown: un rând pe pariu, ordonat după oră, fără | în celule', () => {
  const legs = [
    { slug: 'b', selection: 'Over 1.5', prob: 0.8, odds: 1.2, odds_estimated: false, status: 'fără vot orb' },
    { slug: 'a', selection: 'Over 1.5', prob: 0.85, odds: 1.18, odds_estimated: true, status: 'votat: confirmat' },
  ];
  const cards = legCards({ legs, rows: { a: [goalsRow()], b: [goalsRow()] } });
  const index = new Map([['a', { home: 'A | x', away: 'B', kickoff: '2026-12-21T10:00:00Z' }], ['b', { home: 'C', away: 'D', kickoff: '2026-12-21T12:00:00Z' }]]);
  const md = legCardsMarkdown(cards, index).split('\n');
  assert.equal(md.length, 4);
  assert.match(md[2], /A \/ x – B/);
  assert.match(md[3], /C – D/);
});
