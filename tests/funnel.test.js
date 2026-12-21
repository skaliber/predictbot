import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { funnel, funnelInputFromRun, funnelMarkdown } from '../src/bot/funnel.js';

const FIX = JSON.parse(readFileSync(new URL('./fixtures/run-26-funnel.json', import.meta.url), 'utf8'));

test('rularea 26: 871 evaluate, 11 trec de consiliu = 2 confirmate + 4 respinse la vot + 0 picate la validare + 5 fără vot orb', () => {
  const f = funnel(FIX);
  assert.equal(f.evaluated, 871);
  assert.equal(f.council_passed, 11);
  assert.equal(f.shortlist_main, 5);
  assert.equal(f.shortlist_reserve, 1);
  assert.equal(f.validated, 6);
  assert.equal(f.confirmed, 2);
  assert.equal(f.rejected_at_vote, 4);
  assert.equal(f.failed_validation, 0);
  assert.equal(f.no_blind_vote, 5);
  assert.equal(f.published_slips, 1);
  assert.equal(f.council_passed, f.confirmed + f.rejected_at_vote + f.failed_validation + f.no_blind_vote);
  assert.deepEqual([f.candidates.sigur, f.candidates.valoare, f.candidates.fara_cota], [12, 2, 18]);
});

test('validare picată: (main + rezerve) − decizii > 0 păstrează invariantul', () => {
  const f = funnel({ ...FIX, decisions: FIX.decisions.slice(0, 4) }); // 6 pe listă, 4 votate ⇒ 2 picate
  assert.equal(f.validated, 4);
  assert.equal(f.failed_validation, 2);
  assert.equal(f.confirmed + f.rejected_at_vote + f.failed_validation + f.no_blind_vote, f.council_passed);
});

test('suma care nu iese aruncă o eroare explicită, nu trunchiază', () => {
  assert.throws(() => funnel({ ...FIX, decisions: [...FIX.decisions, { slug: 'x', verdict: 'confirmed' }] }), /pâlnie|invariant|nu iese/i);
  assert.throws(() => funnel({ ...FIX, decisions: [...FIX.decisions.slice(0, 5), { slug: 'x', verdict: 'altceva' }] }), /verdict/i);
});

test('funnelInputFromRun: din raportul live ⇒ aceeași formă și aceleași numere ca fixture-ul', () => {
  const rep = { evaluated: FIX.evaluated, candidates: FIX.candidates, decisions: FIX.decisions, slips: FIX.slips };
  const list = { eligible: FIX.council_passed, shortlist: FIX.shortlist_main, reserves: FIX.shortlist_reserve, excluded: FIX.excluded };
  const input = funnelInputFromRun({ rep, list, decisions: rep.decisions, slips: rep.slips });
  assert.deepEqual(Object.keys(input).sort(), ['candidates', 'council_passed', 'decisions', 'evaluated', 'excluded', 'shortlist_main', 'shortlist_reserve', 'slips']);
  assert.deepEqual(funnel(input), funnel(FIX));
});

test('funnelMarkdown: afișează egalitatea 11 = 2 + 4 + 0 + 5', () => {
  assert.match(funnelMarkdown(funnel(FIX)), /11 = 2 \+ 4 \+ 0 \+ 5/);
});

test('funnel: half_stake se numără ca confirmat', () => {
  const f = funnel({ council_passed: [{}, {}], shortlist_main: [{}, {}], shortlist_reserve: [], decisions: [{ slug: 'a', selection: '1', verdict: 'half_stake' }, { slug: 'b', selection: '1', verdict: 'dropped' }], slips: [] });
  assert.equal(f.confirmed, 1);
  assert.equal(f.rejected_at_vote, 1);
});
