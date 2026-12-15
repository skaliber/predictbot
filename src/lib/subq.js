/** Clientul SubQ (specs/003-subq-advisory). Cheia nu apare în nicio eroare. */
export const SNAP = 'subq-snap-1.3';
export const SAVANT = 'subq-savant-1.4';
const BASE = 'https://api.subq.ai/v1';

export function createSubqClient({ apiKey, fetchImpl = fetch, base = BASE, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  async function call(path, body, timeoutMs) {
    if (!apiKey) throw new Error('lipsește SUBQ_API_KEY');
    for (let attempt = 1; ; attempt += 1) {
      const retry = attempt < 4;
      let res;
      try {
        res = await fetchImpl(`${base}${path}`, {
          method: body ? 'POST' : 'GET',
          headers: { Authorization: `Bearer ${apiKey}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        if (!retry) throw new Error(`SubQ ${path}: ${err.name}`);
        await sleep(1000 * 2 ** attempt);
        continue;
      }
      // SubQ nu trimite Retry-After: așteptare exponențială.
      if ((res.status === 429 || res.status >= 500) && retry) { await sleep(1000 * 2 ** attempt); continue; }
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(`SubQ ${path}: ${res.status} ${json?.error?.code ?? json?.detail?.error_type ?? ''}`.trim());
      return json;
    }
  }

  return {
    models: async () => ((await call('/models', null, 30000))?.data ?? []).map((m) => m.id),
    decide: async ({ state, questions }) => {
      const r = await call('/systemone', { model: SNAP, state, questions }, 60000);
      if (!r?.answers) throw new Error('SubQ Snap: răspuns fără answers');
      return r.answers;
    },
    generate: async ({ instructions, input, name, schema, effort = 'high' }) => {
      const r = await call('/responses', { model: SAVANT, instructions, input, store: false, reasoning: { effort },
        text: { format: { type: 'json_schema', name, strict: true, schema } } }, 600000);
      if (r?.status !== 'completed') throw new Error(`SubQ Savant: răspuns ${r?.status ?? 'gol'} ${r?.incomplete_details?.reason ?? ''}`.trim());
      const msg = (r.output ?? []).filter((o) => o.type === 'message').at(-1);
      const text = (msg?.content ?? []).filter((c) => c.type === 'output_text').map((c) => c.text).join('');
      try { return JSON.parse(text); } catch { throw new Error('SubQ Savant: răspunsul nu e JSON'); }
    },
  };
}
