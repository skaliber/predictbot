/**
 * Sursele reale ale tabelului boților (spec 011), într-un singur loc pentru `matchDetail.js` și `bots.js`:
 * fișierele crawler-ului, apoi calculul pe loc (același cod ca crawler-ul, fără salvare).
 */
import { predictMatchForBots } from '../index.js';
import { readCrawlerPredictions } from '../lib/crawlerStore.js';
import { BOT_IDS, collectBots } from './botTable.js';

export function readStored(matches) {
  const times = matches.map((m) => Date.parse(m.kickoff)).filter(Number.isFinite);
  if (!times.length) return [];
  return readCrawlerPredictions({ slugs: matches.map((m) => m.slug), from: new Date(Math.min(...times)).toISOString(), to: new Date(Math.max(...times)).toISOString() });
}

/** `predictMatchForBots` nu aruncă pe un bot căzut: îl întoarce cu `error`. `quiet`: alegerea și valoarea nu ajung în ieșirea pasului. */
export const compute = (slug) => predictMatchForBots(slug, { personalityIds: BOT_IDS, persist: false, quiet: true });

/** Meciurile fără eroare dintr-o fișă. */
export const detailMatches = (detail) => Object.entries(detail?.matches ?? {}).filter(([, d]) => !d.error)
  .map(([slug, d]) => ({ slug, kickoff: d.match?.kickoff ?? null }));

export const collectFromDetail = (detail) => collectBots({ matches: detailMatches(detail), readStored, compute });
