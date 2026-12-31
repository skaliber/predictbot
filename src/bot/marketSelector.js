/**
 * Selectorul multi-piață: pe fiecare meci evaluează 1X2, dublă șansă, DNB,
 * handicap asiatic (linii .5), goluri 0.5–4.5, totaluri pe echipă, BTTS și
 * cornere, apoi scoate:
 *
 *  - `safe`  — cea mai strânsă linie cu șansă ≥ 80% (candidat de builder sigur);
 *  - `value` — cea mai bună linie cu cotă REALĂ, EV > 0 și cota ≥ minOdds;
 *  - `value_unvalidated` — la fel, dar pe o piață fără dovadă walk-forward
 *    (src/bot/marketValidation.js): se arată, nu se promovează.
 *
 * Probabilitatea unei selecții e CEA MAI PRUDENTĂ dintre sursele disponibile:
 *  - `motor`   — matricea Dixon-Coles a motorului (λ PredictCamp + τ);
 *  - `own`     — calculul propriu, Poisson din mediile acasă/deplasare (ownEstimate);
 *  - `granular`— linia calibrată din /granular-stats (Peste/Sub pe meci, BTTS);
 *  - `market`  — piața de-vigată (1X2 PredictCamp, Peste/Sub și BTTS Bet365);
 *  - `market_lab` — mediana modelelor ProphitBet ancorate la cotă (spec 008): intră în minim; confirmă doar dacă `market`
 *    lipsește (conține cota, deci nu e o a doua sursă lângă ea) și nu ține loc de piață de-vigată la valoare;
 *  - `corners_model` — src/models/corners.js;
 *  - `granular_raw` — frecvență brută (totaluri pe echipă, cornere): intră în
 *    minim (poate doar coborî), dar NU confirmă singură.
 * Un candidat (sigur sau valoare) cere cel puțin DOUĂ surse care confirmă.
 *
 * Cotele vin doar din surse reale (`oddsBook`): market_odds 1X2, dutching din
 * 1X2 pentru 1X / X2 / 12 / DNB (preț executabil, nu inventat), Bet365 din
 * 5DollarFootballAPI, cotele citate de scores24. Fără cotă → `odds: 0`, nu
 * intră la valoare.
 *
 * Probabilitățile sunt fracții (0–1). Totul e determinist și testat
 * (tests/marketSelector.test.js); agentul nu alege de mână.
 */
import { dixonColesMatrix } from '../models/dixonColes.js';
import { scoreMatrix } from '../models/poisson.js';
import { sameMatchCombos } from './sameMatch.js';
import { handicapDistribution, effectiveProb, parseAh, ahSelection } from '../models/handicap.js';
import { cornerMarkets, cornerInput, CORNER_LINES } from '../models/corners.js';
import { devig } from '../betting/odds.js';
import { minOdds } from './slipValue.js';
import { sheetKey, CHECK } from './granularSheet.js';
import { marketStatus, valueAllowed } from './marketValidation.js';
import { flag, THRESHOLDS } from './screening.js';
import { fsProbs, footystatsFlags } from './footystatsCheck.js';
import { batchProb, ownLambdaProb } from './routeSources.js';
import { labProb, labFlags } from './labCheck.js';

export const SELECTOR = Object.freeze({
  minSafe: 0.80,      // același prag ca buildSafeBuilders
  safetyPct: 3,       // marja peste break-even la valoare (minOdds)
  gapPp: 15,          // dezacord între sursele care confirmă (ca OWN_GAP_PP)
  minConfirming: 2,   // surse independente care confirmă
  maxSafe: 0.93,      // peste atât cota corectă e < 1.075: nu adaugă nimic unui builder
  minSafeOdds: 1.10,  // cu cotă: sub 1.10 linia nu se joacă (Benfica DNB @1.03)
  minValueProb: 0.40, // sub atât valoarea e o coadă de model (Sub 1.5 @4.25 / @4.51, 12 dec 2026)
});

/**
 * Flag-uri care opresc doar valoarea, nu și sigurul. Un EV pozitiv fără piața
 * de-vigată în minimul surselor e doar dezacordul model – casă: pe 12 dec 2026
 * cele 9 „valori” de felul ăsta au ieșit 1 din 9 (Sub 2.5 / 1.5 față de cota casei).
 */
export const VALUE_ONLY_FLAGS = new Set(['UNVALIDATED_MARKET', 'MODEL_ONLY_EDGE', 'VALUE_LOW_PROB']);

/** Familiile de rezultat: au un leg sigur separat de cel pe goluri (`safe_result`). */
export const RESULT_FAMILIES = new Set(['1x2', 'double_chance']);

export const GOAL_LINES = [0.5, 1.5, 2.5, 3.5, 4.5];
export const TEAM_LINES = [0.5, 1.5, 2.5];
export const AH_PICK_LINES = [-2.5, -1.5, 1.5, 2.5]; // ±0.5 sunt 1 / 1X (și 2 / X2)

const r3 = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null);
const pct1 = (x) => Math.round(x * 1000) / 10;

