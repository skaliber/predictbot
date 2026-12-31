/**
 * Matricea meci × piață pentru /bets: fiecare piață a fiecărui meci primește un
 * rând evaluat, cu probabilitatea din fiecare sursă, cota găsită, EV și un
 * verdict cu motiv. Nimic nu se alege de mână.
 *
 * Lecția din 10 dec 2026: am dus la panel doar favoriți și duble șanse, iar
 * Sub 3.5 la Saburtalo (1.53) și Riga (1.56) și Sub 4.5 la Getafe (1.21) au
 * rămas pe dinafară, deși cotele erau pe pagina scores24. Aici, orice piață
 * care are o cotă și cel puțin două surse de probabilitate e evaluată, iar
 * respingerea are motivul scris.
 *
 * Probabilitatea de evaluare (`prob_eval`) e cea mai prudentă dintre surse:
 * minimul. Cota pariului nu e niciodată sursă de probabilitate pentru el.
 */
import { classifyExternalPick } from './externalCheck.js';
import { marketProb as fiveDollarProb } from './fiveDollarCheck.js';
import { playerEloProb } from './playerEloCheck.js';
import { devig } from '../betting/odds.js';
import { minOdds } from './slipValue.js';
import { sheetKey } from './granularSheet.js';
import { fsProbs, footystatsFlags } from './footystatsCheck.js';
import { batchProb } from './routeSources.js';
import { labProb, labFlags } from './labCheck.js';

export const MATRIX = {
  goalLines: [0.5, 1.5, 2.5, 3.5, 4.5],
  minSources: 2,       // o singură sursă nu face candidat
  valueEvPct: 3,       // EV ≥ 3% = candidat de valoare (aceeași marjă ca minOdds)
  safeProb: 0.8,       // ≥ 80% = candidat sigur, oricât de mică e cota
  spreadPp: 15,        // surse în dezacord peste atât: notă, coboară încrederea
  minOdds: 1.05,       // sub atât legul nu mișcă biletul (1X la 1.02)
  granularMinN: 10,
};

/** Sursele care dau probabilitate. `playerelo` e model provizoriu: doar notă. */
export const PROB_SOURCES = ['market', 'market_s24', 'bet365', 'model', 'pc_totals', 'pc_mc', 'granular', 'own'];

/** FootyStats (spec 004): intră în minim (doar coboară), dar nu numără la `sources_n` și nu confirmă singure. */
export const LOWER_ONLY_SOURCES = ['footystats_xg', 'footystats_potentials', 'batch_simulations'];

/**
 * Mediana modelelor ProphitBet ancorate la cotă (spec 008). Conține cota: lângă o sursă de piață e `lower_only`, fără niciuna
 * numără ca o sursă. Numele are „market" intenționat: filtrul de dosar al serverului taie cheile de piață.
 */
export const LAB_SOURCE = 'market_lab';
const MARKET_SOURCES = ['market', 'market_s24', 'bet365'];
/** Laboratorul ancorat numără ca sursă doar fără piață în `probs`: lângă ea e aceeași cotă, citită a doua oară. */
export const labConfirms = (probs) => has(probs?.[LAB_SOURCE]) && !MARKET_SOURCES.some((k) => has(probs[k]));
const has = (v) => v !== undefined && v !== null;

const r1 = (x) => Math.round(x * 10) / 10;
const r3 = (x) => Math.round(x * 1000) / 1000;
/** Procent (0–100) sau fracție → fracție; altceva → null. */
export const frac = (x) => {
  const v = typeof x === 'string' ? Number(x.replace(',', '.')) : x;
  if (!Number.isFinite(v) || v < 0) return null;
  return v > 1 ? (v <= 100 ? v / 100 : null) : v;
};

/**
 * Câmpurile PredictCamp / fișă / calcul propriu sunt mereu procente (0–100):
 * 0.1 înseamnă 0.1%, nu 10%. `frac` ar citi orice valoare ≤ 1 ca fracție.
 */
export const pct = (x) => {
  const v = typeof x === 'string' ? Number(x.replace(',', '.')) : x;
  return Number.isFinite(v) && v >= 0 && v <= 100 ? v / 100 : null;
};

