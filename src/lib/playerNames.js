/** Același jucător scris diferit de două surse („Emerson” / „Emerson Palmieri”, „Egiluz” / „Eguiluz”). */
import { normalizeName } from './teamMatch.js';

// Distanță de editare ≤ 1: o literă lipsă, în plus sau schimbată.
function oneEdit(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  const skipA = a.length >= b.length ? 1 : 0;
  const skipB = b.length >= a.length ? 1 : 0;
  return a.slice(i + skipA) === b.slice(i + skipB);
}

// Prefix de la 4 litere („Dani” / „Daniel”); o literă diferită doar la cuvinte de la 5.
const sameWord = (a, b) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a))) || (Math.min(a.length, b.length) >= 5 && oneEdit(a, b));

/** Toate cuvintele numelui mai scurt se regăsesc în cel mai lung; „Vinicius Junior” ≠ „Neymar Junior”. */
export function samePlayer(a, b) {
  const [short, long] = [a, b].map((n) => normalizeName(n).split(' ').filter(Boolean)).sort((x, y) => x.length - y.length);
  return Boolean(short?.length) && short.every((w) => long.some((l) => sameWord(w, l)));
}

/** Câți absenți distincți sunt în cele două liste (fiecare nume FotMob se leagă de cel mult unul din presă). */
export function countAbsent(press, fotmob) {
  const free = [...fotmob];
  let matched = 0;
  for (const p of press) {
    const i = free.findIndex((f) => samePlayer(p, f));
    if (i >= 0) { free.splice(i, 1); matched += 1; }
  }
  return press.length + fotmob.length - matched;
}
