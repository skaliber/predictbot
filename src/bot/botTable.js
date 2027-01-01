/**
 * Predicțiile celor 7 boți în /bets (spec 011). INFORMATIV: nu intră în niciun calcul (FR-026).
 * Fișierul `<detail>-bots.json` conține prețul, deci calea lui nu se dă rolurilor oarbe; în dosar ajunge doar `blindBlock`.
 * Funcții pure; `readStored` și `compute` sunt injectate (src/bot/botSources.js), deci testele nu ating rețeaua.
 */
import { agreementOf, blindProbs, contextFrom, directionOf, modelParams } from './blindBots.js';
import { getPersonality, personalities } from './personalities.js';
import { kickoffRo, leagueLabel, mdCell, slugName } from '../lib/matchInfo.js';

export const BOT_IDS = Object.keys(personalities);
export const NOTICE = 'Șansele 1/X/2 ale celor 7 boți, reconstituite doar din modelele de goluri și Elo, cu ajustarea fiecăruia pe formă și H2H. '
  + 'Informativ: nu e dovadă și nu intră în niciun calcul. Boții folosesc aceleași modele cu ponderi diferite, deci 7 din 7 nu sunt 7 păreri independente. '
  + 'Formează-ți întâi părerea din date, apoi compară.';
export const REDO = 'node scripts/withSecrets.js node scripts/bots.js collect --detail=<detail.json>';

const KEYS = ['1', 'X', '2'];
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const vec = (o) => KEYS.map((k) => o[k]);
const obj = (v) => Object.fromEntries(KEYS.map((k, i) => [k, v[i]]));
const beforeKickoff = (raw, kickoff) => Date.parse(raw?.computed_at) < Date.parse(kickoff);

/** Ultima predicție pe (bot, meci) cu `computed_at` înaintea startului curent; meci fără start valid = nimic. */
export function selectLatest(rows, matches) {
  const out = Object.fromEntries(matches.map((m) => [m.slug, {}]));
  const ko = new Map(matches.map((m) => [m.slug, m.kickoff]));
  for (const r of rows ?? []) {
    const id = r?.bot?.id;
    if (!BOT_IDS.includes(id) || r.error || !ko.has(r.slug) || !beforeKickoff(r, ko.get(r.slug))) continue;
    const prev = out[r.slug][id];
    if (!prev || Date.parse(r.computed_at) >= Date.parse(prev.computed_at)) out[r.slug][id] = r;
  }
  return out;
}

/** O predicție brută → forma din fișier; null când e eșuată sau incompletă. */
export function normalizeBot(raw) {
  const id = raw?.bot?.id;
  if (!BOT_IDS.includes(id) || raw.error || !Number.isFinite(Date.parse(raw.computed_at))) return null;
  const p = raw.probabilities ?? {};
  const pcts = [p.home_win_pct, p.draw_pct, p.away_win_pct];
  if (!pcts.every((x) => num(x) !== null) || Math.abs(pcts.reduce((a, b) => a + b, 0) - 100) > 2) return null;
  let blind = null;
  try { blind = blindProbs({ params: modelParams(raw), context: contextFrom(raw.reasoning?.bullets ?? []), botId: id }); } catch { /* fără variantă oarbă */ }
  const selection = raw.selection ?? null;
  return {
    selection, label: selection ? String(raw.prediction ?? selection).replace(` (${selection})`, '') : null, market: raw.market ?? null,
    probs: obj(pcts.map((x) => x / 100)), confidence_pct: num(raw.confidence), edge_pct: num(raw.edge_pct), ev_pct: num(raw.ev_percent),
    no_bet_reason: selection ? null : raw.no_bet_reason ?? null, computed_at: raw.computed_at, lab: raw.model_weights?.lab > 0,
    blind: blind?.every(Number.isFinite) ? obj(blind) : null,
  };
}

/** Prețul de-vigat 1X2 văzut de boți, din cea mai nouă predicție care îl are. */
function marketOf(raws) {
  for (const r of [...raws].sort((a, b) => Date.parse(b.computed_at) - Date.parse(a.computed_at))) {
    const v = KEYS.map((k) => r.candidates?.find((c) => c.market === '1x2' && c.selection === k)?.market_fair_prob);
    if (v.every(Number.isFinite)) return obj(v);
  }
  return null;
}

/** Rândurile utilizabile, pe bot, în ordinea fixă. */
function usable(raws) {
  const bots = {};
  const used = [];
  for (const id of BOT_IDS) {
    const raw = raws[id];
    const b = raw && normalizeBot(raw);
    if (b) { bots[id] = b; used.push(raw); }
  }
  return { bots, used, n: used.length };
}

