/**
 * Fișa fiecărui pariu din pool (cerința din 21 dec 2026): TOATE pariurile care au trecut de consiliu
 * se cântăresc și se arată cu probabilități clare, motive pro / contra din date și o notă de încredere,
 * nu doar cele de pe lista scurtă (serverul acceptă max. 6 + 2 rezerve și un rând pe meci, deci numai
 * ele pot trece prin validatori și vot orb). Restul se cântăresc aici, determinist, din matricea
 * de piețe, granular, context și consiliu. Fără LLM; nicio cifră nu vine din afara datelor.
 *
 * Nota de încredere nu schimbă probabilitatea și nu scoate un pariu din tabele: îl descrie.
 */
import { pickReasons } from './pickReasons.js';
import { kickoffRo } from '../lib/matchInfo.js';

const pct = (x) => (x === null || x === undefined || Number.isNaN(Number(x)) ? null : Math.round(Number(x) * 100));
const GRANULAR_FAMILIES = new Set(['goals', 'btts', 'team_goals', 'halves', 'corners', 'cards']);
const SRC = {
  own: 'propriu', model: 'motor', pc_mc: 'Monte Carlo', pc_totals: 'PC totaluri', granular: 'granular', bet365: 'Bet365',
  footystats_xg: 'FS xG', footystats_potentials: 'FS potențiale', market: 'piață', playerelo: 'PlayerElo',
};

/** Probabilitățile pe surse, ca text: „motor 93% · propriu 89% · granular 80%”. */
export function sourceProbs(row) {
  const probs = row?.probs ?? row?.prob_by_source ?? {};
  const parts = Object.entries(probs).filter(([, v]) => Number.isFinite(Number(v))).sort((a, b) => a[1] - b[1])
    .map(([k, v]) => `${SRC[k] ?? k} ${pct(v)}%`);
  return parts.join(' · ');
}

/** Granularul pariului: linia, n, calibrat și intervalul. */
export function granularText(row) {
  const g = row?.granular;
  if (!g || !Number.isFinite(Number(g.freq_pct))) return 'fără granular';
  const ci = Array.isArray(g.ci) ? `, interval ${Math.round(g.ci[0])}–${Math.round(g.ci[1])}%` : '';
  return `${Math.round(g.freq_pct)}% pe ${g.n ?? '?'} meciuri${g.calibrated ? ', calibrat' : ', necalibrat'}${ci}`;
}

/**
 * Încredere: ridicată / medie / scăzută, cu motivul din date. Reguli (în ordinea în care contează):
 * - votul orb a respins pariul sau cota cere mai mult decât șansa → scăzută;
 * - dezacord între surse ≥ 20 pp, o singură sursă, fără granular, sau semnal de rotație / absenți mulți → scăzută;
 * - vot orb confirmat, dezacord < 10 pp, granular calibrat cu n ≥ 10 și ≥ 3 surse → ridicată;
 * - restul → medie.
 */
export function confidence({ row = null, verdict = null, cautions = [], prob = null }) {
  const why = [];
  const g = row?.granular;
  // Granularul acoperă golurile, BTTS, reprizele, cornerele și cartonașele; pe rezultat (1X2, dubla șansă) nu există.
  const needsGranular = GRANULAR_FAMILIES.has(row?.family);
  const n = row?.sources_n ?? 0;
  const spread = row?.spread_pp ?? null;
  const calibrated = Boolean(g?.calibrated) && (g?.n ?? 0) >= 10;
  const rotation = cautions.some((c) => /rota[țt]ie/i.test(c));
  let low = false;
  if (verdict && verdict !== 'confirmed') { low = true; why.push(`vot orb: ${verdict}`); }
  if (spread !== null && spread >= 20) { low = true; why.push(`surse în dezacord cu ${Math.round(spread)} pp`); }
  if (n < 2) { low = true; why.push(`doar ${n} sursă`); }
  if (needsGranular && !g) { low = true; why.push('fără granular'); }
  if (rotation) { low = true; why.push('risc de rotație'); }
  if (low) return { level: 'scăzută', why: why.join('; ') };
  if (verdict === 'confirmed' && (spread === null || spread < 10) && (calibrated || !needsGranular) && n >= 3) {
    return { level: 'ridicată', why: `vot orb confirmat, ${n} surse, dezacord ${spread === null ? '—' : `${Math.round(spread)} pp`}${needsGranular ? `, granular calibrat n=${g.n}` : ''}` };
  }
  const bits = [];
  if (needsGranular && !calibrated) bits.push(g ? 'granular necalibrat sau n<10' : 'fără granular');
  if (spread !== null && spread >= 10) bits.push(`dezacord ${Math.round(spread)} pp`);
  if (verdict !== 'confirmed') bits.push('fără vot orb');
  if (prob !== null && prob < 0.8) bits.push('șansă sub 80%');
  return { level: 'medie', why: bits.length ? bits.join('; ') : 'surse în acord, fără confirmare completă' };
}