/** Familia unei selecții (pentru grupare și reguli). */
export function familyOf(sel) {
  const s = String(sel ?? '');
  if (/^[1X2]$/.test(s)) return '1x2';
  if (/^(1X|X2|12)$/.test(s)) return 'double_chance';
  if (/^(Over|Under) \d/.test(s)) return 'goals';
  if (/^BTTS /.test(s)) return 'btts';
  if (/^(Home|Away) (Over|Under) /.test(s)) return 'team_goals';
  if (/^(1H|2H) /.test(s)) return 'halves';
  if (/^Corners /.test(s)) return 'corners';
  if (/^Cards /.test(s)) return 'cards';
  if (/^AH [12] /.test(s)) return 'handicap';
  return 'other';
}

/** Familiile care cer granular de goluri utilizabil (ca motorul și granularGate). */
const NEEDS_GOALS_GRANULAR = new Set(['goals', 'btts', 'team_goals', 'halves']);

/** Vocabularul extern → cheile matricei („1 Over 1.5" → „Home Over 1.5"). */
export function normalizeSelection(sel) {
  if (!sel) return null;
  const s = String(sel).trim();
  const team = /^([12]) (Over|Under) (\d+(?:\.\d+)?)$/.exec(s);
  if (team) return `${team[1] === '1' ? 'Home' : 'Away'} ${team[2]} ${Number(team[3])}`;
  const ah = /^AH ([12]) ([+-]?\d+(?:\.\d+)?)$/.exec(s);
  if (ah) return ahKey(ah[1], Number(ah[2]));
  return sheetKey(s);
}

const ahKey = (side, line) => `AH ${side} ${line > 0 ? '+' : ''}${line}`;

/**
 * Cotele găsite pentru un meci, pe selecție. Surse: cotele PredictCamp
 * (`market_odds`), 1X2 și pick-urile de pe scores24, 1X2 Bet365 (5Dollar).
 * Dubla șansă din 1X2 e calculată (1/(1/a+1/b)), deci `estimated: true`.
 */
export function collectOdds({ candidate = null, external = null, fiveDollar = null, manualOdds = null, footystats = null, names = {} } = {}) {
  const offers = [];
  const add = (selection, odds, source, extra = {}) => {
    const o = typeof odds === 'string' ? Number(odds.replace(',', '.')) : odds;
    if (selection && Number.isFinite(o) && o > 1) offers.push({ selection, odds: o, source, estimated: false, ...extra });
  };
  const tri = (arr, source) => {
    if (!Array.isArray(arr) || arr.length !== 3 || !arr.every((x) => Number(x) > 1)) return;
    const [a, d, b] = arr.map(Number);
    add('1', a, source); add('X', d, source); add('2', b, source);
    const dc = (x, y) => Math.round((1 / (1 / x + 1 / y)) * 100) / 100;
    add('1X', dc(a, d), source, { estimated: true });
    add('X2', dc(d, b), source, { estimated: true });
    add('12', dc(a, b), source, { estimated: true });
  };
  tri(candidate?.market_odds, 'predictcamp');
  if (external?.found !== false) {
    tri(external?.odds_1x2, 'scores24');
    const nm = {
      home: [names.home, external?.teams?.home].filter(Boolean),
      away: [names.away, external?.teams?.away].filter(Boolean),
    };
    const raw = [
      ...(external?.editor_pick?.raw ? [{ ...external.editor_pick, section: 'editor' }] : []),
      ...(external?.picks ?? []),
    ];
    for (const p of raw) {
      const c = classifyExternalPick(p.raw, nm, p.side ? { side: p.side } : {});
      const sel = normalizeSelection(c.selection);
      if (sel && !sel.includes('&')) add(sel, p.odds, `scores24:${p.section ?? p.kind ?? 'pick'}`, { raw: p.raw });
    }
  }
  const x = fiveDollar?.found ? fiveDollar.market?.x12_odds : null;
  if (x) tri([x.home, x.draw, x.away], fiveDollar.market.bookmaker_name ?? 'bet365');
  // Golurile și BTTS din același răspuns: fără ele push-odds cerea cote scrise de mână.
  if (fiveDollar?.found) {
    const book = fiveDollar.market?.bookmaker_name ?? 'bet365';
    for (const [line, o] of Object.entries(fiveDollar.market?.over_under_odds ?? {})) { add(`Over ${line}`, o.over, book); add(`Under ${line}`, o.under, book); }
    const b = fiveDollar.market?.btts_odds;
    if (b) { add('BTTS Yes', b.yes, book); add('BTTS No', b.no, book); }
  }
  // FootyStats (spec 004): prețuri reale pe case, deja filtrate înainte de start; fiecare cu ora citirii.
  for (const o of Array.isArray(footystats) ? footystats : []) add(normalizeSelection(o.selection), o.odds, o.bookmaker ?? 'footystats', o.at ? { at: o.at } : {});
  // Cotele citite de agent la casă (odds-<data>.json): { source, odds: { "Under 3.5": 1.56 } }.
  if (manualOdds && typeof manualOdds.odds === 'object') {
    for (const [sel, o] of Object.entries(manualOdds.odds)) add(normalizeSelection(sel), o, manualOdds.source ?? 'manual');
  }
  return offers;
}

