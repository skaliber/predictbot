/**
 * Lista scurtă și biletele din fluxul /speckit-bets: determinist, din datele
 * rulării, cu aceleași filtre pe care le impune serverul (contract 1.0.2).
 */
import { mergeCouncil, councilPicks, shortlistCouncil, withOdds } from './council.js';
import { buildSafeBuilders } from './reviewPanel.js';
import { sideOfSelection } from './marketSelector.js';
import { rotationOf } from './externalCheck.js';
import { marketStatus, marketOf, loadAllowlist } from './marketValidation.js';
import { pickReasons } from './pickReasons.js';
import { goalsContext, tightestLines } from './goalsContext.js';
import { subqCautions } from './subq.js';
import { tiersForMatches, tierExtras } from './dataTier.js';

export const isGoals = (s) => /^(Home |Away )?(Over|Under) |^BTTS /.test(String(s));
// Contract 1.0.3 §1: piețele care nu sunt validate orice ar spune clientul.
const NEVER_PROMOTED = /^(AH |DNB |Home |Away |Corners |Cards )/;
export const isUnvalidated = (selection, allowlist = loadAllowlist()) => NEVER_PROMOTED.test(selection)
  || ['ah', 'dnb', 'team_total', 'corners', 'cards'].includes(marketOf(selection))
  || marketStatus(selection, { allowlist }).status === 'unvalidated';

export const rotated = (selection, external) => {
  const side = sideOfSelection(selection);
  return Boolean(side && rotationOf(external, side)?.heavy);
};

/**
 * @param rounds  pozițiile din runda 2: [{ member, slug, picks }]
 * @param rows    slug → rândurile evaluării `markets` trimise serverului
 * @param steps   slug → starea pașilor pe server (`status.matches[].steps`)
 * @param detail  fișa `detail.json` (`{matches}`) sau `{matches}` direct: din ea se derivă clasa de date; fără ea ordinea e doar pe șansă (FR-004)
 */
export function composeShortlist({ rounds, candidates, rows, externals, steps, active, allowlist = loadAllowlist(), detail = null, tierConfig }) {
  const byMember = new Map();
  for (const r of rounds) {
    if (!byMember.has(r.member)) byMember.set(r.member, { member: r.member, picks: [] });
    byMember.get(r.member).picks.push(...r.picks.map((p) => ({ ...p, slug: r.slug })));
  }
  const models = Object.fromEntries(candidates.filter((c) => c.selector_input).map((c) => [c.slug, c.selector_input]));
  const bySlug = new Map(candidates.map((c) => [c.slug, c]));
  const removed = [];
  const picks = [];
  for (const p of councilPicks(mergeCouncil([...byMember.values()]), { models })) {
    const c = bySlug.get(p.slug);
    const ext = externals[p.slug];
    const row = (rows[p.slug] ?? []).find((r) => r.selection === p.selection);
    const why = !active.includes(p.slug) ? 'meciul nu mai e în joc'
      : rotated(p.selection, ext) ? 'rotație masivă pe partea selecției'
        : c?.excluded && c.pick?.selection === p.selection ? 'pick exclus de motor'
          : ![steps[p.slug]?.scores24, steps[p.slug]?.fotmob].includes('ok') ? 'nici scores24, nici FotMob nu sunt „ok” pe server' : null;
    if (why) removed.push({ slug: p.slug, selection: p.selection, reason: why });
    // Serverul plafonează și la sursele `model` / `own` din evaluarea `markets` (contract, D18).
    else picks.push({ ...p, prob: Math.min(p.prob, ...['model', 'own'].map((k) => row?.prob_by_source?.[k]).filter(Number.isFinite)), odds: row?.odds > 1 ? row.odds : 0, odds_source: row?.odds > 1 ? row.odds_source ?? null : null, unvalidated: isUnvalidated(p.selection, allowlist) });
  }
  const tiers = detail ? tiersForMatches(detail.matches ?? detail, tierConfig,
    Object.fromEntries(Object.keys(rows).map((slug) => [slug, tierExtras({ rows: rows[slug] ?? [], steps: steps[slug] ?? {}, external: externals[slug] ?? null })]))) : null;
  const sl = shortlistCouncil(picks, tiers ? { tiers } : {});
  return { shortlist: sl.shortlist, reserves: sl.reserves, excluded: [...removed, ...sl.excluded], eligible: sl.eligible };
}

const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;

/** Biletele din decizia serverului: valoare (1 leg), apoi buildere cu ținta de cotă. */
/** Cautions din contextul pe goluri: ce contrazice linia, și când linia e extremă, cea mai strânsă linie susținută. */
function goalsCautions(gc, detail) {
  if (!gc) return [];
  const out = [];
  if (gc.verdict === 'contradicts' || gc.verdict === 'mixed') out.push(`context goluri ${gc.verdict}: ${gc.against.slice(0, 3).join('; ')}`);
  if (gc.verdict === 'thin') out.push('context goluri: sub 3 surse (formă pe teren, frecvența liniei, H2H, ligă), neverificat');
  if (gc.extreme) {
    const t = tightestLines(detail)[gc.over ? 'over' : 'under'];
    out.push(`linie extremă (${gc.over ? 'Peste' : 'Sub'} ${gc.line}): trece aproape oricând, cota e mică; cea mai strânsă linie susținută de context: ${t ? `${t.selection} (min ${t.min_pct}% pe ${t.sources} surse)` : 'niciuna'}`);
  }
  return out;
}

