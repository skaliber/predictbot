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
import { kickoffRo, leagueLabel } from '../lib/matchInfo.js';
import { coverageGaps, REQUIRED_SOURCES } from './reviewPanel.js';

/** Procent cu o zecimală doar când nu e întreg, virgulă românească: 0,905 ⇒ „90,5”. */
export const pctRo = (x) => (x === null || x === undefined || Number.isNaN(Number(x)) ? null : String(Number((Number(x) * 100).toFixed(1))).replace('.', ','));
const pct = (x) => (x === null || x === undefined || Number.isNaN(Number(x)) ? null : Math.round(Number(x) * 100));
const GRANULAR_FAMILIES = new Set(['goals', 'btts', 'team_goals', 'halves', 'corners', 'cards']);
const SRC = {
  own: 'propriu', model: 'motor', pc_mc: 'Monte Carlo', pc_totals: 'PC totaluri', granular: 'granular', bet365: 'Bet365',
  footystats_xg: 'FS xG', footystats_potentials: 'FS potențiale', batch_simulations: 'simulări PC', own_lambda: 'Poisson din λ', market: 'piață', market_lab: 'Lab ancorat', playerelo: 'PlayerElo',
};

/** Probabilitățile pe surse, ca text: „motor 93% · propriu 89% · granular 80%”. */
export function sourceProbs(row) {
  const probs = row?.probs ?? row?.prob_by_source ?? {};
  const parts = Object.entries(probs).filter(([, v]) => Number.isFinite(Number(v))).sort((a, b) => a[1] - b[1])
    .map(([k, v]) => `${SRC[k] ?? k} ${pct(v)}%`);
  return parts.join(' · ');
}

/** Rolul fiecărei surse din rând (R9): `lower_only` doar coboară, `info` doar se afișează; restul confirmă (`confirms`). */
const LOWER_ONLY = new Set(['footystats_xg', 'footystats_potentials', 'batch_simulations', 'own_lambda']);
export function sourceRoles(row) {
  const probs = row?.probs ?? row?.prob_by_source ?? {};
  // Lab ancorat conține cota: lângă o sursă de piață doar coboară (ca în matrice).
  const hasMarket = ['market', 'market_s24', 'bet365'].some((k) => Number.isFinite(probs[k]));
  return Object.fromEntries(Object.keys(probs).map((k) => [k, k === 'market_lab' ? (hasMarket ? 'lower_only' : 'confirms') : LOWER_ONLY.has(k) ? 'lower_only' : k === 'granular_raw' ? 'confirms_only_with_another' : 'confirms']));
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
  if (verdict && verdict !== 'confirmed' && verdict !== 'half_stake') { low = true; why.push(`vot orb: ${verdict}`); }
  if (spread !== null && spread >= 20) { low = true; why.push(`surse în dezacord cu ${Math.round(spread)} pp`); }
  if (n < 2) { low = true; why.push(`doar ${n} sursă`); }
  if (needsGranular && !g) { low = true; why.push('fără granular'); }
  if (rotation) { low = true; why.push('risc de rotație'); }
  if (low) return { level: 'scăzută', why: why.join('; ') };
  if ((verdict === 'confirmed' || verdict === 'half_stake') && (spread === null || spread < 10) && (calibrated || !needsGranular) && n >= 3) {
    return { level: 'ridicată', why: `vot orb confirmat, ${n} surse, dezacord ${spread === null ? '—' : `${Math.round(spread)} pp`}${needsGranular ? `, granular calibrat n=${g.n}` : ''}` };
  }
  const bits = [];
  if (needsGranular && !calibrated) bits.push(g ? 'granular necalibrat sau n<10' : 'fără granular');
  if (spread !== null && spread >= 10) bits.push(`dezacord ${Math.round(spread)} pp`);
  if (verdict !== 'confirmed' && verdict !== 'half_stake') bits.push('fără vot orb');
  if (prob !== null && prob < 0.8) bits.push('șansă sub 80%');
  return { level: 'medie', why: bits.length ? bits.join('; ') : 'surse în acord, fără confirmare completă' };
}

/**
 * `history` al unui meci ⇒ `{ sources_checked }` pentru fișa pariului. Forma din contract (1.0.5 §7):
 * `validations: [{ version, records: [{ validator, attempt, sources_checked, data_checks }] }]`.
 * Se ia ultima versiune cu records; din ea validatorul cu cele mai puține surse acoperite (el decide „validat”).
 * Acceptă și forma plată `{ validator, sources_checked }` direct în `validations[]`. Fără așa ceva ⇒ null.
 */
export function validationFromHistory(h) {
  const groups = (h?.validations ?? []).filter(Boolean);
  const versioned = groups.filter((g) => Array.isArray(g.records));
  const latest = versioned.length ? versioned.reduce((a, b) => ((b.version ?? 0) >= (a.version ?? 0) ? b : a)) : null;
  const records = [...(latest?.records ?? []), ...groups.filter((g) => !Array.isArray(g.records))].filter((v) => Array.isArray(v?.sources_checked));
  if (!records.length) return null;
  const worst = records.reduce((a, b) => (coverageGaps(b.sources_checked).length > coverageGaps(a.sources_checked).length ? b : a));
  return { sources_checked: worst.sources_checked, validator: worst.validator ?? null };
}