/** Cea mai bună cotă reală; cea estimată doar dacă nu există alta. */
export function bestOffer(offers, selection) {
  const list = offers.filter((o) => o.selection === selection);
  if (!list.length) return null;
  const real = list.filter((o) => !o.estimated);
  const pool = real.length ? real : list;
  return pool.reduce((b, o) => (o.odds > b.odds ? o : b));
}

/** Probabilitățile pe selecție, din fiecare sursă (fracții; null = sursa n-are piața). */
export function sourceProbs(selection, { candidate = null, detail = null, external = null, fiveDollar = null } = {}) {
  const out = {};
  const sel = selection;
  const fam = familyOf(sel);
  const pick3 = (p1, px, p2) => {
    const m = { '1': p1, X: px, '2': p2, '1X': p1 + px, X2: px + p2, '12': p1 + p2 };
    return [p1, px, p2].every(Number.isFinite) ? m[sel] ?? null : null;
  };
  const ou = /^(Over|Under) (\d+(?:\.\d+)?)$/.exec(sel);
  const fromOverUnder = (over, line) => {
    if (!ou || Number(ou[2]) !== line || !Number.isFinite(over)) return null;
    return ou[1] === 'Over' ? over : 1 - over;
  };
  const btts = (yes) => (Number.isFinite(yes) && fam === 'btts' ? (sel === 'BTTS Yes' ? yes : 1 - yes) : null);

  // Piața 1X2 de-vigată (sita): sieve_inputs.market, altfel din market_odds.
  let mk = candidate?.sieve_inputs?.market;
  if (!(Array.isArray(mk) && mk.length === 3) && Array.isArray(candidate?.market_odds) && candidate.market_odds.every((x) => x > 1)) {
    mk = devig(candidate.market_odds, { method: 'shin' }).fair_probabilities;
  }
  if (Array.isArray(mk) && mk.length === 3) out.market = pick3(...mk.map(Number));
  // Aceeași piață, de-vigată pe cotele scores24: o cotă mare la o casă nu e valoare
  // dacă și casa aia o dă la fel de improbabilă.
  const s24 = external?.found !== false ? external?.odds_1x2 : null;
  if (Array.isArray(s24) && s24.length === 3 && s24.every((v) => Number(v) > 1)) {
    out.market_s24 = pick3(...devig(s24.map(Number), { method: 'shin' }).fair_probabilities);
  }

  // Bet365 (5Dollar), de-vigat pe fiecare piață.
  if (fiveDollar?.found && fiveDollar.market) out.bet365 = fiveDollarProb(sel, fiveDollar.market);

  // Modelul motorului (Dixon-Coles + ensemble), în procente.
  const P = candidate?.support?.probabilities;
  if (P) {
    const [h, d, a] = [P.home_win_pct, P.draw_pct, P.away_win_pct].map(pct);
    out.model = pick3(h, d, a) ?? fromOverUnder(pct(P.over25_pct), 2.5) ?? btts(pct(P.btts_pct));
  }

  // Totalurile PredictCamp: toate liniile.
  const lines = detail?.totals_goals?.lines;
  if (ou && lines && lines[ou[2]] !== undefined) out.pc_totals = fromOverUnder(pct(lines[ou[2]]), Number(ou[2]));
  const hc = /^AH ([12]) ([+-]\d+\.5)$/.exec(sel);
  if (hc && Array.isArray(detail?.handicap)) {
    // Liniile PredictCamp sunt din perspectiva gazdei: oaspetele +1.5 = `away` pe linia −1.5.
    const L = Number(hc[2]);
    const row = detail.handicap.find((r) => r.line === (hc[1] === '1' ? L : -L));
    const v = row ? pct(hc[1] === '1' ? row.home : row.away) : null;
    if (v !== null) out.pc_totals = v;
  }

  // Monte Carlo PredictCamp.
  const mc = detail?.monte_carlo;
  if (mc) out.pc_mc = pick3(pct(mc.home), pct(mc.draw), pct(mc.away)) ?? fromOverUnder(pct(mc.over25), 2.5) ?? btts(pct(mc.btts));

  // Granular (fișa completă): doar liniile calibrate contează ca sursă.
  const g = detail?.granular_sheet?.markets?.[sel];
  if (g && !g.one_sided && g.calibrated && (g.n ?? 0) >= MATRIX.granularMinN) out.granular = pct(g.freq_pct);

  // Calculul propriu (Poisson pe mediile acasă/deplasare).
  const own = detail?.own;
  if (own) {
    const ownOver = { 1.5: own.over15, 2.5: own.over25, 3.5: own.over35 };
    const ahOwn = {
      'AH 1 -1.5': pct(own.home_minus_1_5), 'AH 2 -1.5': pct(own.away_minus_1_5),
      'AH 2 +1.5': own.home_minus_1_5 != null ? 1 - pct(own.home_minus_1_5) : null,
      'AH 1 +1.5': own.away_minus_1_5 != null ? 1 - pct(own.away_minus_1_5) : null,
    };
    const teamOwn = /^(Home|Away) (Over|Under) 1\.5$/.exec(sel);
    const team = teamOwn ? pct(teamOwn[1] === 'Home' ? own.home_over_1_5 : own.away_over_1_5) : null;
    out.own = pick3(pct(own.home), pct(own.draw), pct(own.away))
      ?? (ou && ownOver[ou[2]] != null ? fromOverUnder(pct(ownOver[ou[2]]), Number(ou[2])) : null)
      ?? btts(pct(own.btts))
      ?? (Object.hasOwn(ahOwn, sel) ? ahOwn[sel] : null)
      ?? (team === null ? null : teamOwn[2] === 'Over' ? team : 1 - team);
  }
  Object.assign(out, fsProbs(sel, detail?.footystats));
  // batch-simulations (spec 005): aceleași modele PredictCamp, deci doar coboară; liniile pe care le dă sursa (1X2, 2.5, BTTS).
  const bp = batchProb(sel, detail?.routes);
  if (bp !== null) out.batch_simulations = bp;
  const lp = labProb(sel, detail?.lab_full);
  if (lp !== null) out[LAB_SOURCE] = lp;
  for (const k of Object.keys(out)) {
    if (!Number.isFinite(out[k]) || out[k] < 0 || out[k] > 1) delete out[k];
    else out[k] = r3(out[k]);
  }
  return out;
}

