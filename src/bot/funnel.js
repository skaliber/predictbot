/**
 * Pâlnia zilei (spec 005, FR-009, data-model „Funnel"): de la piețele evaluate la biletele publicate,
 * cu invariantul `council_passed = confirmed + rejected_at_vote + failed_validation + no_blind_vote`.
 * Funcții pure, fără rețea; intrarea e forma fixture-ului `tests/fixtures/run-26-funnel.json`.
 */
const VERDICTS = new Set(['confirmed', 'half_stake', 'dropped']); // half_stake = confirmat cu miză redusă

/** Raportul live ⇒ forma fixture-ului. `list` = rezultatul `shortlistCouncil`. */
export function funnelInputFromRun({ rep = {}, list = {}, decisions = rep.decisions ?? [], slips = rep.slips ?? [] } = {}) {
  return {
    evaluated: rep.evaluated ?? null,
    candidates: rep.candidates && !Array.isArray(rep.candidates) ? { ...rep.candidates } : null,
    council_passed: list.eligible ?? [],
    shortlist_main: list.shortlist ?? [],
    shortlist_reserve: list.reserves ?? [],
    excluded: list.excluded ?? [],
    decisions,
    slips,
  };
}

/** @throws {Error} când suma nu iese (nu trunchiază). */
export function funnel(input) {
  const decisions = input.decisions ?? [];
  for (const d of decisions) if (!VERDICTS.has(d.verdict)) throw new Error(`pâlnie: verdict necunoscut „${d.verdict}” pe ${d.slug}`);
  const main = (input.shortlist_main ?? []).length;
  const reserve = (input.shortlist_reserve ?? []).length;
  const passed = (input.council_passed ?? []).length;
  const confirmed = decisions.filter((d) => d.verdict === 'confirmed' || d.verdict === 'half_stake').length;
  const rejected = decisions.filter((d) => d.verdict === 'dropped').length;
  const failed = main + reserve - decisions.length;
  const noVote = passed - (main + reserve);
  const out = {
    evaluated: input.evaluated ?? null, candidates: input.candidates ?? null, council_passed: passed,
    shortlist_main: main, shortlist_reserve: reserve, validated: decisions.length,
    confirmed, rejected_at_vote: rejected, failed_validation: failed, no_blind_vote: noVote,
    published_slips: (input.slips ?? []).length,
  };
  if (failed < 0 || noVote < 0 || passed !== confirmed + rejected + failed + noVote) {
    throw new Error(`pâlnie: suma nu iese (${passed} ≠ ${confirmed} + ${rejected} + ${failed} + ${noVote}); verifică decisions / lista scurtă`);
  }
  return out;
}

export function funnelMarkdown(f) {
  const L = ['| Etapă | Număr |', '|---|---|'];
  if (f.evaluated !== null) L.push(`| Piețe evaluate | ${f.evaluated} |`);
  if (f.candidates) L.push(`| Candidați (siguri / valoare / fără cotă) | ${f.candidates.sigur} / ${f.candidates.valoare} / ${f.candidates.fara_cota} |`);
  L.push(
    `| Trecute de consiliu (3/3, șansă ≥ 78%) | ${f.council_passed} |`,
    `| Pe lista scurtă (principale + rezerve) | ${f.shortlist_main} + ${f.shortlist_reserve} |`,
    `| Validate | ${f.validated} |`,
    `| Confirmate la vot | ${f.confirmed} |`,
    `| Respinse la vot | ${f.rejected_at_vote} |`,
    `| Picate la validare | ${f.failed_validation} |`,
    `| Fără vot orb (în afara listei) | ${f.no_blind_vote} |`,
    `| Bilete publicate | ${f.published_slips} |`,
  );
  return `${L.join('\n')}\n\n**${f.council_passed} = ${f.confirmed} + ${f.rejected_at_vote} + ${f.failed_validation} + ${f.no_blind_vote}** (trecute de consiliu = confirmate + respinse la vot + picate la validare + fără vot orb)\n`;
}
