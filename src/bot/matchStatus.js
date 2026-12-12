/**
 * Statusul meciului: un pick pe un meci care nu se mai joacă nu poate intra pe bilet.
 *
 * Slate-ul de dimineață se citește doar cu `status: TIMED`, dar între rularea
 * motorului și start statusul se poate schimba (12 dec 2026: 6 meciuri din
 * pick-uri au devenit CANCELLED, printre ele Corvinul – Botoșani, leg pe
 * Builder 2). Lista scurtă se recitește înainte să fie scrisă, iar
 * reverificarea de la start − 55 min o recitește din nou.
 *
 * Un meci CANCELLED pe PredictCamp nu se poate regla (`/stats` dă 422): chiar
 * dacă presa spune că s-a jucat (Corvinul 2–1, mutat la Arad), verdictul rămâne
 * „nerezolvat” după regula de reglare din statistica oficială.
 */

/** Statusurile la care meciul încă se joacă la ora anunțată. */
export const PLAYABLE_STATUSES = new Set(['TIMED', 'SCHEDULED']);
/** Statusurile la care meciul a început sau s-a terminat: nu mai e de pus. */
export const STARTED_STATUSES = new Set(['IN_PLAY', 'PAUSED', 'LIVE', 'FINISHED', 'AWARDED']);

/**
 * Motivul pentru care un meci nu mai e de jucat, sau null dacă e jucabil.
 * Un status necunoscut sau lipsă e tratat prudent: meciul nu intră.
 * @param {string|null|undefined} status
 */
export function statusBlockReason(status) {
  const s = typeof status === 'string' ? status.toUpperCase() : null;
  if (!s) return 'status necunoscut (PredictCamp nu l-a dat)';
  if (PLAYABLE_STATUSES.has(s)) return null;
  if (STARTED_STATUSES.has(s)) return `meciul a început sau s-a terminat (${s})`;
  return `meciul nu se mai joacă la ora anunțată (${s})`;
}

/**
 * Meciurile care trebuie scoase, din statusurile citite acum.
 * @param {string[]} slugs
 * @param {Map<string, {status?: string, error?: string}>|Record<string, {status?: string, error?: string}>} bySlug
 * @returns {Map<string, string>} slug → motiv
 */
export function statusExclusions(slugs, bySlug) {
  const get = (s) => (bySlug instanceof Map ? bySlug.get(s) : bySlug?.[s]);
  const out = new Map();
  for (const slug of new Set(slugs ?? [])) {
    const r = get(slug);
    if (!r) { out.set(slug, 'status necitit'); continue; }
    if (r.error) { out.set(slug, `status necitit: ${r.error}`); continue; }
    const why = statusBlockReason(r.status);
    if (why) out.set(slug, why);
  }
  return out;
}

/**
 * Regulă pentru agent, la reglare (Pasul 5 din SKILL.md; `scripts/settle.js` reglează
 * predicțiile boților, nu biletele): un meci care nu e FINISHED nu primește verdict automat
 * (nici „void"). AWARDED (meci dat la masa verde) n-are de obicei `/stats` oficial: tot nerezolvat.
 * Pe 12 dec 2026 PredictCamp a marcat CANCELLED Corvinul – Botoșani, jucat 2–1
 * (ProSport, DigiSport). Verdictul rămâne „nerezolvat" până la statistica oficială;
 * diferența se raportează la „Observații pentru platformă".
 * @returns {null|{ verdict: 'nerezolvat', reason: string }} null = se reglează din /stats
 */
export function settleBlock(status) {
  const s = typeof status === 'string' ? status.toUpperCase() : null;
  if (s === 'FINISHED') return null;
  return { verdict: 'nerezolvat', reason: s
    ? `PredictCamp dă ${s}, fără scor oficial — nu se trece „void" automat; verifică presa și raportează diferența`
    : 'status necunoscut — fără scor oficial' };
}

export default { PLAYABLE_STATUSES, STARTED_STATUSES, statusBlockReason, statusExclusions, settleBlock };