/** Selecțiile pe care le evaluăm pe un meci: catalogul fix + tot ce are fișa sau o cotă. */
export function selectionsFor({ detail = null, offers = [] } = {}) {
  const set = new Set(['1', 'X', '2', '1X', 'X2', '12', 'BTTS Yes', 'BTTS No']);
  for (const l of MATRIX.goalLines) { set.add(`Over ${l}`); set.add(`Under ${l}`); }
  for (const k of Object.keys(detail?.granular_sheet?.markets ?? {})) set.add(k);
  for (const r of detail?.handicap ?? []) {
    if (!Number.isInteger(r.line - 0.5)) continue;
    set.add(ahKey('1', r.line));
    set.add(ahKey('2', -r.line));
  }
  for (const o of offers) set.add(o.selection);
  return [...set];
}

const GOALS_USABLE = new Set(['predictcamp', 'scores24']);

/**
 * Un rând al matricei: probabilitățile, cota, EV și verdictul cu motive.
 *
 * Verdicte:
 *   candidat_valoare — cotă reală sau estimată, ≥2 surse, EV ≥ 3%
 *   candidat_sigur   — cotă, ≥2 surse, șansă prudentă ≥ 80% (EV arătat, nu filtru)
 *   fara_cota        — ≥2 surse și șansă ≥ 80% sau EV posibil, dar nicio cotă găsită:
 *                      se caută la casă, cu `min_odds` ca prag
 *   respins          — motivul e în `reasons`
 *   neevaluat        — piață fără nicio sursă de probabilitate (handicap întreg, combinat, DNB)
 */
