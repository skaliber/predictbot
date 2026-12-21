import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_CONFIG, matchDataScore, leagueProfile, leagueProfiles, tierOf, calibrateQuartiles,
  matchInputFromDetail, tiersForMatches, MAX_WEIGHT_KEYS, loadTierConfig,
} from '../src/bot/dataTier.js';

const load = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const ALL = load('../specs/005-data-led-weighing/data/run-features-1-26.json');
const SAMPLE = load('./fixtures/run-features-sample.json');
const Q = { q1: 2, median: 4, q3: 6 };
const CFG = { ...DEFAULT_CONFIG, quartiles: Q };

/** Un meci cu toate sursele din R1 prezente. */
const full = () => ({
  slug: 'a-vs-b-2026-12-21', league: 'X', steps: { detail: 'ok', fotmob: 'ok', news: 'ok', odds: 'ok' },
  granular_source: 'predictcamp', granular_n_line: 20, lineup_type: 'official',
  sheet_has: { lab: true, ml_1x2: false }, lab: { available: true, n: 1 },
  fs_available: true, src_keys: ['own', 'model', 'bet365', 'footystats_xg'],
  rows: [['1', ['own', 'model', 'pc_mc', 'bet365', 'market'], 'respins', 1, 'x', 0.4]],
});

test('R1: ponderile calibrate / oficiale însumează exact 10,0', () => {
  const w = DEFAULT_CONFIG.weights;
  const sum = MAX_WEIGHT_KEYS.reduce((a, k) => a + w[k], 0);
  assert.equal(sum, 10);
  assert.deepEqual(MAX_WEIGHT_KEYS.map((k) => w[k]), [3.0, 2.0, 1.5, 1.0, 1.0, 0.5, 0.5, 0.5]);
  assert.equal(w.granular_scores24, 1.0);
  assert.equal(w.fotmob_estimated, 1.0);
});

test('matchDataScore: toate sursele ⇒ 10,0; nicio sursă ⇒ 0 și missing pe fiecare', () => {
  const a = matchDataScore(full(), CFG);
  assert.equal(a.score, 10);
  assert.equal(a.tier, 'A');
  assert.equal(a.missing.length, 0);
  assert.equal(a.present.length, 8);
  const none = matchDataScore({ slug: 'z', league: 'X', steps: { detail: 'ok' }, rows: [], src_keys: [], sheet_has: {} }, CFG);
  assert.equal(none.score, 0);
  assert.equal(none.tier, 'D');
  assert.deepEqual(none.missing.map((m) => m.source).sort(), ['bet365', 'footystats_xg', 'fotmob', 'granular', 'lab_or_ml1x2', 'news', 'odds_1x2_real', 'sources_1x2']);
  for (const m of none.missing) { assert.ok(['lipsă', 'indisponibilă'].includes(m.state)); assert.ok(m.reason.length > 0); }
});

test('granular scores24 ⇒ 1,0; FotMob last_xi / predicted ⇒ 1,0, official ⇒ 2,0; fără lineup_type ⇒ oficial', () => {
  const g = (o) => matchDataScore({ ...full(), ...o }, CFG);
  assert.equal(g({ granular_source: 'scores24' }).score, 10 - 3 + 1);
  assert.equal(g({ lineup_type: 'last_xi' }).score, 9);
  assert.equal(g({ lineup_type: 'predicted' }).score, 9);
  const old = full(); delete old.lineup_type;
  assert.equal(matchDataScore(old, CFG).score, 10);
});

test('granular PredictCamp cu n < 10 nu numără ca „calibrat”', () => {
  const r = matchDataScore({ ...full(), granular_n_line: 6 }, CFG);
  assert.equal(r.score, 7);
  assert.match(r.missing.find((m) => m.source === 'granular').reason, /n=6/);
});

