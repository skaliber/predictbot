/**
 * Construirea biletelor: analizează un slate de meciuri, aplică regulile de
 * screening, și propune bilete de 3 legs.
 */
import { slipValue } from './slipValue.js';
import { fetchMatchBundle, getUpcomingMatches, getGranularStats } from '../dataFetcher.js';
import { runBot } from './botLogic.js';
import { sieveScore, rankSlate, slipProbability } from './sieve.js';
import { devig } from '../betting/odds.js';
import log from '../lib/log.js';
import {
  classifyFallback, formSummary, formVeto, competitionFilter,
  consensusVsMarket, isSingleSource, granularMarkets, marketRealityCheck, tierFor, safetyScore, flag,
} from './screening.js';

const SIDE_OF = { '1': 'home', X: 'draw', '2': 'away' };

/**
 * Păstrează prima apariție a fiecărui slug. Plasă de siguranță: un bug de
 * paginare (30 nov 2026) a dublat Benfica în sită și a dat slip2 = p².
 */
export function uniqueBySlug(items) {
  const seen = new Set();
  return items.filter((x) => {
    const k = x?.slug;
    if (k === undefined || k === null) return true;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Miza implicită: două bilete separate de 50 RON, nu unul de 100 (risc diversificat). */
export const STAKE = { perSlip: 50, slips: 2, legsPerSlip: 3, bankrollCap: 300 };

/** Analizează un meci: modele + screening. Întoarce candidatul sau motivul excluderii. */
export async function analyseMatch(match, { personalityId = 'ai-analyst', simulations = 10000 } = {}) {
  const compFlags = competitionFilter(match);
  if (compFlags.some((f) => f.severity === 'exclude')) {
    return { slug: match.slug, match, excluded: true, flags: compFlags };
  }

  if (!match.ensemble_prediction) {
    return {
      slug: match.slug, match, excluded: true,
      flags: [flag('NO_ENSEMBLE', 'exclude', 'ensemble_prediction lipsește — meci fără semnal utilizabil.')],
    };
  }

  const bundle = await fetchMatchBundle(match.slug);
  // granular-stats e obligatoriu pentru piețele alternative; nu blochează dacă lipsește.
  let granular = null;
  try { granular = await getGranularStats(match.slug); }
  catch (err) { log.debug('granular_missing', { slug: match.slug, error: err.message }); }

  const analysis = runBot(bundle, { personalityId, simulations, match });
  const pickedSide = SIDE_OF[analysis.selection] ?? null;

  const marketFair = bundle.market_odds?.['1x2']
    ? devig(bundle.market_odds['1x2'], { method: 'shin' }).fair_probabilities
    : null;

  const singleSource = isSingleSource(bundle.models);
  const consensus = analysis.models_consensus
    ? { ...analysis.models_consensus, ...(singleSource ? { single_source: true } : {}) }
    : analysis.models_consensus;

  const flags = [
    ...compFlags,
    ...classifyFallback(bundle.models, { pickedSide }),
    ...(analysis.market === '1x2' ? formVeto(bundle.context, pickedSide) : []),
    ...consensusVsMarket(analysis.models_consensus, marketFair, { singleSource }),
  ];
  if (!bundle.market_odds) {
    flags.push(flag('NO_ODDS', 'note', 'Fără cote de piață pentru acest meci — edge-ul nu poate fi calculat.'));
  } else if (analysis.pick_unpriced) {
    flags.push(flag('NO_ODDS', 'note',
      `Fără cotă pentru „${analysis.selection}" (API-ul dă cote doar pe 1X2) — edge-ul nu poate fi calculat; ales doar pe încredere de model.`));
  } else if (analysis.selection) {
    const sel = analysis.candidates?.find((c) => c.selection === analysis.selection);
    flags.push(...marketRealityCheck({
      selection: analysis.selection,
      odds: sel?.book_odds,
      allOdds: bundle.market_odds['1x2'],
      league: match?.league_code,
    }));
  }

  const altMarkets = granularMarkets(granular);
  // Alinierea granular-stats cu pick-ul ales, când pick-ul e pe o piață de goluri.
  const aligned = altMarkets.find((m) => m.selection === analysis.selection);
  if (analysis.market && analysis.market !== '1x2') {
    if (!altMarkets.length) {
      flags.push(flag('NO_GRANULAR', 'downgrade',
        'Piață alternativă fără confirmare din granular-stats — probabilitățile brute de model nu sunt suficiente.'));
    } else if (!aligned) {
      const contra = altMarkets.find((m) => m.market === analysis.market);
      if (contra) {
        flags.push(flag('GRANULAR_CONTRADICTS', 'downgrade',
          `granular-stats indică „${contra.selection}" (${contra.granular_pct}% vs baseline ${contra.league_baseline_pct}%), ` +
          `nu „${analysis.selection}".`, contra));
      } else {
        // granular-stats are date, dar nu pentru piața aleasă — la fel de
        // neconfirmat ca lipsa totală de date.
        flags.push(flag('NO_GRANULAR_FOR_MARKET', 'downgrade',
          `granular-stats nu are semnal peste baseline pentru piața „${analysis.market}" ` +
          `(are doar: ${altMarkets.map((m) => m.market).join(', ')}) — pick-ul rămâne neconfirmat.`));
      }
    }
  }

  // Sita: probabilitatea pieței de-vigată, modelul doar ca rezervă și context.
  const market = bundle.market_odds?.['1x2'] ? devig(bundle.market_odds['1x2'], { method: 'shin' }).fair_probabilities : null;
  const pr = analysis.probabilities;
  const model = pr ? [pr.home_win_pct / 100, pr.draw_pct / 100, pr.away_win_pct / 100] : null;
  const sieve = sieveScore({ market, model });

  const probPct = analysis.confidence;
  const edgePct = analysis.edge_pct;
  const tier = tierFor({ flags, probPct: probPct ?? 0, edgePct });
  const score = safetyScore({
    probPct, edgePct, consensus, flags,
    granularDelta: aligned?.delta_vs_baseline,
  });

  return {
    slug: match.slug,
    match: {
      home: match.home_team, away: match.away_team,
      league: match.league_name, league_code: match.league_code,
      kickoff: match.match_date,
    },
    excluded: tier === 'EXCLUDED',
    tier,
    score,
    pick: analysis.selection ? {
      market: analysis.market,
      selection: analysis.selection,
      label: analysis.pick_label ?? analysis.prediction,
      prob_pct: probPct,
      odds: analysis.candidates?.find((c) => c.selection === analysis.selection)?.book_odds ?? null,
      edge_pct: edgePct,
      ev_pct: analysis.ev_percent,
      kelly_stake: analysis.kelly_stake,
    } : null,
    no_bet_reason: analysis.no_bet_reason ?? null,
    support: {
      probabilities: analysis.probabilities,
      consensus,
      models_used: analysis.models_used,
      dixon_coles: analysis.models_detail?.dixon_coles ?? null,
      monte_carlo: analysis.models_detail?.monte_carlo ?? null,
      form: {
        home: formSummary(bundle.context?.home_form),
        away: formSummary(bundle.context?.away_form),
      },
      h2h: bundle.context?.h2h ?? null,
      granular_markets: altMarkets,
      granular_aligned: aligned ?? null,
      trends: analysis.trends ?? null,
      odds_source: analysis.odds_source,
    },
    flags,
    reasoning: analysis.reasoning,
    sieve,
    // Intrările reale ale sitei, ca recalcularea să nu confunde piața cu modelul.
    sieve_inputs: { market, model },
    market_odds: bundle.market_odds?.['1x2'] ?? null,
  };
}

/**
 * Plafonul implicit de meciuri analizate. A fost 60 și tăia slate-ul în zilele
 * aglomerate (6 dec 2026: 92 de meciuri, 32 rămase pe dinafară fără niciun semn).
 * `listMatches` paginează, deci un plafon mare costă doar cereri.
 */
export const SLATE_LIMIT = 500;

/** Analizează tot slate-ul. */
export async function analyseSlate({ hoursAhead = 48, hoursMin = 2, league, limit = SLATE_LIMIT, personalityId } = {}) {
  const matches = uniqueBySlug(await getUpcomingMatches({ hoursAhead, hoursMin, league, limit }));
  const results = [];
  for (const m of matches) {
    try {
      results.push(await analyseMatch(m, { personalityId }));
    } catch (err) {
      log.warn('match_analysis_failed', { slug: m.slug, error: err.message, code: err.code });
      results.push({
        slug: m.slug,
        match: { home: m.home_team, away: m.away_team, league: m.league_name, kickoff: m.match_date },
        excluded: true, tier: 'EXCLUDED', score: 0,
        flags: [flag('ANALYSIS_FAILED', 'exclude', err.message, { code: err.code })],
      });
    }
  }
  return results;
}

/**
 * Construiește biletele din candidații eligibili.
 * Preferă două bilete separate de 50 RON — structural mai sigur decât unul de 100.
 * Nu forțează un bilet incomplet doar ca să ajungă la un număr.
 */
export function buildSlips(candidates, { legsPerSlip = STAKE.legsPerSlip, maxSlips = STAKE.slips, stake = STAKE.perSlip, minTier = 'MODERATE' } = {}) {
  const order = { SAFE: 0, MODERATE: 1, RISKY: 2 };
  const eligible = candidates
    .filter((c) => c.pick && !c.excluded && order[c.tier] <= order[minTier])
    .sort((a, b) => b.score - a.score);

  // Un singur leg per meci — două piețe pe același meci sunt corelate.
  const seen = new Set();
  const pool = eligible.filter((c) => (seen.has(c.slug) ? false : seen.add(c.slug)));

  const slips = [];
  for (let i = 0; i + legsPerSlip <= pool.length && slips.length < maxSlips; i += legsPerSlip) {
    const legs = pool.slice(i, i + legsPerSlip);
    const combinedProb = legs.reduce((p, l) => p * (l.pick.prob_pct / 100), 1);
    const withOdds = legs.filter((l) => Number.isFinite(l.pick.odds));
    // Rotunjim cota o singură dată, apoi calculăm returul din valoarea rotunjită:
    // altfel „cotă × miză" afișate pe bilet nu dau returul afișat.
    const combinedOdds = withOdds.length === legs.length
      ? Math.round(legs.reduce((o, l) => o * l.pick.odds, 1) * 100) / 100
      : null;
    slips.push({
      id: slips.length + 1,
      stake_ron: stake,
      legs,
      combined_prob_pct: Math.round(combinedProb * 1000) / 10,
      combined_odds: combinedOdds,
      potential_return_ron: combinedOdds ? Math.round(combinedOdds * stake * 100) / 100 : null,
      all_legs_have_odds: withOdds.length === legs.length,
      // aceeași măsură pentru toate biletele (src/bot/slipValue.js): EV pe probabilitatea pick-ului
      value: withOdds.length === legs.length ? slipValue(legs.map((l) => ({ odds: l.pick.odds, prob: l.pick.prob_pct / 100 }))) : null,
    });
  }

  const leftover = pool.length - slips.length * legsPerSlip;
  return {
    slips,
    unused_candidates: leftover,
    incomplete: slips.length < maxSlips
      ? `Doar ${pool.length} candidați eligibili — ${slips.length} bilet(e) complet(e) din ${maxSlips} cerute. Nu forțez leguri slabe.`
      : null,
  };
}

/**
 * Sita peste slate: primele N meciuri după probabilitatea pieței, restul
 * „lasă" cu motiv. Validat pe 320 de zile: top 4 ies în 80.5% din cazuri,
 * primele 2 împreună în 71.3%, primele 3 în 56.3% (scripts/sieveReport.js).
 */
export function sieveSlate(candidates, { top = 4, minProb = 0.5 } = {}) {
  const pool = uniqueBySlug(candidates)
    .filter((c) => c.sieve && !c.flags?.some((f) => f.code === 'QUALIFYING_ROUND' || f.code === 'NO_ENSEMBLE'))
    .map((c) => ({ ...c, market: c.sieve_inputs?.market ?? null, model: c.sieve_inputs?.model ?? null }));
  const { play, leave } = rankSlate(pool, { top, minProb });
  return {
    play, leave,
    slip2: play.length >= 2 ? slipProbability(play, 2) : null,
    slip3: play.length >= 3 ? slipProbability(play, 3) : null,
  };
}

export default { analyseMatch, analyseSlate, buildSlips, sieveSlate, uniqueBySlug, STAKE };
