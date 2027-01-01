#!/usr/bin/env node
/**
 * Fișa completă pe fiecare meci de pe lista de verificare (`verify_list` din
 * raportul /bets): H2H, formă, granular (Over/BTTS cu corecție), colțuri și
 * cartonașe, totaluri și handicap PredictCamp, plus calculul propriu
 * (src/bot/ownEstimate.js) — ca nicio alegere să nu se bazeze pe un singur model.
 *
 *   node scripts/matchDetail.js --report=<betslips.json> [--out=<fișier.json>] [--all | --slugs=a,b] [--markdown]
 *
 * `--footystats=<fișier>` (scripts/footystats.js): adaugă `footystats` în fișă (xG, PPG, potențiale, formă pre-meci și lotul
 * estimativ, FĂRĂ cote) și `footystats_check` (flag-uri pe pick-ul motorului, doar local).
 *
 * `--all` = fiecare meci din raport (pipeline-ul /bets cere fișa pe toate, nu doar pe `verify_list`).
 *
 * Costă 5 cereri PredictCamp per meci (models, context, granular, trends, totals).
 *
 * `granular_sheet` e fișa granular-stats completă (src/bot/granularSheet.js):
 * toate liniile de goluri, reprizele, totalurile pe echipă, colțurile,
 * cartonașele, împărțirea pe teren, forma și clasamentul. `granular_check`
 * compară pick-ul motorului cu linia lui, iar `granular_safe` dă liniile
 * frecvente (candidați pentru builderele sigure, nu pick-uri).
 *
 * Unde PredictCamp n-are granular (eroare, gol sau liniile vin dintr-o singură
 * echipă), meciul intră în `granular_needs_fallback`. Agentul extrage ultimele
 * meciuri de pe scores24 (.claude/skills/bets/scores24-form-extract.js), le
 * pune în `data/external/scores24-form-<data>.json` ({ <slug>: extragerea }) și
 * rulează din nou cu `--scores24-form=<fișier>`: fișa se face din ele, cu
 * `granular_source: "scores24"` (brut, necalibrat).
 *
 * Laboratorul ProphitBet (EXPERIMENTAL, spec 008, src/bot/labCheck.js), doar pe ligile cu modele afișate:
 *  - `<out>-lab.json`: blocul întreg, cu mediana ancorată la cotă (sursa `market_lab` din matrice și selector). Separat de fișă, a cărei
 *    cale o primesc și rolurile oarbe;
 *  - `lab` în fișă: doar modelele fără cotă, fără nicio comparație cu piața. `--no-lab` le sare pe amândouă.
 * `--date=YYYY-MM-DD` dă ziua pentru routes-day.json (implicit azi, UTC). `--no-routes` sare rutele integrate din registru (`routes` în fișă: batch-simulations, ai-analyses, ligă, sezon, arbitru, loturi, clasament) și builderele PredictCamp.
 *
 * `<out>-builders.json` (spec 006, src/bot/matchBuilders.js): perechea PredictCamp a fiecărui meci sau motivul pentru care lipsește; separat de
 * fișă, pe care o primesc și rolurile oarbe. Ultima citire dinainte de start rămâne în data/builders/ (`--builders-dir=` o mută), pentru reglare.
 *
 * `<out>-bots.json` (spec 011, src/bot/botTable.js): predicțiile celor 7 boți (crawler, altfel calculate pe loc). Informativ; conține prețul,
 * deci stă separat de fișă. `--no-bots` sare colectarea.
 */
