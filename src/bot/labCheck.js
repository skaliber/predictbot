/**
 * ProphitBet Lab (PredictCamp) — modele EXPERIMENTALE de laborator pe 1X2.
 *
 * Nu sunt predicțiile PredictCamp (Pick / ansamblu / boți). Fiecare răspuns are
 * `experimental: true` și un `notice` care se afișează întotdeauna. Aici:
 *   - doar probabilități, pe fiecare model separat (fără medie, fără „consens lab");
 *   - fără cote, EV, miză sau ROI deduse din ele: feed-ul nu le conține;
 *   - singura comparație cu piața e Δ log loss cu interval, din `/evaluation`.
 *
 * Forma răspunsului de producție (verificat 10 dec 2026):
 *   GET /lab/models → { experimental, notice, available, models: [{ id, league_id, algorithm, status, ... }] }
 *   GET /matches/{slug}/lab → { experimental, notice, available, match_slug,
 *     models: [{ model_id, issued_at, frozen, calibrator_version,
 *                probabilities: { 1, X, 2 }, double_chance: { 1X, 12, X2 } }] }
 * Acceptăm și câmpurile din specificația inițială (`p1, px, p2, p1x, p12, px2`,
 * `predicted_at`), plus `actual`, `log_loss`, `settled_at` după decontare.
 *
 * Meciul din /matches NU are `league_id` (doar `league_code` și `league_name`,
 * alt spațiu de id-uri). Legătura se face prin `LAB_LEAGUE_NAMES`: un dicționar
 * id → nume, nu lista ligilor acoperite. Acoperirea vine mereu din /lab/models;
 * o ligă din /lab/models lipsă din dicționar e raportată în `unmapped_leagues`.
 */
import { mdCell } from '../lib/matchInfo.js';

/** league_id Lab → `league_name` din /matches. Doar traducere, nu acoperire. */
export const LAB_LEAGUE_NAMES = {
  128: ['Ekstraklasa'],
  279: ['Liga MX'],
  4493: ['First Division A'],
  4494: ['Austrian Bundesliga'],
  5492: ['Super League Greece'],
};

export const LAB_TTL_MS = 60 * 60 * 1000;
export const FROZEN_TTL_MS = 6 * 60 * 60 * 1000;
export const AFTER_START_TTL_MS = 5 * 60 * 1000;

// 3 zecimale; sub 0.001 două cifre semnificative, ca un interval mic să nu devină „0 [0, 0]".
const r3 = (x) => (x === null ? null : Math.abs(x) >= 0.001 || x === 0 ? Math.round(x * 1000) / 1000 : Number(x.toPrecision(2)));
const num = (x) => (Number.isFinite(Number(x)) && x !== null && x !== '' ? Number(x) : null);
const data = (x) => (x && typeof x === 'object' && 'data' in x && !('models' in x) ? x.data : x);

/** Modelele publicate și active. Feed oprit sau răspuns gol → []. */
export function activeLabModels(resp) {
  const r = data(resp);
  if (!r || r.available === false) return [];
  // Doar 1X2 (`target: result`) e acoperit acum; o țintă nouă nu intră până nu știm cum se afișează.
  return (r.models ?? []).filter((m) => m?.status === 'active' && (m.target === undefined || m.target === 'result'));
}

/** league_id-ul Lab pentru un meci (după `league_name`), dacă liga are modele active. */
export function labLeagueFor(match, models) {
  const name = match?.league ?? match?.league_name ?? null;
  if (!name) return null;
  for (const m of models) {
    if ((LAB_LEAGUE_NAMES[m.league_id] ?? []).includes(name)) return m.league_id;
  }
  return null;
}

/** Ligile din /lab/models pe care nu le putem lega de un nume de ligă. */
export function unmappedLeagues(models) {
  return [...new Set(models.map((m) => m.league_id))].filter((id) => !LAB_LEAGUE_NAMES[id]);
}