/** Toate selecțiile evaluate, în ordinea familiilor. */
export function selectionUniverse() {
  const out = ['1', 'X', '2', '1X', 'X2', '12', 'DNB 1', 'DNB 2'];
  for (const side of ['home', 'away']) for (const l of AH_PICK_LINES) out.push(ahSelection(side, l));
  for (const l of GOAL_LINES) out.push(`Over ${l}`, `Under ${l}`);
  for (const t of ['Home', 'Away']) for (const l of TEAM_LINES) out.push(`${t} Over ${l}`, `${t} Under ${l}`);
  out.push('BTTS Yes', 'BTTS No');
  for (const l of CORNER_LINES) out.push(`Corners Over ${l}`, `Corners Under ${l}`);
  return out;
}

/** Familia (pentru „cea mai strânsă linie") și direcția. */
export function familyOf(sel) {
  const s = String(sel);
  let m = /^(Corners|Home|Away)? ?(Over|Under) (\d+(?:\.\d+)?)$/.exec(s);
  if (m) return { family: `${m[1] ? `${m[1]} ` : ''}${m[2]}`, dir: m[2], line: Number(m[3]) };
  const ah = parseAh(s);
  if (ah && ah.line !== 0) return { family: `AH ${ah.side}`, dir: 'AH', line: ah.line };
  if (/^DNB/.test(s)) return { family: 'DNB', dir: null, line: null };
  if (/^(1X|X2|12)$/.test(s)) return { family: 'double_chance', dir: null, line: null };
  if (/^[1X2]$/.test(s)) return { family: '1x2', dir: null, line: null };
  if (/^BTTS/.test(s)) return { family: 'BTTS', dir: null, line: null };
  return { family: s, dir: null, line: null };
}

/** Partea pe care o susține selecția (pentru rotație, fallback, formă), sau null. */
export function sideOfSelection(sel) {
  const s = String(sel);
  if (/^(1|1X)$/.test(s)) return 'home';
  if (/^(2|X2)$/.test(s)) return 'away';
  const ah = parseAh(s);
  return ah ? ah.side : null;
}

const isGoals = (sel) => /^(Home |Away )?(Over|Under) /.test(sel) || /^BTTS /.test(sel);
const isCorners = (sel) => /^Corners /.test(sel);
const isSideMarket = (sel) => sideOfSelection(sel) !== null || /^(X|12)$/.test(sel);

/** Probabilitatea unei selecții din matricea de scoruri (fracție) sau null. */
export function matrixProb(m, sel) {
  if (!Array.isArray(m)) return null;
  const s = String(sel);
  const ah = parseAh(s);
  if (ah) return effectiveProb(handicapDistribution(m, ah.line, ah.side));
  let h = 0, d = 0, a = 0, btts = 0;
  const tot = new Map(), hg = new Map(), ag = new Map();
  for (let x = 0; x < m.length; x++) {
    for (let y = 0; y < m[x].length; y++) {
      const p = m[x][y];
      if (!(p > 0)) continue;
      if (x > y) h += p; else if (x === y) d += p; else a += p;
      if (x > 0 && y > 0) btts += p;
      tot.set(x + y, (tot.get(x + y) ?? 0) + p);
      hg.set(x, (hg.get(x) ?? 0) + p);
      ag.set(y, (ag.get(y) ?? 0) + p);
    }
  }
  const fixed = { '1': h, X: d, '2': a, '1X': h + d, X2: d + a, '12': h + a, 'BTTS Yes': btts, 'BTTS No': 1 - btts };
  if (Object.hasOwn(fixed, s)) return fixed[s];
  const mm = /^(Home |Away )?(Over|Under) (\d+(?:\.\d+)?)$/.exec(s);
  if (!mm) return null;
  const dist = mm[1] === 'Home ' ? hg : mm[1] === 'Away ' ? ag : tot;
  const L = Number(mm[3]);
  let over = 0, under = 0;
  for (const [k, p] of dist) { if (k > L) over += p; else if (k < L) under += p; }
  return mm[2] === 'Over' ? over : under;
}

/** Probabilitățile pieței (de-vig) pentru o selecție: 1X2 / dublă șansă / DNB din 1X2, Peste/Sub și BTTS din Bet365. */
export function marketProbFor(sel, { fair1x2 = null, fd = null } = {}) {
  const s = String(sel);
  if (fair1x2) {
    const [h, d, a] = fair1x2;
    const map = { '1': h, X: d, '2': a, '1X': h + d, X2: d + a, '12': h + a, 'DNB 1': h / (h + a), 'DNB 2': a / (h + a) };
    if (Object.hasOwn(map, s)) return map[s];
  }
  if (fd) {
    let m = /^(Over|Under) (\d+(?:\.\d+)?)$/.exec(s);
    if (m) { const p = fd.over_under?.[Number(m[2])]?.current; if (p) return m[1] === 'Over' ? p[0] : p[1]; }
    m = /^BTTS (Yes|No)$/.exec(s);
    if (m) { const p = fd.btts?.current; if (p) return m[1] === 'Yes' ? p[0] : p[1]; }
  }
  return null;
}