/**
 * @param {object} a
 * @param {object[]} a.legs        `slipOptions().legs` (slug, selection, prob, odds, status, …)
 * @param {object}   a.rows        slug → rânduri din matrice (`marketsBody(record).rows`)
 * @param {object}   [a.details]   `detail.json.matches`
 * @param {object}   [a.externals] `scores24.json.matches`
 * @param {object[]} [a.decisions] `report.decisions`
 * @param {object[]} [a.eligible]  `composeShortlist().eligible` (council_support, council_prob, model_probs)
 * @param {object[]} [a.excluded]  `composeShortlist().excluded` (motivul pentru care nu a ajuns la vot)
 * @param {object[]} [a.shortlist] `composeShortlist().shortlist` + rezerve
 */
export function legCards({ legs, rows = {}, details = {}, externals = {}, decisions = [], eligible = [], excluded = [], shortlist = [] }) {
  const dec = new Map(decisions.map((d) => [`${d.slug}|${d.selection}`, d]));
  const elig = new Map(eligible.map((p) => [`${p.slug}|${p.selection}`, p]));
  const onList = new Set(shortlist.map((p) => `${p.slug}|${p.selection}`));
  return legs.map((l) => {
    const key = `${l.slug}|${l.selection}`;
    const row = (rows[l.slug] ?? []).find((x) => x.selection === l.selection) ?? null;
    const d = dec.get(key) ?? null;
    const panel = d ? { votes: (d.ballots ?? []).map((b) => ({ prob: b.prob })), final_prob: d.final_prob, verdict: d.verdict } : null;
    const { reasons, cautions } = pickReasons({ selection: l.selection, detail: details[l.slug] ?? null, pick: elig.get(key) ?? null, panel, external: externals[l.slug] ?? null, max: 6 });
    const conf = confidence({ row, verdict: d?.verdict ?? null, cautions, prob: l.prob });
    let notVoted = null;
    if (!d) {
      const ex = excluded.filter((e) => e.slug === l.slug && e.selection === l.selection).map((e) => e.reason);
      notVoted = ex.length ? ex.join('; ') : (onList.has(key) ? 'pe lista scurtă, în așteptarea votului' : 'în afara listei scurte');
    }
    const rejection = d && d.verdict !== 'confirmed' ? `${d.reason} (șansă ${pct(d.final_prob)}%, cotă ${l.odds}${l.odds_estimated ? ' est.' : ''}, prag ${pct(1 / l.odds)}%)` : null;
    return {
      slug: l.slug, selection: l.selection, prob: l.prob, odds: l.odds, odds_estimated: l.odds_estimated,
      threshold: 1 / l.odds, status: l.status,
      source_probs: sourceProbs(row), prob_eval: row?.prob_eval ?? null, granular: row && !GRANULAR_FAMILIES.has(row.family) ? 'nu se aplică (rezultat)' : granularText(row),
      confidence: conf, reasons, cautions,
      not_voted_reason: notVoted, rejection_reason: rejection,
    };
  });
}

const cell = (s) => String(s ?? '—').replace(/\|/g, '/').replace(/\s+/g, ' ').trim() || '—';

/** Tabelul „fișa pariurilor”: un rând pe pariu, cu șansa pe surse, granular, încredere, motive pro / contra și de ce nu e la vot / de ce a fost respins. */
export function legCardsMarkdown(cards, index) {
  const head = '| Ora (RO) | Meci | Pick | Șansă | Pe surse | Granular | Încredere | Pro (din date) | Contra (din date) | Vot / motiv |\n|---|---|---|---|---|---|---|---|---|---|';
  const kick = (s) => Date.parse(index.get(s)?.kickoff ?? '') || Infinity;
  const body = cards.slice().sort((a, b) => kick(a.slug) - kick(b.slug) || b.prob - a.prob).map((c) => {
    const m = index.get(c.slug);
    const name = m?.home && m?.away ? `${m.home} – ${m.away}` : c.slug;
    const vote = c.rejection_reason ? `respins: ${c.rejection_reason}` : (c.not_voted_reason ? `fără vot orb: ${c.not_voted_reason}` : c.status);
    return `| ${cell(kickoffRo(m?.kickoff))} | ${cell(name)} | ${cell(c.selection)} | ${pct(c.prob)}% | ${cell(c.source_probs)} | ${cell(c.granular)} | **${c.confidence.level}** (${cell(c.confidence.why)}) | ${cell(c.reasons.slice(0, 4).join('; '))} | ${cell(c.cautions.slice(0, 4).join('; '))} | ${cell(vote)} |`;
  });
  return `${head}\n${body.join('\n')}`;
}

export default { sourceProbs, granularText, confidence, legCards, legCardsMarkdown };
