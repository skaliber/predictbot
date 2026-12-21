/** Validator pentru subsetul JSON Schema folosit în specs/001-bets-pipeline/contracts/schemas. */
const typeOk = (t, v) => ({
  object: v !== null && typeof v === 'object' && !Array.isArray(v), array: Array.isArray(v), string: typeof v === 'string',
  number: typeof v === 'number' && Number.isFinite(v), integer: Number.isInteger(v), boolean: typeof v === 'boolean', null: v === null,
}[t]);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function validate(s, v, at = '$') {
  const err = [];
  const bad = (m) => err.push(`${at}: ${m}`);
  if (s.type) {
    const types = Array.isArray(s.type) ? s.type : [s.type];
    if (!types.some((t) => typeOk(t, v))) return [`${at}: trebuie ${types.join(' sau ')}`];
  }
  if ('const' in s && !same(s.const, v)) bad(`trebuie ${JSON.stringify(s.const)}`);
  if (s.enum && !s.enum.some((e) => same(e, v))) bad(`trebuie una din ${s.enum.join(', ')}`);
  if (s.anyOf && !s.anyOf.some((x) => !validate(x, v, at).length)) bad('nu se potrivește cu nicio variantă');
  if (s.not && !validate(s.not, v, at).length) bad('valoare interzisă');
  if (typeof v === 'number') {
    if ('minimum' in s && v < s.minimum) bad(`< ${s.minimum}`);
    if ('maximum' in s && v > s.maximum) bad(`> ${s.maximum}`);
    if ('exclusiveMinimum' in s && v <= s.exclusiveMinimum) bad(`≤ ${s.exclusiveMinimum}`);
  }
  if (typeof v === 'string') {
    if (s.minLength && v.length < s.minLength) bad('gol');
    if (s.pattern && !new RegExp(s.pattern).test(v)) bad(`nu respectă ${s.pattern}`);
    if (s.format === 'date-time' && Number.isNaN(Date.parse(v))) bad('dată invalidă');
  }
  if (Array.isArray(v)) {
    if (s.minItems !== undefined && v.length < s.minItems) bad(`minimum ${s.minItems} elemente`);
    if (s.maxItems !== undefined && v.length > s.maxItems) bad(`maximum ${s.maxItems} elemente`);
    if (s.uniqueItems && new Set(v.map((x) => JSON.stringify(x))).size !== v.length) bad('elemente duplicate');
    if (s.items) v.forEach((x, i) => err.push(...validate(s.items, x, `${at}[${i}]`)));
  } else if (typeOk('object', v)) {
    for (const k of s.required ?? []) if (v[k] === undefined) bad(`lipsește ${k}`);
    if (s.minProperties && Object.keys(v).length < s.minProperties) bad('obiect gol');
    for (const [k, x] of Object.entries(v)) {
      if (s.properties?.[k]) err.push(...validate(s.properties[k], x, `${at}.${k}`));
      else if (s.additionalProperties === false) bad(`câmp nepermis ${k}`);
      else if (typeof s.additionalProperties === 'object') err.push(...validate(s.additionalProperties, x, `${at}.${k}`));
    }
  }
  for (const c of s.allOf ?? []) {
    if (c.if) { const branch = validate(c.if, v, at).length ? c.else : c.then; if (branch) err.push(...validate(branch, v, at)); }
    else err.push(...validate(c, v, at));
  }
  return err;
}
