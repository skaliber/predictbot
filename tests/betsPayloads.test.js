import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routesSheet, detailStep, ROUTES_MAX_BYTES } from '../src/bot/betsPayloads.js';

const ok = (data) => ({ status: 'ok', data });

test('T131: routesSheet scoate proza de piață din ai-analyses, batch-simulations și news', () => {
  const r = routesSheet({
    get_league: ok({ text: ['Bookmakers see Inter as favourites.', 'Inter controlează jocul în teren propriu.'], score: '2-0' }),
    get_match_batch_simulations: ok({ notes: ['odds of 1.96 for the home side', 'consens din 10 rulări'], avg_over25_pct: 58 }),
    search_news: ok({ items: ['Pariuri: cota a scăzut', 'Absent: portarul titular'] }),
  });
  const s = JSON.stringify(r);
  assert.doesNotMatch(s, /Bookmakers|odds of|Pariuri/i);
  assert.match(s, /Inter controlează/);
  assert.match(s, /consens din 10/);
  assert.equal(r.get_match_batch_simulations.data.avg_over25_pct, 58);
});

test('T131: fără chei market* oriunde în bloc', () => {
  const r = routesSheet({ get_match_batch_simulations: ok({ market_odds: { 1: 2 }, nested: { marketProb: 0.4, keep: 1 } }) });
  assert.doesNotMatch(JSON.stringify(r), /market/i);
  assert.equal(r.get_match_batch_simulations.data.nested.keep, 1);
});

test('T131: peste 12 KB se scot răspunsurile mari, marcat, și blocul încape', () => {
  const big = ok({ rows: Array.from({ length: 400 }, (_, i) => ({ i, name: `jucator ${i}`, pos: 'MF' })) });
  const r = routesSheet({ get_team_squad: big, get_team_players: big, get_match_batch_simulations: ok({ avg_btts_pct: 50 }) });
  assert.ok(Buffer.byteLength(JSON.stringify(r)) <= ROUTES_MAX_BYTES);
  assert.equal(r.get_team_squad.truncated, true);
  assert.ok(r.dropped.includes('get_team_squad'));
  assert.equal(r.get_match_batch_simulations.data.avg_btts_pct, 50);
});

test('T131: dacă nici scoaterea nu ajunge, eroare (nu tăiere tăcută)', () => {
  const huge = { status: 'failed', reason: 'a'.repeat(ROUTES_MAX_BYTES + 10) };
  assert.throws(() => routesSheet({ get_match_batch_simulations: huge }), /plafon/);
});

test('T131: detailStep pune sheet.routes doar prin routesSheet', () => {
  const d = { granular_source: 'predictcamp', routes: { get_match_batch_simulations: ok({ notes: ['odds of 1.96'], avg_btts_pct: 50 }) } };
  const st = detailStep(d, 'detail');
  assert.doesNotMatch(JSON.stringify(st.payload.sheet.routes), /odds of/);
  assert.equal(st.payload.sheet.routes.get_match_batch_simulations.data.avg_btts_pct, 50);
  assert.equal(detailStep({ granular_source: 'predictcamp' }, 'detail').payload.sheet.routes, undefined);
});

test('T131: rutele pe echipă ({home,away}) mari se taie și ele, fără să arunce', () => {
  const side = { status: 'ok', data: { rows: Array.from({ length: 200 }, (_, i) => ({ i, name: `jucator ${i}` })) } };
  const r = routesSheet({ get_team_squad: { home: side, away: side }, get_team_players: { home: side, away: side }, get_match_batch_simulations: ok({ avg_btts_pct: 50 }) });
  assert.ok(Buffer.byteLength(JSON.stringify(r)) <= ROUTES_MAX_BYTES);
  assert.equal(r.get_team_squad.home.truncated, true);
  assert.equal(r.get_team_squad.away.truncated, true);
  assert.ok(r.dropped.includes('get_team_squad'));
  assert.equal(r.get_match_batch_simulations.data.avg_btts_pct, 50);
});

test('T131: rezerva taie și rutele care nu sunt în ordinea fixă, cea mai mare întâi', () => {
  const big = ok({ x: 'a'.repeat(9000) });
  const r = routesSheet({ get_match_batch_simulations: big, get_altceva: ok({ x: 'b'.repeat(5000) }) });
  assert.ok(Buffer.byteLength(JSON.stringify(r)) <= ROUTES_MAX_BYTES);
  assert.equal(r.get_match_batch_simulations.truncated, true);
});

test('T131: cheile de cotă trec (serverul le scoate), proza nu — comportament fixat', () => {
  const r = routesSheet({ get_match_batch_simulations: ok({ odds_1: 2.1, bookmaker_odds: { a: 1 }, avg_btts_pct: 50 }) });
  assert.equal(r.get_match_batch_simulations.data.avg_btts_pct, 50);
  assert.equal(r.get_match_batch_simulations.data.odds_1, 2.1);
});

test('routesSheet comprimă arbitrul și sezonul ligii: nimic nu se taie, arbitrul ajunge la consiliu', async () => {
  const { compactReferee } = await import('../src/bot/routeSources.js');
  const seasons = Array.from({ length: 9 }, (_, i) => ({ fs_season_id: i, stats: { appearances_overall: 2, cards_overall: 8, cards_per_match_overall: 4, yellow_cards_overall: 8, red_cards_overall: 0 }, meta: { league: 'L', season: `20${i}` } }));
  const referee = { name: 'A. Taylor', bio: { nationality: 'Portugal', age: 40 }, seasons, provider_raw: { x: 'z'.repeat(40000) } };
  const season = { fs_season_id: 5, year: '2026/2027', is_current: true, meta: { name: 'PL' }, stats: { seasonAVG_overall: 2.7, noise: 1 }, tables: 'q'.repeat(300000), top_lists: 'q'.repeat(90000), provider_raw: 'q'.repeat(100000), computed_table: [{ team: 'A', pts: 3 }] };
  const r = routesSheet({ get_fs_referee: ok(referee), get_league_season: ok(season), get_league: ok({ id: 1 }), get_match_batch_simulations: ok({ avg_btts_pct: 50 }) });
  assert.equal(r.dropped, undefined);
  assert.equal(r.get_fs_referee.data.name, 'A. Taylor');
  assert.equal(r.get_fs_referee.data.cards_per_match, 4);
  assert.equal(r.get_fs_referee.data.provider_raw, undefined);
  assert.equal(r.get_league_season.data.stats.seasonAVG_overall, 2.7);
  assert.equal(r.get_league_season.data.tables, undefined);
  assert.deepEqual(r.get_league_season.data.computed_table, [{ team: 'A', pts: 3 }]);
  assert.equal(compactReferee(null), null);
  assert.ok(Buffer.byteLength(JSON.stringify(r)) < 12 * 1024);
});