test('„indisponibilă” (cu motiv) față de „lipsă”', () => {
  const unav = matchDataScore({ ...full(), steps: { ...full().steps, fotmob: 'unavailable' }, fotmob_reason: 'Turnstile' }, CFG);
  const f = unav.missing.find((m) => m.source === 'fotmob');
  assert.equal(f.state, 'indisponibilă');
  assert.match(f.reason, /Turnstile/);
  const absent = full(); delete absent.steps.fotmob;
  assert.equal(matchDataScore(absent, CFG).missing.find((m) => m.source === 'fotmob').state, 'lipsă');
  const fs = matchDataScore({ ...full(), fs_available: false, fs_reason: 'admin_scope_only', src_keys: ['own'] }, CFG);
  const x = fs.missing.find((m) => m.source === 'footystats_xg');
  assert.equal(x.state, 'indisponibilă');
  assert.match(x.reason, /admin_scope_only/);
});

test('leagueProfile: sub 3 meciuri ⇒ „insuficient”; procentele de granular însumează 100', () => {
  const one = leagueProfile([full()], CFG);
  assert.equal(one.tier, 'insuficient');
  assert.equal(one.n_matches, 1);
  const eli = ALL.filter((r) => r.league === 'Eliteserien' && r.steps?.detail);
  assert.ok(eli.length < 3);
  assert.equal(leagueProfile(eli, CFG).tier, 'insuficient');
  // Ligă fără niciun meci cu fișă: nimic măsurat ⇒ null, nu 100% „fără granular”.
  const empty = leagueProfile(ALL.filter((r) => r.league === 'MLS' && !r.steps?.detail).slice(0, 2), CFG);
  assert.equal(empty.n_matches, 0);
  assert.equal(empty.granular_none_pct, null);
  assert.equal(empty.score_mean, null);
  for (const lg of ['Serie A', 'Premier League', 'Super Lig']) {
    const p = leagueProfile(ALL.filter((r) => r.league === lg), CFG);
    assert.ok(Math.abs(p.granular_pc_pct + p.granular_s24_pct + p.granular_none_pct - 100) < 1e-9, lg);
    assert.notEqual(p.tier, 'insuficient');
  }
});

test('prior de ligă: meci fără fișă ⇒ media ligii; în ligă cu 1 meci ⇒ 0 (D)', () => {
  const ten = Array.from({ length: 10 }, () => full());
  const profiles = new Map([['X', leagueProfile(ten, CFG)]]);
  const bare = { slug: 'q', league: 'X', steps: {}, rows: [] };
  const r = matchDataScore(bare, CFG, profiles);
  assert.equal(r.league_prior_used, true);
  assert.equal(r.score, 10);
  const lone = new Map([['X', leagueProfile([full()], CFG)]]);
  const z = matchDataScore(bare, CFG, lone);
  assert.equal(z.score, 0);
  assert.equal(z.tier, 'D');
  assert.equal(z.league_prior_used, false);
  assert.match(z.missing[0].reason, /fără fișă/);
});

test('cuartile: doar pe meciurile cu fișă; margini exacte', () => {
  const q = calibrateQuartiles([0, 2, 4, 6, 8], '2026-12-21');
  assert.deepEqual([q.q1, q.median, q.q3, q.n, q.date], [2, 4, 6, 5, '2026-12-21']);
  assert.equal(tierOf(6, q), 'A');
  assert.equal(tierOf(5.99, q), 'B');
  assert.equal(tierOf(4, q), 'B');
  assert.equal(tierOf(3.99, q), 'C');
  assert.equal(tierOf(2, q), 'C');
  assert.equal(tierOf(1.99, q), 'D');
  assert.equal(tierOf(5, null), 'necalibrat');
  assert.equal(tierOf(5, DEFAULT_CONFIG.quartiles), 'necalibrat');
});

test('regresie pe eșantion: Chelsea A; Safa și Digenis sub A; Trabzonspor sub media Süper Lig', () => {
  const rowsWithSheet = ALL.filter((r) => r.steps?.detail);
  const quart = calibrateQuartiles(rowsWithSheet.map((r) => matchDataScore(r, CFG).score), '2026-12-21');
  const cfg = { ...DEFAULT_CONFIG, quartiles: quart };
  const by = (s) => SAMPLE.find((r) => r.slug.includes(s));
  const t = (s) => matchDataScore(by(s), cfg);
  assert.equal(t('chelsea-vs-aston').tier, 'A');
  assert.notEqual(t('safa-vs-qarabag').tier, 'A');
  assert.notEqual(t('digenis-ipsonas').tier, 'A');
  const mean = leagueProfile(ALL.filter((r) => r.league === 'Super Lig'), cfg).score_mean;
  assert.ok(t('trabzonspor-vs-kocaelispor').score < mean);
});

