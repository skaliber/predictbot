import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shortlistCouncil, SHORTLIST } from '../src/bot/council.js';
import { matchDataScore, calibrateQuartiles, hasSheet, DEFAULT_CONFIG, loadTierConfig } from '../src/bot/dataTier.js';

const load = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const pick = (slug, selection, prob, extra = {}) => ({ slug, selection, prob, odds: 0, council_support: 3, ...extra });

test('în fereastră (≤ 10 pp de cel mai bun) ordinea e clasă apoi șansă; în afara ferestrei decide șansa', () => {
  const tiers = new Map([['a', 'D'], ['b', 'A'], ['c', 'B'], ['far', 'A']]);
  const r = shortlistCouncil([pick('a', '1X', 0.95), pick('b', '1X', 0.86), pick('c', '1X', 0.9), pick('far', '1X', 0.8)], { tiers, top: 4, reserves: 0, caps: { result: 4 } });
  // a (0,95) e cel mai bun; b și c sunt la ≤ 10 pp ⇒ b (A), c (B), a (D); far la 15 pp ⇒ după, indiferent de clasă
  assert.deepEqual(r.shortlist.map((x) => x.slug), ['b', 'c', 'a', 'far']);
});

test('nimeni nu e exclus pe clasă: D intră dacă nu există A–C în fereastră', () => {
  const r = shortlistCouncil([pick('d1', '1X', 0.9), pick('a1', '1X', 0.78)], { tiers: { d1: 'D', a1: 'A' }, top: 2, reserves: 0, caps: { result: 2 } });
  assert.deepEqual(r.shortlist.map((x) => x.slug), ['d1', 'a1']); // a1 e la 12 pp: în afara ferestrei
  const only = shortlistCouncil([pick('d1', '1X', 0.9)], { tiers: { d1: 'D' } });
  assert.equal(only.shortlist.length, 1);
  assert.equal(only.shortlist[0].data_tier, 'D');
});

test('fără tiers: doar șansa; fereastra vine din config/data-tiers.json și se poate suprascrie', () => {
  const picks = [pick('x', '1X', 0.9), pick('y', '1X', 0.85)];
  assert.deepEqual(shortlistCouncil(picks, { top: 2, reserves: 0, caps: { result: 2 } }).shortlist.map((p) => p.slug), ['x', 'y']);
  const tiers = { x: 'D', y: 'A' };
  assert.equal(shortlistCouncil(picks, { tiers, top: 1, reserves: 0 }).shortlist[0].slug, 'y');
  assert.equal(loadTierConfig().tier_window_pp, 10);
  assert.equal(shortlistCouncil(picks, { tiers, tier_window_pp: 2, top: 1, reserves: 0 }).shortlist[0].slug, 'x'); // fereastră îngustă
  assert.equal(shortlistCouncil(picks, { tiers, top: 1, reserves: 0 }).rules.tier_window_pp, 10);
  assert.equal('majorBonus' in SHORTLIST, false);
});

test('SC-003: clasa ia linia înaintea lui HamKam (aceeași linie) și înaintea lui Digenis / Safa la 7 pp', () => {
  const ALL = load('../specs/005-data-led-weighing/data/run-features-1-26.json');
  const SAMPLE = load('./fixtures/run-features-sample.json');
  const q = calibrateQuartiles(ALL.filter(hasSheet).map((r) => matchDataScore(r, DEFAULT_CONFIG).score));
  const cfg = { ...DEFAULT_CONFIG, quartiles: { q1: q.q1, median: q.median, q3: q.q3 } };
  const tiers = new Map(SAMPLE.filter(hasSheet).map((r) => [r.slug, matchDataScore(r, cfg).tier]));
  const fx = load('./fixtures/run-26-funnel.json');
  const picks = fx.council_passed.map((p) => ({ ...p, council_support: 3 }));
  const chelsea = picks.find((p) => p.slug.includes('chelsea'));
  const hamkam = picks.find((p) => p.slug.includes('hamarkameratene'));
  const tierOf = (p) => tiers.get(SAMPLE.find((r) => r.slug === p.slug)?.slug);
  assert.equal(tierOf(chelsea), 'A');
  assert.equal(chelsea.selection, hamkam.selection); // aceeași linie
  const r = shortlistCouncil(picks, { tiers, top: 6, reserves: 2 });
  const order = [...r.shortlist, ...r.reserves].map((x) => x.slug);
  assert.ok(order.indexOf(chelsea.slug) !== -1, 'Chelsea e pe listă');
  assert.ok(!order.includes(hamkam.slug), 'HamKam pierde linia „Over 1.5” (max. 1 pe listă)');
  const digenis = picks.find((p) => p.slug.includes('digenis'));
  const safa = picks.find((p) => p.slug.includes('safa'));
  assert.ok(Math.abs(digenis.prob - chelsea.prob) >= 0.069 && Math.abs(safa.prob - chelsea.prob) >= 0.069);
  for (const o of [digenis, safa]) assert.ok(order.indexOf(chelsea.slug) < order.indexOf(o.slug) || !order.includes(o.slug), o.slug);
  // fără clase: HamKam (0,85) ia linia în fața lui Chelsea (0,80)
  const plain = shortlistCouncil(picks, { top: 6, reserves: 2 });
  const plainOrder = [...plain.shortlist, ...plain.reserves].map((x) => x.slug);
  assert.ok(plainOrder.includes(hamkam.slug) && !plainOrder.includes(chelsea.slug));
});

test('plafoanele pe tip și un pick pe meci rămân neschimbate', () => {
  const picks = [
    pick('m1', '1X', 0.9), pick('m2', 'X2', 0.89), pick('m3', '1', 0.88), pick('m4', '12', 0.87),
    pick('m1', 'Under 3.5', 0.95), pick('m5', 'Under 2.5', 0.86), pick('m6', 'Under 3.5', 0.85),
  ];
  const r = shortlistCouncil(picks, { tiers: { m1: 'A', m2: 'A', m3: 'A', m4: 'A', m5: 'A', m6: 'A' } });
  assert.equal(new Set(r.shortlist.map((x) => x.slug)).size, r.shortlist.length); // un pick pe meci
  assert.ok(r.shortlist.filter((x) => x.class === 'result').length <= 3);
  assert.equal(r.shortlist.filter((x) => x.class === 'result').length, 3);
  assert.ok(!r.shortlist.some((x) => x.slug === 'm4'), 'al 4-lea rezultat nu intră pe lista scurtă');
  assert.equal(SHORTLIST.top, 6);
  assert.equal(SHORTLIST.reserves, 2);
});
