import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request, orNull, ApiError } from '../src/dataFetcher.js';

test('request și orNull sunt exportate ca funcții', () => {
  assert.equal(typeof request, 'function');
  assert.equal(typeof orNull, 'function');
});

test('orNull: 404 ⇒ null', async () => {
  const r = await orNull(Promise.reject(new ApiError('nu există', { status: 404 })));
  assert.equal(r, null);
});

test('orNull: alt status sau altă eroare se aruncă mai departe', async () => {
  await assert.rejects(orNull(Promise.reject(new ApiError('căzut', { status: 500 }))), /căzut/);
  await assert.rejects(orNull(Promise.reject(new Error('rețea'))), /rețea/);
});

test('orNull: o valoare reușită trece neschimbată', async () => {
  assert.deepEqual(await orNull(Promise.resolve({ a: 1 })), { a: 1 });
});
