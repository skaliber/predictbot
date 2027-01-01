/**
 * Acordul și media celor 7 boți față de preț (spec 011, FR-011…025). Regulile sunt înghețate în spec. Totul e pur și
 * determinist: fără disc, fără rețea, bootstrap cu sămânță fixă.
 */
import { agreementOf, blindProbs, directionOf, paramSources } from './blindBots.js';
import { BOTS, SELECT, CONFIRM, MIN_CONFIRM, productionOk } from './liveWeight.js';
import { getPersonality } from './personalities.js';
import { MATRIX } from './marketMatrix.js';
import { selectionHit } from '../lib/accuracy.js';
import { wilsonInterval } from '../lib/stats.js';
import { logLoss, rps, pairedBootstrap, below, chooseWeight } from '../lib/weightStats.js';

export { MIN_CONFIRM, SELECT, CONFIRM };
export const MIN_BETS = 200;
export const MAX_FAILED_SHARE = 0.05;
export const TOL_DIRECT = 0.2; // pp, FR-020 fără predictcamp
export const TOL_SOLVED = 0.3; // pp, FR-020 cu ansamblul rezolvat
export const GRID_PARAM = Object.freeze(Array.from({ length: 21 }, (_, i) => i / 20));
export const GRID_GAMMA = Object.freeze(Array.from({ length: 31 }, (_, i) => (i + 10) / 20));
export const HYPOTHESES = Object.freeze(['M', 'A']);
export const VARIANTS = Object.freeze(['blind', 'saved']);
export const AGREEMENT_CLASSES = Object.freeze(['≤4', '5', '6', '7']);

const OUTCOMES = ['1', 'X', '2'];
/** FR-019: liniile pe rezultat, ca indici în [1, X, 2]. */
const LINES = Object.freeze({ 1: [0], X: [1], 2: [2], '1X': [0, 1], X2: [1, 2], 12: [0, 2] });
const ENSEMBLE_ANCHOR = 'istoricul';

const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const minus = (a, b) => a.map((x, i) => x - b[i]);
const unit = (p) => { const t = p.reduce((s, x) => s + x, 0); return p.map((x) => x / t); };
const clustersOf = (rows) => rows.map((m) => `${m.league_code}|${m.week}`);
const inPeriod = (rows, period) => rows.filter((m) => m.period === period);

/* ---------- pregătirea ---------- */

/** FR-013/014: atașează cele 7 variante oarbe (ponderile de azi) și pe cele salvate; fără 7 oarbe, meciul iese. */
export function prepare(matches) {
  const rows = [];
  let excluded = 0;
  for (const m of matches) {
    const blind = BOTS.map((botId) => blindProbs({ params: m.bots[botId].params, context: m.bots[botId].context, botId }));
    if (!blind.every(Boolean)) { excluded++; continue; }
    const saved = BOTS.map((id) => unit(m.bots[id].p));
    rows.push({ ...m, vectors: { blind, saved }, agree: { blind: agreementOf(blind), saved: agreementOf(saved) } });
  }
  return { rows, excluded };
}

/* ---------- ipotezele ---------- */

const tilt = (price, share, beta) => unit(price.map((q, k) => q * Math.exp(beta * (share[k] - q))));

/** FR-015 / 016: șansele ipotezei pe un meci. */
export function hypothesisProbs(m, hypothesis, param, variant = 'blind') {
  const a = m.agree[variant];
  if (hypothesis === 'M') return m.market.map((q, k) => (1 - param) * q + param * a.mean[k]);
  return tilt(m.market, OUTCOMES.map((o) => a.counts[o] / a.of), param);
}

/** FR-016a: controlul fără boți. */
export function controlProbs(m, hypothesis, param) {
  if (hypothesis === 'M') return unit(m.market.map((q) => q ** param));
  const fav = directionOf(m.market);
  return tilt(m.market, OUTCOMES.map((o) => (o === fav ? 1 : 0)), param);
}

const losses = (rows, probs, score = logLoss) => rows.map((m) => score(probs(m), m.outcome));
const curveOf = (rows, grid, probsAt) => Object.fromEntries(grid.map((x) => [x, mean(losses(rows, (m) => probsAt(m, x)))]));

/** La egalitate γ cel mai apropiat de 1 (apoi cel mai mic). */
function chooseGamma(curve) {
  let best = null;
  for (const g of [...GRID_GAMMA].sort((a, b) => Math.abs(a - 1) - Math.abs(b - 1) || a - b)) {
    const loss = curve[g];
    if (Number.isFinite(loss) && (!best || loss < best[1] - 1e-12)) best = [g, loss];
  }
  return best ? best[0] : null;
}

