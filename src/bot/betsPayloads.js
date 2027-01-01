/**
 * Din fișierele scripturilor /bets în corpurile cererilor API. Agentul nu scrie
 * payload-uri de mână: ce lipsește din sursă oprește cu eroare, nu se completează.
 */
import { asFraction } from './reviewPanel.js';
import { collectOdds } from './marketMatrix.js';
import { compactReferee, compactLeagueSeason } from './routeSources.js';

export const SCHEMA_VERSION = '1.0.7';
const step = (agentId, status, extra) => ({ agent_id: agentId, status, schema_version: SCHEMA_VERSION, ...extra });
const URL_RE = /^https?:\/\//;
const need = (v, what) => { if (v === undefined || v === null || v === '') throw new Error(`lipsește ${what}`); return v; };

export function engineStep(c, agentId = 'engine') {
  const pick = c.pick?.selection
    ? { selection: c.pick.selection, prob: asFraction((c.pick.prob_pct ?? NaN) / 100), odds: c.pick.odds > 1 ? c.pick.odds : null }
    : null;
  // Motorul intră și în dosarul consiliului: proza și sursele de piață nu trec.
  // sita și selectorul țin pick-ul nostru și probabilități de piață (`sieve.probs`): serverul nu le
  // citește, deci nu pleacă deloc.
  const { sieve: _s, sieve_inputs: _i, selector_input: _m, market_selection: _k, market_odds: _o,
    reasoning: _r, no_bet_reason: _n, ...rest } = c;
  return step(agentId, 'ok', { payload: { ...scrubMarketText(rest), tier: c.tier ?? null, excluded: Boolean(c.excluded),
    flags: scrubMarketText(c.flags ?? []), pick } });
}

export function detailStep(d, agentId = 'detail', teams, bots) {
  if (!d || d.error) return step(agentId, 'failed', { reason: d?.error ?? 'meciul lipsește din matchDetail' });
  const src = ['predictcamp', 'scores24'].includes(d.granular_source) ? d.granular_source : 'missing';
  // Fișa ajunge în dosarul consiliului și al votanților orbi: fără pick-ul nostru și verdictul pe el.
  // `builder` (spec 006) stă în alt fișier; dacă ajunge totuși aici, iese: șansele lui vin în mare parte din cote.
  // La fel `lab_full` (spec 008): modelele ancorate conțin cota. `sheet.lab` are doar independentele (`blindLab`).
  const { engine_pick: _p, own_vs_engine_pick: _o, granular_check: _g, footystats_check: _fc, footystats: fs, routes: rt, builder: _b, lab_full: _l, bots: _bt, bots_full: _bf, ...sheet } = d;
  // Boții (spec 011): doar blocul orb, dat explicit (`blindBlock`); orice altceva venit din fișă iese.
  if (bots !== undefined) sheet.bots = bots;
  // FootyStats (spec 004): blocul fără cote, curățat de proză de piață și cu plafon de mărime. Doar în `sheet`:
  // `payload.teams` are `additionalProperties: false`.
  if (fs !== undefined) sheet.footystats = footystatsSheet(fs);
  // Rutele integrate (spec 005): fără proză de piață, fără chei `market*`, cu plafon.
  if (rt !== undefined) sheet.routes = routesSheet(rt);
  return step(agentId, 'ok', { payload: { granular_source: src, sheet, ...(teams ? { teams: scrubMarketText(teams) } : {}) } });
}

export const ROUTES_MAX_BYTES = 12 * 1024;
// Cele mai mari răspunsuri (loturi, meciuri) se scot primele când blocul depășește plafonul; scoaterea se marchează, nu e tăcută.
const ROUTES_DROP_ORDER = ['get_league_season', 'get_league'];
// Răspunsurile mari se comprimă la ce folosește analiza (arbitrul, mediile și clasamentul ligii), ca să încapă toate în 12 KB, nu să se taie.
function compactRoutes(routes) {
  const out = { ...(routes ?? {}) };
  const on = (id, fn) => { const e = out[id]; if (e?.status === 'ok' && e.data) out[id] = { ...e, data: fn(e.data?.data ?? e.data) }; };
  on('get_fs_referee', compactReferee);
  on('get_league_season', compactLeagueSeason);
  return out;
}
const dropMarketKeys = (v) => {
  if (Array.isArray(v)) return v.map(dropMarketKeys);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => !/^market/i.test(k)).map(([k, x]) => [k, dropMarketKeys(x)]));
  return v;
};
/**
 * Blocul `routes` al fișei (`collectMatchRoutes(...).routes`): proza de piață din `search_news`, `get_match_ai_analyses` și
 * `get_match_batch_simulations` iese ca la `scrubMarketText`, cheile `market*` dispar, iar peste 12 KB se scot răspunsurile
 * cele mai mari (marcate `truncated: true`, cu `dropped[]`).
 */