/**
 * Cartea de cote: selecție → { odds, source }. Doar surse reale; la mai multe
 * surse pe aceeași selecție rămâne cota cea mai MICĂ (prudent).
 *  - 1X2: market_odds (livescore, prin PredictCamp);
 *  - 1X / X2 / 12 / DNB: replicate din aceleași cote 1X2 prin dutching (se pot
 *    juca exact așa, împărțind miza) — `source: 'dutching_1x2'`;
 *  - Peste/Sub, BTTS: Bet365 (5DollarFootballAPI, `over_under_odds` / `btts_odds`);
 *  - orice selecție citată cu cotă de scores24 (`picks[].odds`).
 */
export function oddsBook({ market1x2 = null, fd = null, scores24 = [], bookmaker = null, footystats = [] } = {}) {
  const book = {};
  const put = (sel, odds, source) => {
    if (!sel || !(Number.isFinite(odds) && odds > 1)) return;
    // Prețurile derivate (dutching) se rotunjesc în JOS: în sus ar crea un EV pozitiv din rotunjire.
    const o = source === 'dutching_1x2' ? Math.floor(odds * 100) / 100 : Math.round(odds * 100) / 100;
    if (!(o > 1)) return;
    const cur = book[sel];
    if (!cur || o < cur.odds) book[sel] = { odds: o, source };
  };
  if (Array.isArray(market1x2) && market1x2.every((o) => Number.isFinite(o) && o > 1)) {
    const [o1, ox, o2] = market1x2;
    put('1', o1, 'market_odds'); put('X', ox, 'market_odds'); put('2', o2, 'market_odds');
    const dutch = (a, b) => 1 / (1 / a + 1 / b);
    put('1X', dutch(o1, ox), 'dutching_1x2'); put('X2', dutch(ox, o2), 'dutching_1x2'); put('12', dutch(o1, o2), 'dutching_1x2');
    // DNB 1 = 1 + acoperirea egalului: miza pe X astfel încât X întoarce exact miza totală.
    put('DNB 1', o1 * (ox - 1) / ox, 'dutching_1x2'); put('DNB 2', o2 * (ox - 1) / ox, 'dutching_1x2');
  }
  for (const [line, o] of Object.entries(fd?.over_under_odds ?? {})) {
    put(`Over ${Number(line)}`, o?.over, 'bet365'); put(`Under ${Number(line)}`, o?.under, 'bet365');
  }
  if (fd?.btts_odds) { put('BTTS Yes', fd.btts_odds.yes, 'bet365'); put('BTTS No', fd.btts_odds.no, 'bet365'); }
  for (const p of Array.isArray(scores24) ? scores24 : []) put(normalizeSelection(p?.selection), Number(p?.odds), 'scores24');
  // FootyStats (spec 004): prețuri reale pe case, citite înainte de start; la mai multe surse rămâne cea mai mică (prudent).
  for (const o of Array.isArray(footystats) ? footystats : []) put(normalizeSelection(o?.selection), Number(o?.odds), o?.bookmaker ?? 'footystats');
  // Cotele citite la casă (data/external/odds-<data>.json → `odds`): 1X2, dubla șansă,
  // Peste/Sub, BTTS. Fără ele, liniile ligilor mari rămâneau „fără cotă" și nu intrau în buildere.
  if (bookmaker && typeof bookmaker === 'object') {
    for (const [sel, o] of Object.entries(bookmaker)) put(normalizeSelection(sel), Number(o), 'bookmaker');
  }
  return book;
}

/** Vocabularul externalCheck („1 Over 1.5") → al fișei („Home Over 1.5"). */
export function normalizeSelection(sel) {
  if (typeof sel !== 'string') return null;
  const s = sel.trim();
  const m = /^([12]) (Over|Under) (\d+(?:\.\d+)?)$/.exec(s);
  if (m) return `${m[1] === '1' ? 'Home' : 'Away'} ${m[2]} ${Number(m[3])}`;
  return s;
}

/** Flag de formă din rezumatul formSummary (aceleași praguri ca screening.formVeto). */
export function formFlag(summary, side) {
  if (!summary) return null;
  if (summary.wins <= THRESHOLDS.POOR_FORM_MAX_WINS) {
    return flag('POOR_FORM_SIDE', 'downgrade', `${side === 'home' ? 'Gazda' : 'Oaspetele'} are ${summary.wins} victorii în ultimele ${summary.matches} (${summary.sequence}).`);
  }
  if (summary.points < summary.max_points * 0.4) {
    return flag('WEAK_FORM_SIDE', 'downgrade', `${side === 'home' ? 'Gazda' : 'Oaspetele'}: ${summary.points}/${summary.max_points} puncte (${summary.sequence}).`);
  }
  return null;
}

/**
 * Intrarea selectorului dintr-un meci. Toate câmpurile sunt opționale; ce lipsește
 * doar scade numărul de surse (și deci șansa să existe un candidat).
 *
 * @param {object} a
 * @param {{lambda_home, lambda_away, rho?, data_sufficiency?}} [a.dc]   motorul (support.dixon_coles)
 * @param {{home, away}} [a.own]                       λ calcul propriu (splitLambdas)
 * @param {{source, goals_usable, markets}} [a.sheet] fișa granular (granularSheet)
 * @param {object} [a.cornersInput]                    cornerInput(granular)
 * @param {number[]} [a.market1x2]                     cotele 1X2
 * @param {{home, away}} [a.form]                      formSummary pe echipe
 */
