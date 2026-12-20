/**
 * FootyStats în sitele de decizie (spec 004, R11–R13). Doar prudență, ca scores24: sursele coboară
 * probabilitatea sau pun o notă, niciodată nu promovează și nu exclud (sursa nu e măsurată pe istoric).
 *
 *  - `footystats_xg`          Poisson din xG pre-meci VERIFICAT (snapshot cu oră dinainte de start);
 *  - `footystats_potentials`  procentele FootyStats pe Peste/Sub/BTTS (modelul lor, nu o piață).
 * Ambele intră în minimul surselor, dar nu numără la „≥ 2 surse care confirmă".
 */
import { flag } from './screening.js';
import { xgProbFor, potentialProbFor } from './footystats.js';

export const FS_CHECK = Object.freeze({
  gapPp: 15,        // la fel ca SELECTOR.gapPp / MATRIX.spreadPp: dezacord ≥ 15 pp = downgrade
  notePp: 8,        // 8–15 pp = notă
  shortRestDays: 3.5,
});

const r1 = (x) => Math.round(x * 10) / 10;

/** Probabilitățile FootyStats pe o selecție: `{ footystats_xg, footystats_potentials }` (fracții; absent = n-are piața). */
export function fsProbs(selection, fs) {
  const out = {};
  const x = xgProbFor(fs, selection);
  if (x !== null) out.footystats_xg = Math.round(x * 1000) / 1000;
  const p = potentialProbFor(fs, selection);
  if (p !== null) out.footystats_potentials = Math.round(p * 1000) / 1000;
  return out;
}

const sideOf = (sel) => {
  if (['1', '1X', 'DNB 1'].includes(sel) || /^AH 1 /.test(sel) || /^Home /.test(sel)) return 'home';
  if (['2', 'X2', 'DNB 2'].includes(sel) || /^AH 2 /.test(sel) || /^Away /.test(sel)) return 'away';
  return null;
};

/**
 * Flag-urile FootyStats ale unei selecții.
 * @param {string} selection
 * @param {number|null} baseProb  cea mai prudentă probabilitate a celorlalte surse (fracție)
 * @param {object|null} fs        blocul `footystats` al fișei
 * @returns {object[]} flag-uri `note` | `downgrade`
 */
export function footystatsFlags(selection, baseProb, fs) {
  const flags = [];
  if (!fs || fs.available === false) return flags;
  const probs = fsProbs(selection, fs);
  if (Number.isFinite(baseProb)) {
    for (const [src, label] of [['footystats_xg', 'xG pre-meci'], ['footystats_potentials', 'potențialul FootyStats']]) {
      const p = probs[src];
      if (p === undefined) continue;
      const gap = (baseProb - p) * 100;
      const code = src === 'footystats_xg' ? 'FOOTYSTATS_XG_DISAGREES' : 'FOOTYSTATS_POTENTIAL_DISAGREES';
      if (gap >= FS_CHECK.gapPp) flags.push(flag(code, 'downgrade', `${label} dă „${selection}" ${r1(p * 100)}% față de ${r1(baseProb * 100)}% la celelalte surse (−${Math.round(gap)} pp).`, { source: src, prob: p, gap_pp: r1(gap) }));
      else if (gap >= FS_CHECK.notePp) flags.push(flag(code, 'note', `${label} dă „${selection}" ${r1(p * 100)}% față de ${r1(baseProb * 100)}% la celelalte surse (−${Math.round(gap)} pp).`, { source: src, prob: p, gap_pp: r1(gap) }));
    }
  }
  // Lotul estimat al echipei din piața de rezultat (sau al ambelor, pe goluri): pauză scurtă, roșu, altă competiție.
  const side = sideOf(selection);
  const sides = side ? [side] : ['home', 'away'];
  for (const s of sides) {
    const l = fs.estimated_lineup?.[s];
    if (!l) continue;
    const why = [];
    if (Number.isFinite(l.rest_days) && l.rest_days < FS_CHECK.shortRestDays) why.push(`pauză ${l.rest_days} zile`);
    if (l.red_cards?.length) why.push(`roșu în meciul precedent (${l.red_cards.join(', ')})`);
    if (l.from_match && l.from_match.same_competition === false) why.push(`ultimul meci în ${l.from_match.competition}`);
    if (why.length) flags.push(flag('FOOTYSTATS_LINEUP_ESTIMATE', 'note', `${s === 'home' ? 'Gazda' : 'Oaspetele'}: lot estimat din ${l.from_match?.slug ?? 'meciul precedent'} (${why.join('; ')}) — echipa oficială poate diferi.`, { side: s, estimated: true }));
  }
  return flags;
}

