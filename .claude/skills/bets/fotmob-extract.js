// Runs IN THE PAGE of a FotMob match (https://www.fotmob.com/matches/<slug>/<code>#<id>).
// Returns raw data: lineups by line with season ratings, absences, form and H2H. Interprets nothing.
// Warning: the order of the teams in the FotMob slug is NOT home–away; home/away come from `general`.
(() => {
  const nd = document.getElementById('__NEXT_DATA__');
  if (!nd) return { ok: false, reason: 'no __NEXT_DATA__ (page not loaded or layout changed)' };
  const pp = JSON.parse(nd.textContent)?.props?.pageProps ?? {};
  const g = pp.general ?? {}, c = pp.content ?? {}, lu = c.lineup ?? {};
  const LINES = { 0: 'gk', 1: 'def', 2: 'mid', 3: 'att' };
  const r2 = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);
  const avg = (xs) => { const v = xs.filter(Number.isFinite); return v.length ? r2(v.reduce((s, x) => s + x, 0) / v.length) : null; };

  const team = (t) => {
    if (!t) return null;
    const starters = (t.starters ?? []).map((p) => ({
      name: p.name,
      line: LINES[p.usualPlayingPositionId] ?? null,
      rating: p.performance?.seasonRating ?? null,
      goals: p.performance?.seasonGoals ?? 0,
      assists: p.performance?.seasonAssists ?? 0,
      market_value: p.marketValue ?? null,
    }));
    const byLine = {};
    for (const l of ['gk', 'def', 'mid', 'att']) {
      const ps = starters.filter((p) => p.line === l);
      byLine[l] = { n: ps.length, avg_rating: avg(ps.map((p) => p.rating)), goals: ps.reduce((s, p) => s + p.goals, 0), assists: ps.reduce((s, p) => s + p.assists, 0) };
    }
    return {
      name: t.name,
      formation: t.formation ?? null,
      coach: t.coach?.name ?? null,
      avg_rating: avg(starters.map((p) => p.rating)),
      by_line: byLine,
      starters,
      average_age: t.averageStarterAge ?? null,
      starters_market_value: t.totalStarterMarketValue ?? null,
      unavailable: (t.unavailable ?? []).map((p) => ({
        name: p.name,
        type: p.unavailability?.type ?? null,            // injury | suspension | international | …
        expected_return: p.unavailability?.expectedReturn ?? null,
        market_value: p.marketValue ?? null,
      })),
    };
  };

  const form = (c.matchFacts?.teamForm ?? []).map((xs) => (xs ?? []).map((m) => m.resultString).join(''));
  const box = c.matchFacts?.infoBox ?? {};
  return {
    ok: true,
    url: location.href.split('#')[0],
    match_id: g.matchId ?? null,
    league: g.leagueName ?? null,
    round: g.leagueRoundName ?? null,
    kickoff_utc: box['Match Date']?.utcTime ?? null,
    date_confirmed: box['Match Date']?.isDateCorrect ?? null,
    started: !!g.started, finished: !!g.finished,
    stadium: box.Stadium?.name ?? null,
    // lastStarting11 = the previous match's lineup (not a prediction); predicted / confirmed come close to kick-off
    lineup_type: lu.lineupType ?? null,
    home: team(lu.homeTeam) ?? { name: g.homeTeam?.name ?? null },
    away: team(lu.awayTeam) ?? { name: g.awayTeam?.name ?? null },
    form_last5: { home: form[0] ?? null, away: form[1] ?? null },
    h2h: c.h2h?.summary ? { home_wins: c.h2h.summary[0], draws: c.h2h.summary[1], away_wins: c.h2h.summary[2], matches: c.h2h.matches?.length ?? null } : null,
  };
})();
