/**
 * Construirea biletelor: analizează un slate de meciuri, aplică regulile de
 * screening, și propune bilete de 3 legs.
 */
import { slipValue } from './slipValue.js';
import { fetchMatchBundle, getUpcomingMatchesWithMeta, getGranularStats, getMatch, getMatchModels, extractOdds } from '../dataFetcher.js';
import { runBot } from './botLogic.js';
import { sieveScore, rankSlate, slipProbability } from './sieve.js';
import { devig } from '../betting/odds.js';
import log from '../lib/log.js';
import { granularSheet, granularCheck, CHECK } from './granularSheet.js';
import { VERIFY } from './decisions.js';
import { selectorInput, selectMarkets } from './marketSelector.js';
import { loadAllowlist } from './marketValidation.js';
import { cornerInput } from '../models/corners.js';
import { splitLambdas, isCrossLeague } from './ownEstimate.js';
import {
  classifyFallback, formSummary, formVeto, competitionFilter,
  consensusVsMarket, isSingleSource, granularMarkets, granularFreq, GRANULAR_KEYS, marketRealityCheck, tierFor, safetyScore, flag,
} from './screening.js';

const SIDE_OF = { '1': 'home', X: 'draw', '2': 'away' };

// Fără granular utilizabil (nici în rezumat, nici în fișa completă), un pick pe
// goluri e exclus: nu intră pe biletele motorului. Meciul rămâne în sită (sita e pe 1X2).
export const UNUSABLE_GRANULAR = new Set(['NO_GRANULAR', 'NO_GRANULAR_FOR_MARKET', 'GRANULAR_ONE_SIDED']);

/**
 * De ce granular nu confirmă pick-ul de goluri. Primele trei sunt „fără granular
 * utilizabil” (exclude, dacă nici fișa completă n-are linia), restul downgrade;
 * motivul trebuie să fie adevărat:
 *  - NO_GRANULAR / NO_GRANULAR_FOR_MARKET — piața chiar lipsește;
 *  - GRANULAR_ONE_SIDED — rândul vine din meciurile unei singure echipe;
 *  - GRANULAR_SMALL_SAMPLE — n < 10 (granularMarkets îl ignoră, oricât s-ar abate);
 *  - GRANULAR_NO_BASELINE — fără media ligii, abaterea nu se poate măsura;
 *  - GRANULAR_NEUTRAL — frecvența e la sub 10pp de media ligii.
 */
export function granularUnconfirmed(granular, market, altMarkets = [], selection = null) {
  const row = (granular?.prediction_summary?.markets ?? []).find((m) => GRANULAR_KEYS[m?.market]?.market === market);
  const freq = row ? granularFreq(row) : null;
  if (!Number.isFinite(freq)) {
    return altMarkets.length
      ? { code: 'NO_GRANULAR_FOR_MARKET', message: `granular-stats nu are piața „${market}" (are doar: ${altMarkets.map((m) => m.market).join(', ')}) — pick-ul rămâne neconfirmat.` }
      : { code: 'NO_GRANULAR', message: 'granular-stats nu are date pentru piața aleasă — probabilitățile de model nu sunt confirmate.' };
  }
  const kind = Number.isFinite(row.shrunk_pct) ? 'corectat' : 'brut';
  const n = row.sample_size ?? null;
  const base = Number.isFinite(row.league_baseline_pct) ? row.league_baseline_pct : null;
  // `data` rămâne pe rândul brut (Peste / BTTS Da); mesajele sunt pe partea pick-ului.
  const data = { market: row.market, freq_pct: freq, freq_kind: kind, league_baseline_pct: base, sample_size: n, sample_matches: row.sample_matches ?? null };
  const flip = /^under\b|\bno$/i.test(String(selection ?? '').trim());
  const side = (x) => (flip ? Math.round((100 - x) * 10) / 10 : x);
  const label = GRANULAR_KEYS[row.market]?.[flip ? 'under' : 'over'] ?? row.market;
  const f = side(freq);
  const sm = row.sample_matches;
  if (sm && (sm.home === 0 || sm.away === 0)) {
    return { code: 'GRANULAR_ONE_SIDED', data, message: `granular pe „${label}" (${f}%, n=${n ?? '?'}) vine din meciurile unei singure echipe — nu confirmă și nu contrazice.` };
  }
  if (!(n >= 10)) {
    return { code: 'GRANULAR_SMALL_SAMPLE', data, message: `granular pe „${label}": ${f}% (${kind}) pe doar n=${n ?? '?'} — eșantion prea mic ca să confirme sau să contrazică.` };
  }
  if (base === null) {
    return { code: 'GRANULAR_NO_BASELINE', data, message: `granular pe „${label}": ${f}% (${kind}), n=${n}, fără media ligii — abaterea nu se poate măsura.` };
  }
  return { code: 'GRANULAR_NEUTRAL', data, message: `granular-stats are date pe „${label}": ${f}% (${kind}), media ligii ${side(base)}%, n=${n} — nu se abate de la medie, deci nu confirmă și nu contrazice pick-ul.` };
}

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