export function composeSlips({ report, details, externals, subq = {} }) {
  const short = new Map(report.shortlist.map((r) => [`${r.slug}|${r.selection}`, r]));
  const legs = [];
  for (const d of report.decisions) {
    const s = short.get(`${d.slug}|${d.selection}`);
    const detail = details[d.slug];
    const ext = externals[d.slug] ?? null;
    if (!s || d.verdict === 'rejected' || rotated(d.selection, ext)) continue;
    if (isGoals(d.selection) && !['predictcamp', 'scores24'].includes(detail?.granular_source)) continue;
    const panel = { votes: d.ballots, final_prob: d.final_prob, verdict: d.verdict };
    // Cota e informativă: fără cotă reală, una estimată 1/prob din șansa finală, marcată pe leg.
    const o = withOdds(s.odds_estimated ? { prob: d.final_prob } : { ...s, prob: d.final_prob });
    const gc = isGoals(d.selection) ? goalsContext(d.selection, detail) : null;
    // Schema `slips` primește max. 10 motive pe leg: contextul pe goluri are locul lui, altfel ar fi al 11-lea și ar pica tot pachetul.
    const why = pickReasons({ selection: d.selection, detail, pick: s, panel, external: ext, max: gc?.verdict === 'supports' ? 9 : 10 });
    const reasons = [...why.reasons, ...(gc?.verdict === 'supports' ? [`context goluri: ${gc.sources.length} surse susțin ${d.selection} (${gc.sources.map((x) => `${x.name} ${x.pct}%`).join(', ')})`] : [])];
    const cautions = [...why.cautions, ...subqCautions(subq[d.slug], d.selection, d.final_prob), ...goalsCautions(gc, detail)];
    legs.push({ slug: d.slug, selection: d.selection, odds: o.odds, odds_estimated: o.odds_estimated, prob: d.final_prob, verdict: d.verdict,
      unvalidated: s.unvalidated, majority: d.ballots.filter((b) => b.prob >= 0.8).length >= 2,
      reasons: reasons.length ? reasons : [`decizia panelului: ${d.verdict}, ${Math.round(d.final_prob * 100)}%`], cautions: o.odds_estimated ? [...cautions, `cotă estimată ${o.odds} (1/șansă), informativă`] : cautions });
  }
  const leg = ({ slug, selection, odds, prob, reasons, cautions }) => ({ slug, selection, odds, prob, reasons, cautions });
  const slip = (kind, ls) => ({ kind, total_odds: round(ls.reduce((o, l) => o * l.odds, 1), 2), prob: round(ls.reduce((p, l) => p * l.prob, 1), 4), stake: null, legs: ls.map(leg) });
  const value = legs.filter((l) => l.verdict === 'confirmed' && !l.odds_estimated && !l.unvalidated && l.prob * l.odds - 1 > 0).map((l) => slip('value', [l]));
  // FR-021 (spec 005): se publică doar biletele cu TOATE legurile confirmate la vot. Un leg respins la vot (pe cota lui)
  // nu mai intră într-un builder publicat; biletul care l-ar fi avut rămâne în `unvoted`, cu motivul, și nu pleacă la server.
  const passes = (l) => l.prob >= 0.8 && l.majority;
  const safeConfirmed = legs.filter((l) => l.verdict === 'confirmed' && passes(l));
  const safeAll = legs.filter((l) => ['confirmed', 'half_stake', 'dropped'].includes(l.verdict) && passes(l));
  // Cerința din 13 dec 2026: min. 3 leguri pe piețe diferite, cota totală ~1.5–1.6.
  const opts = { targetOdds: [1.5, 1.6], minLegsPerBuilder: 3, legsPerBuilder: 3, maxBuilders: 2 };
  const buildFrom = (safe) => {
    const strict = buildSafeBuilders(safe, { ...opts, distinctMarkets: true });
    return (strict.builders.length ? strict : buildSafeBuilders(safe, opts)).builders
      // Ca în reviewPanel: același leg poate fi și la valoare, dar expunerea dublă se spune pe bilet.
      .map((b) => slip('builder', b.legs.map((x) => {
        const found = safe.find((y) => y.slug === x.slug && y.selection === x.selection);
        // Cota în afara țintei se spune pe bilet, nu doar în motorul de buildere.
        const l = b.target_note ? { ...found, cautions: [...found.cautions, b.target_note] } : found;
        return value.some((v) => v.legs[0].slug === l.slug) ? { ...l, cautions: [...l.cautions, 'același meci e și în biletul de valoare: expunerea se adună'] } : l;
      })));
  };
  const builders = buildFrom(safeConfirmed);
  const verdictOf = (l) => legs.find((x) => x.slug === l.slug && x.selection === l.selection);
  const unvoted = buildFrom(safeAll)
    .filter((b) => !builders.some((p) => p.legs.every((l, i) => l.slug === b.legs[i]?.slug && l.selection === b.legs[i]?.selection) && p.legs.length === b.legs.length))
    .map((b) => {
      const bad = b.legs.map((l) => ({ l, v: verdictOf(l) })).filter((x) => x.v?.verdict !== 'confirmed');
      return { ...b, reason: `nepublicabil: ${bad.map((x) => `${x.l.selection} (${x.v?.verdict}, ${Math.round((x.v?.prob ?? 0) * 100)}%, cotă ${x.l.odds}, prag ${Math.round(100 / x.l.odds)}%)`).join('; ')} nu e confirmat la vot` };
    });
  const note = unvoted.length ? `${unvoted.length} bilet(e) cu leguri neconfirmate nu se publică (FR-021): rămân în tabele, „fără vot orb”` : null;
  return { slips: [...value, ...builders], unvoted, note };
}
