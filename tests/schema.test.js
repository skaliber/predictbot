import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate } from '../src/lib/schema.js';

test('type ca tablou: acceptă oricare tip din listă, inclusiv null', () => {
  const s = { type: ['string', 'null'] };
  assert.deepEqual(validate(s, 'x'), []);
  assert.deepEqual(validate(s, null), []);
});

test('type ca tablou: un tip nepermis pică cu mesaj care numește tipurile', () => {
  const err = validate({ type: ['string', 'null'] }, 5);
  assert.equal(err.length, 1);
  assert.match(err[0], /string/);
  assert.match(err[0], /null/);
});

test('type ca tablou pe obiect: ["object","null"] verifică proprietățile doar la obiect', () => {
  const s = { type: ['object', 'null'], required: ['a'], properties: { a: { type: 'integer' } } };
  assert.deepEqual(validate(s, null), []);
  assert.deepEqual(validate(s, { a: 1 }), []);
  assert.ok(validate(s, {}).length > 0);
  assert.ok(validate(s, { a: 'x' }).length > 0);
  assert.ok(validate(s, [1]).length > 0);
});

test('type string rămâne neschimbat', () => {
  assert.deepEqual(validate({ type: 'string' }, 'x'), []);
  assert.deepEqual(validate({ type: 'string' }, 1), ['$: trebuie string']);
});
