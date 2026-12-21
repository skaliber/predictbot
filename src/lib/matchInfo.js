/**
 * Ora, liga și numele meciului pentru tabelele prezentate utilizatorului.
 *
 * Regula de prezentare (10 dec 2026): orice tabel cu pick-uri sau bilete are
 * coloanele „Ora (RO) | Liga | Meci", nu slug-uri. Utilizatorul caută meciul la
 * casă după ligă și oră; „Genk – Oud-Heverlee" fără ligă nu se găsește.
 *
 * Sursele de meci acceptate (oricare, combinate):
 *   - ieșirea matchDetail: { matches: { <slug>: { match: { home, away, league, kickoff } } } }
 *   - raportul betslips:   { candidates: [{ slug, match }], excluded: [...] }
 *   - o listă:             [{ slug, match }]
 */

// Țara în fața numelor de ligă care nu o spun singure: „First Division A" nu se
// găsește la casă, „Belgia – First Division A (Jupiler Pro League)" da.
const LEAGUE_LABEL = {
  'Premier League': 'Anglia – Premier League', Championship: 'Anglia – Championship',
  'League One': 'Anglia – League One', 'League Two': 'Anglia – League Two',
  'La Liga': 'Spania – La Liga', LaLiga: 'Spania – La Liga', 'Primera Division': 'Spania – La Liga',
  'Segunda Division': 'Spania – Segunda División', Bundesliga: 'Germania – Bundesliga',
  '2. Bundesliga': 'Germania – 2. Bundesliga', 'Serie A': 'Italia – Serie A', 'Serie B': 'Italia – Serie B',
  'Ligue 1': 'Franța – Ligue 1', 'Ligue 2': 'Franța – Ligue 2', Eredivisie: 'Olanda – Eredivisie',
  'Primeira Liga': 'Portugalia – Primeira Liga', 'Liga Portugal': 'Portugalia – Primeira Liga',
  'First Division A': 'Belgia – First Division A (Jupiler Pro League)', 'Pro League': 'Belgia – Jupiler Pro League',
  'Super Lig': 'Turcia – Süper Lig', 'Süper Lig': 'Turcia – Süper Lig', '1. Lig': 'Turcia – 1. Lig',
  Ekstraklasa: 'Polonia – Ekstraklasa', 'Ligat HaAl': 'Israel – Ligat HaAl', "Ligat ha'Al": 'Israel – Ligat HaAl',
  'Ukrainian Premier League': 'Ucraina – Premier League', 'Azerbaijan Premier League': 'Azerbaidjan – Premier League',
  'Liga I': 'România – Liga 1', 'Liga 1': 'România – Liga 1', 'Liga II': 'România – Liga 2', 'Liga 2': 'România – Liga 2',
  'Scottish Premiership': 'Scoția – Premiership', 'Super League Greece': 'Grecia – Super League',
  'Austrian Bundesliga': 'Austria – Bundesliga', 'Liga MX': 'Mexic – Liga MX',
  '1st League': 'Cehia – 1. liga (1st League)', 'Conference League': 'Europa – Conference League',
  'Copa del Rey': 'Spania – Copa del Rey', 'Coppa Italia': 'Italia – Coppa Italia', 'Coupe de France': 'Franța – Coupe de France',
  'Cypriot First Division': 'Cipru – First Division', 'EFL Cup': 'Anglia – EFL Cup', Eliteserien: 'Norvegia – Eliteserien',
  'Erovnuli Liga': 'Georgia – Erovnuli Liga', HNL: 'Croația – HNL', 'KNVB Beker': 'Olanda – KNVB Beker', MLS: 'SUA – MLS',
  'NB I': 'Ungaria – NB I', 'Taça de Portugal': 'Portugalia – Taça de Portugal',
};

/** „Super League" există în Elveția și în Grecia (aici „Super League Greece"): țara se ia din profilul ligii (echipele din slug). */
const SWISS_CLUBS = ['grasshopper', 'luzern', 'basel', 'zuerich', 'lausanne', 'st-gallen', 'young-boys', 'servette', 'lugano', 'sion', 'winterthur', 'yverdon', 'thun', 'vaduz', 'lausanne-sport', 'st-gallen'];
/** Potrivire pe cuvinte întregi din slug (nu substring: „sion” nu se potrivește în „division”). */
const slugHasWord = (slug, w) => `-${slug}-`.includes(`-${w}-`);