import { readFileSync, rmSync } from 'node:fs';
import { getMatchData, listBuilders, getMatchBuilder, getBuilderModel } from '../src/dataFetcher.js';
import * as routeSources from '../src/routes/sources.js';
import { collectMatchRoutes, collectDayRoutes } from '../src/bot/routeCollect.js';
import { getMatchModels, getMatchContext, getGranularStats, getCornerCardTrends, getMatchTotals, getLabModels, getLabLeagues, getMatchLab } from '../src/dataFetcher.js';
import { blindLab, createLabClient, labFile, labMarkdown } from '../src/bot/labCheck.js';
import { favourite, detailSlugs } from '../src/bot/decisions.js';
import { splitLambdas, ownMarkets, ownGap, isCrossLeague } from '../src/bot/ownEstimate.js';
import { granularFreq } from '../src/bot/screening.js';
import { granularSheet, granularCheck, safeCandidates } from '../src/bot/granularSheet.js';
import { fallbackGranular, formForMatch } from '../src/bot/granularFallback.js';
import { cornerInput } from '../src/models/corners.js';
import { kickoffRo, leagueLabel, mdCell, slugName } from '../src/lib/matchInfo.js';
import { footystatsFlags } from '../src/bot/footystatsCheck.js';
import { attachBuilders, buildersFile, collectBuilders } from '../src/bot/matchBuilders.js';
import { writeJsonAtomic } from '../src/lib/atomicWrite.js';
import { saveBuilders } from '../src/bot/builderResults.js';
import { botsFile } from '../src/bot/botTable.js';
import { collectFromDetail } from '../src/bot/botSources.js';

const args = Object.fromEntries(process.argv.slice(2).filter((s) => s.startsWith('--'))
  // Doar primul „=" separă cheia: o cale cu „=" în ea rămâne întreagă.
  .map((s) => { const t = s.slice(2); const i = t.indexOf('='); return i < 0 ? [t, true] : [t.slice(0, i), t.slice(i + 1)]; }));
if (!args.report) {
  process.stderr.write('Folosire: node scripts/matchDetail.js --report=<betslips.json> [--out=<fișier.json>] [--all | --slugs=a,b] [--scores24-form=<fișier.json>] [--footystats=<footystats.json>] [--markdown]\n');
  process.exit(2);
}
// Un fișier lipsă sau stricat: o linie clară și cod 1, nu un stack trace.
const readJson = (f, what) => {
  try { return JSON.parse(readFileSync(f, 'utf8')); } catch (err) {
    process.stderr.write(`nu pot citi ${what} (${f}): ${err.message}\n`);
    process.exit(1);
  }
};
const report = readJson(args.report, '--report');
const all = [...(report.candidates ?? []), ...(report.excluded ?? [])];
const s24form = args['scores24-form'] ? readJson(args['scores24-form'], '--scores24-form') : {};
// FootyStats (spec 004): fișierul scris de scripts/footystats.js; blocul (fără cote) intră în fișă, deci la consiliu, validatori, votanți și SubQ.
const fsFile = args.footystats ? readJson(args.footystats, '--footystats').matches ?? {} : null;
const slugs = detailSlugs(report, { slugs: args.slugs || null, all: Boolean(args.all) });

const safe = async (fn) => { try { return await fn(); } catch (e) { return { error: e.code ?? e.status ?? e.message }; } };
const data = (x) => (x && !x.error ? (x.data ?? x) : null);
const r1 = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 10 : null);

