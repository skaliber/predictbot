/**
 * Reverificarea de dinainte de start: echipa oficială față de ultimul XI.
 *
 * Fișa FotMob din analiza de dimineață are `lineup_type: 'lastStarting11'`
 * (ultimul XI folosit). La ~1h înainte de start, aceeași pagină dă echipa
 * oficială (`standard` / `simple`). Comparația spune dacă e rotație — regula
 * utilizatorului: niciun 1X2 pe o echipă care joacă cu rezervele (≥5 schimbări).
 * Pentru piețele de goluri contează și forma așezării: 5 fundași sau un singur
 * vârf susțin Sub, 3 fundași / 2+ vârfuri îl slăbesc.
 */

export const HEAVY_ROTATION = 5;

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').trim()
  .split(/\s+/).pop();

/** Schimbările între două XI (liste de nume). Potrivire pe numele de familie, fără diacritice. */
export function rotationCheck(prevXI, nowXI, { heavyAt = HEAVY_ROTATION } = {}) {
  if (!Array.isArray(prevXI) || !Array.isArray(nowXI) || !prevXI.length || !nowXI.length) return null;
  const prev = new Map(prevXI.map((n) => [norm(n), n]));
  const now = new Map(nowXI.map((n) => [norm(n), n]));
  const out = [...prev.keys()].filter((k) => !now.has(k)).map((k) => prev.get(k));
  const inn = [...now.keys()].filter((k) => !prev.has(k)).map((k) => now.get(k));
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
