import test from 'node:test';
import assert from 'node:assert/strict';
import { VERIFY, favourite, needsVerification, verifyList, ruleReasons, decideMatch, decideAll, decisionSummary, decisionsMarkdown } from '../src/bot/decisions.js';
import { crossCheck } from '../src/bot/externalCheck.js';

const cand = (slug, market, model, extra = {}) => ({
  slug,
  match: { home: `H-${slug}`, away: `A-${slug}`, league: 'L', kickoff: extra.kickoff ?? '2026-12-06T15:00:00.000Z' },
  excluded: false,
  tier: 'MODERATE',
  pick: extra.pick ?? { market: '1x2', selection: '1', prob_pct: model ? model[0] * 100 : 50, odds: 1.5 },
  flags: extra.flags ?? [],
  sieve_inputs: { market, model },
  market_odds: market ? market.map((p) => Math.round((1 / p) * 100) / 100) : null,
  support: extra.support ?? {},
  ...extra.top,
});

test('favourite ia favoritul pieței; fără cote, al modelului', () => {
  const f = favourite(cand('a', [0.2, 0.25, 0.55], [0.3, 0.3, 0.4]));
  assert.equal(f.side, '2');
  assert.equal(f.prob, 0.55);
  assert.equal(f.source, 'piață');
  assert.equal(f.model_prob, 0.4);
  const g = favourite(cand('b', null, [0.6, 0.25, 0.15]));
  assert.equal(g.source, 'model');
  assert.equal(g.side, '1');
  assert.equal(favourite({ sieve_inputs: {} }), null);
});

test('needsVerification: favorit ≥ 60% sau pick pe goluri ≥ 65%; excluse nu', () => {
  assert.equal(needsVerification(cand('a', [0.62, 0.2, 0.18], null)), true);
  assert.equal(needsVerification(cand('b', [0.58, 0.22, 0.2], null)), false);
  const goal = cand('c', [0.4, 0.3, 0.3], null, { pick: { market: 'over_under', selection: 'Under 2.5', prob_pct: 70 } });
  assert.equal(needsVerification(goal), true);
  const lowGoal = cand('d', [0.4, 0.3, 0.3], null, { pick: { market: 'btts', selection: 'BTTS Yes', prob_pct: 60 } });
  assert.equal(needsVerification(lowGoal), false);
  assert.equal(needsVerification({ ...cand('e', [0.8, 0.1, 0.1], null), excluded: true }), false);
  // pragul e configurabil
  assert.equal(needsVerification(cand('f', [0.58, 0.22, 0.2], null), { favMin: 0.55 }), true);
});

test('verifyList nu se oprește la primele 6: le ia pe toate peste prag, cele mai probabile întâi', () => {
  const cs = Array.from({ length: 12 }, (_, i) => cand(`m${i}`, [0.6 + i * 0.02, 0.2, 0.2 - i * 0.02], null));
  const list = verifyList(cs);
  assert.equal(list.length, 12);
  assert.equal(list[0], 'm11');
  assert.equal(list.at(-1), 'm0');
});

test('ruleReasons spune pragul, dezacordul cu modelul și flag-urile, cu cifre', () => {
  const r = ruleReasons(cand('a', [0.78, 0.15, 0.07], [0.65, 0.2, 0.15], {
    flags: [{ code: 'POOR_FORM_PICK', severity: 'downgrade' }, { code: 'NO_ODDS', severity: 'note' }],
  }));
  assert.match(r[0], /favorit \(1\) la 78%/);
  assert.ok(r.some((x) => /modelul dă 65% vs piață 78%/.test(x)));
  assert.ok(r.some((x) => /0–1 victorii/.test(x)));
  assert.ok(!r.some((x) => /NO_ODDS/.test(x)), 'notele nu apar ca motiv');
  const open = ruleReasons(cand('b', [0.4, 0.3, 0.3], null));
  assert.match(open[0], /meci deschis/);
});

