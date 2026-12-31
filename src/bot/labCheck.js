/**
 * ProphitBet Lab (PredictCamp spec 196): modelele COMUNE pe 1X2, antrenate împreună pe 26 de ligi. Experimentale.
 *
 * Două roluri, cu folosire diferită (specs/008-prophitbet-joint-models):
 *   - `anchored`    pornesc de la cotă și o corectează. Pe testul final sunt la nivelul pieței (intervalul Δ log loss trece
 *                   prin 0), deci mediana lor e o SURSĂ de probabilitate la nivelul pieței, nu un avantaj și nici o a doua
 *                   confirmare lângă piață: conțin cota.
 *   - `independent` nu văd cota și sunt sub piață. Doar semnal: notă și motiv pro / contra, niciodată probabilitate, EV sau miză.
 *
 * Răspunsul API-ului (verificat 31 dec 2026, tests/fixtures/lab-joint-sample.json):
 *   GET /lab/models         → models[]: { id, algorithm, role, scope, status, calibrated, leagues: [{ league_id, state }] }
 *   GET /lab/leagues        → leagues[]: { league_id, name, ready, models_shown }
 *   GET /matches/{slug}/lab → models[]: { model_id, algorithm, role, calibrated, market_distance: { delta, ci, n }, issued_at,
 *                             frozen, probabilities: { 1, X, 2 } } + summary.versus_market pe rezultat
 *
 * API-ul arată pe meci doar modelele publicate care au trecut pe liga lui; cu listele la îndemână verificăm încă o dată.
 *
 * Rolurile oarbe (consiliu, validatori, votanți, SubQ) nu primesc ancoratele: ar aduce cota în dosar. Fișa are doar `blindLab`,
 * iar blocul întreg stă în `<detail>-lab.json` (`labFile`), ca builderele din spec 006.
 */
import { mdCell } from '../lib/matchInfo.js';
import { flag } from './screening.js';

export const LAB_TTL_MS = 60 * 60 * 1000;
export const FROZEN_TTL_MS = 6 * 60 * 60 * 1000;
export const AFTER_START_TTL_MS = 5 * 60 * 1000;

/** După atâtea căderi la rând pe `/matches/{slug}/lab` nu se mai cere nimic `AFTER_START_TTL_MS`. */
const MAX_FAILS = 2;

const OUTCOMES = ['1', 'X', '2'];
const VERSUS = new Set(['inside_noise', 'above', 'below', 'not_measured']);
const num = (x) => (Number.isFinite(Number(x)) && x !== null && x !== '' ? Number(x) : null);
const r4 = (x) => Math.round(x * 1e4) / 1e4;
const data = (x) => (x && typeof x === 'object' && 'data' in x && !('models' in x) && !('leagues' in x) ? x.data : x);
const errText = (e) => e?.name === 'AbortError' ? 'error: timeout' : `error: ${e?.code ?? e?.status ?? e?.message ?? 'necunoscută'}`;

/** Modelele publicate și active pe 1X2. Feed oprit sau răspuns gol → []. */
export function activeLabModels(resp) {
  const r = data(resp);
  if (!r || r.available === false) return [];
  return (r.models ?? []).filter((m) => m?.status === 'active' && (m.target === undefined || m.target === 'result'));
}

const leagueKey = (x) => String(x ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Numele ligii (`leagueKey`) → id-urile ligilor cu modele afișate; `[]` = ligă cunoscută, dar nepregătită. Același nume poate avea
 * și o ligă nepregătită: aceea nu adaugă id.
 */
export function labLeagueIndex(resp) {
  const r = data(resp);
  const idx = new Map();
  if (!r || r.available === false) return idx;
  for (const l of r.leagues ?? []) {
    if (!l?.name) continue;
    const k = leagueKey(l.name);
    idx.set(k, [...(idx.get(k) ?? []), ...(num(l.models_shown) > 0 ? [l.league_id] : [])]);
  }
  return idx;
}

function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const k = s.length >> 1;
  return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2;
}

