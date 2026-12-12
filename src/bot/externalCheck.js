/**
 * Verificare externă (scores24.live) pentru pick-urile din /bets.
 *
 * Principiu: sursa externă NU înlocuiește pick-ul nostru și nu reordonează
 * după părerea ei. E doar o greutate în plus la cântărirea riscului:
 *   - argumente pro/contra pentru selecția NOASTRĂ,
 *   - absențe de lot pe care motorul nu le vede,
 *   - mișcarea cotei între sursa noastră și cea de pe pagină.
 * Efectele posibile sunt doar prudente: un flag `downgrade`, o miză redusă,
 * coborârea unui pick sub cele necontestate. Niciodată „promovare" — valoarea
 * predictivă a scores24 nu e încă măsurată pe istoricul nostru.
 *
 * Datele vin dintr-un JSON scris de agent după navigare (vezi SKILL.md).
 */
import { flag } from './screening.js';
import { devigProportional } from '../betting/odds.js';
import { slipProbability } from './sieve.js';
import { weighFiveDollar } from './fiveDollarCheck.js';
import { weighPlayerElo } from './playerEloCheck.js';
import { nameSimilarity } from '../lib/teamMatch.js';

import { VERIFY, favourite, verifyList, decideAll, decisionSummary } from './decisions.js';

/** Prag de mișcare a pieței (pp, de-vigat) împotriva pick-ului ca să conteze. */
export const MARKET_MOVE_PP = 5;
/** Câte absențe confirmate pe partea pick-ului declanșează prudența, chiar fără „key". */
export const ABSENCE_COUNT = 3;
/** De la câte schimbări în primul 11 (față de echipa obișnuită) rotația e „masivă". */
export const ROTATION_CHANGES = 5;

/**
 * Rotația anunțată, pe echipe. Agentul o scrie din știri sau din echipa de start:
 * `rotation: [{ team: 'home'|'away', level: 'heavy'|'partial', changes, source }]`.
 * „Masivă" = `level: 'heavy'` sau cel puțin ROTATION_CHANGES schimbări.
 */
export function rotationOf(ext, team) {
  const r = (ext?.rotation ?? []).find((x) => x && x.team === team);
  if (!r) return null;
  const heavy = r.level === 'heavy' || (Number.isFinite(r.changes) && r.changes >= ROTATION_CHANGES);
  return { ...r, heavy };
}

const GRID = 9; // scoruri 0..8 — suficient ca să decidă incluziunea/disjuncția seturilor
const COUNT_MAX = 60; // cornere / cartonașe pe meci: 0..60 acoperă orice linie reală

const norm = (s) => String(s ?? '')
  // litere fără descompunere NFD (Bodø, Ærø, Łódź, Đorđević)
  .replace(/[øØ]/g, 'o').replace(/[æÆ]/g, 'ae').replace(/ß/g, 'ss').replace(/[łŁ]/g, 'l').replace(/[đĐ]/g, 'd')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[–—]/g, '-').replace(/(\d),(\d)/g, '$1.$2')
  .replace(/\s+/g, ' ').trim();

/** Cuvinte care nu identifică niciodată o echipă. „city", „united", „real" NU sunt aici: în derby-uri ele sunt chiar diferența. */
const GENERIC = new Set(['fc', 'cf', 'ac', 'sc', 'afc', 'club', 'calcio', 'the', 'de', 'and', 'team', 'total', 'goals', 'win']);
const tokens = (name) => norm(name).split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !GENERIC.has(t));
const phrase = (name) => norm(name).replace(/[^a-z0-9]+/g, ' ').trim();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Marchează în text echipele numite: fiecare mențiune devine `§h2` / `§a1`
 * (parte + clasă: 2 = numele întreg, 1 = un token propriu doar acelei echipe).
 * Tokenii comuni ambelor echipe („madrid" în Atlético–Real, „manchester" în
 * United–City) nu identifică nimic și se ignoră. Numele lungi se caută primele,
 * ca „Real Madrid" să nu fie prins pe bucăți.
 */
function maskTeams(t, names = {}) {
  const list = { home: (names.home ?? []).filter(Boolean), away: (names.away ?? []).filter(Boolean) };
  const tok = { home: new Set(list.home.flatMap(tokens)), away: new Set(list.away.flatMap(tokens)) };
  const pats = [];
  for (const side of ['home', 'away']) {
    const other = side === 'home' ? 'away' : 'home';
    for (const n of list[side]) {
      const p = phrase(n);
      if (p.length >= 3 && !list[other].some((m) => phrase(m) === p)) pats.push({ side, cls: 2, text: p });
    }
    for (const x of tok[side]) if (!tok[other].has(x)) pats.push({ side, cls: 1, text: x });
  }
  pats.sort((a, b) => b.cls - a.cls || b.text.length - a.text.length);
  let u = ` ${t.replace(/[^a-z0-9.+\-&§()]+/g, ' ')} `;
  for (const p of pats) {
    u = u.replace(new RegExp(`(?<=[^a-z0-9§])${esc(p.text).replace(/ /g, '\\s+')}(?=[^a-z0-9])`, 'g'), ` §${p.side[0]}${p.cls} `);
  }
  return u.replace(/\s+/g, ' ').trim();
}

/**
 * Partea numită într-un text deja marcat. Cea mai specifică mențiune câștigă
 * (numele întreg bate un token); la egalitate — ambele echipe numite la fel de
 * clar — nu ghicim: null.
 */
function sideOfMasked(u) {
  const best = { h: 0, a: 0 };
  for (const m of u.matchAll(/§([ha])([12])/g)) best[m[1]] = Math.max(best[m[1]], +m[2]);
  if (best.h > best.a) return 'home';
  if (best.a > best.h) return 'away';
  return null;
}

/** Ce echipă e numită în text: 'home' | 'away' | null (necunoscută sau ambele la fel de specific). */
export function whichTeam(text, names) {
  return sideOfMasked(maskTeams(norm(text), names));
}

const S = (side) => (side === 'home' ? '1' : '2');

/** Secțiuni scores24 care sunt hedging, nu opinia lor principală: nu declanșează EXTERNAL_CONTRADICTS. */
export const HEDGE_KINDS = new Set(['alternative', 'player_prop']);

/** Ceva ce arată a piață (folosit la despărțirea pariurilor combinate). */
const MARKET_CUE = /win|victory|beat|draw|defeat|lose|double chance|handicap|\bdnb\b|no bet|\b(1x|x2)\b|over|under|total|both teams to score|btts|to score|corner|card/;
/** Legătura dintre două piețe într-un pariu combinat. */
const CONNECTOR = /\s(?:and|plus|\+|&)\s|\s?&\s?/;

const unparsed = (why) => ({ selection: null, why });