test('decideMatch: un meci peste prag fără a doua opinie e „de verificat", nu respins', () => {
  const c = cand('a', [0.7, 0.2, 0.1], [0.7, 0.2, 0.1]);
  const d = decideMatch(c);
  assert.equal(d.decision, 'de verificat');
  assert.ok(d.reasons.some((x) => /NEVERIFICAT/.test(x)));
  const v = decideMatch(c, { verified: new Map([['a', { verdict: 'prudență', contra: ['absență cheie'] }]]) });
  assert.equal(v.decision, 'respins după verificare');
  assert.ok(v.reasons.includes('a doua opinie: prudență'));
  assert.ok(v.reasons.includes('contra: absență cheie'));
  const low = decideMatch(cand('b', [0.45, 0.3, 0.25], null));
  assert.equal(low.decision, 'respins pe reguli');
  assert.ok(low.reasons.some((x) => /fără presă/.test(x)));
});

test('decideAll: un rând pentru FIECARE meci, inclusiv excluse, ordonat după oră', () => {
  const report = {
    candidates: [
      cand('late', [0.8, 0.12, 0.08], null, { kickoff: '2026-12-06T19:00:00.000Z' }),
      cand('early', [0.4, 0.3, 0.3], null, { kickoff: '2026-12-06T10:00:00.000Z' }),
      cand('slip', [0.79, 0.13, 0.08], null, { kickoff: '2026-12-06T12:00:00.000Z' }),
    ],
    excluded: [{ ...cand('x', null, null, { kickoff: '2026-12-06T11:00:00.000Z', flags: [{ code: 'NO_ENSEMBLE', severity: 'exclude' }] }), excluded: true }],
    sieve: { play: [{ slug: 'late' }] },
    slips: [{ legs: [{ slug: 'slip' }] }],
  };
  const rows = decideAll(report);
  assert.deepEqual(rows.map((r) => r.slug), ['early', 'x', 'slip', 'late']);
  assert.deepEqual(rows.map((r) => r.decision), ['respins pe reguli', 'exclus', 'pe bilet', 'în sită']);
  assert.match(rows[1].reasons[0], /NO_ENSEMBLE/);
  const s = decisionSummary(rows);
  assert.equal(s.total, 4);
  assert.deepEqual(s.unverified, []);
  const md = decisionsMarkdown(rows);
  assert.equal(md.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| Ora') && !l.startsWith('|---')).length, 4);
});

test('crossCheck raportează meciurile de pe lista obligatorie fără a doua opinie', () => {
  const report = {
    candidates: [cand('a', [0.8, 0.12, 0.08], null), cand('b', [0.7, 0.2, 0.1], null), cand('c', [0.4, 0.3, 0.3], null)],
    sieve: { play: [{ slug: 'a', pick: '1', prob: 0.8, match: { home: 'H-a', away: 'A-a' } }] },
    slips: [],
  };
  report.verify_list = verifyList(report.candidates);
  assert.deepEqual(report.verify_list, ['a', 'b']);
  const res = crossCheck(report, { matches: { a: { found: false, tried: ['x'] } } });
  assert.deepEqual(res.unverified, ['b']);
  const byslug = Object.fromEntries(res.decisions.map((d) => [d.slug, d.decision]));
  assert.equal(byslug.a, 'în sită');
  assert.equal(byslug.b, 'de verificat');
  assert.equal(byslug.c, 'respins pe reguli');
  const done = crossCheck(report, { matches: { a: { found: false }, b: { found: false } } });
  assert.deepEqual(done.unverified, []);
  assert.equal(done.decisions.find((d) => d.slug === 'b').decision, 'respins după verificare');
});

test('pragurile implicite sunt cele documentate în SKILL.md', () => {
  assert.equal(VERIFY.favMin, 0.60);
  assert.equal(VERIFY.goalMin, 65);
});