function entryOf(set, origin, why) {
  const a = agreementOf(Object.values(set.bots).map((b) => vec(b.probs)));
  const status = set.n === BOT_IDS.length ? 'ok' : set.n ? 'partial' : 'missing';
  return {
    status, origin: set.n ? origin : null, reason: status === 'ok' ? null : `lipsesc ${BOT_IDS.length - set.n} din ${BOT_IDS.length}: ${why ?? 'nicio predicție salvată'}`,
    bots: set.bots, market: marketOf(set.used), agreement: a && { direction: a.direction, n: a.n, of: a.of, mean: obj(a.mean) },
  };
}

/** Raportul nu arată slug-uri: în mesajele de eroare devin „meci”. */
const noSlug = (msg, slug) => String(msg).split(/([\w-]+)/).map((w) => (w === slug ? 'meci' : w)).join('');
/** Căderi la rând după care restul meciurilor nu se mai cer: un singur meci stricat nu le oprește pe celelalte. */
const BREAK_AFTER = 2;
const isNetwork = (err) => !err?.status || err.status >= 500 || err.status === 429;

/**
 * FR-001/002: întâi ce a salvat crawler-ul; dacă lipsește vreun bot și meciul n-a început, toți 7 se recalculează (aceeași oră).
 * Nu aruncă niciodată.
 * @param {{slug:string, kickoff:string|null}[]} a.matches
 * @param {(matches) => object[]} a.readStored
 * @param {(slug, match) => Promise<object[]>} a.compute
 */
export async function collectBots({ matches, readStored, compute, now = new Date() }) {
  const source = { status: 'ok', reason: null };
  let stored = [];
  try { stored = await readStored(matches) ?? []; } catch (err) { Object.assign(source, { status: 'failed', reason: err.message }); }
  const latest = selectLatest(stored, matches);
  const out = {};
  let failures = 0;
  for (const m of matches) {
    let set = usable(latest[m.slug] ?? {});
    let origin = 'crawler';
    let why = null;
    const ko = Date.parse(m.kickoff);
    if (set.n < BOT_IDS.length) {
      if (!Number.isFinite(ko)) why = 'fără oră de start';
      else if (new Date(now).getTime() >= ko) why = 'meciul a început, nu se recalculează';
      else if (failures >= BREAK_AFTER) why = `calcul oprit după ${BREAK_AFTER} căderi la rând ale API-ului; refă cu bots.js collect`;
      else {
        try {
          const rows = await compute(m.slug, m) ?? [];
          failures = 0;
          const live = usable(selectLatest(rows.map((r) => ({ ...r, slug: m.slug })), [m])[m.slug]);
          if (live.n > set.n) { set = live; origin = 'live'; }
          if (set.n < BOT_IDS.length) why = `calcul incomplet${rows.find((r) => r?.error) ? `: ${noSlug(rows.find((r) => r.error).error, m.slug)}` : ''}`;
        } catch (err) {
          why = `calcul eșuat: ${noSlug(err?.message ?? err, m.slug)}`;
          failures = isNetwork(err) ? failures + 1 : 0;
        }
      }
    }
    out[m.slug] = entryOf(set, origin, why);
  }
  return { collected_at: new Date(now).toISOString(), source, matches: out };
}

/** Fișierul boților de lângă fișă: `detail.json` → `detail-bots.json`. */
export const botsFile = (detailFile) => detailFile.replace(/(\.json)?$/, '-bots.json');

const pct1 = (x) => Math.round(x * 1000) / 10;

/** FR-004: blocul din dosar, construit câmp cu câmp. Nimic despre preț, alegere sau încredere; niciun text din sursă. */
export function blindBlock(entry) {
  const list = BOT_IDS.map((id) => [id, entry?.bots?.[id]]).filter(([, b]) => b?.blind && vec(b.blind).every(Number.isFinite));
  if (!list.length) return { available: false, reason: entry ? 'nicio predicție utilizabilă pentru meci' : 'predicțiile boților nu au fost colectate' };
  const chances = (v) => ({ home: pct1(v[0]), draw: pct1(v[1]), away: pct1(v[2]) });
  const a = agreementOf(list.map(([, b]) => vec(b.blind)));
  const times = list.map(([, b]) => Date.parse(b.computed_at)).filter(Number.isFinite);
  return {
    available: true, notice: NOTICE, computed_at: times.length ? new Date(Math.max(...times)).toISOString() : null,
    bots: Object.fromEntries(list.map(([id, b]) => [id, { ...chances(vec(b.blind)), direction: directionOf(vec(b.blind)) }])),
    agreement: { direction: a.direction, n: a.n, of: a.of }, mean: chances(a.mean),
    missing: BOT_IDS.filter((id) => !list.some(([x]) => x === id)),
  };
}

const triple = (p) => (p ? vec(p).map((x) => Math.round(x * 100)).join(' / ') : '—');
const signed = (x, unit) => (num(x) === null ? '—' : `${x > 0 ? '+' : ''}${x}${unit}`);

