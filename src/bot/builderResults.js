/**
 * Rezultatele builderelor PredictCamp (spec 006): ce am arătat înainte de start, reglat din statistica oficială
 * (`/matches/{slug}/stats`, constituția, principiul IV), ca rata reală să poată fi comparată cu șansa declarată.
 *
 * Verdictul PredictCamp (`builder.result`) se păstrează alături, ca a doua citire: o diferență se raportează și nu se numără.
 * Local, un fișier pe meci în `data/builders/`; nimic nu pleacă la server.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { outcomeSet } from './externalCheck.js';
import { settleCount } from './reviewPanel.js';
import { settleBlock } from './matchStatus.js';
import { bucharestDay, errorBlock, normalizeBuilder } from './matchBuilders.js';
import { writeJsonAtomic } from '../lib/atomicWrite.js';

export const BUILDERS_ROOT = path.join('data', 'builders');
const DAY = 86400000;
/** `/builders?date=` răspunde pentru ultimele 60 de zile. */
export const DAYS_BACK = 60;
/** Sub atâtea buildere reglate, rata observată nu spune nimic (două abateri standard la p ≈ 0,5 înseamnă ~10 pp). */
export const MIN_SAMPLE = 100;
/** Cartonașe, ca site-ul (spec 189): se citesc la cel puțin 24 h după start; fără număr la 72 h, builderul e anulat. */
const CARDS_READ_AFTER = DAY;
const CARDS_VOID_AFTER = 3 * DAY;

const stderr = (m) => process.stderr.write(`${m}\n`);

/** Un rând din magazin; null cu avertisment dacă fișierul nu se poate citi sau n-are forma unui builder. */
function readRow(file, warn) {
  try {
    const r = JSON.parse(readFileSync(file, 'utf8'));
    if (r?.slug && r.kickoff && Array.isArray(r.legs)) return r;
    warn(`${file}: nu are forma unui builder, îl sar`);
  } catch (err) { warn(`${file}: ${err.message}, îl sar`); }
  return null;
}
export function readStore(root = BUILDERS_ROOT, warn = stderr) {
  if (!existsSync(root)) return [];
  return readdirSync(root).filter((f) => f.endsWith('.json')).sort().map((f) => readRow(path.join(root, f), warn)).filter(Boolean);
}
const fileOf = (root, slug) => path.join(root, `${slug}.json`);
const write = (row, root) => { mkdirSync(root, { recursive: true }); writeJsonAtomic(fileOf(root, row.slug), row); };

/**
 * Păstrează ultima citire dinainte de start. După start se scrie doar un builder înghețat de PredictCamp și doar dacă
 * n-aveam nimic: altfel am regla altceva decât am arătat. Un builder retras înainte de start rămâne marcat `withdrawn` și nu se reglează;
 * o citire căzută sau builderele oprite nu spun nimic despre el. Un fișier ilizibil nu se rescrie.
 */
export function saveBuilders(detail, { root = BUILDERS_ROOT, now = new Date(), warn = stderr } = {}) {
  let saved = 0;
  for (const [slug, d] of Object.entries(detail.matches ?? {})) {
    const b = d?.builder;
    if (!b || b.status === 'failed') continue;
    const exists = existsSync(fileOf(root, slug));
    const old = exists ? readRow(fileOf(root, slug), warn) : null;
    if (exists && !old) continue;
    if (b.status === 'unavailable') {
      if (old && !old.withdrawn && b.code !== 'BUILDERS_OFF' && now.getTime() < Date.parse(old.kickoff)) write({ ...old, withdrawn: { reason: b.reason, at: now.toISOString() } }, root);
      continue;
    }
    const kickoff = b.kickoff ?? d.match?.kickoff;
    if (!kickoff) continue;
    const started = Date.parse(kickoff) <= now.getTime();
    if (started && (!b.frozen || old)) continue;
    const { status: _s, result: _r, ...rest } = b;
    write({ slug, match: { home: d.match?.home ?? null, away: d.match?.away ?? null, league: d.match?.league ?? null }, ...rest, kickoff }, root);
    saved += 1;
  }
  return saved;
}

/** Verdictul unui leg din răspunsul `/matches/{slug}/stats`. */
export function gradeLeg(selection, stats) {
  const [h, a] = [stats?.score_home, stats?.score_away];
  const total = /^(Corners |Cards )?(Over|Under) (\d+(?:\.\d+)?)$/.exec(selection ?? '');
  if (total) {
    const s = stats?.stats ?? {};
    // Cartonașe = galbene + roșii; al doilea galben vine în `/stats` o singură dată, ca roșu (verificat 27 dec 2026).
    const counts = total[1] === 'Cards ' ? [s.yellow_cards_home, s.yellow_cards_away, s.red_cards_home, s.red_cards_away]
      : total[1] ? [s.corners_home, s.corners_away] : [h, a];
    return settleCount({ official: counts.every(Number.isInteger) ? counts.reduce((x, y) => x + y) : null, line: Number(total[3]), side: total[2] });
  }
  const wins = outcomeSet(selection);
  if (!wins) return { verdict: 'unresolved', reason: 'piață necunoscută' };
  if (!Number.isInteger(h) || !Number.isInteger(a)) return { verdict: 'unresolved', reason: 'lipsește scorul oficial' };
  return { verdict: wins(h, a) ? 'won' : 'lost', reason: `oficial ${h}-${a}` };
}

