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
  assert.equal(md.length, 6); // antet + separator + 2 rânduri + gol + notă
  assert.match(md[2], /A \/ x – B/);
  assert.match(md[3], /C – D/);
});

// ---- Spec 005, US2 (T088–T091) ----
import { readFileSync } from 'node:fs';
const FX = JSON.parse(readFileSync(new URL('./fixtures/run-26-funnel.json', import.meta.url), 'utf8'));
const find = (list, part, sel) => list.find((x) => x.slug.includes(part) && x.selection === sel);
const asLeg = (p) => ({ slug: p.slug, selection: p.selection, prob: p.prob, odds: p.odds, odds_estimated: false, status: 'x' });
const SL = [...FX.shortlist_main, ...FX.shortlist_reserve];

test('T088: fișa are data_tier, data_missing[], threshold_note și vote_state din cele 4 stări', () => {
  const tiers = new Map([['a', { tier: 'A', missing: [{ source: 'bet365' }, { source: 'fotmob' }] }]]);
  const mk = (extra) => legCards({ legs: [{ slug: 'a', selection: 'X2', prob: 0.87, odds: 1.07, odds_estimated: false, status: 'x' }], rows: {}, tiers, ...extra })[0];
  const confirmed = mk({ decisions: [{ slug: 'a', selection: 'X2', verdict: 'confirmed', final_prob: 0.9, ballots: [] }], shortlist: [{ slug: 'a', selection: 'X2' }] });
  assert.equal(confirmed.vote_state, 'confirmat');
  assert.equal(confirmed.data_tier, 'A');
  assert.deepEqual(confirmed.data_missing, ['bet365', 'fotmob']);
  assert.equal(mk({ decisions: [{ slug: 'a', selection: 'X2', verdict: 'dropped', reason: 'r', final_prob: 0.9, ballots: [] }] }).vote_state, 'respins_la_vot');
  // pe listă, dar alte pariuri au fost votate și acesta nu: a picat la validare
  const failed = mk({ decisions: [{ slug: 'z', selection: '1', verdict: 'confirmed', final_prob: 0.9, ballots: [] }], shortlist: [{ slug: 'a', selection: 'X2' }] });
  assert.equal(failed.vote_state, 'esuat_la_validare');
  assert.equal(mk({}).vote_state, 'fara_vot_orb');
  // fără tier pentru meci: null / []
  const none = legCards({ legs: [{ slug: 'q', selection: 'X2', prob: 0.87, odds: 1.07, odds_estimated: false, status: 'x' }], tiers });
  assert.equal(none[0].data_tier, null);
  assert.deepEqual(none[0].data_missing, []);
});

test('T089: why.retained — aceeași linie ⇒ linia de pe listă; un pick pe meci ⇒ pariul de pe listă cu același slug', () => {
  const chelsea = find(FX.council_passed, 'chelsea', 'Over 1.5');
  const rio = find(FX.council_passed, 'rio-ave', 'Over 1.5');
  const trab = find(FX.council_passed, 'trabzonspor', 'Under 4.5');
  const cards = legCards({ legs: [chelsea, rio, trab].map(asLeg), eligible: FX.council_passed, excluded: FX.excluded, shortlist: SL });
  const [c1, c2, c3] = cards;
  assert.equal(c1.why.retained.selection, 'Over 1.5');
  assert.match(c1.why.retained.slug, /hamarkameratene|tene-vs-kongsvinger/);
  assert.equal(c1.why.retained.prob, 0.85);
  assert.equal(c1.why.rule, 'aceeasi_linie');
  assert.match(c1.why.text, /80% față de 85%/);
  assert.equal(c2.why.rule, 'un_pick_pe_meci');
  assert.equal(c2.why.retained.selection, 'X2');
  assert.equal(c2.why.retained.prob, 0.843);
  assert.equal(c3.why.retained.selection, '1X');
  assert.equal(c3.why.retained.prob, 0.8); // de pe rezervă, șansa din consiliu
  assert.match(c3.why.text, /85% față de 80%/);
  for (const c of cards) assert.equal(c.vote_state, 'fara_vot_orb');
});

