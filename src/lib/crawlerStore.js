/**
 * Predicțiile salvate de crawler (spec 011, FR-001): doar citire. Pe server (sau cu `PREDICTBOT_DATA_DIR`) din disc,
 * altfel prin SSH: fișierele zilelor cerute, comprimate. În comanda de la distanță intră numai date `YYYY-MM-DD`, niciodată slug-uri.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { onServer, sshArgs } from './secrets.js';
import { DATA_DIR } from './store.js';

export const REMOTE_DIR = '/var/www/predictbot/data/predictions';
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString().slice(0, 10);

/** Zilele (UTC) de calcul care pot conține predicții: de la primul start − 3 zile până la min(azi, ultimul start). */
export function crawlerDays(from, to, now = new Date()) {
  const a = Date.parse(from);
  const b = Date.parse(to);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return [];
  const last = iso(Math.min(b, new Date(now).getTime()));
  const days = [];
  for (let t = a - 3 * DAY; iso(t) <= last; t += DAY) days.push(iso(t));
  return days.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
}

/** Liniile cu slug-urile cerute; cele corupte se sar. */
function rowsOf(text, wanted) {
  const out = [];
  for (const line of text.split('\n')) {
    // Filtru ieftin înainte de JSON.parse: `slug` e prima cheie a predicției.
    const m = /"slug":"([^"]*)"/.exec(line);
    if (!m || !wanted.has(m[1])) continue;
    try { const row = JSON.parse(line); if (wanted.has(row?.slug)) out.push(row); } catch { /* linie coruptă */ }
  }
  return out;
}

/** @returns {object[]} rândurile brute ale slug-urilor cerute; `from` / `to` = primul și ultimul start. */
export function readCrawlerPredictions({ slugs, from, to, run = execFileSync, exists = existsSync, now = new Date(), env = process.env, dir = DATA_DIR }) {
  const wanted = new Set(slugs);
  const days = crawlerDays(from, to, now);
  if (!wanted.size || !days.length) return [];
  if (env.PREDICTBOT_DATA_DIR || onServer(exists)) {
    if (!existsSync(dir)) throw new Error('directorul cu predicțiile crawler-ului nu există');
    return days.flatMap((d) => {
      const f = path.join(dir, `${d}.jsonl`);
      return existsSync(f) ? rowsOf(readFileSync(f, 'utf8'), wanted) : [];
    });
  }
  const remote = `cd ${REMOTE_DIR} || exit 3; for f in ${days.map((d) => `${d}.jsonl`).join(' ')}; do [ -f "$f" ] && cat "$f"; done | gzip -c`;
  let raw;
  try {
    raw = run('ssh', [...sshArgs(), remote], { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024, timeout: 120000 });
  } catch (err) {
    throw new Error(`nu pot citi predicțiile crawler-ului de pe server (cod ${err.status ?? err.code ?? 'necunoscut'})`);
  }
  return rowsOf(gunzipSync(raw).toString('utf8'), wanted);
}

export default { readCrawlerPredictions, crawlerDays, REMOTE_DIR };
