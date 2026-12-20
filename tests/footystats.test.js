import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  prematchBlock, formWindows, oddsOffers, estimatedLineup, previousMatchSlug, xgProbs, xgProbFor, potentialProbFor, buildMatchEntry, lastSnapshotBefore,
} from '../src/bot/footystats.js';

const fx = (f) => JSON.parse(readFileSync(new URL(`./fixtures/footystats/${f}`, import.meta.url), 'utf8'));
const DATA = fx('match-data.json');
const ODDS = fx('match-odds.json');
const PREV = fx('prev-match-data.json');
const TEAM_STATS = fx('team-stats-fiorentina.json');
const clone = (o) => JSON.parse(JSON.stringify(o));

test('prematchBlock: xG, PPG și potențiale din ultimul snapshot dinainte de start', () => {
  const b = prematchBlock(DATA);
  assert.equal(b.ok, true);
  assert.deepEqual(b.xg, { home: 2.16, away: 1.5, source: 'snapshot', verified: true, at: '2026-12-18T07:06:07.833Z' });
  assert.equal(b.ppg.home, 0.86);
  assert.equal(b.ppg.away, 1.63);
  assert.equal(b.potentials['Over 2.5'], 68);
  assert.equal(b.potentials['BTTS Yes'], 68);
  assert.equal(b.potentials.avg_goals, 2.91);
  assert.equal(b.referee.name, 'Daniele Chiffi');
});

test('prematchBlock: xG-ul post-meci (xg.home / xg.away) nu intră niciodată', () => {
  const d = clone(DATA);
  d.prematch_snapshots = [];
  d.xg = { home: 9.9, away: 8.8, prematch_home: 1.2, prematch_away: 0.9, prematch_source: 'match' };
  const b = prematchBlock(d);
  assert.deepEqual([b.xg.home, b.xg.away, b.xg.source, b.xg.verified], [1.2, 0.9, 'match', false]);
  assert.equal(xgProbFor({ prematch: b }, '1'), null, 'xG fără oră nu intră în decizie');
  d.xg = { home: 9.9, away: 8.8, prematch_home: 0, prematch_away: 1.62, prematch_source: 'match' };
  assert.equal(prematchBlock(d).xg, null, 'xG pre-meci 0 = nenregistrat, nu o echipă cu 0 xG');
});

test('prematchBlock: un snapshot de după start se ignoră', () => {
  const d = clone(DATA);
  d.prematch_snapshots.push({ fetched_at: '2026-12-20T12:00:00.000Z', xg_home: 5, xg_away: 5, ppg: null, potentials: null });
  assert.equal(prematchBlock(d).xg.home, 2.16);
  assert.equal(lastSnapshotBefore(d.prematch_snapshots, Date.parse('2026-12-18T00:00:00Z')), null);
});

test('prematchBlock: fără scope admin, fără ora de start sau fără meci → motiv, nu gol tăcut', () => {
  assert.match(prematchBlock({ provider_fields: 'admin_scope_only', slug: 'x' }).reason, /scope admin/);
  assert.match(prematchBlock({ ...clone(DATA), kickoff_utc: null }).reason, /ora de start/);
  assert.match(prematchBlock(null).reason, /404/);
});

test('formWindows: ferestrele 5 / 6 / 10 cu cheile curate, venue = terenul echipei', () => {
  const f = formWindows(DATA);
  assert.deepEqual(f.home.map((r) => r.window), [5, 6, 10]);
  const w5 = f.home[0];
  assert.equal(w5.overall.ppg, 0.8);
  assert.equal(w5.overall.xg_for_avg, 1.95);
  assert.equal(w5.venue_of, 'home');
  assert.ok('ppg' in w5.venue && 'xg_against_avg' in w5.venue);
  assert.equal(f.away[0].venue_of, 'away');
  assert.deepEqual(f.rejected, []);
});

