import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fallbackGranular, perspective } from '../src/bot/granularFallback.js';
import { granularSheet, granularCheck, safeCandidates } from '../src/bot/granularSheet.js';

const load = (f) => JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8'));
// Extragere reală scores24 (Córdoba – Castellón, Segunda, 13 dec 2026): 10 + 10 meciuri.
const FORM = load('scores24-form-cordoba-castellon.json');
// Răspuns real PredictCamp pe un meci de cupă cu o echipă fără istoric (Mirandés).
const ONE_SIDED = load('granular-one-sided-mirandes.json');

const ev = (o) => ({ finished: true, extra_time: false, ht: [0, 0], corners: null, yellow: null, ...o });

test('perspective: gazdă / oaspete, reprize, totaluri', () => {
  const e = ev({ slug: 'a', home_slug: 'x', away_slug: 'y', ft: [1, 3], ht: [1, 1], corners: [2, 7], yellow: [3, 4] });
  assert.deepEqual(
    { ...perspective(e, 'y'), date: undefined },
    { slug: 'a', date: undefined, venue: 'away', gf: 3, ga: 1, ht_total: 2, sh_total: 2, corners_total: 9, corners_for: 7, corners_against: 2, yellow_total: 7, extra_time: false, tournament: null },
  );
  assert.equal(perspective(e, 'z'), null);
  // Cornere incomplete: nu se adună [null, 5] într-un total de 5.
  const half = perspective(ev({ slug: 'b', home_slug: 'x', away_slug: 'y', ft: [0, 0], corners: [null, 5] }), 'x');
  assert.equal(half.corners_total, null);
  assert.equal(half.corners_for, null);
});

test('fallbackGranular: cifrele numărate de mână pe meciurile reale', () => {
  const g = fallbackGranular(FORM);
  assert.equal(g.ok, true);
  assert.deepEqual(g.sample_matches, { home: 10, away: 10 });
  const o25 = g.over_under_btts.over.find((x) => x.line === 2.5);
  // Córdoba: totaluri 5,4,3,6,3,4,4,2,1,3 → 8/10; Castellón: 2,2,4,0,2,1,2,3,4,3 → 4/10
  assert.equal(o25.home_pct, 80);
  assert.equal(o25.away_pct, 40);
  assert.equal(o25.avg_pct, 60);
  assert.equal(o25.hits, 12);
  assert.equal(o25.sample_size, 20);
  // BTTS: 6/10 și 1/10
  const btts = g.prediction_summary.markets.find((m) => m.market === 'btts');
  assert.equal(btts.value_pct, 35);
  // Colțuri peste 8.5: 9/10 și 6/10
  assert.equal(g.corners.full_time.over_lines.find((x) => x.line === 8.5).avg_pct, 75);
  assert.equal(g.cards.cards_kind, 'yellow_only');
  // Córdoba acasă: 4 meciuri, 12 goluri marcate
  assert.equal(g.team_comparison.home.home.sample_size, 4);
  assert.equal(g.team_comparison.home.home.scored_per_match, 3);
  // forma: cel mai vechi primul (ca PredictCamp)
  assert.deepEqual(g.current_form.home.results, ['W', 'D', 'W', 'W', 'W']);
  assert.equal(g.current_form.results_order, 'oldest_first');
});

test('fallbackGranular: Peste + Sub pe aceeași linie = 100, fără shrunk', () => {
  const g = fallbackGranular(FORM);
  for (const l of [0.5, 1.5, 2.5, 3.5, 4.5]) {
    const o = g.over_under_btts.over.find((x) => x.line === l), u = g.over_under_btts.under.find((x) => x.line === l);
    assert.equal(o.avg_pct + u.avg_pct, 100, `linia ${l}`);
    assert.equal(o.shrunk_pct, undefined);
  }
});