function digest(c, raw) {
  const m = data(raw.models), ctx = data(raw.context), g = data(raw.granular), t = data(raw.trends), tot = data(raw.totals);
  const fav = favourite(c);
  const h = ctx?.h2h;
  const fm = (a) => (a ?? []).map((x) => `${x.result}${x.goals_for}-${x.goals_against}`).join(' ');
  // PredictCamp întâi; scores24 doar unde PredictCamp lipsește, e gol sau unilateral.
  const names = { home: c.match?.home ?? null, away: c.match?.away ?? null };
  const pcSheet = g ? granularSheet(g, names) : null;
  const pcUsable = Boolean(pcSheet?.ok && pcSheet.goals_usable);
  // Extragerea trebuie să fie chiar meciul nostru (echipe + dată), altfel o ignorăm.
  const fit = !pcUsable && raw.s24form ? formForMatch(raw.s24form, c.match) : null;
  const form = fit?.ok ? fit.form : null;
  const fb = form ? fallbackGranular(form) : null;
  const fbSheet = fb ? granularSheet(fb, names) : null;
  const fbUsable = Boolean(fbSheet?.ok && fbSheet.goals_usable);
  const sheet = pcUsable ? pcSheet : (fbUsable ? fbSheet : pcSheet);
  const granularSource = pcUsable ? 'predictcamp' : fbUsable ? 'scores24' : pcSheet?.ok ? 'predictcamp_one_sided' : 'none';
  const needsFallback = !pcUsable && !fbUsable;
  const fallbackNote = !pcUsable
    ? (fit && !fit.ok ? (/^scores24 negăsit/.test(fit.reason) ? fit.reason : `scores24 respins: ${fit.reason}`)
      : form ? (fbUsable ? (fit.swapped ? 'scores24: gazda/oaspetele inversate după nume' : null) : `scores24: ${(fb?.warnings ?? ['extragere fără date']).join('; ')}`)
        : 'lipsește extragerea scores24 pentru meci')
    : null;
  // Calculul propriu pe aceeași sursă ca fișa (unilateralul PredictCamp n-are oaspetele).
  const lamSrc = pcUsable ? g : fb?.ok ? fb : g;
  const lam = lamSrc ? splitLambdas(lamSrc) : null;
  const own = lam ? ownMarkets(lam.home, lam.away) : null;
  const gl = tot?.totals?.goals;

  // 1X2 nu e o piață granular: acolo nu există linie de comparat.
  const goalsPick = c.pick && !/^[1X2]$|^1X$|^X2$|^12$/i.test(String(c.pick.selection).trim());
  const side = (x) => (x ? { avg: x.avg, line: x.line, side: x.side, conf_pct: x.confidence_pct } : null);
  return {
    slug: c.slug,
    match: c.match,
    errors: Object.fromEntries(Object.entries(raw).filter(([k, v]) => k !== 's24form' && v?.error).map(([k, v]) => [k, v.error])),
    favourite: fav,
    engine_pick: c.pick ? { selection: c.pick.selection, prob_pct: c.pick.prob_pct, tier: c.tier } : null,
    ensemble: m?.ensemble ? { prediction: m.ensemble.prediction, confidence: m.ensemble.confidence, single_source: m.ensemble.single_source ?? false } : null,
    monte_carlo: m?.elitul?.monte_carlo ? { home: m.elitul.monte_carlo.home_win_prob, draw: m.elitul.monte_carlo.draw_prob, away: m.elitul.monte_carlo.away_win_prob, over25: m.elitul.monte_carlo.over25_prob, btts: m.elitul.monte_carlo.btts_prob } : null,
    h2h: h?.matches_analyzed ? {
      record: `${h.home_wins}-${h.draws}-${h.away_wins}`, n: h.matches_analyzed, avg_goals: h.avg_goals_per_match, over25_pct: h.over25_pct,
      last: (h.matches ?? []).slice(0, 5).map((x) => `${x.date.slice(0, 7)} ${x.home_team} ${x.score_home}-${x.score_away} ${x.away_team}`),
    } : null,
    form: ctx ? { home: fm(ctx.home_form), away: fm(ctx.away_form) } : null,
    form_fallback: granularSource === 'scores24' ? { home_ppg: fbSheet.form?.home_ppg ?? null, away_ppg: fbSheet.form?.away_ppg ?? null } : null,
    // Aceeași frecvență ca motorul (screening.granularFreq): corectată, cu brutul alături.
    // Cu rezerva scores24 folosită, prima tabelă arată tot sursa aleasă, nu PredictCamp unilateral.
    granular: granularSource === 'scores24'
      ? [['over_2_5', 'Over 2.5'], ['btts', 'BTTS Yes']].filter(([, k]) => fbSheet.markets[k]).map(([market, k]) => ({
        market: `${market} (scores24, n=${fbSheet.markets[k].n ?? '?'})`, freq_pct: fbSheet.markets[k].freq_pct, raw_pct: fbSheet.markets[k].raw_pct,
        shrunk_pct: null, league_pct: null, one_sided: fbSheet.markets[k].one_sided,
      }))
      : (g?.prediction_summary?.markets ?? []).map((x) => ({
        market: x.market, freq_pct: granularFreq(x) ?? null, raw_pct: x.value_pct ?? null,
        shrunk_pct: x.shrunk_pct ?? null, league_pct: x.league_baseline_pct ?? null,
        one_sided: Boolean(x.sample_matches && (x.sample_matches.home === 0 || x.sample_matches.away === 0)),
      })),
    granular_source: granularSource,
    granular_needs_fallback: needsFallback,
    granular_fallback_note: fallbackNote,
    granular_sheet: sheet ? {
      source: sheet.source, one_sided: sheet.one_sided,
      warnings: sheet.warnings, venue_avg_goals: sheet.venue.venue_avg_goals ?? null,
      home_at_home: sheet.venue.home_at_home, away_away: sheet.venue.away_away,
      form: sheet.form, table: sheet.table, who_scores_first: sheet.context.who_scores_first,
      markets: sheet.markets,
    } : null,
    granular_check: sheet && goalsPick ? granularCheck(sheet, { selection: c.pick.selection, prob: c.pick.prob_pct / 100, aligned: Boolean(c.support?.granular_aligned) }) : null,
    granular_safe: sheet ? safeCandidates(sheet) : [],
    splits: lam ? { ...lam, source: lamSrc === g ? 'predictcamp' : 'scores24' } : null,
    // Intrarea modelului de cornere (src/models/corners.js), din aceeași sursă ca fișa.
    corners_input: (pcUsable ? cornerInput(g) : null) ?? (fbUsable ? cornerInput(fb) : null) ?? cornerInput(g),
    goals_usable: pcUsable || fbUsable,
    corners: t?.eligible ? { home: side(t.home_team?.corners), away: side(t.away_team?.corners) } : null,
    cards: t?.eligible ? { home: side(t.home_team?.cards), away: side(t.away_team?.cards) } : null,
    totals_goals: gl?.available ? { expected: gl.expected, lines: Object.fromEntries(gl.lines.map((l) => [l.line, l.over_pct])) } : { unavailable: gl?.reason ?? 'n/a' },
    handicap: tot?.handicap?.available ? tot.handicap.lines.map((l) => ({ line: l.line, home: l.home_win_pct, push: l.push_pct, away: l.away_win_pct })) : null,
    own: own ? {
      home: r1(own.home_win), draw: r1(own.draw), away: r1(own.away_win),
      // liniile sigure cerute în picks (Peste 1.5, Sub 3.5 / 4.5) se citesc direct de aici
      over15: r1(own.over15), over25: r1(own.over25), over35: r1(own.over35), under35: r1(own.under35), under45: r1(own.under45),
      btts: r1(own.btts_yes),
      home_minus_1_5: r1(own.handicap.home_minus_1_5), away_minus_1_5: r1(own.handicap.away_minus_1_5),
      home_over_1_5: r1(own.team_totals.home_over_1_5), away_over_1_5: r1(own.team_totals.away_over_1_5),
    } : null,
    // În cupele europene / naționale echipele vin din ligi diferite: mediile de goluri nu se
    // compară fără o corecție de forță, deci diferența față de piață nu e un semnal.
    own_vs_favourite: own && fav ? crossLeagueGap(ownGap(fav.side, own, fav.prob), c.match?.league) : null,
    own_vs_engine_pick: own && c.pick ? crossLeagueGap(ownGap(c.pick.selection, own, c.pick.prob_pct / 100), c.match?.league) : null,
  };
}

