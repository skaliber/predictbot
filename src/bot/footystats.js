/**
 * FootyStats prin PredictCamp (spec 004, contract 173): normalizatori puri.
 *
 * Intrare: răspunsurile brute ale `/matches/{slug}/data`, `/matches/{slug}/odds` și ale meciurilor
 * precedente. Ieșire: un bloc `footystats` FĂRĂ cote (merge în fișa meciului, deci la consiliu,
 * validatori, votanți orbi și SubQ) și `offers[]` (merg doar în pasul `odds` și în matricea de piețe).
 *
 * Reguli (constituția I + spec 004):
 *  - doar ce se știa înainte de start: xG / PPG / potențiale din ultimul snapshot cu `fetched_at` < start;
 *    `xg.home/away` (post-meci) nu intră niciodată;
 *  - forma vine din `team_form` ca „acum" (`as_of`): o fereastră cu `last_match_at` ≥ start se respinge;
 *  - cote: doar rânduri cu `recorded_before_kickoff !== false`, preț > 1, `fetched_at` < start;
 *  - lotul din meciul precedent e ESTIMARE (`estimated: true`), nu echipă oficială.
 */
import { scoreMatrix, marketsFromMatrix } from '../models/poisson.js';

export const SOURCE = 'footystats';
export const LINEUP_TYPE = 'estimated_previous_match';
export const FORM_WINDOWS = [5, 6, 10];

const num = (x) => (x === null || x === undefined || x === '' ? null : Number.isFinite(Number(x)) ? Number(x) : null);
const r2 = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);
const ts = (iso) => { const t = Date.parse(iso ?? ''); return Number.isFinite(t) ? t : null; };

/** Cheia FootyStats (`<cheie>_<overall|home|away>`) → numele din fișă. */
export const FORM_KEYS = {
  matches: 'seasonMatchesPlayed',
  ppg: 'seasonPPG',
  scored_avg: 'seasonScoredAVG',
  conceded_avg: 'seasonConcededAVG',
  xg_for_avg: 'xg_for_avg',
  xg_against_avg: 'xg_against_avg',
  btts_pct: 'seasonBTTSPercentage',
  over25_pct: 'seasonOver25Percentage',
  clean_sheet_pct: 'seasonCSPercentage',
  corners_avg: 'cornersAVG',
  corners_total_avg: 'cornersTotalAVG',
};

/** Potențialele FootyStats păstrate (procente, 0–100) și numele lor de selecție. */
export const POTENTIAL_KEYS = {
  'Over 0.5': 'o05_potential', 'Over 1.5': 'o15_potential', 'Over 2.5': 'o25_potential', 'Over 3.5': 'o35_potential', 'Over 4.5': 'o45_potential',
  'Under 0.5': 'u05_potential', 'Under 1.5': 'u15_potential', 'Under 2.5': 'u25_potential', 'Under 3.5': 'u35_potential', 'Under 4.5': 'u45_potential',
  'BTTS Yes': 'btts_potential',
};

/** Furnizorul ascunde câmpurile fără scope admin: fără ele nu există xG / formă / cote. */
export const adminScopeMissing = (body) => body?.provider_fields === 'admin_scope_only';

/** Ultimul snapshot dinainte de start (`prematch_snapshots` e vechi → nou). */
export function lastSnapshotBefore(snapshots, kickoffMs) {
  if (kickoffMs === null) return null;
  const ok = (Array.isArray(snapshots) ? snapshots : []).filter((s) => ts(s?.fetched_at) !== null && ts(s.fetched_at) < kickoffMs);
  return ok.length ? ok.reduce((a, b) => (ts(b.fetched_at) >= ts(a.fetched_at) ? b : a)) : null;
}

/**
 * xG, PPG și potențiale de dinaintea startului. `null` unde furnizorul nu are cifra (xG ≤ 0 = nenregistrat).
 */
