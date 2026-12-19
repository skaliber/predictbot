/**
 * Contextul pe piețele de goluri: istoric, formă actuală și liga, față de linia aleasă.
 *
 * De ce: pe 18–19 dec 2026 aproape toate pick-urile ieșeau „Under 4.5" (+ 1X / Over 0.5): linii
 * extreme, cote ~1.1, alese fiindcă trec ≥ 78%, nu fiindcă contextul meciului le susține.
 * Petrolul – Voluntari Sub 4.5 a pierdut 4–1, cu oaspeții la 3 goluri/meci în deplasare.
 * Aici fiecare pick pe goluri se verifică independent pe patru surse, fără LLM:
 *   1. așteptarea de goluri din formă pe teren (gazde acasă + oaspeți în deplasare), cu Poisson;
 *   2. frecvența liniei la echipe și în ligă (granular, ultimele 10 pe teren);
 *   3. H2H (ultimele întâlniri, scorurile reale);
 *   4. media ligii / terenului.
 * Verdict: `supports` | `mixed` | `contradicts` | `thin`; fiecare sursă cu cifra ei.
 */
import { parseSelection } from './pickReasons.js';

const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const r1 = (x) => Math.round(x * 10) / 10;
const r0 = (x) => Math.round(x);

/** P(total ≤ k) pentru Poisson(λ). */
export function poissonCdf(k, lambda) {
  if (!(lambda >= 0)) return null;
  let term = Math.exp(-lambda), sum = term;
  for (let i = 1; i <= k; i++) { term *= lambda / i; sum += term; }
  return Math.min(1, sum);
}

/** Probabilitatea liniei dintr-o așteptare de goluri: Under L = P(total ≤ ⌊L⌋). */
export function lineProbFromMean(mean, line, over) {
  const under = poissonCdf(Math.floor(line), mean);
  return under === null ? null : over ? 1 - under : under;
}

export const SUPPORT_PCT = 75;
export const CONTRA_PCT = 60;
const SUPPORT_P = 0.70, CONTRA_P = 0.55;

const hit = (total, line, over) => (over ? total > line : total < line);

/** Totalurile din șirurile H2H: „2026-08 FC Voluntari 1-2 Petrolul Ploiesti". */
function h2hTotals(last) {
  const out = [];
  for (const row of Array.isArray(last) ? last : []) {
    // rândul începe cu data („2026-08 …"): fără ea, „2026-08" s-ar citi ca scor
    const m = /(\d+)\s*[-–]\s*(\d+)\s*(?!.*\d\s*[-–]\s*\d)/.exec(String(row).replace(/^\s*\d{4}-\d{2}(?:-\d{2})?\s+/, ''));
    if (m) out.push(Number(m[1]) + Number(m[2]));
  }
  return out;
}

const classify = (pct) => (pct >= SUPPORT_PCT ? 'supports' : pct < CONTRA_PCT ? 'contradicts' : 'mixed');
const classifyP = (p) => (p >= SUPPORT_P ? 'supports' : p < CONTRA_P ? 'contradicts' : 'mixed');

/**
 * @param {string} selection  „Under 4.5", „Over 1.5" (piețele pe meci; restul → null)
 * @param {object} detail     intrarea din matchDetail (`granular_sheet`, `h2h`)
 */
