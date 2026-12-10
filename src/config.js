import 'dotenv/config';

/**
 * Cheia PredictCamp. Numele canonic e `PREDICT_KEY` (așa e setată în mediul
 * proiectului / sandbox-ul cloud); `PREDICTCAMP_API_KEY` rămâne acceptat pentru
 * `.env`-urile existente (VPS). Prima valoare nevidă câștigă.
 */
export function resolveApiKey(env = process.env, warn = (m) => process.stderr.write(`${m}\n`)) {
  const canon = env.PREDICT_KEY?.trim();
  const legacy = env.PREDICTCAMP_API_KEY?.trim();
  // Pe VPS cheia admin (cu market_odds) e în .env ca PREDICTCAMP_API_KEY; un
  // PREDICT_KEY moștenit din shell/PM2 ar înlocui-o pe tăcute. Avertizăm, fără valori.
  if (canon && legacy && canon !== legacy) {
    warn('config: PREDICT_KEY și PREDICTCAMP_API_KEY sunt setate cu valori diferite — se folosește PREDICT_KEY');
  }
  return canon || legacy || undefined;
}

const num = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));

export const config = {
  api: {
    baseUrl: (process.env.PREDICTCAMP_API_BASE_URL || 'https://predictcamp.ro/api/public/v1').replace(/\/$/, ''),
    fallbackBaseUrl: (process.env.PREDICTCAMP_FALLBACK_BASE_URL || 'https://predictcamp.ro/api').replace(/\/$/, ''),
    apiKey: resolveApiKey(),
    locale: process.env.PREDICTCAMP_LOCALE || 'ro',
    timeoutMs: num(process.env.API_TIMEOUT_MS, 15000),
    retries: num(process.env.API_RETRIES, 2),
    // API-ul permite 120 cereri/minut; ținem marjă sub limită.
    maxRequestsPerMinute: num(process.env.API_MAX_RPM, 100),
  },
  footballData: {
    token: process.env.FOOTBALL_DATA_TOKEN?.trim() || undefined,
    baseUrl: 'https://api.football-data.org/v4',
  },
  bot: {
    id: process.env.BOT_ID || 'ai-analyst',
    minEdgePct: num(process.env.MIN_EDGE_PCT, 3),
    minConfidence: num(process.env.MIN_CONFIDENCE, 52),
    kellyFraction: num(process.env.KELLY_FRACTION, 0.25),
    maxKellyStake: num(process.env.MAX_KELLY_STAKE, 0.05),
  },
  cron: {
    hoursAhead: num(process.env.HOURS_AHEAD, 48),
    hoursMin: num(process.env.HOURS_MIN, 2),
  },
  server: { port: num(process.env.PORT, 3081) },
  // Ponderi de blending pentru ensemble (se normalizează automat).
  ensembleWeights: {
    dixonColes: num(process.env.W_DIXON_COLES, 0.4),
    elo: num(process.env.W_ELO, 0.3),
    poisson: num(process.env.W_POISSON, 0.2),
    predictcamp: num(process.env.W_PREDICTCAMP, 0.1),
  },
};

export default config;