export function routesSheet(routes) {
  routes = compactRoutes(routes);
  // `get_match_ai_analyses` sunt predicții ale platformei: ar contamina votul orb și SubQ. Rămân doar în fișa locală.
  const { get_match_ai_analyses: _ai, ...facts } = routes ?? {};
  const clean = dropMarketKeys(scrubMarketText(facts));
  const size = () => Buffer.byteLength(JSON.stringify(clean));
  const dropped = [];
  const mark = { status: 'ok', truncated: true, reason: 'peste plafonul de 12 KB al blocului' };
  // Rutele pe echipă au forma `{ home: {status,data}, away: {…} }`, celelalte `{ status, data }`: se taie întregul id, în ambele forme.
  const droppable = (e) => e && (e.status === 'ok' || e.home?.status === 'ok' || e.away?.status === 'ok');
  const cut = (id) => {
    const e = clean[id];
    clean[id] = e.status ? { ...mark } : Object.fromEntries(Object.entries(e).map(([side, v]) => [side, v?.status === 'ok' ? { ...mark } : v]));
    dropped.push(id);
  };
  for (const id of ROUTES_DROP_ORDER) {
    if (size() <= ROUTES_MAX_BYTES) break;
    if (droppable(clean[id])) cut(id);
  }
  // Rezerva: dacă tot nu încape, se taie restul, cel mai mare întâi (marcat, nu tăcut).
  while (size() > ROUTES_MAX_BYTES) {
    const rest = Object.keys(clean).filter((id) => id !== 'dropped' && droppable(clean[id]) && !dropped.includes(id) && !(clean[id].truncated))
      .sort((x, y) => JSON.stringify(clean[y]).length - JSON.stringify(clean[x]).length);
    if (!rest.length) break;
    cut(rest[0]);
  }
  if (size() > ROUTES_MAX_BYTES) throw new Error(`blocul routes are ${size()} B (plafon ${ROUTES_MAX_BYTES}) chiar după ce s-au scos ${dropped.join(', ') || 'nimic'}: scurtează-l în src/bot/routeCollect.js`);
  return dropped.length ? { ...clean, dropped } : clean;
}

export const FOOTYSTATS_MAX_BYTES = 12 * 1024;
/** Blocul `footystats` al fișei: `{ available: false, reason }` când nu există, altfel blocul curățat; peste plafon = eroare, nu tăiere tăcută. */
export function footystatsSheet(fs) {
  if (!fs || fs.available === false || fs.ok === false) return { available: false, reason: fs?.reason ?? 'FootyStats indisponibil pentru meci' };
  const clean = scrubMarketText(fs);
  const bytes = Buffer.byteLength(JSON.stringify(clean));
  if (bytes > FOOTYSTATS_MAX_BYTES) throw new Error(`blocul footystats are ${bytes} B (plafon ${FOOTYSTATS_MAX_BYTES}): scurtează-l în src/bot/footystats.js, nu aici`);
  return { available: true, ...clean };
}

