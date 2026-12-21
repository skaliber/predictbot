import { createBetsClient } from '/home/user/predictbot/src/lib/betsApi.js';
import { readFileSync, writeFileSync } from 'node:fs';
const api = createBetsClient();
const d = JSON.parse(readFileSync('/home/user/predictbot/.bets/tmp/allmatches.json'));
const out = [];
const pick = (o, ks) => Object.fromEntries(ks.map((k) => [k, o?.[k] !== undefined && o?.[k] !== null]));
async function one(m) {
  try {
    const h = await api.history(m.run, m.slug);
    const st = Object.fromEntries(h.steps.map((s) => [s.step, s]));
    const sheet = st.detail?.payload?.sheet ?? {};
    const rows = (h.markets?.at(-1)?.rows) ?? [];
    const oddsP = st.odds?.payload ?? {};
    out.push({
      slug: m.slug, league: m.league, run: m.run, kickoff: m.kickoff_at,
      steps: Object.fromEntries(Object.entries(st).map(([k, s]) => [k, s.status])),
      granular_source: st.detail?.payload?.granular_source ?? null,
      splits_source: sheet.splits?.source ?? null, sample: sheet.splits?.sample ?? null,
      sheet_keys: Object.keys(sheet), sheet_has: pick(sheet, ['h2h','own','form','cards','corners','granular','handicap','monte_carlo','ensemble','favourite','models','ml_1x2','lab','footystats','granular_sheet','totals_goals','bots','subq','table','trends','totals','team_stats']),
      granular_n: Array.isArray(sheet.granular) ? sheet.granular.length : 0,
      errors: Object.keys(sheet.errors ?? {}), single_source: sheet.ensemble?.single_source ?? null,
      fs_available: sheet.footystats?.available ?? null, fs_reason: sheet.footystats?.reason ?? null,
      lab: sheet.lab ? { available: sheet.lab.available ?? null, n: sheet.lab.models?.length ?? null } : null,
      odds_keys: Object.keys(oddsP), odds_sources: Object.keys(oddsP.offers ?? oddsP.odds ?? {}).slice(0, 5),
      n_rows: rows.length,
      families: rows.reduce((a, r) => { const f = r.family ?? (/^Over|^Under/.test(r.selection) ? 'goals' : 'other'); a[f] = (a[f] ?? 0) + 1; return a; }, {}),
      src_n: rows.map((r) => Object.keys(r.prob_by_source ?? {}).length),
      verdicts: rows.reduce((a, r) => { a[r.verdict] = (a[r.verdict] ?? 0) + 1; return a; }, {}),
      real_odds: rows.filter((r) => r.odds > 1 && r.odds_source && r.odds_source !== 'estimată').length,
      src_keys: [...new Set(rows.flatMap((r) => Object.keys(r.prob_by_source ?? {})))],
      rows: rows.map((r) => [r.selection, Object.keys(r.prob_by_source ?? {}), r.verdict, r.odds > 1 && r.odds_source && r.odds_source !== 'estimată' ? 1 : 0, (r.reason ?? '').slice(0, 70), r.prob_eval ?? null]),
    });
  } catch (e) { out.push({ slug: m.slug, league: m.league, err: e.message.slice(0, 80) }); }
}
const q = [...d.matches];
await Promise.all(Array.from({ length: 5 }, async () => { while (q.length) await one(q.shift()); }));
writeFileSync('/home/user/predictbot/.bets/tmp/features2.json', JSON.stringify(out));
console.log(out.length, out.filter((x) => x.err).length);