/** FR-017: parametrul ales pe perioada de alegere, cu curba. */
export function chooseParam(rows, hypothesis, { variant = 'blind', control = false } = {}) {
  const select = inPeriod(rows, 'select');
  const gamma = control && hypothesis === 'M';
  const probsAt = control ? (m, x) => controlProbs(m, hypothesis, x) : (m, x) => hypothesisProbs(m, hypothesis, x, variant);
  const curve = curveOf(select, gamma ? GRID_GAMMA : GRID_PARAM, probsAt);
  const param = gamma ? chooseGamma(curve) : chooseWeight(curve);
  const price = mean(losses(select, (m) => m.market));
  return { n: select.length, param, curve, select_diff: param === null ? null : curve[param] - price };
}

/** FR-018: intervale pereche pe meci și pe ligă × săptămână. */
function intervals(diffs, rows, iterations) {
  return {
    n: diffs.length, mean: mean(diffs),
    per_match: pairedBootstrap(diffs, { iterations }),
    clustered: pairedBootstrap(diffs, { iterations, clusters: clustersOf(rows) }),
  };
}

export const passes = (ci) => below(ci?.per_match) && below(ci?.clustered);

const binary = (p, hit) => -Math.log(Math.max(1e-15, hit ? p : 1 - p));

/** FR-019: varianta /bets. Pe liniile cu min(motor, preț) ≥ 80%: L(min(motor, p)) − L(min(motor, preț)), media pe meci. */
export function betsVariant(rows, hypothesis, param, { iterations = 10000, period = 'confirm' } = {}) {
  const used = [];
  const diffs = [];
  let lines = 0;
  for (const m of inPeriod(rows, period)) {
    const motor = m.bots['ai-analyst'].p;
    const p = hypothesisProbs(m, hypothesis, param, 'blind');
    const own = [];
    for (const idx of Object.values(LINES)) {
      const sum = (v) => idx.reduce((s, k) => s + v[k], 0);
      const base = Math.min(sum(motor), sum(m.market));
      if (base < MATRIX.safeProb - 1e-12) continue;
      const hit = idx.includes(OUTCOMES.indexOf(m.outcome));
      own.push(binary(Math.min(sum(motor), sum(p)), hit) - binary(base, hit));
    }
    if (!own.length) continue;
    lines += own.length;
    used.push(m);
    diffs.push(mean(own));
  }
  return { lines, ...intervals(diffs, used, iterations) };
}

/** FR-023: informativ — subseturi, RPS. */
function informative(rows, hypothesis, param, variant, iterations) {
  const confirm = inPeriod(rows, 'confirm');
  const diff = (set, score) => {
    const d = minus(losses(set, (m) => hypothesisProbs(m, hypothesis, param, variant), score), losses(set, (m) => m.market, score));
    return intervals(d, set, iterations);
  };
  return {
    goal_model: diff(confirm.filter((m) => m.goal_model), logLoss),
    covered: diff(confirm.filter((m) => m.covered), logLoss),
    rps: diff(confirm, rps),
  };
}

/** FR-015…019: tot ce privește o ipoteză. */
export function evaluate(rows, hypothesis, { iterations = 10000 } = {}) {
  const confirm = inPeriod(rows, 'confirm');
  const priceLoss = losses(confirm, (m) => m.market);
  const control = chooseParam(rows, hypothesis, { control: true });
  const controlLoss = losses(confirm, (m) => controlProbs(m, hypothesis, control.param));
  const out = { hypothesis, variants: {}, confirm: {}, informative: {}, control: { ...control } };
  for (const variant of VARIANTS) {
    const choice = chooseParam(rows, hypothesis, { variant });
    const atParam = losses(confirm, (m) => hypothesisProbs(m, hypothesis, choice.param, variant));
    out.variants[variant] = choice;
    out.confirm[variant] = { loss: mean(atParam), loss_price: mean(priceLoss), ...intervals(minus(atParam, priceLoss), confirm, iterations) };
    if (variant === 'blind') out.confirm.control = { loss: mean(controlLoss), ...intervals(minus(atParam, controlLoss), confirm, iterations) };
    out.informative[variant] = informative(rows, hypothesis, choice.param, variant, iterations);
  }
  out.control.vs_price = intervals(minus(controlLoss, priceLoss), confirm, iterations);
  out.confirm.bets = betsVariant(rows, hypothesis, out.variants.blind.param, { iterations });
  return out;
}

/* ---------- controlul reconstituirii (FR-020) ---------- */

const SOURCES = ['dixonColes', 'poisson', 'elo'];
const KEYS = ['home_win', 'draw', 'away_win'];