/**
 * Secțiunea 12 a raportului zilei (FR-008/009).
 * @param {object|null} a.collected  fișierul boților
 * @param {Map} a.index              slug → { home, away, league, kickoff }
 * @param {string[]|null} a.active   meciurile încă în joc; fiecare primește un rând
 * @param {string[]} a.focus         meciurile cu pariuri trecute de consiliu
 */
export function botsSection({ collected, index = new Map(), active = null, focus = [], maxDetail = 15, full = false }) {
  if (!collected?.matches) return { n: 12, md: `_Predicțiile boților nu au fost colectate; se refac cu \`${REDO}\`._` };
  const t = (s) => Date.parse(index.get(s)?.kickoff ?? '') || Infinity;
  const slugs = [...new Set([...(active ?? []), ...Object.keys(collected.matches)])].sort((a, b) => t(a) - t(b) || a.localeCompare(b));
  const head = (slug) => {
    const m = index.get(slug) ?? {};
    return `${mdCell(kickoffRo(m.kickoff))} | ${mdCell(leagueLabel(m.league, { slug }))} | ${mdCell(m.home && m.away ? `${m.home} – ${m.away}` : slugName(slug))}`;
  };
  const entry = (slug) => collected.matches[slug] ?? { status: 'missing', reason: 'necolectat', bots: {} };
  const agree = (a) => (a ? `${a.n} din ${a.of}` : '—');
  const summary = slugs.map((slug) => {
    const e = entry(slug);
    const bots = Object.values(e.bots);
    const times = bots.map((b) => b.computed_at).sort();
    const spread = times.length > 1 && Date.parse(times.at(-1)) - Date.parse(times[0]) > 3600000;
    const notes = [e.origin === 'live' ? 'calculat pe loc' : e.origin === 'crawler' ? 'crawler' : '', e.reason ? `lipsește: ${e.reason}` : '',
      spread ? `ore diferite: cea mai veche ${kickoffRo(times[0])}` : '',
      active && !active.includes(slug) ? '⛔ meciul nu mai e în joc' : ''].filter(Boolean).join('; ');
    return `| ${head(slug)} | ${agree(e.agreement)} | ${e.agreement?.direction ?? '—'} | ${triple(e.agreement?.mean)} | ${triple(e.market)} | ${bots.length ? bots.filter((b) => b.selection).length : '—'} | ${times.length ? mdCell(kickoffRo(times.at(-1))) : '—'} | ${mdCell(notes || '—')} |`;
  });
  const shown = !full && slugs.length > maxDetail ? slugs.filter((s) => focus.includes(s)) : slugs;
  const detail = shown.flatMap((slug) => {
    const e = entry(slug);
    return BOT_IDS.map((id) => {
      const b = e.bots[id];
      const name = getPersonality(id).name;
      if (!b) return `| ${head(slug)} | ${mdCell(name)} | lipsește | — | — | — | — | ${agree(e.agreement)} |`;
      const choice = b.selection ? b.label ?? b.selection : `NO BET${b.no_bet_reason ? `: ${b.no_bet_reason}` : ''}`;
      return `| ${head(slug)} | ${mdCell(name)} | ${mdCell(choice)} | ${triple(b.probs)} | ${b.confidence_pct === null ? '—' : `${b.confidence_pct}%`} | ${signed(b.edge_pct, ' pp')} | ${signed(b.ev_pct, '%')} | ${agree(e.agreement)} |`;
    });
  });
  const out = [
    '_informativ, nu schimbă alegerea: nu intră în niciun calcul, iar consiliul vede doar varianta fără preț_',
    'Cei 7 boți folosesc aceleași modele cu ponderi diferite, deci 7 din 7 nu sunt 7 păreri independente. Măsurarea (spec 011) nu a găsit informație peste preț.',
  ];
  if (collected.source?.status === 'failed') out.push(`_Fișierele crawler-ului nu au putut fi citite: ${collected.source.reason}._`);
  out.push(slugs.length
    ? `| Ora (RO) | Liga | Meci | Acord | Direcție | Media 1/X/2 % | Preț de-vigat 1/X/2 % | Boți cu pariu | Calculat | Sursă / lipsă |\n|---|---|---|---|---|---|---|---|---|---|\n${summary.join('\n')}`
    : '_Niciun meci în rulare._');
  if (detail.length) out.push(`| Ora (RO) | Liga | Meci | Bot | Alegere | 1/X/2 % | Încredere | Valoare | EV | Acord |\n|---|---|---|---|---|---|---|---|---|---|\n${detail.join('\n')}`);
  if (shown.length < slugs.length) out.push(`_Pe ecran sunt meciurile cu pariuri trecute de consiliu; ${slugs.length - shown.length} meciuri au rândurile pe bot doar în export._`);
  return { n: 12, md: out.join('\n\n') };
}

export default { selectLatest, normalizeBot, collectBots, botsFile, blindBlock, botsSection, BOT_IDS };