test('fallbackGranular → granularSheet: aceeași fișă, totul brut și semnalat', () => {
  const s = granularSheet(fallbackGranular(FORM));
  assert.equal(s.source, 'scores24');
  assert.equal(s.markets['Over 2.5'].freq_pct, 60);
  assert.equal(s.markets['Over 2.5'].calibrated, false);
  assert.equal(s.markets['BTTS Yes'].one_sided, false);
  // Pe teren, ca PredictCamp (sample_scope "fixture"): Córdoba ACASĂ marchează
  // peste 1.5 în 4/4, Castellón ÎN DEPLASARE primește peste 1.5 în 0/6 → 4 / 10
  // (cumulat, pe aceeași bază ca intervalul; media procentelor ar da 50)
  const ho = s.markets['Home Over 1.5'];
  assert.equal(ho.freq_pct, 40);
  assert.equal(ho.n, 10);
  assert.ok(ho.ci[0] <= ho.freq_pct && ho.freq_pct <= ho.ci[1]);
  assert.deepEqual([ho.scored_pct, ho.opp_conceded_pct], [100, 0]);
  // Sub: componentele sunt și ele răsturnate
  assert.deepEqual([s.markets['Home Under 1.5'].scored_pct, s.markets['Home Under 1.5'].opp_conceded_pct], [0, 100]);
  assert.ok(s.warnings.some((w) => /doar galbene/.test(w)));
  assert.ok(s.warnings.some((w) => /sursă de rezervă: scores24/.test(w)));
  const c = granularCheck(s, { selection: 'Over 2.5', prob: 0.62 });
  assert.ok(c.signals.some((x) => x.code === 'GRANULAR_RAW_ONLY'));
});

test('fallbackGranular: meciul analizat, dublurile, meciurile altora și neterminatele ies', () => {
  const home = { slug: 'h', name: 'H' }, away = { slug: 'a', name: 'A' };
  const mk = (i, team, extra = {}) => ev({ slug: `m${team}${i}`, date: `2026-11-${String(10 + i).padStart(2, '0')}`, home_slug: team, away_slug: 'z', ft: [2, 1], ...extra });
  const hm = [0, 1, 2, 3, 4].map((i) => mk(i, 'h'));
  const am = [0, 1, 2, 3, 4].map((i) => mk(i, 'a'));
  const g = fallbackGranular({
    match_slug: 'target', home, away,
    home_matches: [...hm, hm[0], ev({ slug: 'target', home_slug: 'h', away_slug: 'a', ft: [0, 0] }), ev({ slug: 'other', home_slug: 'q', away_slug: 'z', ft: [1, 1] }), mk(9, 'h', { finished: false })],
    away_matches: am,
  });
  assert.deepEqual(g.sample_matches, { home: 5, away: 5 });
  assert.ok(g.warnings.some((w) => /ignorate/.test(w)));
});