/**
 * Forma comună a lui `match` în raport — aceeași pe toate căile (normală,
 * excludere timpurie, analiză eșuată), ca decisions/markdown să nu afișeze
 * „undefined – undefined".
 */
export function matchShape(m) {
  return {
    home: m?.home_team ?? null, away: m?.away_team ?? null,
    league: m?.league_name ?? null, league_code: m?.league_code ?? null,
    kickoff: m?.match_date ?? null,
  };
}

/** Cotele 1X2 și probabilitățile de-vigate din obiectul listei /matches, dacă există. */
function listingMarket(m) {
  const odds = extractOdds(m)?.odds?.['1x2'] ?? null;
  return { odds, fair: odds ? devig(odds, { method: 'shin' }).fair_probabilities : null };
}

/** Candidatul exclus înainte de analiza completă — păstrează meciul și cotele din listă. */
export function earlyExcluded(m, flags) {
  const { odds, fair } = listingMarket(m);
  return {
    slug: m.slug, match: matchShape(m), excluded: true, tier: 'EXCLUDED', score: 0, flags,
    // Doar piața (din listă): decisions.favourite() o folosește ca să nu spună „fără cote".
    sieve_inputs: { market: fair, model: null },
    market_odds: odds,
  };
}

/**
 * Surse care au voie să lipsească fără să fie semnalate: ml-1x2 dă 404 în
 * afara celor 5 ligi mari (sau când modelul e oprit) — comportament documentat.
 */
const EXPECTED_FAILURE = (p) => p.source === 'ml_1x2' && p.status === 404;