export function prematchBlock(data) {
  if (!data) return { ok: false, reason: 'meciul lipsește din FootyStats (404)' };
  if (adminScopeMissing(data)) return { ok: false, reason: 'cheia nu are scope admin: câmpurile de furnizor (xG, formă, cote) lipsesc' };
  const ko = ts(data.kickoff_utc);
  if (ko === null) return { ok: false, reason: 'fără ora de start: nu pot verifica ce e dinaintea ei' };
  const snap = lastSnapshotBefore(data.prematch_snapshots, ko);
  const pos = (x) => { const v = num(x); return v !== null && v > 0 ? v : null; };
  // Fără snapshot, rândul meciului: doar `prematch_*` (niciodată `xg.home/away`).
  const xgRow = data.xg ?? {};
  const xgHome = pos(snap?.xg_home) ?? (snap ? null : pos(xgRow.prematch_home));
  const xgAway = pos(snap?.xg_away) ?? (snap ? null : pos(xgRow.prematch_away));
  const ppgSrc = snap?.ppg ?? (snap ? null : data.ppg) ?? null;
  const potSrc = snap?.potentials ?? (snap ? null : data.potentials) ?? null;
  const ppg = ppgSrc ? {
    home: num(ppgSrc.pre_match_home_ppg ?? ppgSrc.home_ppg), away: num(ppgSrc.pre_match_away_ppg ?? ppgSrc.away_ppg),
    home_overall: num(ppgSrc.pre_match_teamA_overall_ppg), away_overall: num(ppgSrc.pre_match_teamB_overall_ppg),
  } : null;
  const potentials = potSrc ? {
    ...Object.fromEntries(Object.entries(POTENTIAL_KEYS).map(([sel, k]) => [sel, num(potSrc[k])]).filter(([, v]) => v !== null && v >= 0 && v <= 100)),
    ...(num(potSrc.avg_potential) !== null ? { avg_goals: num(potSrc.avg_potential) } : {}),
    ...(num(potSrc.corners_potential) !== null ? { corners: num(potSrc.corners_potential) } : {}),
    ...(num(potSrc.cards_potential) !== null ? { cards: num(potSrc.cards_potential) } : {}),
  } : null;
  // Fără snapshot, rândul meciului n-are oră: se arată, dar `verified: false` îl ține departe de decizie.
  const xg = xgHome !== null && xgAway !== null ? { home: xgHome, away: xgAway, source: snap ? 'snapshot' : 'match', verified: Boolean(snap), at: snap?.fetched_at ?? null } : null;
  return {
    ok: Boolean(xg || ppg || potentials),
    ...(xg || ppg || potentials ? {} : { reason: 'fără xG, PPG sau potențiale dinaintea startului' }),
    xg, ppg, potentials: potentials && Object.keys(potentials).length ? potentials : null,
    snapshot_at: snap?.fetched_at ?? null,
    // PPG și potențialele fără snapshot nu au oră: se arată, dar nu intră în probabilități (pot fi recalculate după meci).
    potentials_verified: Boolean(snap && potentials),
    ppg_verified: Boolean(snap && ppg),
    referee: data.referee?.name ? { fs_referee_id: data.referee.fs_referee_id ?? null, name: data.referee.name } : null,
    schedule: data.schedule ? { game_week: data.schedule.game_week ?? null, season_label: data.schedule.season_label ?? null } : null,
  };
}

/** O fereastră de formă, cu cheile curate; `venue` = cifrele de pe terenul acestei echipe (acasă / deplasare). */
function formRow(row, side) {
  const st = row.stats ?? {};
  const at = (suffix) => Object.fromEntries(Object.entries(FORM_KEYS).map(([k, base]) => [k, num(st[`${base}_${suffix}`])]));
  return { window: row.window, home_away: row.home_away ?? 0, as_of: row.as_of ?? null, last_match_at: row.last_match_at ?? null,
    overall: at('overall'), venue: at(side === 'home' ? 'home' : 'away'), venue_of: side };
}

/**
 * Formele pre-meci ale ambelor echipe. O fereastră cu `last_match_at` ≥ start e din viitor (meciul a fost deja jucat
 * când s-a citit): se respinge cu motiv, nu se folosește.
 */
