import { MODEL_GAP_PP } from './sieve.js';
import { kickoffRo, leagueLabel, mdCell } from '../lib/matchInfo.js';

/**
 * Decizia pe FIECARE meci din slate, cu motivul ei — nu doar sita.
 *
 * Regula utilizatorului (6 dec 2026): „verifică fiecare meci, nu lăsa nimic pe
 * dinafară, și arată-mi la fiecare de ce l-ai respins". De aici două lucruri:
 *
 *  1. `verifyList` — meciurile care AU o șansă reală să intre pe un bilet și care
 *     deci trebuie verificate complet (presă, lot, H2H, granular, calcul propriu)
 *     înainte de răspuns: favorit de piață ≥ 60% sau pick pe goluri ≥ 65%.
 *     Nu doar primele 6 din sită. Sub praguri, respingerea e pe reguli și se spune
 *     explicit că nu s-a verificat presa.
 *  2. `decideAll` — un rând per meci: decizie + motive verificabile, din aceleași
 *     date pe care le folosește motorul. Determinist, testat; agentul nu inventează.
 *
 * Pragurile nu schimbă ce intră pe bilet: sita și biletele rămân ale motorului.
 * Ele spun doar ce trebuie verificat și de ce a fost lăsat restul.
 */

export const VERIFY = {
  /** Favorit de piață (de-vig) de la care meciul poate fi leg de bilet. */
  favMin: 0.60,
  /** Pick pe goluri / BTTS de la care merită verificat pentru bilet. */
  goalMin: 65,
  /** Prag sub care un leg 1X2 nu e „de siguranță" (cota corectă ~1.25). */
  safeLeg: 0.80,   // același prag ca buildSafeBuilders (minLegProb)
  /** Diferența model–piață care se raportează ca dezacord. */
  gapPp: MODEL_GAP_PP,
};

const OUT = ['1', 'X', '2'];
const argmax = (a) => a.indexOf(Math.max(...a));
const pct = (x) => Math.round(x * 100);

/** Favoritul pieței (sau al modelului, dacă lipsesc cotele). */
export function favourite(c) {
  const market = c.sieve_inputs?.market ?? null;
  const model = c.sieve_inputs?.model ?? null;
  const p = market ?? model;
  if (!p) return null;
  const i = argmax(p);
  return {
    side: OUT[i],
    prob: p[i],
    source: market ? 'piață' : 'model',
    model_prob: model ? model[i] : null,
    odds: c.market_odds?.[i] ?? null,
  };
}

const severe = (c) => (c.flags ?? []).filter((f) => f.severity !== 'note').map((f) => f.code);
const isGoalPick = (c) => Boolean(c.pick && c.pick.market && c.pick.market !== '1x2');

/** Trebuie verificat complet înainte să-l respingi sau să-l pui pe bilet? */
export function needsVerification(c, opts = {}) {
  const o = { ...VERIFY, ...opts };
  // Sita, legurile și rezervele se verifică mereu, chiar dacă motorul a exclus
  // pick-ul lui de model: sita ordonează pe piață (report.verify_mandatory).
  if (opts.mandatory?.has?.(c.slug)) return true;
  // Un favorit ≥60% se verifică și când motorul a exclus pick-ul (ex. NO_ENSEMBLE):
  // poate ajunge leg în builderele sigure din cota pieței.
  // Preliminariile ies oricum din sită (betslips): nu cer verificare în presă.
  if ((c.flags ?? []).some((f) => f.code === 'QUALIFYING_ROUND')) return false;
  const fav = favourite(c);
  if (fav && fav.prob >= o.favMin) return true;
  if (c.excluded) return false;
  if (isGoalPick(c) && c.pick.prob_pct >= o.goalMin) return true;
  return false;
}

/** Lista completă de verificat, cele mai probabile întâi. */
export function verifyList(candidates, opts = {}) {
  return candidates
    .filter((c) => needsVerification(c, opts))
    .sort((a, b) => (favourite(b)?.prob ?? 0) - (favourite(a)?.prob ?? 0))
    .map((c) => c.slug);
}