/** Analizează un meci: modele + screening. Întoarce candidatul sau motivul excluderii. */
export async function analyseMatch(match, { personalityId = 'ai-analyst', simulations = 10000, markets = false } = {}) {
  const compFlags = competitionFilter(match);
  if (compFlags.some((f) => f.severity === 'exclude')) {
    return earlyExcluded(match, compFlags);
  }

  if (!match.ensemble_prediction) {
    const early = earlyExcluded(match,
      [flag('NO_ENSEMBLE', 'exclude', 'ensemble_prediction lipsește — meci fără semnal utilizabil.')]);
    // --markets=all: fără modele PredictCamp, selectorul rulează pe ce rămâne
    // (granular, calcul propriu, cornere, piața 1X2) — o singură cerere în plus.
    if (!markets) return early;
    let granular = null;
    try { granular = await getGranularStats(match.slug); } catch (err) {
      log.warn('granular_fetch_failed', { slug: match.slug, code: err.code ?? null, status: err.status ?? null });
    }
    return { ...early, ...runSelector({ match, granular, dc: null, market1x2: early.market_odds, form: null, singleSource: false }) };
  }

  // Lista /matches are deja cotele; dacă /matches/{slug} pică, nu le pierdem.
  const bundle = await fetchMatchBundle(match.slug, { fallbackMatch: match });
  // granular-stats e obligatoriu pentru piețele alternative; nu blochează dacă lipsește,
  // dar lipsa lui se vede (GRANULAR_FETCH_FAILED), nu doar în log-ul de debug.
  let granular = null;
  let granularError = null;
  try { granular = await getGranularStats(match.slug); }
  catch (err) {
    granularError = { code: err.code ?? null, status: err.status ?? null, error: err.message };
    log.warn('granular_fetch_failed', { slug: match.slug, ...granularError });
  }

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
    ...classifyFallback(bundle.models, { pickedSide, market: analysis.market, marketFair }),
    ...(analysis.market === '1x2' ? formVeto(bundle.context, pickedSide) : []),
    ...consensusVsMarket(analysis.models_consensus, marketFair, { singleSource }),
  ];
  // Surse eșuate: o cerere picată nu e totuna cu „nu există date".
  const failed = (bundle.partial ?? []).filter((p) => !EXPECTED_FAILURE(p));
  const matchFailed = failed.some((p) => p.source === 'match');
  if (failed.length) {
    const list = failed.map((p) => `${p.source} (${p.code ?? p.status ?? p.error ?? 'eroare'})`).join(', ');
    const oddsNote = !matchFailed ? ''
      : bundle.market_odds ? ' Cotele vin din lista /matches (cererea per meci a eșuat).'
        : ' Cotele NU au putut fi citite — nu înseamnă că nu există; edge-ul lipsește din cauza erorii.';
    flags.push(flag('SOURCE_FAILED', 'downgrade',
      `Cereri eșuate către PredictCamp: ${list}.${oddsNote} Analiza rulează pe date incomplete.`,
      { failed, odds_from_listing: Boolean(bundle.market_odds_meta?.from_listing) }));
  }
  if (!bundle.market_odds) {
    if (!matchFailed) {
      // Un 1X2 fără piață stă doar pe model, iar sursele „în acord" ale motorului
      // (DC, MC, Poisson, PredictCamp) vin din același model de goluri —
      // PredictCamp însuși le numără ca o singură familie (`goal_family`).
      // Sita e validată pe piață, nu pe model: fără cote, 1X2 nu poate fi SAFE.
      const is1x2 = analysis.market === '1x2';
      flags.push(flag('NO_ODDS', is1x2 ? 'downgrade' : 'note', is1x2
        ? 'Fără cote de piață — 1X2 ales doar pe model (surse din aceeași familie), deci nu poate fi SAFE până apar cotele.'
        : 'Fără cote de piață pentru acest meci — edge-ul nu poate fi calculat.'));
    }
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

  if (granularError) {
    const goals = Boolean(analysis.market && analysis.market !== '1x2');
    flags.push(flag('GRANULAR_FETCH_FAILED', goals ? 'exclude' : 'note',
      `granular-stats a eșuat (${granularError.code ?? granularError.status ?? granularError.error}) — ` +
      (goals ? 'pick-ul pe goluri nu poate fi confirmat din cauza erorii (nu a lipsei de semnal) — scos până la o nouă rulare.'
        : 'piețele alternative n-au putut fi cântărite.'),
      granularError));
  }

  const altMarkets = granularMarkets(granular, {
    onUnknown: (key) => log.info('granular_unknown_market', { slug: match.slug, market: key }),
  });
  // Alinierea granular-stats cu pick-ul ales, când pick-ul e pe o piață de goluri.
  const aligned = altMarkets.find((m) => m.selection === analysis.selection);
  if (analysis.market && analysis.market !== '1x2') {
    if (granularError) {
      // deja semnalat ca GRANULAR_FETCH_FAILED (exclude) — nu dublăm
    } else {
      const contra = !aligned ? altMarkets.find((m) => m.market === analysis.market) : null;
      if (contra) {
        flags.push(flag('GRANULAR_CONTRADICTS', 'downgrade',
          `granular-stats indică „${contra.selection}" (${contra.granular_pct}% vs baseline ${contra.league_baseline_pct}%), ` +
          `nu „${analysis.selection}".`, contra));
      }
      // Fișa completă (toate secțiunile, nu doar prediction_summary): linia
      // pick-ului e utilizabilă dacă există, e pe ambele echipe și are n ≥ 10.
      const sheet = granular ? granularSheet(granular, { home: match?.home_team, away: match?.away_team }) : null;
      const ck = sheet?.ok && Number.isFinite(analysis.confidence)
        ? granularCheck(sheet, { selection: analysis.selection, prob: analysis.confidence / 100, aligned: Boolean(aligned) }) : null;
      const line = ck?.entry;
      const lineUsable = Boolean(line && !line.one_sided && (line.n ?? 0) >= CHECK.minN);
      if (!contra && !aligned) {
        const f = granularUnconfirmed(granular, analysis.market, altMarkets, analysis.selection);
        // Exclude doar dacă nici fișa completă n-are linia utilizabilă
        // (prediction_summary poate lipsi când over_under_btts există).
        flags.push(flag(f.code, UNUSABLE_GRANULAR.has(f.code) && !lineUsable ? 'exclude' : 'downgrade', f.message, f.data));
      }
      // Linia sub 50% când noi suntem peste scoate pick-ul — doar pe o linie
      // calibrată, cu eșantion suficient și fără confirmare din rezumat;
      // altfel (brut / confirmat) doar coboară. Cu ≥15pp sub: downgrade.
      if (lineUsable) {
        const data = { entry: line, gap_pp: ck.gap_pp };
        for (const x of ck.signals) {
          if (x.code === 'GRANULAR_LINE_AGAINST') flags.push(flag(x.code, x.severity, x.message, data));
          else if (x.code === 'GRANULAR_LINE_LOWER') flags.push(flag(x.code, 'downgrade', x.message, data));
        }
      }
    }
  }

  // Sita: probabilitatea pieței de-vigată, modelul doar ca rezervă și context.
  const market = bundle.market_odds?.['1x2'] ? devig(bundle.market_odds['1x2'], { method: 'shin' }).fair_probabilities : null;
  const pr = analysis.probabilities;
  const model = pr ? [pr.home_win_pct / 100, pr.draw_pct / 100, pr.away_win_pct / 100] : null;
  const sieve = sieveScore({ market, model });
  // Sita e pe favoritul pieței, nu pe pick-ul modelului: forma lui se spune
  // separat (POOR_FORM_PICK prinde doar pick-ul nostru, care poate fi pe goluri).
  if (sieve) {
    const favForm = formVeto(bundle.context, SIDE_OF[sieve.pick]).find((f) => f.code === 'POOR_FORM_PICK' || f.code === 'WEAK_FORM_PICK');
    if (favForm) {
      // Construit din date (meta), nu din mesajul flag-ului: acela vorbește de „echipa aleasă" (pick-ul nostru).
      const m = favForm.meta ?? {};
      const who = `favoritul ${sieve.source === 'piață' ? 'pieței' : 'modelului'}`;
      const what = favForm.code === 'POOR_FORM_PICK'
        ? `${m.wins} ${m.wins === 1 ? 'victorie' : 'victorii'} în ultimele ${m.matches} (${m.sequence})`
        : `formă slabă, ${m.points}/${m.max_points} puncte (${m.sequence})`;
      sieve.notes.push(`${who}: ${what} — verifică presa`);
    }
  }

  const probPct = analysis.confidence;
  const edgePct = analysis.edge_pct;
  const tier = tierFor({ flags, probPct: probPct ?? 0, edgePct });
  const score = safetyScore({
    probPct, edgePct, consensus, flags,
    granularDelta: aligned?.delta_vs_baseline,
  });

  const pickCand = analysis.candidates?.find((c) => c.selection === analysis.selection);
  // --markets=all: selectorul multi-piață pe aceleași date (fără cereri în plus).
  return {
    slug: match.slug,
    match: matchShape(match),
    excluded: tier === 'EXCLUDED',
    tier,
    score,
    pick: analysis.selection ? {
      market: analysis.market,
      selection: analysis.selection,
      label: analysis.pick_label ?? analysis.prediction,
      prob_pct: probPct,
      odds: pickCand?.book_odds ?? null,
      // probabilitatea pieței de-vigată pentru aceeași selecție (null fără cotă)
      market_prob_pct: Number.isFinite(pickCand?.market_fair_prob) ? Math.round(pickCand.market_fair_prob * 1000) / 10 : null,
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
      odds_from_listing: Boolean(bundle.market_odds_meta?.from_listing),
      partial: bundle.partial ?? null,
    },
    flags,
    reasoning: analysis.reasoning,
    sieve,
    // Intrările reale ale sitei, ca recalcularea să nu confunde piața cu modelul.
    sieve_inputs: { market, model },
    market_odds: bundle.market_odds?.['1x2'] ?? null,
    ...(markets ? runSelector({
      match, granular, dc: analysis.models_detail?.dixon_coles ?? null, market1x2: bundle.market_odds?.['1x2'] ?? null,
      form: { home: formSummary(bundle.context?.home_form), away: formSummary(bundle.context?.away_form) }, singleSource,
    }) : {}),
  };
}

