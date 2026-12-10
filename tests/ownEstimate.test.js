import test from 'node:test';
import assert from 'node:assert/strict';
import { splitLambdas, ownMarkets, ownProbFor, ownGap, OWN_GAP_PP } from '../src/bot/ownEstimate.js';

const close = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('splitLambdas: media marcate acasă / primite în deplasare, și invers', () => {
  const g = { team_comparison: {
    home: { home: { scored_per_match: 2.9, conceded_per_match: 0.7, sample_size: 10 } },
    away: { away: { scored_per_match: 0.9, conceded_per_match: 1.2, sample_size: 10 } },
  } };
  const l = splitLambdas(g);
  close(l.home, 2.05);
  close(l.away, 0.8);
  assert.equal(splitLambdas({}), null);
  assert.equal(splitLambdas({ team_comparison: { home: { home: { scored_per_match: 1 } }, away: { away: {} } } }), null);
});

test('ownMarkets pe λ = 1 / 1: valori analitice cunoscute', () => {
  const m = ownMarkets(1, 1, 15);
  // P(egal) = e^-2 · I0(2) = 0.30851
  close(m.draw, 0.30851);
  close(m.home_win, m.away_win);
  close(m.home_win + m.draw + m.away_win, 1, 1e-6);
  // total ~ Poisson(2): P(>2.5) = 1 − e^-2(1 + 2 + 2) = 0.32332
  close(m.over25, 0.32332);
  // BTTS = (1 − e^-1)^2 = 0.39958
  close(m.btts_yes, 0.39958);
  // P(gazda nu primește) = e^-1
  close(m.clean_sheet.home, Math.exp(-1));
  // P(gazda ≥ 2) = 1 − 2e^-1
  close(m.team_totals.home_over_1_5, 1 - 2 * Math.exp(-1));
  close(m.handicap.home_minus_1_5 + m.handicap.away_plus_1_5, 1, 1e-9);
});

test('ownProbFor mapează selecțiile motorului', () => {
  const m = ownMarkets(1.5, 1);
  assert.equal(ownProbFor('1', m), m.home_win);
  assert.equal(ownProbFor('Under 2.5', m), m.under25);
  assert.equal(ownProbFor('BTTS No', m), 1 - m.btts_yes);
  assert.equal(ownProbFor('Corners', m), null);
});

test('ownGap semnalează contradicția de la OWN_GAP_PP', () => {
  const m = ownMarkets(1, 1);
  const g = ownGap('1', m, m.home_win + OWN_GAP_PP / 100 + 0.01);
  assert.equal(g.contradicts, true);
  assert.equal(ownGap('1', m, m.home_win + 0.05).contradicts, false);
  assert.equal(ownGap('Corners', m, 0.5), null);
});

test('ownProbFor acoperă și liniile 1.5 / 3.5', () => {
  const m = ownMarkets(1.2, 0.9);
  assert.equal(ownProbFor('Under 1.5', m), 1 - m.over15);
  assert.equal(ownProbFor('Over 3.5', m), m.over35);
  assert.equal(ownProbFor('Under 3.5', m), 1 - m.over35);
});

test('ownProbFor potrivește exact: colțuri / cartonașe nu primesc probabilitatea de goluri', () => {
  const m = ownMarkets(1.6, 1.1);
  assert.equal(ownProbFor('Cards Over 3.5', m), null);
  assert.equal(ownProbFor('Corners Over 9.5', m), null);
  assert.equal(ownProbFor('Team Over 2.5', m), null);
  assert.equal(ownProbFor('Over 3.5', m), m.over35);
  assert.equal(ownProbFor(' over  2.5 ', m), m.over25, 'spațiile și literele mari nu contează');
  assert.equal(ownProbFor('GG', m), m.btts_yes);
});

test('ownMarkets: Sub 3.5 / Sub 4.5 din matrice, coerente cu Peste', async () => {
  const { ownMarkets, ownProbFor } = await import('../src/bot/ownEstimate.js');
  const o = ownMarkets(1.5, 1.1);
  assert.ok(Math.abs(o.under35 + o.over35 - 1) < 1e-9);
  assert.ok(o.under45 > o.under35 && o.under45 < 1);
  // Poisson(2.6) pentru total: P(≤4) ≈ 0.8774 (matricea e trunchiată la 10, diferență neglijabilă)
  assert.ok(Math.abs(o.under45 - 0.8774) < 0.002, String(o.under45));
  assert.equal(ownProbFor('Under 4.5', o), o.under45);
  assert.ok(Math.abs(ownProbFor('Over 4.5', o) - (1 - o.under45)) < 1e-12);
});

test('isCrossLeague: cupele da, „Championship" nu', async () => {
  const { isCrossLeague } = await import('../src/bot/ownEstimate.js');
  for (const l of ['UEFA Champions League', 'Europa League', 'Conference League', 'FA Cup', 'Cupa României', 'Copa del Rey', 'DFB Pokal', 'Liga Campionilor', 'UEFA Nations League', 'Liga Națiunilor', 'Club Friendlies']) {
    assert.ok(isCrossLeague(l), l);
  }
  for (const l of ['Championship', 'EFL Championship', 'Scottish Championship', 'Premier League', 'Liga I', 'LaLiga', null]) {
    assert.ok(!isCrossLeague(l), String(l));
  }
});

test('isCrossLeague: și numele românești ale Conference League, Supercopa', async () => {
  const { isCrossLeague } = await import('../src/bot/ownEstimate.js');
  assert.ok(isCrossLeague('Liga Conferinței'));
  assert.ok(isCrossLeague('Supercopa de España'));
});