/** Suma ponderată w·s a surselor refăcute (fără predictcamp) și ponderea lui; null dacă o sursă salvată nu se poate reface. */
function rebuild(rec) {
  const weights = rec.weights ?? {};
  const total = Object.values(weights).reduce((s, w) => s + w, 0);
  if (!(total > 0) || Object.keys(weights).some((k) => k !== 'predictcamp' && !SOURCES.includes(k))) return null;
  const sources = paramSources(rec.params);
  const acc = [0, 0, 0];
  for (const name of SOURCES) {
    const w = weights[name];
    if (!w) continue;
    if (!sources[name]) return null;
    const p = unit(KEYS.map((k) => sources[name][k]));
    p.forEach((x, i) => { acc[i] += (w / total) * x; });
  }
  return { acc, pc: (weights.predictcamp ?? 0) / total };
}

const matchesPre = (probs, rec, tol) => probs.every((x, i) => Math.abs(x * 100 - rec.pre_pct[i]) <= tol + 1e-9);

/** FR-020: pe fiecare bot, cât din meciuri nu redau `pre_adjustment` sau ajustarea. */
export function reconstructionCheck(matches) {
  const bots = Object.fromEntries(BOTS.map((id) => [id, { n: 0, blend_failed: 0, adjust_failed: 0, failed: 0 }]));
  for (const m of matches) {
    // Șansele ansamblului PredictCamp (nesalvate), din pre_adjustment-ul Istoricului.
    const anchor = m.bots[ENSEMBLE_ANCHOR];
    const a = rebuild(anchor);
    const ensemble = a && a.pc > 0 ? a.acc.map((x, i) => (anchor.pre_pct[i] / 100 - x) / a.pc) : null;
    for (const id of BOTS) {
      const rec = m.bots[id];
      const r = rebuild(rec);
      let blendOk = false;
      if (r && !r.pc) blendOk = matchesPre(r.acc, rec, TOL_DIRECT);
      else if (r && ensemble) blendOk = matchesPre(r.acc.map((x, i) => x + r.pc * ensemble[i]), rec, TOL_SOLVED);
      const adjustOk = productionOk(rec, getPersonality(id));
      const s = bots[id];
      s.n++;
      if (!blendOk) s.blend_failed++;
      if (!adjustOk) s.adjust_failed++;
      if (!blendOk || !adjustOk) s.failed++;
    }
  }
  for (const s of Object.values(bots)) s.failed_share = s.n ? s.failed / s.n : null;
  return { ok: Object.values(bots).every((s) => s.n > 0 && s.failed_share <= MAX_FAILED_SHARE), bots };
}

/* ---------- calibrare ---------- */

const classOf = (n) => (n <= 4 ? '≤4' : String(n));
const rate = (hits, n) => {
  const [lo, hi] = wilsonInterval(hits, n);
  return { hits, rate: n ? hits / n : null, wilson: n ? [lo / 100, hi / 100] : null };
};

/** FR-021: calibrare pe clase de acord, pe perioadă și variantă. */
export function agreementCalibration(rows, period, variant, { iterations = 10000 } = {}) {
  const all = inPeriod(rows, period);
  return AGREEMENT_CLASSES.map((cls) => {
    const set = all.filter((m) => classOf(m.agree[variant].n) === cls);
    const k = set.map((m) => OUTCOMES.indexOf(m.agree[variant].direction));
    const hit = set.map((m) => (m.outcome === m.agree[variant].direction ? 1 : 0));
    const declared = set.map((m, i) => m.agree[variant].mean[k[i]]);
    const price = set.map((m, i) => m.market[k[i]]);
    return {
      class: cls, n: set.length, declared: mean(declared), price: mean(price),
      ...rate(hit.reduce((s, x) => s + x, 0), set.length),
      vs_declared: intervals(minus(hit, declared), set, iterations),
      vs_price: intervals(minus(hit, price), set, iterations),
    };
  });
}

/** Șansa salvată a selecției; null când predicția n-o păstrează (alte piețe). */
function savedProb(rec, selection) {
  const k = OUTCOMES.indexOf(selection);
  if (k >= 0) return rec.p[k];
  const pair = { 'Over 2.5': [rec.over25, false], 'Under 2.5': [rec.over25, true], 'BTTS Yes': [rec.btts, false], 'BTTS No': [rec.btts, true] }[selection];
  if (!pair || !Number.isFinite(pair[0])) return null;
  return pair[1] ? 1 - pair[0] : pair[0];
}

