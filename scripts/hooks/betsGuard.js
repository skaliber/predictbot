#!/usr/bin/env node
/**
 * Hook Claude Code pentru fluxul /speckit-bets. Fără rulare activă nu face nimic.
 *  - Stop: nu lasă turul să se încheie cât serverul mai are sarcini.
 *  - PreToolUse (Gmail): nu lasă să plece un bilet pe care serverul nu l-a publicat.
 * Cod 2 = blocat, cu motivul pe stderr. După 3 blocări fără niciun progres lasă
 * turul să se încheie, ca o problemă de server să nu prindă sesiunea în buclă.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createBetsClient } from '../../src/lib/betsApi.js';
import { loadSecrets } from '../../src/lib/secrets.js';

const MAX_STUCK = 3;

export async function decide(input, { state, api }) {
  if (!state) return { code: 0 };
  if (input.hook_event_name === 'PreToolUse') {
    // Cât rularea nu e publicată nu pleacă niciun email (reply / forward n-au subiect), în afară de reverificări.
    if (/reverificare/i.test(String(input.tool_input?.subject ?? ''))) return { code: 0 };
    const { status } = await api.status(state.run_id);
    return ['published', 'monitoring', 'closed'].includes(status)
      ? { code: 0 }
      : { code: 2, message: `Rularea ${state.run_id} e în „${status}": biletele nu sunt publicate de server, deci nu pleacă email cu ele.` };
  }
  const tasks = (await api.next(state.run_id)).tasks.filter((t) => !t.waits_owner);
  if (!tasks.length) return { code: 0 };
  const key = JSON.stringify(tasks);
  const stuck = state.last === key ? (state.stuck ?? 0) + 1 : 1;
  const save = { ...state, last: key, stuck };
  if (stuck > MAX_STUCK) return { code: 0, save, message: `Rularea ${state.run_id} e neterminată și blocată (${tasks[0].step}).` };
  return { code: 2, save, message: `Rularea /bets ${state.run_id} nu e gata: ${tasks.length} sarcini, prima „${tasks[0].step}"${tasks[0].slug ? ` (${tasks[0].slug})` : ''}. Continuă cu /speckit-bets-run. Renunțarea doar la cererea utilizatorului (bets.js abandon).` };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const file = path.join(root, '.bets', 'active-run.json');
  if (!existsSync(file)) process.exit(0);
  let result;
  try {
    const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
    const { env } = loadSecrets();
    const api = createBetsClient({ apiKey: env.PREDICT_KEY });
    result = await decide(input, { state: JSON.parse(readFileSync(file, 'utf8')), api });
  } catch (err) {
    // Emailul cu bilete nu pleacă dacă nu pot verifica; Stop doar avertizează.
    process.stderr.write(`betsGuard: nu pot verifica rularea (${err.message})\n`);
    process.exit(process.argv.includes('--email') ? 2 : 0);
  }
  if (result.save) writeFileSync(file, JSON.stringify(result.save));
  if (result.message) process.stderr.write(`${result.message}\n`);
  process.exit(result.code);
}
