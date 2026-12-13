/** Evoluția ambelor echipe ale unui meci, pentru pasul `detail` (contract 1.0.7). */
import { teamEvolution, teamSlug } from './council.js';

/** 404 = echipa n-are datele; orice altă eroare oprește meciul, ca să nu devină `null`. */
const orNull = (p) => p.catch((err) => { if (err?.status === 404) return null; throw err; });

export async function teamsOf(match, { getTeam, getTeamTrends, getTeamStats }, cache = new Map()) {
  const load = async (slug) => {
    const team = await orNull(getTeam(slug));
    if (!team) return null;
    return { team, trends: await orNull(getTeamTrends(slug)), stats: await orNull(getTeamStats(slug, 'last10')) };
  };
  const side = async (name) => {
    const slug = teamSlug(name);
    if (!slug) return null;
    if (!cache.has(slug)) cache.set(slug, load(slug).catch((err) => { cache.delete(slug); throw err; }));
    const data = await cache.get(slug);
    return data ? teamEvolution(data, match.kickoff_at) : null;
  };
  // Pe rând: trei cereri pe echipă, sub același rate limiter.
  const home = await side(match.home);
  return { home, away: await side(match.away) };
}