/** O predicție de model, în forma noastră (fracții 0–1). */
function normalizePrediction(p, model) {
  const pr = p.probabilities ?? {};
  const dc = p.double_chance ?? {};
  const v = (...xs) => xs.map(num).find((x) => x !== null) ?? null;
  return {
    model_id: p.model_id ?? p.id ?? null,
    algorithm: model?.algorithm ?? p.algorithm ?? null,
    calibrated: model?.calibrated ?? null,
    calibrator_version: p.calibrator_version ?? model?.calibrator_version ?? null,
    p1: v(pr['1'], p.p1), px: v(pr.X, pr.x, p.px), p2: v(pr['2'], p.p2),
    p1x: v(dc['1X'], p.p1x), p12: v(dc['12'], p.p12), px2: v(dc.X2, p.px2),
    issued_at: typeof (p.issued_at ?? p.predicted_at) === 'string' ? (p.issued_at ?? p.predicted_at) : null,
    frozen: p.frozen === true || p.frozen === 'true',
    actual: p.actual ?? null, log_loss: num(p.log_loss), settled_at: p.settled_at ?? null,
  };
}

/**
 * Răspunsul pe meci → { available, reason, notice, models[] }. Doar modelele
 * active din /lab/models rămân: unul suspendat dispare din /bets.
 */
export function normalizeMatchLab(resp, activeModels) {
  const r = data(resp);
  if (!r) return { available: false, reason: 'no_data', notice: null, models: [] };
  if (r.available === false) return { available: false, reason: r.reason ?? 'unavailable', notice: r.notice ?? null, models: [] };
  // Id-urile se compară ca text: „1" și 1 sunt același model.
  const byId = new Map(activeModels.map((m) => [String(m.id), m]));
  const key = (p) => String(p?.model_id ?? p?.id);
  const models = (r.models ?? [])
    .filter((p) => byId.has(key(p)))
    .map((p) => normalizePrediction(p, byId.get(key(p))))
    .sort((a, b) => String(a.algorithm).localeCompare(String(b.algorithm)));
  return { available: true, reason: models.length ? null : 'no_models', notice: r.notice ?? null, experimental: r.experimental !== false, models };
}

/**
 * Verdictul pe Δ log loss = model − referință (sub 0 = mai bun). Fără interval
 * care să-l confirme nu spunem „mai bun".
 */
export function deltaVerdict(ref) {
  if (!ref || typeof ref !== 'object') return { verdict: 'fără date', delta: null, ci: null };
  const delta = num(ref.delta_log_loss ?? ref.delta ?? ref['Δ Log Loss']);
  const ciRaw = ref.ci ?? ref.delta_ci ?? ref.delta_log_loss_ci ?? ref['Δ Log Loss CI'];
  // Un interval inversat ([sus, jos]) se ordonează; „mai bun" se judecă pe capătul de sus.
  const ci = Array.isArray(ciRaw) && ciRaw.length === 2 && ciRaw.every((x) => num(x) !== null) ? ciRaw.map(Number).sort((a, b) => a - b) : null;
  // Forma `references.*` cu n > 0 n-a fost încă văzută în producție (10 dec 2026: n = 0,
  // referințe null). Un obiect fără niciun câmp recunoscut e semnalat, nu tratat ca „fără interval".
  const known = ['delta_log_loss', 'delta', 'Δ Log Loss', 'ci', 'delta_ci', 'delta_log_loss_ci', 'Δ Log Loss CI'].some((k) => k in ref);
  if (delta === null && !ci && known) return { verdict: 'fără date', delta: null, ci: null };
  if (delta === null && !ci) return { verdict: 'format necunoscut', delta: null, ci: null, format_warning: Object.keys(ref).slice(0, 8) };
  // Un verdict din API fără interval nu se preia: „mai bun" cere tot intervalul sub 0.
  if (!ci) return { verdict: 'fără interval', delta: r3(delta), ci: null };
  const verdict = ci[1] < 0 ? 'mai bun (interval sub 0)' : ci[0] > 0 ? 'mai slab (interval peste 0)' : 'neconcludent (intervalul trece prin 0)';
  return { verdict, delta: r3(delta), ci: ci.map(r3) };
}

