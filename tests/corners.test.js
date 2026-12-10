import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  shrink, poissonArray, negBinArray, convolve, lineProbs, cornerInput, cornerLambdas, cornerMarkets, CORNER_DEFAULTS, CORNER_LINES,
} from '../src/models/corners.js';
import { fallbackGranular } from '../src/bot/granularFallback.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);
const sum = (a) => a.reduce((s, x) => s + x, 0);
const mean = (a) => a.reduce((s, x, k) => s + k * x, 0);
const variance = (a) => { const m = mean(a); return a.reduce((s, x, k) => s + (k - m) ** 2 * x, 0); };

test('shrink: media ponderată cu k pseudo-meciuri, fără eșantion → media ligii', () => {
  close(shrink(8, 10, 5, 10), 6.5);           // (10·8 + 10·5) / 20
  close(shrink(8, 0, 5, 10), 5);
  close(shrink(NaN, 10, 5, 10), 5);
  close(shrink(8, 1e9, 5, 10), 8, 1e-6);      // eșantion uriaș → rata echipei
});

test('poissonArray: valori analitice și suma 1', () => {
  const p = poissonArray(2, 40);
  close(p[0], Math.exp(-2));
  close(p[3], (Math.exp(-2) * 8) / 6);
  close(sum(p), 1);
  close(mean(p), 2, 1e-9);
});

test('negBinArray: r = 2, p = 0.5 (media 2, dispersia 2) → P(0) = 0.25, P(1) = 0.25, P(2) = 0.1875', () => {
  const p = negBinArray(2, 2, 60);
  close(p[0], 0.25);
  close(p[1], 0.25);           // r·(1−p)·p^r = 2·0.5·0.25
  close(p[2], 0.1875);         // C(3,2)·0.5^2·0.5^2
  close(sum(p), 1);
  close(mean(p), 2, 1e-6);
  close(variance(p), 4, 1e-4); // dispersia × media
});

test('negBinArray cu dispersia ≤ 1 e exact Poisson', () => {
  assert.deepEqual(negBinArray(4.5, 1, 30), poissonArray(4.5, 30));
});

test('convolve: suma a două Poisson e Poisson(λ1 + λ2)', () => {
  const c = convolve(poissonArray(5.3, 40), poissonArray(4.6, 40), 80);
  const ref = poissonArray(9.9, 80);
  for (let k = 0; k <= 30; k++) close(c[k], ref[k], 1e-12);
  close(sum(c), 1, 1e-12);
});

test('lineProbs: .5 fără push (over + under = 1); linie întreagă cu push = P(exact)', () => {
  const p = poissonArray(10, 40);
  const h = lineProbs(p, 9.5);
  close(h.over + h.under, 1);
  assert.equal(h.push, 0);
  // P(Sub 9.5) = P(X ≤ 9) pentru Poisson(10), valoare cunoscută 0.45792971
  close(h.under, 0.45792971, 1e-8);
  const w = lineProbs(p, 10);
  close(w.push, p[10]);
  close(w.over + w.under + w.push, 1);
});

test('cornerInput citește team_for_against și n pe echipă din sample_matches / sample_size', () => {
  const g = JSON.parse(readFileSync(new URL('./fixtures/granular-radnicki-partizan.json', import.meta.url), 'utf8'));
  const inp = cornerInput(g.data ?? g);
  assert.deepEqual(inp.home, { for: 6.8, against: 4.2, n: 10 });
  assert.deepEqual(inp.away, { for: 7.5, against: 3.1, n: 10 });
  assert.equal(cornerInput({ corners: { full_time: { over_lines: [] } } }), null);
  assert.equal(cornerInput(null), null);
});