export function evaluateRow(selection, ctx) {
  const { detail = null, offers = [], engineExcluded = null } = ctx;
  const fam = familyOf(selection);
  const probs = sourceProbs(selection, ctx);
  const pe = ctx.playerElo?.found !== false && ctx.playerElo ? playerEloProb(selection, ctx.playerElo) : null;
  const labCounts = labConfirms(probs);
  const counted = labCounts ? [...PROB_SOURCES, LAB_SOURCE] : PROB_SOURCES;
  const vals = counted.map((k) => probs[k]).filter(has);
  const lower = [...LOWER_ONLY_SOURCES, ...(labCounts ? [] : [LAB_SOURCE])].map((k) => probs[k]).filter(has);
  const offer = bestOffer(offers, selection);
  const g = detail?.granular_sheet?.markets?.[selection] ?? null;
  const row = {
    selection,
    family: fam,
    probs,
    playerelo: Number.isFinite(pe) ? r3(pe) : null,
    granular: g ? { freq_pct: g.freq_pct, n: g.n ?? null, calibrated: Boolean(g.calibrated), one_sided: Boolean(g.one_sided), ci: g.raw_ci ?? g.ci ?? null } : null,
    sources_n: vals.length,
    prob_eval: vals.length ? Math.min(...vals, ...lower) : null,
    prob_max: vals.length ? Math.max(...vals) : null,
    spread_pp: vals.length > 1 ? r1((Math.max(...vals) - Math.min(...vals)) * 100) : null,
    odds: offer ? offer.odds : null,
    odds_source: offer ? offer.source : null,
    odds_estimated: offer ? offer.estimated : null,
    odds_offers: offers.filter((o) => o.selection === selection).map((o) => ({ odds: o.odds, source: o.source, estimated: o.estimated })),
    min_odds: null,
    ev_pct: null,
    verdict: null,
    reasons: [],
  };
  const why = (m) => row.reasons.push(m);
  // FootyStats doar coboară: motivul apare când ea e cea mai prudentă sau în dezacord.
  if (vals.length && detail?.footystats) {
    for (const f of footystatsFlags(selection, Math.min(...vals), detail.footystats).filter((x) => x.code !== 'FOOTYSTATS_LINEUP_ESTIMATE')) why(`${f.code}: ${f.message}`);
    row.footystats_flags = footystatsFlags(selection, Math.min(...vals), detail.footystats).map((f) => ({ code: f.code, severity: f.severity }));
  }
  if (vals.length) for (const f of labFlags(selection, detail?.lab_full)) why(`${f.code}: ${f.message}`);
  if (row.prob_eval !== null) row.min_odds = minOdds(row.prob_eval);
  if (row.prob_eval !== null && row.odds) row.ev_pct = r1((row.odds * row.prob_eval - 1) * 100);

  if (!vals.length) {
    // Doar frecvență brută (reprize, colțuri, cartonașe, totaluri pe echipă) = respins cu motiv;
    // „neevaluat" rămâne pentru piețele fără nicio cifră (handicap întreg, combinate, DNB).
    row.verdict = g ? 'respins' : 'neevaluat';
    if (g) why(`doar granular ${g.calibrated ? '' : 'brut '}${g.freq_pct}%${g.one_sided ? ', unilateral' : ''} (n=${g.n ?? '?'}) — nu confirmă singur`);
    else why(row.odds ? `cotă ${row.odds} (${row.odds_source}), dar nicio sursă de probabilitate pentru piața asta`
      : 'nicio sursă de probabilitate și nicio cotă');
    return row;
  }

  // Reguli care resping indiferent de cotă.
  const blockers = [];
  if (vals.length < MATRIX.minSources) blockers.push(`o singură sursă (${counted.find((k) => probs[k] != null)}) — nu confirmă singură`);
  if (NEEDS_GOALS_GRANULAR.has(fam) && !GOALS_USABLE.has(detail?.granular_source)) {
    blockers.push(`fără granular de goluri utilizabil (${detail?.granular_source ?? 'fișă lipsă'})`);
  }
  if (g && g.calibrated && !g.one_sided && (g.n ?? 0) >= MATRIX.granularMinN && g.freq_pct < 50 && (row.prob_max ?? 0) >= 0.5) {
    blockers.push(`granular calibrat sub 50% (${g.freq_pct}%, n=${g.n})`);
  }
  if (engineExcluded && engineExcluded.selection === selection) {
    blockers.push(`motorul l-a exclus: ${engineExcluded.codes.join(', ')}`);
  }
  if (row.spread_pp !== null && row.spread_pp >= MATRIX.spreadPp) {
    why(`surse în dezacord: ${row.spread_pp}pp între cea mai prudentă și cea mai optimistă`);
  }

  const p = row.prob_eval;
  // Ancoratele pornesc de la cotă: confirmă o șansă, dar nu deblochează o valoare față de cotă (spec 008).
  const labOnly = labCounts && vals.length - 1 < MATRIX.minSources;
  const value = row.ev_pct !== null && row.ev_pct >= MATRIX.valueEvPct && !labOnly;
  const safe = p >= MATRIX.safeProb;
  if (blockers.length) {
    row.verdict = 'respins';
    blockers.forEach(why);
  } else if (!row.odds) {
    if (safe) {
      row.verdict = 'fara_cota';
      why(`șansă prudentă ${r1(p * 100)}%, dar nicio cotă găsită — caută la casă, cota minimă pentru valoare ${row.min_odds}`);
    } else {
      row.verdict = 'respins';
      why(`fără cotă; șansă prudentă ${r1(p * 100)}% sub ${MATRIX.safeProb * 100}% — ${labOnly ? 'nu poate fi valoare fără încă o sursă pe lângă `market_lab`' : `pentru valoare ar trebui cota ≥ ${row.min_odds}`}`);
    }
  } else if (value) {
    row.verdict = 'candidat_valoare';
    why(`EV ${row.ev_pct}% la cota ${row.odds}${row.odds_estimated ? ' (estimată)' : ''} cu șansa prudentă ${r1(p * 100)}%`);
  } else if (safe) {
    row.verdict = 'candidat_sigur';
    why(`șansă prudentă ${r1(p * 100)}% ≥ ${MATRIX.safeProb * 100}%; EV ${row.ev_pct}% la ${row.odds}${row.odds_estimated ? ' (estimată)' : ''}`);
  } else if (labOnly && row.ev_pct >= MATRIX.valueEvPct) {
    row.verdict = 'respins';
    why(`EV ${row.ev_pct}% la ${row.odds}, dar a doua sursă e doar \`${LAB_SOURCE}\`, care pornește de la cotă: nu confirmă o valoare`);
  } else {
    row.verdict = 'respins';
    why(`EV ${row.ev_pct}% sub ${MATRIX.valueEvPct}% (cota minimă ${row.min_odds}, avem ${row.odds}) și șansă ${r1(p * 100)}% sub ${MATRIX.safeProb * 100}%`);
  }
  if (row.odds_estimated && (row.verdict === 'candidat_valoare' || row.verdict === 'candidat_sigur')) {
    why('cota e calculată din 1X2 — verific-o la casă');
  }
  return row;
}

/** Matricea completă a unui meci. */
export function marketMatrix(ctx) {
  const offers = ctx.offers ?? collectOdds(ctx);
  const full = { ...ctx, offers };
  const order = { candidat_valoare: 0, candidat_sigur: 1, fara_cota: 2, respins: 3, neevaluat: 4 };
  return selectionsFor(full)
    .map((s) => evaluateRow(s, full))
    .sort((a, b) => order[a.verdict] - order[b.verdict] || (b.ev_pct ?? -999) - (a.ev_pct ?? -999) || (b.prob_eval ?? 0) - (a.prob_eval ?? 0));
}

export default { pct, MATRIX, PROB_SOURCES, familyOf, normalizeSelection, collectOdds, bestOffer, sourceProbs, selectionsFor, evaluateRow, marketMatrix, frac };
