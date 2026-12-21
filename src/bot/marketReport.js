/**
 * Prezentarea selectorului multi-piață (src/bot/marketSelector.js): un rând
 * pe meci (sigur / valoare / umbră / nimic, cu motiv) și, sub el, motivul pe
 * fiecare familie de piață. Fără calcule aici — doar formatare.
 */
import { kickoffRo, leagueLabel, slugName } from '../lib/matchInfo.js';

const pct = (x) => (Number.isFinite(x) ? `${Math.round(x * 100)}%` : '—');
const cell = (x) => String(x ?? '—').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const odd = (e) => (e?.odds > 1 ? `@${e.odds} (${e.odds_source})` : 'fără cotă');

export function marketSelectionMarkdown(ms, { families = true } = {}) {
  const rows = ms?.matches ?? [];
  const L = [`## Selector multi-piață — ${rows.length} meciuri`, ''];
  L.push('| Ora (RO) | Liga | Meci | Sigur (≥80%) | Valoare (cotă reală, EV>0) | Umbră (piață nevalidată) |', '|---|---|---|---|---|---|');
  // Cronologic: utilizatorul pune biletele în ordinea meciurilor.
  const t = (r) => Date.parse(r.match?.kickoff ?? '') || Infinity;
  for (const r of [...rows].sort((a, b) => t(a) - t(b))) {
    const name = r.match?.home && r.match?.away ? `${r.match.home} – ${r.match.away}` : slugName(r.slug);
    const one = (x) => `**${x.selection}** ${pct(x.prob)} ${odd(x)}${x.market_status === 'unvalidated' ? ' ⚠️ nevalidat' : ''}`;
    const safe = [r.safe, r.safe_result].filter(Boolean).map(one).join(' + ') || '—';
    const val = r.value ? `**${r.value.selection}** ${odd(r.value)} EV +${r.value.ev_pct}%` : '—';
    const sh = r.value_unvalidated ? `${r.value_unvalidated.selection} ${odd(r.value_unvalidated)} EV +${r.value_unvalidated.ev_pct}%` : '—';
    // Fără sigur: doar motivul lui (prima parte a rezumatului), nu tot rezumatul repetat.
    const safeCell = r.safe || r.safe_result ? safe : r.error ? `eroare: ${r.error}` : String(r.summary ?? '—').split(' · ')[0];
    L.push(`| ${cell(kickoffRo(r.match?.kickoff))} | ${cell(leagueLabel(r.match?.league, { slug: r.slug }))} | ${cell(name)} | ${cell(safeCell)} | ${cell(val)} | ${cell(sh)} |`);
  }
  const picks = ms?.picks ?? [];
  L.push('', `**picks-<data>.json:** ${picks.length} intrări (${picks.filter((p) => p.role.includes('safe')).length} sigure, ${picks.filter((p) => p.role.includes('value') && !p.unvalidated).length} valoare, ${picks.filter((p) => p.unvalidated && p.role.includes('value')).length} umbră). Trec toate prin panel (Pasul 3d).`);
  const sm = [...rows].filter((r) => r.same_match?.length).sort((a, b) => t(a) - t(b));
  if (sm.length) {
    L.push('', '**Același meci: rezultat + goluri** (șansa din matrice, minimul motor / propriu; fără cotă în surse — citește-o la casă, merită doar peste cota minimă):', '',
      '| Ora (RO) | Liga | Meci | Combinație | Șansă | Doar rezultatul | Cost | Cota minimă |', '|---|---|---|---|---|---|---|---|');
    for (const r of sm) {
      const c = r.same_match[0];
      const name = r.match?.home && r.match?.away ? `${r.match.home} – ${r.match.away}` : slugName(r.slug);
      L.push(`| ${cell(kickoffRo(r.match?.kickoff))} | ${cell(leagueLabel(r.match?.league, { slug: r.slug }))} | ${cell(name)} | ${cell(c.selection)} | ${pct(c.prob)} | ${cell(c.result)} ${pct(c.result_prob)} | −${c.cost_pp}pp | ${c.break_even_odds} |`);
    }
  }
  if (families) {
    L.push('', '<details><summary>Motivul pe fiecare piață</summary>', '');
    for (const r of rows) {
      if (!r.decisions?.length) continue;
      L.push(`**${cell(r.match?.home && r.match?.away ? `${r.match.home} – ${r.match.away}` : slugName(r.slug))}**`);
      for (const d of r.decisions) L.push(`- ${cell(d.family)}: ${d.decision} — ${cell(d.reason)}`);
      L.push('');
    }
    L.push('</details>');
  }
  return L.join('\n');
}

export default { marketSelectionMarkdown };