export function formWindows(data) {
  const ko = ts(data?.kickoff_utc);
  const out = { home: [], away: [], rejected: [] };
  for (const side of ['home', 'away']) {
    for (const row of data?.team_form?.[side] ?? []) {
      if (!FORM_WINDOWS.includes(row.window)) continue;
      const last = ts(row.last_match_at);
      if (ko === null) { out.rejected.push({ side, window: row.window, reason: 'fără ora de start' }); continue; }
      if (last === null) { out.rejected.push({ side, window: row.window, reason: 'fără last_match_at: nu pot verifica că e dinaintea startului' }); continue; }
      if (last >= ko) { out.rejected.push({ side, window: row.window, reason: `last_match_at ${row.last_match_at} ≥ start (scurgere din viitor)` }); continue; }
      out[side].push(formRow(row, side));
    }
  }
  return out;
}

/** Cota unei case → selecția fluxului. */
const BOOK_RESULT = { Home: '1', Draw: 'X', Away: '2' };
const AVG_RESULT = { 1: '1', x: 'X', 2: '2' };
const AVG_DC = { '1x': '1X', x2: 'X2', 12: '12' };
const LINE = { '05': 0.5, '15': 1.5, '25': 2.5, '35': 3.5, '45': 4.5 };
const BEST_BOOKS = ['bet365', 'Pinnacle'];

/**
 * Cotele reale din `/matches/{slug}/odds`, în forma `offers` a pasului `odds`:
 * `{ bookmaker, selection, odds, at }`. Medie + casele de referință (bet365, Pinnacle) + cea mai bună cotă.
 */
export function oddsOffers(odds, { kickoff = odds?.kickoff_utc, now = null, maxAgeH = 36, withReference = false } = {}) {
  const nowMs = now === null ? null : ts(now);
  if (!odds || adminScopeMissing(odds)) return withReference ? { offers: [], reference: [] } : [];
  const ko = ts(kickoff);
  const valid = (r) => r && num(r.price) > 1 && r.recorded_before_kickoff === true && ts(r.fetched_at) !== null && ko !== null && ts(r.fetched_at) < ko
    && (nowMs === null || nowMs - ts(r.fetched_at) <= maxAgeH * 3600e3);
  const out = [];
  const reference = [];
  const add = (bookmaker, selection, price, at) => out.push({ bookmaker, selection, odds: Math.round(Number(price) * 100) / 100, at });
  // Media caselor nu e un preț la care se poate paria: rămâne referință (nu dă EV, nu e „cea mai bună cotă reală").
  for (const r of odds.average ?? []) {
    if (!valid(r)) continue;
    const add = (bookmaker, selection, price, at) => reference.push({ bookmaker, selection, odds: Math.round(Number(price) * 100) / 100, at });
    const src = 'footystats:medie';
    if (r.market === 'ft_result' && AVG_RESULT[r.selection]) add(src, AVG_RESULT[r.selection], r.price, r.fetched_at);
    else if (r.market === 'doublechance' && AVG_DC[r.selection]) add(src, AVG_DC[r.selection], r.price, r.fetched_at);
    else if (r.market === 'btts' && ['yes', 'no'].includes(r.selection)) add(src, `BTTS ${r.selection === 'yes' ? 'Yes' : 'No'}`, r.price, r.fetched_at);
    else {
      const m = /^ft_total_(\d+)$/.exec(r.market);
      if (m && LINE[m[1]] !== undefined && ['over', 'under'].includes(r.selection)) add(src, `${r.selection === 'over' ? 'Over' : 'Under'} ${LINE[m[1]]}`, r.price, r.fetched_at);
    }
  }
  const byBook = new Map(); // selecție → cea mai bună (casă, preț, ora)
  for (const r of odds.bookmakers ?? []) {
    if (!valid(r)) continue;
    let sel = null;
    if (r.market === 'FT Result') sel = BOOK_RESULT[r.selection] ?? null;
    else if (r.market === 'Goals Over/Under') { const m = /^(Over|Under) (\d+(?:\.\d+)?)$/.exec(r.selection); sel = m && Object.values(LINE).includes(Number(m[2])) ? `${m[1]} ${Number(m[2])}` : null; }
    else if (r.market === 'Both Teams To Score') sel = ['Yes', 'No'].includes(r.selection) ? `BTTS ${r.selection}` : null;
    if (!sel) continue;
    if (BEST_BOOKS.includes(r.bookmaker)) add(`footystats:${r.bookmaker}`, sel, r.price, r.fetched_at);
    const cur = byBook.get(sel);
    if (!cur || num(r.price) > cur.price) byBook.set(sel, { book: r.bookmaker, price: num(r.price), at: r.fetched_at });
  }
  for (const [sel, b] of byBook) if (!BEST_BOOKS.includes(b.book)) add(`footystats:${b.book}`, sel, b.price, b.at);
  return withReference ? { offers: out, reference } : out;
}

