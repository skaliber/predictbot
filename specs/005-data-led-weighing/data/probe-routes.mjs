import * as D from '/home/user/predictbot/src/dataFetcher.js';
import { writeFileSync } from 'node:fs';
const ms = await D.listMatches({ from: '2026-12-21', to: '2026-12-23', limit: 500 });
const run26 = JSON.parse((await import('node:fs')).readFileSync('/home/user/predictbot/.bets/tmp/allmatches.json')).matches.filter((m) => m.run === 26).map((m) => ({ slug: m.slug, league_name: m.league }));
const all = new Map(); for (const m of ms) all.set(m.slug, { slug: m.slug, league_name: m.league_name }); for (const m of run26) all.set(m.slug, m);
const T = async (f) => { try { return await f(); } catch (e) { return { __err: String(e.message).slice(0, 80) }; } };
const out = [];
for (const m of all.values()) {
  const [tot, gran, cct, ml, lab, ctx, models] = await Promise.all([T(() => D.getMatchTotals(m.slug)), T(() => D.getGranularStats(m.slug)), T(() => D.getCornerCardTrends(m.slug)), T(() => D.getMl1x2(m.slug)), T(() => D.getMatchLab(m.slug)), T(() => D.getMatchContext(m.slug)), T(() => D.getMatchModels(m.slug))]);
  const t = tot?.data ?? tot; const tt = t?.totals ?? {};
  out.push({ slug: m.slug, league: m.league_name,
    goals: tt.goals?.available ?? null, corners: tt.corners?.available ?? null, corners_reason: tt.corners?.reason ?? null, sot: tt.sot?.available ?? null, sot_reason: tt.sot?.reason ?? null, handicap: t?.handicap?.available ?? null, tot_err: tot?.__err ?? null,
    gran_err: gran?.__err ?? (gran ? null : 'null'), gran_keys: Object.keys(gran?.data ?? gran ?? {}).slice(0, 12),
    cct_eligible: (cct?.data ?? cct)?.eligible ?? null, cct_err: cct?.__err ?? null,
    ml: ml?.__err ?? (ml ? 'ok' : 'null'), lab: lab?.__err ?? (lab ? (lab.available ?? 'ok') : 'null'), ctx: ctx?.__err ?? (ctx ? 'ok' : 'null'), models: models?.__err ?? (models ? 'ok' : 'null') });
}
writeFileSync('/home/user/predictbot/.bets/tmp/probe.json', JSON.stringify(out));
console.log(out.length);
