/**
 * Rezultatele builderelor PredictCamp (spec 006): ce am arătat înainte de start, reglat din statistica oficială
 * (`/matches/{slug}/stats`, constituția, principiul IV), ca rata reală să poată fi comparată cu șansa declarată.
 *
 * Verdictul PredictCamp (`builder.result`) se păstrează alături, ca a doua citire: o diferență se raportează și nu se numără.
 * Local, un fișier pe meci în `data/builders/`; nimic nu pleacă la server.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { outcomeSet } from './externalCheck.js';
import { settleCount } from './reviewPanel.js';
import { settleBlock } from './matchStatus.js';
import { bucharestDay, normalizeBuilder } from './matchBuilders.js';

export const BUILDERS_ROOT = path.join('data', 'builders');
const DAY = 86400000;
/** `/builders?date=` răspunde pentru ultimele 60 de zile. */
export const DAYS_BACK = 60;
/** Sub atâtea buildere reglate, rata observată nu spune nimic (două abateri standard la p ≈ 0,5 înseamnă ~10 pp). */
export const MIN_SAMPLE = 100;

export function readStore(root = BUILDERS_ROOT) {
  if (!existsSync(root)) return [];
  return readdirSync(root).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(path.join(root, f), 'utf8')));
}
const write = (row, root) => { mkdirSync(root, { recursive: true }); writeFileSync(path.join(root, `${row.slug}.json`), `${JSON.stringify(row, null, 2)}\n`); };

/**
 * Păstrează ultima citire dinainte de start. După start se scrie doar un builder înghețat de PredictCamp și doar dacă
 * n-aveam nimic: altfel am regla altceva decât am arătat.
 */
export function saveBuilders(detail, { root = BUILDERS_ROOT, now = new Date() } = {}) {
  let saved = 0;
  for (const [slug, d] of Object.entries(detail.matches ?? {})) {
    const b = d?.builder;
    const kickoff = b?.kickoff ?? d?.match?.kickoff;
    if (b?.status !== 'ok' || !kickoff) continue;
    const started = Date.parse(kickoff) <= now.getTime();
    if (started && (!b.frozen || existsSync(path.join(root, `${slug}.json`)))) continue;
    const { status: _s, result: _r, ...rest } = b;
    write({ slug, match: { home: d.match?.home ?? null, away: d.match?.away ?? null, league: d.match?.league ?? null }, ...rest, kickoff }, root);
    saved += 1;
  }
  return saved;
}

/** Verdictul unui leg din răspunsul `/matches/{slug}/stats`. */
export function gradeLeg(selection, stats) {
  const [h, a] = [stats?.score_home, stats?.score_away];
  const total = /^(Corners )?(Over|Under) (\d+(?:\.\d+)?)$/.exec(selection ?? '');
  if (total) {
    const [x, y] = total[1] ? [stats?.stats?.corners_home, stats?.stats?.corners_away] : [h, a];
    return settleCount({ official: Number.isInteger(x) && Number.isInteger(y) ? x + y : null, line: Number(total[3]), side: total[2] });
  }
  const wins = outcomeSet(selection);
  if (!wins) return { verdict: 'unresolved', reason: 'piață necunoscută' };
  if (!Number.isInteger(h) || !Number.isInteger(a)) return { verdict: 'unresolved', reason: 'lipsește scorul oficial' };
  return { verdict: wins(h, a) ? 'won' : 'lost', reason: `oficial ${h}-${a}` };
}

/** `{ verdict: won|lost|unresolved, legs, reason }`. Prelungirile nu se reglează: scorul nu mai e cel de la 90 de minute. */
export function gradeBuilder(row, stats) {
  const block = settleBlock(stats?.status);
  if (block) return { verdict: 'unresolved', reason: block.reason, legs: [] };
  if (stats.match_duration !== 'REGULAR') return { verdict: 'unresolved', reason: `durata meciului: ${stats.match_duration ?? 'necunoscută'}, nu avem scorul la 90 de minute`, legs: [] };
  const legs = row.legs.map((l) => { const g = gradeLeg(l.selection, stats); return { selection: l.selection, verdict: g.verdict, reason: g.reason }; });
  const open = legs.find((l) => !['won', 'lost'].includes(l.verdict));
  if (open) return { verdict: 'unresolved', reason: `${open.selection ?? 'leg'}: ${open.reason}`, legs };
  return { verdict: legs.every((l) => l.verdict === 'won') ? 'won' : 'lost', legs, reason: legs.map((l) => l.reason).join('; ') };
}

const same = (a, b) => a.length === b.length && a.every((l, i) => l.selection === b[i].selection);
/** Verdictul PredictCamp se compară doar dacă builderul lui final are aceleași selecții ca cel arătat de noi. */
export function platformResult(row, item) {
  const b = item ? normalizeBuilder(item) : null;
  if (b?.status !== 'ok') return { state: 'missing' };
  if (!same(row.legs, b.legs)) return { state: 'changed' };
  return b.result ? { state: 'graded', result: b.result } : { state: 'pending' };
}

/** `won` / `lost` / `unresolved` / `discrepancy` (cele două verdicte diferă). */
export function outcomeOf(row) {
  const s = row.settlement;
  if (!s) return 'pending';
  if (s.official.verdict === 'unresolved') return 'unresolved';
  return s.platform.state === 'graded' && s.platform.result !== s.official.verdict ? 'discrepancy' : s.official.verdict;
}
// Reglat definitiv: verdict oficial și (verdict PredictCamp egal sau builder schimbat). Restul se recitește până la 60 de zile.
const closed = (row) => ['won', 'lost'].includes(outcomeOf(row)) && ['graded', 'changed'].includes(row.settlement.platform.state);

