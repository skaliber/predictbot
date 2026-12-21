/**
 * Toate opțiunile de bilete, nu doar lista scurtă (cerința din 20 dec 2026).
 *
 * Lista scurtă (max. 6, plafoane pe tip) e pentru votul orb; din 5 meciuri la vot iese un singur
 * builder. Aici se enumeră TOATE combinațiile din ce a trecut de consiliu (3/3, șansă ≥ 78%),
 * fără să se mai excludă un meci sau o linie fiindcă a apărut deja într-un alt bilet: „Peste 1.5”
 * poate fi în mai multe bilete, același meci în mai multe combinații. Regula rămâne una singură:
 * într-un bilet, meciurile sunt diferite.
 *
 * Doar biletele publicate pe server au trecut prin validatori și vot orb. Restul sunt alternative:
 * se arată în tabele separate, cu statusul fiecărui leg (votat / fără vot orb), și nu se trimit serverului.
 */
import { kickoffRo, leagueLabel, mdCell } from '../lib/matchInfo.js';
import { legCardsMarkdown } from './legCards.js';
import { matrixCombos, multiCombos, limitPool } from './combos.js';

const r = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
const pct = (x) => `${Math.round(x * 100)}%`;
const TARGET = [1.5, 1.6];
const NEAR = [[1.3, 1.5], [1.6, 1.8]];
const DOUBLES = [1.3, 1.6];

/** Legurile din pool: șansa consiliului, cota reală sau estimată 1/șansă, statusul din votul orb. */
export function optionLegs(eligible, decisions = []) {
  const voted = new Map(decisions.map((d) => [`${d.slug}|${d.selection}`, d]));
  const seen = new Set();
  const out = [];
  for (const p of eligible ?? []) {
    const key = `${p.slug}|${p.selection}`;
    if (seen.has(key) || !(p.prob > 0)) continue;
    seen.add(key);
    const real = p.odds > 1;
    const v = voted.get(key);
    out.push({
      slug: p.slug, selection: p.selection, prob: p.prob,
      odds: real ? p.odds : r(1 / p.prob, 2), odds_estimated: !real, odds_source: real ? p.odds_source ?? null : 'estimată',
      status: v ? (v.verdict === 'confirmed' ? 'votat: confirmat' : `votat: ${v.verdict}`) : 'fără vot orb',
      unvalidated: Boolean(p.unvalidated),
    });
  }
  return out;
}

function combos(legs, size) {
  const res = [];
  const rec = (start, picked) => {
    if (picked.length === size) { res.push(picked.slice()); return; }
    for (let i = start; i < legs.length; i += 1) {
      if (picked.some((l) => l.slug === legs[i].slug)) continue;
      picked.push(legs[i]); rec(i + 1, picked); picked.pop();
    }
  };
  rec(0, []);
  return res;
}

const ticket = (ls) => ({
  odds: r(ls.reduce((o, l) => o * l.odds, 1), 2),
  prob: r(ls.reduce((p, l) => p * l.prob, 1), 4),
  estimated: ls.some((l) => l.odds_estimated),
  legs: ls.map(({ slug, selection, prob, odds, odds_estimated, odds_source, status }) => ({ slug, selection, prob, odds, odds_estimated, odds_source, status })),
});
const between = (x, [lo, hi]) => x >= lo - 1e-9 && x <= hi + 1e-9;
// Cele mai probabile, dar un leg apare în cel mult `maxUse` bilete din tabel, ca tabelul să arate combinații diferite,
// nu aceleași două leguri cu un al treilea schimbat.
const best = (list, n, maxUse = 3) => {
  const used = new Map();
  const out = [];
  for (const t of list.sort((a, b) => b.prob - a.prob || b.odds - a.odds)) {
    const keys = t.legs.map((l) => `${l.slug}|${l.selection}`);
    if (keys.some((k) => (used.get(k) ?? 0) >= maxUse)) continue;
    for (const k of keys) used.set(k, (used.get(k) ?? 0) + 1);
    out.push(t);
    if (out.length >= n) break;
  }
  return out;
};

/**
 * @param eligible  `composeShortlist(...).eligible`
 * @param decisions `report.decisions` (verdictul votului orb pe legurile votate)
 * @param published `report.slips` (biletele de pe server)
 */
/**
 * @param matrices  slug → `{ matrix, picks }`: matricea de scoruri a meciului și selecțiile lui (combinații pe același meci)
 * @param tiers     Map|object slug → clasa de date (ordonează combinațiile la șansă comparabilă)
 * @param rotations slug → `{ heavy, changes }` / `risk` din fișa meciului (rotația scoate combinația)
 */
