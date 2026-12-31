import { test } from 'node:test';
import assert from 'node:assert/strict';
import { squadCompare, nextFixture, tableStake, nextStake, matchContext, dominance, contextMarkdown } from '../src/bot/matchContext.js';

const fm = { lineup_type: 'predicted', home: { formation: '4-2-3-1', starters_market_value: 697e6, average_age: 26.2 }, away: { formation: '4-3-3', starters_market_value: 230e6, average_age: 25 } };

test('valoarea lotului: raport și echipa dominantă', () => {
  const s = squadCompare(fm);
  assert.equal(s.known, true);
  assert.ok(Math.abs(s.ratio - 3.03) < 0.01);
  assert.equal(s.dominant, 'home');
  assert.equal(squadCompare({ home: { starters_market_value: 100e6 }, away: {} }).known, false);
  assert.equal(squadCompare({ home: { starters_market_value: 120e6 }, away: { starters_market_value: 100e6 } }).dominant, null);
});

test('meciul următor: cel mai apropiat după start, nu același meci', () => {
  const ko = '2026-12-19T20:00:00Z';
  const fx = [
    { home: 'Barcelona', away: 'Real Sociedad', kickoff_at: ko },
    { home: 'Villarreal', away: 'Barcelona', kickoff_at: '2026-12-23T20:00:00Z', league_name: 'LaLiga' },
    { home: 'Barcelona', away: 'Chelsea', kickoff_at: '2026-12-22T20:00:00Z', league_name: 'Champions League' },
  ];
  const n = nextFixture(fx, 'Barcelona', ko);
  assert.equal(n.opponent, 'Chelsea');
  assert.equal(n.days_after, 3);
  assert.equal(n.venue, 'acasă');
  assert.equal(nextFixture(fx, 'Getafe', ko), null);
  const rangers = [{ home: 'Rangers', away: 'Celtic', kickoff_at: '2026-12-22T20:00:00Z', league_name: 'Scottish Premiership' }];
  assert.equal(nextFixture(rangers, 'Queens Park Rangers', ko), null);
  assert.equal(nextFixture(fx, 'FC Barcelona', ko).opponent, 'Chelsea');
  assert.equal(nextStake(n).rotation_risk, 'high');
  assert.equal(nextStake({ competition: 'LaLiga', days_after: 7, opponent: 'X' }).rotation_risk, 'low');
  assert.equal(nextStake(null).known, false);
});

test('miza în clasament', () => {
  const t = { home: { position: 1, played: 17 }, away: { position: 18, played: 17 }, size: 20 };
  assert.equal(tableStake(t, 'home').zone, 'titlu');
  assert.equal(tableStake(t, 'away').zone, 'retrogradare');
  assert.equal(tableStake({ home: { position: 10 }, away: { position: 11 }, size: 20 }, 'home').zone, 'mijloc');
  assert.equal(tableStake(null, 'home').known, false);
});

test('Barcelona – Sociedad: dominantă pe lot + clasament + goluri, fără deplasări inventate', () => {
  const match = { home: 'Barcelona', away: 'Real Sociedad', kickoff: '2026-12-19T20:00:00Z' };
  const teams = { home: { form_last10: 'WWWDWWWWWW', last10: { goals_for_pm: 3.6 }, fatigue: { rest_days: 4, matches_last_14d: 3, last_match: { date: '2026-12-15', match: 'X – Barcelona', competition: 'Champions League' } } }, away: { last10: { goals_for_pm: 1.9 } } };
  const ctx = matchContext({ match, fotmob: fm, teams, table: { home: { position: 1 }, away: { position: 6 }, size: 20 } });
  const dom = dominance(ctx);
  assert.equal(dom.side, 'home');
  assert.ok(dom.signals.length >= 2);
  assert.ok(ctx.missing.includes('next:home') && ctx.missing.includes('previous:away'));
  assert.equal(ctx.complete, false);
  const md = contextMarkdown(ctx);
  assert.match(md, /Valoarea XI/);
  assert.match(md, /necunoscut/);
  assert.match(md, /Echipă dominantă: \*\*Barcelona\*\*/);
});

test('fără dominanță când semnalele sunt mixte', () => {
  const ctx = matchContext({ match: { home: 'A', away: 'B', kickoff: '2026-12-19T20:00:00Z' }, fotmob: { home: { starters_market_value: 100e6 }, away: { starters_market_value: 90e6 } }, table: { home: { position: 8 }, away: { position: 9 }, size: 20 } });
  assert.equal(dominance(ctx), null);
});