/** Rezumatul din /lab/models/{id}/evaluation: n și Δ log loss față de piață / ML 1X2 / ansamblu. */
export function evaluationSummary(resp) {
  const r = data(resp);
  if (!r || r.available === false) {
    return { n: null, few_matches: true, reason: r ? (r.reason ?? 'unavailable') : 'no_data', market: deltaVerdict(null), ml1x2: deltaVerdict(null), ensemble: deltaVerdict(null) };
  }
  const e = r.evaluation ?? {};
  const refs = e.references ?? {};
  return {
    n: num(e.n), few_matches: Boolean(e.few_matches ?? !(num(e.n) > 0)),
    log_loss: num(e.log_loss),
    market: deltaVerdict(refs.market), ml1x2: deltaVerdict(refs.ml1x2), ensemble: deltaVerdict(refs.ensemble),
  };
}

const errText = (e) => `error: ${e?.code ?? e?.status ?? e?.message ?? 'necunoscută'}`;
const notFound = (e) => e?.status === 404 || e?.code === 'LAB_MODEL_NOT_FOUND' || e?.code === 'MATCH_NOT_FOUND';

/**
 * Client cu cache. `fetch*` sunt injectate (în producție din src/dataFetcher.js).
 * Cache: lista de modele 1 h; pe meci min(1 h, până la start); după start, o
 * predicție `frozen` 6 h (nu se mai schimbă, doar decontarea se adaugă), restul
 * 5 min. Modelele suspendate între timp se filtrează și din cache. Nicio eroare
 * nu iese din client.
 */
export function createLabClient({ fetchModels, fetchMatchLab, fetchEvaluation, now = () => Date.now(), ttlMs = LAB_TTL_MS } = {}) {
  let modelsCache = null;
  const matchCache = new Map();
  const evalCache = new Map();

  async function models() {
    if (modelsCache && modelsCache.until > now()) return modelsCache.value;
    let value;
    try {
      const resp = await fetchModels();
      const r = data(resp);
      value = { available: r?.available !== false, reason: r?.available === false ? (r.reason ?? 'unavailable') : null, notice: r?.notice ?? null, models: activeLabModels(resp) };
    } catch (e) {
      value = { available: false, reason: errText(e), notice: null, models: [] };
    }
    modelsCache = { value, until: now() + ttlMs };
    return value;
  }

  async function forMatch(slug, match) {
    const ms = await models();
    if (!ms.available) return { covered: false, available: false, reason: ms.reason, notice: ms.notice, models: [] };
    const leagueId = labLeagueFor(match, ms.models);
    if (leagueId === null) return { covered: false, available: true, reason: 'league_not_covered', notice: ms.notice, models: [] };
    const hit = matchCache.get(slug);
    // Și din cache, doar modelele încă active: unul suspendat între timp dispare.
    const stillActive = (v) => { const ids = new Set(ms.models.map((m) => String(m.id))); const models = v.models.filter((m) => ids.has(String(m.model_id))); return { ...v, models, reason: v.available && !models.length ? 'no_models' : v.reason }; };
    if (hit && hit.until > now()) return stillActive(hit.value);
    let value;
    try {
      value = { covered: true, league_id: leagueId, ...normalizeMatchLab(await fetchMatchLab(slug), ms.models) };
    } catch (e) {
      value = notFound(e)
        ? { covered: true, league_id: leagueId, available: true, reason: 'no_models', notice: ms.notice, models: [] }
        : { covered: true, league_id: leagueId, available: false, reason: errText(e), notice: ms.notice, models: [] };
    }
    // Notice-ul se afișează întotdeauna: dacă răspunsul pe meci nu-l are, vine din /lab/models.
    value.notice = value.notice ?? ms.notice;
    // Înainte de start: cel mult 1 h și expiră la start. După start: înghețat → TTL lung
    // (decontarea poate adăuga `actual` / `log_loss`); altfel 5 min, ca să nu cerem la fiecare apel.
    const t = now();
    const kickoff = Date.parse(match?.kickoff ?? '');
    const frozen = value.models.length > 0 && value.models.every((m) => m.frozen);
    // Fără oră de start cunoscută: TTL obișnuit (1 h), niciodată cel de 6 h.
    const until = !Number.isFinite(kickoff) ? t + ttlMs
      : kickoff > t ? Math.min(t + ttlMs, kickoff)
        : frozen ? t + FROZEN_TTL_MS : t + Math.min(ttlMs, AFTER_START_TTL_MS);
    matchCache.set(slug, { value, until });
    return value;
  }

  async function evaluation(modelId) {
    const hit = evalCache.get(String(modelId));
    if (hit && hit.until > now()) return hit.value;
    let value;
    try { value = evaluationSummary(await fetchEvaluation(modelId)); } catch (e) {
      value = { ...evaluationSummary(null), reason: notFound(e) ? 'model_not_found' : errText(e) };
    }
    evalCache.set(String(modelId), { value, until: now() + ttlMs });
    return value;
  }

  return { models, forMatch, evaluation };
}