/** Linia de după Over/Under — niciodată un număr din numele echipei („Mainz 05"). */
const ouLine = (u) => {
  const m = u.match(/\b(over|under)\b\s*[-:]?\s*\(?\s*(\d+(?:\.\d+)?)/);
  return m ? { dir: m[1] === 'over' ? 'Over' : 'Under', line: Number(m[2]) } : null;
};

/** O singură piață (fără conector), pe textul cu echipele marcate. */
function parseOne(u, forcedSide) {
  if (!u) return unparsed('gol');
  if (/\b(first|second|1st|2nd)[- ]half\b|half[- ]?time|\bht\b/.test(u)) return unparsed('piață pe repriză');
  const side = forcedSide ?? sideOfMasked(u);
  const ou = ouLine(u);

  // Cornere și cartonașe: doar totalul pe meci se compară (cu pick-urile noastre „Corners Over 9.5")
  const dim = /corner/.test(u) ? 'Corners' : /card|yellow|booking/.test(u) ? 'Cards' : null;
  if (dim) {
    if (/booking points?|red card|to be booked|player/.test(u)) return unparsed('cartonașe pe jucător / puncte');
    if (/team total|individual|§[ha]\d\s*(?:-\s*)?(?:team\s+)?(?:total\s+)?(?:yellow\s+)?(?:corners|cards)?\s*(?:-\s*)?(?:total|over|under)|\bon corners\b|most|first|race|handicap/.test(u)) {
      return unparsed(`${dim === 'Corners' ? 'cornere' : 'cartonașe'} pe echipă / altă piață decât totalul`);
    }
    return ou ? { selection: `${dim} ${ou.dir} ${ou.line}` } : unparsed('linie lipsă');
  }
  if (/foul|shot|offside|throw|scorer|anytime|assist|penalt/.test(u)) return unparsed('piață statistică necomparată');

  if (/both teams to score|btts/.test(u)) return { selection: /\bno\b/.test(u) ? 'BTTS No' : 'BTTS Yes' };
  if (/will not score|not to score|fail to score/.test(u)) return side ? { selection: `${S(side)} Under 0.5` } : unparsed('echipa nu e recunoscută');

  if (ou) {
    // Total pe echipă doar când textul o spune: „team total", „individual total" sau „<echipă> (total goals) Over".
    const adj = u.match(/§([ha])\d\s*(?:-\s*)?(?:team\s+)?(?:total\s+)?(?:goals\s+)?(?:-\s*)?\(?\s*(?:over|under)\b/);
    if (adj) return { selection: `${adj[1] === 'h' ? '1' : '2'} ${ou.dir} ${ou.line}` };
    if (/team total|individual total/.test(u)) return side ? { selection: `${S(side)} ${ou.dir} ${ou.line}` } : unparsed('total pe echipă, echipa nu e recunoscută');
    return { selection: `${ou.dir} ${ou.line}` };
  }
  if (/\bto score\b|will score/.test(u) && !/total/.test(u)) return side ? { selection: `${S(side)} Over 0.5` } : unparsed('echipa nu e recunoscută');

  // Șansă dublă scrisă direct: „Double Chance - X2", „1X"
  const lit = u.match(/(?:^|[^a-z0-9.])(1x|x2)(?![a-z0-9.])/);
  if (lit) return { selection: lit[1].toUpperCase() };
  if (/no draw|double chance\W*12(?![\d.])|^12$/.test(u)) return { selection: '12' };

  // De aici, „draw" din „or draw" / „draw no bet" nu mai înseamnă egal
  const hedgedDraw = /or draw|no bet|\bdnb\b|draw no lose|avoid defeat|not lose|double chance/.test(u);
  if (/handicap/.test(u)) {
    const m = u.match(/handicap\s*[-:]?\s*\(?\s*([+-]?\d+(?:\.\d+)?)/);
    if (!m) return unparsed('handicap fără linie');
    if (!side) return unparsed('echipa nu e recunoscută');
    const L = Number(m[1]);
    return { selection: L === 0 ? `DNB ${S(side)}` : `AH ${S(side)} ${L > 0 ? '+' : ''}${L}` };
  }
  if (/draw no bet|\bdnb\b/.test(u)) return side ? { selection: `DNB ${S(side)}` } : unparsed('echipa nu e recunoscută');
  if (/will not lose|not lose|or draw|avoid defeat|double chance|draw no lose/.test(u)) {
    return side ? { selection: side === 'home' ? '1X' : 'X2' } : unparsed('echipa nu e recunoscută');
  }
  if (/\bdraw\b/.test(u) && !hedgedDraw) return { selection: 'X' };
  if (/win|victory|winner|beat/.test(u)) return side ? { selection: S(side) } : unparsed('echipa nu e recunoscută (sau ambele numite)');
  return unparsed('formulare necunoscută');
}

/**
 * Transformă textul unui pick extern în vocabularul nostru, cu motivul când nu se poate.
 * Pariurile combinate („Barcelona to win and Over 2.5") devin conjuncția `1 & Over 2.5`
 * când ambele părți se înțeleg; altfel rămân neparsate.
 * @returns {{ selection: string|null, why?: string }}
 */
/**
 * Concluzia argumentului: „However, 15 of Charlton's last 17 home matches have seen
 * under 3.5 goals, so Total Goals - Over 2.5" → „Total Goals - Over 2.5". Pick-ul e
 * fraza de după ULTIMUL conector concluziv care are o piață în ea; prima mențiune
 * de over/under din argument nu e pick-ul (12 dec 2026: Under 3.5 în loc de Over 2.5).
 */
const CONCLUSION = /(?:[,;:]|\s)\s*(?:and\s+)?(?:so|therefore|hence|thus|which is why|that is why|that['’]s why)\s+(?:we\s+(?:go|back|pick|take)\s+(?:with\s+)?)?/g;
export function finalMarketPhrase(t) {
  const s = String(t ?? '');
  const parts = s.split(CONCLUSION).map((x) => x.trim()).filter(Boolean);
  if (parts.length < 2) return s;
  for (let i = parts.length - 1; i >= 0; i--) if (MARKET_CUE.test(parts[i])) return parts[i];
  return s;
}

export function classifyExternalPick(raw, names = {}, { side: forcedSide } = {}) {
  const t = finalMarketPhrase(norm(raw));
  if (!t) return unparsed('gol');
  const u = maskTeams(t, names);
  if (CONNECTOR.test(u)) {
    const parts = u.split(new RegExp(CONNECTOR.source, 'g')).map((s) => s.trim()).filter(Boolean);
    const withCue = parts.filter((p) => MARKET_CUE.test(p));
    if (withCue.length === 1) return parseOne(withCue[0], forcedSide);
    if (withCue.length >= 2) {
      const sels = withCue.map((p) => parseOne(p, forcedSide).selection);
      if (sels.every(Boolean) && sels.every((s) => outcomeSet(s))) return { selection: sels.join(' & ') };
      return unparsed('pariu combinat');
    }
  }
  return parseOne(u, forcedSide);
}

/** Varianta scurtă: doar selecția (sau null). */
export function parseExternalPick(raw, names = {}, opts = {}) {
  return classifyExternalPick(raw, names, opts).selection;
}

/** Selecție → predicat pe scorul final (h, a). Pentru linii întregi, „void" contează ca nepierdut. */
export function outcomeSet(sel) {
  if (!sel) return null;
  const s = String(sel).trim();
  if (s.includes(' & ')) {
    const parts = s.split(' & ').map(outcomeSet);
    return parts.every(Boolean) ? (h, a) => parts.every((f) => f(h, a)) : null;
  }
  const fixed = {
    '1': (h, a) => h > a, X: (h, a) => h === a, '2': (h, a) => h < a,
    '1X': (h, a) => h >= a, X2: (h, a) => h <= a, '12': (h, a) => h !== a,
    'DNB 1': (h, a) => h >= a, 'DNB 2': (h, a) => h <= a,
    'BTTS Yes': (h, a) => h > 0 && a > 0, 'BTTS No': (h, a) => h === 0 || a === 0,
  };
  if (fixed[s]) return fixed[s];
  let m = s.match(/^(Over|Under) (\d+(?:\.\d+)?)$/);
  if (m) { const L = +m[2]; return m[1] === 'Over' ? (h, a) => h + a > L : (h, a) => h + a < L; }
  m = s.match(/^([12]) (Over|Under) (\d+(?:\.\d+)?)$/);
  if (m) {
    const L = +m[3]; const g = m[1] === '1' ? (h) => h : (h, a) => a;
    return m[2] === 'Over' ? (h, a) => g(h, a) > L : (h, a) => g(h, a) < L;
  }
  m = s.match(/^AH ([12]) ([+-]?\d+(?:\.\d+)?)$/);
  if (m) {
    const L = +m[2]; const diff = m[1] === '1' ? (h, a) => h - a : (h, a) => a - h;
    return Number.isInteger(L) ? (h, a) => diff(h, a) + L >= 0 : (h, a) => diff(h, a) + L > 0;
  }
  return null;
}

/**
 * Selecții pe numărătoare (cornere / cartonașe pe tot meciul): `Corners Over 9.5`,
 * `Cards Under 4.5` (acceptă și „Cornere Peste", „Cartonașe Sub").
 * @returns {{ dim: 'corners'|'cards', test: (n:number)=>boolean }|null}
 */
export function countSet(sel) {
  const m = norm(sel).match(/^(?:total )?(corners|cornere|colturi|cards|yellow cards|cartonase) (over|under|peste|sub) (\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const dim = /^(corners|cornere|colturi)$/.test(m[1]) ? 'corners' : 'cards';
  const L = +m[3];
  // aceeași semantică ca la totalul de goluri: strict peste / strict sub linie
  return { dim, test: /^(over|peste)$/.test(m[2]) ? (n) => n > L : (n) => n < L };
}

/** Spațiul pe care se compară o selecție: scorul (h, a) sau o numărătoare. */
function space(sel) {
  const c = countSet(sel);
  if (c) return { dim: c.dim, points: Array.from({ length: COUNT_MAX + 1 }, (_, n) => [n]), test: ([n]) => c.test(n) };
  const f = outcomeSet(sel);
  if (!f) return null;
  const points = [];
  for (let h = 0; h < GRID; h++) for (let a = 0; a < GRID; a++) points.push([h, a]);
  return { dim: 'score', points, test: ([h, a]) => f(h, a) };
}

/**
 * Relația dintre pick-ul nostru și cel extern, pe mulțimea rezultatelor posibile
 * (scorul final, sau numărul de cornere / cartonașe):
 *   agrees        — aceeași mulțime sau ei merg mai agresiv în direcția noastră
 *   agrees_weaker — ei aleg o variantă mai sigură a aceleiași idei (ex. 1X vs 1)
 *   contradicts   — niciun rezultat nu le face pe ambele să iasă
 *   orthogonal    — compatibile, fără incluziune
 *   unknown       — selecție necunoscută sau dimensiuni diferite (goluri vs cornere)
 * Pe linii diferite contează doar implicația logică: Corners Under 8.5 contrazice
 * Corners Over 9.5 (disjuncte), dar Under 10.5 nu (10 cornere le câștigă pe ambele).
 */
export function relation(ours, theirs) {
  const A = space(ours), B = space(theirs);
  if (!A || !B || A.dim !== B.dim) return 'unknown';
  let both = 0, onlyA = 0, onlyB = 0;
  for (const p of A.points) {
    const x = A.test(p), y = B.test(p);
    if (x && y) both++; else if (x) onlyA++; else if (y) onlyB++;
  }
  if (!both) return 'contradicts';
  if (!onlyB) return 'agrees';
  if (!onlyA) return 'agrees_weaker';
  return 'orthogonal';
}

/** Partea pe care o „ține" o selecție (pentru absențe): 'home' | 'away' | null. */
export function sideOf(sel) {
  const s = String(sel ?? '');
  if (/^(1|1X|DNB 1|AH 1 .*)$/.test(s)) return 'home';
  if (/^(2|X2|DNB 2|AH 2 .*)$/.test(s)) return 'away';
  return null;
}

/* ---------- FotMob (a third source: lineups, formations, absences) ---------- */

/** FotMob types that mean "does not play". */
const FOTMOB_OUT = /injur|suspen|red card|international|ill|personal/i;

/** Diferența minimă de similaritate între cele două orientări ca să decidem singuri. */
export const ORIENT_GAP = 0.15;
const DAY_MS = 24 * 3600 * 1000;

const swapFotmob = (fm) => ({
  ...fm, swapped: false, home: fm.away, away: fm.home,
  form_last5: fm.form_last5 ? { home: fm.form_last5.away, away: fm.form_last5.home } : fm.form_last5,
  h2h: fm.h2h ? { ...fm.h2h, home_wins: fm.h2h.away_wins, away_wins: fm.h2h.home_wins } : fm.h2h,
});

const bestSim = (name, list) => Math.max(0, ...list.filter(Boolean).map((x) => nameSimilarity(name, x)));

/**
 * Orientarea blocului FotMob față de gazda/oaspetele NOSTRU. Ordinea din slug-ul FotMob nu e
 * gazdă–oaspete, iar `swapped` pus de agent poate fi greșit, deci decid numele (nameSimilarity):
 *   how = 'names'     — numele decid clar (diferență ≥ ORIENT_GAP); `overrode` dacă `swapped` spunea altceva
 *   how = 'manual'    — n-avem numele noastre: rămâne `swapped` pus de agent
 *   how = 'ambiguous' — numele nu decid (sau nu se potrivesc deloc): rămâne `swapped`, cu notă
 * @param {object} fm  blocul FotMob
 * @param {{ home?: string[], away?: string[] }} ours numele noastre (cu alias-uri)
 */
export function fotmobOrientation(fm, ours = {}) {
  const manual = fm?.swapped ? swapFotmob(fm) : fm;
  const home = (ours.home ?? []).filter(Boolean), away = (ours.away ?? []).filter(Boolean);
  const fh = fm?.home?.name, fa = fm?.away?.name;
  if (!fm || !home.length || !away.length || !fh || !fa) return { fm: manual, how: 'manual' };
  const straight = Math.min(bestSim(fh, home), bestSim(fa, away));
  const crossed = Math.min(bestSim(fh, away), bestSim(fa, home));
  const sims = { straight: Math.round(straight * 100) / 100, crossed: Math.round(crossed * 100) / 100 };
  if (Math.max(straight, crossed) < 0.5 || Math.abs(straight - crossed) < ORIENT_GAP) return { fm: manual, how: 'ambiguous', ...sims };
  const swap = crossed > straight;
  return { fm: swap ? swapFotmob(fm) : { ...fm, swapped: false }, how: 'names', overrode: swap !== !!fm.swapped, ...sims };
}

/** Compatibilitate: orientarea FotMob, după nume când le avem, altfel după `swapped`. */
export function orientFotmob(fm, ours = {}) {
  return fotmobOrientation(fm, ours).fm;
}

/** Data (YYYY-MM-DD) a unui moment, în ora României — așa o afișează scores24. */
const dateRo = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Europe/Bucharest' });
const daysApart = (d1, d2) => Math.abs(Date.parse(`${d1}T00:00:00Z`) - Date.parse(`${d2}T00:00:00Z`)) / DAY_MS;

/**
 * Pagina externă e pentru alt meci? scores24 dă doar data (`match_date`), FotMob ora exactă (`kickoff_utc`).
 * Peste o zi diferență = alt meci (echipele „II", retur, meci amânat).
 */
export function wrongDate({ match_date: md, kickoff_utc: ku } = {}, kickoff) {
  if (!kickoff || !Number.isFinite(Date.parse(kickoff))) return null;
  if (ku && Number.isFinite(Date.parse(ku)) && Math.abs(Date.parse(ku) - Date.parse(kickoff)) > DAY_MS) return ku.slice(0, 10);
  if (md && /^\d{4}-\d{2}-\d{2}$/.test(md) && daysApart(md, dateRo(kickoff)) > 1) return md;
  return null;
}

/** Revenirea anunțată de FotMob care NU înseamnă „lipsește sigur": jucătorul e doar incert. */
/**
 * „Early December 2026" pe un meci din 10 decembrie: revenirea e în luna meciului (sau a trecut),
 * deci jucătorul e incert, nu sigur absent. Doar „Early/Mid <Lună> <An>" ori „<Lună> <An>".
 */
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
export function returnsByKickoff(expected, kickoff) {
  const m = String(expected ?? '').toLowerCase().match(/^(?:(early|mid|late)\s+)?([a-z]+)\s+(\d{4})$/);
  const k = kickoff ? new Date(kickoff) : null;
  if (!m || !k || Number.isNaN(k.getTime())) return false;
  const month = MONTHS.indexOf(m[2]);
  if (month < 0) return false;
  const ret = Number(m[3]) * 12 + month, now = k.getUTCFullYear() * 12 + k.getUTCMonth();
  if (ret < now) return true;
  // aceeași lună: incert abia de când se apropie fereastra anunțată
  // (early ≥ 8, mid / lună fără precizare ≥ 15, late ≥ 25); înainte, tot absent
  if (ret === now) return k.getUTCDate() >= ({ early: 8, mid: 15, late: 25 }[m[1]] ?? 15);
  return false;
}
const FOTMOB_DOUBTFUL = /doubt|question|50|back in training|day[- ]to[- ]day|late fitness|fitness test/i;

/**
 * FotMob's unavailable players → `absences[]` in the same vocabulary as scores24.
 * `key` = market value at least the team's average starter value (FotMob lists no minutes for
 * absent players, so value is the only objective importance proxy on the page).
 */
export function fotmobAbsences(fm) {
  const out = [];
  for (const team of ['home', 'away']) {
    const t = fm?.[team];
    if (!t?.unavailable?.length) continue;
    const avgStarter = Number.isFinite(t.starters_market_value) ? t.starters_market_value / 11 : null;
    for (const p of t.unavailable) {
      const doubtful = FOTMOB_DOUBTFUL.test(String(p.expected_return ?? '')) || /doubt/i.test(String(p.type ?? ''))
        || returnsByKickoff(p.expected_return, fm?.kickoff_utc);
      const status = doubtful ? 'doubtful' : FOTMOB_OUT.test(String(p.type ?? '')) ? 'out' : 'doubtful';
      const key = avgStarter !== null && Number.isFinite(p.market_value) && p.market_value >= avgStarter;
      out.push({ team, player: p.name, status, key, source: 'fotmob', reason: p.type ?? null });
    }
  }
  return out;
}

const lastName = (s) => norm(s).split(' ').filter(Boolean).pop() ?? '';
const nameTokens = (s) => norm(s).split(/[\s-]+/).filter(Boolean);
/**
 * Același jucător în două surse: același nume de familie, sau unul dintre nume
 * e conținut în celălalt (cu cel puțin două cuvinte): „Khéphren Thuram" = „Khéphren Thuram-Ulien".
 */
const PARTICLES = new Set(['de', 'da', 'di', 'do', 'dos', 'das', 'del', 'della', 'van', 'von', 'der', 'den', 'ter', 'ten', 'le', 'la', 'el', 'al', 'ben', 'bin', 'mac', 'mc', 'st']);
// Prenumele, dacă numele are unul: primul cuvânt întreg (nu inițială „N.", nu particulă „De", „van")
// dintr-un nume cu cel puțin două părți separate prin spațiu (cratima ține numele compus laolaltă).
const firstName = (s) => {
  const words = norm(s).split(' ').filter(Boolean);
  if (words.length < 2) return null;
  const w = words[0];
  if (w.length <= 2 || w.includes('.') || PARTICLES.has(w)) return null;
  return w;
};
export function samePlayer(a, b) {
  const A = nameTokens(a), B = nameTokens(b);
  if (!A.length || !B.length) return false;
  // Prenume întregi, diferite: frați / colegi cu același nume (Nico și Iñaki Williams) — nu-i unim.
  // „N. Williams", „De Bruyne", „van Dijk", „Thuram-Ulien" n-au prenume → regula nu se aplică.
  const fa = firstName(a), fb = firstName(b);
  if (fa && fb && fa !== fb) return false;
  // Inițiala trebuie să se potrivească: „N. Williams" ≠ „Iñaki Williams".
  const ia = norm(a).match(/^([a-z])\.\s/)?.[1], ib = norm(b).match(/^([a-z])\.\s/)?.[1];
  if ((ia && fb && fb[0] !== ia) || (ib && fa && fa[0] !== ib)) return false;
  if (lastName(a) === lastName(b)) return true;
  const [small, big] = A.length <= B.length ? [A, new Set(B)] : [B, new Set(A)];
  // Doar numele de familie („Thuram"): se potrivește cu o parte a numelui compus al celuilalt („Thuram-Ulien").
  if (small.length === 1) {
    const longer = A.length <= B.length ? b : a;
    return norm(longer).split(' ').filter(Boolean).pop().split('-').includes(small[0]);
  }
  return small.every((t) => big.has(t));
}

/** Joins the absences from two sources; the same player (team + last name) appears once, keeping the strictest form. */
export function mergeAbsences(a = [], b = []) {
  const rank = { out: 2, doubtful: 1, returned: 0 };
  const merged = [];
  for (const x of [...a, ...b]) {
    if (!x?.player) continue;
    const prev = merged.find((p) => p.team === x.team && samePlayer(p.player, x.player));
    if (!prev) { merged.push({ ...x }); continue; }
    if ((rank[x.status] ?? 0) > (rank[prev.status] ?? 0)) prev.status = x.status;
    prev.key = prev.key || !!x.key;
    prev.source = [...new Set(String(`${prev.source ?? 'scores24'},${x.source ?? 'scores24'}`).split(','))].join(',');
  }
  return merged;
}

/**
 * Lineup-strength note: the attack of the pick's side against the defence of the opponent
 * (FotMob season ratings). Information only — not validated on our history, it moves no tier.
 */
export function fotmobLineupNote(fm, side) {
  const h = fm?.home, a = fm?.away;
  if (!h?.formation && !a?.formation) return null;
  const kind = {
    lastStarting11: 'ultimul 11 de start (nu e o predicție)', last_xi: 'ultimul 11 de start (nu e o predicție)',
    predicted: 'echipă probabilă', confirmed: 'echipă confirmată', unknown: 'necunoscut',
  }[fm.lineup_type] ?? (fm.lineup_type || 'necunoscut');
  const r = (x) => (Number.isFinite(x) ? x.toFixed(2) : '–');
  // Fără ratinguri (ex. echipă probabilă înainte de sezon / meci): doar formația, fără „rating –; atac –".
  const desc = (t) => {
    const parts = [];
    if (Number.isFinite(t.avg_rating)) parts.push(`rating ${r(t.avg_rating)}`);
    const att = [Number.isFinite(t.by_line?.att?.avg_rating) ? `atac ${r(t.by_line.att.avg_rating)}` : null,
      Number.isFinite(t.by_line?.att?.goals) ? `${t.by_line.att.goals} goluri` : null].filter(Boolean).join(', ');
    if (att) parts.push(att);
    if (Number.isFinite(t.by_line?.def?.avg_rating)) parts.push(`apărare ${r(t.by_line.def.avg_rating)}`);
    return `${t.name ?? '?'} ${t.formation ?? '?'}${parts.length ? ` (${parts.join('; ')})` : ''}`;
  };
  let message = `FotMob — ${kind}: ${desc(h ?? {})} vs ${desc(a ?? {})}.`;
  const meta = { lineup_type: fm.lineup_type ?? null, home: h?.by_line ?? null, away: a?.by_line ?? null };
  if (side) {
    const mine = side === 'home' ? h : a, opp = side === 'home' ? a : h;
    const att = mine?.by_line?.att?.avg_rating, def = opp?.by_line?.def?.avg_rating;
    if (Number.isFinite(att) && Number.isFinite(def)) {
      meta.attack_vs_defence = Math.round((att - def) * 100) / 100;
      message += ` Atacul părții noastre vs apărarea adversă: ${r(att)} vs ${r(def)}.`;
    }
  }
  if (fm.lineup_type === 'lastStarting11' || fm.lineup_type === 'last_xi') message += ' Reverifică aproape de start, când apare echipa probabilă/confirmată.';
  return { message, meta };
}

const IDX = { '1': 0, X: 1, '2': 2 };
const pct = (x) => `${(x * 100).toFixed(0)}%`;

/**
 * Probabilitatea unei selecții de rezultat din probabilitățile de-vigate [p1, pX, p2]:
 * 1 / X / 2 direct, șansa dublă = suma, DNB = renormalizat fără egal. Altfel null.
 */
export function resultProb(sel, p) {
  if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite)) return null;
  const [h, x, a] = p;
  switch (sel) {
    case '1': return h;
    case 'X': return x;
    case '2': return a;
    case '1X': return h + x;
    case 'X2': return x + a;
    case '12': return h + a;
    case 'DNB 1': return h + a > 0 ? h / (h + a) : null;
    case 'DNB 2': return h + a > 0 ? a / (h + a) : null;
    default: return null;
  }
}

/** Absența paginii scores24: notă cu locurile căutate (sau lipsa lor). */
function notFoundFlag(ext) {
  // `tried` = paginile deschise de agent; fără ele „negăsit" nu se poate verifica
  const tried = Array.isArray(ext?.tried) ? ext.tried.filter(Boolean) : [];
  return flag('EXTERNAL_NOT_FOUND', 'note',
    tried.length
      ? `Meciul n-a fost găsit pe scores24 (căutat în: ${tried.join(', ')}) — fără a doua opinie.`
      : 'Meciul n-a fost găsit pe scores24 și nu e notat unde s-a căutat — fără a doua opinie; verifică manual.',
    { tried });
}

/**
 * Cântărește pick-ul nostru față de pagina externă a meciului.
 * @param {string} ours            selecția noastră ('1', 'Over 2.5', …) — nu se schimbă niciodată
 * @param {object|null} extIn      intrarea din JSON-ul scores24 pentru meci
 * @param {object} ctx             { home, away, kickoff, marketOdds: [o1,ox,o2] | null, modelProb }
 *
 * `verified` = presa / lotul chiar au fost citite: pagina scores24 găsită (și pe data bună) sau
 * blocul FotMob valid. 5Dollar și PlayerElo singure NU verifică meciul — sunt cote / model.
 */
export function weighPick(ours, extIn, { home, away, kickoff = null, marketOdds = null, modelProb = null } = {}) {
  const pre = [];
  let ext = extIn ?? null;
  // Pagina scores24 pe altă dată = alt meci: se ignoră complet (pick-uri, absențe, cote, rotație).
  const s24Date = ext?.found ? wrongDate({ match_date: ext.match_date }, kickoff) : null;
  if (s24Date) {
    pre.push(flag('EXTERNAL_WRONG_DATE', 'note',
      `Pagina scores24 e din ${s24Date}, meciul nostru e pe ${dateRo(kickoff)} — alt meci, ignorată.`, { page_date: s24Date }));
    ext = { found: false, tried: [...(ext.tried ?? []), ext.url].filter(Boolean), wrong_date: true,
      fotmob: ext.fotmob, fivedollar: ext.fivedollar, playerelo: ext.playerelo };
  }
  const aliases = { home: [home, ext?.teams?.home].filter(Boolean), away: [away, ext?.teams?.away].filter(Boolean) };
  let fm = null;
  if (ext?.fotmob?.ok) {
    const fmDate = wrongDate({ kickoff_utc: ext.fotmob.kickoff_utc }, kickoff);
    if (fmDate) {
      pre.push(flag('FOTMOB_WRONG_DATE', 'note',
        `Blocul FotMob e pentru un meci din ${fmDate}, al nostru e pe ${dateRo(kickoff)} — alt meci, ignorat.`, { page_date: fmDate }));
    } else {
      const o = fotmobOrientation(ext.fotmob, aliases);
      fm = o.fm;
      if (o.how === 'ambiguous') {
        pre.push(flag('FOTMOB_ORIENTATION', 'note',
          `FotMob: ${ext.fotmob.home?.name ?? '?'} – ${ext.fotmob.away?.name ?? '?'} nu se potrivește clar pe ${home ?? '?'} – ${away ?? '?'} ` +
          `(direct ${o.straight}, inversat ${o.crossed}) — rămâne orientarea pusă manual (swapped: ${!!ext.fotmob.swapped}); verifică gazda.`,
          { straight: o.straight, crossed: o.crossed }));
      } else if (o.overrode) {
        pre.push(flag('FOTMOB_ORIENTATION', 'note',
          `FotMob: orientarea după nume (${fm.home?.name} gazdă) contrazice swapped: ${!!ext.fotmob.swapped} pus manual — am urmat numele.`,
          { straight: o.straight, crossed: o.crossed }));
      }
      // Numele FotMob devin alias-uri doar când orientarea e sigură
      if (o.how !== 'ambiguous') {
        if (fm.home?.name) aliases.home.push(fm.home.name);
        if (fm.away?.name) aliases.away.push(fm.away.name);
      }
    }
  }
  // 5DollarFootballAPI (Bet365): intră doar pe lista scurtă, deci poate lipsi și când scores24 există
  const fd = ext?.fivedollar ?? null;
  // PlayerElo: tot doar pe lista scurtă (500 de cereri pe lună)
  const pe = ext?.playerelo ?? null;
  const s24 = !!ext?.found;
  // Un bloc FotMob fără obiectele echipelor (pagina n-a avut XI-uri: lineup_type 'unknown',
  // extractorul nu scrie atunci nici `unavailable`) n-a verificat niciun lot.
  const fmSquad = !!fm && ((fm.lineup_type && fm.lineup_type !== 'unknown')
    || Array.isArray(fm.home?.unavailable) || Array.isArray(fm.away?.unavailable));
  const verified = s24 || fmSquad;
  const out = { selection: ours, found: s24 || !!fm || !!fd?.found || !!pe?.found, verified, verdict: 'negăsit',
    pro: [], contra: [], flags: [...pre], relations: [], unparsed: [] };
  if (!s24) {
    out.flags.push(notFoundFlag(ext));
    // FotMob / Bet365 / PlayerElo pot avea meciul: continuăm doar cu partea lor
    if (!fm && !fd && !pe) return out;
  }
  // Pagina deschisă, dar fără „Latest news": altceva decât „negăsit" și decât „fără absențe"
  if (s24 && ext.news_found === false) {
    out.flags.push(flag('EXTERNAL_NO_NEWS', 'note',
      'Pagina scores24 a meciului nu are secțiunea „Latest news" — lotul nu e verificat din sursa asta.'));
  }
  const theirs = s24 ? [
    ...(ext.editor_pick?.raw ? [{ source: 'editor', raw: ext.editor_pick.raw, odds: ext.editor_pick.odds, side: ext.editor_pick.side }] : []),
    ...(ext.picks ?? []).map((p) => ({ source: p.section ?? 'pick', kind: p.kind, raw: p.raw, odds: p.odds, side: p.side })),
  ] : [];
  for (const p of theirs) {
    const { selection: sel, why } = classifyExternalPick(p.raw, aliases, { side: p.side });
    if (!sel) { out.unparsed.push({ source: p.source, raw: p.raw, why }); continue; }
    const rel = relation(ours, sel);
    // „If the Match Takes a Different Turn" / pariu pe jucător = hedging-ul lor, nu opinia principală
    const hedge = HEDGE_KINDS.has(p.kind);
    out.relations.push({ ...p, selection: sel, relation: rel, ...(hedge ? { hedge: true } : {}) });
    const label = `scores24 (${p.source}): „${p.raw}"${p.odds ? ` @ ${p.odds}` : ''}`;
    if (rel === 'agrees') out.pro.push(`${label} — aceeași direcție`);
    else if (rel === 'agrees_weaker') out.pro.push(`${label} — aceeași direcție, dar aleg varianta mai sigură`);
    else if (rel === 'contradicts') out.contra.push(`${label} — incompatibil cu „${ours}"${hedge ? ' (doar varianta lor de rezervă)' : ''}`);
  }
  if (out.unparsed.length) {
    out.flags.push(flag('EXTERNAL_UNPARSED', 'note',
      `Recomandări scores24 netraduse (citește-le manual): ${out.unparsed.map((u) => `„${u.raw}" (${u.why})`).join(', ')}.`,
      { unparsed: out.unparsed }));
  }
  // Nicio recomandare de-a lor pe aceeași piață ca a noastră: spunem asta, nu „neutru" tăcut
  if (s24 && !out.relations.some((r) => r.relation !== 'unknown')) {
    out.flags.push(flag('EXTERNAL_NOT_COMPARED', 'note',
      theirs.length
        ? `Pick-ul „${ours}" n-a putut fi comparat cu nicio recomandare scores24 (${theirs.length} pe pagină, alte piețe sau netraduse).`
        : `Pagina scores24 nu are nicio recomandare de comparat cu „${ours}".`));
  }

  const contradicted = out.relations.filter((r) => r.relation === 'contradicts' && !r.hedge);
  if (contradicted.length) {
    out.flags.push(flag('EXTERNAL_CONTRADICTS', 'downgrade',
      `scores24 recomandă ${contradicted.map((r) => `„${r.raw}"`).join(', ')} — incompatibil cu pick-ul nostru „${ours}". ` +
      'Pick-ul rămâne al nostru, dar nu mai e SAFE; citește argumentele lor înainte de a-l pune pe bilet.',
      { theirs: contradicted.map((r) => r.selection) }));
  }

  const score = s24 ? ext.editor_pick?.predicted_score : null;
  const ourSet = outcomeSet(ours);
  if (Array.isArray(score) && ourSet) {
    const [h, a] = score;
    if (ourSet(h, a)) out.pro.push(`scorul prezis de ei (${h}:${a}) face pick-ul nostru câștigător`);
    else {
      out.contra.push(`scorul prezis de ei (${h}:${a}) pierde pick-ul nostru`);
      if (!contradicted.length) {
        out.flags.push(flag('EXTERNAL_SCORE_DISAGREES', 'note',
          `Scorul prezis de scores24 (${h}:${a}) nu e compatibil cu „${ours}". Semnal slab — un singur scor exact.`));
      }
    }
  }

  // Absențe: le extrage agentul din „Latest news". Contează doar cele confirmate.
  // + jucătorii indisponibili din FotMob (determinist, vezi fotmobAbsences); dublurile după nume se elimină.
  const abs = mergeAbsences(
    (s24 ? ext.absences ?? [] : []).filter((x) => x && (x.team === 'home' || x.team === 'away')),
    fm ? fotmobAbsences(fm) : [],
  );
  const side = sideOf(ours);
  const out_ = (t) => abs.filter((x) => x.team === t && x.status === 'out');
  const fmt = (xs) => xs.map((x) => `${x.player}${x.key ? ' (cheie)' : ''}`).join(', ');
  if (side) {
    const opp = side === 'home' ? 'away' : 'home';
    const mine = out_(side), theirsOut = out_(opp);
    // Numărul singur nu ajunge: listele FotMob au 3–7 accidentați pe aproape orice club mare,
    // mulți de lungă durată (deja în cotă). Contează jucătorii cheie, sau un dezavantaj net
    // de ≥ 2 absențe față de adversar.
    const netMore = mine.length >= ABSENCE_COUNT && mine.length - theirsOut.length >= 2;
    if (mine.some((x) => x.key) || netMore) {
      out.flags.push(flag('EXTERNAL_KEY_ABSENCE', 'downgrade',
        `Absențe pe partea pick-ului: ${fmt(mine)}. Motorul nu vede lotul — verifică dacă sunt titulari.`, { absences: mine }));
      out.contra.push(`absențe pe partea noastră: ${fmt(mine)}`);
    } else if (mine.length) out.contra.push(`absențe minore pe partea noastră: ${fmt(mine)}`);
    if (theirsOut.length) out.pro.push(`absențe la adversar: ${fmt(theirsOut)}`);
  } else {
    const all = abs.filter((x) => x.status === 'out');
    if (all.some((x) => x.key)) {
      out.flags.push(flag('EXTERNAL_ABSENCES', 'note',
        `Absențe cheie raportate: ${fmt(all.filter((x) => x.key))} — pe o piață de goluri, verifică dacă sunt atacanți/fundași.`));
    }
  }
  // Rotație: o echipă care joacă cu rezervele nu se pariază pe 1X2 (cazul Como–Cremonese, 2 dec 2026:
  // 11 schimbări, cotă 1.23, pierdut). E singura regulă externă care scoate pick-ul, nu doar îl coboară.
  // `rotation[]` e scris de agent pe meci (din presă sau din echipa de start FotMob), nu ține de pagina
  // scores24: rămâne și când pagina e respinsă — e o regulă de prudență, nu se pierde.
  const rotExt = extIn;
  if (side) {
    const rot = rotationOf(rotExt, side);
    const what = rot && `${Number.isFinite(rot.changes) ? `${rot.changes} schimbări` : 'rotație'} în primul 11${rot.source ? ` (${rot.source})` : ''}`;
    // `side` există doar pentru selecțiile de rezultat (1, 2, 1X, X2, DNB …): toate ies, nu doar 1/2.
    if (rot?.heavy) {
      out.flags.push(flag('EXTERNAL_ROTATION', 'exclude',
        `Echipa pe care mizează „${ours}" joacă cu rezervele: ${what}. Regulă: fără 1X2 pe o echipă rotită masiv.`, { rotation: rot }));
      out.contra.push(`rotație masivă pe partea noastră: ${what}`);
    } else if (rot) {
      out.flags.push(flag('EXTERNAL_ROTATION_NOTE', 'note', `Rotație pe partea pick-ului: ${what}.`, { rotation: rot }));
      out.contra.push(`rotație pe partea noastră: ${what}`);
    }
    const oppRot = rotationOf(rotExt, side === 'home' ? 'away' : 'home');
    if (oppRot) out.pro.push(`rotație la adversar${Number.isFinite(oppRot.changes) ? ` (${oppRot.changes} schimbări)` : ''}`);
  } else {
    // Piață fără parte (goluri, colțuri): regula de excludere nu se aplică, dar rotația se spune.
    const rots = ['home', 'away'].map((t) => [t, rotationOf(rotExt, t)]).filter(([, r]) => r);
    if (rots.length) {
      const txt = rots.map(([t, r]) => `${t === 'home' ? 'gazda' : 'oaspetele'} ${Number.isFinite(r.changes) ? `${r.changes} schimbări` : (r.heavy ? 'rotație masivă' : 'rotație')}`).join(', ');
      out.flags.push(flag('EXTERNAL_ROTATION_NOTE', 'note',
        `Rotație pe meci (${txt}) — piața „${ours}" nu e de rezultat, deci nu se exclude; ține cont la goluri.`, { rotation: rots.map(([t, r]) => ({ team: t, ...r })) }));
      out.contra.push(`rotație pe meci: ${txt}`);
    }
  }

  const doubtful = abs.filter((x) => x.status === 'doubtful');
  if (doubtful.length) out.flags.push(flag('EXTERNAL_DOUBTFUL', 'note', `Incerți: ${fmt(doubtful)}.`));

  // Mișcarea pieței: cotele noastre (PredictCamp / livescore) vs cele din pagină, ambele de-vigate.
  // Acoperă 1/X/2, șansa dublă (sumă) și DNB (fără egal). Casele diferă: diferența poate fi de casă, nu mișcare.
  if (s24 && Array.isArray(marketOdds) && marketOdds.length === 3 && marketOdds.every((o) => o > 1)
      && Array.isArray(ext.odds_1x2) && ext.odds_1x2.length === 3 && ext.odds_1x2.every((o) => o > 1)) {
    const before = resultProb(ours, devigProportional(marketOdds)), now = resultProb(ours, devigProportional(ext.odds_1x2));
    if (before !== null && now !== null) {
      const movePp = (now - before) * 100;
      out.market_move_pp = Math.round(movePp * 10) / 10;
      if (movePp <= -MARKET_MOVE_PP) {
        out.flags.push(flag('EXTERNAL_MARKET_MOVED', 'downgrade',
          `Cota pe „${ours}" s-a mutat împotriva noastră: ${pct(before)} → ${pct(now)} (de-vigat). ` +
          'De obicei înseamnă știri de lot deja prețuite. Atenție: referința e casa PredictCamp (livescore), iar ' +
          'scores24 afișează altă casă — o parte din diferență poate fi diferență între case, nu mișcare.', { before, now }));
        out.contra.push(`piața a coborât șansa de la ${pct(before)} la ${pct(now)} (case diferite)`);
      } else if (movePp >= MARKET_MOVE_PP) out.pro.push(`piața a urcat șansa de la ${pct(before)} la ${pct(now)} (case diferite)`);
    }
  }

  if (out.relations.some((r) => r.relation === 'agrees' || r.relation === 'agrees_weaker') && !contradicted.length) {
    out.flags.push(flag('EXTERNAL_AGREES', 'note',
      'scores24 merge în aceeași direcție. Informativ — acordul lor nu e validat pe istoric, nu crește tier-ul.'));
  }

  if (fm) {
    const note = fotmobLineupNote(fm, sideOf(ours));
    if (note) out.flags.push(flag('FOTMOB_LINEUP', 'note', note.message, note.meta));
  }
  if (fd) {
    const w = weighFiveDollar(ours, fd, { modelProb });
    out.flags.push(...w.flags); out.pro.push(...w.pro); out.contra.push(...w.contra);
    out.bet365 = { market_prob: w.market_prob, opening_prob: w.opening_prob, drift_pp: w.drift_pp };
  }
  if (pe) {
    const w = weighPlayerElo(ours, pe);
    out.flags.push(...w.flags); out.pro.push(...w.pro); out.contra.push(...w.contra);
    out.playerelo = { prob: w.prob, lineup_based: !!pe.lineup?.lineup_based };
  }

  const ed = s24 ? ext.editor_pick?.expert : null;
  if (ed && ed.won + ed.lost > 0) out.expert = { ...ed, hit_rate: ed.won / (ed.won + ed.lost) };

  const hasDown = out.flags.some((f) => f.severity === 'downgrade');
  const hasExclude = out.flags.some((f) => f.severity === 'exclude');
  // Fără presă / lot citite, prudența rămâne, dar nu pretindem „susținut" / „neutru": meciul e negăsit.
  out.verdict = hasExclude ? 'exclus' : hasDown ? 'prudență'
    : !verified ? 'negăsit'
      : out.pro.length && !out.contra.length ? 'susținut' : out.contra.length ? 'mixt' : 'neutru';
  return out;
}

const cautious = (w) => w?.flags?.some((f) => f.severity === 'downgrade');
const excluded = (w) => !!w?.flags?.some((f) => f.severity === 'exclude');

/**
 * Sita, recântărită. Pick-urile NU se schimbă și ordinea pieței se păstrează
 * în interiorul fiecărui grup — doar pick-urile cu prudență coboară sub cele
 * necontestate. Lista originală rămâne în raport, alături.
 */
export function balanceSieve(play, weighed, { top = 4 } = {}) {
  const out = play.filter((p) => excluded(weighed[p.slug]));
  const kept = play.filter((p) => !excluded(weighed[p.slug]));
  // „Curat" = verificat și fără prudență. Un meci neverificat (fără presă / lot) nu urcă
  // peste cele cu prudență: rămâne cu ele, în ordinea pieței.
  const clean = kept.filter((p) => !cautious(weighed[p.slug]) && weighed[p.slug]?.verified);
  const flagged = kept.filter((p) => !clean.includes(p));
  const ordered = [...clean, ...flagged].slice(0, top);
  const withSieve = ordered.map((p) => ({ ...p, sieve: { prob: p.prob } }));
  return {
    play: ordered.map((p) => ({ slug: p.slug, pick: p.pick, prob: p.prob, caution: !!cautious(weighed[p.slug]) })),
    moved_down: flagged.filter((p) => cautious(weighed[p.slug])).map((p) => p.slug),
    unverified: flagged.filter((p) => !cautious(weighed[p.slug])).map((p) => p.slug),
    excluded: out.map((p) => p.slug),
    slip2: withSieve.length >= 2 ? slipProbability(withSieve, 2) : null,
    slip3: withSieve.length >= 3 ? slipProbability(withSieve, 3) : null,
  };
}

/**
 * Miza pe bilet, recântărită: legurile rămân aceleași; un bilet cu un leg
 * „prudență" primește jumătate din miză, ca riscul să nu fie concentrat acolo.
 */
export function stakePlan(slips, weighed, { min = 25 } = {}) {
  return slips.map((s) => {
    const key = (l) => `${l.slug ?? l.match?.slug}|${l.pick?.selection}`;
    const name = (l) => `${l.match.home}–${l.match.away} (${l.pick.selection})`;
    const dead = s.legs.filter((l) => excluded(weighed[key(l)]));
    const risky = s.legs.filter((l) => !excluded(weighed[key(l)]) && cautious(weighed[key(l)]));
    // un leg exclus scoate biletul: nu se joacă așa cum e
    const stake = dead.length ? 0 : risky.length ? Math.max(min, Math.round(s.stake_ron / 2)) : s.stake_ron;
    return {
      id: s.id, stake_ron: s.stake_ron, suggested_stake_ron: stake,
      reasons: [...dead, ...risky].map(name),
      ...(dead.length ? { do_not_play: true, excluded_legs: dead.map(name) } : {}),
    };
  });
}

/** Rulează cântărirea pe tot raportul /bets. */
export function crossCheck(report, external, { top = 4 } = {}) {
  const matches = external?.matches ?? {};
  const cands = new Map([...(report.candidates ?? []), ...(report.excluded ?? [])].map((c) => [c.slug, c]));
  const sieve = new Map((report.sieve?.play ?? []).map((c) => [c.slug, c]));
  const weighed = {}; // cheie: slug (pick-ul sitei) și slug|selecție (legurile biletelor)
  const ctxOf = (slug) => {
    const c = cands.get(slug), p = sieve.get(slug);
    return {
      home: c?.match?.home ?? p?.match?.home, away: c?.match?.away ?? p?.match?.away,
      // ora de start: cu ea se resping paginile externe ale altui meci (altă dată)
      kickoff: c?.match?.kickoff ?? p?.match?.kickoff ?? null,
      marketOdds: c?.market_odds ?? p?.market_odds ?? null,
    };
  };
  for (const p of report.sieve?.play ?? []) weighed[p.slug] = weighPick(p.pick, matches[p.slug], ctxOf(p.slug));
  for (const s of report.slips ?? []) for (const l of s.legs) {
    const slug = l.slug ?? l.match?.slug;
    const modelProb = Number.isFinite(l.pick?.prob_pct) ? l.pick.prob_pct / 100 : null;
    weighed[`${slug}|${l.pick?.selection}`] = weighPick(l.pick?.selection, matches[slug], { ...ctxOf(slug), modelProb });
  }
  const balanced = balanceSieve(report.sieve?.play ?? [], weighed, { top });
  // Meciurile scoase de a doua opinie (severity exclude, ex. rotație): slug → 'slip' | 'sieve'.
  // slug → { where: 'sieve' | 'slip', selection } — ce pick al nostru a scos a doua opinie.
  const externalOut = new Map();
  for (const slug of balanced.excluded) externalOut.set(slug, { where: 'sieve', selection: sieve.get(slug)?.pick ?? null });
  for (const s of report.slips ?? []) for (const l of s.legs ?? []) {
    const slug = l.slug ?? l.match?.slug;
    if (excluded(weighed[`${slug}|${l.pick?.selection}`])) externalOut.set(slug, { where: 'slip', selection: l.pick?.selection ?? null });
  }
  // Pentru panel: direct din `rotation[]`, pe orice meci și orice parte rotită masiv —
  // nu doar unde pick-ul nostru era 1X2 (panelul poate avea alte pick-uri pe același meci).
  const externalPicks = [];
  for (const [slug, ext] of Object.entries(matches)) {
    for (const team of ['home', 'away']) {
      const rot = rotationOf(ext, team);
      if (rot?.heavy) externalPicks.push({ slug, side: team, reason: 'rotation', changes: rot.changes ?? null });
    }
  }
  return {
    source: external?.source ?? 'scores24',
    fetched_at: external?.fetched_at ?? null,
    weighed,
    sieve_original: report.sieve?.play?.map((p) => ({ slug: p.slug, pick: p.pick, prob: p.prob })) ?? [],
    sieve_balanced: balanced,
    stakes: stakePlan(report.slips ?? [], weighed),
    ...verification(report, matches, weighed, ctxOf, externalOut),
    // Pentru reviewPanel --cross: pick-urile scoase aici nu intră în panel.
    // slug + partea scoasă (echipa cu rezervele): reviewPanel --cross scoate 1X2 pe partea aceea.
    external_excluded: externalPicks,
  };
}

/**
 * De ce n-a fost verificat un meci — spus exact, ca raportul să nu pretindă o verificare
 * care n-a avut loc (o intrare doar cu 5Dollar / PlayerElo nu e presă și nici lot).
 */
export function unverifiedReason(ext, w = null) {
  if (!ext) return 'nicio intrare în fișierul extern — pagina meciului n-a fost deschisă';
  const parts = [];
  if (w?.flags?.some((f) => f.code === 'EXTERNAL_WRONG_DATE')) parts.push('pagina scores24 e a altui meci (altă dată)');
  else if (ext.found) parts.push('pagina scores24 respinsă');
  else if (Array.isArray(ext.tried) && ext.tried.filter(Boolean).length) parts.push(`negăsit pe scores24 (căutat în: ${ext.tried.filter(Boolean).join(', ')})`);
  else parts.push('scores24 nedeschis');
  if (w?.flags?.some((f) => f.code === 'FOTMOB_WRONG_DATE')) parts.push('blocul FotMob e al altui meci (altă dată)');
  else if (ext.fotmob && !ext.fotmob.ok) parts.push('FotMob fără date (ok: false)');
  else if (ext.fotmob?.ok) parts.push('FotMob deschis, dar fără XI și fără lista de indisponibili (încă nepublicate) — reverifică la start − 55 min');
  else parts.push('FotMob nedeschis');
  const only = [ext.fivedollar && 'Bet365/5Dollar', ext.playerelo && 'PlayerElo'].filter(Boolean);
  if (only.length) parts.push(`doar ${only.join(' + ')} — cote / model, nu presă și lot`);
  return parts.join('; ');
}

/**
 * Verificarea completă: fiecare meci din `verify_list` (favorit ≥ 60% sau pick pe
 * goluri ≥ 65%, vezi decisions.js) trebuie să fi fost CITIT: pagina scores24 găsită
 * (pe data bună) sau blocul FotMob valid. O intrare creată doar de 5Dollar / PlayerElo
 * (`{ found: false, fivedollar }`) nu e verificare. Restul apar în `unverified`, cu motiv —
 * agentul nu răspunde până nu le verifică. Pe cele verificate le cântărim pe selecția
 * care le-ar pune pe bilet.
 */
function verification(report, matches, weighed, ctxOf, externalOut = null) {
  const all = [...(report.candidates ?? []), ...(report.excluded ?? [])];
  const list = report.verify_list ?? verifyList(all);
  const verified = new Map();
  const unverified = [];
  const reasons = new Map();
  for (const slug of list) {
    const ext = matches[slug];
    const c = all.find((x) => x.slug === slug);
    const fav = c ? favourite(c) : null;
    const sel = fav && fav.prob >= VERIFY.favMin ? fav.side : (c?.pick?.selection ?? fav?.side);
    // Pe un meci de pe bilet, verdictul arătat e al legului jucat; în sită, al pick-ului sitei;
    // abia altfel cântărim favoritul (≥ 60%) sau pick-ul motorului.
    const legKey = (report.slips ?? []).flatMap((s) => s.legs ?? [])
      .map((l) => `${l.slug ?? l.match?.slug}|${l.pick?.selection}`).find((k) => k.startsWith(`${slug}|`) && weighed[k]);
    const w = ext ? ((legKey && weighed[legKey]) ?? weighed[slug] ?? weighPick(sel, ext, ctxOf(slug))) : null;
    if (!w?.verified) { unverified.push(slug); reasons.set(slug, unverifiedReason(ext, w)); continue; }
    verified.set(slug, w);
  }
  // Și meciurile din fișier care nu erau pe listă (verificate în plus) contează ca verificate — tot doar dacă au fost citite.
  for (const slug of Object.keys(matches)) {
    if (verified.has(slug) || reasons.has(slug)) continue;
    const c = all.find((x) => x.slug === slug);
    if (!c) continue;
    const w = weighed[slug] ?? weighPick(c.pick?.selection ?? favourite(c)?.side, matches[slug], ctxOf(slug));
    if (w.verified) verified.set(slug, w);
  }
  const decisions = decideAll(report, { verified, unverified: reasons, externalOut });
  return {
    verify_list: list, unverified, unverified_reasons: Object.fromEntries(reasons),
    verified: Object.fromEntries(verified), decisions, decision_summary: decisionSummary(decisions),
  };
}

export default { parseExternalPick, classifyExternalPick, outcomeSet, countSet, relation, resultProb, weighPick, balanceSieve, stakePlan, crossCheck };