test('cornerLambdas: cu rate egale cu media ligii, λ = mediile acasă / deplasare', () => {
  const t = (CORNER_DEFAULTS.leagueHome + CORNER_DEFAULTS.leagueAway) / 2;
  const lam = cornerLambdas({ home: { for: t, against: t, n: 10 }, away: { for: t, against: t, n: 10 } });
  close(lam.home, CORNER_DEFAULTS.leagueHome);
  close(lam.away, CORNER_DEFAULTS.leagueAway);
});

test('cornerLambdas: shrinkage trage o echipă extremă spre medie', () => {
  const inp = { home: { for: 9, against: 2, n: 4 }, away: { for: 3, against: 8, n: 4 } };
  const noShrink = cornerLambdas(inp, { k: 0 });
  const shrunk = cornerLambdas(inp, { k: 8 });
  // fără shrinkage: (9 + 8)/2 × 5.3/4.95
  close(noShrink.home, (17 / 2) * (5.3 / 4.95));
  assert.ok(shrunk.home < noShrink.home && shrunk.home > 5.3);
});

test('cornerMarkets: probabilitățile pe fiecare linie însumează 1, monoton pe linie', () => {
  const m = cornerMarkets({ home: { for: 6, against: 4, n: 10 }, away: { for: 5, against: 5, n: 10 } });
  let prev = 1;
  for (const l of CORNER_LINES) {
    close(m.markets[`Corners Over ${l}`] + m.markets[`Corners Under ${l}`], 1, 1e-9);
    assert.ok(m.markets[`Corners Over ${l}`] < prev);
    prev = m.markets[`Corners Over ${l}`];
  }
  close(m.markets['Home Corners Over 4.5'] + m.markets['Home Corners Under 4.5'], 1, 1e-9);
  close(sum(m.pmf_total), 1, 1e-9);
  close(mean(m.pmf_total), m.lambda_home + m.lambda_away, 1e-3);
});

test('dispersia mai mare îngroașă cozile: Sub 7.5 și Peste 12.5 cresc amândouă', () => {
  const inp = { home: { for: 5, against: 5, n: 10 }, away: { for: 5, against: 5, n: 10 } };
  const po = cornerMarkets(inp, { dispersion: 1 });
  const nb = cornerMarkets(inp, { dispersion: 1.6 });
  assert.ok(nb.markets['Corners Under 7.5'] > po.markets['Corners Under 7.5']);
  assert.ok(nb.markets['Corners Over 12.5'] > po.markets['Corners Over 12.5']);
});

test('rezerva scores24 dă team_for_against pentru modelul de cornere', () => {
  const ev = (slug, home, away, ft, corners, date) => ({ slug, home_slug: home, away_slug: away, ft, ht: [0, 0], corners, yellow: [1, 1], date });
  const hm = Array.from({ length: 6 }, (_, i) => ev(`h${i}`, 'a', `x${i}`, [1, 0], [7, 3], `2026-11-${10 + i}`));
  const am = Array.from({ length: 6 }, (_, i) => ev(`g${i}`, `y${i}`, 'b', [1, 1], [6, 2], `2026-11-${10 + i}`));
  const fb = fallbackGranular({ home: { slug: 'a' }, away: { slug: 'b' }, home_matches: hm, away_matches: am });
  assert.ok(fb.ok, JSON.stringify(fb.warnings));
  const inp = cornerInput(fb);
  // gazda: câștigă 7, concedează 3; oaspetele (în deplasare): câștigă 2, concedează 6
  assert.deepEqual(inp.home, { for: 7, against: 3, n: 6 });
  assert.deepEqual(inp.away, { for: 2, against: 6, n: 6 });
});

test('parametri invalizi → null, nu o certitudine falsă', () => {
  const inp = { home: { for: 5, against: 5, n: 10 }, away: { for: 5, against: 5, n: 10 } };
  assert.equal(cornerMarkets(inp, { leagueHome: 0, leagueAway: 0 }), null);
  assert.equal(cornerMarkets(inp, { k: NaN }), null);
  assert.deepEqual(negBinArray(5, Infinity, 30), poissonArray(5, 30));
});
