/**
 * Reverificarea de dinainte de start: echipa oficială față de ultimul XI.
 *
 * Fișa FotMob din analiza de dimineață are `lineup_type: 'last_xi'` (FotMob:
 * `lastStarting11`, ultimul XI folosit). La ~1h înainte de start, aceeași pagină
 * dă echipa oficială (FotMob: `standard` / `simple` → `lineup_type: 'confirmed'`
 * în fotmob-extract.js). Comparația spune dacă e rotație — regula
 * utilizatorului: niciun 1X2 pe o echipă care joacă cu rezervele (≥5 schimbări).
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

export default { HEAVY_ROTATION, rotationCheck, shape, goalsShapeSignal };