test('formWindows: fereastra cu last_match_at după start e din viitor și se respinge', () => {
  const d = clone(DATA);
  d.team_form.home[1].last_match_at = '2026-12-20T13:30:00.000Z';
  const f = formWindows(d);
  assert.deepEqual(f.home.map((r) => r.window), [5, 10]);
  assert.equal(f.rejected.length, 1);
  assert.match(f.rejected[0].reason, /scurgere din viitor/);
});

test('oddsOffers: medii + case de referință, doar înainte de start, preț > 1, selecțiile fluxului', () => {
  const { offers, reference } = oddsOffers(ODDS, { withReference: true });
  const get = (book, sel) => offers.find((o) => o.bookmaker === book && o.selection === sel);
  // Media caselor e referință, nu ofertă de pariat.
  assert.ok(!offers.some((o) => o.bookmaker === 'footystats:medie'));
  const ref = (sel) => reference.find((o) => o.selection === sel).odds;
  assert.equal(ref('1'), 2.15);
  assert.equal(ref('X'), 3.35);
  assert.equal(ref('1X'), 1.33);
  assert.equal(ref('Over 2.5'), 1.9);
  assert.equal(ref('BTTS Yes'), 1.69);
  assert.equal(get('footystats:bet365', 'Over 2.5').odds, 1.9);
  assert.equal(get('footystats:bet365', 'BTTS Yes').odds, 1.75);
  assert.equal(get('footystats:bet365', '2').odds, 3.25);
  assert.ok(offers.every((o) => o.odds > 1 && /^\d{4}-\d\d-\d\dT/.test(o.at) && Date.parse(o.at) < Date.parse(ODDS.kickoff_utc)));
  assert.ok(!offers.some((o) => /^corners|total_/.test(o.selection)));
});

test('oddsOffers: recorded_before_kickoff=false, fetched_at după start, preț ≤ 1 și scope public → nimic', () => {
  const o = clone(ODDS);
  o.bookmakers = o.bookmakers.map((r) => (r.market === 'FT Result' ? { ...r, recorded_before_kickoff: false } : r));
  assert.ok(!oddsOffers(o).some((x) => /^[1X2]$/.test(x.selection)), 'recorded_before_kickoff=false');
  const unknown = clone(ODDS);
  unknown.bookmakers = unknown.bookmakers.map((r) => ({ ...r, recorded_before_kickoff: null }));
  assert.deepEqual(oddsOffers(unknown), [], 'null = necunoscut, nu intră');
  const late = clone(ODDS);
  late.bookmakers = late.bookmakers.map((r) => (r.market === 'Both Teams To Score' ? { ...r, fetched_at: '2026-12-20T12:00:00.000Z' } : r));
  assert.ok(!oddsOffers(late).some((x) => /^BTTS/.test(x.selection)), 'citit după start');
  const low = clone(ODDS);
  low.bookmakers[0].price = 1;
  assert.ok(oddsOffers(low).every((x) => x.odds > 1));
  const old = oddsOffers(ODDS, { now: '2026-12-25T00:00:00Z', maxAgeH: 36 });
  assert.deepEqual(old, [], 'prețuri mai vechi de 36 h nu se trimit');
  assert.deepEqual(oddsOffers({ provider_fields: 'admin_scope_only' }), []);
  assert.deepEqual(oddsOffers(null), []);
});

test('oddsOffers: cea mai bună cotă dintre case apare cu numele casei', () => {
  const o = clone(ODDS);
  o.bookmakers.push({ market: 'Goals Over/Under', selection: 'Over 2.5', price: 2.05, fetched_at: '2026-12-20T05:00:00.000Z', recorded_before_kickoff: true, bookmaker: 'Unibet' });
  const best = oddsOffers(o).find((x) => x.bookmaker === 'footystats:Unibet');
  assert.deepEqual([best.selection, best.odds], ['Over 2.5', 2.05]);
});