export function selectorInput({ slug, match = null, dc = null, own = null, sheet = null, cornersInput = null, market1x2 = null, form = null, singleSource = false, crossLeague = false, footystats = null, routes = null, lab = null } = {}) {
  return {
    slug, match,
    routes: routes ?? null,
    lab: lab?.available ? lab : null,
    footystats: footystats && footystats.available !== false ? footystats : null,
    dc: dc && dc.lambda_home > 0 && dc.lambda_away > 0
      ? { lambda_home: dc.lambda_home, lambda_away: dc.lambda_away, rho: Number.isFinite(dc.rho) ? dc.rho : -0.03, fallback: { home: Boolean(dc.data_sufficiency?.homeIsFallback), away: Boolean(dc.data_sufficiency?.awayIsFallback) } }
      : null,
    own: own && own.home > 0 && own.away > 0 ? { home: own.home, away: own.away } : null,
    sheet: sheet?.markets ? { source: sheet.source ?? 'predictcamp', goals_usable: Boolean(sheet.goals_usable), markets: sheet.markets } : null,
    corners: cornersInput ?? null,
    // Cote 1X2 invalide (null, 1.0) ar arunca în de-vig: se ignoră, nu strică meciul.
    market1x2: Array.isArray(market1x2) && market1x2.length === 3 && market1x2.every((o) => Number.isFinite(o) && o > 1) ? market1x2 : null,
    form: form ?? null,
    single_source: Boolean(singleSource),
    cross_league: Boolean(crossLeague),
  };
}

/** Intrarea direct din răspunsul /granular-stats (pentru motor). */
export function cornersFromGranular(g) { return cornerInput(g); }

/**
 * Evaluează o selecție: sursele, probabilitatea prudentă, flag-urile și cota.
 */