/** Mediana, minimul și maximul pe rezultat. Medianele se iau separat, deci nu însumează neapărat 1. */
function summarize(models) {
  if (!models.length) return { n: 0, median: null, min: null, max: null };
  const per = (fn) => Object.fromEntries(OUTCOMES.map((k) => [k, r4(fn(models.map((m) => m.probabilities[k])))]));
  return { n: models.length, median: per(median), min: per((xs) => Math.min(...xs)), max: per((xs) => Math.max(...xs)) };
}

/** Motivul pentru care un model nu se folosește, sau null. */
function rejection(p, { published, leagueIds, kickoff, now }) {
  if (p.role !== 'anchored' && p.role !== 'independent') return 'rol necunoscut (model vechi, pe ligă)';
  if (p.status !== undefined && p.status !== 'active') return `model ${p.status}`;
  if (published) {
    const m = published.get(String(p.model_id));
    if (!m) return 'nu e în lista modelelor active';
    if (leagueIds?.length) {
      const states = (m.leagues ?? []).filter((l) => leagueIds.includes(l.league_id)).map((l) => l.state);
      if (!states.includes('shown')) return `ascuns pe ligă (${states.join(', ') || 'fără stare'})`;
    }
  }
  const probs = OUTCOMES.map((k) => num(p.probabilities?.[k]));
  if (probs.some((x) => x === null || x < 0 || x > 1) || Math.abs(probs[0] + probs[1] + probs[2] - 1) > 0.02) return 'probabilități invalide';
  const issued = Date.parse(p.issued_at ?? '');
  if (!Number.isFinite(issued)) return 'fără ora emiterii';
  const start = Date.parse(kickoff ?? '');
  if (Number.isFinite(start)) {
    // Doar ce s-a spus înainte de start; după start contează numai predicția înghețată.
    if (now >= start && p.frozen !== true) return 'meci început, predicție neînghețată';
    if (issued >= start) return 'emisă după start';
  }
  if (p.role === 'anchored') {
    if (p.calibrated !== true) return 'necalibrat';
    const ci = Array.isArray(p.market_distance?.ci) ? p.market_distance.ci.map(num) : [];
    if (ci.length !== 2 || ci.includes(null)) return 'fără distanță măsurată față de piață';
    if (Math.min(...ci) > 0) return 'sigur mai slab decât piața';
  }
  return null;
}

const empty = (reason, notice = null) => ({
  available: false, reason, notice, issued_at: null, frozen: false,
  anchored: { ...summarize([]), probs: null, distance: null }, independent: { ...summarize([]), versus_market: null }, models: [], dropped: [],
});

/**
 * Răspunsul `/matches/{slug}/lab` → blocul nostru. `available: true` = cel puțin un model utilizabil; altfel `reason`.
 * @param {object} resp
 * @param {object} [o]
 * @param {object[]|null} [o.models]    `activeLabModels(...)`; fără listă rămâne filtrul API-ului
 * @param {number[]|null} [o.leagueIds] id-urile ligii meciului
 * @param {string|null} [o.kickoff]
 */
