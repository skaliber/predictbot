/**
 * Cotele Bet365 din 5DollarFootballAPI, aplicate pe lista scurtă din /bets.
 *
 * Ce aduc în plus față de PredictCamp:
 *   - probabilitatea pieței pe Over/Under (scara fixă 0.5…9.5) și BTTS, unde
 *     până acum aveam doar 1X2 → legurile pe goluri pot fi comparate cu piața;
 *   - mișcarea cotei: prima cotă Bet365 (opening) vs cea curentă (closing =
 *     ultima pre-meci), ceea ce prinde știrile de lot deja prețuite.
 *
 * Același principiu ca la scores24: pick-ul NU se schimbă. Rezultatul e doar
 * prudent (`downgrade`) sau informativ (`note`). Totul aici e pur — rețeaua e
 * în src/lib/fiveDollar.js și scripts/fiveDollarOdds.js.
 */
import { devig } from '../betting/odds.js';
import { matchFixtures } from '../lib/teamMatch.js';
import { flag } from './screening.js';

/** Pragul de mișcare (pp, de-vigat) a cotei Bet365 de la deschidere, împotriva pick-ului. */
export const DRIFT_PP = 5;
/** Diferența model − piață peste care spunem explicit „suspectează modelul". */
export const MODEL_GAP_PP = 10;

const pct = (x) => `${Math.round(x * 100)}%`;
const ok = (...xs) => xs.every((x) => Number.isFinite(x) && x > 1);

/** Lista scurtă: sita (cu rezervele), apoi legurile biletelor; fiecare meci o dată. */
export function shortlist(report, { max = 8 } = {}) {
  const bySlug = new Map();
  const add = (slug, match, selection, modelProb) => {
    if (!slug || !match) return;
    if (!bySlug.has(slug)) bySlug.set(slug, { slug, home: match.home, away: match.away, kickoff: match.kickoff, league: match.league, selections: [] });
    const e = bySlug.get(slug);
    if (selection && !e.selections.some((s) => s.selection === selection)) e.selections.push({ selection, model_prob: modelProb ?? null });
  };
  for (const p of report.sieve?.play ?? []) add(p.slug, p.match, p.pick, null);
  for (const s of report.slips ?? []) for (const l of s.legs ?? []) {
    add(l.slug, l.match, l.pick?.selection, Number.isFinite(l.pick?.prob_pct) ? l.pick.prob_pct / 100 : null);
  }
  return [...bySlug.values()].filter((e) => e.kickoff).slice(0, max);
}

/**
 * Ferestre de max. 24h care acoperă toate kickoff-urile (API-ul refuză ferestre
 * mai lungi). Greedy: fiecare fereastră începe cu o oră înaintea primului meci
 * neacoperit. 48h de meciuri → 2–3 cereri, nu una per meci.
 */
export function windowsFor(items) {
  const ts = items.map((i) => Math.floor(new Date(i.kickoff).getTime() / 1000)).filter(Number.isFinite).sort((a, b) => a - b);
  const out = [];
  for (const t of ts) {
    if (out.length && t < out.at(-1)[1]) continue;
    const start = t - 3600;
    out.push([start, start + 86400]);
  }
  return out;
}

/** Fixture 5Dollar → forma pe care o înțelege matchFixtures. */
export function toFixture(f) {
  const iso = f?.kickoff_utc ?? (Number.isFinite(f?.kickoff_ts) ? new Date(f.kickoff_ts * 1000).toISOString() : null);
  return { id: f?.id, home: f?.teams?.home?.name, away: f?.teams?.away?.name, kickoff_utc: iso, date: iso?.slice(0, 10), league: f?.league?.name ?? null };
}

/** Perechi candidat ↔ fixture, după ambele echipe + ziua (±1). Ambiguu → nepotrivit, nu ghicim. */
export function pairFixtures(items, fixtures) {
  const left = items.map((i) => ({ ...i, date: new Date(i.kickoff).toISOString().slice(0, 10) }));
  const right = fixtures.map(toFixture).filter((f) => f.home && f.away && f.date);
  const { pairs } = matchFixtures(left, right);
  return new Map(pairs.map((p) => [p.left.slug, p.right]));
}

/** Din răspunsul /fixtures/{id}/odds: piețele Bet365, opening și curent (closing = ultima pre-meci). */
export function marketFromOdds(data) {
  const book = (data?.bookmakers ?? []).find((b) => b.slug === 'bet365') ?? data?.bookmakers?.[0];
  const o = book?.odds;
  if (!o) return null;
  const stage = (x, k) => x?.[k] ?? null;
  const tri = (s) => (s && ok(s.home, s.draw, s.away) ? devig([s.home, s.draw, s.away], { method: 'shin' }).fair_probabilities : null);
  const two = (a, b) => (ok(a, b) ? devig([a, b], { method: 'proportional' }).fair_probabilities : null);
  const x12 = o['1x2'];
  const ladder = {};
  for (const l of o.goal_line_fixed ?? []) {
    if (!Number.isFinite(l?.line)) continue;
    const cur = l.closing ?? l.opening;
    ladder[l.line] = {
      current: cur ? two(cur.over, cur.under) : null,
      opening: l.opening ? two(l.opening.over, l.opening.under) : null,
    };
  }
  const bt = o.btts;
  return {
    bookmaker: book.slug ?? book.name ?? null,
    x12: { current: tri(stage(x12, 'closing') ?? stage(x12, 'opening')), opening: tri(stage(x12, 'opening')), opened_at: x12?.opening?.opened_at ?? null },
    x12_odds: stage(x12, 'closing') ?? stage(x12, 'opening'),
    over_under: ladder, // { 2.5: { current: [pOver, pUnder], opening: [...] } }
    btts: {
      current: (() => { const s = bt?.closing ?? bt?.opening; return s ? two(s.yes, s.no) : null; })(),
      opening: bt?.opening ? two(bt.opening.yes, bt.opening.no) : null,
    },
  };
}

