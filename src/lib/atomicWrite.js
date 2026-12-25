/** Scrie JSON prin fișier temporar + `rename`: o oprire la mijloc lasă versiunea veche întreagă. */
import { renameSync, writeFileSync } from 'node:fs';

export function writeJsonAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
  renameSync(tmp, file);
}

export default { writeJsonAtomic };
