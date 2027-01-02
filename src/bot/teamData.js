/** Evoluția ambelor echipe ale unui meci, pentru pasul `detail` (contract 1.0.7). */
import { teamEvolution, teamSlugCandidates } from './council.js';
import { nextFixture, nextStake } from './matchContext.js';

/** 404 = echipa n-are datele; orice altă eroare oprește meciul, ca să nu devină `null`. */
const orNull = (p) => p.catch((err) => { if (err?.status === 404) return null; throw err; });

export async function teamsOf(match, { getTeam, getTeamTrends, getTeamStats }, cache = new Map(), fixtures = null) {
  const load = async (slug) => {
    const team = await orNull(getTeam(slug));
    if (!team) return null;
    return { team, trends: await orNull(getTeamTrends(slug)), stats: await orNull(getTeamStats(slug, 'last10')) };
  };
  const cached = (slug) => {
    if (!cache.has(slug)) cache.set(slug, load(slug).catch((err) => { cache.delete(slug); throw err; }));
    return cache.get(slug);
  };
  const side = async (name) => {
    // „&" în nume: forma fără „and" doar dacă prima dă 404 (Brighton & Hove Albion).
    let data = null;
    for (const slug of teamSlugCandidates(name)) if ((data = await cached(slug))) break;
    const ev = data ? teamEvolution(data, match.kickoff_at) : null;
    if (!ev || !fixtures) return ev;
    // Meciul următor și miza lui (rotație): din programul zilelor următoare, o cerere pe rulare.
    const next = nextFixture(fixtures, name, match.kickoff_at);
    return { ...ev, next_match: next, next_stake: nextStake(next) };
  };
  // Pe rând: trei cereri pe echipă, sub același rate limiter.
  const home = await side(match.home);
  return { home, away: await side(match.away) };
}