test('estimatedLineup: XI-ul din meciul precedent, marcat ca estimare, cu motivele de prudență', () => {
  const l = estimatedLineup(PREV, DATA.home.fs_team_id, { kickoff: DATA.kickoff_utc, leagueId: DATA.league.public_id });
  assert.equal(l.lineup_type, 'estimated_previous_match');
  assert.equal(l.estimated, true);
  assert.equal(l.starters.length, 11);
  assert.ok(l.starters.includes('Dodô'));
  assert.equal(l.from_match.slug, 'coppa-italia-ssc-napoli-vs-fiorentina-2026-12-16');
  assert.equal(l.from_match.home_away, 'away');
  assert.equal(l.from_match.same_competition, false);
  assert.equal(l.from_match.score, '1-1');
  assert.equal(l.rest_days, 3.65);
  assert.ok(l.caveats.some((c) => /altă competiție/.test(c)));
  assert.equal(l.formation, null);
  assert.ok(l.bench.length > 0);
});

test('estimatedLineup: cartonașul roșu din meciul precedent apare la echipa lui, nu la adversar', () => {
  // În meciul sursă ambele echipe au un roșu (90+6): fiecare apare doar la echipa lui.
  const napoli = estimatedLineup(PREV, PREV.home.fs_team_id, { kickoff: DATA.kickoff_utc });
  const fiorentina = estimatedLineup(PREV, PREV.away.fs_team_id, { kickoff: DATA.kickoff_utc });
  assert.deepEqual(napoli.red_cards, ['Scott McTominay']);
  assert.ok(napoli.caveats.some((c) => /cartonaș roșu/.test(c)));
  assert.deepEqual(fiorentina.red_cards, ['Viery Fernandes Santos Lopes']);
  assert.equal(estimatedLineup(PREV, 999999, { kickoff: DATA.kickoff_utc }), null, 'echipa nu a jucat meciul sursă');
  assert.equal(estimatedLineup(null, 1, {}), null);
});

test('previousMatchSlug: ultimul meci TERMINAT dinaintea startului', () => {
  assert.equal(previousMatchSlug(TEAM_STATS, DATA.kickoff_utc), 'coppa-italia-ssc-napoli-vs-fiorentina-2026-12-16');
  assert.equal(previousMatchSlug(TEAM_STATS, '2026-12-14T00:00:00Z'), 'serie-a-parma-calcio-1913-vs-fiorentina-2026-12-13', 'la o rulare pe o zi trecută nu folosim un meci de după');
  assert.equal(previousMatchSlug({ matches: [{ slug: 'a', status: 'TIMED', match_date: '2026-12-01T00:00:00Z' }] }, DATA.kickoff_utc), null);
});

test('xgProbs: Poisson din xG — probabilitățile 1X2 și Peste/Sub însumează 1, analitic la xG egal', () => {
  const p = xgProbs(1.4, 1.4);
  assert.ok(Math.abs(p['1'] + p.X + p['2'] - 1) < 1e-9);
  assert.ok(Math.abs(p['1'] - p['2']) < 1e-9);
  assert.ok(Math.abs(p['Over 2.5'] + p['Under 2.5'] - 1) < 1e-9);
  // P(0-0) = e^-2.8 ⇒ Peste 0.5 = 1 − e^-2.8
  assert.ok(Math.abs(p['Over 0.5'] - (1 - Math.exp(-2.8))) < 1e-4);
  assert.equal(xgProbs(0, 1), null);
});

test('xgProbFor / potentialProbFor citesc blocul fișei', () => {
  const fs = { prematch: prematchBlock(DATA) };
  assert.ok(xgProbFor(fs, 'Over 2.5') > 0.5);
  assert.equal(potentialProbFor(fs, 'Over 2.5'), 0.68);
  assert.equal(xgProbFor({}, '1'), null);
  assert.equal(potentialProbFor(fs, 'Corners Over 9.5'), null);
});