function crossLeagueGap(g, league) {
  if (!g || !isCrossLeague(league)) return g;
  return { ...g, contradicts: false, cross_league: true };
}

const out = { generated_at: new Date().toISOString(), matches: {} };
const lab = args['no-lab'] ? null : createLabClient({ fetchModels: getLabModels, fetchLeagues: getLabLeagues, fetchMatchLab: getMatchLab });
const labFull = {};
// Instantaneul de la începutul rulării: rezumatul din JSON nu se schimbă la mijloc.
const labFeed = lab ? await lab.feed() : null;
for (const [i, slug] of slugs.entries()) {
  process.stderr.write(`matchDetail: ${i + 1}/${slugs.length} ${slug}\n`);
  const c = all.find((x) => x.slug === slug);
  if (!c) {
    out.matches[slug] = { slug, error: 'nu e în raport — rulează betslips cu o fereastră (--hours / --league) care conține meciul' };
    continue;
  }
  const [models, context, granular, trends, totals] = await Promise.all([
    safe(() => getMatchModels(slug)), safe(() => getMatchContext(slug)), safe(() => getGranularStats(slug)),
    safe(() => getCornerCardTrends(slug)), safe(() => getMatchTotals(slug)),
  ]);
  out.matches[slug] = digest(c, { models, context, granular, trends, totals, s24form: s24form[slug] ?? null });
  if (fsFile) {
    const e = fsFile[slug];
    out.matches[slug].footystats = e?.ok ? e.block : { available: false, reason: e?.reason ?? 'meciul nu e în fișierul FootyStats' };
    // Verdictul pe pick-ul motorului rămâne local (ca granular_check): fișa orbă nu vede pick-ul nostru.
    out.matches[slug].footystats_check = e?.ok && c.pick ? footystatsFlags(c.pick.selection, c.pick.prob_pct / 100, e.block) : [];
  }
  // Rutele integrate din registru (spec 005, FR-011): `--no-routes` le oprește; fiecare cădere se notează în fișă, nu oprește meciul.
  if (!args['no-routes']) {
    const matchData = await safe(() => getMatchData(slug));
    out.matches[slug].routes = (await collectMatchRoutes({ sources: routeSources, slug, matchData: data(matchData) })).routes;
  }
  if (lab) {
    // Lab e opțional și experimental: clientul nu aruncă; o ligă fără model nu costă nicio cerere.
    const l = await lab.forMatch(slug, c.match);
    labFull[slug] = l;
    out.matches[slug].lab = blindLab(l);
  }
}
if (lab) {
  out.lab = { available: labFeed.available, reason: labFeed.reason, notice: labFeed.notice, active_models: labFeed.models.length };
}
out.granular_needs_fallback = Object.values(out.matches).filter((d) => d.granular_needs_fallback).map((d) => d.slug);
// Rutele zilei (health_check, ligile FootyStats): o dată pe rulare, în data/routes/<data>/routes-day.json (citit de raportul zilei).
if (!args['no-routes']) {
  const day = typeof args.date === 'string' ? args.date : new Date().toISOString().slice(0, 10);
  try { await collectDayRoutes({ sources: routeSources, date: day }); } catch (err) { process.stderr.write(`routes-day: ${err.message}\n`); }
}
if (args.out) {
  rmSync(labFile(args.out), { force: true }); // cel vechi nu rămâne lângă o fișă nouă
  writeJsonAtomic(args.out, out);
  if (lab) writeJsonAtomic(labFile(args.out), { generated_at: out.generated_at, matches: labFull });
}

