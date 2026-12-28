/**
 * Builderele PredictCamp (spec 006): perechea de selecții pe meci dată de `/builders`, colectată în fișă și arătată separat.
 *
 * Un builder e O SINGURĂ sursă, iar probabilitatea lui amestecă piața (ponderea e în `rules.marketWeight`, ~0,79) cu modelele
 * PredictCamp (jumătatea de cartonașe nu are preț de piață). De aceea: nu intră în `prob_eval`, nu numără la „≥ 2 surse", nu promovează un pick și nu ajunge la consiliu,
 * votanți sau SubQ: stă în fișierul lui (`detail-builders.json`), nu în `detail.json`, a cărui cale o primesc și rolurile oarbe. Șansa combinată e cea din API, niciodată produsul legurilor.
 *
 * Funcții pure; `sources` e injectat, deci testele nu ating rețeaua.
 */
import { MATRIX, evaluateRow, pct } from './marketMatrix.js';
import { rotated } from './betsCompose.js';
import { kickoffRo, leagueLabel, mdCell, slugName } from '../lib/matchInfo.js';

const REASONS = {
  no_builder: 'fără builder publicat',
  not_computed: 'necalculat încă',
  league_not_eligible: 'liga nu e acoperită de modelul de buildere',
  no_forecast: 'fără prognoză de goluri pentru meci',
  no_prices: 'fără prețuri',
  stale_prices: 'prețuri prea vechi',
  no_valid_leg: 'nicio selecție nu trece de regulile modelului',
  no_valid_pair: 'nicio pereche nu trece de regulile modelului',
  referee_changed: 'arbitrul s-a schimbat, perechea cu cartonașe se recalculează',
  outside_window: 'prea departe de start',
  BUILDERS_OFF: 'builderele sunt oprite pe PredictCamp',
  MATCH_NOT_FOUND: 'meciul nu există pe PredictCamp',
  NO_DATA_SOURCE: 'meciul n-are sursă de date',
  FIXTURE_NOT_PLAYABLE: 'meciul nu se joacă la ora anunțată (anulat / amânat)',
  not_collected: 'necolectat',
  format: 'răspuns cu formă necunoscută',
};
export const reasonText = (code) => REASONS[code] ?? String(code);

const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const price = (x) => (num(x) > 1 ? x : null);
const r1 = (x) => Math.round(x * 10) / 10;
const r2 = (x) => Math.round(x * 100) / 100;