const pc = (x) => (x === null || x === undefined ? '—' : `${Math.round(x * 1000) / 10}%`);

/**
 * Blocul „Lab (experimental)" pentru un meci: un rând pe model, cu notice-ul.
 * `evals` = { [model_id]: evaluationSummary }. Fără limbaj de pariu.
 */
export function labMarkdown(lab, evals = {}) {
  if (!lab?.covered) return null;
  const L = [];
  const notice = () => { if (lab.notice) L.push('', `> ⚗️ ${lab.notice}`); return L.join('\n'); };
  if (!lab.available) {
    L.push(`_Lab (experimental): feed indisponibil (${lab.reason}) — nu există date._`);
    return notice();
  }
  if (!lab.models.length) {
    L.push('_Lab (experimental): niciun model publicat activ cu predicție pentru acest meci._');
    return notice();
  }
  L.push('| Model | 1 | X | 2 | 1X | 12 | X2 | Emisă | Înghețată | Δ log loss vs piață (n) |', '|---|---|---|---|---|---|---|---|---|---|');
  for (const m of lab.models) {
    const ev = evals[m.model_id];
    const d = ev?.market;
    const dCell = !ev ? '—' : ev.reason ? `fără date (${ev.reason})`
      : d?.format_warning ? `format necunoscut (${d.format_warning.join(', ')}) (n=${ev.n ?? '?'})`
      : ev.n ? `${d.delta ?? '—'}${d.ci ? ` [${d.ci[0]}, ${d.ci[1]}]` : ''} → ${d.verdict} (n=${ev.n}${ev.few_matches ? ', puține meciuri' : ''})`
        : 'încă fără meciuri decontate';
    L.push(`| ${mdCell(m.algorithm ?? `#${m.model_id}`)} | ${pc(m.p1)} | ${pc(m.px)} | ${pc(m.p2)} | ${pc(m.p1x)} | ${pc(m.p12)} | ${pc(m.px2)} | ${m.issued_at ? m.issued_at.slice(0, 16).replace('T', ' ') + 'Z' : '—'} | ${m.frozen ? 'da' : 'nu'} | ${mdCell(dCell)} |`);
  }
  return notice();
}

export default { LAB_LEAGUE_NAMES, LAB_TTL_MS, FROZEN_TTL_MS, AFTER_START_TTL_MS, activeLabModels, labLeagueFor, unmappedLeagues, normalizeMatchLab, deltaVerdict, evaluationSummary, createLabClient, labMarkdown };
