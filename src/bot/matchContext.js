/**
 * Contextul obligatoriu al unui meci, înainte de orice pick (cerința din 19 dec 2026).
 *
 * De ce: runda 22 a scos Barcelona – Real Sociedad din builder (1 la 57%, Peste 2.5 la 57% din
 * modele, deși piața dădea 88%, iar acasă Barcelona marca 3.6 / meci) fiindcă sursele
 * „nu se aliniau". O echipă mare nu se elimină din panică: se răspunde la aceleași
 * întrebări pe fiecare meci, din date, iar „necunoscut" se spune ca atare.
 *
 * Funcții pure, fără rețea. Datele vin din: FotMob (formație, valoarea XI-ului), fișa echipei
 * (`teamEvolution`: ultimul meci, zile de pauză), clasament (`granular_sheet.table`) și programul
 * următoarelor zile. Nu cheamă niciun LLM.
 */

const DAY = 86400000;

export const QUESTIONS = [
  { id: 'squad_value', q: 'Cât valorează lotul (XI-ul) față de adversar?' },
  { id: 'formation', q: 'Ce formație joacă și cu ce formă pe teren?' },
  { id: 'previous', q: 'Ce meci a avut înainte (adversar, competiție, zile de pauză)?' },
  { id: 'next', q: 'Ce meci urmează?' },
  { id: 'stake_now', q: 'Ce miză are în competiția asta (clasament, obiectiv)?' },
  { id: 'stake_next', q: 'Ce miză are la următorul eveniment (rotație probabilă)?' },
];

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// „Rangers" nu e „Queens Park Rangers": numele diferă doar prin afixe de club, nu prin orice cuvânt în plus.
const AFFIX = /^(fc|afc|cf|sc|ac|as|ss|ssc|fk|sk|nk|bk|if|cd|ud|rc|rcd|sv|vfb|vfl|tsg|club|de|the|\d+)$/;
const core = (s) => norm(s).split(' ').filter((w) => !AFFIX.test(w)).join(' ');
const same = (a, b) => {
  const x = norm(a), y = norm(b);
  return Boolean(x && y && (x === y || (core(a) && core(a) === core(b))));
};

/** Competițiile în care o echipă mare își rotește lotul pentru meciul următor. */
const MAJOR_NEXT = /champions|europa|conference|libertadores|cup|cupa|copa|coupe|pokal|coppa|taca|supercup|world|euro\b/i;

/** Valoarea XI-ului: suma din FotMob, raportul și vârsta medie. `null` când lipsește pe o parte. */
export function squadCompare(fm) {
  const h = fm?.home, a = fm?.away;
  const hv = Number(h?.starters_market_value), av = Number(a?.starters_market_value);
  const ok = Number.isFinite(hv) && Number.isFinite(av) && hv > 0 && av > 0;
  const ratio = ok ? hv / av : null;
  const mil = (v) => (Number.isFinite(v) ? Math.round(v / 1e5) / 10 : null);
  return {
    known: ok,
    home_m: mil(hv), away_m: mil(av),
    ratio: ratio === null ? null : Math.round(ratio * 100) / 100,
    dominant: ratio === null ? null : ratio >= 2 ? 'home' : ratio <= 0.5 ? 'away' : null,
    home_age: h?.average_age ?? null, away_age: a?.average_age ?? null,
    lineup_type: fm?.lineup_type ?? null,
  };
}

/** Următorul meci al unei echipe după `kickoff`, din programul dat (orice formă de nume de câmp). */
export function nextFixture(fixtures, team, kickoff) {
  const ko = Date.parse(kickoff);
  if (!Number.isFinite(ko)) return null;
  let best = null;
  for (const f of fixtures ?? []) {
    const home = f.home ?? f.home_name ?? f.home_team, away = f.away ?? f.away_name ?? f.away_team;
    const when = Date.parse(f.kickoff_at ?? f.kickoff ?? f.match_date);
    if (!Number.isFinite(when) || when <= ko + 3 * 3600000) continue;
    const isHome = same(home, team), isAway = same(away, team);
    if (!isHome && !isAway) continue;
    if (!best || when < best.when) best = { when, f, home: isHome, opponent: isHome ? away : home };
  }
  if (!best) return null;
  const f = best.f;
  return {
    date: new Date(best.when).toISOString(), days_after: Math.round((best.when - ko) / DAY * 10) / 10,
    opponent: best.opponent, venue: best.home ? 'acasă' : 'deplasare',
    competition: f.league_name ?? f.league ?? f.competition ?? null,
  };
}