/**
 * Lotul estimativ al unei echipe: titularii din ultimul ei meci terminat dinaintea startului.
 * @param {object} prev     `/matches/{slug}/data` al meciului precedent
 * @param {number} teamId   `fs_team_id` al echipei în meciul analizat
 * @param {{kickoff, competition?, leagueId?}} ctx   meciul analizat
 */
export function estimatedLineup(prev, teamId, { kickoff, leagueId = null } = {}) {
  if (!prev || adminScopeMissing(prev)) return null;
  const side = prev.home?.fs_team_id === teamId ? 'home' : prev.away?.fs_team_id === teamId ? 'away' : null;
  if (!side) return null;
  const lu = prev.lineups?.[side] ?? { starters: [], bench: [] };
  const starters = (lu.starters ?? []).filter((p) => p?.name);
  const byId = new Map((lu.starters ?? []).map((p) => [p.fs_player_id, p.name]));
  const subs = (lu.bench ?? []).filter((p) => p?.replaced_fs_player_id && p.name)
    .map((p) => ({ in: p.name, out: byId.get(p.replaced_fs_player_id) ?? null }));
  const reds = (prev.events ?? []).filter((e) => e.kind === 'card' && e.side === side && /red/i.test(e.detail ?? '') && e.player_name).map((e) => e.player_name);
  const prevMs = ts(prev.kickoff_utc);
  const koMs = ts(kickoff);
  if (prevMs !== null && koMs !== null && prevMs >= koMs) return null;
  const rest = prevMs !== null && koMs !== null ? r2((koMs - prevMs) / 86400000) : null;
  const caveats = [];
  const sameLeague = leagueId === null || prev.league?.public_id === leagueId;
  if (!sameLeague) caveats.push(`ultimul meci e din altă competiție (${prev.league?.name ?? '?'}): rotația la acest meci e posibilă`);
  if (starters.length < 11) caveats.push(`${starters.length} titulari în sursă (sub 11): lot incomplet`);
  if (rest !== null && rest < 3.5) caveats.push(`pauză de ${rest} zile: rotație probabilă`);
  if (reds.length) caveats.push(`cartonaș roșu în acel meci (${reds.join(', ')}): posibil suspendat`);
  if (prev.status && prev.status !== 'complete') caveats.push(`meciul sursă are statusul „${prev.status}"`);
  return {
    lineup_type: LINEUP_TYPE, estimated: true, source: SOURCE,
    team: prev[side]?.name ?? null,
    from_match: { slug: prev.slug ?? null, date: prev.kickoff_utc ?? null, competition: prev.league?.name ?? null, same_competition: sameLeague,
      home_away: side, score: prev.score ? `${prev.score.home ?? '?'}-${prev.score.away ?? '?'}` : null },
    rest_days: rest,
    formation: null, // FootyStats nu dă așezarea
    starters: starters.map((p) => p.name),
    starters_detail: starters.map((p) => ({ name: p.name, shirt: p.shirt ?? null, fs_player_id: p.fs_player_id ?? null })),
    bench: (lu.bench ?? []).filter((p) => p?.name).map((p) => p.name),
    substitutions: subs,
    red_cards: reds,
    caveats,
  };
}

/** Din meciurile unei echipe (`/teams/{slug}/stats`), ultimul terminat înaintea startului. */
export function previousMatchSlug(teamStats, kickoff) {
  const ko = ts(kickoff);
  const done = (teamStats?.matches ?? []).filter((m) => m?.slug && m.status === 'FINISHED' && ts(m.match_date) !== null && (ko === null || ts(m.match_date) < ko));
  if (!done.length) return null;
  return done.reduce((a, b) => (ts(b.match_date) > ts(a.match_date) ? b : a)).slug;
}

