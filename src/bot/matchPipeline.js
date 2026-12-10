/**
 * Pipeline-ul /bets pe meci: fiecare meci din slate trece prin aceleași etape,
 * iar rezultatul e un JSON per meci (etapele cu starea lor, contextul și
 * matricea completă de piețe din `marketMatrix.js`).
 *
 * Regula utilizatorului (10 dec 2026): „să treacă prin etape la fiecare meci,
 * să evalueze tot și să-i facă un JSON, ca să nu fie ignorat". De aici:
 *   - toate meciurile raportului, nu doar `verify_list`;
 *   - o etapă lipsă (`missing`) blochează panelul; o sursă care chiar nu are
 *     date se marchează `unavailable`, cu motiv, și nu blochează;
 *   - pick-urile pentru panel se generează din matrice (`picksFromRecords`),
 *     iar `picksCoverage` refuză un fișier de pick-uri căruia îi lipsesc candidați.
 */
import { marketMatrix } from './marketMatrix.js';

export const STAGES = ['engine', 'detail', 'granular', 'scores24', 'fotmob', 'news', 'odds_1x2', 'odds_goals', 'bet365', 'playerelo'];
/** Etapele care pot lipsi fără să blocheze: bugete mici, rulează doar pe lista scurtă. */
export const OPTIONAL_STAGES = new Set(['bet365', 'playerelo']);
/** Etapele de browser: după start nu mai au rost. */
const BROWSER_STAGES = new Set(['scores24', 'fotmob', 'news', 'odds_goals']);

const st = (status, reason = null) => ({ status, reason });
const GOAL_LINE = /^(Over|Under) \d|^BTTS /;

/**
 * Starea fiecărei etape pentru un meci.
 * @param {object} a  { candidate, detail, external, fiveDollar, playerElo, manualOdds, offers, now }
 */
export function stageStatus({ candidate = null, detail = null, external = null, fiveDollar = null, playerElo = null, manualOdds = null, offers = [], now = null } = {}) {
  const s = {};
  s.engine = candidate ? st('ok') : st('missing', 'meciul nu e în raportul motorului');

  if (!detail) s.detail = st('missing', 'lipsește din matchDetail — rulează matchDetail --all sau --slugs=<slug>');
  else if (detail.error) s.detail = st('missing', `matchDetail: ${detail.error}`);
  else {
    const errs = Object.entries(detail.errors ?? {});
    s.detail = errs.length ? st('partial', `endpoint-uri eșuate: ${errs.map(([k, v]) => `${k} ${v}`).join(', ')}`) : st('ok');
  }

  const src = detail?.granular_source;
  if (!detail || detail.error) s.granular = st('missing', 'fără fișă');
  else if (src === 'predictcamp' || src === 'scores24') s.granular = st('ok', src === 'scores24' ? 'rezerva scores24 (brut)' : null);
  else if (/^scores24 negăsit/.test(detail.granular_fallback_note ?? '')) s.granular = st('unavailable', detail.granular_fallback_note);
  else s.granular = st('missing', `granular ${src ?? 'lipsă'} — extrage forma de pe scores24 (Pasul 1b)${detail.granular_fallback_note ? `: ${detail.granular_fallback_note}` : ''}`);

  if (!external) s.scores24 = st('missing', 'lipsește din scores24-<data>.json');
  else if (external.found === false) s.scores24 = external.reason || external.tried?.length
    ? st('unavailable', external.reason ?? `negăsit (căutat: ${external.tried.join(', ')})`)
    : st('missing', 'found:false fără motiv și fără `tried`');
  else s.scores24 = st('ok');

  const fm = external?.fotmob;
  if (!fm) s.fotmob = st('missing', 'lipsește blocul fotmob');
  else if (fm.ok) s.fotmob = st('ok', fm.lineup_type ? `echipe: ${fm.lineup_type}` : null);
  else s.fotmob = fm.reason ? st('unavailable', fm.reason) : st('missing', 'fotmob ok:false fără motiv');

  if (external?.found !== false && (external?.news_found || external?.news_summary)) s.news = st('ok');
  else if (external?.news_found === false || external?.news_reason) s.news = st('unavailable', external?.news_reason ?? 'pagina scores24 n-are știri');
  else s.news = st('missing', 'fără știri / absențe citite');

  const has = (re) => offers.some((o) => re.test(o.selection) && !o.estimated);
  s.odds_1x2 = has(/^[1X2]$/) ? st('ok') : st('unavailable', 'nicio cotă 1X2 (PredictCamp, scores24, Bet365)');
  if (has(GOAL_LINE)) s.odds_goals = st('ok', manualOdds ? `și ${manualOdds.source ?? 'manual'}` : null);
  else if (manualOdds?.unavailable) s.odds_goals = st('unavailable', manualOdds.unavailable);
  else s.odds_goals = st('missing', 'nicio cotă pe goluri — citește liniile Sub/Peste și BTTS la casă în odds-<data>.json, sau scrie { "unavailable": "<motiv>" }');

  if (fiveDollar?.found) s.bet365 = st('ok');
  else if (fiveDollar) s.bet365 = st('unavailable', fiveDollar.reason ?? fiveDollar.status ?? 'negăsit');
  else s.bet365 = st('skipped', 'nu e pe lista scurtă (buget 60/oră)');
  if (playerElo && playerElo.found !== false) s.playerelo = st('ok', playerElo.lineup ? 'cu echipele' : 'provizoriu');
  else if (playerElo) s.playerelo = st('unavailable', playerElo.reason ?? 'negăsit');
  else s.playerelo = st('skipped', 'nu e pe lista scurtă (buget 500/lună)');

  // După start, browserul nu mai aduce nimic util: lipsa devine „unavailable".
  const ko = candidate?.match?.kickoff ? Date.parse(candidate.match.kickoff) : NaN;
  if (now && Number.isFinite(ko) && ko <= now) {
    for (const k of BROWSER_STAGES) if (s[k].status === 'missing') s[k] = st('unavailable', `meciul a început (${candidate.match.kickoff})`);
  }
  return s;
}