const hasCards = (row) => row.legs.some((l) => l.selection?.startsWith('Cards '));
const voided = (reason) => ({ verdict: 'void', reason, legs: [] });
/** Pe un builder cu cartonașe, ce a rămas nerezolvat la 72 h de la start se închide anulat. */
const expireCards = (row, result, now) => (hasCards(row) && result.verdict === 'unresolved' && now.getTime() - Date.parse(row.kickoff) >= CARDS_VOID_AFTER
  ? voided(`fără număr după 72 h: ${result.reason}`) : result);

/**
 * `{ verdict: won|lost|void|unresolved, legs, reason }`. Prelungirile nu se reglează: scorul nu mai e cel de la 90 de minute.
 * `void` apare doar pe builderele cu cartonașe, după regulile site-ului.
 */
export function gradeBuilder(row, stats, now = new Date()) {
  if (hasCards(row)) {
    if (['EXTRA_TIME', 'PENALTY_SHOOTOUT'].includes(stats?.match_duration)) return voided('prelungiri');
    if (now.getTime() - Date.parse(row.kickoff) < CARDS_READ_AFTER) return { verdict: 'unresolved', reason: 'cartonașele se citesc la 24 h după start', legs: [] };
  }
  return expireCards(row, gradeRegular(row, stats), now);
}

function gradeRegular(row, stats) {
  const block = settleBlock(stats?.status);
  if (block) return { verdict: 'unresolved', reason: block.reason, legs: [] };
  if (stats.match_duration !== 'REGULAR') return { verdict: 'unresolved', reason: `durata meciului: ${stats.match_duration ?? 'necunoscută'}, nu avem scorul la 90 de minute`, legs: [] };
  const legs = row.legs.map((l) => { const g = gradeLeg(l.selection, stats); return { selection: l.selection, verdict: g.verdict, reason: g.reason }; });
  const open = legs.find((l) => !['won', 'lost'].includes(l.verdict));
  if (open) return { verdict: 'unresolved', reason: `${open.selection ?? 'leg'}: ${open.reason}`, legs };
  return { verdict: legs.every((l) => l.verdict === 'won') ? 'won' : 'lost', legs, reason: legs.map((l) => l.reason).join('; ') };
}

const keysOf = (legs) => legs.map((l) => l.selection ?? l.label).sort().join('|');
/** Verdictul PredictCamp se compară doar dacă builderul lui final are aceleași selecții (în orice ordine) ca cel arătat de noi. */
export function platformResult(row, item) {
  const b = item ? normalizeBuilder(item) : null;
  if (b?.status !== 'ok') return { state: 'missing' };
  if (keysOf(row.legs) !== keysOf(b.legs)) return { state: 'changed' };
  return b.result ? { state: 'graded', result: b.result } : { state: 'pending' };
}

/** `won` / `lost` / `void` / `unresolved` / `discrepancy` (cele două verdicte diferă) / `pending` / `withdrawn`. */
export function outcomeOf(row) {
  if (row.withdrawn) return 'withdrawn';
  const s = row.settlement;
  if (!s) return 'pending';
  if (s.official.verdict === 'unresolved') return 'unresolved';
  return s.platform.state === 'graded' && s.platform.result !== s.official.verdict ? 'discrepancy' : s.official.verdict;
}
// Încheiat: retras, reprogramat sau verdict oficial și (verdict PredictCamp egal sau builder schimbat). Restul se recitește până la 60 de zile.
const closed = (row) => Boolean(row.withdrawn || row.settlement?.final)
  || (['won', 'lost'].includes(outcomeOf(row)) && ['graded', 'changed'].includes(row.settlement.platform.state));

/** Un meci mutat cu mai mult de atât nu mai e pariul arătat: PredictCamp redeschide și el builderul (`freezeGrade`). */
const MOVED_MS = 3600000;
/** După atâtea citiri căzute la rând, API-ul e jos: ne oprim, nu așteptăm câte un timeout pe meci. */
const MAX_FAILS = 3;