export function evaluateSelection(sel, ctx) {
  const { input, mats, corners, fair1x2, fd, book, rotated, allowlist } = ctx;
  const sources = [];
  const flags = [];
  const side = sideOfSelection(sel);
  const add = (name, p, confirms = true, extra = {}) => {
    if (Number.isFinite(p) && p >= 0 && p <= 1) sources.push({ source: name, prob: r3(p), confirms, ...extra });
  };

  if (!isCorners(sel)) {
    add('motor', mats.motor ? matrixProb(mats.motor, sel) : null);
    // Între ligi diferite (cupe europene), mediile de goluri nu măsoară forța: calculul
    // propriu nu se folosește pe piețele de rezultat (1X2, handicap), doar pe totaluri.
    if (mats.own && input.cross_league && isSideMarket(sel)) {
      flags.push(flag('OWN_CROSS_LEAGUE', 'note', 'Calcul propriu ignorat pe piața de rezultat: echipele vin din ligi diferite.'));
    } else add('own', mats.own ? matrixProb(mats.own, sel) : null);
    const mk = marketProbFor(sel, { fair1x2, fd });
    add('market', mk);
    // Ancoratele pornesc de la cotă: lângă piață doar coboară; fără ea sunt o sursă la nivelul pieței.
    add('market_lab', labProb(sel, input.lab), mk === null, mk === null ? {} : { lower_only: true });
    flags.push(...labFlags(sel, input.lab));
  } else {
    add('corners_model', corners?.markets?.[sel] ?? null, true, corners ? { lambda: `${corners.lambda_home}+${corners.lambda_away}` } : {});
  }

  // Granular: linia din fișă. Calibrată (shrunk) confirmă; brută doar coboară.
  const g = input.sheet?.markets?.[sheetKey(sel)];
  const gUsable = g && !g.one_sided && (g.n ?? 0) >= CHECK.minN && Number.isFinite(g.freq_pct);
  if (gUsable) add(g.calibrated ? 'granular' : 'granular_raw', g.freq_pct / 100, Boolean(g.calibrated), { n: g.n });
  if (g && !g.calibrated && gUsable) flags.push(flag('GRANULAR_RAW_ONLY', 'note', `granular „${sheetKey(sel)}" e frecvență brută (${g.freq_pct}%, n=${g.n}) — nu confirmă singură.`));

  // FootyStats (spec 004): xG pre-meci verificat și potențialele lor. Intră în minim (doar coboară), dar nu confirmă
  // și nu numără la „≥ 2 surse": sursa nu e măsurată pe istoric, ca scores24.
  if (!isCorners(sel)) {
    for (const [name, p] of Object.entries(fsProbs(sel, input.footystats))) add(name, p, false, { lower_only: true });
  }

  // Rutele integrate (spec 005): batch-simulations (aceleași modele ⇒ nu e sursă independentă) și modelul propriu din λ pe echipă
  // coboară probabilitatea, dar nu confirmă și nu numără la „≥ 2 surse”.
  if (!isCorners(sel)) {
    const bp = batchProb(sel, input.routes);
    if (bp !== null) add('batch_simulations', bp, false, { lower_only: true, source_role: 'lower_only' });
    const lp = ownLambdaProb(sel, input.dc);
    if (lp !== null) add('own_lambda', lp, false, { lower_only: true, source_role: 'lower_only' });
  }

  // Regulile de excludere.
  if (isGoals(sel) && !input.sheet?.goals_usable) {
    flags.push(flag('GOALS_NO_GRANULAR', 'exclude', 'Piață de goluri fără granular utilizabil (lipsă, unilateral sau n < 10) — ca în motor.'));
  } else if (isGoals(sel) && !gUsable) {
    // Fișa e bună pe meci, dar linia asta n-are frecvență utilizabilă: stă doar pe modele.
    flags.push(flag('GRANULAR_LINE_MISSING', 'downgrade', `granular n-are linia „${sheetKey(sel)}" utilizabilă — doar modele, neconfirmat.`));
  }
  if (g && g.calibrated && gUsable && g.freq_pct < 50) {
    // Ca în motor: „estimarea noastră" e oricare model (motor sau calcul propriu), nu doar motorul.
    const ours = Math.max(...sources.filter((s) => s.source === 'motor' || s.source === 'own').map((s) => s.prob), -1);
    if (ours >= 0.5) {
      flags.push(flag('GRANULAR_LINE_AGAINST', 'exclude', `granular calibrat dă „${sheetKey(sel)}" sub 50% (${g.freq_pct}%) față de estimarea noastră ${pct1(ours)}%.`));
    }
  }
  if (side) {
    if (rotated?.includes(side)) {
      flags.push(flag('ROTATION', 'exclude', `${side === 'home' ? 'Gazda' : 'Oaspetele'} joacă cu rotație masivă — fără piață de rezultat pe ea.`));
    }
    if (input.dc?.fallback?.home && input.dc?.fallback?.away) {
      flags.push(flag('DOUBLE_FALLBACK', 'exclude', 'Fallback Dixon-Coles pe ambele echipe — fără piețe de rezultat.'));
    } else if (input.dc?.fallback?.[side]) {
      flags.push(flag('FALLBACK_ON_PICK', 'downgrade', `Fallback Dixon-Coles pe echipa aleasă (${side}).`));
    }
    const ff = formFlag(input.form?.[side], side);
    if (ff) flags.push(ff);
  } else if (sel === '12' || sel === 'X') {
    // Fără parte anume, dar tot piață de rezultat: „12" include victoria echipei rotite.
    if (sel === '12' && rotated?.length) flags.push(flag('ROTATION', 'exclude', `Rotație masivă (${rotated.join(', ')}) — „12" include victoria echipei rotite.`));
    if (input.dc?.fallback?.home && input.dc?.fallback?.away) flags.push(flag('DOUBLE_FALLBACK', 'exclude', 'Fallback Dixon-Coles pe ambele echipe — fără piețe de rezultat.'));
  }
  const teamTotal = /^(Home|Away) (Over|Under) /.exec(sel);
  if (teamTotal && rotated?.includes(teamTotal[1].toLowerCase())) {
    flags.push(flag('ROTATION_TEAM_TOTAL', 'downgrade', `Total pe echipa cu rotație masivă (${teamTotal[1]}) — istoricul ei nu e lotul de azi.`));
  }
  if (input.single_source && isSideMarket(sel)) {
    flags.push(flag('SINGLE_SOURCE_MODELS', 'note', 'Modelele PredictCamp derivă din același rating (single_source) — acordul lor nu e consens.'));
  }

  // Granularul brut nu confirmă SINGUR: devine a doua sursă doar lângă una care
  // confirmă deja (la cornere: modelul + liniile brute pe meci).
  const strong = sources.filter((s) => s.confirms);
  const raw = sources.filter((s) => !s.confirms && !s.lower_only);
  const confirming = strong.length ? [...strong, ...raw] : [];
  const prob = sources.length ? Math.min(...sources.map((s) => s.prob)) : null;
  if (confirming.length < SELECTOR.minConfirming) {
    flags.push(flag('SINGLE_SOURCE_PROB', 'downgrade', `Doar ${confirming.length} sursă care confirmă (${confirming.map((s) => s.source).join(', ') || (raw.length ? 'doar granular brut' : '—')}) — cer cel puțin ${SELECTOR.minConfirming}.`));
  }
  if (isCorners(sel) && strong.length && raw.length) {
    flags.push(flag('CORNERS_SAME_HISTORY', 'note', 'Modelul de cornere și liniile brute vin din același istoric — două citiri, nu două surse complet independente.'));
  }
  if (confirming.length >= 2) {
    const ps = confirming.map((s) => s.prob);
    const spread = (Math.max(...ps) - Math.min(...ps)) * 100;
    if (spread >= SELECTOR.gapPp) {
      flags.push(flag('SOURCES_DISAGREE', 'downgrade', `Sursele diferă cu ${Math.round(spread)}pp (${confirming.map((s) => `${s.source} ${pct1(s.prob)}%`).join(', ')}).`));
    }
  }
  // Dezacordul FootyStats se judecă față de celelalte surse (nu față de ele însele): notă la 8 pp, downgrade la 15 pp.
  if (input.footystats) {
    const others = sources.filter((s) => !s.lower_only).map((s) => s.prob);
    flags.push(...footystatsFlags(sel, others.length ? Math.min(...others) : null, input.footystats));
  }
  const status = marketStatus(sel, { allowlist, league: input.match?.league_code ?? null });
  if (!valueAllowed(status)) {
    flags.push(flag('UNVALIDATED_MARKET', 'downgrade', `Piața „${status.market}" n-are dovadă walk-forward (${status.evidence}) — nu se promovează la valoare.`));
  }

  const price = book[sel] ?? null;
  const odds = price?.odds ?? 0;
  // Pe DNB prob e cea echivalentă (fără egal): EV-ul real = (o·p − 1)·(1 − P(egal)).
  // P(egal) = cea mai mare dintre surse (prudent: micșorează un EV pozitiv).
  const push = /^DNB /.test(sel) ? Math.max(0, ...[mats.motor && matrixProb(mats.motor, 'X'), mats.own && matrixProb(mats.own, 'X'), fair1x2?.[1]].filter(Number.isFinite)) : 0;
  const ev = odds > 1 && Number.isFinite(prob) ? (odds * prob - 1) * (1 - push) : null;
  if (ev !== null && ev > 0) {
    // Edge-ul se măsoară față de piața de-vigată (CLAUDE.md). Fără ea, EV > 0 înseamnă
    // doar că modelul nu e de acord cu casa — de regulă greșește modelul (BACKTEST.md).
    if (!sources.some((x) => x.source === 'market')) {
      flags.push(flag('MODEL_ONLY_EDGE', 'downgrade', `EV +${pct1(ev)}% doar față de cota ${odds}: nicio piață de-vigată în surse — dezacord model – casă, nu valoare.`));
    }
    if (prob < SELECTOR.minValueProb) {
      flags.push(flag('VALUE_LOW_PROB', 'downgrade', `șansă ${pct1(prob)}% < ${SELECTOR.minValueProb * 100}% — coadă de model, nu valoare.`));
    }
  }
  return {
    selection: sel,
    family: familyOf(sel).family,
    market: status.market,
    market_status: status.status,
    prob: r3(prob),
    sources,
    confirming: confirming.length,
    odds,
    odds_source: price?.source ?? null,
    min_odds: Number.isFinite(prob) && prob > 0 ? minOdds(prob, SELECTOR.safetyPct) : null,
    ev_pct: ev === null ? null : pct1(ev),
    flags,
  };
}

