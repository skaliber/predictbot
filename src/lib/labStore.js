/**
 * Fișele din `detail.json` cu blocul de laborator din `<detail>-lab.json` alături (`lab_full`, spec 008). Doar pentru pașii noștri
 * (matrice, selector, motive): `push-detail`, SubQ și rolurile oarbe citesc `detail.json` direct.
 */
import { existsSync, readFileSync } from 'node:fs';
import { attachLab, labFile } from '../bot/labCheck.js';

export function withLab(matches, detailFile) {
  const f = labFile(detailFile);
  if (!existsSync(f)) return matches ?? {};
  // Laboratorul e opțional: un fișier stricat se spune și sursa lipsește, pasul merge mai departe.
  try { return attachLab(matches ?? {}, JSON.parse(readFileSync(f, 'utf8'))); } catch (err) {
    process.stderr.write(`lab: nu pot citi ${f}: ${err.message}\n`);
    return matches ?? {};
  }
}

export default { withLab };
