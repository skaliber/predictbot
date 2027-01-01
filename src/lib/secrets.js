/**
 * Cheile de comunicare (PredictCamp, 5DollarFootballAPI, PlayerElo).
 *
 * În cloud vin din mediu. Pe local, sursa e serverul: secret-manager, proiect
 * `predictbot/prd`, citit prin SSH cu tokenul de citire de pe server. Valorile
 * ajung doar în mediul procesului copil: nu se afișează și nu se scriu pe disc.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SECRET_NAMES = ['PREDICT_KEY', 'FIVE_DOLLAR_APIKEY', 'PLAYERELO_API_KEY'];
export const SERVER = 'root@62.171.157.32';
const DIR = '/etc/predictbot/secret-manager';
const REMOTE = ['node', `${DIR}/sm-client.js`, 'get', '--token-file', `${DIR}/predictbot-prd.token`];

/** Opțiunile SSH spre server (aceeași cheie peste tot). */
export const sshArgs = () => ['-i', path.join(os.homedir(), '.ssh', 'new_contabo'), '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', SERVER];
/** Suntem chiar pe server: tokenul de citire e local. */
export const onServer = (exists = existsSync) => exists(`${DIR}/predictbot-prd.token`);

export function missingSecrets(env) {
  return SECRET_NAMES.filter((n) => !env[n]?.trim());
}

/**
 * Mediul completat cu cheile lipsă. Ce e deja în mediu câștigă.
 * @returns {{ env: object, source: 'env'|'server', loaded: string[] }}
 */
export function loadSecrets(env = process.env, { run = execFileSync, exists = existsSync, need = ['PREDICT_KEY'] } = {}) {
  const missing = missingSecrets(env);
  if (!missing.length) return { env: { ...env }, source: 'env', loaded: [] };
  // Pe server tokenul e local; de pe altă mașină se trece prin SSH.
  const [cmd, args] = onServer(exists)
    ? [REMOTE[0], REMOTE.slice(1)]
    : ['ssh', [...sshArgs(), REMOTE.join(' ')]];
  let values;
  try {
    values = JSON.parse(run(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 }));
  } catch (err) {
    // Lipsesc doar chei opționale: serverul de secrete nu e o condiție.
    if (!missing.some((n) => need.includes(n))) return { env: { ...env }, source: 'env', loaded: [] };
    // Fără stdout-ul comenzii în mesaj: ar putea conține valori.
    throw new Error(`nu pot citi secretele de pe server (cod ${err.status ?? 'necunoscut'}): verifică SSH (~/.ssh/new_contabo) și secret-manager predictbot/prd`);
  }
  const out = { ...env };
  const loaded = [];
  for (const n of missing) if (typeof values?.[n] === 'string' && values[n]) { out[n] = values[n]; loaded.push(n); }
  // Fără cheile opționale (5Dollar, PlayerElo) pașii lor se sar; fără PredictCamp nu merge nimic.
  const still = missingSecrets(out).filter((n) => need.includes(n));
  if (still.length) throw new Error(`lipsesc din secret-manager predictbot/prd: ${still.join(', ')}`);
  return { env: out, source: 'server', loaded };
}

const SUBQ_TOKEN = '/etc/dosarjust/secret-manager/dosarjust-prd.token';
// Filtrul rulează pe server: din proiectul dosarjust nu pleacă decât această cheie.
const SUBQ_REMOTE = `node ${DIR}/sm-client.js get --token-file ${SUBQ_TOKEN} | node -e 'process.stdout.write(JSON.stringify({SUBQ_API_KEY:JSON.parse(require("fs").readFileSync(0)).SUBQ_API_KEY}))'`;

/** Cheia SubQ: din mediu (cloud), altfel din secret-manager `dosarjust/prd`. */
export function loadSubqKey(env = process.env, { run = execFileSync, exists = existsSync } = {}) {
  if (env.SUBQ_API_KEY?.trim()) return env.SUBQ_API_KEY.trim();
  const [cmd, args] = exists(SUBQ_TOKEN)
    ? ['sh', ['-c', SUBQ_REMOTE]]
    : ['ssh', [...sshArgs(), SUBQ_REMOTE]];
  let key;
  try {
    key = JSON.parse(run(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 })).SUBQ_API_KEY;
  } catch (err) {
    throw new Error(`nu pot citi SUBQ_API_KEY de pe server (cod ${err.status ?? 'necunoscut'}): setează-o în mediu sau verifică SSH`);
  }
  if (!key) throw new Error('SUBQ_API_KEY lipsește din secret-manager dosarjust/prd');
  return key;
}