/** De ce o valoare a rămas la umbră: piață nevalidată și/sau EV doar față de casă. */
const shadowWhy = (e) => e.flags.filter((f) => VALUE_ONLY_FLAGS.has(f.code))
  .map((f) => ({ UNVALIDATED_MARKET: 'piață nevalidată', MODEL_ONLY_EDGE: 'fără piață de-vigată', VALUE_LOW_PROB: 'șansă < 40%' }[f.code] ?? f.code))
  .join(', ') || 'piață nevalidată';

const blocking = (e, { allowUnvalidated }) => e.flags.some((f) => f.severity === 'exclude'
  || (f.severity === 'downgrade' && !(allowUnvalidated && VALUE_ONLY_FLAGS.has(f.code))));

/** Motivul pe scurt pentru care o evaluare nu e candidat. */
function whyNot(e, kind) {
  const ex = e.flags.filter((f) => f.severity === 'exclude').map((f) => f.code);
  if (ex.length) return `exclus: ${ex.join(', ')}`;
  const dg = e.flags.filter((f) => f.severity === 'downgrade' && (kind === 'value' || !VALUE_ONLY_FLAGS.has(f.code))).map((f) => f.code);
  if (dg.length) return `coborât: ${dg.join(', ')}`;
  if (kind === 'safe') {
    if (e.prob > SELECTOR.maxSafe) return `șansă ${pct1(e.prob)}% > ${SELECTOR.maxSafe * 100}% (cotă prea mică de jucat)`;
    if (e.confirming < SELECTOR.minConfirming) return `doar ${e.confirming} surse`;
    return `șansă ${pct1(e.prob)}% < ${SELECTOR.minSafe * 100}%`;
  }
  if (!(e.odds > 1)) return 'fără cotă reală';
  return `cota ${e.odds} < minim ${e.min_odds} (EV ${e.ev_pct}%)`;
}

/**
 * Selectorul pe un meci.
 * @param {object} input   selectorInput(...)
 * @param {{ fd?, scores24Picks?, rotated?: ('home'|'away')[], allowlist? }} opts
 */
