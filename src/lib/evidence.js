/**
 * Dovezile unui agent (contract 1.0.5): pointeri JSON (RFC 6901, cheile pot avea
 * puncte: liniile de goluri „2.5") în `steps` din dosarul rolului + valoarea de
 * acolo. Aceeași rezolvare o face serverul.
 */
const esc = (k) => k.replaceAll('~', '~0').replaceAll('/', '~1');
const unesc = (k) => k.replaceAll('~1', '/').replaceAll('~0', '~');

// Identificatori și metadate: reale, dar nu susțin nimic.
const NOT_PROOF = /\/(slug|match|source|granular_source|url|fetched_at|updated_at|at|date|kickoff|kickoff_utc|utc_date)(\/|$)/;

export function flatten(obj, prefix = '', out = []) {
  if (obj !== null && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) flatten(v, `${prefix}/${esc(k)}`, out);
  } else if (['string', 'number', 'boolean'].includes(typeof obj) && !NOT_PROOF.test(prefix)) out.push({ path: prefix, value: obj });
  return out;
}

export const resolve = (obj, path) => (path.startsWith('/') ? path.slice(1).split('/').map(unesc)
  .reduce((v, k) => (v !== null && typeof v === 'object' && Object.hasOwn(v, k) ? v[k] : undefined), obj) : undefined);

/** Căile care nu trec; [] = dovezile sunt reale, distincte și măcar 2 sunt cifre. */
export function wrongEvidence(steps, evidence = []) {
  const bad = evidence.filter(({ path, value }, i) => {
    const v = resolve(steps, path);
    const real = typeof value === 'number' ? typeof v === 'number' && Math.abs(v - value) <= 0.001 : v === value;
    return !real || NOT_PROOF.test(path) || evidence.findIndex((e) => e.path === path) !== i;
  }).map((e) => e.path);
  if (evidence.filter((e) => typeof e.value === 'number').length < 2) bad.push('(sub 2 dovezi numerice)');
  return bad;
}