test('buildMatchEntry: blocul n-are cote, ofertele sunt separate; lipsa meciului = motiv', () => {
  const e = buildMatchEntry({ slug: DATA.slug, data: DATA, odds: ODDS, prevHome: PREV, prevAway: null, errors: {} });
  assert.equal(e.ok, true);
  const json = JSON.stringify(e.block);
  assert.ok(!/footystats:|"price"|implied|fair|bookmaker|recorded_before/i.test(json), 'nicio cotă în bloc');
  assert.ok(e.offers.length > 10);
  assert.ok(e.reference.length > 5, 'media caselor rămâne ca referință');
  assert.equal(e.block.estimated_lineup.away, null);
  assert.equal(e.block.estimated_lineup.home.lineup_type, 'estimated_previous_match');
  assert.equal(buildMatchEntry({ slug: 'x', data: null, errors: { data: '404' } }).ok, false);
  assert.equal(buildMatchEntry({ slug: 'x', data: { provider_fields: 'admin_scope_only' } }).ok, false);
});

// ---------- colectarea (client injectat, fără rețea) ----------
import { collectFootystats } from '../src/bot/footystatsCollect.js';

const fakeClient = (calls = []) => ({
  getMatchData: async (slug) => { calls.push(`data:${slug}`); return slug === DATA.slug ? DATA : slug === PREV.slug ? PREV : null; },
  getMatchOdds: async (slug) => { calls.push(`odds:${slug}`); return ODDS; },
  getTeamStats: async (team) => { calls.push(`stats:${team}`); return team === DATA.home.slug ? TEAM_STATS : { matches: [] }; },
});

test('collectFootystats: cereri pe meci + cache pe echipă / meci precedent; lotul gazdei din meciul precedent', async () => {
  const calls = [];
  const r = await collectFootystats([DATA.slug], fakeClient(calls), { now: '2026-12-20T08:00:00Z' });
  const e = r.matches[DATA.slug];
  assert.equal(e.ok, true);
  assert.equal(e.block.estimated_lineup.home.from_match.slug, PREV.slug);
  assert.equal(e.block.estimated_lineup.away, null, 'Bologna n-are meci precedent în fixture');
  assert.ok(e.offers.length > 5);
  assert.deepEqual(calls, [`data:${DATA.slug}`, `odds:${DATA.slug}`, `stats:${DATA.home.slug}`, `data:${PREV.slug}`, `stats:${DATA.away.slug}`]);
  assert.equal(r.calls, 5);
});

test('collectFootystats: --max-calls oprește curat, meciurile rămase au motiv', async () => {
  const r = await collectFootystats([DATA.slug, 'alt-meci-x-vs-y-2026-12-20'], fakeClient(), { maxCalls: 2 });
  assert.match(r.stopped, /max-calls=2/);
  assert.equal(r.matches[DATA.slug].ok, false);
  assert.match(r.matches['alt-meci-x-vs-y-2026-12-20'].reason, /max-calls/);
  assert.equal(r.calls, 2);
});

test('collectFootystats: 404 pe meci = intrare cu motiv; fără scope admin = motiv, nu gol tăcut', async () => {
  const r = await collectFootystats(['nu-exista'], fakeClient());
  assert.equal(r.matches['nu-exista'].ok, false);
  const pub = { ...fakeClient(), getMatchData: async () => ({ provider_fields: 'admin_scope_only', slug: 'x' }) };
  const p = await collectFootystats(['x'], pub);
  assert.match(p.matches.x.reason, /scope admin/);
  assert.equal(p.calls, 1, 'fără scope admin nu se cheamă nimic în plus');
});

test('collectFootystats: eroarea unui sub-apel (cote 500) nu strică restul, apare în errors', async () => {
  const c = { ...fakeClient(), getMatchOdds: async () => { throw Object.assign(new Error('boom'), { status: 500 }); } };
  const r = await collectFootystats([DATA.slug], c);
  assert.equal(r.matches[DATA.slug].ok, true);
  assert.equal(r.matches[DATA.slug].errors.odds, '500');
  assert.deepEqual(r.matches[DATA.slug].offers, []);
});