const THRESHOLD_NOTE = 'prag diferit: cotă reală vs fără cotă';
const keyOf = (p) => `${p.slug}|${p.selection}`;

/**
 * Motivul pentru care un pariu din pool nu e la vot, cu cifrele lui și ale celui reținut (FR-008).
 * `excluded[]` din server are doar eticheta regulii; cifrele vin din consiliu (`prob`) și din lista scurtă.
 * Nicio cauză nu se inventează: fără rând potrivit pe (slug, selection) ⇒ `{ cauză: 'necunoscută' }`.
 */
function whyNotVoted({ leg, councilProb, excluded, shortlist, onList }) {
  const rows = excluded.filter((e) => e.slug === leg.slug && e.selection === leg.selection);
  if (!rows.length) return onList ? { rule: 'pe_lista_scurta', text: 'pe lista scurtă, în așteptarea votului', retained: null } : { cauză: 'necunoscută' };
  const reason = rows.map((e) => e.reason).join('; ');
  const mine = Number.isFinite(councilProb) ? councilProb : leg.prob;
  const vs = (r) => `${reason}: ${pct(mine)}% față de ${pct(r.prob)}% (${r.selection})`;
  const keep = (r) => ({ slug: r.slug, selection: r.selection, prob: r.prob });
  let m;
  if (/deja pe listă/.test(reason)) {
    const r = shortlist.find((x) => x.selection === leg.selection && x.slug !== leg.slug);
    return r ? { rule: 'aceeasi_linie', text: vs(r), retained: keep(r) } : { rule: 'aceeasi_linie', text: reason, retained: null };
  }
  if (/un pick pe meci/.test(reason)) {
    const r = shortlist.find((x) => x.slug === leg.slug && x.selection !== leg.selection);
    return r ? { rule: 'un_pick_pe_meci', text: vs(r), retained: keep(r) } : { rule: 'un_pick_pe_meci', text: reason, retained: null };
  }
  if ((m = reason.match(/plafon pe tip „([^"”]+)["”]/))) {
    const same = shortlist.filter((x) => x.class === m[1]).sort((a, b) => a.prob - b.prob);
    return same.length ? { rule: 'plafon_tip', text: vs(same[0]), retained: keep(same[0]) } : { rule: 'plafon_tip', text: reason, retained: null };
  }
  if (/șansă \d+% < \d+%/.test(reason)) return { rule: 'sub_prag_sansa', text: reason, retained: null };
  if (/consiliu \d\/3/.test(reason)) return { rule: 'dezacord_consiliu', text: reason, retained: null };
  return { rule: 'altele', text: reason, retained: null };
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
 * @param {object[]} [a.shortlist] `composeShortlist().shortlist` + rezerve (cu `prob` din consiliu și `class`)
 * @param {Map|object} [a.tiers]   slug → `{ tier, missing[] }` (din `matchDataScore`) sau doar clasa
 * @param {object}   [a.validations] slug → `{ sources_checked[] }` de la server, pentru cifra de la validare
 */
export function legCards({ legs, rows = {}, details = {}, externals = {}, decisions = [], eligible = [], excluded = [], shortlist = [], tiers = null, validations = {} }) {
  const dec = new Map(decisions.map((d) => [keyOf(d), d]));
  const elig = new Map(eligible.map((p) => [keyOf(p), p]));
  const onList = new Set(shortlist.map(keyOf));
  const tierOf = (slug) => { const t = tiers instanceof Map ? tiers.get(slug) : tiers?.[slug]; return typeof t === 'string' ? { tier: t, missing: [] } : (t ?? null); };
  return legs.map((l) => {
    const key = keyOf(l);
    const row = (rows[l.slug] ?? []).find((x) => x.selection === l.selection) ?? null;
    const d = dec.get(key) ?? null;
    const panel = d ? { votes: (d.ballots ?? []).map((b) => ({ prob: b.prob })), final_prob: d.final_prob, verdict: d.verdict } : null;
    const { reasons, cautions } = pickReasons({ selection: l.selection, detail: details[l.slug] ?? null, pick: elig.get(key) ?? null, panel, external: externals[l.slug] ?? null, max: 6 });
    const conf = confidence({ row, verdict: d?.verdict ?? null, cautions, prob: l.prob });
    const realOdds = !l.odds_estimated && l.odds > 1;
    const threshold = realOdds ? 1 / l.odds : 0.5;
    const t = tierOf(l.slug);
    // Starea votului: cele 4 stări din data-model. Un pariu pe lista scurtă fără decizie, când alte pariuri au fost votate, a picat la validare.
    const voted = decisions.length > 0;
    const vote_state = d ? (d.verdict === 'confirmed' || d.verdict === 'half_stake' ? 'confirmat' : 'respins_la_vot') : (onList.has(key) && voted ? 'esuat_la_validare' : (onList.has(key) ? 'in_asteptarea_votului' : 'fara_vot_orb'));
    let why = null;
    let notVoted = null;
    if (!d) {
      if (vote_state === 'esuat_la_validare') {
        const checked = validations[l.slug]?.sources_checked;
        const gaps = checked ? coverageGaps(checked) : null;
        const text = gaps ? `validare: ${REQUIRED_SOURCES.length - gaps.length}/${REQUIRED_SOURCES.length} surse acoperite (lipsesc: ${gaps.join(', ')})` : 'nu a trecut de validare (fără cifre de la server)';
        why = { rule: 'validare', text, retained: null };
      } else why = whyNotVoted({ leg: l, councilProb: elig.get(key)?.prob, excluded, shortlist, onList: onList.has(key) });
      notVoted = why.text ?? (why['cauză'] ? `cauză ${why['cauză']}` : null);
    }
    const rejection = d && vote_state === 'respins_la_vot'
      ? `${d.reason} (${Number.isFinite(d.final_prob) ? `șansă ${pctRo(d.final_prob)}%` : 'șansă necunoscută'}, cotă ${l.odds}${l.odds_estimated ? ' est.' : ''}, prag ${pct(1 / l.odds)}%)`
      : (vote_state === 'esuat_la_validare' ? why.text : null);
    return {
      slug: l.slug, selection: l.selection, prob: l.prob, odds: l.odds, odds_estimated: l.odds_estimated,
      odds_label: `${l.odds}${l.odds_estimated ? ' est.' : ''}`,
      threshold, threshold_pct: pct(threshold), prob_pct: pct(l.prob), threshold_note: THRESHOLD_NOTE, status: l.status,
      data_tier: t?.tier ?? null, data_missing: (t?.missing ?? []).map((m) => m.source ?? m),
      vote_state, votes_supporting: d?.votes_supporting ?? null, why,
      source_probs: sourceProbs(row), source_role: sourceRoles(row), prob_eval: row?.prob_eval ?? null, granular: row && !GRANULAR_FAMILIES.has(row.family) ? 'nu se aplică (rezultat)' : granularText(row),
      confidence: conf, reasons, cautions,
      not_voted_reason: notVoted, rejection_reason: rejection,
    };
  });
}

const cell = (s) => String(s ?? '—').replace(/\|/g, '/').replace(/\s+/g, ' ').trim() || '—';

/**
 * Tabelul „fișa pariurilor”: un rând pe pariu, TOATE rândurile (fără plafon de afișare, FR-007).
 * Începe cu `Ora (RO) | Liga | Meci`; șansa și pragul 1/cotă apar împreună (FR-023), cu nota „prag diferit”
 * pe fiecare rând unde pragul vine din cotă estimată sau reală.
 */
export function legCardsMarkdown(cards, index) {
  const head = '| Ora (RO) | Liga | Meci | Pick | Clasă | Șansă (prag) | Cotă | Pe surse | Granular | Încredere | Pro (din date) | Contra (din date) | Stare vot / motiv |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|';
  const kick = (s) => Date.parse(index.get(s)?.kickoff ?? '') || Infinity;
  const STATE = { in_asteptarea_votului: 'în așteptarea votului', confirmat: 'confirmat', respins_la_vot: 'respins la vot', esuat_la_validare: 'picat la validare', fara_vot_orb: 'fără vot orb' };
  const body = cards.slice().sort((a, b) => kick(a.slug) - kick(b.slug) || b.prob - a.prob).map((c) => {
    const m = index.get(c.slug);
    const name = m?.home && m?.away ? `${m.home} – ${m.away}` : c.slug;
    const state = c.vote_state ? STATE[c.vote_state] : null;
    const why = c.rejection_reason ?? c.not_voted_reason;
    const vote = state ? `**${state}**${why ? `: ${why}` : ''}` : (why ? `${why}` : c.status);
    const odds = c.odds_label ?? `${c.odds}${c.odds_estimated ? ' est.' : ''}`;
    const prag = c.threshold_pct === undefined ? '' : ` (prag ${c.threshold_pct}%${c.odds_estimated ? ', fără cotă reală' : ''})`;
    return `| ${cell(kickoffRo(m?.kickoff))} | ${cell(leagueLabel(m?.league, { slug: c.slug }))} | ${cell(name)} | ${cell(c.selection)} | ${cell(c.data_tier)} | ${pct(c.prob)}%${prag} | ${cell(odds)} | ${cell(c.source_probs)} | ${cell(c.granular)} | **${c.confidence.level}** (${cell(c.confidence.why)}) | ${cell(c.reasons.slice(0, 4).join('; '))} | ${cell(c.cautions.slice(0, 4).join('; '))} | ${cell(vote)} |`;
  });
  return `${head}\n${body.join('\n')}\n\n_${THRESHOLD_NOTE}: cu cotă reală pragul e 1/cotă; fără cotă reală (estimată 1/șansă) pragul e 50%. Nota de încredere descrie, nu schimbă șansa._`;
}

export default { sourceProbs, granularText, confidence, legCards, legCardsMarkdown };