export function selectMarkets(input, { fd = null, scores24Picks = [], rotated = [], allowlist = [], bookmakerOdds = null, footystatsOffers = [] } = {}) {
  const mats = {
    motor: input.dc ? dixonColesMatrix(input.dc.lambda_home, input.dc.lambda_away, input.dc.rho, 10) : null,
    own: input.own ? scoreMatrix(input.own.home, input.own.away, 10) : null,
  };
  const corners = input.corners ? cornerMarkets(input.corners) : null;
  const fair1x2 = input.market1x2 ? devig(input.market1x2, { method: 'shin' }).fair_probabilities : null;
  const book = oddsBook({ market1x2: input.market1x2, fd, scores24: scores24Picks, bookmaker: bookmakerOdds, footystats: footystatsOffers });
  const ctx = { input, mats, corners, fair1x2, fd, book, rotated, allowlist };
  const evals = selectionUniverse().map((s) => evaluateSelection(s, ctx)).filter((e) => e.prob !== null);

  // Sigur: în fiecare familie, linia cea mai strânsă care trece (cea mai mică șansă ≥ 80%),
  // apoi între familii: cu cotă întâi, apoi tot cea mai strânsă (cea mai aproape de 80%:
  // cea mai bună cotă la același prag). Peste 93% (sau sub cota 1.10) linia nu se joacă.
  const safePool = evals.filter((e) => e.prob >= SELECTOR.minSafe && e.prob <= SELECTOR.maxSafe
    && e.confirming >= SELECTOR.minConfirming && !blocking(e, { allowUnvalidated: true }));
  const tightest = new Map();
  for (const e of safePool) {
    const cur = tightest.get(e.family);
    if (!cur || e.prob < cur.prob) tightest.set(e.family, e);
  }
  const safeRanked = [...tightest.values()].sort((a, b) => Number(b.odds > 1) - Number(a.odds > 1) || a.prob - b.prob);

  // Valoare: cotă reală ≥ minOdds și EV > 0, fără blocaje; pe piețe nevalidate → umbră.
  const valuePool = evals.filter((e) => e.odds > 1 && e.ev_pct > 0 && e.odds >= e.min_odds && e.confirming >= SELECTOR.minConfirming);
  const valueOk = valuePool.filter((e) => !blocking(e, { allowUnvalidated: false })).sort((a, b) => b.ev_pct - a.ev_pct);
  const valueShadow = valuePool.filter((e) => blocking(e, { allowUnvalidated: false }) && !blocking(e, { allowUnvalidated: true }))
    .sort((a, b) => b.ev_pct - a.ev_pct);

  // Un rând de decizie pe fiecare familie: linia ei cea mai bună și motivul.
  const decisions = [];
  const byFamily = new Map();
  for (const e of evals) byFamily.set(e.family, [...(byFamily.get(e.family) ?? []), e]);
  const safe = safeRanked[0] ?? null;
  // Un leg de rezultat (1X2 / dublă șansă) separat de cel pe goluri: altfel linia de goluri
  // cea mai apropiată de 80% (de obicei Sub 4.5) îl împingea afară pe fiecare meci și
  // panelul nu vedea niciodată 1 / 1X / X2. Doar cu cotă reală, ca să poată intra în buildere.
  const safeResult = safeRanked.find((e) => RESULT_FAMILIES.has(e.family) && e.odds > 1) ?? null;
  const value = valueOk[0] ?? null;
  const shadow = valueShadow[0] ?? null;
  for (const [family, list] of byFamily) {
    // Sigurul și valoarea pot fi în aceeași familie (Peste 0.5 sigur, Peste 1.5 valoare): ambele se spun.
    const chosenAll = [safe, safeResult !== safe ? safeResult : null, value, shadow].filter((x) => x && x.family === family);
    if (chosenAll.length > 1) {
      for (const c of chosenAll.slice(1)) {
        const role = c === safeResult ? 'sigur (rezultat)' : c === value ? 'valoare' : 'valoare nevalidată (umbră)';
        decisions.push({ family, selection: c.selection, prob: c.prob, odds: c.odds, decision: role, reason: `EV +${c.ev_pct}% la ${c.odds} (${c.odds_source}), minim ${c.min_odds}` });
      }
    }
    const chosen = chosenAll[0];
    if (chosen) {
      const role = chosen === safe ? 'sigur' : chosen === safeResult ? 'sigur (rezultat)' : chosen === value ? 'valoare' : 'valoare nevalidată (umbră)';
      decisions.push({ family, selection: chosen.selection, prob: chosen.prob, odds: chosen.odds, decision: role,
        reason: role.startsWith('sigur') ? `cea mai strânsă linie ≥ ${SELECTOR.minSafe * 100}% (${pct1(chosen.prob)}%), ${chosen.confirming} surse${chosen.odds > 1 ? `, cotă ${chosen.odds} (${chosen.odds_source})` : ', fără cotă'}`
          : `EV +${chosen.ev_pct}% la ${chosen.odds} (${chosen.odds_source}), minim ${chosen.min_odds}` });
      continue;
    }
    // Cea mai bună linie a familiei: cea cu șansă ≥ prag dacă există, altfel cea mai probabilă.
    const top = [...list].sort((a, b) => b.prob - a.prob)[0];
    const fam = tightest.get(family);
    // O linie a familiei care trece la valoare, dar nu e cea mai bună de pe meci.
    const alsoValue = [...valueOk, ...valueShadow].find((e) => e.family === family);
    const reason = alsoValue
      ? `${alsoValue.selection} trece și la valoare (EV +${alsoValue.ev_pct}% @${alsoValue.odds}), dar ${value?.selection ?? shadow?.selection} are EV mai mare`
      : fam ? `${fam.selection} trece ca sigur (${pct1(fam.prob)}%), dar ${safe?.selection} e mai strânsă / are cotă`
        : `${top.selection} ${pct1(top.prob)}%: ${whyNot(top, 'safe')}` + (top.odds > 1 ? `; valoare: ${whyNot(top, 'value')}` : '');
    const shown = alsoValue ?? top;
    decisions.push({ family, selection: shown.selection, prob: shown.prob, odds: shown.odds, decision: alsoValue ? 'valoare (a doua)' : 'nimic', reason });
  }

  return {
    slug: input.slug,
    match: input.match,
    evaluated: evals.length,
    safe,
    safe_result: safeResult && safeResult !== safe ? safeResult : null,
    safe_alternatives: safeRanked.slice(1, 4),
    value,
    value_unvalidated: shadow,
    // Toate liniile care trec la valoare (nu doar cea mai bună), pentru raport.
    value_others: [...valueOk.slice(1), ...valueShadow.slice(1)].map((e) => ({ selection: e.selection, odds: e.odds, ev_pct: e.ev_pct, unvalidated: e.market_status === 'unvalidated' || e.flags.some((f) => VALUE_ONLY_FLAGS.has(f.code)) })),
    summary: [
      safe ? `sigur: ${safe.selection} ${pct1(safe.prob)}%${safe.odds > 1 ? ` @${safe.odds}` : ' (fără cotă)'}` : 'sigur: nimic între 80% și 93% cu 2 surse',
      value ? `valoare: ${value.selection} @${value.odds} EV +${value.ev_pct}%` : 'valoare: nimic (cotă reală + EV > 0 + minOdds)',
      shadow ? `umbră: ${shadow.selection} @${shadow.odds} EV +${shadow.ev_pct}% (${shadowWhy(shadow)})` : null,
    ].filter(Boolean).join(' · '),
    // Rezultat + goluri pe același meci (șansa din matrice, nu produs), fără cotă: alternativa de comparat.
    // În cupe calculul propriu nu intră pe rezultat, iar pe o echipă rotită nu se propune rezultat.
    same_match: mats.motor && mats.own && !input.cross_league
      ? sameMatchCombos([mats.motor, mats.own], { results: ['1', '2', '1X', 'X2'].filter((r) => !(rotated ?? []).includes(r.includes('1') ? 'home' : 'away')) }) : [],
    corners_model: corners ? { lambda_home: corners.lambda_home, lambda_away: corners.lambda_away, expected_total: corners.expected_total, sample: corners.sample } : null,
    decisions,
    evaluations: evals,
  };
}