/**
 * Miza în competiția curentă din poziția din clasament (`granular_sheet.table`). Nu inventează
 * puncte: spune doar zona din poziție și mărimea ligii.
 */
export function tableStake(table, side) {
  const r = table?.[side];
  if (!r?.position || !table?.size) return { known: false, zone: null, position: null };
  const pos = r.position, n = table.size;
  const zone = pos <= 1 ? 'titlu' : pos <= 4 ? 'top (cupe europene)' : pos <= Math.ceil(n * 0.35) ? 'zona europeană' : pos > n - Math.max(3, Math.round(n * 0.17)) ? 'retrogradare' : 'mijloc';
  return { known: true, position: pos, of: n, played: r.played ?? null, zone };
}

/** Miza la următorul eveniment: cupă / competiție europeană în ≤ 4 zile = risc de rotație. */
export function nextStake(next) {
  if (!next) return { known: false, rotation_risk: null, why: 'program necunoscut' };
  const major = MAJOR_NEXT.test(String(next.competition ?? ''));
  const close = next.days_after <= 4;
  return {
    known: true, rotation_risk: major && close ? 'high' : major || close ? 'watch' : 'low',
    why: `${next.competition ?? '?'} (${next.opponent}) peste ${next.days_after} zile`,
  };
}

/**
 * Răspunsurile la cele 6 întrebări, pe fiecare echipă, și lista a ce lipsește.
 * @param {{match:{home,away,kickoff?}, kickoff?:string, fotmob?:object, teams?:{home?:object,away?:object}, table?:object, fixtures?:object[]}} p
 */
export function matchContext({ match, fotmob = null, teams = {}, table = null, fixtures = [], kickoff = null, footystats = null }) {
  const ko = kickoff ?? match?.kickoff ?? match?.kickoff_at;
  const squad = squadCompare(fotmob);
  const side = (s) => {
    const name = match?.[s], t = teams?.[s] ?? null, fm = fotmob?.[s] ?? null;
    const last = t?.fatigue?.last_match ?? null;
    const nxt = t?.next_match ?? nextFixture(fixtures, name, ko);
    // FootyStats (spec 004): XI-ul din ultimul meci, ca lot ESTIMATIV, când nu există formația oficială / ultimul XI FotMob.
    const est = footystats?.available === false ? null : footystats?.estimated_lineup?.[s] ?? null;
    const prevFromEst = est?.from_match ? { date: est.from_match.date, match: est.from_match.slug, competition: est.from_match.competition, rest_days: est.rest_days } : null;
    return {
      lineup_estimate: est ? { starters: est.starters, from: est.from_match?.slug ?? null, rest_days: est.rest_days ?? null, caveats: est.caveats ?? [], estimated: true } : null,
      team: name,
      squad_value_m: s === 'home' ? squad.home_m : squad.away_m,
      formation: fm?.formation ?? null,
      form_last10: t?.form_last10 ?? null,
      goals_for_pm: t?.last10?.goals_for_pm ?? null,
      previous: last ? { ...last, rest_days: t.fatigue.rest_days } : prevFromEst,
      matches_last_14d: t?.fatigue?.matches_last_14d ?? null,
      next: nxt,
      stake_now: tableStake(table, s),
      stake_next: nextStake(nxt),
    };
  };
  const home = side('home'), away = side('away');
  const missing = [];
  for (const [s, x] of [['home', home], ['away', away]]) {
    if (!squad.known) { if (!missing.includes('squad_value')) missing.push('squad_value'); }
    if (!x.formation && !missing.includes('formation')) missing.push('formation');
    if (!x.previous) missing.push(`previous:${s}`);
    if (!x.next) missing.push(`next:${s}`);
    if (!x.stake_now.known) missing.push(`stake_now:${s}`);
  }
  return { squad, home, away, missing, complete: missing.length === 0 };
}