test('matchInputFromDetail: aceleași surse prezente ca rândul run-features corespunzător', () => {
  const detail = {
    slug: 'a-vs-b-2026-12-21', match: { league: 'X', kickoff: '2026-12-21T20:00:00Z' }, granular_source: 'predictcamp', granular_n_line: 20,
    ensemble: { prediction: '1' }, own: { home: 40 }, monte_carlo: { home: 40 }, lab: { available: true, models: [{}] },
    footystats: { available: true, prematch: { xg: { verified: true } } },
  };
  const input = matchInputFromDetail(detail, { fotmob: { ok: true, lineup_type: 'confirmed' }, news: true, odds_1x2_real: true, bet365: true, n_sources_1x2: 5 });
  const s = matchDataScore(input, CFG);
  assert.equal(s.score, 10);
  assert.deepEqual(s.present.map((p) => p.source).sort(), matchDataScore(full(), CFG).present.map((p) => p.source).sort());
  assert.equal(input.league, 'X');
});

test('tiersForMatches ⇒ Map<slug, A–D> pentru shortlistCouncil', () => {
  const details = [{ slug: 'a', match: { league: 'X' }, granular_source: 'predictcamp', granular_n_line: 20 }, { slug: 'b', match: { league: 'X' } }];
  const m = tiersForMatches(details, CFG);
  assert.ok(m instanceof Map);
  assert.deepEqual([...m.keys()], ['a', 'b']);
  for (const v of m.values()) assert.ok(['A', 'B', 'C', 'D'].includes(v));
  assert.equal(m.get('a'), 'C'); // granular PC calibrat n ≥ 10: 3,0 (între Q1 și mediană)
  assert.equal(m.get('b'), 'D');
});

test('loadTierConfig: fără fișier folosește DEFAULT_CONFIG (necalibrat); JSON corupt aruncă', () => {
  const c = loadTierConfig('/nu/exista.json');
  assert.deepEqual(c, DEFAULT_CONFIG);
  const bad = join(mkdtempSync(join(tmpdir(), 'tier-')), 'x.json');
  writeFileSync(bad, '{nu e json');
  assert.throws(() => loadTierConfig(bad));
});

test('matchInputFromDetail pe un detail din tests/fixtures/match-bundle.json = rândul de referință run-features', () => {
  const bundle = load('./fixtures/match-bundle.json');
  const models = bundle.models.data ?? bundle.models;
  const detail = {
    slug: bundle.slug, match: { league: 'Scottish Premiership' }, granular_source: null,
    own: models.poisson ? { home: 1 } : null, ensemble: models.ensemble ? { prediction: models.ensemble.prediction } : null,
    monte_carlo: models.elitul?.monte_carlo ? { home: 1 } : null, lab: null, footystats: { available: false, reason: 'admin_scope_only' },
  };
  const got = matchDataScore(matchInputFromDetail(detail, {}), CFG);
  // rând de referință în formatul run-features: 3 surse pe 1X2, nimic altceva
  const ref = matchDataScore({
    slug: bundle.slug, league: 'Scottish Premiership', steps: { detail: 'ok' }, granular_source: null, sheet_has: {}, lab: null,
    fs_available: false, fs_reason: 'admin_scope_only', src_keys: [], rows: [['1', ['own', 'ensemble', 'monte_carlo'], 'respins', 0, '', null]],
  }, CFG);
  assert.deepEqual(got.present.map((p) => p.source), ref.present.map((p) => p.source));
  assert.deepEqual(got.present.map((p) => p.source), ['sources_1x2']);
  assert.equal(got.score, ref.score);
  assert.deepEqual(got.missing.map((m) => m.source).sort(), ref.missing.map((m) => m.source).sort());
});