export function slipOptions({ eligible, decisions = [], published = [], max = Infinity, matrices = {}, tiers = null, rotations = {} }) {
  // Piețele nevalidate (AH, DNB, cornere…) pot fi leg sigur, dar nu intră în combinații de valoare; aici sunt informative.
  const legs = optionLegs(eligible, decisions).filter((l) => !l.unvalidated);
  const triples = combos(legs, 3).map(ticket);
  const doubles = combos(legs, 2).map(ticket);
  const inTarget = triples.filter((t) => between(t.odds, TARGET));
  const near = triples.filter((t) => !between(t.odds, TARGET) && NEAR.some((x) => between(t.odds, x)));
  const dbl = doubles.filter((t) => between(t.odds, DOUBLES));
  const comboLegs = legs.map((l) => ({
    ...l, vote_state: l.status === 'votat: confirmat' ? 'confirmat' : 'fara_vot_orb',
    data_tier: (tiers instanceof Map ? tiers.get(l.slug) : tiers?.[l.slug]) ?? null,
    rotation: rotations[l.slug]?.rotation ?? rotations[l.slug] ?? null, risk: rotations[l.slug]?.risk ?? null,
  }));
  return {
    legs, published,
    counts: { legs: legs.length, triples: triples.length, in_target: inTarget.length, near: near.length, doubles: dbl.length },
    in_target: best(inTarget, max), near: best(near, max), doubles: best(dbl, max),
    combos: {
      // FR-020: șansa din matrice + nota de corelație; cotă estimată, nu se trimit serverului
      same_match: Object.entries(matrices).flatMap(([slug, m]) => matrixCombos(m.matrix, m.picks ?? [], { slug, rotation: rotations[slug]?.rotation ?? rotations[slug] ?? null, risk: rotations[slug]?.risk ?? null })).sort((a, b) => b.prob - a.prob),
      // FR-019: 4–5 leguri pe meciuri diferite, șansa din produs; 2–3 leguri sunt în tabelele 3–5
      multi: multiCombos(comboLegs, { minLegs: 4, maxLegs: 5 }),
      // Limita de calcul se spune în tabel: câte leguri au intrat din câte (restul nu se pierde, doar nu se combină)
      multi_pool: (({ used, total }) => ({ used, total }))(limitPool(comboLegs, 5)),
    },
  };
}

const head = '| Ora (RO) | Liga | Meci | Bilet | Pick | Șansă | Cotă | Prag (1/cotă) | Status |\n|---|---|---|---|---|---|---|---|---|';

/** Un tabel de bilete: un rând pe leg, apoi un rând „Total”. `index`: slug → { home, away, league, kickoff }. */
function ticketsTable(tickets, index, prefix) {
  const rows = [];
  tickets.forEach((t, i) => {
    const id = `${prefix}${i + 1}`;
    const when = (l) => Date.parse(index.get(l.slug)?.kickoff ?? '') || Infinity;
    for (const l of t.legs.slice().sort((a, b) => when(a) - when(b))) {
      const m = index.get(l.slug);
      rows.push(`| ${kickoffRo(m?.kickoff)} | ${mdCell(leagueLabel(m?.league, { slug: l.slug }))} | ${mdCell(m?.home && m?.away ? `${m.home} – ${m.away}` : l.slug)} | ${id} | ${mdCell(l.selection)} | ${pct(l.prob)} | ${l.odds}${l.odds_estimated ? ' (est.)' : ''} | ${pct(1 / l.odds)} | ${l.status} |`);
    }
    rows.push(`| — | — | **Total ${id}** | ${id} | ${t.legs.length} leguri | **${pct(t.prob)}** | **${t.odds}**${t.estimated ? ' (est.)' : ''} | ${pct(1 / t.odds)} | ${t.legs.every((l) => l.status.startsWith('votat')) ? 'toate votate' : 'cu leguri fără vot orb'} |`);
  });
  return rows.length ? `${head}\n${rows.join('\n')}` : '_nicio combinație_';
}

/** Combinațiile `multi` ⇒ forma de bilet a tabelelor (statusul legului: votat / fără vot orb). */
const multiTickets = (list) => list.map((c) => ({
  odds: c.odds, prob: c.prob, estimated: c.estimated,
  legs: c.legs.map((l) => ({ ...l, status: l.vote_state === 'confirmat' ? 'votat: confirmat' : 'fără vot orb' })),
}));

export const MULTI_SHOWN = 20;