/** Motive și avertismente pentru `pickReasons` (fără LLM, doar cifre din bloc). */
export function footystatsReasons(selection, fs, baseProb = null) {
  const reasons = [];
  const cautions = [];
  if (!fs || fs.available === false) return { reasons, cautions };
  const x = fs.prematch?.xg;
  const probs = fsProbs(selection, fs);
  const flags = footystatsFlags(selection, baseProb, fs);
  // O cifră e motiv „pro" doar dacă nu e sub ce spun celelalte surse; sub ele merge la avertismente (flag-urile).
  const supports = (v) => (baseProb !== null && baseProb !== undefined ? v >= baseProb - 0.05 : v >= 0.5);
  if (x?.verified) {
    const line = `xG pre-meci ${x.home} – ${x.away} (FootyStats, ${x.at?.slice(0, 10) ?? 'snapshot'})`;
    if (probs.footystats_xg === undefined) reasons.push(`footystats: ${line}`);
    else if (supports(probs.footystats_xg)) reasons.push(`footystats: ${line}: din xG, „${selection}" are ${r1(probs.footystats_xg * 100)}%`);
  }
  // Forma și PPG: pro doar pe partea pe care o susțin (selecția de rezultat pe gazdă / oaspete).
  const sel = String(selection).trim();
  const homeSide = /^(1|1X)$/.test(sel), awaySide = /^(2|X2)$/.test(sel);
  const w = (side) => (fs.form?.[side] ?? []).find((r) => r.window === 5) ?? (fs.form?.[side] ?? [])[0];
  const fh = w('home'), fa = w('away');
  if ((homeSide || awaySide) && fh && fa && Number.isFinite(fh.venue?.ppg) && Number.isFinite(fa.venue?.ppg)
    && (homeSide ? fh.venue.ppg > fa.venue.ppg : fa.venue.ppg > fh.venue.ppg)) {
    reasons.push(`footystats: formă ultimele ${fh.window}: PPG ${fh.venue.ppg} acasă (gazda) vs ${fa.venue.ppg} în deplasare (oaspetele)`);
  }
  const p = fs.prematch?.ppg;
  if ((homeSide || awaySide) && fs.prematch?.ppg_verified && p && Number.isFinite(p.home) && Number.isFinite(p.away)
    && (homeSide ? p.home > p.away : p.away > p.home)) {
    reasons.push(`footystats: PPG pre-meci ${p.home} (gazdă) – ${p.away} (oaspete)`);
  }
  if (probs.footystats_potentials !== undefined && supports(probs.footystats_potentials)) reasons.push(`footystats: potențial „${selection}" ${r1(probs.footystats_potentials * 100)}%`);
  // Lotul estimat nu e echipa oficială: mereu avertisment, nu argument.
  const flagged = new Set(flags.filter((f) => f.code === 'FOOTYSTATS_LINEUP_ESTIMATE').map((f) => f.meta?.side));
  for (const s of ['home', 'away']) {
    const l = fs.estimated_lineup?.[s];
    if (l?.starters?.length && !flagged.has(s)) cautions.push(`footystats: lot estimat ${s === 'home' ? 'gazdă' : 'oaspete'} (XI-ul din ${l.from_match?.date?.slice(0, 10) ?? 'ultimul meci'}${l.rest_days != null ? `, pauză ${l.rest_days} zile` : ''}) — nu e echipa oficială.`);
  }
  for (const f of flags) cautions.push(`footystats: ${f.message}`);
  return { reasons, cautions };
}

export default { FS_CHECK, fsProbs, footystatsFlags, footystatsReasons };