export function normalizeMatchLab(resp, { models = null, leagueIds = null, kickoff = null, now = Date.now() } = {}) {
  const r = data(resp);
  if (!r || typeof r !== 'object') return empty('no_data');
  const notice = r.notice ?? null;
  if (r.available === false) return empty(r.reason ?? 'unavailable', notice);
  const published = models ? new Map(models.map((m) => [String(m.id), m])) : null;
  const kept = [];
  const dropped = [];
  for (const p of Array.isArray(r.models) ? r.models : []) {
    if (!p) continue;
    const why = rejection(p, { published, leagueIds, kickoff, now });
    if (why) { dropped.push({ model_id: p.model_id ?? null, algorithm: p.algorithm ?? null, role: p.role ?? null, reason: why }); continue; }
    kept.push({
      model_id: p.model_id, algorithm: p.algorithm ?? null, role: p.role, calibrated: p.calibrated === true, frozen: p.frozen === true,
      issued_at: typeof p.issued_at === 'string' ? p.issued_at : null,
      probabilities: Object.fromEntries(OUTCOMES.map((k) => [k, num(p.probabilities[k])])),
      market_distance: p.market_distance ?? null,
    });
  }
  if (!kept.length) return { ...empty('no_models', notice), dropped };
  const anchored = kept.filter((m) => m.role === 'anchored');
  const independent = kept.filter((m) => m.role === 'independent');
  const a = summarize(anchored);
  const total = a.n ? OUTCOMES.reduce((s, k) => s + a.median[k], 0) : 0;
  const i = summarize(independent);
  // `versus_market` e calculat de API pe mediana independentelor LUI: dacă am scos vreunul, verdictul nu mai e al medianei noastre.
  const same = i.n > 0 && r.summary?.independent?.n === i.n;
  const versus = i.n ? Object.fromEntries(OUTCOMES.map((k) => {
    const v = same ? r.summary?.versus_market?.[k] : null;
    return [k, VERSUS.has(v) ? v : 'not_measured'];
  })) : null;
  const deltas = anchored.map((m) => num(m.market_distance.delta)).filter((x) => x !== null);
  return {
    available: true, reason: null, notice,
    issued_at: kept.map((m) => m.issued_at).filter(Boolean).sort().at(-1) ?? null,
    frozen: kept.every((m) => m.frozen),
    anchored: {
      ...a,
      // Renormalizate: ele sunt sursa de probabilitate.
      probs: total > 0 ? Object.fromEntries(OUTCOMES.map((k) => [k, a.median[k] / total])) : null,
      distance: deltas.length ? { delta_min: Math.min(...deltas), delta_max: Math.max(...deltas), n: num(anchored[0].market_distance.n) } : null,
    },
    independent: { ...i, versus_market: versus },
    models: kept, dropped,
  };
}

/** Blocul din bundle: deja normalizat de client (filtrat pe ligă), sau răspunsul brut al API-ului. */
export const labBlock = (x, opts) => (x?.anchored && x?.independent ? x : normalizeMatchLab(x, opts));

/** Probabilitatea ancorată (fracție) pe 1X2, dublă șansă și DNB; null pe restul piețelor sau fără ancorate. */
export function labProb(selection, lab) {
  const p = lab?.anchored?.probs;
  if (!p) return null;
  const [h, d, a] = OUTCOMES.map((k) => p[k]);
  const map = { 1: h, X: d, 2: a, '1X': h + d, X2: d + a, 12: h + a, 'DNB 1': h / (h + a), 'DNB 2': a / (h + a) };
  const s = String(selection);
  return Object.hasOwn(map, s) && Number.isFinite(map[s]) ? map[s] : null;
}

/** Dubla șansă se judecă pe rezultatul rămas pe dinafară: „2" sub piață = „1X" peste piață. */
const COMPLEMENT = { '1X': '2', X2: '1', 12: 'X' };
const FLIP = { above: 'below', below: 'above' };

/**
 * Dezacordul independentelor cu piața pe o selecție: `{ direction: 'above'|'below', prob, n }` sau null când diferența e în banda
 * de zgomot, nemăsurată sau piața nu e 1X2 / dublă șansă. Descrie, nu spune cine are dreptate.
 */
export function labSignal(selection, lab) {
  const i = lab?.independent;
  if (!i?.n || !i.versus_market) return null;
  const s = String(selection);
  const other = COMPLEMENT[s];
  const v = i.versus_market[other ?? s];
  if (v !== 'above' && v !== 'below') return null;
  return { direction: other ? FLIP[v] : v, prob: other ? 1 - i.median[other] : i.median[s], n: i.n };
}

const pc = (x) => (Number.isFinite(x) ? `${Math.round(x * 1000) / 10}%` : '—');
const modele = (n) => (n === 1 ? 'un model' : `${n} modele`);
const signalText = (selection, s) => `modelele fără cotă (${modele(s.n)}, mai slabe decât piața la test) dau „${selection}" ${pc(s.prob)}, ${s.direction === 'above' ? 'peste' : 'sub'} piață`;

/** Notă (niciodată downgrade / exclude) când independentele văd selecția altfel decât piața. */
export function labFlags(selection, lab) {
  const s = labSignal(selection, lab);
  if (!s) return [];
  return [flag('LAB_INDEPENDENT_DISAGREES', 'note', `Lab: ${signalText(selection, s)}.`, { direction: s.direction, prob: r4(s.prob), n: s.n })];
}