/** Motivele bazate pe reguli (fără presă) pentru un meci. */
export function ruleReasons(c, opts = {}) {
  const o = { ...VERIFY, ...opts };
  const r = [];
  const fav = favourite(c);
  const fl = severe(c);
  if (!fav) r.push('fără cote și fără model: nu se poate cântări');
  else if (fav.prob < 0.55) r.push(`meci deschis: favoritul (${fav.side}) are doar ${pct(fav.prob)}% — 1X2 nu e leg de bilet`);
  else if (fav.prob < o.favMin) r.push(`favorit (${fav.side}) la ${pct(fav.prob)}% — pică ~${100 - pct(fav.prob)}% din cazuri`);
  // Comparăm pe valoarea brută, ca buildSafeBuilders (l.prob < minLegProb); lângă prag
  // arătăm o zecimală, ca 79.6% să nu apară „80%, sub pragul de 80%".
  else if (fav.prob < o.safeLeg) {
    // Rotunjit în jos, ca 79.96% să nu apară „80.0%, sub pragul de 80%".
    const shown = pct(fav.prob) >= pct(o.safeLeg) ? (Math.floor(fav.prob * 1000) / 10).toFixed(1) : pct(fav.prob);
    r.push(`favorit (${fav.side}) la ${shown}%, sub pragul de leg sigur (${pct(o.safeLeg)}%)`);
  }
  else r.push(`favorit (${fav.side}) la ${pct(fav.prob)}%`);
  if (fav?.model_prob != null && fav.source === 'piață' && Math.abs(fav.model_prob - fav.prob) * 100 >= o.gapPp) {
    r.push(`modelul dă ${pct(fav.model_prob)}% vs piață ${pct(fav.prob)}% — dezacord`);
  }
  if (fl.includes('POOR_FORM_PICK')) r.push('echipa pick-ului nostru are 0–1 victorii în ultimele 5');
  // Forma favoritului pieței (sita), când pick-ul nostru e pe altă piață.
  // Duplicat doar când pick-ul nostru e chiar favoritul sitei (același 1X2).
  const sameSide = c.pick?.market === '1x2' && c.pick?.selection === c.sieve?.pick;
  for (const n of c.sieve?.notes ?? []) if (/^favoritul (pieței|modelului):/.test(n) && !(sameSide && fl.includes('POOR_FORM_PICK'))) r.push(n);
  if (fl.includes('DOUBLE_FALLBACK')) r.push(isGoalPick(c) ? 'ambele echipe cu forțe estimate din prea puține meciuri (Dixon-Coles pe fallback) — pick-ul pe goluri rămâne, dar neconfirmat de Dixon-Coles' : 'ambele echipe cu forțe estimate din prea puține meciuri (Dixon-Coles pe fallback) — 1X2 nu e de încredere');
  if (fl.includes('BAD_MARKET_SEGMENT')) r.push('segment slab pe istoric (cupă / ligă cu marjă mare)');
  if (fl.includes('HIGH_MARGIN')) r.push('marja casei e mare');
  if (fl.includes('CONSENSUS_VS_MARKET')) r.push('consensul modelelor contrazice piața (piața câștigă de regulă)');
  if (isGoalPick(c)) {
    const sel = `${c.pick.selection} ${Math.round(c.pick.prob_pct)}%`;
    if (fl.includes('GRANULAR_CONTRADICTS')) r.push(`pick-ul pe goluri (${sel}) e contrazis de tendința istorică`);
    else if (fl.includes('GRANULAR_LINE_AGAINST') || fl.includes('GRANULAR_LINE_LOWER')) {
      // flag() pune datele în `meta`; intrarea fișei e deja pe partea pick-ului.
      const e = (c.flags ?? []).find((f) => f.code === 'GRANULAR_LINE_AGAINST' || f.code === 'GRANULAR_LINE_LOWER')?.meta?.entry;
      r.push(`modelul dă ${sel}, granularul doar ${e?.freq_pct ?? '?'}% (n=${e?.n ?? '?'}) — ${fl.includes('GRANULAR_LINE_AGAINST') ? 'sub 50%, contrazice' : 'mult sub'}`);
    } else if (fl.includes('GRANULAR_NEUTRAL')) {
      const d = (c.flags ?? []).find((f) => f.code === 'GRANULAR_NEUTRAL')?.meta;
      // Rândul granular e pe Peste / BTTS Da: pentru Sub / BTTS Nu arătăm complementul.
      const flip = /^under\b|\bno$/i.test(String(c.pick.selection).trim());
      const side = (x) => (Number.isFinite(x) ? Math.round((flip ? 100 - x : x) * 10) / 10 : '?');
      r.push(`modelul dă ${sel}; granularul ${side(d?.freq_pct)}% e la media ligii (${side(d?.league_baseline_pct)}%) — nu confirmă`);
    } else if (fl.includes('GRANULAR_ONE_SIDED')) r.push(`modelul dă ${sel}; granularul vine dintr-o singură echipă — nu confirmă`);
    else if (fl.includes('GRANULAR_SMALL_SAMPLE') || fl.includes('GRANULAR_NO_BASELINE')) r.push(`modelul dă ${sel}; granularul are eșantion mic sau fără media ligii — nu confirmă`);
    else if (fl.includes('NO_GRANULAR') || fl.includes('NO_GRANULAR_FOR_MARKET')) r.push(`pick-ul pe goluri (${sel}) nu are confirmare granulară`);
    else if (c.pick.prob_pct < o.goalMin) r.push(`pick-ul pe goluri (${sel}) e sub ${o.goalMin}% și fără cotă`);
    else r.push(`pick-ul pe goluri (${sel}) e plauzibil, dar fără cotă de piață`);
  }
  if (c.excluded) {
    const why = (c.flags ?? []).filter((f) => f.severity === 'exclude').map((f) => f.code);
    r.unshift(`exclus de motor${why.length ? ` (${why.join(', ')})` : ''}`);
  }
  return r;
}