/** Excluderea motorului pe pick-ul lui (doar pe selecția aia, nu pe tot meciul). */
export function engineExclusion(candidate) {
  if (!candidate?.excluded || !candidate.pick?.selection) return null;
  const codes = (candidate.flags ?? []).filter((f) => f.severity === 'exclude').map((f) => f.code);
  return { selection: candidate.pick.selection, codes: codes.length ? codes : ['exclus'] };
}

const absencesOf = (ext) => (ext?.absences ?? []).filter((a) => a.status !== 'returned');

/** Înregistrarea completă a unui meci: etape, context, matrice, rezumat. */
export function buildMatchRecord(input) {
  const { slug, candidate = null, detail = null, external = null, fiveDollar = null, playerElo = null, manualOdds = null, decision = null, now = null } = input;
  const names = candidate?.match ?? detail?.match ?? {};
  const ctx = { candidate, detail, external, fiveDollar, playerElo, manualOdds, names, engineExcluded: engineExclusion(candidate) };
  const rows = candidate || detail ? marketMatrix(ctx) : [];
  const offers = rows.flatMap((r) => r.odds_offers.map((o) => ({ ...o, selection: r.selection })));
  const stages = stageStatus({ candidate, detail, external, fiveDollar, playerElo, manualOdds, offers, now });
  const count = (v) => rows.filter((r) => r.verdict === v).length;
  const blocking = Object.entries(stages).filter(([k, v]) => v.status === 'missing' && !OPTIONAL_STAGES.has(k)).map(([k, v]) => ({ stage: k, reason: v.reason }));
  return {
    slug,
    match: names,
    stages,
    complete: blocking.length === 0,
    blocking,
    engine: candidate ? {
      tier: candidate.tier ?? null,
      pick: candidate.pick ? { selection: candidate.pick.selection, prob_pct: candidate.pick.prob_pct, odds: candidate.pick.odds ?? null } : null,
      excluded: Boolean(candidate.excluded),
      flags: (candidate.flags ?? []).map((f) => ({ code: f.code, severity: f.severity })),
      decision: decision?.decision ?? null,
      decision_reasons: decision?.reasons ?? [],
    } : null,
    context: {
      favourite: detail?.favourite ?? decision?.favourite ?? null,
      granular_source: detail?.granular_source ?? null,
      own_vs_favourite: detail?.own_vs_favourite ?? null,
      absences: absencesOf(external),
      news_summary: external?.news_summary ?? null,
      lineup_type: external?.fotmob?.lineup_type ?? null,
      rotation: external?.rotation ?? null,
    },
    markets: rows,
    summary: {
      evaluated: rows.length,
      candidat_valoare: count('candidat_valoare'),
      candidat_sigur: count('candidat_sigur'),
      fara_cota: count('fara_cota'),
      respins: count('respins'),
      neevaluat: count('neevaluat'),
    },
  };
}

/** Gate-ul: toate meciurile trebuie să aibă toate etapele obligatorii făcute. */
export function pipelineGate(records) {
  const blocking = records.flatMap((r) => r.blocking.map((b) => ({ slug: r.slug, ...b })));
  return { complete: blocking.length === 0, matches: records.length, incomplete: [...new Set(blocking.map((b) => b.slug))].length, blocking };
}

const CANDIDATE = new Set(['candidat_valoare', 'candidat_sigur']);

/** Pick-urile pentru panel: toți candidații din matrice, în formatul picks-<data>.json. */
export function picksFromRecords(records) {
  return records.flatMap((r) => r.markets.filter((m) => CANDIDATE.has(m.verdict)).map((m) => ({
    slug: r.slug,
    selection: m.selection,
    prob: m.prob_eval,
    odds: m.odds,
    label: `${r.match.home ?? '?'} – ${r.match.away ?? '?'}: ${m.selection}`,
    kind: m.verdict === 'candidat_valoare' ? 'valoare' : 'sigur',
    odds_source: m.odds_source,
    odds_estimated: m.odds_estimated,
    ev_pct: m.ev_pct,
    source: 'pipeline',
  })));
}

/**
 * Pick-urile date panelului vs candidații pipeline-ului. `missing` = candidați
 * care lipsesc din fișier (asta a fost greșeala din 10 dec); `extra` = pick-uri
 * puse de mână, fără rând candidat în matrice (permise, dar raportate).
 */
export function picksCoverage(picks, records) {
  const key = (p) => `${p.slug}|${p.selection}`;
  const have = new Set((Array.isArray(picks) ? picks : []).filter((p) => p && p.slug && p.selection).map(key));
  const want = picksFromRecords(records);
  const wantKeys = new Set(want.map(key));
  return {
    ok: want.every((p) => have.has(key(p))),
    missing: want.filter((p) => !have.has(key(p))).map((p) => ({ slug: p.slug, selection: p.selection, kind: p.kind })),
    extra: [...have].filter((k) => !wantKeys.has(k)).map((k) => { const [slug, selection] = k.split('|'); return { slug, selection }; }),
  };
}

export default { STAGES, OPTIONAL_STAGES, stageStatus, engineExclusion, buildMatchRecord, pipelineGate, picksFromRecords, picksCoverage };