/**
 * Selectorul pe datele deja aduse. O eroare aici nu strică analiza meciului:
 * pick-ul motorului rămâne, iar `market_selection.error` spune ce s-a întâmplat.
 */
function runSelector({ match, granular, dc, market1x2, form, singleSource }) {
  try {
    const names = { home: match?.home_team, away: match?.away_team };
    const input = selectorInput({
      slug: match.slug, match: matchShape(match), dc,
      own: granular ? splitLambdas(granular) : null,
      sheet: granular ? granularSheet(granular, names) : null,
      cornersInput: cornerInput(granular), market1x2, form, singleSource,
      crossLeague: isCrossLeague(match?.league_name),
    });
    return { selector_input: input, market_selection: compactSelection(selectMarkets(input, { allowlist: loadAllowlist() })) };
  } catch (err) {
    log.warn('market_selector_failed', { slug: match?.slug, error: err.message });
    return { selector_input: null, market_selection: { slug: match?.slug, match: matchShape(match), safe: null, value: null, value_unvalidated: null, error: err.message, summary: `selector eșuat: ${err.message}`, decisions: [] } };
  }
}

/** Rezultatul selectorului fără toate evaluările (raportul ar crește de zeci de ori). */
export function compactSelection(r) {
  if (!r) return null;
  const { evaluations, ...rest } = r;
  return { ...rest, evaluated: evaluations?.length ?? r.evaluated ?? 0 };
}