// Builderele PredictCamp (spec 006), după ce fișa e pe disc: nicio cădere sau oprire aici nu o pierde. Fișier separat, nu în fișă.
if (args.out) rmSync(buildersFile(args.out), { force: true }); // cele vechi nu rămân lângă o fișă nouă
if (!args['no-routes']) {
  try {
    const matches = Object.entries(out.matches).filter(([, d]) => !d.error).map(([slug, d]) => ({ slug, kickoff: d.match?.kickoff ?? null }));
    const collected = await collectBuilders({ sources: { listBuilders, getMatchBuilder, getBuilderModel }, matches });
    if (args.out) writeJsonAtomic(buildersFile(args.out), collected);
    saveBuilders(attachBuilders(out, collected), typeof args['builders-dir'] === 'string' ? { root: args['builders-dir'] } : {});
  } catch (err) { process.stderr.write(`buildere: ${err.message}\n`); }
}

// Boții (spec 011), tot după ce fișa e pe disc: informativ, o cădere nu oprește pasul.
if (args.out) rmSync(botsFile(args.out), { force: true });
if (args.out && !args['no-bots']) {
  try { writeJsonAtomic(botsFile(args.out), await collectFromDetail(out)); } catch (err) { process.stderr.write(`boți: ${err.message}\n`); }
}