test('matchInputFromDetail pe forma reală matchDetail: n din granular_sheet, lab.covered, fără extras de surse', () => {
  const real = {
    slug: 'a-vs-b-2026-12-21', match: { league: 'X' }, granular_source: 'predictcamp',
    granular_sheet: { markets: [{ calibrated: true, n: 4 }, { calibrated: true, n: 20 }, { calibrated: false, n: 99 }] },
    ensemble: { prediction: '1' }, own: { home: 40 }, monte_carlo: { home: 40 }, lab: { covered: true, models: [] },
    footystats: { available: false, reason: 'admin_scope_only' },
  };
  const input = matchInputFromDetail(real, {});
  assert.equal(input.granular_n_line, 20);
  assert.equal(input.rows[0][1].length, 3); // own + ensemble + monte_carlo, fără extras.n_sources_1x2
  const s = matchDataScore(input, CFG);
  assert.deepEqual(s.present.map((p) => p.source).sort(), ['granular', 'lab_or_ml1x2', 'sources_1x2']);
  // lot FotMob fără lineup_type pe live ⇒ estimat (1,0), nu oficial
  const f = matchDataScore(matchInputFromDetail(real, { fotmob: { ok: true } }), CFG);
  assert.equal(f.present.find((p) => p.source === 'fotmob').weight, 1);
  // ml-1x2 vine din bundle prin extras
  const noLab = matchDataScore(matchInputFromDetail({ ...real, lab: null }, { ml_1x2: true }), CFG);
  assert.ok(noLab.present.some((p) => p.source === 'lab_or_ml1x2'));
});

