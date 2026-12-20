/**
 * Reverificarea de dinainte de start: echipa oficială față de ultimul XI.
 *
 * Fișa FotMob din analiza de dimineață are `lineup_type: 'last_xi'` (FotMob:
 * `lastStarting11`, ultimul XI folosit). La ~1h înainte de start, aceeași pagină
 * dă echipa oficială (FotMob: `standard` / `simple` → `lineup_type: 'confirmed'`
 * în fotmob-extract.js). Comparația spune dacă e rotație — regula
 * utilizatorului: niciun 1X2 pe o echipă care joacă cu rezervele (≥5 schimbări).
 * Din 19 dec 2026 riscul se judecă pe ORICE piață (`lineupRisk`): rotația masivă la oricare echipă
 * e risc ridicat și pe goluri, iar cashout-ul se sugerează doar cu semnal contrar și verificat.
 * Pentru piețele de goluri contează și forma așezării: 5 fundași sau un singur
 * vârf susțin Sub, 3 fundași / 2+ vârfuri îl slăbesc.
 */

export const HEAVY_ROTATION = 5;

/** Numele întreg normalizat: fără diacritice, litere mici, doar litere și spații. */
const fullName = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
const surname = (s) => fullName(s).split(' ').pop() ?? '';

/**
 * Schimbările între două XI (liste de nume).
 * Potrivirea se face pe numele întreg (fără diacritice); numele de familie e doar rezervă, și
 * doar când e unic în AMBELE liste. Altfel omonimii (Iñaki și Nico Williams) s-ar contopi și o
 * rotație reală de 5 s-ar citi ca 4.
 */
export function rotationCheck(prevXI, nowXI, { heavyAt = HEAVY_ROTATION } = {}) {
  if (!Array.isArray(prevXI) || !Array.isArray(nowXI) || !prevXI.length || !nowXI.length) return null;
  const count = (xs) => xs.reduce((m, n) => m.set(surname(n), (m.get(surname(n)) ?? 0) + 1), new Map());
  const prevSur = count(prevXI), nowSur = count(nowXI);
  const restNow = [...nowXI];
  const out = [];
  const pending = [];
  // 1. numele întreg
  for (const n of prevXI) {
    const i = restNow.findIndex((m) => fullName(m) === fullName(n));
    if (i >= 0) restNow.splice(i, 1); else pending.push(n);
  }
  // 2. rezervă: numele de familie, doar dacă e unic în ambele liste („Vini Jr." vs „Vinícius Júnior" nu intră aici)
  for (const n of pending) {
    const sn = surname(n);
    const i = prevSur.get(sn) === 1 && nowSur.get(sn) === 1 ? restNow.findIndex((m) => surname(m) === sn) : -1;
    if (i >= 0) restNow.splice(i, 1); else out.push(n);
  }
  const inn = restNow;
  const changes = Math.max(out.length, inn.length);
  const level = changes >= heavyAt ? 'heavy' : changes >= 3 ? 'medium' : changes ? 'light' : 'none';
  return { changes, out, in: inn, level, no_1x2: level === 'heavy' };
}

/** Fundași și vârfuri din formația FotMob („5-3-2", „4-2-3-1"). */
export function shape(formation) {
  const parts = String(formation ?? '').split('-').map(Number).filter(Number.isFinite);
  if (parts.length < 3) return null;
  return { defenders: parts[0], forwards: parts.at(-1) };
}

/**
 * Ce spune așezarea despre o piață de goluri.
 * @param {'under'|'over'} side
 * @returns {'susține'|'slăbește'|'neutru'|null}
 */
export function goalsShapeSignal(side, homeFormation, awayFormation) {
  const h = shape(homeFormation), a = shape(awayFormation);
  if (!h || !a) return null;
  const closed = (s) => s.defenders >= 5 || s.forwards === 1;
  const open = (s) => s.defenders <= 3 || s.forwards >= 3;
  const score = [h, a].reduce((x, s) => x + (closed(s) ? 1 : 0) - (open(s) ? 1 : 0), 0);
  if (score === 0) return 'neutru';
  const favoursUnder = score > 0;
  return (side === 'under') === favoursUnder ? 'susține' : 'slăbește';
}

