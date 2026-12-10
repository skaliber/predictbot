#!/usr/bin/env node
/**
 * Fișa completă pe fiecare meci de pe lista de verificare (`verify_list` din
 * raportul /bets): H2H, formă, granular (Over/BTTS cu corecție), colțuri și
 * cartonașe, totaluri și handicap PredictCamp, plus calculul propriu
 * (src/bot/ownEstimate.js) — ca nicio alegere să nu se bazeze pe un singur model.
 *
 *   node scripts/matchDetail.js --report=<betslips.json> [--out=<fișier.json>] [--slugs=a,b] [--markdown]
 *
 * Costă 5 cereri PredictCamp per meci (models, context, granular, trends, totals).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { getMatchModels, getMatchContext, getGranularStats, getCornerCardTrends, getMatchTotals } from '../src/dataFetcher.js';
import { verifyList, favourite } from '../src/bot/decisions.js';
import { splitLambdas, ownMarkets, ownGap } from '../src/bot/ownEstimate.js';
import { granularFreq } from '../src/bot/screening.js';

const args = Object.fromEntries(process.argv.slice(2).filter((s) => s.startsWith('--'))
  .map((s) => { const [k, v] = s.slice(2).split('='); return [k, v ?? true]; }));
if (!args.report) {
  process.stderr.write('Folosire: node scripts/matchDetail.js --report=<betslips.json> [--out=<fișier.json>] [--slugs=a,b] [--markdown]\n');
  process.exit(2);
}
const report = JSON.parse(readFileSync(args.report, 'utf8'));
const all = [...(report.candidates ?? []), ...(report.excluded ?? [])];
const slugs = args.slugs ? String(args.slugs).split(',') : (report.verify_list ?? verifyList(report.candidates ?? []));

const safe = async (fn) => { try { return await fn(); } catch (e) { return { error: e.code ?? e.status ?? e.message }; } };
const data = (x) => (x && !x.error ? (x.data ?? x) : null);
const r1 = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 10 : null);

function digest(c, raw) {
  const m = data(raw.models), ctx = data(raw.context), g = data(raw.granular), t = data(raw.trends), tot = data(raw.totals);
  const fav = favourite(c);
  const h = ctx?.h2h;
  const fm = (a) => (a ?? []).map((x) => `${x.result}${x.goals_for}-${x.goals_against}`).join(' ');
  const lam = g ? splitLambdas(g) : null;
  const own = lam ? ownMarkets(lam.home, lam.away) : null;
  const gl = tot?.totals?.goals;
  const side = (x) => (x ? { avg: x.avg, line: x.line, side: x.side, conf_pct: x.confidence_pct } : null);
  return {
    slug: c.slug,
    match: c.match,
    errors: Object.fromEntries(Object.entries(raw).filter(([, v]) => v?.error).map(([k, v]) => [k, v.error])),
    favourite: fav,
    engine_pick: c.pick ? { selection: c.pick.selection, prob_pct: c.pick.prob_pct, tier: c.tier } : null,
    ensemble: m?.ensemble ? { prediction: m.ensemble.prediction, confidence: m.ensemble.confidence, single_source: m.ensemble.single_source ?? false } : null,
    monte_carlo: m?.elitul?.monte_carlo ? { home: m.elitul.monte_carlo.home_win_prob, draw: m.elitul.monte_carlo.draw_prob, away: m.elitul.monte_carlo.away_win_prob, over25: m.elitul.monte_carlo.over25_prob, btts: m.elitul.monte_carlo.btts_prob } : null,
    h2h: h?.matches_analyzed ? {
      record: `${h.home_wins}-${h.draws}-${h.away_wins}`, n: h.matches_analyzed, avg_goals: h.avg_goals_per_match, over25_pct: h.over25_pct,
      last: (h.matches ?? []).slice(0, 5).map((x) => `${x.date.slice(0, 7)} ${x.home_team} ${x.score_home}-${x.score_away} ${x.away_team}`),
    } : null,
    form: ctx ? { home: fm(ctx.home_form), away: fm(ctx.away_form) } : null,
    // Aceeași frecvență ca motorul (screening.granularFreq): corectată, cu brutul alături.
    granular: (g?.prediction_summary?.markets ?? []).map((x) => ({
      market: x.market, freq_pct: granularFreq(x) ?? null, raw_pct: x.value_pct ?? null,
      shrunk_pct: x.shrunk_pct ?? null, league_pct: x.league_baseline_pct ?? null,
    })),
    splits: lam,
    corners: t?.eligible ? { home: side(t.home_team?.corners), away: side(t.away_team?.corners) } : null,
    cards: t?.eligible ? { home: side(t.home_team?.cards), away: side(t.away_team?.cards) } : null,
    totals_goals: gl?.available ? { expected: gl.expected, lines: Object.fromEntries(gl.lines.map((l) => [l.line, l.over_pct])) } : { unavailable: gl?.reason ?? 'n/a' },
    handicap: tot?.handicap?.available ? tot.handicap.lines.map((l) => ({ line: l.line, home: l.home_win_pct, push: l.push_pct, away: l.away_win_pct })) : null,
    own: own ? {
      home: r1(own.home_win), draw: r1(own.draw), away: r1(own.away_win), over25: r1(own.over25), btts: r1(own.btts_yes),
      home_minus_1_5: r1(own.handicap.home_minus_1_5), away_minus_1_5: r1(own.handicap.away_minus_1_5),
    } : null,
    own_vs_favourite: own && fav ? ownGap(fav.side, own, fav.prob) : null,
    own_vs_engine_pick: own && c.pick ? ownGap(c.pick.selection, own, c.pick.prob_pct / 100) : null,
  };
}

const out = { generated_at: new Date().toISOString(), matches: {} };
for (const slug of slugs) {
  const c = all.find((x) => x.slug === slug);
  if (!c) { out.matches[slug] = { slug, error: 'nu e în raport' }; continue; }
  const [models, context, granular, trends, totals] = await Promise.all([
    safe(() => getMatchModels(slug)), safe(() => getMatchContext(slug)), safe(() => getGranularStats(slug)),
    safe(() => getCornerCardTrends(slug)), safe(() => getMatchTotals(slug)),
  ]);
  out.matches[slug] = digest(c, { models, context, granular, trends, totals });
}
if (args.out) writeFileSync(args.out, JSON.stringify(out, null, 2));

if (args.markdown) {
  const L = ['| Meci | Favorit | Calcul propriu | H2H | Formă G / O | Granular | Totaluri | Handicap −1.5 (PC / al meu) |', '|---|---|---|---|---|---|---|---|'];
  // Un endpoint eșuat nu e „fără date": îl scriem explicit, ca „eroare: <endpoint> <cod>".
  const errCell = (d, ...keys) => {
    const e = keys.filter((k) => d.errors?.[k] !== undefined).map((k) => `eroare: ${k} ${d.errors[k]}`);
    return e.length ? e.join('; ') : null;
  };
  for (const [slug, d] of Object.entries(out.matches)) {
    if (d.error) {
      const name = d.match ? `${d.match.home} – ${d.match.away}` : slug;
      L.push(`| ${name} | eroare: ${d.error} | | | | | | |`);
      continue;
    }
    const f = d.favourite ? `${d.favourite.side} ${Math.round(d.favourite.prob * 100)}%` : '—';
    const ov = d.own_vs_favourite ? `${d.own_vs_favourite.own_pct}%${d.own_vs_favourite.contradicts ? ' ⚠️' : ''}`
      : (errCell(d, 'granular') ?? '—');
    const gr = errCell(d, 'granular') ?? (d.granular.map((x) => {
      const raw = Number.isFinite(x.raw_pct) && x.raw_pct !== x.freq_pct ? ` (brut ${x.raw_pct}%)` : '';
      return `${x.market} ${x.freq_pct ?? '?'}%${raw}`;
    }).join(', ') || '—');
    const tg = d.totals_goals?.lines ? `P2.5 ${d.totals_goals.lines['2.5']}%` : (errCell(d, 'totals') ?? '—');
    // Liniile PredictCamp sunt din perspectiva gazdei: oaspetele −1.5 = `away` pe linia +1.5.
    const pc = (v) => (v != null ? `${v}%` : errCell(d, 'totals') ?? '—');
    const mine = (v) => (v != null ? `${v}%` : errCell(d, 'granular') ?? '—');
    const fh = d.favourite?.side === '2'
      ? `${pc(d.handicap?.find((l) => l.line === 1.5)?.away)} / ${mine(d.own?.away_minus_1_5)}`
      : `${pc(d.handicap?.find((l) => l.line === -1.5)?.home)} / ${mine(d.own?.home_minus_1_5)}`;
    const h2h = d.h2h ? `${d.h2h.record} (n=${d.h2h.n}, P2.5 ${d.h2h.over25_pct}%)` : (errCell(d, 'context') ?? '—');
    const form = d.form ? `${d.form.home} / ${d.form.away}` : (errCell(d, 'context') ?? '? / ?');
    L.push(`| ${d.match.home} – ${d.match.away} | ${f} | ${ov} | ${h2h} | ${form} | ${gr} | ${tg} | ${fh} |`);
    const other = errCell(d, 'models', 'trends');
    if (other) L.push(`| ↳ ${d.match.home} – ${d.match.away} | ${other} | | | | | | |`);
  }
  process.stdout.write(`${L.join('\n')}\n`);
} else if (!args.out) process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
process.stderr.write(`matchDetail: ${slugs.length} meciuri, ${Object.values(out.matches).filter((d) => d.errors && Object.keys(d.errors).length).length} cu erori parțiale\n`);
