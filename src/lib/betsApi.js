/**
 * Clientul API-ului PredictCamp /bets (contract: specs/001-bets-pipeline/contracts).
 * Fără fallback local: dacă API-ul nu răspunde, fluxul se oprește.
 */
import { readFileSync } from 'node:fs';
import { resolveApiKey } from '../config.js';
import { validate } from './schema.js';

const SCHEMAS = new URL('../../specs/001-bets-pipeline/contracts/schemas/', import.meta.url);
export const schema = (name) => JSON.parse(readFileSync(new URL(`${name}.json`, SCHEMAS), 'utf8'));
export const BASE = () => (process.env.PREDICTCAMP_API_BASE_URL || 'https://predictcamp.ro/api/public/v1').replace(/\/$/, '') + '/bets';

export class BetsError extends Error {
  constructor(message, { status, code, details } = {}) { super(message); Object.assign(this, { status, code, details }); }
}

export function check(name, body) {
  const errors = validate(schema(name), body);
  if (errors.length) throw new BetsError(`${name}: ${errors.slice(0, 8).join('; ')}`, { code: 'SCHEMA_LOCAL', details: errors });
  return body;
}

export function createBetsClient({ fetchImpl = fetch, base = BASE(), apiKey = resolveApiKey(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  async function call(method, path, body, agent) {
    if (!apiKey) throw new BetsError('lipsește PREDICT_KEY (rulează prin node scripts/withSecrets.js)', { code: 'NO_API_KEY' });
    for (let attempt = 1; ; attempt += 1) {
      const res = await fetchImpl(`${base}${path}`, {
        method, headers: { 'X-Api-Key': apiKey, ...(agent ? { 'X-Bets-Agent': agent } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      // Scrierile sunt idempotente pe server, deci reluarea e sigură.
      if ((res.status === 429 || res.status >= 500) && attempt < 3) { await sleep(Number(res.headers?.get?.('retry-after') ?? 2) * 1000); continue; }
      const text = await res.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch { /* răspuns ne-JSON */ }
      if (!res.ok) throw new BetsError(`${method} ${path}: ${res.status} ${json?.code ?? ''} ${json?.error ?? ''}`.trim(), { status: res.status, code: json?.code, details: json?.details });
      return json;
    }
  }
  const post = (path, name, body, agent) => call('POST', path, name ? check(name, body) : body, agent);
  const run = (id) => `/runs/${encodeURIComponent(id)}`;
  const match = (id, slug) => `${run(id)}/matches/${encodeURIComponent(slug)}`;
  return {
    openRun: (b) => post('/runs', 'run', b),
    status: (id) => call('GET', run(id)),
    next: (id, limit = 50) => call('GET', `${run(id)}/next?limit=${limit}`),
    dossier: (id, q, agent) => call('GET', `${run(id)}/dossier?${new URLSearchParams(q)}`, undefined, agent),
    seat: (id, b, agent) => call('POST', `${run(id)}/seats`, b, agent),
    docs: (id) => call('GET', `${run(id)}/docs`),
    pushDocs: (id, b) => post(`${run(id)}/docs`, 'docs', b),
    docsReview: (id, b, agent) => post(`${run(id)}/docs-review`, 'docs-review', b, agent),
    councilPositions: (id) => call('GET', `${run(id)}/council`),
    report: (id) => call('GET', `${run(id)}/report`),
    history: (id, slug) => call('GET', `${run(id)}/history?match=${encodeURIComponent(slug)}`),
    abandon: (id, reason) => call('POST', `${run(id)}/abandon`, { reason }),
    step: (id, slug, step, body) => {
      check('step', body);
      if (body.status === 'ok') check(`step-${step}`, body.payload);
      return call('POST', `${match(id, slug)}/steps/${step}`, body);
    },
    markets: (id, slug, b) => post(`${match(id, slug)}/markets`, 'markets', b),
    council: (id, round, b, agent) => post(`${run(id)}/council/${round}`, 'council', b, agent),
    shortlist: (id, b) => post(`${run(id)}/shortlist`, 'shortlist', b),
    validation: (id, slug, b, agent) => post(`${match(id, slug)}/validations`, 'validation', b, agent),
    resolution: (id, slug, b) => post(`${match(id, slug)}/resolutions`, 'resolution', b),
    vote: (id, slug, b, agent) => post(`${match(id, slug)}/votes`, 'vote', b, agent),
    decide: (id) => call('POST', `${run(id)}/decide`, {}),
    slips: (id, b) => post(`${run(id)}/slips`, 'slips', b),
    placed: (slipId, b) => post(`/slips/${slipId}/placed`, 'placed', b),
    alert: (id, b) => post(`${run(id)}/alerts`, 'alert', b),
    alertsDue: () => call('GET', '/alerts/due'),
    alertClaim: (id) => call('POST', `/alerts/${id}/claim`, {}),
    alertCheck: (id, b) => post(`/alerts/${id}/checks`, 'alert-check', b),
    alertEmail: (id, n, emailMessageId) => call('POST', `/alerts/${id}/checks/${n}/email`, { email_message_id: emailMessageId }),
    result: (slipId, legNo, b) => post(`/slips/${slipId}/legs/${legNo}/result`, 'result', b),
    close: (id) => call('POST', `${run(id)}/close`, {}),
  };
}
