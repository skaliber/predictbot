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

test('needsVerification: favorit ≥ 60% (și exclus) sau pick pe goluri ≥ 65% (doar neexclus)', () => {
  assert.equal(needsVerification(cand('a', [0.62, 0.2, 0.18], null)), true);
  assert.equal(needsVerification(cand('b', [0.58, 0.22, 0.2], null)), false);
  const goal = cand('c', [0.4, 0.3, 0.3], null, { pick: { market: 'over_under', selection: 'Under 2.5', prob_pct: 70 } });
  assert.equal(needsVerification(goal), true);
  const lowGoal = cand('d', [0.4, 0.3, 0.3], null, { pick: { market: 'btts', selection: 'BTTS Yes', prob_pct: 60 } });
  assert.equal(needsVerification(lowGoal), false);
  // exclus de motor (ex. NO_ENSEMBLE), dar favoritul de 80% poate fi leg sigur: se verifică
  assert.equal(needsVerification({ ...cand('e', [0.8, 0.1, 0.1], null), excluded: true }), true);
  assert.equal(needsVerification({ ...goal, excluded: true }), false);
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
  // și cele din sită / de pe bilet care așteaptă a doua opinie se numără la neverificate
  assert.deepEqual(s.unverified, ['slip', 'late']);
  const md = decisionsMarkdown(rows);
  assert.equal(md.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| Ora') && !l.startsWith('|---')).length, 4);
  // Tabelul începe cu Ora (RO) | Liga | Meci, cronologic, cu ziua în celulă.
  assert.match(md, /\| Ora \(RO\) \| Liga \| Meci \|/);
  const body = md.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| Ora') && !l.startsWith('|---'));
  assert.deepEqual(body.map((l) => l.split(' | ')[0]), ['| dum 06.12, 12:00', '| dum 06.12, 13:00', '| dum 06.12, 14:00', '| dum 06.12, 21:00']);
});

test('crossCheck raportează meciurile de pe lista obligatorie fără a doua opinie', () => {
  const report = {
    candidates: [cand('a', [0.8, 0.12, 0.08], null), cand('b', [0.7, 0.2, 0.1], null), cand('c', [0.4, 0.3, 0.3], null)],
    sieve: { play: [{ slug: 'a', pick: '1', prob: 0.8, match: { home: 'H-a', away: 'A-a' } }] },
    slips: [],
  };
  report.verify_list = verifyList(report.candidates);
  assert.deepEqual(report.verify_list, ['a', 'b']);
  const res = crossCheck(report, { matches: { a: { found: true, news_found: true } } });
  assert.deepEqual(res.unverified, ['b']);
  const byslug = Object.fromEntries(res.decisions.map((d) => [d.slug, d.decision]));
  assert.equal(byslug.a, 'în sită');
  assert.equal(byslug.b, 'de verificat');
  assert.equal(byslug.c, 'respins pe reguli');
  // „căutat, negăsit" pe scores24, fără FotMob: presa și lotul n-au fost citite → tot neverificat, cu motiv
  const tried = crossCheck(report, { matches: { a: { found: true }, b: { found: false, tried: ['/en/predictions/soccer'] } } });
  assert.deepEqual(tried.unverified, ['b']);
  assert.match(tried.unverified_reasons.b, /negăsit pe scores24/);
  // pagina scores24 găsită (sau FotMob valid) = verificat
  // un bloc FotMob fără XI și fără indisponibili n-a verificat lotul
  const empty = crossCheck(report, { matches: { a: { found: true }, b: { found: false, fotmob: { ok: true, lineup_type: 'unknown', home: { name: 'H-b' }, away: { name: 'A-b' } } } } });
  assert.deepEqual(empty.unverified, ['b']);
  const done = crossCheck(report, { matches: { a: { found: true }, b: { found: false, fotmob: { ok: true, lineup_type: 'predicted', home: { name: 'H-b', unavailable: [] }, away: { name: 'A-b', unavailable: [] } } } } });
  assert.deepEqual(done.unverified, []);
  assert.equal(done.decisions.find((d) => d.slug === 'b').decision, 'respins după verificare');
});

test('poarta de verificare: o intrare creată doar de 5Dollar / PlayerElo nu e verificare', async () => {
  const { mergeFiveDollar } = await import('../src/bot/fiveDollarCheck.js');
  const { mergePlayerElo } = await import('../src/bot/playerEloCheck.js');
  const report = { candidates: [cand('a', [0.7, 0.18, 0.12], null), cand('b', [0.7, 0.18, 0.12], null), cand('c', [0.7, 0.18, 0.12], null)], sieve: { play: [] }, slips: [] };
  report.verify_list = ['a', 'b', 'c'];
  const s24 = { source: 'scores24', matches: { a: { found: true, news_found: true } } };
  const ext = mergePlayerElo(mergeFiveDollar(s24, { matches: { b: { found: false, reason: 'buget oprit: 429' } } }),
    { matches: { c: { found: true, prediction: null } } });
  const r = crossCheck(report, ext);
  assert.deepEqual(r.unverified, ['b', 'c']);
  assert.match(r.unverified_reasons.b, /scores24 nedeschis/);
  assert.match(r.unverified_reasons.b, /Bet365/);
  assert.match(r.unverified_reasons.c, /PlayerElo/);
  const row = (slug) => r.decisions.find((d) => d.slug === slug);
  assert.equal(row('a').decision, 'respins după verificare');
  for (const slug of ['b', 'c']) {
    assert.equal(row(slug).decision, 'de verificat');
    assert.equal(row(slug).verified, false);
    assert.ok(!row(slug).reasons.some((x) => /a doua opinie/.test(x)), 'nu pretinde o opinie care n-a fost citită');
    assert.ok(row(slug).reasons.some((x) => /NEVERIFICAT/.test(x)));
  }
  const md = decisionsMarkdown(r.decisions);
  assert.match(md, /2 meciuri peste pragurile de verificare n-au încă a doua opinie/);
  // decideMatch respinge și o intrare marcată explicit neverificată, chiar dacă ajunge în hartă
  const d = decideMatch(report.candidates[1], { verified: new Map([['b', { verified: false, verdict: 'neutru' }]]) });
  assert.equal(d.decision, 'de verificat');
});

test('pragurile implicite sunt cele documentate în SKILL.md', () => {
  assert.equal(VERIFY.favMin, 0.60);
  assert.equal(VERIFY.goalMin, 65);
});

test('sita: un meci exclus de motor dar #1 în sită se verifică și apare „în sită", nu „exclus"', () => {
  const c = {
    slug: 'cvm', excluded: true, tier: 'EXCLUDED',
    match: { home: 'A', away: 'B', kickoff: '2026-12-10T18:00:00Z' },
    pick: { selection: '2', market: '1x2', prob_pct: 55 },
    flags: [{ code: 'CONSENSUS_VS_MARKET', severity: 'exclude', message: 'x' }],
    sieve_inputs: { market: [0.74, 0.16, 0.10], model: [0.3, 0.25, 0.45] },
  };
  assert.equal(needsVerification(c), true, 'favoritul de piață 74% se verifică și fără lista obligatorie');
  assert.equal(needsVerification({ ...c, sieve_inputs: { market: [0.5, 0.3, 0.2], model: [0.3, 0.25, 0.45] } }), false);
  assert.equal(needsVerification(c, { mandatory: new Set(['cvm']) }), true);
  const [row] = decideAll({ candidates: [], excluded: [c], sieve: { play: [{ slug: 'cvm' }] }, verify_mandatory: ['cvm'] });
  assert.equal(row.decision, 'în sită');
  assert.equal(row.verify, true);
  assert.ok(row.reasons.some((r) => /NEVERIFICAT/.test(r)));
});

test('decideMatch: favorit ≥60% exclus de motor → „de verificat", cu NEVERIFICAT', () => {
  const c = { ...cand('ex', [0.72, 0.18, 0.1], null, { pick: { market: 'over_under', selection: 'Over 2.5', prob_pct: 70 } }),
    excluded: true, tier: 'EXCLUDED', flags: [{ code: 'NO_GRANULAR', severity: 'exclude', message: 'x' }] };
  const [row] = decideAll({ candidates: [], excluded: [c], verify_mandatory: [] });
  assert.equal(row.verify, true);
  assert.equal(row.decision, 'de verificat');
  assert.ok(row.reasons.some((r) => /NEVERIFICAT/.test(r)));
});

test('decideMatch: rândul granular citește flag.meta, iar la Sub arată complementul', () => {
  const neutral = { ...cand('lv', [0.4, 0.3, 0.3], null, { pick: { market: 'over_under', selection: 'Under 2.5', prob_pct: 62 } }),
    flags: [{ code: 'GRANULAR_NEUTRAL', severity: 'downgrade', message: 'x', meta: { market: 'over_2_5', freq_pct: 49.3, league_baseline_pct: 52 } }] };
  const [a] = decideAll({ candidates: [neutral], excluded: [] });
  assert.ok(a.reasons.some((r) => /granularul 50\.7% e la media ligii \(48%\)/.test(r)), a.reasons.join(' | '));
  const against = { ...cand('ag', [0.4, 0.3, 0.3], null, { pick: { market: 'over_under', selection: 'Over 2.5', prob_pct: 71 } }),
    excluded: true, flags: [{ code: 'GRANULAR_LINE_AGAINST', severity: 'exclude', message: 'x', meta: { entry: { freq_pct: 48.5, n: 20 } } }] };
  const [b] = decideAll({ candidates: [], excluded: [against] });
  assert.ok(b.reasons.some((r) => /granularul doar 48\.5% \(n=20\)/.test(r)), b.reasons.join(' | '));
});

test('needsVerification: preliminariile (QUALIFYING_ROUND) nu cer verificare, decât dacă sunt obligatorii', () => {
  const q = { ...cand('q', [0.75, 0.15, 0.1], null), excluded: true, flags: [{ code: 'QUALIFYING_ROUND', severity: 'exclude', message: 'x' }] };
  assert.equal(needsVerification(q), false);
  assert.equal(needsVerification(q, { mandatory: new Set(['q']) }), true);
});

test('decideMatch: forma slabă a favoritului pieței (din sită) apare în motive', () => {
  const c = { ...cand('rs', [0.83, 0.11, 0.06], null, { pick: { market: 'over_under', selection: 'Over 2.5', prob_pct: 66 } }),
    sieve: { pick: '1', notes: ['favoritul pieței: Echipa aleasă are 0 victorii în ultimele 5 (LLLLL) — verifică presa'] } };
  const [row] = decideAll({ candidates: [c], excluded: [] });
  assert.ok(row.reasons.some((r) => /favoritul pieței: .*LLLLL/.test(r)), row.reasons.join(' | '));
});

test('decideMatch: forma favoritului din sită rămâne când pick-ul nostru 1X2 e pe partea cealaltă', () => {
  const c = { ...cand('op', [0.7, 0.18, 0.12], null, { pick: { market: '1x2', selection: '2', prob_pct: 40 } }),
    flags: [{ code: 'POOR_FORM_PICK', severity: 'downgrade', message: 'x' }],
    sieve: { pick: '1', notes: ['favoritul pieței: Echipa aleasă are 1 victorii în ultimele 5 (LDLWL) — verifică presa'] } };
  const [row] = decideAll({ candidates: [c], excluded: [] });
  assert.ok(row.reasons.some((r) => /favoritul pieței: .*LDLWL/.test(r)));
  assert.ok(row.reasons.some((r) => /echipa pick-ului nostru are 0–1 victorii/.test(r)));
});

test('ruleReasons: pragul de leg sigur e 80%, ca în buildSafeBuilders', async () => {
  const { VERIFY } = await import('../src/bot/decisions.js');
  assert.equal(VERIFY.safeLeg, 0.8);
  const r = ruleReasons(cand('s', [0.76, 0.14, 0.1], null));
  assert.ok(r.some((x) => /sub pragul de leg sigur \(80%\)/.test(x)), r.join(' | '));
});

test('decideMatch: fără pick, „contra" spune că e față de favorit', () => {
  const report = { candidates: [{ ...cand('k', [0.65, 0.2, 0.15], null, { kickoff: '2026-12-06T19:00:00.000Z' }), pick: null }], excluded: [] };
  const verified = new Map([['k', { verified: true, verdict: 'contrazice', selection: '1', contra: ['scores24 (editor): „a draw"'] }]]);
  const [row] = decideAll(report, { verified });
  assert.ok(row.reasons.some((x) => /^contra față de favorit \(„1"\): scores24/.test(x)), row.reasons.join(' | '));
});

test('decideMatch: a doua opinie pe favorit, cu pick pe cealaltă echipă → „contra față de favorit"', () => {
  const c = { ...cand('k', [0.65, 0.2, 0.15], null, { kickoff: '2026-12-06T19:00:00.000Z' }) };
  c.pick = { market: '1x2', selection: '2', prob_pct: 30 };
  const verified = new Map([['k', { verified: true, verdict: 'contrazice', selection: '1', contra: ['absențe pe partea noastră: X'] }]]);
  const [row] = decideAll({ candidates: [c], excluded: [] }, { verified });
  assert.ok(row.reasons.some((x) => /^contra față de favorit \(„1"\): absențe/.test(x)), row.reasons.join(' | '));
  // pe același pick: „contra" simplu
  const v2 = new Map([['k', { verified: true, verdict: 'contrazice', selection: '2', contra: ['absențe pe partea noastră: X'] }]]);
  const [row2] = decideAll({ candidates: [c], excluded: [] }, { verified: v2 });
  assert.ok(row2.reasons.some((x) => /^contra: absențe/.test(x)), row2.reasons.join(' | '));
});

test('ruleReasons: 79.6% e sub pragul de 80%, ca în buildSafeBuilders, cu o zecimală', () => {
  const r = ruleReasons(cand('s', [0.796, 0.124, 0.08], null));
  assert.ok(r.some((x) => /la 79\.6%, sub pragul de leg sigur \(80%\)/.test(x)), r.join(' | '));
});

test('crossCheck: pe un meci de pe bilet cu leg pe goluri, rândul arată verdictul legului, nu al favoritului', () => {
  const goals = { market: 'over_under', selection: 'Over 2.5', prob_pct: 70 };
  const c = cand('az', [0.7, 0.18, 0.12], null, { pick: goals });
  const report = {
    candidates: [c], excluded: [],
    sieve: { play: [] },
    slips: [{ id: 1, stake_ron: 50, legs: [{ slug: 'az', match: c.match, pick: goals }] }],
  };
  report.verify_list = ['az'];
  // absențe cheie la gazdă: contra pe favoritul „1", fără parte pe Over 2.5
  const res = crossCheck(report, { matches: { az: { found: true, news_found: true, absences: [{ team: 'home', player: 'Mijatović', status: 'out', key: true }] } } });
  const row = res.decisions.find((d) => d.slug === 'az');
  assert.equal(row.decision, 'pe bilet');
  assert.ok(!row.reasons.some((r) => /față de favorit/.test(r)), row.reasons.join(' | '));
  assert.ok(!row.reasons.some((r) => /a doua opinie: prudență/.test(r)), row.reasons.join(' | '));
});

test('crossCheck: pick-ul sitei scos pentru rotație apare „scos din sită", nu „în sită"', () => {
  const c = cand('bou', [0.8, 0.12, 0.08], null);
  const report = { candidates: [c], excluded: [], sieve: { play: [{ slug: 'bou', pick: '1', prob: 0.8, match: c.match }] }, slips: [] };
  report.verify_list = ['bou'];
  const res = crossCheck(report, { matches: { bou: { found: true, news_found: true, rotation: [{ team: 'home', level: 'heavy' }] } } });
  assert.equal(res.decisions.find((d) => d.slug === 'bou').decision, 'scos din sită');
  assert.deepEqual(res.external_excluded, [{ slug: 'bou', side: 'home', reason: 'rotation', changes: null }]);
  assert.ok(res.decisions.find((d) => d.slug === 'bou').reasons.some((r) => /scos de a doua opinie: „1" \(pick-ul sitei\)/.test(r)));
});

test('crossCheck: rotația ajunge în external_excluded și când pick-ul nostru e pe goluri; dubla șansă iese și ea', () => {
  const goals = { market: 'over_under', selection: 'Over 1.5', prob_pct: 85 };
  const c = cand('m', [0.3, 0.25, 0.45], null, { pick: goals });
  const report = { candidates: [c], excluded: [], sieve: { play: [{ slug: 'm', pick: '2', prob: 0.45, match: c.match }] },
    slips: [{ id: 1, stake_ron: 50, legs: [{ slug: 'm', match: c.match, pick: goals }] }] };
  report.verify_list = ['m'];
  const ext = { found: true, news_found: true, rotation: [{ team: 'away', changes: 7 }] };
  const res = crossCheck(report, { matches: { m: ext } });
  assert.deepEqual(res.external_excluded, [{ slug: 'm', side: 'away', reason: 'rotation', changes: 7 }]);
  // pick-ul sitei „2" scos, dar meciul are pe bilet Peste 1.5 neatins → rămâne „pe bilet", cu motivul
  const row = res.decisions.find((d) => d.slug === 'm');
  assert.equal(row.decision, 'pe bilet');
  assert.ok(row.reasons.some((r) => /scos de a doua opinie: „2"/.test(r)), row.reasons.join(' | '));
  assert.ok(res.weighed['m|Over 1.5'].flags.every((f) => f.code !== 'EXTERNAL_ROTATION'));
});

test('detailSlugs: --slugs explicit, --all = tot raportul, altfel verify_list', async () => {
  const { detailSlugs } = await import('../src/bot/decisions.js');
  const report = { candidates: [{ slug: 'a' }, { slug: 'b' }], excluded: [{ slug: 'c' }, { slug: 'a' }], verify_list: ['b'] };
  assert.deepEqual(detailSlugs(report, { all: true }), ['a', 'b', 'c']);
  assert.deepEqual(detailSlugs(report), ['b']);
  assert.deepEqual(detailSlugs(report, { slugs: 'c,a', all: true }), ['c', 'a']);
});