/** FR-022: pe (meci, selecție), câți din 7 au ales-o, încrederea lor medie și rata reală. Informativ. */
export function pickCalibration(rows, period) {
  const by = new Map();
  let skipped = 0;
  for (const m of inPeriod(rows, period)) {
    const picks = new Map();
    for (const id of BOTS) {
      const rec = m.bots[id];
      if (!rec.selection) continue;
      const p = savedProb(rec, rec.selection);
      if (p === null || selectionHit(rec.selection, ...m.score) === null) { skipped++; continue; }
      picks.set(rec.selection, [...(picks.get(rec.selection) ?? []), p]);
    }
    for (const [selection, ps] of picks) {
      const e = by.get(ps.length) ?? { n: 0, hits: 0, confidence: 0 };
      e.n++;
      e.hits += selectionHit(selection, ...m.score) ? 1 : 0;
      e.confidence += mean(ps);
      by.set(ps.length, e);
    }
  }
  const classes = [...by.entries()].sort((a, b) => a[0] - b[0])
    .map(([k, e]) => ({ bots: k, n: e.n, confidence: e.confidence / e.n, ...rate(e.hits, e.n) }));
  return { skipped, classes };
}

/* ---------- decizia ---------- */

/** FR-024 / 025. Orice valoare lipsă = nicio schimbare. */
export function decideAgreement({ hypotheses, n_confirm, reconstruction } = {}) {
  const checks = {};
  for (const h of HYPOTHESES) {
    const e = hypotheses?.[h];
    checks[h] = {
      param_positive: e?.variants?.blind?.param > 0,
      blind: passes(e?.confirm?.blind),
      saved: passes(e?.confirm?.saved),
      bets: passes(e?.confirm?.bets),
      control: passes(e?.confirm?.control),
      min_confirm: n_confirm >= MIN_CONFIRM,
      min_bets: e?.confirm?.bets?.n >= MIN_BETS,
      reconstruction: reconstruction?.ok === true,
    };
  }
  // FR-025: dintre cele trecute, cel mai negativ L(p) − L(preț) pe alegere.
  const won = HYPOTHESES.filter((h) => Object.values(checks[h]).every(Boolean)
    && Number.isFinite(hypotheses[h].variants.blind.select_diff))
    .sort((a, b) => hypotheses[a].variants.blind.select_diff - hypotheses[b].variants.blind.select_diff);
  if (!won.length) {
    const reason = HYPOTHESES.map((h) => `${h}: ${Object.entries(checks[h]).filter(([, ok]) => !ok).map(([k]) => CHECK_LABELS[k]).join(', ') || 'fără diferență pe alegere'}`).join('; ');
    return { change: false, hypothesis: null, param: null, reason: `rămâne informativ — ${reason}`, checks };
  }
  const h = won[0];
  return {
    change: true, hypothesis: h, param: hypotheses[h].variants.blind.param,
    reason: `ipoteza ${h} trece toate condițiile din FR-024${won.length > 1 ? ' (trec ambele; are câștigul mai mare pe alegere, FR-025)' : ''}`, checks,
  };
}

export const CHECK_LABELS = Object.freeze({
  param_positive: 'parametrul ales e 0 sau lipsește',
  blind: 'varianta oarbă 1X2 nu e întreagă sub 0',
  saved: 'varianta salvată nu e întreagă sub 0',
  bets: 'varianta /bets nu e întreagă sub 0',
  control: 'nu bate controlul fără boți',
  min_confirm: `sub ${MIN_CONFIRM} meciuri de confirmare`,
  min_bets: `sub ${MIN_BETS} meciuri în varianta /bets`,
  reconstruction: 'controlul reconstituirii nu trece',
});

export function buildAgreementReport(matches, counts, { iterations = 10000 } = {}) {
  const { rows, excluded } = prepare(matches);
  const hypotheses = Object.fromEntries(HYPOTHESES.map((h) => [h, evaluate(rows, h, { iterations })]));
  const reconstruction = reconstructionCheck(matches);
  const n_confirm = inPeriod(rows, 'confirm').length;
  const per = (fn) => Object.fromEntries(['select', 'confirm'].map((p) => [p, fn(p)]));
  return {
    spec: '011-bots-in-bets',
    periods: { select: [...SELECT], confirm: [...CONFIRM] },
    iterations,
    counts: { ...counts, no_blind: excluded },
    data: per((p) => {
      const set = inPeriod(rows, p);
      return {
        n: set.length, covered: set.filter((m) => m.covered).length, goal_model: set.filter((m) => m.goal_model).length,
        price_log_loss: mean(losses(set, (m) => m.market)),
      };
    }),
    n_confirm,
    reconstruction,
    hypotheses,
    agreement: per((p) => Object.fromEntries(VARIANTS.map((v) => [v, agreementCalibration(rows, p, v, { iterations })]))),
    picks: per((p) => pickCalibration(rows, p)),
    decision: decideAgreement({ hypotheses, n_confirm, reconstruction }),
  };
}