if (args.markdown) {
  // Ora (RO) și liga în față, la fiecare rând: utilizatorul caută meciul la casă după ele.
  // Un „|" în numele ligii ar rupe coloanele.
  const when = (d) => `${kickoffRo(d.match?.kickoff)} | ${mdCell(leagueLabel(d.match?.league, { slug: d.slug }))}`;
  // Numele meciului: niciodată slug-ul brut; „|" din nume sau din texte nu rupe coloanele.
  const nameOf = (slug, d) => mdCell(d.match?.home && d.match?.away ? `${d.match.home} – ${d.match.away}` : slugName(slug));
  // Cronologic, ca orice tabel cu meciuri; fără oră la final.
  const t = (d) => Date.parse(d.match?.kickoff ?? '') || Infinity;
  const rows = Object.entries(out.matches).sort(([, a], [, b]) => t(a) - t(b));
  const L = ['| Ora (RO) | Liga | Meci | Favorit | Calcul propriu | H2H | Formă G / O | Granular | Totaluri | Handicap −1.5 (PC / al meu) |', '|---|---|---|---|---|---|---|---|---|---|'];
  // Un endpoint eșuat nu e „fără date": îl scriem explicit, ca „eroare: <endpoint> <cod>".
  const errCell = (d, ...keys) => {
    const e = keys.filter((k) => d.errors?.[k] !== undefined).map((k) => `eroare: ${k} ${d.errors[k]}`);
    return e.length ? e.join('; ') : null;
  };
  for (const [slug, d] of rows) {
    if (d.error) {
      L.push(`| ${when(d)} | ${nameOf(slug, d)} | ${mdCell(`eroare: ${d.error}`)} | | | | | | |`);
      continue;
    }
    const f = d.favourite ? `${d.favourite.side} ${Math.round(d.favourite.prob * 100)}%` : '—';
    // Calculul propriu din scores24 (eșantion pe teren, adesea 4–6 meciuri) se marchează.
    const ownSrc = d.splits?.source === 'scores24' ? ` (scores24, n=${d.splits.sample?.home ?? '?'}/${d.splits.sample?.away ?? '?'})` : '';
    const ov = d.own_vs_favourite ? `${d.own_vs_favourite.own_pct}%${d.own_vs_favourite.contradicts ? ' ⚠️' : d.own_vs_favourite.cross_league ? ' (ligi diferite, orientativ)' : ''}${ownSrc}`
      : (errCell(d, 'granular') ?? '—');
    // Cu rezerva scores24 aleasă, eroarea PredictCamp nu ascunde cifrele rezervei.
    const gr = (d.granular_source === 'scores24' ? null : errCell(d, 'granular')) ?? (d.granular.map((x) => {
      const raw = Number.isFinite(x.raw_pct) && x.raw_pct !== x.freq_pct ? ` (brut ${x.raw_pct}%)` : '';
      return `${x.one_sided ? '⚠️ unilateral ' : ''}${x.market} ${x.freq_pct ?? '?'}%${raw}`;
    }).join(', ') || '—');
    const tg = d.totals_goals?.lines ? `P2.5 ${d.totals_goals.lines['2.5']}%` : (errCell(d, 'totals') ?? '—');
    // Liniile PredictCamp sunt din perspectiva gazdei: oaspetele −1.5 = `away` pe linia +1.5.
    const pc = (v) => (v != null ? `${v}%` : errCell(d, 'totals') ?? '—');
    const mine = (v) => (v != null ? `${v}%` : errCell(d, 'granular') ?? '—');
    const fh = d.favourite?.side === '2'
      ? `${pc(d.handicap?.find((l) => l.line === 1.5)?.away)} / ${mine(d.own?.away_minus_1_5)}`
      : `${pc(d.handicap?.find((l) => l.line === -1.5)?.home)} / ${mine(d.own?.home_minus_1_5)}`;
    const h2h = d.h2h ? `${d.h2h.record} (n=${d.h2h.n}, P2.5 ${d.h2h.over25_pct}%)` : (errCell(d, 'context') ?? '—');
    const form = (d.form ? `${d.form.home} / ${d.form.away}` : (errCell(d, 'context') ?? '? / ?'))
      + (d.form_fallback ? ` (scores24 ppg ${d.form_fallback.home_ppg ?? '?'} / ${d.form_fallback.away_ppg ?? '?'})` : '');
    L.push(`| ${when(d)} | ${nameOf(slug, d)} | ${f} | ${mdCell(ov)} | ${mdCell(h2h)} | ${mdCell(form)} | ${mdCell(gr)} | ${mdCell(tg)} | ${mdCell(fh)} |`);
    const other = errCell(d, 'models', 'trends');
    if (other) L.push(`| ${when(d)} | ↳ ${nameOf(slug, d)} | ${mdCell(other)} | | | | | | |`);
  }
  // A doua tabelă: fișa granular completă, pe meci.
  L.push('', '### Granular complet', '',
    '| Ora (RO) | Liga | Meci | Sursă | Pe teren (G acasă / O deplasare) | Formă ppg | Clasament | Pick motor vs granular | Linii frecvente (≥85%, Wilson ≥65) | Atenție |',
    '|---|---|---|---|---|---|---|---|---|---|');
  for (const [slug, d] of rows) {
    if (d.error || !d.match) continue;
    const gs = d.granular_sheet;
    const src = { predictcamp: 'PredictCamp', scores24: 'scores24 (brut)', predictcamp_one_sided: '⚠️ PredictCamp unilateral', none: '⚠️ lipsă' }[d.granular_source] ?? d.granular_source;
    if (!gs || !gs.markets || !Object.keys(gs.markets).length) {
      L.push(`| ${when(d)} | ${nameOf(slug, d)} | ${mdCell(src)} | ${mdCell(`${errCell(d, 'granular') ?? 'fără granular'}${d.granular_fallback_note ? ` — ${d.granular_fallback_note}` : ''}`)} | | | | | |`);
      continue;
    }
    const v = (x) => (x && Number.isFinite(x.scored_per_match) && Number.isFinite(x.conceded_per_match)
      ? `${x.scored_per_match}–${x.conceded_per_match} (${x.avg_goals} g/meci, n=${x.sample_size})` : '—');
    const ppg = `${gs.form.home_ppg ?? '?'} / ${gs.form.away_ppg ?? '?'}`;
    // Cu nume: rândurile clasamentului nu vin în ordinea gazdă / oaspete.
    const tbl = !gs.table ? '—' : gs.table.home
      ? `${gs.table.home.position}. / ${gs.table.away.position}. din ${gs.table.size}`
      : `${gs.table.teams.map((t) => `${t.team} ${t.position}.`).join(', ')} din ${gs.table.size}`;
    const ck = d.granular_check;
    const iv = (e) => (e?.ci ? ` [${e.ci[0]}–${e.ci[1]}]` : '');
    const pick = !ck ? (d.engine_pick ? `${d.engine_pick.selection}: n/a (1X2)` : '—')
      : `${ck.selection} ${ck.entry ? `${ck.entry.freq_pct}%${ck.entry.calibrated ? '' : ' brut'}${iv(ck.entry)}, n=${ck.entry.n ?? '?'}` : 'lipsă'} vs ${d.engine_pick.prob_pct}% → ${ck.signals.map((x) => x.code.replace('GRANULAR_', '')).join(', ')}`;
    const safeL = d.granular_safe.map((x) => `${x.selection} ${x.freq_pct}%${x.calibrated ? '' : '*'} (≥${x.ci_low}, n=${x.n})`).join(', ') || '—';
    const warn = [...gs.warnings, ...(d.granular_fallback_note ? [d.granular_fallback_note] : [])];
    L.push(`| ${when(d)} | ${nameOf(slug, d)} | ${mdCell(src)} | ${v(gs.home_at_home)} / ${v(gs.away_away)} | ${ppg} | ${mdCell(tbl)} | ${mdCell(pick)} | ${mdCell(safeL)} | ${mdCell(warn.join('; ') || '—')} |`);
  }
  if (out.granular_needs_fallback.length) {
    // Cele deja căutate (found:false) se reiau la start − 55 min; restul cer extragerea.
    const tried = out.granular_needs_fallback.filter((s) => /^scores24 negăsit/.test(out.matches[s]?.granular_fallback_note ?? ''));
    const todo = out.granular_needs_fallback.filter((s) => !tried.includes(s));
    const names = (xs) => xs.map((s) => nameOf(s, out.matches[s] ?? {})).join(', ');
    if (todo.length) L.push('', `**Fără granular utilizabil (cere extragerea scores24):** ${names(todo)} _(slug-urile în JSON, \`granular_needs_fallback\`)_`);
    if (tried.length) L.push('', `**Negăsite pe scores24 (reîncearcă la start − 55 min):** ${names(tried)}`);
  }
  L.push('', '`*` = frecvență brută (necalibrată). Liniile frecvente NU sunt pick-uri: trec prin calculul propriu, cotă (`minOdds`) și panel.');
  // FootyStats (spec 004): xG pre-meci, PPG, formă și lotul estimat, pe meci.
  const fsRows = rows.filter(([, d]) => d.footystats);
  if (fsRows.length) {
    L.push('', '### FootyStats pre-meci', '',
      '| Ora (RO) | Liga | Meci | xG pre-meci | PPG G / O | Formă 5 (PPG venue G / O) | Lot estimat (ultimul meci) |', '|---|---|---|---|---|---|---|');
    for (const [slug, d] of fsRows) {
      const f = d.footystats;
      if (f.available === false) { L.push(`| ${when(d)} | ${nameOf(slug, d)} | ${mdCell(`indisponibil: ${f.reason}`)} | | | |`); continue; }
      const x = f.prematch?.xg;
      const p = f.prematch?.ppg;
      const w5 = (s) => (f.form?.[s] ?? []).find((r) => r.window === 5);
      const lot = ['home', 'away'].map((s) => { const l = f.estimated_lineup?.[s]; return l ? `${l.starters.length} tit.${l.rest_days != null ? `, pauză ${l.rest_days} z` : ''}${l.caveats?.length ? ' ⚠️' : ''}` : '—'; }).join(' / ');
      L.push(`| ${when(d)} | ${nameOf(slug, d)} | ${x ? `${x.home} – ${x.away}${x.verified ? '' : ' (neverificat)'}` : '—'} | ${p ? `${p.home ?? '?'} / ${p.away ?? '?'}` : '—'} | ${w5('home')?.venue?.ppg ?? '?'} / ${w5('away')?.venue?.ppg ?? '?'} | ${mdCell(lot)} |`);
    }
    L.push('', '_FootyStats e informație pre-meci, doar prudență (coboară, nu promovează). Lotul estimat = XI-ul din ultimul meci, nu echipa oficială._');
  }
  // Lab (experimental): un bloc per meci cu modele, cronologic; restul se numără, cu motivul.
  const labRows = rows.filter(([slug]) => labFull[slug]?.available);
  if (labRows.length) {
    L.push('', '### Lab (experimental) — ProphitBet, doar 1X2', '',
      '_Modele comune pe 26 de ligi, separate de PredictCamp (Pick / ansamblu / boți). Cele ancorate la cotă sunt la nivelul pieței: sursa `market_lab`, care lângă piață doar coboară. Cele fără cotă sunt doar semnal. Nu sunt recomandări._');
    for (const [slug, d] of labRows) {
      L.push('', `**${kickoffRo(d.match?.kickoff)} · ${mdCell(leagueLabel(d.match?.league, { slug: d.slug }))} · ${nameOf(slug, d)}**`, '');
      L.push(labMarkdown(labFull[slug]));
    }
  }
  if (out.lab && !out.lab.available) L.push('', `_Lab (experimental): /lab/models indisponibil (${mdCell(out.lab.reason)}) — nu există date Lab în această rulare._`);
  const noLab = Object.entries(rows.filter(([slug]) => out.lab?.available && labFull[slug] && !labFull[slug].available)
    .reduce((t, [slug]) => { const k = labFull[slug].reason; t[k] = (t[k] ?? 0) + 1; return t; }, {}));
  if (noLab.length) L.push('', `_Lab, meciuri fără date: ${noLab.map(([k, n]) => `${mdCell(k)} ×${n}`).join(', ')}._`);
  process.stdout.write(`${L.join('\n')}\n`);
} else if (!args.out) process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
const vals = Object.values(out.matches);
process.stderr.write(`matchDetail: ${slugs.length} meciuri, ${vals.filter((d) => d.error).length} cu eroare, ${vals.filter((d) => !d.error && d.errors && Object.keys(d.errors).length).length} cu erori parțiale\n`);
// Un meci care n-a putut fi citit deloc e un eșec: codul de ieșire o spune (scripturile din amonte se pot opri).
if (vals.some((d) => d.error)) process.exitCode = 1;