// ---- SC-001: tabelul M3 din spec, reprodus din run-features-1-26.json (±1 pp) ----
const prof = (lg) => leagueProfile(ALL.filter((r) => r.league === lg), CFG);
const near = (a, b, tol = 1) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b} ±${tol}`);

test('SC-001: procentele din M3 pe 5 ligi, ±1 pp', () => {
  const la = prof('LaLiga');
  near(la.granular_pc_pct, 100); near(la.fotmob_pct, 100); near(la.sources_1x2_mean, 6.4, 0.05); near(la.bet365_pct, 100); near(la.odds_1x2_real_pct, 100);
  const copa = prof('Copa del Rey');
  near(copa.granular_pc_pct, 7); near(copa.granular_s24_pct, 93); near(copa.fotmob_pct, 71); near(copa.sources_1x2_mean, 4.1, 0.05);
  const az = prof('Azerbaijan Premier League');
  near(az.fotmob_pct, 0); near(az.sources_1x2_mean, 4.6, 0.05);
  near(prof('Cypriot First Division').fotmob_pct, 33);
  near(prof('Taça de Portugal').odds_1x2_real_pct, 40); near(prof('Taça de Portugal').granular_pc_pct, 20);
});

test('SC-001: ordinea mediilor — mari > Primeira/Süper Lig > cupe; Cipru și Azerbaidjan sub ele; Eliteserien insuficient', () => {
  const m = (lg) => prof(lg).score_mean;
  const majors = ['LaLiga', 'Serie A', 'Premier League', 'Bundesliga', 'Liga I'];
  const mid = ['Primeira Liga', 'Super Lig'];
  const cups = ['Copa del Rey', 'Coupe de France', 'Taça de Portugal', 'KNVB Beker'];
  for (const a of majors) for (const b of mid) assert.ok(m(a) > m(b), `${a} > ${b}`);
  for (const a of mid) for (const b of cups) assert.ok(m(a) > m(b), `${a} > ${b}`);
  for (const a of mid) for (const b of ['Cypriot First Division', 'Azerbaijan Premier League']) assert.ok(m(a) > m(b), `${a} > ${b}`);
  assert.equal(prof('Eliteserien').tier, 'insuficient');
});

test('config/data-tiers.json: schema, ponderi 10,0, cuartile înghețate', async () => {
  const { validate } = await import('../src/lib/schema.js');
  const schema = load('../specs/005-data-led-weighing/contracts/data-tier.schema.json');
  const cfg = load('../config/data-tiers.json');
  assert.deepEqual(validate(schema, cfg), []);
  assert.ok(cfg.tier_window_pp >= 0);
  assert.equal(MAX_WEIGHT_KEYS.reduce((a, k) => a + cfg.weights[k], 0), 10);
  assert.ok(cfg.quartiles.q1 <= cfg.quartiles.median && cfg.quartiles.median <= cfg.quartiles.q3);
  assert.equal(cfg.thresholds, undefined);
});

test('Chelsea–Aston Villa e ≥ Q3 după calibrarea înghețată', () => {
  const cfg = loadTierConfig();
  const chelsea = SAMPLE.find((r) => r.slug.includes('chelsea-vs-aston'));
  const s = matchDataScore(chelsea, cfg);
  assert.ok(s.score >= cfg.quartiles.q3);
  assert.equal(s.tier, 'A');
});

test('tierExtras: pe un detail live bogat, cu config-ul înghețat real, clasa iese A doar cu extras din rularea live', async () => {
  const { tierExtras, tiersForMatches, loadTierConfig } = await import('../src/bot/dataTier.js');
  const detail = { slug: 'x-vs-y-2026-12-21', match: { league: 'Premier League' }, granular_source: 'predictcamp', granular_sheet: { markets: [{ calibrated: true, n: 30 }] },
    ensemble: { prediction: '1' }, own: { home: 60 }, monte_carlo: { home: 60 }, lab: { covered: true, models: [] },
    footystats: { available: true, prematch: { xg: { verified: true } } } };
  const cfg = loadTierConfig();
  // fără extras: fără FotMob, cotă, Bet365, presă ⇒ sub Q1
  assert.equal(tiersForMatches({ x: detail }, cfg).get(detail.slug), 'D');
  const rows = [{ selection: '1', prob_by_source: { model: 0.5, own: 0.5, pc_mc: 0.5, market: 0.5, bet365: 0.5 }, odds: 1.8, odds_source: 'scores24' }, { selection: 'Over 2.5', prob_by_source: { bet365: 0.6 } }];
  const extras = tierExtras({ rows, steps: { fotmob: 'ok', news: 'ok', odds: 'ok' }, external: { fotmob: { lineup_type: 'confirmed' } } });
  assert.deepEqual(extras, { n_sources_1x2: 5, odds_1x2_real: true, bet365: true, fotmob: { ok: true, lineup_type: 'official' }, news: true });
  assert.equal(tiersForMatches({ x: detail }, cfg, { [detail.slug]: extras }).get(detail.slug), 'A');
  // cotă estimată nu e reală; FotMob picat ⇒ ok:false
  const e2 = tierExtras({ rows: [{ selection: '1', prob_by_source: { model: 0.5 }, odds: 1.8, odds_source: 'estimată' }], steps: { fotmob: 'unavailable' } });
  assert.equal(e2.odds_1x2_real, false);
  assert.equal(e2.fotmob.ok, false);
  assert.deepEqual(tierExtras({}), {});
});

test('tierInfoFromDetail fără extras ⇒ null (nu inventăm o clasă D din fișa singură)', async () => {
  const { tierInfoFromDetail } = await import('../src/bot/dataTier.js');
  assert.equal(tierInfoFromDetail({ slug: 'a', match: { league: 'X' }, own: { home: 1 } }), null);
  assert.ok(tierInfoFromDetail({ slug: 'a', match: { league: 'X' }, own: { home: 1 } }, undefined, { news: true }).tier);
});

test('stepsOfRecord: stages din înregistrarea pipeline ⇒ statusuri; lineup_type normalizat ca la calibrare', async () => {
  const { stepsOfRecord, tierExtras } = await import('../src/bot/dataTier.js');
  const rec = { slug: 'a', stages: { fotmob: { status: 'ok' }, news: { status: 'unavailable', reason: 'x' }, odds: { status: 'ok' } }, markets: [] };
  assert.deepEqual(stepsOfRecord(rec), { fotmob: 'ok', news: 'unavailable', odds: 'ok' });
  assert.deepEqual(stepsOfRecord({}), {});
  const ex = tierExtras({ rows: [], steps: stepsOfRecord(rec), external: { fotmob: { lineup_type: 'Confirmed' } } });
  assert.deepEqual(ex.fotmob, { ok: true, lineup_type: 'official' });
  assert.equal(ex.news, undefined);
});