/**
 * picks-<data>.json pentru reviewPanel: sigurul și valoarea fiecărui meci
 * (o singură intrare dacă e aceeași selecție). `odds: 0` = fără cotă.
 * Valoarea pe o piață nevalidată poartă `unvalidated: true` — panelul o
 * arată separat, nu la „Valoare".
 */
export function picksFromSelection(results) {
  const out = [];
  for (const r of results ?? []) {
    if (!r) continue;
    const name = r.match ? `${r.match.home} – ${r.match.away}` : r.slug;
    const entries = new Map();
    // `unvalidated: true` = panelul nu o arată la „Valoare" (doar la umbră), oricare ar fi rolul:
    // piață fără walk-forward sau EV doar față de casă (MODEL_ONLY_EDGE / VALUE_LOW_PROB). Panelul
    // recalculează EV-ul și pe legurile sigure, deci marca trebuie pusă și pe ele.
    const shadowOnly = (e) => e.market_status === 'unvalidated' || (e.flags ?? []).some((f) => VALUE_ONLY_FLAGS.has(f.code));
    const push = (e, role, extra = {}) => {
      if (!e) return;
      const mark = extra.unvalidated || shadowOnly(e) ? { unvalidated: true } : {};
      const prev = entries.get(e.selection);
      if (prev) { prev.role = `${prev.role}+${role}`; Object.assign(prev, mark); return; }
      entries.set(e.selection, {
        slug: r.slug, selection: e.selection, prob: e.prob, odds: e.odds > 1 ? e.odds : 0,
        label: `${name}: ${e.selection}`, role, market: e.market, odds_source: e.odds_source,
        sources: e.sources.map((s) => `${s.source} ${pct1(s.prob)}%`).join(', '), ...mark,
      });
    };
    push(r.safe, 'safe');
    push(r.safe_result, 'safe');
    push(r.value, 'value');
    push(r.value_unvalidated, 'value', { unvalidated: true });
    out.push(...entries.values());
  }
  return out;
}

export default {
  SELECTOR, VALUE_ONLY_FLAGS, selectionUniverse, familyOf, sideOfSelection, matrixProb, marketProbFor, oddsBook, normalizeSelection,
  formFlag, selectorInput, cornersFromGranular, evaluateSelection, selectMarkets, picksFromSelection,
};