/** Ziua calendaristică în București (`YYYY-MM-DD`), cum numără `/builders?date=`; null fără oră. */
export function bucharestDay(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bucharest', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/** Selecția API în vocabularul nostru („Over 1.5", „Corners Under 11.5", „1X"); null = piață sau parte necunoscută. */
export function selectionOf({ market, selection, line } = {}) {
  const s = String(selection ?? '');
  const side = { over: 'Over', under: 'Under' }[s];
  const total = side && num(line) !== null ? `${side} ${line}` : null;
  switch (market) {
    case 'goals_total': return total;
    case 'corners_total': return total && `Corners ${total}`;
    case 'cards_total': return total && `Cards ${total}`;
    case 'double_chance': return ['1X', 'X2', '12'].includes(s) ? s : null;
    case 'btts': return { yes: 'BTTS Yes', no: 'BTTS No' }[s] ?? null;
    case 'result': return { home: '1', draw: 'X', away: '2' }[s] ?? null;
    default: return null;
  }
}

const legOf = (l) => ({
  selection: selectionOf(l), label: l.label ?? [l.market, l.selection, l.line].filter((x) => x !== null && x !== undefined).join(' '),
  prob: pct(l.probability), price: price(l.price), price_checked_at: l.price_checked_at ?? null, model_expects: num(l.model_expects),
});
const unavailable = (code, status = 'unavailable') => ({ status, code, reason: reasonText(code) });

/** Un element `/builders` sau răspunsul `/matches/{slug}/builder` → blocul din fișă, cu fracții (0–1). */
export function normalizeBuilder(item) {
  if (item?.available === false) return unavailable(item.detailed_reason ?? item.reason ?? 'no_builder');
  const b = item?.builder;
  const legs = Array.isArray(b?.selections) ? b.selections.map(legOf) : [];
  const joint = pct(b?.combined_probability);
  if (legs.length !== 2 || legs.some((l) => l.prob === null) || !joint) return unavailable('format', 'failed');
  return {
    status: 'ok', legs, joint,
    reference_price: price(b.reference_price), reference_note: b.reference_price_note ?? null, cautious: Boolean(b.cautious),
    model_version: b.model_version ?? null, published_at: b.published_at ?? null, frozen: Boolean(b.frozen), result: b.result ?? null,
    kickoff: item.match?.kickoff ?? null,
  };
}

/** Blocul unei erori: un cod cunoscut e o stare a platformei (`unavailable`); restul e o cădere a citirii (`failed`). */
export function errorBlock(err) {
  // `code` numeric vine de la DOMException (timeout = 20), nu din API.
  const code = typeof err?.code === 'string' ? err.code
    : ['AbortError', 'TimeoutError'].includes(err?.name) ? 'timp de răspuns depășit'
      : err?.status ? `HTTP ${err.status}` : err?.message ?? 'eroare';
  return unavailable(code, REASONS[code] ? 'unavailable' : 'failed');
}
async function call(fn) {
  try { return { ok: true, data: await fn() }; } catch (err) { return { ok: false, block: errorBlock(err) }; }
}

const figures = (f) => ({ n: num(f?.builders) ?? 0, stated: pct(f?.stated_probability), observed: pct(f?.observed_probability) });
export function normalizeModel(r) {
  if (!r.ok) return { status: r.block.status, reason: r.block.reason };
  const d = r.data ?? {};
  return { status: 'ok', version: d.model_version ?? null, held_out: figures(d.backtest), live: figures(d.live), market_weight: num(d.rules?.marketWeight) };
}

/**
 * Un apel `/builders` pe zi + unul pentru model; `/matches/{slug}/builder` doar pe meciurile nelistate, ca să aibă motivul.
 * După prima cădere (`failed`) restul meciurilor nelistate primesc aceeași stare fără apel: cu timeout-uri, 30 de apeluri ar ține ~23 de minute.
 * Nicio cădere nu aruncă: fiecare meci primește un builder sau `{ status, reason }`.
 * @param {object} a.sources  `{ listBuilders, getMatchBuilder, getBuilderModel }`
 * @param {{slug:string, kickoff:string|null}[]} a.matches
 */
export async function collectBuilders({ sources, matches, now = new Date() }) {
  const collected_at = now.toISOString();
  const bySlug = {};
  const model = normalizeModel(await call(() => sources.getBuilderModel()));
  const byDay = new Map();
  let down = null;
  for (const m of matches) { const d = bucharestDay(m.kickoff); byDay.set(d, [...(byDay.get(d) ?? []), m]); }
  // Zilele cunoscute întâi: o listă căzută oprește și apelurile pentru meciurile fără oră.
  for (const [date, ms] of [...byDay].sort(([a], [b]) => (a === null) - (b === null))) {
    let listed = new Map();
    if (date) {
      const res = await call(() => sources.listBuilders({ date }));
      const block = !res.ok ? res.block : Array.isArray(res.data?.builders) ? null : unavailable('format', 'failed');
      // Lista a căzut sau builderele sunt oprite: aceeași stare pe toată ziua, fără un apel pe meci.
      if (block) { down = block; for (const m of ms) bySlug[m.slug] = { ...block, collected_at }; continue; }
      listed = new Map(res.data.builders.map((b) => [b?.match?.slug, b]));
    }
    for (const m of ms) {
      let item = listed.get(m.slug);
      if (!item && down) { bySlug[m.slug] = { ...down, collected_at }; continue; }
      if (!item) {
        const res = await call(() => sources.getMatchBuilder(m.slug));
        if (!res.ok && (res.block.status === 'failed' || res.block.code === 'BUILDERS_OFF')) down = res.block;
        if (!res.ok) { bySlug[m.slug] = { ...res.block, collected_at }; continue; }
        item = res.data;
      }
      bySlug[m.slug] = { ...normalizeBuilder(item), collected_at };
    }
  }
  return { model, collected_at, matches: bySlug };
}

/** Fișierul builderelor de lângă fișă: `detail.json` → `detail-builders.json`. */
export const buildersFile = (detailFile) => detailFile.replace(/(\.json)?$/, '-builders.json');

/** Fișa cu builderele lângă fiecare meci, doar în memorie: `detail` rămâne neatins. */
export function attachBuilders(detail, collected) {
  if (!collected?.matches) return detail;
  return { ...detail, builders: { model: collected.model, collected_at: collected.collected_at },
    matches: Object.fromEntries(Object.entries(detail.matches ?? {}).map(([slug, d]) => [slug, collected.matches[slug] ? { ...d, builder: collected.matches[slug] } : d])) };
}

/** Cota corectă estimată (1/p) și EV la prețul de referință; EV null fără preț. */
export const valueOf = (b) => ({
  fair_price: r2(1 / b.joint),
  ev_pct: b.reference_price ? r1((b.joint * b.reference_price - 1) * 100) : null,
});

/**
 * Ce zice analiza noastră pe aceeași piață: rândul matricei (`marketMatrix`). `neevaluat` când avem sub 2 surse,
 * `nu e de acord` la o diferență de cel puțin 15 pp (`MATRIX.spreadPp`, pragul de dezacord dintre surse).
 */
export function compareLeg(leg, row) {
  if (!leg.selection) return { status: 'neevaluat', note: 'piață necunoscută' };
  if (!row || row.prob_eval === null || row.prob_eval === undefined) {
    const g = row?.granular;
    return { status: 'neevaluat', note: g ? `doar granular ${g.calibrated ? '' : 'brut '}${g.freq_pct}%` : 'fără sursă la noi' };
  }
  const own = Math.round(row.prob_eval * 100);
  if (row.sources_n < MATRIX.minSources) return { status: 'neevaluat', note: `o singură sursă, ${own}%` };
  const gap = r1((leg.prob - row.prob_eval) * 100);
  return { status: Math.abs(gap) >= MATRIX.spreadPp ? 'nu e de acord' : 'de acord', note: `noi ${own}%`, gap_pp: gap };
}

const p0 = (x) => `${Math.round(x * 100)}%`;
/** Starea validării, în cuvinte: „nevalidat" cât timp testul final al versiunii n-are rezultate. */
export function validationText(model) {
  if (model?.status !== 'ok') return `starea validării necunoscută (${model?.reason ?? 'necitită'})`;
  const f = (name, x) => (x.n ? `${name}: ${x.n} buildere, declarat ${x.stated === null ? '—' : p0(x.stated)}, observat ${x.observed === null ? '—' : p0(x.observed)}` : `${name}: 0 buildere`);
  return `${model.held_out.n ? '' : '**nevalidat încă**; '}${f('test final', model.held_out)}; ${f('live', model.live)}`;
}

/**
 * Secțiunea 11 a raportului zilei. Builderele nu sunt bilete: nu au trecut prin consiliu, validatori sau vot.
 * @param {object} a.detail      `attachBuilders(fișa, fișierul builderelor)`
 * @param {object} [a.records]   slug → înregistrarea din pipeline (`markets[]`); fără ea rândul se evaluează din fișă
 * @param {object} [a.externals] slug → scores24 (rotația)
 * @param {object[]} [a.decisions] deciziile votului orb
 * @param {string[]|null} [a.active] meciurile încă în joc în rulare
 */
export function buildersSection({ detail, records = {}, externals = {}, decisions = [], active = null, index = new Map() }) {
  // Un meci fără bloc (fișă căzută) apare la „fără builder", cu motivul: niciunul nu dispare.
  const all = Object.entries(detail?.matches ?? {}).map(([slug, d]) => [slug, d?.builder ? d : { ...d, builder: unavailable('not_collected') }]);
  if (!all.some(([, d]) => d.builder.code !== 'not_collected')) return { n: 11, md: '_Builderele PredictCamp nu au fost colectate în fișă._' };
  const info = (slug) => index.get(slug) ?? detail.matches[slug].match ?? {};
  const name = (slug) => { const m = info(slug); return m.home && m.away ? `${m.home} – ${m.away}` : slugName(slug); };
  const t = (slug) => Date.parse(info(slug).kickoff ?? '') || Infinity;
  const rows = all.filter(([, d]) => d.builder.status === 'ok').sort(([a], [b]) => t(a) - t(b));
  const votes = new Map(decisions.map((d) => [`${d.slug}|${d.selection}`, d.verdict]));
  const evs = [];
  const count = {};
  const lines = rows.map(([slug, d]) => {
    const b = d.builder;
    const v = valueOf(b);
    if (v.ev_pct !== null) evs.push(v.ev_pct);
    const cell = (l) => {
      const own = l.selection ? records[slug]?.markets?.find((m) => m.selection === l.selection) ?? evaluateRow(l.selection, { detail: d }) : null;
      const c = compareLeg(l, own);
      count[c.status] = (count[c.status] ?? 0) + 1;
      const vote = votes.get(`${slug}|${l.selection}`);
      return mdCell(`${l.label} ${p0(l.prob)} — ${c.status} (${c.note}${vote ? `; votul nostru: ${vote}` : ''})`);
    };
    const notes = [];
    if (b.result) notes.push({ won: 'câștigat', lost: 'pierdut', void: 'anulat' }[b.result] ?? b.result);
    if (active && !active.includes(slug)) notes.push('⛔ meciul nu mai e în joc');
    // Constituția, principiul V: niciun rezultat pe o echipă cu rezervele.
    if (b.legs.some((l) => l.selection && rotated(l.selection, externals[slug]))) notes.push('⛔ rotație masivă pe partea selecției: nu se joacă');
    if (b.cautious) notes.push('șansă combinată prudentă');
    const m = info(slug);
    return `| ${mdCell(kickoffRo(m.kickoff))} | ${mdCell(leagueLabel(m.league, { slug }))} | ${mdCell(name(slug))} | ${b.legs.map(cell).join(' | ')} | ${p0(b.joint)} | ${b.reference_price ?? '—'} | ${v.fair_price} | ${v.ev_pct === null ? '— (fără preț)' : `${v.ev_pct > 0 ? '+' : ''}${v.ev_pct}%`} | ${mdCell(notes.join('; ') || '—')} |`;
  });
  const model = detail.builders?.model;
  // Cartonașele n-au preț de piață (spec 189): ponderea din `rules` nu e a lor.
  const noCardsPrice = rows.some(([, d]) => d.builder.legs.some((l) => l.selection?.startsWith('Cards '))) ? ' doar pe selecțiile cu preț; cartonașele nu au preț de piață' : '';
  const versions = [...new Set(rows.map(([, d]) => d.builder.model_version).filter(Boolean))];
  const read = all.map(([, d]) => d.builder.collected_at).filter(Boolean).sort()[0];
  const without = new Map();
  for (const [slug, d] of all.filter(([, x]) => x.builder.status !== 'ok').sort(([a], [b]) => t(a) - t(b))) without.set(d.builder.reason, [...(without.get(d.builder.reason) ?? []), name(slug)]);
  const out = [
    `_Model ${versions.join(', ') || model?.version || 'necunoscut'} — ${validationText(model)}. Citit ${kickoffRo(read)}._`,
    `_O singură sursă${model?.market_weight ? `, în care piața are ponderea ${r2(model.market_weight)}` : ', amestecată cu piața'}${noCardsPrice}: nu numără ca vot sau confirmare, nu a trecut prin consiliu, validatori sau vot orb și nu intră în biletele de mai sus. „De acord” înseamnă doar o diferență sub ${MATRIX.spreadPp} pp față de șansa noastră prudentă (minimul surselor), nu o confirmare independentă: și matricea noastră citește totalurile PredictCamp._`,
  ];
  if (lines.length) {
    out.push(`| Ora (RO) | Liga | Meci | Selecția 1 | Selecția 2 | Șansă combinată | Preț de referință | Cotă corectă est. (1/p) | EV la prețul de referință | Observații |\n|---|---|---|---|---|---|---|---|---|---|\n${lines.join('\n')}`);
    const pos = evs.filter((x) => x > 0).length;
    out.push([
      `**${lines.length} buildere.** Leguri: ${['de acord', 'nu e de acord', 'neevaluat'].map((k) => `${count[k] ?? 0} ${k}`).join(', ')}.`,
      evs.length ? `EV mediu la prețul de referință: ${r1(evs.reduce((a, x) => a + x, 0) / evs.length)}%; EV pozitiv: ${pos} din ${evs.length}.` : 'Fără prețuri (cheie fără scope admin sau preț lipsă): EV necunoscut.',
      'Prețul de referință e produsul cotelor medii; prețul unui Bet Builder la casă e de regulă mai mic, deci EV-ul real e mai slab. Șansa combinată vine rotunjită la procent, deci EV-ul are o marjă de circa ±1 pp.',
    ].join(' '));
  } else out.push('_Niciun meci din rulare nu are builder._');
  if (without.size) out.push(`**Fără builder:**\n${[...without].map(([why, names]) => `- ${why} (${names.length}): ${names.map(mdCell).join(', ')}`).join('\n')}`);
  return { n: 11, md: out.join('\n\n') };
}

export default { collectBuilders, attachBuilders, buildersFile, errorBlock, normalizeBuilder, normalizeModel, selectionOf, bucharestDay, valueOf, compareLeg, validationText, buildersSection, reasonText };