/** Verdictele PredictCamp: lista zilei, apoi `/matches/{slug}/builder` pentru ce lipsește din ea (lista are max. 100). null = necitit. */
function platformReader(sources, errors) {
  const days = new Map();
  let down = false;
  const failed = (what, err) => { const e = errorBlock(err); if (e.status === 'failed') errors.push(`${what}: ${e.reason}`); return e; };
  const list = async (date) => {
    if (!days.has(date)) {
      try {
        const r = await sources.listBuilders({ date });
        if (!Array.isArray(r?.builders)) throw new Error('răspuns cu formă necunoscută');
        days.set(date, new Map(r.builders.map((b) => [b?.match?.slug, b])));
      } catch (err) { failed(`/builders ${date}`, err); days.set(date, null); }
    }
    return days.get(date);
  };
  return async (row, slug) => {
    const day = await list(bucharestDay(row.kickoff));
    if (!day) return null;
    const item = day.get(slug) ?? day.get(row.slug);
    if (item) return platformResult(row, item);
    if (down) return null;
    try { return platformResult(row, await sources.getMatchBuilder(slug)); } catch (err) {
      const e = failed(`/builder ${slug}`, err);
      if (e.status === 'failed' || e.code === 'BUILDERS_OFF') { down = true; return null; }
      return { state: 'missing' };
    }
  };
}

/**
 * Reglează ce s-a jucat. Întâi se citește ora curentă a meciului (slug-ul vechi al unui meci reprogramat duce la cel nou): mutat cu peste o oră
 * înseamnă „reprogramat", definitiv; ora necitită lasă meciul cum era. Orice cădere păstrează ce era deja scris.
 * @param {object} a.sources `{ getMatch, getMatchStats, listBuilders, getMatchBuilder }`
 * @returns {{ checked:number, errors:string[], notes:string[] }}
 */
export async function settleBuilders({ sources, root = BUILDERS_ROOT, now = new Date(), warn = stderr }) {
  const due = readStore(root, warn).filter((r) => {
    const age = now.getTime() - Date.parse(r.kickoff);
    return age > 2 * 3600000 && age < DAYS_BACK * DAY && !closed(r);
  });
  const errors = [];
  const notes = [];
  const platformOf = platformReader(sources, errors);
  let fails = 0;
  for (const row of due) {
    if (fails >= MAX_FAILS) { errors.push(`${MAX_FAILS} citiri căzute la rând: mă opresc, restul rămân cum erau`); break; }
    const kept = row.settlement?.platform ?? { state: 'missing' };
    const save = (official, platform, final) => write({ ...row, settlement: { official, platform, ...(final ? { final } : {}), settled_at: now.toISOString() } }, root);
    let match;
    let official;
    try { match = await sources.getMatch(row.slug); } catch (err) {
      if (err?.status === 404) { fails = 0; notes.push(`${row.slug}: meciul nu mai e pe PredictCamp, rămâne în așteptare`); } else { fails += 1; errors.push(`/matches ${row.slug}: ${errorBlock(err).reason}`); }
      continue;
    }
    const kickoff = Date.parse(match?.match_date ?? '');
    if (!Number.isFinite(kickoff)) { notes.push(`${row.slug}: ora curentă lipsește, rămâne în așteptare`); continue; }
    if (Math.abs(kickoff - Date.parse(row.kickoff)) > MOVED_MS) { save({ verdict: 'unresolved', reason: 'reprogramat', legs: [] }, kept, true); continue; }
    const slug = match.slug ?? row.slug;
    try { official = gradeBuilder(row, await sources.getMatchStats(slug), now); } catch (err) {
      // 422 STATS_NOT_AVAILABLE: anulat, amânat sau neînceput. Restul e o cădere: rândul rămâne cum era.
      if (err?.status !== 422) { fails += 1; errors.push(`/stats ${slug}: ${errorBlock(err).reason}`); continue; }
      official = expireCards(row, { verdict: 'unresolved', reason: `/stats: ${errorBlock(err).reason}`, legs: [] }, now);
    }
    fails = 0;
    const read = await platformOf(row, slug);
    // Necitit sau dispărut între timp: verdictul PredictCamp deja văzut rămâne, altfel o diferență ar redeveni rezultat numărat.
    const platform = read && (read.state !== 'missing' || kept.state === 'missing') ? read : kept;
    // Ca la câștigat / pierdut: anulat e definitiv abia când PredictCamp spune la fel (sau a schimbat builderul); un verdict venit târziu se compară.
    save(official, platform, official.verdict === 'void' && (platform.state === 'changed' || (platform.state === 'graded' && platform.result === 'void')));
  }
  return { checked: due.length, errors, notes };
}

const mean = (xs) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : null);
const FAMILY = (s) => (/^Corners /.test(s ?? '') ? 'cornere' : /^Cards /.test(s ?? '') ? 'cartonașe' : /^(Over|Under) /.test(s ?? '') ? 'goluri' : /^BTTS /.test(s ?? '') ? 'ambele marchează' : 'rezultat');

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
  const out = [`### Builderele PredictCamp: declarat față de observat\n\n${s.total} buildere reținute: ${s.all.n} reglate, ${st('pending')} în așteptare, ${st('unresolved')} nerezolvate, ${st('withdrawn')} retrase înainte de start, ${st('void') ? `${st('void')} anulate, ` : ''}${st('discrepancy')} cu verdicte diferite (nu se numără).`];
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