export function goalsContext(selection, detail) {
  const sel = parseSelection(selection);
  if (sel.kind !== 'goals' || !detail) return null;
  const { line, over } = sel;
  const g = detail.granular_sheet ?? null;
  const sources = [];

  // 1. așteptarea de goluri din formă pe teren
  const H = g?.home_at_home, A = g?.away_away;
  if (H && A && [H.sample_size, A.sample_size].every((n) => num(n) !== null && n >= 6)
    && [H.scored_per_match, H.conceded_per_match, A.scored_per_match, A.conceded_per_match].every((x) => num(x) !== null)) {
    const exp = (H.scored_per_match + A.conceded_per_match) / 2 + (A.scored_per_match + H.conceded_per_match) / 2;
    const p = lineProbFromMean(exp, line, over);
    if (p !== null) {
      sources.push({ name: 'forma pe teren', verdict: classifyP(p), pct: r0(p * 100), value: r1(exp),
        text: `forma pe teren: ${r1(exp)} goluri așteptate (gazde acasă ${H.scored_per_match}–${H.conceded_per_match}, oaspeți în deplasare ${A.scored_per_match}–${A.conceded_per_match}), ${over ? 'Peste' : 'Sub'} ${line} ≈ ${r0(p * 100)}%` });
    }
  }

  // 2. frecvența liniei: echipele pe teren și liga
  const mk = g?.markets?.[`${over ? 'Over' : 'Under'} ${line}`];
  if (mk) {
    for (const [key, label] of [['home_pct', 'gazdele'], ['away_pct', 'oaspeții'], ['league_pct', 'liga']]) {
      const v = num(mk[key]);
      if (v !== null) sources.push({ name: `frecvență ${label}`, verdict: classify(v), pct: r0(v),
        text: `${label}: ${over ? 'Peste' : 'Sub'} ${line} în ${r0(v)}% din meciuri` });
    }
  }

  // 3. H2H (scoruri reale; minimum 3 întâlniri)
  const totals = h2hTotals(detail.h2h?.last);
  if (totals.length >= 3) {
    const share = (totals.filter((t) => hit(t, line, over)).length / totals.length) * 100;
    sources.push({ name: 'H2H', verdict: classify(share), pct: r0(share), n: totals.length,
      text: `H2H: ${over ? 'Peste' : 'Sub'} ${line} în ${totals.filter((t) => hit(t, line, over)).length}/${totals.length} (medie ${r1(totals.reduce((a, b) => a + b, 0) / totals.length)} goluri)` });
  }

  // 4. media ligii / terenului
  const va = num(g?.venue_avg_goals);
  if (va !== null && va > 0) {
    const p = lineProbFromMean(va, line, over);
    if (p !== null) sources.push({ name: 'media ligii', verdict: classifyP(p), pct: r0(p * 100), value: va,
      text: `media ligii: ${va} goluri/meci, ${over ? 'Peste' : 'Sub'} ${line} ≈ ${r0(p * 100)}%` });
  }

  const contra = sources.filter((s) => s.verdict === 'contradicts');
  const pro = sources.filter((s) => s.verdict === 'supports');
  let verdict;
  if (sources.length < 3) verdict = 'thin';
  else if (contra.length >= 2 || (contra.length === 1 && pro.length < sources.length / 2)) verdict = 'contradicts';
  else if (!contra.length && pro.length >= Math.ceil(sources.length * 0.75)) verdict = 'supports';
  else verdict = 'mixed';

  const extreme = over ? line <= 0.5 : line >= 4.5;
  return {
    line, over, verdict, extreme, sources,
    supports: pro.map((s) => s.text), against: [...contra, ...sources.filter((s) => s.verdict === 'mixed')].map((s) => s.text),
  };
}

/**
 * Cea mai strânsă linie pe care contextul o susține, pe fiecare parte (Sub: linia cea mai mică,
 * Peste: linia cea mai mare). O linie extremă (Sub 4.5, Peste 0.5) trece aproape oricând; cea
 * strânsă spune ce arată într-adevăr istoricul, forma și liga.
 */
export function tightestLines(detail, lines = [0.5, 1.5, 2.5, 3.5, 4.5]) {
  const out = { under: null, over: null };
  for (const line of lines) {
    const u = goalsContext(`Under ${line}`, detail);
    if (u?.verdict === 'supports' && !out.under) out.under = { line, selection: `Under ${line}`, min_pct: Math.min(...u.sources.map((x) => x.pct)), sources: u.sources.length };
  }
  for (const line of [...lines].reverse()) {
    const o = goalsContext(`Over ${line}`, detail);
    if (o?.verdict === 'supports' && !out.over) out.over = { line, selection: `Over ${line}`, min_pct: Math.min(...o.sources.map((x) => x.pct)), sources: o.sources.length };
  }
  return out;
}

/**
 * Cât de aplecată e o listă spre piețele „sigure" de goluri (Sub 4.5, Peste 0.5…): ≥ 50% linii
 * extreme sau ≥ 50% Sub e semn că lista o alege pragul de șansă, nu contextul.
 */
export function lineBias(selections) {
  const parsed = (selections ?? []).map(parseSelection).filter((p) => p.kind === 'goals');
  const n = parsed.length;
  if (!n) return { goals: 0, under_share: null, extreme_share: null, biased: false };
  const under = parsed.filter((p) => !p.over).length;
  const extreme = parsed.filter((p) => (p.over ? p.line <= 0.5 : p.line >= 4.5)).length;
  return { goals: n, under_share: r0((under / n) * 100), extreme_share: r0((extreme / n) * 100), biased: n >= 3 && (under / n >= 0.5 || extreme / n >= 0.5) };
}

export default { goalsContext, tightestLines, lineBias, poissonCdf, lineProbFromMean, SUPPORT_PCT, CONTRA_PCT };