/** Numele ligii cu țara în față, când lipsește; necunoscute sau ambigue (Super League) → neschimbat. */
export function leagueLabel(league, { slug = null, country = null } = {}) {
  if (!league) return '—';
  if (league === 'Super League') {
    if (country) return `${country} – Super League`;
    if (slug?.startsWith('super-league-') && SWISS_CLUBS.some((c) => slugHasWord(slug, c))) return 'Elveția – Super League';
    return league; // fără profil: ambiguă, neschimbată
  }
  return LEAGUE_LABEL[league] ?? league;
}

/** O celulă de tabel markdown: „|" scăpat, fără rânduri noi, „—" pentru gol. */
export function mdCell(x) {
  return String(x ?? '—').replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

const DAYS = ['dum', 'lun', 'mar', 'mie', 'joi', 'vin', 'sâm'];

/** „joi 10.12, 19:45" în ora României; „—" pentru o dată lipsă sau invalidă. */
export function kickoffRo(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '—';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Bucharest', weekday: 'short', day: '2-digit', month: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).map((p) => [p.type, p.value]));
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
  return `${DAYS[wd]} ${parts.day}.${parts.month}, ${parts.hour}:${parts.minute}`;
}

const add = (idx, slug, m) => {
  if (!slug || !m || typeof m !== 'object') return;
  const prev = idx.get(slug) ?? {};
  idx.set(slug, {
    home: m.home ?? prev.home, away: m.away ?? prev.away,
    league: m.league ?? prev.league, kickoff: m.kickoff ?? prev.kickoff,
  });
};

/**
 * slug → { home, away, league, kickoff } din toate sursele date. O sursă
 * ulterioară suprascrie câmpurile pe care le are și le păstrează pe celelalte.
 */
export function matchIndex(...sources) {
  const idx = new Map();
  for (const s of sources) {
    if (!s) continue;
    if (Array.isArray(s)) { for (const r of s) add(idx, r?.slug, r?.match); continue; }
    if (s.matches && !Array.isArray(s.matches)) for (const [slug, d] of Object.entries(s.matches)) add(idx, slug, d?.match);
    for (const r of [...(s.candidates ?? []), ...(s.excluded ?? [])]) add(idx, r?.slug, r?.match);
  }
  return idx;
}

/**
 * Celulele „Ora (RO)", „Liga", „Meci" pentru un slug. Fără date în index,
 * numele vine din eticheta pick-ului („Home – Away: X2" → „Home – Away") sau
 * din slug făcut lizibil (`slugName`), iar ora și liga rămân „—". Niciodată slug-ul brut.
 */
/**
 * Un nume lizibil din slug, când nu există altă sursă: data de la final iese,
 * „-vs-" devine „ – ", cratimele devin spații, cuvintele încep cu majusculă.
 * „europa-league-nk-celje-vs-olympiacos-2026-12-10" → „Europa League Nk Celje – Olympiacos".
 * Prefixul ligii nu se poate separa sigur de gazdă, deci rămâne în nume.
 */
export function slugName(slug) {
  if (typeof slug !== 'string' || !slug.trim()) return '—';
  const words = (x) => x.split('-').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  const core = slug.replace(/-\d{4}-\d{2}-\d{2}$/, '');
  const i = core.indexOf('-vs-');
  return i > 0 ? `${words(core.slice(0, i))} – ${words(core.slice(i + 4))}` : words(core);
}

export function matchCells(slug, index, label) {
  const m = index?.get?.(slug);
  // Primul „: " separă meciul de selecție; selecția poate conține „:" (scor corect 2:1).
  const cut = typeof label === 'string' ? label.indexOf(': ') : -1;
  const fromLabel = cut > 0 ? label.slice(0, cut).trim() : null;
  const name = m?.home && m?.away ? `${m.home} – ${m.away}` : fromLabel || slugName(slug);
  return { when: kickoffRo(m?.kickoff), league: leagueLabel(m?.league, { slug }), name, kickoff: m?.kickoff ?? null };
}

/** Sortare cronologică (fără oră la final), apoi după nume. */
export function byKickoff(index) {
  return (a, b) => {
    const ka = Date.parse(index?.get?.(a.slug)?.kickoff ?? '') || Infinity;
    const kb = Date.parse(index?.get?.(b.slug)?.kickoff ?? '') || Infinity;
    return ka - kb || String(a.slug).localeCompare(String(b.slug));
  };
}

export default { leagueLabel, kickoffRo, matchIndex, matchCells, byKickoff, mdCell, slugName };