/** Probabilitățile 1X2 / Peste-Sub / BTTS dintr-o pereche xG (Poisson independent; xG pre-meci = λ). */
export function xgProbs(xgHome, xgAway) {
  if (!(xgHome > 0) || !(xgAway > 0)) return null;
  const m = scoreMatrix(xgHome, xgAway, 10);
  const k = marketsFromMatrix(m);
  let o05 = 0, o45 = 0;
  for (let x = 0; x < m.length; x += 1) for (let y = 0; y < m.length; y += 1) { if (x + y > 0.5) o05 += m[x][y]; if (x + y > 4.5) o45 += m[x][y]; }
  const over = { 0.5: o05, 1.5: k.over15, 2.5: k.over25, 3.5: k.over35, 4.5: o45 };
  const out = { '1': k.home_win, X: k.draw, '2': k.away_win, '1X': k.home_win + k.draw, X2: k.draw + k.away_win, '12': k.home_win + k.away_win,
    'BTTS Yes': k.btts_yes, 'BTTS No': k.btts_no };
  for (const [l, p] of Object.entries(over)) { out[`Over ${l}`] = p; out[`Under ${l}`] = 1 - p; }
  return out;
}

/** Probabilitatea (fracție) FootyStats-xG pentru o selecție, sau `null`. */
export function xgProbFor(fs, selection) {
  const x = fs?.prematch?.xg;
  const p = x?.verified ? xgProbs(x.home, x.away)?.[selection] : null;
  return Number.isFinite(p) ? p : null;
}

/** Procentul FootyStats (potențial) pentru o selecție, ca fracție, sau `null`. */
export function potentialProbFor(fs, selection) {
  if (!fs?.prematch?.potentials_verified) return null;
  const v = fs?.prematch?.potentials?.[selection];
  return Number.isFinite(v) ? v / 100 : null;
}

/**
 * Blocul unui meci, fără cote. `parts`: { data, odds, prevHome, prevAway, errors }.
 * Cotele rămân separat (`offers`): consiliul pornește din date.
 */
export function buildMatchEntry({ slug, data, odds = null, prevHome = null, prevAway = null, errors = {}, now = null }) {
  if (!data) return { slug, ok: false, reason: errors.data ?? 'meciul nu există în FootyStats', block: null, offers: [], reference: [], errors };
  if (adminScopeMissing(data)) return { slug, ok: false, reason: 'cheia nu are scope admin: fără xG, formă și cote', block: null, offers: [], reference: [], errors };
  const ko = data.kickoff_utc;
  const prematch = prematchBlock(data);
  const form = formWindows(data);
  const leagueId = data.league?.public_id ?? null;
  const lineups = {
    home: estimatedLineup(prevHome, data.home?.fs_team_id, { kickoff: ko, leagueId }),
    away: estimatedLineup(prevAway, data.away?.fs_team_id, { kickoff: ko, leagueId }),
  };
  const { offers, reference } = oddsOffers(odds, { kickoff: ko, now, withReference: true });
  // Textul de piață se taie la trimitere (detailStep / matchDetail): aici modulul rămâne fără dependențe de flux.
  const block = ({
    source: SOURCE, fs_match_id: data.fs_match_id ?? null, kickoff_utc: ko,
    teams: { home: { name: data.home?.name ?? null, fs_team_id: data.home?.fs_team_id ?? null, slug: data.home?.slug ?? null },
      away: { name: data.away?.name ?? null, fs_team_id: data.away?.fs_team_id ?? null, slug: data.away?.slug ?? null } },
    prematch, form: { home: form.home, away: form.away, rejected: form.rejected, note: 'formă citită „acum" (as_of), nu point-in-time; ferestrele cu meci după start sunt respinse' },
    estimated_lineup: lineups,
  });
  const any = prematch.ok || form.home.length || form.away.length || lineups.home || lineups.away;
  return { slug, ok: Boolean(any), ...(any ? {} : { reason: 'FootyStats n-are nimic pre-meci pentru acest meci' }), block, offers, reference, errors };
}

export default { SOURCE, LINEUP_TYPE, FORM_KEYS, POTENTIAL_KEYS, adminScopeMissing, lastSnapshotBefore, prematchBlock, formWindows, oddsOffers,
  estimatedLineup, previousMatchSlug, xgProbs, xgProbFor, potentialProbFor, buildMatchEntry };