/** Motive pro / contra pentru fișa pariului. Ancoratele nu sunt motiv: repetă piața. */
export function labReasons(selection, lab) {
  const s = labSignal(selection, lab);
  if (!s) return { reasons: [], cautions: [] };
  const text = `lab: ${signalText(selection, s)}`;
  return s.direction === 'above' ? { reasons: [text], cautions: [] } : { reasons: [], cautions: [text] };
}

/**
 * Blocul din `detail.json`, pentru rolurile oarbe: doar independentele, care nu conțin cota. Fără ancorate și fără nicio
 * comparație cu piața, care ar spune indirect cota.
 */
export function blindLab(lab) {
  if (!lab) return null;
  const { n, median: med, min, max } = lab.independent;
  return {
    covered: lab.models.length > 0, available: n > 0, reason: n > 0 ? null : (lab.reason ?? 'no_independent_models'),
    notice: lab.notice, role: 'independent', n, median: med, min, max, issued_at: lab.issued_at, frozen: lab.frozen,
    note: 'Modele experimentale; opinie separată, fără confirmare. Medianele pe rezultat nu însumează neapărat 1.',
  };
}

/** Fișierul blocului întreg, lângă fișă: `detail.json` → `detail-lab.json`. */
export const labFile = (detailFile) => detailFile.replace(/(\.json)?$/, '-lab.json');

/** Fișele cu blocul întreg în `lab_full`, doar în memorie. `detailStep` scoate `lab_full` dacă ajunge totuși acolo. */
export function attachLab(matches, saved) {
  if (!saved?.matches) return matches;
  return Object.fromEntries(Object.entries(matches ?? {}).map(([slug, d]) => [slug, d && saved.matches[slug] ? { ...d, lab_full: saved.matches[slug] } : d]));
}

/**
 * Client cu cache. `fetch*` sunt injectate. Listele: 1 h. Pe meci: min(1 h, până la start); după start, înghețat 6 h, altfel 5 min.
 * Se păstrează răspunsul brut și se normalizează la fiecare citire: un model suspendat între timp dispare și din cache.
 * Nicio eroare nu iese din client.
 */
export function createLabClient({ fetchModels, fetchLeagues, fetchMatchLab, now = () => Date.now(), ttlMs = LAB_TTL_MS } = {}) {
  let feedCache = null;
  let feedPending = null;
  let fails = 0;
  let pausedUntil = 0;
  const matchCache = new Map();

  // Meciurile analizate în paralel așteaptă aceeași cerere, nu pornesc câte una.
  async function feed() {
    if (feedCache && feedCache.until > now()) return feedCache.value;
    feedPending ??= loadFeed().finally(() => { feedPending = null; });
    return feedPending;
  }

  async function loadFeed() {
    let value;
    try {
      const resp = await fetchModels();
      const r = data(resp);
      value = { available: Boolean(r) && r.available !== false, reason: r?.available === false ? (r.reason ?? 'unavailable') : r ? null : 'no_data', notice: r?.notice ?? null, models: activeLabModels(resp), leagues: null };
      // Fără lista ligilor se întreabă pe fiecare meci: API-ul dă `models: []` unde nu e acoperit.
      if (value.available) { try { value.leagues = labLeagueIndex(await fetchLeagues()); } catch { value.leagues = null; } }
    } catch (e) {
      value = { available: false, reason: errText(e), notice: null, models: [], leagues: null };
    }
    // O cădere nu ține laboratorul oprit o oră în procesele lungi (API-ul HTTP).
    const failed = value.reason?.startsWith('error') || (value.available && !value.leagues);
    feedCache = { value, until: now() + (failed ? Math.min(ttlMs, AFTER_START_TTL_MS) : ttlMs) };
    return value;
  }

  async function forMatch(slug, match) {
    const f = await feed();
    if (!f.available) return empty(f.reason, f.notice);
    if (!f.models.length) return empty('no_models', f.notice);
    const name = leagueKey(match?.league_name ?? match?.league);
    const leagueIds = f.leagues?.size ? f.leagues.get(name) ?? null : null;
    // Trei motive diferite: un nume lipsă sau nepotrivit nu e o ligă neacoperită și trebuie văzut.
    if (f.leagues?.size && !leagueIds?.length) return empty(leagueIds ? 'league_not_covered' : name ? 'league_not_found' : 'league_unknown', f.notice);
    const kickoff = match?.kickoff ?? match?.match_date ?? null;
    const read = (raw) => { const v = normalizeMatchLab(raw, { models: f.models, leagueIds, kickoff, now: now() }); return { ...v, notice: v.notice ?? f.notice }; };
    const hit = matchCache.get(slug);
    if (hit && hit.until > now()) return read(hit.raw);
    if (pausedUntil > now()) return empty('error: pauză după căderi repetate', f.notice);
    let raw;
    try { raw = await fetchMatchLab(slug); fails = 0; } catch (e) {
      // 404 / 422 = meciul n-are predicție de laborator; restul e o cădere, cu motiv. Niciuna nu se ține în cache.
      if (e?.status === 404 || e?.status === 422) { fails = 0; return empty('no_models', f.notice); }
      fails += 1;
      if (fails >= MAX_FAILS) { fails = 0; pausedUntil = now() + AFTER_START_TTL_MS; }
      return empty(errText(e), f.notice);
    }
    const value = read(raw);
    const t = now();
    const start = Date.parse(kickoff ?? '');
    const until = !Number.isFinite(start) ? t + ttlMs
      : start > t ? Math.min(t + ttlMs, start)
        : value.available && value.frozen ? t + FROZEN_TTL_MS : t + Math.min(ttlMs, AFTER_START_TTL_MS);
    for (const [k, v] of matchCache) if (v.until <= t) matchCache.delete(k); // procesul HTTP trăiește mult
    matchCache.set(slug, { raw, until });
    return value;
  }

  return { feed, forMatch };
}