test('T090: excluded[] se potrivește prin (slug, selection); fără rând ⇒ cauză necunoscută; plafon pe tip ⇒ prob minimă', () => {
  const fam = (sel) => find(FX.council_passed, 'famalicao', sel);
  const [x2, u45] = legCards({ legs: [{ slug: fam('Under 4.5').slug, selection: 'X2', prob: 0.75, odds: 1.2, odds_estimated: false, status: 'x' }, asLeg(fam('Under 4.5'))], eligible: FX.council_passed, excluded: FX.excluded, shortlist: SL });
  assert.match(x2.why.text, /75% < 78%/);
  assert.equal(x2.why.rule, 'sub_prag_sansa');
  assert.equal(x2.why.retained, null);
  assert.equal(u45.why.rule, 'aceeasi_linie');
  assert.equal(u45.why.retained.selection, 'Under 4.5');
  // fără rând potrivit și nepe listă: nu inventăm motivul
  const [unk] = legCards({ legs: [{ slug: 'nu-exista', selection: 'Over 2.5', prob: 0.8, odds: 1.2, odds_estimated: false, status: 'x' }], excluded: FX.excluded, shortlist: SL });
  assert.deepEqual(unk.why, { cauză: 'necunoscută' });
  // plafon pe tip (sintetic): reține pariul de același tip cu prob minimă
  const list = [{ slug: 's1', selection: '1X', prob: 0.9, class: 'result' }, { slug: 's2', selection: 'X2', prob: 0.81, class: 'result' }, { slug: 's3', selection: '12', prob: 0.85, class: 'result' }, { slug: 's4', selection: 'Over 1.5', prob: 0.99, class: 'over' }];
  const [cap] = legCards({ legs: [{ slug: 's5', selection: '1', prob: 0.84, odds: 1.2, odds_estimated: false, status: 'x' }], excluded: [{ slug: 's5', selection: '1', reason: 'plafon pe tip „result" atins' }], shortlist: list });
  assert.equal(cap.why.rule, 'plafon_tip');
  assert.deepEqual([cap.why.retained.slug, cap.why.retained.prob], ['s2', 0.81]);
  assert.match(cap.why.text, /84% față de 81%/);
});

test('T091 (FR-023): cu cotă reală 1,12 ⇒ prag 89% și nota; fără cotă reală ⇒ prag 50% și cota estimată', () => {
  const real = legCards({ legs: [{ slug: 'a', selection: '1X', prob: 0.8, odds: 1.12, odds_estimated: false, status: 'x' }] })[0];
  assert.equal(Math.round(real.threshold * 100), 89);
  assert.equal(real.threshold_note, 'prag diferit: cotă reală vs fără cotă');
  assert.equal(real.threshold_pct, 89);
  assert.equal(real.prob_pct, 80);
  const est = legCards({ legs: [{ slug: 'a', selection: '1X', prob: 0.8, odds: 1.25, odds_estimated: true, status: 'x' }] })[0];
  assert.equal(est.threshold, 0.5);
  assert.equal(est.threshold_pct, 50);
  assert.equal(est.odds_label, '1.25 est.');
  assert.equal(est.threshold_note, 'prag diferit: cotă reală vs fără cotă');
  // ambele cifre apar în rândul markdown
  const md = legCardsMarkdown([real, est], new Map());
  assert.match(md, /80% \(prag 89%\)/);
  assert.match(md, /80% \(prag 50%, fără cotă reală\)/);
  assert.match(md, /1\.25 est\./);
  assert.match(md, /prag diferit: cotă reală vs fără cotă/);
});

test('T093: respingerea la vot ia cifrele din decizie; T094: validarea picată poartă cifra surselor', () => {
  const dropped = FX.decisions.find((d) => d.slug.includes('safa') && d.selection === 'X2');
  const [c] = legCards({ legs: [{ slug: dropped.slug, selection: 'X2', prob: 0.87, odds: 1.07, odds_estimated: false, status: 'x' }], decisions: FX.decisions, eligible: FX.council_passed, shortlist: SL });
  assert.equal(c.vote_state, 'respins_la_vot');
  assert.match(c.rejection_reason, /0\/3 votanți peste pragul cotei \(93%\)/);
  assert.match(c.rejection_reason, /șansă 90%/); // final_prob, nu eticheta
  assert.equal(c.votes_supporting, 0);
  const failed = legCards({ legs: [{ slug: 'v', selection: '1', prob: 0.8, odds: 1.2, odds_estimated: false, status: 'x' }], decisions: [dropped], shortlist: [{ slug: 'v', selection: '1', prob: 0.8 }], validations: { v: { sources_checked: ['scores24', 'fotmob'] } } })[0];
  assert.equal(failed.vote_state, 'esuat_la_validare');
  assert.match(failed.rejection_reason, /validare: 2\/9 surse acoperite/);
  // fără cifre de la server nu inventăm
  const bare = legCards({ legs: [{ slug: 'v', selection: '1', prob: 0.8, odds: 1.2, odds_estimated: false, status: 'x' }], decisions: [dropped], shortlist: [{ slug: 'v', selection: '1', prob: 0.8 }] })[0];
  assert.match(bare.rejection_reason, /fără cifre de la server/);
});

