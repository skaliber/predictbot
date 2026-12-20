/**
 * Colectarea FootyStats pe o listă de meciuri (spec 004): o cerere de date și una de cote pe meci,
 * statisticile fiecărei echipe (cache pe echipă) și meciul precedent al fiecăreia (cache pe slug).
 * Clientul e injectat: testele nu ating rețeaua.
 */
import { buildMatchEntry, previousMatchSlug, adminScopeMissing } from './footystats.js';

/**
 * @param {string[]} slugs
 * @param {{getMatchData, getMatchOdds, getTeamStats}} client   funcții `async (arg) => body | null` (404 = null)
 * @param {{maxCalls?: number, now?: string, onProgress?: Function}} opts
 */
export async function collectFootystats(slugs, client, { maxCalls = 250, now = new Date().toISOString(), onProgress = () => {} } = {}) {
  const state = { calls: 0, stopped: null };
  const matchCache = new Map(); // slug → body
  const statsCache = new Map(); // slug echipă → body
  const guard = async (fn) => {
    if (state.calls >= maxCalls) { state.stopped ??= `--max-calls=${maxCalls} atins`; throw Object.assign(new Error(state.stopped), { budget: true }); }
    state.calls += 1;
    return fn();
  };
  const dataOf = (slug) => {
    if (!matchCache.has(slug)) matchCache.set(slug, guard(() => client.getMatchData(slug)).catch((e) => { matchCache.delete(slug); throw e; }));
    return matchCache.get(slug);
  };
  const statsOf = (team) => {
    if (!statsCache.has(team)) statsCache.set(team, guard(() => client.getTeamStats(team)).catch((e) => { statsCache.delete(team); throw e; }));
    return statsCache.get(team);
  };
  const matches = {};
  for (const [i, slug] of slugs.entries()) {
    onProgress(i + 1, slugs.length, slug);
    const errors = {};
    const soft = async (name, fn) => { try { return await fn(); } catch (e) { if (e.budget) throw e; errors[name] = String(e.status ?? e.code ?? e.message); return null; } };
    try {
      const data = await dataOf(slug).catch((e) => { if (e.budget) throw e; errors.data = String(e.status ?? e.code ?? e.message); return null; });
      if (!data || adminScopeMissing(data)) { matches[slug] = buildMatchEntry({ slug, data, errors, now }); continue; }
      const odds = await soft('odds', () => guard(() => client.getMatchOdds(slug)));
      const prevOf = async (side) => {
        const team = data[side]?.slug;
        if (!team) return null;
        const stats = await soft(`${side}_stats`, () => statsOf(team));
        const prevSlug = previousMatchSlug(stats, data.kickoff_utc);
        return prevSlug ? soft(`${side}_previous`, () => dataOf(prevSlug)) : null;
      };
      const prevHome = await prevOf('home');
      const prevAway = await prevOf('away');
      matches[slug] = buildMatchEntry({ slug, data, odds, prevHome, prevAway, errors, now });
    } catch (e) {
      if (!e.budget) throw e;
      matches[slug] = { slug, ok: false, reason: e.message, block: null, offers: [], reference: [], errors: { budget: e.message } };
    }
  }
  return { matches, calls: state.calls, stopped: state.stopped, now };
}

export default { collectFootystats };