const VERSUS_RO = { inside_noise: 'în zgomot', above: 'peste piață', below: 'sub piață', not_measured: 'nemăsurat' };
const pp = (x) => (Number.isFinite(x) ? `${x > 0 ? '+' : ''}${Number(x.toPrecision(2))}` : '—');

/** Blocul „Lab (experimental)" al unui meci: un rând pe rol, cu notice-ul. */
export function labMarkdown(lab) {
  if (!lab) return null;
  const L = [];
  if (!lab.available) L.push(`_Lab (experimental): fără date (${mdCell(lab.reason)})._`);
  else {
    L.push('| Rol | Modele | 1 | X | 2 | 1X | 12 | X2 | Față de piață |', '|---|---|---|---|---|---|---|---|---|');
    const a = lab.anchored;
    if (a.n) {
      const d = a.distance;
      L.push(`| ancorate la cotă (mediana) | ${a.n} | ${['1', 'X', '2', '1X', '12', 'X2'].map((s) => pc(labProb(s, lab))).join(' | ')} | la nivelul pieței, fără avantaj sigur${d ? ` (Δ log loss ${pp(d.delta_min)} … ${pp(d.delta_max)}, n=${d.n ?? '?'})` : ''} |`);
    }
    const i = lab.independent;
    if (i.n) {
      const cell = (k) => `${pc(i.median[k])} (${pc(i.min[k])}–${pc(i.max[k])})`;
      L.push(`| fără cotă (mediana, min–max) | ${i.n} | ${OUTCOMES.map(cell).join(' | ')} | — | — | — | mai slabe decât piața la test; azi: ${OUTCOMES.map((k) => `${k} ${VERSUS_RO[i.versus_market[k]]}`).join(', ')} |`);
    }
    if (lab.dropped.length) L.push('', `_Nefolosite: ${lab.dropped.map((x) => `${mdCell(x.algorithm)} (${mdCell(x.reason)})`).join(', ')}._`);
  }
  if (lab.notice) L.push('', `> ⚗️ ${lab.notice}`);
  return L.join('\n');
}

export default { labBlock, activeLabModels, labLeagueIndex, normalizeMatchLab, labProb, labSignal, labFlags, labReasons, blindLab, labFile, attachLab, createLabClient, labMarkdown };