/**
 * Decizia pe un meci.
 * @param {object} c candidat din raportul /bets
 * @param {{ onSlip?: Set<string>, inSieve?: Set<string>, verified?: Map<string, object>|null, unverified?: Map<string, string>|null }} ctx
 *   `verified`: slug → verdictul celei de-a doua opinii (din crossCheck), dacă există.
 *   `unverified`: slug → de ce n-a putut fi verificat (pagină nedeschisă, alt meci, doar cote…).
 */
export function decideMatch(c, { onSlip = new Set(), inSieve = new Set(), verified = null, unverified = null, externalOut = null } = {}, opts = {}) {
  const fav = favourite(c);
  const reasons = ruleReasons(c, opts);
  const verify = needsVerification(c, opts);
  // O intrare marcată explicit `verified: false` (doar 5Dollar / PlayerElo, pagină respinsă)
  // nu e o verificare: presa și lotul n-au fost citite.
  const raw = verified?.get(c.slug) ?? null;
  const v = raw && raw.verified !== false ? raw : null;
  const why = unverified?.get?.(c.slug) ?? null;
  let decision;
  // Scos de a doua opinie (rotație, EXTERNAL_ROTATION): nu mai e nici pe bilet, nici în sită.
  const out = externalOut?.get?.(c.slug) ?? null;
  const where = typeof out === 'string' ? out : out?.where;
  // Scos doar din sită, dar meciul are pe bilet alt leg, neatins (ex. Peste 1.5): rămâne „pe bilet".
  if (where === 'slip' || (where === 'sieve' && !onSlip.has(c.slug))) decision = where === 'slip' ? 'scos de pe bilet' : 'scos din sită';
  else if (onSlip.has(c.slug)) decision = 'pe bilet';
  else if (inSieve.has(c.slug)) decision = 'în sită';
  else if (verify && !v) decision = 'de verificat';
  else if (c.excluded) decision = 'exclus';
  else if (verify) decision = 'respins după verificare';
  else decision = 'respins pe reguli';
  if (where) reasons.push(`scos de a doua opinie${out?.selection ? `: „${out.selection}"` : ''} (${where === 'slip' ? 'leg de bilet' : 'pick-ul sitei'})`);
  if (v) {
    if (v.verdict) reasons.push(`a doua opinie: ${v.verdict}`);
    // A doua opinie poate fi cântărită pe favorit (≥60%, sau fără pick), nu pe pick-ul nostru —
    // o spunem, altfel „contra" pare îndreptat spre pick.
    const onFav = v.selection ? v.selection !== c.pick?.selection : !c.pick;
    const vs = onFav ? `contra față de favorit${v.selection ? ` („${v.selection}")` : ''}` : 'contra';
    for (const x of (v.contra ?? []).slice(0, 2)) reasons.push(`${vs}: ${x}`);
  } else if (verify) {
    reasons.push(`NEVERIFICAT încă în presă / lot${why ? ` (${why})` : ''} — obligatoriu înainte de răspuns`);
  } else if (!c.excluded) {
    reasons.push('sub pragurile de verificare: respins pe date, fără presă');
  }
  return {
    slug: c.slug,
    match: c.match,
    favourite: fav,
    pick: c.pick ? { selection: c.pick.selection, market: c.pick.market, prob_pct: c.pick.prob_pct, odds: c.pick.odds ?? null } : null,
    tier: c.tier,
    flags: severe(c),
    form: c.support?.form ? { home: c.support.form.home?.sequence ?? null, away: c.support.form.away?.sequence ?? null } : null,
    h2h: c.support?.h2h?.matches_analyzed
      ? { home_wins: c.support.h2h.home_wins, draws: c.support.h2h.draws, away_wins: c.support.h2h.away_wins, n: c.support.h2h.matches_analyzed, over25_pct: c.support.h2h.over25_pct }
      : null,
    verify,
    verified: Boolean(v),
    decision,
    reasons,
  };
}

/** Câte un rând pentru fiecare meci din raport (candidați + excluși), după ora de start. */
export function decideAll(report, { verified = null, unverified = null, externalOut = null } = {}, opts = {}) {
  const all = [...(report.candidates ?? []), ...(report.excluded ?? [])];
  const onSlip = new Set((report.slips ?? []).flatMap((s) => s.legs.map((l) => l.slug)));
  const inSieve = new Set((report.sieve?.play ?? []).map((p) => p.slug));
  const mandatory = new Set(report.verify_mandatory ?? []);
  return all
    .slice()
    .sort((a, b) => String(a.match?.kickoff).localeCompare(String(b.match?.kickoff)))
    .map((c) => decideMatch(c, { onSlip, inSieve, verified, unverified, externalOut }, { ...opts, mandatory }));
}

/** Rezumatul: câte pe fiecare decizie + ce a rămas neverificat. */
export function decisionSummary(rows) {
  const counts = {};
  for (const r of rows) counts[r.decision] = (counts[r.decision] ?? 0) + 1;
  return {
    total: rows.length, counts,
    // Orice rând încă NEVERIFICAT, nu doar „de verificat": și meciurile din sită / de pe bilet pot aștepta a doua opinie
    unverified: rows.filter((r) => r.decision === 'de verificat' || (r.reasons ?? []).some((x) => String(x).startsWith('NEVERIFICAT'))).map((r) => r.slug) };
}

const kick = (r) => Date.parse(r.match?.kickoff ?? '') || Infinity;

/** Tabelul markdown cu toate meciurile. */
export function decisionsMarkdown(rows) {
  const s = decisionSummary(rows);
  const L = [`## Toate meciurile — decizie și motiv (${s.total})`, ''];
  L.push(Object.entries(s.counts).map(([k, v]) => `${k}: **${v}**`).join(' · '));
  if (s.unverified.length) L.push('', `> ⚠️ ${s.unverified.length} meciuri peste pragurile de verificare n-au încă a doua opinie. Nu răspunde până nu sunt verificate.`);
  L.push('');
  // Ziua și ora (pe o fereastră de 48h ora singură e ambiguă), liga cu țara, cronologic.
  L.push('| Ora (RO) | Liga | Meci | Favorit (piață) | Model | Formă G / O | H2H g-x-o | Pick motor | Decizie | Motiv |');
  L.push('|---|---|---|---|---|---|---|---|---|---|');
  for (const r of [...rows].sort((a, b) => kick(a) - kick(b))) {
    const f = r.favourite;
    // Fără cote, favoritul e al modelului: se spune în celulă (coloana e „piață").
    const fav = f ? `${f.side} ${pct(f.prob)}%${f.odds ? ` @${Number(f.odds).toFixed(2)}` : ''}${f.source === 'model' ? ' (model, fără cote)' : ''}` : '—';
    const mod = f?.model_prob != null ? `${pct(f.model_prob)}%` : '—';
    const form = r.form ? `${r.form.home ?? '?'} / ${r.form.away ?? '?'}` : '—';
    const h2h = r.h2h ? `${r.h2h.home_wins}-${r.h2h.draws}-${r.h2h.away_wins} (n=${r.h2h.n})` : '—';
    const pick = r.pick ? `${r.pick.selection} ${Math.round(r.pick.prob_pct)}%${r.pick.odds ? ` @${Number(r.pick.odds).toFixed(2)}` : ''} · ${r.tier}` : '—';
    const name = r.match?.home && r.match?.away ? `${r.match.home} – ${r.match.away}` : '—';
    L.push(`| ${kickoffRo(r.match?.kickoff)} | ${mdCell(leagueLabel(r.match?.league, { slug: r.slug }))} | ${mdCell(name)} | ${fav} | ${mod} | ${form} | ${h2h} | ${pick} | **${r.decision}** | ${mdCell(r.reasons.join('; ') || '—')} |`);
  }
  return L.join('\n');
}

/**
 * Meciurile pe care matchDetail face fișa: `--slugs` explicit, `--all` = tot
 * raportul (pipeline-ul /bets cere fișa pe fiecare meci), altfel `verify_list`.
 */
export function detailSlugs(report, { slugs = null, all = false } = {}) {
  const list = [...(report?.candidates ?? []), ...(report?.excluded ?? [])];
  if (slugs) return String(slugs).split(',').filter(Boolean);
  if (all) return [...new Set(list.map((c) => c.slug))];
  return report?.verify_list ?? verifyList(list);
}

export default { detailSlugs, VERIFY, favourite, needsVerification, verifyList, ruleReasons, decideMatch, decideAll, decisionSummary, decisionsMarkdown };