/**
 * Plafonul implicit de meciuri analizate. A fost 60 și tăia slate-ul în zilele
 * aglomerate (6 dec 2026: 92 de meciuri, 32 rămase pe dinafară fără niciun semn).
 * `listMatches` paginează, deci un plafon mare costă doar cereri.
 */
export const SLATE_LIMIT = 500;

/**
 * Analizează tot slate-ul și spune dacă lista a fost tăiată de `limit`
 * (`listing.truncated`, calculat pe paginarea API-ului, nu pe numărul de după
 * filtrul pe ore).
 */
export async function analyseSlateReport({ hoursAhead = 48, hoursMin = 2, league, limit = SLATE_LIMIT, personalityId, markets = false, slugs = null } = {}) {
  const { matches: raw, meta } = await getUpcomingMatchesWithMeta({ hoursAhead, hoursMin, league, limit });
  const matches = slugs ? await matchesForSlugs(slugs, raw) : uniqueBySlug(raw);
  const results = [];
  // Un slate de ~250 de meciuri ține 15–20 de minute (rate limit): progres pe stderr.
  log.info('slate_start', { matches: matches.length });
  for (const [i, m] of matches.entries()) {
    if (i && i % 25 === 0) log.info('slate_progress', { done: i, total: matches.length });
    try {
      results.push(await analyseMatch(m, { personalityId, markets }));
    } catch (err) {
      log.warn('match_analysis_failed', { slug: m.slug, error: err.message, code: err.code });
      results.push(earlyExcluded(m, [flag('ANALYSIS_FAILED', 'exclude', err.message, { code: err.code })]));
    }
  }
  return { candidates: results, listing: meta };
}

/**
 * Meciurile cerute explicit (`--slugs`), în ordinea dată. /matches omite uneori
 * meciuri pe care /matches/{slug} le are, cu modele cu tot (22 dec 2026: 6 din cele
 * 9 meciuri ale rulării, cupa Turciei și Azerbaidjan). Cele lipsă se citesc pe slug,
 * iar `ensemble_prediction` (câmp doar în listă) vine din `/models`, aceeași predicție.
 */
