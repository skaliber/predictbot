/**
 * Dovezile unui agent (contract 1.0.5): căi în dosarul rolului + valoarea de
 * acolo. Aceeași rezolvare o face serverul; aici se listează căile citabile.
 */
export function flatten(obj, prefix = '', out = []) {
  if (obj !== null && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  } else if (['string', 'number', 'boolean'].includes(typeof obj)) out.push({ path: prefix, value: obj });
  return out;
}

export const resolve = (obj, path) => path.split('.').reduce((v, k) => (v !== null && typeof v === 'object' && Object.hasOwn(v, k) ? v[k] : undefined), obj);

/** Căile care nu se potrivesc; [] = toate dovezile sunt reale. */
export function wrongEvidence(steps, evidence) {
  return (evidence ?? []).filter(({ path, value }) => {
    const v = resolve(steps, path);
    return typeof value === 'number' ? !(typeof v === 'number' && Math.abs(v - value) <= 0.001) : v !== value;
  }).map((e) => e.path);
}