/**
 * Garda anti-panică: o echipă mare nu iese din listă doar pentru că sursele nu se aliniază.
 * Întoarce echipa dominantă dacă ≥2 dintre cele 3 semnale o susțin (valoarea lotului ≥2×,
 * ≥8 poziții în clasament, diferență de goluri / meci pe forma de teren ≥1).
 */
export function dominance(ctx) {
  const signals = [];
  const s = ctx.squad;
  if (s.dominant) signals.push({ side: s.dominant, why: `lot ${s.home_m}M vs ${s.away_m}M (×${s.ratio})` });
  const hp = ctx.home.stake_now.position, ap = ctx.away.stake_now.position;
  if (hp && ap && Math.abs(hp - ap) >= 8) signals.push({ side: hp < ap ? 'home' : 'away', why: `clasament ${hp}. vs ${ap}.` });
  const hg = ctx.home.goals_for_pm, ag = ctx.away.goals_for_pm;
  if (Number.isFinite(hg) && Number.isFinite(ag) && Math.abs(hg - ag) >= 1) signals.push({ side: hg > ag ? 'home' : 'away', why: `goluri / meci ${hg} vs ${ag}` });
  for (const side of ['home', 'away']) {
    const mine = signals.filter((x) => x.side === side);
    if (mine.length >= 2) return { side, team: ctx[side].team, signals: mine.map((x) => x.why) };
  }
  return null;
}

const NEXT_RISK = { high: 'risc mare de rotație', watch: 'de urmărit', low: 'fără miză mare după' };
const cell = (v) => (v === null || v === undefined || v === '' ? 'necunoscut' : String(v));

/** Tabelul întrebărilor pe meci (markdown), cu „necunoscut" unde lipsește. */
export function contextMarkdown(ctx, label = '') {
  const h = ctx.home, a = ctx.away;
  const prev = (x) => (x.previous ? `${x.previous.match} (${x.previous.competition || '?'}), ${cell(x.previous.rest_days)} zile` : null);
  const nxt = (x) => (x.next ? `${x.next.opponent} (${x.next.competition ?? '?'}), peste ${x.next.days_after} zile` : null);
  const st = (x) => (x.stake_now.known ? `${x.stake_now.position}. din ${x.stake_now.of} — ${x.stake_now.zone}` : null);
  const sn = (x) => (x.stake_next.known ? `${NEXT_RISK[x.stake_next.rotation_risk]}: ${x.stake_next.why}` : null);
  const rows = [
    ['Valoarea XI (mil. €)', h.squad_value_m, a.squad_value_m],
    ['Formația', h.formation, a.formation],
    ['Formă (ultimele 10)', h.form_last10, a.form_last10],
    ['Meciul dinainte', prev(h), prev(a)],
    ['Meciul următor', nxt(h), nxt(a)],
    ['Miza acum', st(h), st(a)],
    ['Miza la următorul', sn(h), sn(a)],
  ];
  const dom = dominance(ctx);
  const out = [`**${label || `${h.team} – ${a.team}`}**`, '', `| Întrebare | ${cell(h.team)} | ${cell(a.team)} |`, '|---|---|---|',
    ...rows.map(([q, x, y]) => `| ${q} | ${cell(x)} | ${cell(y)} |`)];
  if (dom) out.push('', `Echipă dominantă: **${dom.team}** (${dom.signals.join('; ')}). Nu iese din listă fără un motiv din context.`);
  if (ctx.missing.length) out.push('', `Necunoscut: ${ctx.missing.join(', ')} (se spune în argument, nu se presupune).`);
  return out.join('\n');
}

export default { QUESTIONS, squadCompare, nextFixture, tableStake, nextStake, matchContext, dominance, contextMarkdown };