export async function matchesForSlugs(slugs, listed, { getMatch: one = getMatch, getMatchModels: models = getMatchModels } = {}) {
  const by = new Map(listed.map((m) => [m.slug, m]));
  const out = [];
  for (const slug of [...new Set(slugs)]) {
    if (by.has(slug)) { out.push(by.get(slug)); continue; }
    try {
      const m = await one(slug);
      let ensemble = null;
      try {
        const e = (await models(slug))?.ensemble;
        if (e && e.available !== false) ensemble = e.prediction ?? null;
      } catch (err) { log.warn('models_fetch_failed', { slug, code: err.code ?? null, status: err.status ?? null }); }
      out.push({ ...m, slug, ensemble_prediction: m?.ensemble_prediction ?? ensemble, from_slug: true });
    } catch (err) {
      // Meciul rămâne în raport, cu motivul: analiza eșuează vizibil (NO_ENSEMBLE), nu dispare.
      log.warn('match_fetch_failed', { slug, code: err.code ?? null, status: err.status ?? null });
      out.push({ slug, ensemble_prediction: null, from_slug: true });
    }
  }
  return out;
}

/** Analizează tot slate-ul (doar candidații — forma veche). */
export async function analyseSlate(opts = {}) {
  return (await analyseSlateReport(opts)).candidates;
}

/** Textul de avertizare când lista /matches a fost tăiată de `limit`, sau null. */
export function truncationNotice(listing) {
  if (!listing?.truncated) return null;
  const left = Number.isFinite(listing.unread) ? `${listing.unread} meciuri necitite` : 'au rămas meciuri necitite';
  const total = Number.isFinite(listing.total) ? ` din ${listing.total}` : '';
  return `lista /matches a fost tăiată la ${listing.limit} meciuri${total} (${left}, înainte de filtrul pe ore) — ` +
    'rulează cu --limit mai mare, altfel rămân meciuri neanalizate';
}

/**
 * Construiește biletele din candidații eligibili.
 * Preferă două bilete separate de 50 RON — structural mai sigur decât unul de 100.
 * Nu forțează un bilet incomplet doar ca să ajungă la un număr.
 */
/**
 * Probabilitatea folosită pentru un leg pe bilet: cea mai prudentă dintre
 * piața de-vigată pentru selecția aleasă și model. Modelul singur umfla
 * valoarea (Arsenal 1 @2.28: model 54.9% → +25%, piață 43.2% → −1.5%).
 * Fără cotă (piețe de goluri), rămâne modelul, dar etichetat.
 */
export function legProbability(c) {
  const p = c?.pick;
  const model = Number.isFinite(p?.prob_pct) ? p.prob_pct / 100 : null;
  let market = Number.isFinite(p?.market_prob_pct) ? p.market_prob_pct / 100 : null;
  if (market === null && p?.market === '1x2') {
    const i = { '1': 0, X: 1, '2': 2 }[p.selection];
    const m = c.sieve_inputs?.market?.[i];
    if (Number.isFinite(m)) market = m;
  }
  if (market === null) {
    return { prob: model, prob_source: p?.market === '1x2' ? 'model (fără cote)' : 'model (fără cotă pe piața aleasă)' };
  }
  if (model === null || market <= model) return { prob: market, prob_source: 'piață (de-vig)' };
  return { prob: model, prob_source: 'model' };
}