/** Familia pieței: rezultatul se judecă pe echipa aleasă, restul pe ambele echipe. */
export function marketFamily(selection) {
  const s = String(selection ?? '').trim();
  if (/^(Under|Sub)\b/i.test(s)) return 'under';
  if (/^(Over|Peste)\b/i.test(s)) return 'over';
  if (/BTTS|ambele/i.test(s)) return 'btts';
  if (/corner|cornere|card|cartona/i.test(s)) return 'other';
  if (/^(1|X|2|1X|X2|12|DNB|AH)\b/i.test(s)) return 'result';
  return 'other';
}

/** Stilul din formație: defensiv (5 fundași sau un singur vârf), ofensiv (≤3 fundași sau ≥3 vârfuri). */
export function styleOf(formation) {
  const sh = shape(formation);
  if (!sh) return null;
  if (sh.defenders >= 5 || sh.forwards === 1) return 'defensiv';
  if (sh.defenders <= 3 || sh.forwards >= 3) return 'ofensiv';
  return 'echilibrat';
}

/** Cashout-ul include marja casei: merită doar dacă oferta ajunge la valoarea corectă a legului acum. */
export function cashoutFairValue({ stake, placedOdds, probNow }) {
  if (![stake, placedOdds, probNow].every((x) => Number.isFinite(x) && x > 0)) return null;
  return Math.round(stake * placedOdds * probNow * 100) / 100;
}

export function cashoutVerdict({ stake, placedOdds, probNow, offered } = {}) {
  const fair = cashoutFairValue({ stake, placedOdds, probNow });
  if (fair == null || !Number.isFinite(offered) || offered <= 0) {
    return { verified: false, worth_it: null, fair_value: fair, reason: 'lipsesc miza, cota pusă, șansa recalculată sau oferta casei: cashout neverificat' };
  }
  const worth = offered >= fair;
  return { verified: true, worth_it: worth, fair_value: fair, offered,
    reason: worth ? `oferta ${offered} ≥ valoarea corectă ${fair}` : `oferta ${offered} sub valoarea corectă ${fair}: păstrezi` };
}

/**
 * Riscul de echipă pe ORICE piață, nu doar 1X2. Compară echipa oficială cu ultimul XI și
 * formația de atunci cu cea de acum: o echipă care a jucat defensiv în ultimul meci și vine cu
 * rotație masivă nu se mai joacă la fel, deci cifrele din analiză (medii de goluri, forma) nu mai
 * descriu echipa de azi.
 *
 * - rezultat (1X2, dublă șansă, DNB, AH): rotația masivă pe echipa aleasă = `invalid` (regula veche);
 * - goluri, BTTS, restul: rotația masivă (≥5) la oricare echipă = risc `high`; 3–4 schimbări cu
 *   stil schimbat împotriva piesei = `watch`;
 * - cashout: doar la risc `high`, doar dacă e și semnal contrar piesei (stil mutat spre opusul ei,
 *   rotație pe ambele echipe), iar oferta casei trebuie verificată cu `cashoutVerdict`.
 *
 * @param {object} p
 * @param {string} p.selection  ex. „Under 4.5", „1X"
 * @param {'home'|'away'} [p.pickedSide]  echipa aleasă, pentru piețele de rezultat
 * @param {{home:{formation?:string,starters?:string[]},away:{formation?:string,starters?:string[]}}} p.baseline
 * @param {{home:{formation?:string,starters?:string[]},away:{formation?:string,starters?:string[]}}} p.observed
 */
