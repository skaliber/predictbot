// Rulează ÎN PAGINA unui meci FotMob (https://www.fotmob.com/matches/<slug>/<code>#<id>).
// Întoarce date brute: XI pe linii, absențe, formă, H2H și statistica meciului (doar perioada
// întreagă). Nu interpretează nimic.
// Atenție: ordinea echipelor din slug-ul FotMob NU e gazdă–oaspete; gazda/oaspetele vin din `general`.
//
// Două moduri, aceeași sursă (ca scores24-extract.js):
//   - ÎN PAGINĂ (page.evaluate / javascript_tool): citește __NEXT_DATA__ și întoarce rezultatul;
//   - ÎN NODE (fără `document`): întoarce parserul pur `P` — testat în tests/fotmobExtract.test.js.
(() => {
  const LINES = { 0: 'gk', 1: 'def', 2: 'mid', 3: 'att' };
  const r2 = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);
  const avg = (xs) => { const v = xs.filter(Number.isFinite); return v.length ? r2(v.reduce((s, x) => s + x, 0) / v.length) : null; };
  // Suma doar pe valori cunoscute; dacă niciuna nu e cunoscută → null, nu 0 (necunoscut ≠ zero).
  const sumKnown = (xs) => { const v = xs.filter(Number.isFinite); return v.length ? v.reduce((s, x) => s + x, 0) : null; };

  const P = {
    /**
     * Tipul echipei, normalizat. Valori FotMob văzute în __NEXT_DATA__ (content.lineup.lineupType):
     *   - 'lastStarting11' (source 'lastStartingLineups') = XI-ul din meciul trecut → 'last_xi'
     *     (Marseille–Celta, 10 dec 2026, cu ~13h înainte de start);
     *   - 'predicted' (source 'enetpulse') = echipa probabilă → 'predicted' (Sevilla–Elche, 10 dec 2026);
     *   - 'standard' (source 'enetpulse') = echipa oficială → 'confirmed' (Kolos–Polissya înainte de
     *     start, 9 dec 2026; Betis–Como după meci, 9 dec 2026);
     *   - 'simple' = tot echipa oficială, pe ligile fără poziții pe teren. NEVĂZUT în datele din
     *     dec 2026; preluat din documentația anterioară (lineupCheck.js) → 'confirmed'.
     * Orice altă valoare → 'unknown' (valoarea brută rămâne în `lineup_type_raw`).
     */
    lineupKind(lu) {
      const raw = lu?.lineupType ?? null;
      if (raw === 'lastStarting11' || lu?.source === 'lastStartingLineups') return 'last_xi';
      if (raw === 'predicted') return 'predicted';
      if (raw === 'standard' || raw === 'simple') return 'confirmed';
      return 'unknown';
    },

    /** O echipă din content.lineup. Necunoscutul rămâne null — niciodată 0 inventat. */
    team(t) {
      if (!t) return null;
      const starters = (t.starters ?? []).map((p) => ({
        name: p.name,
        line: LINES[p.usualPlayingPositionId] ?? null,
        // seasonRating / seasonGoals / seasonAssists nu mai apar în pagină (verificat 10 dec 2026:
        // înainte de meci jucătorii n-au deloc `performance`; după meci `performance.rating` e nota
        // DIN MECI, nu de sezon). Le citim dacă revin, altfel null.
        rating: p.performance?.seasonRating ?? null,
        goals: p.performance?.seasonGoals ?? null,
        assists: p.performance?.seasonAssists ?? null,
        market_value: p.marketValue ?? null,
      }));
      const byLine = {};
      for (const l of ['gk', 'def', 'mid', 'att']) {
        const ps = starters.filter((p) => p.line === l);
        byLine[l] = { n: ps.length, avg_rating: avg(ps.map((p) => p.rating)), goals: sumKnown(ps.map((p) => p.goals)), assists: sumKnown(ps.map((p) => p.assists)) };
      }
      return {
        name: t.name,
        formation: t.formation ?? null,
        coach: t.coach?.name ?? null,
        avg_rating: avg(starters.map((p) => p.rating)),
        by_line: byLine,
        starters,
        average_age: t.averageStarterAge ?? null,
        starters_market_value: t.totalStarterMarketValue ?? null,
        unavailable: (t.unavailable ?? []).map((p) => ({
          name: p.name,
          type: p.unavailability?.type ?? null,            // injury | suspension | international | …
          expected_return: p.unavailability?.expectedReturn ?? null,
          market_value: p.marketValue ?? null,
        })),
      };
    },

    /** Avertismente de format: câmpuri care lipsesc pe toți titularii (pagina s-a schimbat). */
    lineupWarnings(home, away) {
      const st = [...(home?.starters ?? []), ...(away?.starters ?? [])];
      if (!st.length) return [];
      const w = [];
      if (st.every((p) => p.rating === null)) w.push(`rating de sezon lipsă la toți cei ${st.length} titulari (performance.seasonRating nu există în pagină)`);
      if (st.every((p) => p.goals === null)) w.push('golurile/pasele de sezon lipsesc la toți titularii (performance.seasonGoals nu există în pagină)');
      return w;
    },

    // Cheile statisticilor din Periods.All, verificate pe Betis–Como (9 dec 2026, CL):
    // corners [6,5], yellow_cards [4,3]. Câmpurile lipsă rămân null.
    STAT_KEYS: {
      corners: 'corners',
      yellow_cards: 'yellow_cards',
      red_cards: 'red_cards',
      total_shots: 'total_shots',
      shots_on_target: 'ShotsOnTarget',
      fouls: 'fouls',
      offsides: 'Offsides',
      possession: 'BallPossesion',
      expected_goals: 'expected_goals',
    },

    /**
     * Statistica meciului, DOAR din perioada întreagă:
     *   props.pageProps.content.stats.Periods.All.stats[] = grupuri { title, key, stats: [{ title, key, stats: [gazdă, oaspete] }] }
     * (structură confirmată live pe Betis–Como, 10 dec 2026; mai există FirstHalf / SecondHalf, pe
     * care NU le citim niciodată — pe 9 dec un bloc parțial a fost raportat drept total).
     * Fără 'All' sau fără cheile cunoscute → { stats: null, format_warning }. Nu cade pe text.
     * E sursă de comparație: reglarea pariurilor se face doar pe PredictCamp /matches/{slug}/stats.
     */
    matchStats(pp) {
      const periods = pp?.content?.stats?.Periods;
      if (!periods || typeof periods !== 'object') {
        return { stats: null, format_warning: 'content.stats.Periods lipsește (meci nejucat sau pagina s-a schimbat)' };
      }
      const all = Object.prototype.hasOwnProperty.call(periods, 'All') ? periods.All : null;
      if (!all || !Array.isArray(all.stats)) {
        return { stats: null, format_warning: `perioada 'All' lipsește; perioade găsite: ${Object.keys(periods).join(', ') || '(niciuna)'}` };
      }
      // Prima apariție a fiecărei chei (aceeași valoare apare și în „Top stats", și în grupul ei).
      const byKey = new Map();
      for (const g of all.stats) {
        for (const s of (Array.isArray(g?.stats) ? g.stats : [])) {
          if (!s?.key || byKey.has(s.key) || !Array.isArray(s.stats) || s.stats.length !== 2) continue;
          if (s.type === 'title') continue; // rândul-titlu al grupului: [null, null]
          byKey.set(s.key, s);
        }
      }
      const val = (s, i) => {
        const raw = s.rawStats?.[i]?.value;
        if (Number.isFinite(raw)) return raw;
        const n = Number(String(s.stats[i] ?? '').replace(/\s*\(.*$/, ''));
        return s.stats[i] === null || s.stats[i] === '' || !Number.isFinite(n) ? null : n;
      };
      const out = { period: 'All' };
      for (const [name, key] of Object.entries(P.STAT_KEYS)) {
        const s = byKey.get(key);
        const pair = s ? [val(s, 0), val(s, 1)] : null;
        out[name] = pair && pair.every(Number.isFinite) ? pair : null;
      }
      if (!out.corners && !out.yellow_cards) {
        return { stats: null, format_warning: `perioada 'All' există, dar fără cheile 'corners' / 'yellow_cards' (chei găsite: ${[...byKey.keys()].slice(0, 15).join(', ') || '(niciuna)'})` };
      }
      return { stats: out, format_warning: null };
    },

    /** Tot rezultatul, din pageProps. Pur — nu atinge DOM-ul. */
    extract(pp, href = '') {
      const g = pp?.general ?? {}, c = pp?.content ?? {}, lu = c.lineup ?? {};
      const form = (c.matchFacts?.teamForm ?? []).map((xs) => (xs ?? []).map((m) => m.resultString).join(''));
      const box = c.matchFacts?.infoBox ?? {};
      const home = P.team(lu.homeTeam), away = P.team(lu.awayTeam);
      const warnings = P.lineupWarnings(home, away);
      const ms = g.finished || g.started ? P.matchStats(pp) : { stats: null, format_warning: null };
      if (ms.format_warning && g.finished) warnings.push(`statistici: ${ms.format_warning}`);
      return {
        ok: true,
        url: String(href).split('#')[0],
        match_id: g.matchId ?? null,
        league: g.leagueName ?? null,
        // leagueId e id-ul de sezon (943229); parentLeagueId e liga (73 = Europa League)
        league_id: g.parentLeagueId ?? g.leagueId ?? null,
        round: g.leagueRoundName ?? null,
        kickoff_utc: box['Match Date']?.utcTime ?? null,
        date_confirmed: box['Match Date']?.isDateCorrect ?? null,
        started: !!g.started, finished: !!g.finished,
        stadium: box.Stadium?.name ?? null,
        // 'last_xi' | 'predicted' | 'confirmed' | 'unknown' — vezi lineupKind pentru maparea valorilor FotMob
        lineup_type: P.lineupKind(lu),
        lineup_type_raw: lu.lineupType ?? null,
        home: home ?? { name: g.homeTeam?.name ?? null },
        away: away ?? { name: g.awayTeam?.name ?? null },
        // FotMob: cel mai vechi primul (invers față de PredictCamp, newest_first).
        form_last5: { home: form[0] ?? null, away: form[1] ?? null },
        form_order: 'oldest_first',
        h2h: c.h2h?.summary ? { home_wins: c.h2h.summary[0], draws: c.h2h.summary[1], away_wins: c.h2h.summary[2], matches: c.h2h.matches?.length ?? null } : null,
        // Doar perioada întreagă; null înainte de start sau când structura nu e recunoscută.
        match_stats: ms.stats,
        format_warning: warnings.length ? warnings.join('; ') : null,
      };
    },
  };

  if (typeof document === 'undefined') return P;

  const nd = document.getElementById('__NEXT_DATA__');
  if (!nd) return { ok: false, reason: 'no __NEXT_DATA__ (page not loaded or layout changed)' };
  return P.extract(JSON.parse(nd.textContent)?.props?.pageProps ?? {}, location.href);
})();