test('fallbackGranular: prelungirile rămân la goluri (FT = 90 de minute), ies din colțuri / cartonașe', () => {
  const home = { slug: 'h' }, away = { slug: 'a' };
  const list = (t) => [0, 1, 2, 3, 4, 5].map((i) => ev({ slug: `${t}${i}`, date: `2026-11-1${i}`, home_slug: t, away_slug: 'z', ft: [3, 3], corners: [5, 5], yellow: [2, 2], extra_time: i === 0 }));
  const g = fallbackGranular({ home, away, home_matches: list('h'), away_matches: list('a') });
  assert.equal(g.over_under_btts.over[0].sample_size, 12);
  assert.equal(g.corners.full_time.over_lines[0].sample_size, 10);
  assert.equal(g.cards.full_time.over_lines[0].sample_size, 10);
  assert.ok(g.warnings.some((w) => /prelungiri — golurile după 90'/.test(w)));
});

test('fallbackGranular: sub 5 meciuri pe o echipă → ok:false, fără linii', () => {
  const home = { slug: 'h' }, away = { slug: 'a' };
  const list = (t, k) => Array.from({ length: k }, (_, i) => ev({ slug: `${t}${i}`, home_slug: t, away_slug: 'z', ft: [1, 0] }));
  const g = fallbackGranular({ home, away, home_matches: list('h', 10), away_matches: list('a', 3) });
  assert.equal(g.ok, false);
  assert.equal(g.over_under_btts, undefined);
  assert.equal(granularSheet(g).ok, false);
  assert.equal(fallbackGranular(null), null);
});

test('PredictCamp cu o singură echipă în bază: liniile sunt one_sided și nu devin candidați', () => {
  const s = granularSheet(ONE_SIDED);
  assert.equal(s.one_sided, true);
  assert.equal(s.markets['Over 2.5'].one_sided, true);
  assert.equal(s.markets['Under 2.5'].one_sided, true);
  assert.match(s.warnings[0], /unei singure echipe/);
  assert.deepEqual(safeCandidates(s), []);
  const c = granularCheck(s, { selection: 'Over 2.5', prob: 0.2 });
  // nu dă AGAINST/LOWER pe o linie unilaterală
  assert.deepEqual(c.signals.map((x) => x.code), ['GRANULAR_ONE_SIDED']);
});

import { formForMatch } from '../src/bot/granularFallback.js';

test('formForMatch: aceleași echipe și dată → ok; inversate → swap', () => {
  const ours = { home: 'Córdoba', away: 'CD Castellón', kickoff: '2026-12-13T17:30:00.000Z' };
  const ok = formForMatch(FORM, ours);
  assert.equal(ok.ok, true);
  assert.equal(ok.swapped, false);
  const rev = formForMatch(FORM, { ...ours, home: 'CD Castellón', away: 'Córdoba' });
  assert.equal(rev.ok, true);
  assert.equal(rev.swapped, true);
  assert.equal(rev.form.home.slug, 'cd-castellon');
  assert.equal(rev.form.home_matches[0].slug, FORM.away_matches[0].slug);
});

test('formForMatch: alt adversar, alt meci, date lipsă → respins cu motiv', () => {
  const ours = { home: 'Córdoba', away: 'CD Castellón', kickoff: '2026-12-13T17:30:00.000Z' };
  assert.match(formForMatch(FORM, { ...ours, away: 'Albacete' }).reason, /nu se potrivesc/);
  assert.match(formForMatch(FORM, { ...ours, kickoff: '2026-12-20T17:30:00.000Z' }).reason, /alt meci/);
  assert.match(formForMatch(FORM, { home: 'Córdoba', away: 'CD Castellón' }).reason, /data meciului lipsește/);
  assert.match(formForMatch({ ok: false, error: 'meciul paginii nu e în starea paginii' }, ours).reason, /a eșuat/);
  const nf = formForMatch({ found: false, reason: 'pagina nu există încă', tried: ['l-spain-copa-del-rey'] }, ours);
  assert.equal(nf.ok, false);
  assert.match(nf.reason, /^scores24 negăsit: pagina nu există încă \(căutat: l-spain-copa-del-rey\)$/);
  // „Real Oviedo" vs „Real Betis" = 0.5 < 0.6
  const real = { ...FORM, home: { slug: 'real-oviedo', name: 'Real Oviedo' }, away: { slug: 'x', name: 'Castellon' } };
  assert.equal(formForMatch(real, { home: 'Real Betis', away: 'Castellon', kickoff: ours.kickoff }).ok, false);
});

test('cartonașe doar galbene: „Peste" rămâne, „Sub" nu se dă', () => {
  const s = granularSheet(fallbackGranular(FORM));
  assert.ok(s.markets['Cards Over 3.5']);
  assert.equal(s.markets['Cards Under 3.5'], undefined);
  assert.ok(!safeCandidates(s).some((c) => /^Cards Under/.test(c.selection)));
});

test('fallbackGranular: totalurile pe echipă și „marchează" sunt pe teren (ca PredictCamp)', () => {
  const g = fallbackGranular(FORM);
  assert.equal(g.goals_scored.sample_scope, 'fixture');
  assert.equal(g.goals_scored.home.full_time.sample_size, 4);   // Córdoba acasă
  assert.equal(g.goals_scored.away.full_time.sample_size, 6);   // Castellón în deplasare
  assert.equal(g.goals_scored.home.full_time.avg_per_match, 3);
  assert.equal(g.team_comparison.home.home.scored_per_match, g.goals_scored.home.full_time.avg_per_match);
  assert.equal(g.will_score_home.periods.overall.scored_pct, 100);
});

test('formForMatch: tineret / rezerve / feminin cu același nume de club → respins', () => {
  const k = '2026-12-13T17:30:00.000Z';
  const yth = { ...FORM, kickoff_utc: k, home: { slug: 'x', name: 'Real Madrid U19' }, away: { slug: 'y', name: 'Manchester City U19' } };
  assert.match(formForMatch(yth, { home: 'Real Madrid', away: 'Manchester City', kickoff: k }).reason, /alt lot/);
  const res = { ...FORM, kickoff_utc: k, home: { slug: 'x', name: 'Celta de Vigo B' }, away: { slug: 'y', name: 'Cordoba CF B' } };
  assert.equal(formForMatch(res, { home: 'Celta de Vigo', away: 'Córdoba', kickoff: k }).ok, false);
  const wom = { ...FORM, kickoff_utc: k, home: { slug: 'x', name: 'Barcelona Women' }, away: { slug: 'y', name: 'Chelsea Women' } };
  assert.equal(formForMatch(wom, { home: 'Barcelona', away: 'Chelsea', kickoff: k }).ok, false);
  // același lot pe ambele părți trece
  assert.equal(formForMatch(yth, { home: 'Real Madrid U19', away: 'Manchester City U19', kickoff: k }).ok, true);
});

test('formForMatch: derby cu nume care diferă doar prin cuvinte-zgomot', () => {
  const k = '2026-12-13T17:30:00.000Z';
  const derby = { ...FORM, kickoff_utc: k, home: { slug: 'mu', name: 'Manchester United' }, away: { slug: 'mc', name: 'Manchester City' } };
  const a = formForMatch(derby, { home: 'Manchester United', away: 'Manchester City', kickoff: k });
  assert.equal(a.ok, true);
  assert.equal(a.swapped, false);
  const b = formForMatch(derby, { home: 'Manchester City', away: 'Manchester United', kickoff: k });
  assert.equal(b.ok, true);
  assert.equal(b.swapped, true);
  // nume care nu decid (doar „Manchester") → refuz, nu ghicim
  assert.equal(formForMatch(derby, { home: 'Manchester Utd', away: 'Man City', kickoff: k }).ok, false);
});

test('formForMatch: „II" și „B" sunt același lot de rezerve', () => {
  const k = '2026-12-13T17:30:00.000Z';
  const f = { ...FORM, kickoff_utc: k, home: { slug: 'rs', name: 'Real Sociedad San Sebastian B' }, away: { slug: 'x', name: 'Leganes' } };
  assert.equal(formForMatch(f, { home: 'Real Sociedad II', away: 'Leganés', kickoff: k }).ok, true);
  assert.equal(formForMatch(f, { home: 'Real Sociedad', away: 'Leganés', kickoff: k }).ok, false);
});

import { squadInfo } from '../src/bot/granularFallback.js';

test('squadInfo: variantele de scriere ale lotului se reduc la aceeași clasă', () => {
  assert.equal(squadInfo('Real Madrid U-19').marks, 'u19');
  assert.equal(squadInfo('Real Madrid U 19').marks, 'u19');
  assert.equal(squadInfo('Flamengo Sub-20').marks, 'u20');
  assert.equal(squadInfo('Inter Under 19').marks, 'u19');
  assert.equal(squadInfo('America Femenil').marks, 'w');
  assert.equal(squadInfo('Barcelona W').marks, squadInfo('Barcelona Women').marks);
  assert.equal(squadInfo('Jong Ajax').marks, squadInfo('Ajax II').marks);
  assert.equal(squadInfo('Real Madrid Castilla').marks, squadInfo('Real Madrid B').marks);
  assert.equal(squadInfo('Real Madrid Castilla').base, 'real madrid');
  assert.equal(squadInfo('Real Madrid').marks, '');
});

test('formForMatch: tineret / feminin scris altfel → respins; același lot scris altfel → acceptat', () => {
  const k = '2026-12-13T17:30:00.000Z';
  const pg = (h, a) => ({ ...FORM, kickoff_utc: k, home: { slug: 'x', name: h }, away: { slug: 'y', name: a } });
  const our = (h, a) => ({ home: h, away: a, kickoff: k });
  for (const [h, a, oh, oa] of [
    ['Real Madrid U-19', 'Manchester City U-19', 'Real Madrid', 'Manchester City'],
    ['Real Madrid U 19', 'Manchester City U 19', 'Real Madrid', 'Manchester City'],
    ['Flamengo Sub-20', 'Palmeiras Sub-20', 'Flamengo', 'Palmeiras'],
    ['America Femenil', 'Chivas Femenil', 'America', 'Chivas'],
  ]) assert.equal(formForMatch(pg(h, a), our(oh, oa)).ok, false, `${h} vs ${oh}`);
  for (const [h, a, oh, oa] of [
    ['Barcelona W', 'Chelsea W', 'Barcelona Women', 'Chelsea Women'],
    ['Inter U19', 'Milan U19', 'Inter U-19', 'Milan U-19'],
    ['Jong Ajax', 'Jong PSV', 'Ajax II', 'PSV II'],
    ['Real Madrid Castilla', 'Celta B', 'Real Madrid B', 'Celta de Vigo B'],
    ['Manchester United', 'Manchester City', 'Manchester United FC', 'Manchester City FC'],
  ]) assert.equal(formForMatch(pg(h, a), our(oh, oa)).ok, true, `${h} vs ${oh}`);
});

test('fallbackGranular: meciuri după start sau mai vechi de 400 de zile nu intră', () => {
  const home = { slug: 'h' }, away = { slug: 'a' };
  const mk = (t, i, date) => ev({ slug: `${t}${i}`, date, home_slug: t, away_slug: 'z', ft: [1, 0] });
  const list = (t) => [
    ...[0, 1, 2, 3, 4].map((i) => mk(t, i, `2026-11-1${i}T12:00:00Z`)),
    mk(t, 8, '2024-05-01T12:00:00Z'),   // H2H vechi
    mk(t, 9, '2026-12-20T12:00:00Z'),   // după meciul nostru
  ];
  const g = fallbackGranular({ home, away, kickoff_utc: '2026-12-13T17:30:00Z', home_matches: list('h'), away_matches: list('a') });
  assert.deepEqual(g.sample_matches, { home: 5, away: 5 });
});

test('squadInfo: Atlético / Next Gen / sufix numeric = echipa B, doar după numele clubului', async () => {
  const { squadInfo } = await import('../src/bot/granularFallback.js');
  assert.deepEqual(squadInfo('Sevilla Atlético'), { base: 'sevilla', marks: 'b' });
  assert.deepEqual(squadInfo('Atlético Madrid').marks, '');
  assert.deepEqual(squadInfo('Club Atlético Tigre').marks, '');
  assert.deepEqual(squadInfo('Real Atlético Garcilaso').marks, '');
  assert.deepEqual(squadInfo('Club Atletico Tucuman').marks, '');
  assert.deepEqual(squadInfo('Juventus Next Gen'), { base: 'juventus', marks: 'b' });
  assert.deepEqual(squadInfo('Zenit-2').marks, 'b');
  assert.deepEqual(squadInfo('Schalke 04').marks, '');
  const ours = { home: 'Juventus', away: 'Sevilla', kickoff: '2026-12-12T20:00:00Z' };
  const f = { ok: true, home: { name: 'Juventus Next Gen' }, away: { name: 'Sevilla Atlético' }, kickoff_utc: '2026-12-12T20:00:00Z' };
  assert.match(formForMatch(f, ours).reason, /alt lot/);
});

test('fallbackGranular: amicalele ies din eșantion, cu avertisment', () => {
  const f = structuredClone(FORM);
  f.home_matches[0].tournament = 'international-clubs-club-friendly-games';
  const a = fallbackGranular(FORM), b = fallbackGranular(f);
  assert.equal(b.sample_matches.home, a.sample_matches.home - 1);
  assert.ok(b.warnings.some((w) => /1 amical, ignorate/.test(w)));
  assert.ok(!b.warnings.some((w) => /neterminate/.test(w)));
});

test('formForMatch: aliasurile verificate trec, un club doar asemănător nu', () => {
  const at = '2026-12-22T15:00:00Z';
  const f = (h, a) => ({ ok: true, home: { name: h }, away: { name: a }, kickoff_utc: at, home_matches: [], away_matches: [] });
  const m = (home, away) => ({ home, away, kickoff: at });
  assert.equal(formForMatch(f('Adana 1954', 'Amed Sportif Faaliyetler'), m('Adana 01', 'Amedspor')).ok, true);
  assert.equal(formForMatch(f('Fenerbahce Istanbul', 'Anagold 24erzincanspor'), m('Fenerbahce', 'Erzincan Refahiyespor')).ok, true);
  assert.equal(formForMatch(f('Adana Demirspor', 'Amed Sportif Faaliyetler'), m('Adana 01', 'Amedspor')).ok, false);
});