export function buildSlips(candidates, { legsPerSlip = STAKE.legsPerSlip, maxSlips = STAKE.slips, stake = STAKE.perSlip, minTier = 'MODERATE' } = {}) {
  const order = { SAFE: 0, MODERATE: 1, RISKY: 2 };
  // Un pick pe goluri fără cotă trebuie să treacă pragul de verificare (65%):
  // sub el nu are nici preț, nici o probabilitate destul de sus ca să țină un bilet.
  const weakGoals = (c) => c.pick?.market !== '1x2' && !Number.isFinite(c.pick?.odds) && !(c.pick?.prob_pct >= VERIFY.goalMin);
  const tierOk = candidates.filter((c) => c.pick && !c.excluded && order[c.tier] <= order[minTier]);
  const droppedGoals = tierOk.filter(weakGoals).map((c) => c.slug);
  const eligible = tierOk.filter((c) => !weakGoals(c)).sort((a, b) => b.score - a.score);

  // Un singur leg per meci — două piețe pe același meci sunt corelate.
  const seen = new Set();
  const pool = eligible.filter((c) => (seen.has(c.slug) ? false : seen.add(c.slug)));

  const slips = [];
  for (let i = 0; i + legsPerSlip <= pool.length && slips.length < maxSlips; i += legsPerSlip) {
    const legs = pool.slice(i, i + legsPerSlip);
    const legProbs = legs.map((l) => ({ slug: l.slug, ...legProbability(l) }));
    const combinedProb = legProbs.reduce((p, l) => p * (l.prob ?? 0), 1);
    const withOdds = legs.filter((l) => Number.isFinite(l.pick.odds));
    // Rotunjim cota o singură dată, apoi calculăm returul din valoarea rotunjită:
    // altfel „cotă × miză" afișate pe bilet nu dau returul afișat.
    const combinedOdds = withOdds.length === legs.length
      ? Math.round(legs.reduce((o, l) => o * l.pick.odds, 1) * 100) / 100
      : null;
    const sources = [...new Set(legProbs.map((l) => l.prob_source))];
    slips.push({
      id: slips.length + 1,
      stake_ron: stake,
      legs,
      // per leg: probabilitatea folosită și de unde vine (min(piață, model))
      leg_probs: legProbs.map((l) => ({ slug: l.slug, prob_pct: l.prob === null ? null : Math.round(l.prob * 1000) / 10, prob_source: l.prob_source })),
      combined_prob_pct: Math.round(combinedProb * 1000) / 10,
      prob_source: sources.length === 1 ? sources[0] : 'mixt',
      combined_odds: combinedOdds,
      potential_return_ron: combinedOdds ? Math.round(combinedOdds * stake * 100) / 100 : null,
      all_legs_have_odds: withOdds.length === legs.length,
      // aceeași măsură pentru toate biletele (src/bot/slipValue.js), pe probabilitatea prudentă de mai sus
      value: withOdds.length === legs.length ? slipValue(legs.map((l, j) => ({ odds: l.pick.odds, prob: legProbs[j].prob }))) : null,
    });
  }

  const leftover = pool.length - slips.length * legsPerSlip;
  return {
    slips,
    unused_candidates: leftover,
    // rezervele: eligibile care n-au intrat pe bilet (în ordinea scorului)
    reserves: pool.slice(slips.length * legsPerSlip).map((c) => c.slug),
    weak_goals_dropped: droppedGoals,
    incomplete: slips.length < maxSlips
      ? `Doar ${pool.length} candidați eligibili — ${slips.length} bilet(e) complet(e) din ${maxSlips} cerute.` +
        (droppedGoals.length ? ` ${droppedGoals.length} pick-uri pe goluri fără cotă și sub ${VERIFY.goalMin}% au fost lăsate deoparte.` : '') +
        ' Nu forțez leguri slabe.'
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

/**
 * Slug-urile care TREBUIE verificate oricum: tot ce e în sită, pe bilet sau
 * rezervă — chiar dacă motorul a exclus meciul (excl.mjs: un meci cu
 * CONSENSUS_VS_MARKET era #1 în sită, dar lipsea din `verify_list`).
 * Ordinea: sita, legurile, rezervele; fără dubluri.
 */
export function mandatoryVerifySlugs({ sieve, slips, reserves } = {}) {
  const out = [];
  const add = (s) => { if (s && !out.includes(s)) out.push(s); };
  for (const c of sieve?.play ?? []) add(c.slug);
  for (const s of slips ?? []) for (const l of s.legs ?? []) add(l.slug);
  for (const r of reserves ?? []) add(typeof r === 'string' ? r : r?.slug);
  return out;
}

/** `verify_list` complet: lista pe praguri (decisions.verifyList) + slug-urile obligatorii. */
export function mergeVerifyList(base, mandatory) {
  const out = [...(base ?? [])];
  for (const s of mandatory ?? []) if (!out.includes(s)) out.push(s);
  return out;
}

export default {
  analyseMatch, analyseSlate, analyseSlateReport, buildSlips, sieveSlate, uniqueBySlug, STAKE,
  matchShape, earlyExcluded, legProbability, truncationNotice, mandatoryVerifySlugs, mergeVerifyList,
};