/** @param {object} a.sources `{ getMatchStats, listBuilders }` */
export async function settleBuilders({ sources, root = BUILDERS_ROOT, now = new Date() }) {
  const due = readStore(root).filter((r) => {
    const age = now.getTime() - Date.parse(r.kickoff);
    return age > 2 * 3600000 && age < DAYS_BACK * DAY && !closed(r);
  });
  const days = new Map();
  const errors = [];
  for (const date of new Set(due.map((r) => bucharestDay(r.kickoff)))) {
    try { days.set(date, new Map(((await sources.listBuilders({ date }))?.builders ?? []).map((b) => [b?.match?.slug, b]))); } catch (err) { errors.push(`/builders ${date}: ${err.code ?? err.message}`); }
  }
  for (const row of due) {
    let official;
    try { official = gradeBuilder(row, await sources.getMatchStats(row.slug)); } catch (err) {
      // 422 STATS_NOT_AVAILABLE: anulat, amânat sau neînceput. O cădere de rețea nu șterge un verdict deja scris.
      if (row.settlement && err.status !== 422) { errors.push(`/stats ${row.slug}: ${err.code ?? err.message}`); continue; }
      official = { verdict: 'unresolved', reason: `/stats: ${err.code ?? err.message}`, legs: [] };
    }
    const platform = platformResult(row, days.get(bucharestDay(row.kickoff))?.get(row.slug));
    write({ ...row, settlement: { official, platform, settled_at: now.toISOString() } }, root);
  }
  return { checked: due.length, errors };
}

const mean = (xs) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : null);
const FAMILY = (s) => (/^Corners /.test(s ?? '') ? 'cornere' : /^(Over|Under) /.test(s ?? '') ? 'goluri' : /^BTTS /.test(s ?? '') ? 'ambele marchează' : 'rezultat');

function figures(rows) {
  const won = (r) => (outcomeOf(r) === 'won' ? 1 : 0);
  const priced = rows.filter((r) => r.reference_price);
  return {
    n: rows.length, stated: mean(rows.map((r) => r.joint)), observed: mean(rows.map(won)),
    brier: mean(rows.map((r) => (r.joint - won(r)) ** 2)),
    priced: priced.length, return_at_reference: mean(priced.map((r) => won(r) * r.reference_price - 1)),
  };
}

/** Rata observată față de șansa declarată, pe total, pe versiune și pe tip de pereche. */
export function summarizeBuilders(rows) {
  const states = {};
  for (const r of rows) states[outcomeOf(r)] = (states[outcomeOf(r)] ?? 0) + 1;
  const graded = rows.filter((r) => ['won', 'lost'].includes(outcomeOf(r)));
  const by = (key) => Object.fromEntries([...new Set(graded.map(key))].sort().map((k) => [k, figures(graded.filter((r) => key(r) === k))]));
  return {
    total: rows.length, states, all: figures(graded),
    by_version: by((r) => r.model_version ?? 'necunoscută'),
    by_pair: by((r) => r.legs.map((l) => FAMILY(l.selection)).sort().join(' + ')),
    discrepancies: rows.filter((r) => outcomeOf(r) === 'discrepancy').map((r) => ({ match: r.match, official: r.settlement.official, platform: r.settlement.platform.result })),
  };
}

const p1 = (x) => (x === null ? '—' : `${(x * 100).toFixed(1)}%`);
export function resultsMarkdown(s) {
  const st = (k) => s.states[k] ?? 0;
  const out = [`### Builderele PredictCamp: declarat față de observat\n\n${s.total} buildere arătate: ${s.all.n} reglate, ${st('pending')} în așteptare, ${st('unresolved')} nerezolvate, ${st('discrepancy')} cu verdicte diferite (nu se numără).`];
  if (s.all.n) {
    const row = (name, f) => `| ${name} | ${f.n} | ${p1(f.stated)} | ${p1(f.observed)} | ${f.brier.toFixed(3)} | ${f.priced ? `${p1(f.return_at_reference)} (n=${f.priced})` : '—'} |`;
    out.push(['| Grup | Reglate | Șansă declarată | Observat | Brier | Randament la prețul de referință |', '|---|---|---|---|---|---|', row('Toate', s.all),
      ...Object.entries(s.by_version).map(([k, f]) => row(k, f)), ...Object.entries(s.by_pair).map(([k, f]) => row(k, f))].join('\n'));
    if (s.all.n < MIN_SAMPLE) out.push(`_Eșantion mic (${s.all.n} < ${MIN_SAMPLE}): nu se trage nicio concluzie. Prețul de referință e produsul cotelor, mai mare decât prețul unui Bet Builder la casă._`);
  }
  for (const d of s.discrepancies) out.push(`- ⚠ ${d.match.home} – ${d.match.away}: din statistica oficială ${d.official.verdict} (${d.official.reason}), PredictCamp spune ${d.platform}`);
  return out.join('\n\n');
}

export default { readStore, saveBuilders, gradeLeg, gradeBuilder, platformResult, outcomeOf, settleBuilders, summarizeBuilders, resultsMarkdown };