/** Probabilitatea pieței pentru selecția noastră, la etapa cerută ('current' | 'opening'). */
export function marketProb(selection, m, at = 'current') {
  if (!m) return null;
  const s = String(selection ?? '');
  const x = m.x12?.[at];
  if (x) {
    const [h, d, a] = x;
    const map = { '1': h, X: d, '2': a, '1X': h + d, X2: d + a, '12': h + a };
    if (s in map) return map[s];
  }
  let mm = s.match(/^(Over|Under) (\d+(?:\.\d+)?)$/);
  if (mm) {
    const p = m.over_under?.[Number(mm[2])]?.[at];
    return p ? (mm[1] === 'Over' ? p[0] : p[1]) : null;
  }
  mm = s.match(/^BTTS (Yes|No)$/);
  if (mm) { const p = m.btts?.[at]; return p ? (mm[1] === 'Yes' ? p[0] : p[1]) : null; }
  return null;
}

/**
 * Cântărirea pe Bet365 pentru un pick. `fd` e intrarea meciului din JSON-ul
 * scris de scripts/fiveDollarOdds.js; `modelProb` = probabilitatea modelului
 * nostru (doar la legurile din bilete — sita e deja pe piață).
 */
export function weighFiveDollar(ours, fd, { modelProb = null } = {}) {
  const out = { flags: [], pro: [], contra: [], market_prob: null, opening_prob: null, drift_pp: null };
  if (!fd?.found) {
    out.flags.push(flag('FIVEDOLLAR_NOT_COVERED', 'note',
      `Fără cote Bet365 din 5DollarFootballAPI: ${fd?.reason ?? 'meciul nu e pe lista scurtă verificată'}.`));
    return out;
  }
  const now = marketProb(ours, fd.market, 'current');
  const open = marketProb(ours, fd.market, 'opening');
  out.market_prob = now; out.opening_prob = open;
  if (now === null) {
    out.flags.push(flag('FIVEDOLLAR_NO_MARKET', 'note', `Bet365 n-are preț pe „${ours}" la meciul ăsta.`));
    return out;
  }
  out.flags.push(flag('BET365_PRICE', 'note', `Bet365 (de-vigat): „${ours}" ${pct(now)}${open !== null ? `, la deschidere ${pct(open)}` : ''}.`,
    { market_prob: now, opening_prob: open }));

  if (open !== null) {
    const drift = (now - open) * 100;
    out.drift_pp = Math.round(drift * 10) / 10;
    if (drift <= -DRIFT_PP) {
      out.flags.push(flag('BET365_DRIFT', 'downgrade',
        `Bet365 a coborât „${ours}" de la ${pct(open)} la ${pct(now)} de la deschidere — de obicei știri de lot deja prețuite.`,
        { opening_prob: open, market_prob: now }));
      out.contra.push(`Bet365: „${ours}" ${pct(open)} → ${pct(now)} de la deschidere`);
    } else if (drift >= DRIFT_PP) out.pro.push(`Bet365: „${ours}" ${pct(open)} → ${pct(now)} de la deschidere`);
  }

  if (now < 0.5) {
    out.flags.push(flag('BET365_NOT_FAVOURED', 'downgrade',
      `Pentru Bet365, „${ours}" are doar ${pct(now)} — piața nu-l vede probabil. Nu poate fi SAFE.`, { market_prob: now }));
    out.contra.push(`Bet365 dă „${ours}" doar ${pct(now)}`);
  } else out.pro.push(`Bet365 dă „${ours}" ${pct(now)}`);

  if (Number.isFinite(modelProb) && (modelProb - now) * 100 >= MODEL_GAP_PP) {
    out.flags.push(flag('BET365_MODEL_GAP', 'note',
      `Modelul dă „${ours}" ${pct(modelProb)}, Bet365 ${pct(now)}. La diferențe mari, de obicei greșește modelul (BACKTEST.md), nu piața.`,
      { model_prob: modelProb, market_prob: now }));
  }
  return out;
}

/**
 * Lipește rezultatul 5Dollar în JSON-ul extern (scores24), pe slug, sub cheia `fivedollar`.
 * Meciurile verificate doar de 5Dollar apar ca intrări noi, cu `found: false` pe scores24.
 */
export function mergeFiveDollar(external, fd) {
  const matches = { ...(external?.matches ?? {}) };
  for (const [slug, m] of Object.entries(fd?.matches ?? {})) matches[slug] = { ...(matches[slug] ?? { found: false }), fivedollar: m };
  return { ...external, matches, fivedollar_budget: fd?.budget ?? null };
}

export default { mergeFiveDollar, shortlist, windowsFor, toFixture, pairFixtures, marketFromOdds, marketProb, weighFiveDollar, DRIFT_PP, MODEL_GAP_PP };