export function lineupRisk({ selection, pickedSide = null, baseline, observed } = {}) {
  const family = marketFamily(selection);
  // Baza estimată (XI-ul din meciul precedent, FootyStats): bună ca bază de comparație, dar rotația excludă
  // doar față de o echipă OFICIALĂ observată; altfel cel mult `watch` (constituția V: se verifică echipa de start).
  const estimated = Boolean(baseline?.estimated || baseline?.basis === 'footystats_previous_match');
  // Pentru o bază estimată, „oficial" înseamnă explicit `confirmed`: tipul lipsă nu contează ca oficial.
  const officialObserved = observed?.lineup_type === 'confirmed';
  const capped = estimated && !officialObserved;
  const basis = estimated ? 'estimated' : 'observed';
  const teams = {};
  for (const side of ['home', 'away']) {
    const b = baseline?.[side] ?? {}, o = observed?.[side] ?? {};
    const rot = rotationCheck(b.starters, o.starters);
    teams[side] = {
      rotation: rot,
      formation_from: b.formation ?? null,
      formation_to: o.formation ?? null,
      style_from: styleOf(b.formation),
      style_to: styleOf(o.formation),
    };
    teams[side].style_changed = !!(teams[side].style_from && teams[side].style_to && teams[side].style_from !== teams[side].style_to);
    teams[side].formation_changed = !!(b.formation && o.formation && b.formation !== o.formation);
  }
  const reasons = [];
  const heavy = ['home', 'away'].filter((s) => teams[s].rotation?.level === 'heavy');
  const wants = family === 'under' ? 'defensiv' : family === 'over' ? 'ofensiv' : null;
  const against = ['home', 'away'].filter((s) => {
    const t = teams[s];
    if (!wants || !t.style_changed) return false;
    return t.style_from === wants && t.style_to !== wants;
  });
  let level = 'none';
  let invalid = false;
  if (family === 'result') {
    const picked = pickedSide ? [pickedSide] : ['home', 'away'];
    for (const s of picked) {
      if (teams[s].rotation?.level === 'heavy' && estimated && !officialObserved) {
        level = 'watch';
        reasons.push(`${s === 'home' ? 'gazdele' : 'oaspeții'}: ${teams[s].rotation.changes} schimbări față de lotul ESTIMAT, dar echipa observată e „${observed.lineup_type ?? 'necunoscut'}": se verifică echipa oficială la start − 55 min`);
      } else if (teams[s].rotation?.level === 'heavy') {
        invalid = true; level = 'high';
        reasons.push(`${s === 'home' ? 'gazdele' : 'oaspeții'}: ${teams[s].rotation.changes} schimbări față de ultimul XI: fără pick de rezultat pe echipa asta`);
      }
    }
  } else {
    for (const s of heavy) {
      level = capped ? 'watch' : 'high';
      const t = teams[s];
      reasons.push(`${s === 'home' ? 'gazdele' : 'oaspeții'}: ${t.rotation.changes} schimbări față de ${capped ? 'lotul ESTIMAT (echipa observată nu e oficială: se verifică la start − 55 min)' : 'ultimul XI'} (${t.formation_from ?? '?'} → ${t.formation_to ?? '?'}): cifrele din analiză descriu alt XI`);
    }
    for (const s of against) {
      const t = teams[s];
      if (level === 'none') level = 'watch';
      reasons.push(`${s === 'home' ? 'gazdele' : 'oaspeții'}: ultimul XI a jucat ${t.style_from} (${t.formation_from}), acum ${t.style_to} (${t.formation_to}): împotriva ${selection}`);
    }
    for (const s of ['home', 'away']) {
      const t = teams[s];
      if (level === 'none' && t.rotation?.level === 'medium' && t.style_changed) {
        level = 'watch';
        reasons.push(`${s === 'home' ? 'gazdele' : 'oaspeții'}: ${t.rotation.changes} schimbări și stil schimbat (${t.style_from} → ${t.style_to})`);
      }
    }
  }
  const evidenceAgainst = against.length > 0 || heavy.length === 2;
  const suggest = level === 'high' && !invalid && evidenceAgainst && !capped;
  const cashout = {
    suggest,
    verified: false,
    reason: suggest
      ? 'risc ridicat și semnal contrar piesei; se recomandă doar dacă oferta casei ajunge la valoarea corectă (cashoutVerdict)'
      : level === 'high'
        ? 'rotație fără semnal contrar piesei (stil neschimbat, o singură echipă): se spune riscul, fără cashout neverificat'
        : 'fără risc nou',
    must_verify: ['șansa recalculată cu XI-ul oficial', 'oferta de cashout a casei față de valoarea corectă (cashoutVerdict)', 'scorul și minutul, dacă meciul a început'],
  };
  return { family, level, invalid, basis, reasons, teams, cashout };
}

export default { HEAVY_ROTATION, rotationCheck, shape, styleOf, goalsShapeSignal, marketFamily, lineupRisk, cashoutFairValue, cashoutVerdict };
