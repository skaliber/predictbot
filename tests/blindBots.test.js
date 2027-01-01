import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contextFrom, modelParams, blindProbs, directionOf, agreementOf } from '../src/bot/blindBots.js';
import { runBot } from '../src/bot/botLogic.js';
import { personalities } from '../src/bot/personalities.js';
import { predictElo } from '../src/models/elo.js';

const bundle = JSON.parse(readFileSync(new URL('./fixtures/match-bundle.json', import.meta.url), 'utf8'));
// Răspuns real de laborator, cu modele ancorate active.
const lab = JSON.parse(readFileSync(new URL('./fixtures/lab-joint-sample.json', import.meta.url), 'utf8')).matches.leeds;
const near = (a, b, tol = 1e-12) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);
const ODDS = { '1x2': [1.3, 5.5, 9] };
const blindOf = (analysis, botId) => blindProbs({ params: modelParams(analysis), context: contextFrom(analysis.reasoning.bullets), botId });

test('modelParams: λ, ρ și ratinguri din models_detail; lipsa = null', () => {
  const p = modelParams(runBot(bundle, { personalityId: 'ai-analyst' }));
  assert.deepEqual(p.dc, { lh: 2.71212, la: 1.019, rho: -0.03 });
  assert.deepEqual(p.poisson, { lh: 1.7848, la: 0.86 });
  assert.deepEqual(p.elo, { home: 1633, away: 1388 });
  assert.deepEqual(modelParams({}), { dc: null, poisson: null, elo: null });
});

test('o singură sursă dă exact modelul ei; fără sursă proprie = null', () => {
  const params = { dc: null, poisson: null, elo: { home: 1600, away: 1500 } };
  const e = predictElo({ ratingHome: 1600, ratingAway: 1500 });
  const p = blindProbs({ params, botId: 'ai-analyst' });
  [e.home_win, e.draw, e.away_win].forEach((x, i) => near(p[i], x));
  assert.equal(blindProbs({ params, botId: 'matematicianul' }), null); // Elo nu e în ponderile lui
  assert.equal(blindProbs({ params: {}, botId: 'ai-analyst' }), null);
});

test('cotele, laboratorul și ansamblul PredictCamp nu schimbă blocul orb (SC-002)', () => {
  const other = { ...bundle, lab, models: { ...bundle.models, ensemble: { ...bundle.models.ensemble, home_win_prob: 5, draw_prob: 5, away_win_prob: 90 } } };
  for (const botId of Object.keys(personalities)) {
    const a = runBot(bundle, { personalityId: botId, odds: ODDS });
    const b = runBot(other, { personalityId: botId, odds: { '1x2': [9, 5.5, 1.3] } });
    if (botId !== 'matematicianul') {
      assert.notDeepEqual(a.probabilities, b.probabilities); // schimbarea chiar ajunge la bot
      assert.ok(b.model_weights.lab > 0);
    }
    assert.deepEqual(blindOf(a, botId), blindOf(b, botId));
    near(blindOf(a, botId).reduce((s, x) => s + x, 0), 1);
  }
});

test('direcția și acordul: egalitățile se rezolvă pe medie, apoi 1, X, 2', () => {
  assert.equal(directionOf([0.4, 0.4, 0.2]), '1');
  assert.equal(directionOf([0.2, 0.4, 0.4]), 'X');
  const tie = agreementOf([[0.6, 0.2, 0.2], [0.1, 0.1, 0.8]]);
  assert.deepEqual([tie.direction, tie.n, tie.of], ['2', 1, 2]); // medii 0.35 / 0.15 / 0.5
  assert.equal(agreementOf([[0.6, 0.2, 0.2], [0.2, 0.2, 0.6]]).direction, '1');
  const a = agreementOf([[0.5, 0.3, 0.2], [0.5, 0.3, 0.2], [0.2, 0.3, 0.5]]);
  assert.deepEqual(a.counts, { 1: 2, X: 0, 2: 1 });
  near(a.mean[0], 0.4);
});