test('FR-010: nota de încredere nu schimbă șansa și pariul rămâne în tabel', () => {
  const [c] = legCards({ legs: [{ slug: 'a', selection: 'Over 1.5', prob: 0.8, odds: 1.2, odds_estimated: false, status: 'x' }], rows: { a: [goalsRow({ sources_n: 1 })] } });
  assert.equal(c.confidence.level, 'scăzută');
  assert.equal(c.prob, 0.8);
  assert.equal(legCardsMarkdown([c], new Map()).split('\n').filter((l) => /^\| —/.test(l)).length, 1);
});

test('validationFromHistory pe forma din contract: ultima versiune, validatorul cu cele mai puține surse', async () => {
  const { validationFromHistory } = await import('../src/bot/legCards.js');
  assert.equal(validationFromHistory({ validations: [] }), null);
  assert.equal(validationFromHistory({}), null);
  const h = { validations: [
    { version: 1, records: [{ validator: 'v1', attempt: 1, sources_checked: ['news'], data_checks: [] }] },
    { version: 2, records: [
      { validator: 'v1', attempt: 1, sources_checked: ['scores24', 'fotmob', 'news'], data_checks: [] },
      { validator: 'v2', attempt: 1, sources_checked: ['scores24'], data_checks: [] },
    ] },
  ] };
  const v = validationFromHistory(h);
  assert.equal(v.validator, 'v2');
  assert.deepEqual(v.sources_checked, ['scores24']);
  // și, cap-coadă, cifra ajunge în fișă
  const [c] = legCards({ legs: [{ slug: 'a', selection: '1', prob: 0.8, odds: 1.2, odds_estimated: false, status: 'x' }], decisions: [{ slug: 'z', selection: '1', verdict: 'confirmed', final_prob: 0.9, ballots: [] }], shortlist: [{ slug: 'a', selection: '1', prob: 0.8 }], validations: { a: v } });
  assert.match(c.rejection_reason, /1\/9 surse acoperite/);
});

test('vote_state: half_stake = confirmat; pe listă înainte de orice decizie = în așteptarea votului; final_prob lipsă nu dă „null%”', () => {
  const leg = { slug: 'a', selection: 'X2', prob: 0.87, odds: 1.07, odds_estimated: false, status: 'x' };
  assert.equal(legCards({ legs: [leg], decisions: [{ slug: 'a', selection: 'X2', verdict: 'half_stake', final_prob: 0.9, ballots: [] }] })[0].vote_state, 'confirmat');
  assert.equal(legCards({ legs: [leg], shortlist: [{ slug: 'a', selection: 'X2', prob: 0.87 }] })[0].vote_state, 'in_asteptarea_votului');
  const [c] = legCards({ legs: [leg], decisions: [{ slug: 'a', selection: 'X2', verdict: 'dropped', reason: '0/3', ballots: [] }] });
  assert.ok(!/null/.test(c.rejection_reason));
  assert.match(c.rejection_reason, /șansă necunoscută/);
});

test('T135: fișa pariului are source_role pe fiecare sursă din rând (batch/own_lambda/FS = lower_only)', () => {
  const legs = [{ slug: 'a', selection: 'Over 2.5', prob: 0.8, odds: 1.2, odds_estimated: false, status: 'fără vot orb' }];
  const row = { selection: 'Over 2.5', family: 'goals', probs: { model: 0.7, batch_simulations: 0.6, own_lambda: 0.65, footystats_xg: 0.62, granular_raw: 0.7 }, sources_n: 2, spread_pp: 5 };
  const [c] = legCards({ legs, rows: { a: [row] } });
  assert.deepEqual(c.source_role, { model: 'confirms', batch_simulations: 'lower_only', own_lambda: 'lower_only', footystats_xg: 'lower_only', granular_raw: 'confirms_only_with_another' });
  assert.match(c.source_probs, /simulări PC 60%/);
});