// Serverul scoate din dosarul consiliului doar cheile de cote; proza („odds of 1.96”, „bookmakers
// see Inter as favourites”) trecea. Se taie propozițiile de piață înainte de trimitere.
// Delimitare pe litere, nu \b: „cotă” și „piață” se termină în diacritice, iar codurile (MODEL_ONLY_EDGE) rămân.
// „Over 2.5 at 1.3” / „@1.97”: cota fără cuvântul „odds” (1 ian 2027); „at 1.3 goals per game” rămâne.
const MARKET_PROSE = /(?<![\p{L}_])(odds|bookmakers?|bookies?|bet(s|ting)?|favou?rites?|priced|prices? (of|at)|edge|pari(u|ul|uri|urile)|cot(a|ă|e(?!\s+d['’])|ei|ele)|piaț(a|ă|ei|ele))(?![\p{L}_])|\d\.\d\d to win|(?<![\p{L}_])at\s+\d{1,2}\.\d{1,2}(?![\d%])(?!\s*(?:per|a|an|goals?|xg|points?|on average)(?![\p{L}]))|@\s*\d{1,2}\.\d/iu;
const fromMarket = (x) => x?.source === 'piață';
export function scrubMarketText(v) {
  if (Array.isArray(v)) return v.filter((x) => !fromMarket(x)).map(scrubMarketText).filter((x) => x !== '');
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrubMarketText(x)]));
  if (typeof v !== 'string' || /^https?:\/\/\S+$/.test(v) || !MARKET_PROSE.test(v)) return v;
  return v.split(/(?<=[.!?])\s+|\n+/).filter((s) => !MARKET_PROSE.test(s)).join(' ').trim();
}

const attemptsOf = (tried, at) => (tried ?? []).filter((u) => URL_RE.test(u)).map((url) => ({ url, at }));
const unavailable = (agentId, reason, tried, at) => {
  const attempts = attemptsOf(tried, at);
  if (!attempts.length) throw new Error(`„unavailable" cere paginile deschise (tried[]): ${reason}`);
  return step(agentId, 'unavailable', { reason: need(reason, 'motivul'), attempts });
};

export function scores24Step(e, { at, agentId = 'scores24' }) {
  need(e, 'intrarea scores24 a meciului');
  if (e.found === false) return unavailable(agentId, e.reason ?? 'pagina nu există pe scores24', e.tried, at);
  const { fotmob, ...rest } = e;
  const raw = scrubMarketText(rest);
  return step(agentId, 'ok', { payload: { url: need(e.url, 'url'), match_date: need(e.match_date, 'match_date'),
    odds_1x2: e.odds_1x2 ?? null, picks: raw.picks ?? [], editor_pick: raw.editor_pick ?? null,
    news: raw.news ?? (raw.news_summary ? [raw.news_summary] : []), raw } });
}

const names = (side) => (side?.starters ?? []).map((p) => (typeof p === 'string' ? p : p?.name)).filter(Boolean);

const num = (x) => (Number.isFinite(Number(x)) && x !== null && x !== '' ? Number(x) : null);
export function lineupOf(fm) {
  return { lineup_type: fm.lineup_type ?? 'unknown',
    // Valoarea XI-ului sub nume fără „market": serverul scoate din dosarul consiliului orice cheie cu „market"
    // (cheile de cote), deci `starters_market_value` din FotMob nu ajungea la consiliu (19–20 dec 2026).
    home: { formation: fm.home?.formation || null, starters: names(fm.home), squad_value_eur: num(fm.home?.starters_market_value), average_age: num(fm.home?.average_age) },
    away: { formation: fm.away?.formation || null, starters: names(fm.away), squad_value_eur: num(fm.away?.starters_market_value), average_age: num(fm.away?.average_age) } };
}

/**
 * Lotul estimativ FootyStats în forma `lineup` a alertei. `lineup_type` e `last_xi` (enumul schemei de alertă e închis):
 * e XI-ul din ultimul meci; `estimated` / `basis` îl arată ca estimare, iar `lineupRisk` nu exclude pe el.
 */
export function lineupFromEstimate(block) {
  const e = block?.estimated_lineup;
  if (!e || (!e.home?.starters?.length && !e.away?.starters?.length)) return null;
  const side = (x) => ({ formation: null, starters: x?.starters ?? [], estimated: true });
  return { lineup_type: 'last_xi', basis: 'footystats_previous_match', estimated: true, home: side(e.home), away: side(e.away) };
}

export function fotmobStep(e, { at, agentId = 'fotmob' }) {
  const fm = need(e?.fotmob, 'blocul fotmob');
  if (!fm.ok) return unavailable(agentId, fm.reason, fm.tried ?? [fm.url], at);
  // Pagina există, dar echipele nu sunt încă publicate: e „indisponibil", nu o greșeală de salvare.
  // Cu `lineup_type` pus, extractorul avea XI-ul: lipsa lui înseamnă ieșire tăiată, nu pagină fără echipe.
  if (!fm.home?.starters && !fm.away?.starters && fm.url && ['unknown', undefined, null].includes(fm.lineup_type)) return unavailable(agentId, 'FotMob deschis, dar fără XI publicat', [fm.url], at);
  // Extractorul se salvează întreg: fără `starters` nu există bază pentru rotație.
  need(fm.home?.starters, 'fotmob.home.starters (salvează ieșirea extractorului întreagă)');
  need(fm.away?.starters, 'fotmob.away.starters (salvează ieșirea extractorului întreagă)');
  return step(agentId, 'ok', { payload: { url: need(fm.url, 'fotmob.url'), kickoff_utc: need(fm.kickoff_utc, 'fotmob.kickoff_utc'),
    home_name: need(fm.home.name, 'fotmob.home.name'), away_name: need(fm.away.name, 'fotmob.away.name'),
    lineup: lineupOf(fm), unavailable: [...(fm.home.unavailable ?? []), ...(fm.away.unavailable ?? [])], raw: scrubMarketText(fm) } });
}

export function newsStep(e, { agentId = 'news' } = {}) {
  need(e, 'intrarea de presă a meciului');
  // Fiecare absență și rotație cu pagina deschisă de agent; nimic împrumutat de la scores24 / FotMob.
  const src = (x) => need([x.source_url, x.source].find((u) => URL_RE.test(u ?? '')), 'source_url pe absență / rotație');
  const searched = (e.news_tried ?? []).filter((u) => URL_RE.test(u));
  let summary = e.news_summary;
  if (!summary) {
    need(e.news_reason, 'news_summary, sau news_reason cu news_tried[]');
    if (!searched.length) throw new Error('news_reason cere news_tried[] cu paginile căutate');
    summary = `${e.news_reason} (căutat: ${searched.join(', ')})`;
  }
  return step(agentId, 'ok', { payload: {
    summary: scrubMarketText(summary) || 'fără informații de lot în sursele deschise',
    absences: (e.absences ?? []).map((a) => ({ team: a.team, player: a.player, status: a.status, key: Boolean(a.key), source_url: src(a) })),
    rotation: (e.rotation ?? []).map((r) => ({ team: r.team, level: r.level, ...(Number.isInteger(r.changes) ? { changes: r.changes } : {}), source_url: src(r) })),
  } });
}

/** Cotele din toate sursele reale, fiecare cu ora citirii. */
export function oddsStep({ candidate, external = null, manual = null, bet365 = null, playerElo = null, footystats = null, at, agentId = 'odds' }) {
  const home = URL_RE.test(external?.url ?? '') ? external.url : null;
  const offers = collectOdds({ candidate, external, fiveDollar: bet365, manualOdds: manual?.odds ? manual : null, footystats,
    names: { home: candidate?.match?.home, away: candidate?.match?.away } })
    .filter((o) => !o.estimated)
    .map((o) => ({ bookmaker: String(o.source), selection: o.selection, odds: o.odds, url: /scores24/.test(o.source) ? home : null, at: o.at ?? at }));
  const has = (re) => offers.some((o) => re.test(o.selection));
  if (has(/^[1X2]$/) && has(/^(Over|Under) |^BTTS /)) return step(agentId, 'ok', { payload: { offers, bet365, playerelo: playerElo } });
  const attempts = attemptsOf(manual?.tried ?? external?.tried, at);
  if (!manual?.unavailable || !attempts.length) throw new Error('lipsesc cote 1X2 sau pe goluri: scrie-le în odds-<data>.json, ori { "unavailable": "<motiv>", "tried": [url] }');
  return step(agentId, 'unavailable', { reason: manual.unavailable, attempts, payload: { offers, bet365, playerelo: playerElo } });
}

export function marketsBody(record, agentId = 'matrix') {
  return { agent_id: agentId, rows: record.markets.map((m) => ({
    selection: m.selection,
    // `prob_eval` null = nicio sursă reală: o `lower_only` rămasă singură ar contrazice min(prob_by_source) de pe server.
    prob_by_source: m.prob_eval === null ? {} : Object.fromEntries(Object.entries(m.probs ?? {}).filter(([, v]) => Number.isFinite(v))),
    prob_eval: m.prob_eval, odds: m.odds > 1 ? m.odds : 0, odds_source: m.odds_source ?? null,
    ev: m.ev_pct === null || m.ev_pct === undefined ? null : Math.round(m.ev_pct * 10) / 1000,
    verdict: m.verdict, reason: (m.reasons ?? []).join('; '),
  })) };
}

/** Din rezultatul composeShortlist în corpul cererii. */
export function shortlistBody(c) {
  const row = (p, i, reserve) => ({ slug: p.slug, selection: p.selection, rank: i + 1, is_reserve: reserve, prob: p.prob,
    council_prob: need(p.council_prob, 'council_prob'), model_probs: p.model_probs ?? [], odds: p.odds > 1 && !p.odds_estimated ? p.odds : 0,
    odds_source: p.odds > 1 && !p.odds_estimated ? p.odds_source ?? null : null, unvalidated: Boolean(p.unvalidated) });
  return { rows: [...c.shortlist.map((p, i) => row(p, i, false)), ...c.reserves.map((p, i) => row(p, c.shortlist.length + i, true))],
    excluded: (c.excluded ?? []).map((x) => ({ slug: x.slug, selection: x.selection, reason: x.reason })) };
}
