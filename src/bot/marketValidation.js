/**
 * Ce piețe au voie să ajungă la „valoare" în producție.
 *
 * Regula (skill-ul predictbot-edge): o piață NOUĂ intră la valoare doar cu
 * dovadă walk-forward pe cote de închidere: n ≥ 200, CLV > 0 și ROI > 0, toate
 * out-of-sample. Până atunci e `unvalidated_market`: se evaluează, se poate
 * propune ca leg sigur (≥ 80%, trece prin panel), dar ca valoare rămâne în
 * umbră (`value_unvalidated`) — se arată și se măsoară, nu se promovează.
 *
 * Starea de azi (10 dec 2026), din RESEARCH.md / BACKTEST.md:
 *  - 1X2, dublă șansă, Peste/Sub, BTTS: piețele motorului de până acum. Niciuna
 *    n-a trecut walk-forward-ul (1X2 sub piață; O/U 2.5: 0 PASS din 66 de
 *    slice-uri; dubla șansă −1.4%), dar sunt piețele existente ale fluxului
 *    /bets și rămân cum erau: selectorul nu le promovează mai mult decât
 *    motorul, iar valoarea lor cere oricum cotă reală, EV > 0 și panel.
 *  - Handicap asiatic: 0 PASS din 19 slice-uri → nevalidat.
 *  - DNB, totaluri pe echipă, cornere: nemăsurate (cornerele nu sunt nici în replay).
 *
 * O piață se promovează adăugând o intrare în `config/market-allowlist.json`
 * cu cifrele walk-forward (vezi `isPromoted`); fără fișier, nimic nou nu e promovat.
 */
import { readFileSync, existsSync } from 'node:fs';

export const PROMOTION = Object.freeze({ minN: 200, minClv: 0, minRoi: 0 });

export const MARKETS = Object.freeze({
  '1x2': { status: 'existing', evidence: 'piața motorului; sita e validată pe piață (top 4: 80.5%), modelul 1X2 e sub piață (RESEARCH.md)' },
  double_chance: { status: 'existing', evidence: 'ROI −1.4% pe 2.289 de pariuri ≥60% — mai puțin volatil, nu profitabil' },
  over_under: { status: 'existing', evidence: 'piața motorului; O/U 2.5: 0 PASS din 66 de slice-uri walk-forward' },
  btts: { status: 'existing', evidence: 'piața motorului; granular BTTS Da +5.6pp, BTTS Nu −2.6pp (BACKTEST.md)' },
  dnb: { status: 'unvalidated', evidence: 'nemăsurat' },
  asian_handicap: { status: 'unvalidated', evidence: 'walk-forward: 0 PASS din 19 slice-uri (RESEARCH.md)' },
  team_totals: { status: 'unvalidated', evidence: 'nemăsurat; granular pe echipă e frecvență brută' },
  corners: { status: 'unvalidated', evidence: 'nemăsurat (nu sunt în replay); modelul de cornere are parametri nevalidați' },
  cards: { status: 'unvalidated', evidence: 'nemăsurat' },
});

/** Familia de piață a unei selecții din vocabularul /bets. */
export function marketOf(selection) {
  const s = String(selection ?? '').trim();
  if (/^[1X2]$/.test(s)) return '1x2';
  if (/^(1X|X2|12)$/.test(s)) return 'double_chance';
  if (/^DNB [12]$/.test(s)) return 'dnb';
  if (/^AH [12] /.test(s)) return 'asian_handicap';
  if (/^Corners /i.test(s) || /^(Home|Away) Corners /i.test(s)) return 'corners';
  if (/^Cards /i.test(s)) return 'cards';
  if (/^(Home|Away|[12]) (Over|Under) /i.test(s)) return 'team_totals';
  if (/^(Over|Under) \d/i.test(s)) return 'over_under';
  if (/^BTTS /i.test(s)) return 'btts';
  return null;
}

/** O intrare de allowlist trece doar cu n ≥ 200, CLV > 0 și ROI > 0 (out-of-sample). */
export function isPromoted(entry) {
  return Boolean(entry && Number(entry.oos_n) >= PROMOTION.minN
    && Number(entry.oos_clv) > PROMOTION.minClv && Number(entry.oos_roi) > PROMOTION.minRoi);
}

/** Citește allowlist-ul (listă de intrări); lipsă sau stricat → listă goală. */
export function loadAllowlist(path = 'config/market-allowlist.json') {
  try {
    if (!existsSync(path)) return [];
    const x = JSON.parse(readFileSync(path, 'utf8'));
    return Array.isArray(x) ? x : [];
  } catch {
    return [];
  }
}

/**
 * Starea fișierului de allowlist: `missing: true` când nu există (FR-018: lipsa se spune în raport).
 * Pragul de promovare (n ≥ 200, CLV > 0, ROI > 0) e în `PROMOTION` / `isPromoted`. `loadAllowlist` rămâne neschimbată.
 */
export function allowlistStatus(path = 'config/market-allowlist.json') {
  const missing = !existsSync(path);
  return { entries: loadAllowlist(path), missing, path };
}

/**
 * Starea unei selecții: { market, status: 'existing'|'promoted'|'unvalidated'|'unknown', evidence }.
 * O piață nevalidată devine `promoted` doar cu o intrare care trece `isPromoted`
 * (pe piață; `league`, dacă e dat, trebuie să se potrivească).
 */
export function marketStatus(selection, { allowlist = [], league = null } = {}) {
  const market = marketOf(selection);
  const base = MARKETS[market];
  if (!base) return { market, status: 'unknown', evidence: 'piață necunoscută' };
  if (base.status === 'existing') return { market, ...base };
  const hit = allowlist.find((e) => e?.market === market && (!e.league || !league || e.league === league) && isPromoted(e));
  return hit ? { market, status: 'promoted', evidence: `walk-forward n=${hit.oos_n}, CLV ${hit.oos_clv}, ROI ${hit.oos_roi}` } : { market, ...base };
}

/** Poate ajunge la „valoare" în producție? */
export const valueAllowed = (st) => st?.status === 'existing' || st?.status === 'promoted';

export default { MARKETS, PROMOTION, marketOf, isPromoted, loadAllowlist, marketStatus, valueAllowed };