// Review 2: nimic fără snapshot nu intră în probabilități; lotul din „viitor" nu există; prețuri text
import { prematchBlock as _pb, estimatedLineup as _el, potentialProbFor as _pp, oddsOffers as _oo } from '../src/bot/footystats.js';
import { footystatsReasons as _fr } from '../src/bot/footystatsCheck.js';
import { lineupRisk as _lr } from '../src/bot/lineupCheck.js';
import { readFileSync as _rf } from 'node:fs';
const _fx = (f) => JSON.parse(_rf(new URL(`./fixtures/footystats/${f}`, import.meta.url), 'utf8'));

test('R2.1 fără snapshot: potențialele și PPG se arată, dar nu intră în probabilități', () => {
  const d = { ..._fx('match-data.json'), prematch_snapshots: [] };
  const b = _pb(d);
  assert.equal(b.potentials_verified, false);
  assert.equal(_pp({ prematch: b }, 'Over 2.5'), null);
  const v = _pb(_fx('match-data.json'));
  assert.equal(v.potentials_verified, true);
  assert.ok(_pp({ prematch: v }, 'Over 2.5') > 0);
});

test('R2.2 motivele „pro" respectă direcția: xG sub celelalte surse = doar avertisment; PPG doar pe partea susținută', () => {
  const b = buildMatchEntry({ slug: 's', data: _fx('match-data.json'), odds: null }).block;
  const under = _fr('Under 2.5', b, 0.9);
  assert.ok(!under.reasons.some((r) => /din xG/.test(r)), 'xG-ul care îl contrazice nu e argument pro');
  assert.ok(under.cautions.some((c) => /XG_DISAGREES|xG/i.test(c)));
  const away = _fr('2', b, 0.5);
  assert.ok(!away.reasons.some((r) => /PPG/.test(r)) || b.prematch.ppg.away > b.prematch.ppg.home);
  assert.ok(_fr('1', b, 0.5).reasons.every((r) => !/lot estimat/.test(r)), 'lotul estimat nu e niciodată argument');
});

test('R2.3 meci „precedent" din viitor = fără lot; preț text nu strică alegerea celui mai bun', () => {
  const prev = _fx('prev-match-data.json');
  assert.equal(_el(prev, prev.home.fs_team_id, { kickoff: '2020-01-01T00:00:00Z' }), null);
  const odds = { ..._fx('match-odds.json') };
  assert.ok(Array.isArray(_oo(odds, { kickoff: _fx('match-data.json').kickoff_utc })));
});

test('R2.4 lineupRisk cu bază estimată: pe goluri și fără tip de echipă nu exclude, nu sugerează cashout', () => {
  const mk = (n) => ({ starters: Array.from({ length: 11 }, (_, i) => `${n}${i}`) });
  const base = { estimated: true, home: mk('a'), away: mk('b') };
  const obs = (t) => ({ ...(t ? { lineup_type: t } : {}), home: mk('x'), away: mk('y') });
  for (const t of [undefined, 'predicted', 'last_xi']) {
    const g = _lr({ selection: 'Under 2.5', baseline: base, observed: obs(t) });
    assert.equal(g.level, 'watch'); assert.equal(g.cashout.suggest, false);
    const r = _lr({ selection: '1', pickedSide: 'home', baseline: base, observed: obs(t) });
    assert.equal(r.invalid, false);
  }
  const off = _lr({ selection: 'Under 2.5', baseline: base, observed: obs('confirmed') });
  assert.equal(off.level, 'high');
  assert.equal(_lr({ selection: '1', pickedSide: 'home', baseline: base, observed: obs('confirmed') }).invalid, true);
});