/** Tabelele separat (raportul zilei le pune în secțiuni diferite): publicate, toate pariurile, buildere, aproape, duble. */
export function optionsParts(opts, index, { multiShown = Infinity } = {}) {
  const { legs, published, counts } = opts;
  const pubTickets = published.map((s) => ({
    odds: s.total_odds, prob: s.prob, estimated: (s.legs ?? []).some((l) => l.odds_estimated ?? legs.find((x) => x.slug === l.slug && x.selection === l.selection)?.odds_estimated),
    // Legurile publicate nu poartă marcajul „estimată”: îl luăm din pool, după meci și selecție.
    legs: (s.legs ?? []).map((l) => ({ ...l, odds_estimated: Boolean(l.odds_estimated ?? legs.find((x) => x.slug === l.slug && x.selection === l.selection)?.odds_estimated), status: 'votat' })),
  }));
  const byTime = legs.slice().sort((a, b) => (Date.parse(index.get(a.slug)?.kickoff ?? '') || Infinity) - (Date.parse(index.get(b.slug)?.kickoff ?? '') || Infinity) || b.prob - a.prob);
  const allRows = byTime.map((l) => {
    const m = index.get(l.slug);
    return `| ${kickoffRo(m?.kickoff)} | ${mdCell(leagueLabel(m?.league, { slug: l.slug }))} | ${mdCell(m?.home && m?.away ? `${m.home} – ${m.away}` : l.slug)} | ${mdCell(l.selection)} | ${pct(l.prob)} | ${l.odds}${l.odds_estimated ? ' (est.)' : ''} (${l.odds_source ?? '—'}) | ${pct(1 / l.odds)} | ${l.status} |`;
  });
  return {
    published: [
      '### Tabel 1 — Biletele publicate pe server (au trecut de validatori și vot orb)',
      pubTickets.length ? ticketsTable(pubTickets, index, 'P') : '_serverul n-a publicat niciun bilet_',
    ].join('\n\n'),
    all: [
      `### Tabel 2 — Toate pariurile care au trecut de consiliu (3/3, ≥ 78%): ${counts.legs}`,
      `| Ora (RO) | Liga | Meci | Pick | Șansă | Cotă (sursă) | Prag (1/cotă) | Status |\n|---|---|---|---|---|---|---|---|\n${allRows.join('\n')}`,
    ].join('\n\n'),
    in_target: [`### Tabel 3 — Buildere în ținta 1.5–1.6, 3 leguri pe meciuri diferite (${counts.in_target} combinații, cele mai probabile)`, ticketsTable(opts.in_target, index, 'B')].join('\n\n'),
    near: [`### Tabel 4 — Aproape de țintă, cota 1.3–1.5 sau 1.6–1.8 (${counts.near} combinații)`, ticketsTable(opts.near, index, 'C')].join('\n\n'),
    doubles: [`### Tabel 5 — Duble, 2 leguri, cota 1.3–1.6 (${counts.doubles} combinații)`, ticketsTable(opts.doubles, index, 'D')].join('\n\n'),
    same_match: [
      `### Combinații pe același meci (${opts.combos?.same_match?.length ?? 0} combinații, șansa din matrice)`,
      opts.combos?.same_match?.length ? `| Ora (RO) | Liga | Meci | Combinație | Șansă (din matrice) | Cotă | Corelație | Stare |\n|---|---|---|---|---|---|---|---|\n${opts.combos.same_match.map((c) => {
        const m = index.get(c.legs[0].slug);
        return `| ${kickoffRo(m?.kickoff)} | ${mdCell(leagueLabel(m?.league, { slug: c.legs[0].slug }))} | ${mdCell(m?.home && m?.away ? `${m.home} – ${m.away}` : c.legs[0].slug)} | ${mdCell(c.legs.map((l) => l.selection).join(' + '))} | ${pct(c.prob)} | ${c.odds} (est.) | ${mdCell(c.correlation_note)} | fără vot orb |`;
      }).join('\n')}` : '_nicio combinație pe același meci_',
    ].join('\n\n'),
    multi: [
      `### Bilete de 4–5 leguri pe meciuri diferite (${opts.combos?.multi?.length ?? 0} combinații, șansă din produs)`,
      (opts.combos?.multi?.length ?? 0) > multiShown ? `_Afișate cele mai probabile ${multiShown}; lista întreagă e în raportul exportat (\`data/reports/<data>/report.md\`)._` : '',
      opts.combos?.multi_pool && opts.combos.multi_pool.used < opts.combos.multi_pool.total ? `_Limită de calcul: s-au combinat cele mai probabile ${opts.combos.multi_pool.used} din ${opts.combos.multi_pool.total} leguri; restul rămân în Tabelul 2._` : '',
      ticketsTable(multiTickets((opts.combos?.multi ?? []).slice(0, multiShown)), index, 'M'),
    ].join('\n\n'),
    note: '_Șansa unui bilet = produsul șanselor legurilor (meciuri diferite). „est.” = cotă estimată 1/șansă, nu cotă de la casă. Doar biletele din Tabel 1 au trecut prin validatori și vot orb; restul sunt alternative de verificat._',
  };
}

/** Cele cinci tabele, în ordinea în care se prezintă. */
export function optionsMarkdown(opts, index, cards = null) {
  const p = optionsParts(opts, index);
  return [
    p.published, p.all,
    ...(cards?.length ? [`### Fișa fiecărui pariu (toate cele ${cards.length}): șansa pe surse, granular, încredere, motive pro și contra, de ce nu e la vot\n\n${legCardsMarkdown(cards, index)}`] : []),
    p.in_target, p.near, p.doubles, p.note,
  ].join('\n\n');
}

export default { optionLegs, slipOptions, optionsMarkdown, optionsParts };
