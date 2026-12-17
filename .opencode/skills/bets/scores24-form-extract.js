// Extractor pentru ultimele meciuri ale echipelor de pe o pagină de meci scores24.live
// (…/en/soccer/m-DD-MM-YYYY-<gazdă>-<oaspete>). Sursa de rezervă pentru granular-stats
// când PredictCamp nu are date pe ligă / echipă (src/bot/granularFallback.js).
//
// Două moduri, aceeași sursă (ca scores24-extract.js):
//   - ÎN PAGINĂ (`await page.evaluate(src)`): citește starea paginii și cere încă 5 meciuri
//     pe echipă prin aceeași cerere ca butonul „Show more" (`/rapi/.../team-matches`).
//     Întoarce `{ ok, url, match_slug, home, away, home_matches, away_matches, warnings }`.
//   - ÎN NODE (fără `document`): întoarce parserul pur `P`, testat în tests/scores24Form.test.js.
//
// Capcane văzute pe pagina reală (10 dec 2026, Córdoba – Castellón):
//   - starea din pagină e camelCase (`resultScores`, `team1Value`), răspunsul `/rapi` e
//     snake_case (`result_scores`, `team1_value`): normalizăm ambele;
//   - ordinea HT/FT în `resultScores` și ordinea statisticilor variază: se citesc după `type`;
//   - starea conține și meciuri ale altor echipe (forma din clasament) și meciuri nejucate:
//     păstrăm doar meciurile terminate în care joacă echipa;
//   - data din slug NU e data meciului (`06-12-2026-cordoba-cf-las-palmas` s-a jucat pe 7 dec);
//   - pe text, cele trei perechi de cifre sunt colțuri | faulturi | galbene — nu șuturi;
//   - `FT` = 90 de minute, prelungirile sunt în `OT` (status 110 „AET");
//   - blocul `statistic` greșește uneori (comparat cu FotMob pe 50 de meciuri: colțuri
//     45/50, galbene 43/50); unde contrazice lista `cards[]`, îl ignorăm.
(() => {
  const P = {
    /** Valoarea unei chei în camelCase sau snake_case. */
    pick(o, camel) {
      if (!o || typeof o !== 'object') return undefined;
      if (o[camel] !== undefined) return o[camel];
      // resultScores → result_scores, team1Value → team1_value (cifra rămâne lipită)
      return o[camel.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)];
    },

    /** „4:1" → [4, 1]; „-:-" sau gol → null. */
    parseScore(s) {
      const m = /^\s*(\d+)\s*:\s*(\d+)\s*$/.exec(String(s ?? ''));
      return m ? [Number(m[1]), Number(m[2])] : null;
    },

    num(v) {
      if (v === null || v === undefined || v === '' || v === '-') return null;
      const n = Number(String(v).replace(',', '.'));
      return Number.isFinite(n) ? n : null;
    },

    /** Un meci brut (stare sau /rapi) → formă normalizată, sau null dacă nu e un meci. */
    normEvent(raw) {
      const teams = P.pick(raw, 'teams');
      const scores = P.pick(raw, 'resultScores');
      const slug = P.pick(raw, 'slug');
      if (!slug || !Array.isArray(teams) || teams.length !== 2 || !Array.isArray(scores)) return null;
      const byType = {};
      for (const s of scores) if (s?.type) byType[String(s.type).toUpperCase()] = P.parseScore(s.value);
      const stats = {};
      for (const it of P.pick(P.pick(raw, 'statistic'), 'items') ?? []) {
        const t = it?.type;
        if (!t) continue;
        const a = P.num(P.pick(it, 'team1Value')), b = P.num(P.pick(it, 'team2Value'));
        if (a !== null && b !== null) stats[t] = [a, b];
      }
      const status = P.pick(raw, 'status');
      // 100 = Ended, 110 = AET (după prelungiri), 120 = după penalty-uri
      const finished = P.pick(raw, 'isFinished') === true || ['100', '110', '120'].includes(String(status?.code));
      const tour = P.pick(raw, 'uniqueTournament');
      // Prelungiri: pe scores24 `FT` e scorul după 90 de minute, iar cel după
      // prelungiri e separat, în `OT` (status 110 „AET"). Verificat pe
      // Mirandés–Leganés: FT 4:4, OT 5:4, la fel ca FotMob. Deci golurile din FT
      // rămân valabile; statisticile (colțuri, galbene) pot acoperi 120 de minute.
      const extra = Object.keys(byType).some((k) => /^(ET|AET|OT|PEN|AP|PSO)$/.test(k))
        || ['110', '120'].includes(String(status?.code)) || /^(AET|AP|PEN|AFTER PEN.*)$/i.test(String(status?.name ?? '').trim());
      // Bloc de statistici gol: 0 galbene în `statistic`, dar ≥ 2 în lista
      // `cards[]` a aceluiași meci (Eibar–Almería: 0-0, iar colțurile 1-0, față
      // de 3-3 și 5-3 la FotMob). Atunci nu ne bazăm pe bloc deloc.
      // NU comparăm altfel cu lista: ea numără de regulă mai mult decât
      // statistica chiar când statistica e exactă (Almería–Sporting: 2-3 = FotMob,
      // lista 6), deci „listă > statistică" ar arunca date corecte.
      const cardList = P.pick(raw, 'cards');
      const listedYellow = Array.isArray(cardList) ? cardList.filter((c) => /^yellow$/i.test(String(c?.color ?? ''))).length : 0;
      const statYellow = stats.yellow_cards ? stats.yellow_cards[0] + stats.yellow_cards[1] : null;
      const statsSuspect = statYellow === 0 && listedYellow >= 2;
      return {
        slug: String(slug),
        date: P.pick(raw, 'matchDate') ?? null,
        home_slug: teams[0]?.slug ?? null,
        away_slug: teams[1]?.slug ?? null,
        home: teams[0]?.name ?? null,
        away: teams[1]?.name ?? null,
        finished,
        // `resultScore` e scorul final, cu prelungiri: doar fără prelungiri ține loc de FT.
        ft: byType.FT ?? (extra ? null : P.parseScore(P.pick(raw, 'resultScore'))),
        ht: byType.HT ?? null,
        extra_time: extra,
        corners: statsSuspect ? null : stats.corner_kicks ?? null,
        yellow: statsSuspect ? null : stats.yellow_cards ?? null,
        stats_suspect: statsSuspect,
        xg: stats.xg ?? null,
        tournament: tour?.slug ?? P.pick(raw, 'leagueSlug') ?? null,
      };
    },

    /**
     * Două copii ale aceluiași meci (starea paginii + /rapi): păstrăm datele cele
     * mai complete, dar un bloc de statistici suspect rămâne suspect — altfel o
     * copie fără `cards[]` ar aduce înapoi colțurile / galbenele greșite.
     */
    merge(a, b) {
      if (!a) return b;
      if (!b) return a;
      const suspect = Boolean(a.stats_suspect || b.stats_suspect);
      // Câmp cu câmp: o copie poate avea doar colțurile, cealaltă doar galbenele.
      const base = { ...a };
      for (const [k, v] of Object.entries(b)) if (base[k] == null && v != null) base[k] = v;
      return suspect ? { ...base, corners: null, yellow: null, stats_suspect: true } : base;
    },

    /** Toate meciurile dintr-un arbore oarecare (stare React Query, URQL, răspuns /rapi). */
    collect(root) {
      const out = new Map();
      const seen = new Set();
      const walk = (o, depth) => {
        if (!o || typeof o !== 'object' || depth > 40 || seen.has(o)) return;
        seen.add(o);
        const e = P.normEvent(o);
        if (e) out.set(e.slug, P.merge(out.get(e.slug), e));
        for (const v of Object.values(o)) walk(v, depth + 1);
      };
      walk(root, 0);
      return [...out.values()];
    },

    /** „…/m-13-12-2026-cordoba-cf-castellon#odds" → „13-12-2026-cordoba-cf-castellon". */
    matchSlugFromUrl(url) {
      const m = /\/m-([^/?#]+)/.exec(String(url ?? ''));
      return m ? m[1] : null;
    },

    /**
     * Ultimele `n` meciuri terminate ale echipei `teamSlug`, cele mai noi primele,
     * fără meciul analizat și fără dubluri.
     */
    teamMatches(events, teamSlug, { n = 10, exclude = null } = {}) {
      return events
        .filter((e) => e.finished && e.ft && e.slug !== exclude && (e.home_slug === teamSlug || e.away_slug === teamSlug))
        .sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')))
        .slice(0, n);
    },
  };

  if (typeof document === 'undefined') return P;

  // ── În pagină ──────────────────────────────────────────────────────────────
  return (async () => {
    const warnings = [];
    const url = location.href;
    const matchSlug = P.matchSlugFromUrl(url);
    const roots = [];
    if (window.__REACT_QUERY_STATE__) roots.push(window.__REACT_QUERY_STATE__);
    for (const v of Object.values(window.URQL_DATA ?? {})) {
      try { roots.push(typeof v?.data === 'string' ? JSON.parse(v.data) : v?.data ?? v); } catch { /* ignore */ }
    }
    let events = roots.flatMap((r) => P.collect(r));
    const target = events.find((e) => e.slug === matchSlug);
    if (!target) return { ok: false, url, match_slug: matchSlug, error: 'meciul paginii nu e în starea paginii', warnings };

    // Aceeași cerere ca butonul „Show more", direct cu 10 meciuri pe echipă.
    for (const side of ['home', 'away']) {
      const q = `teamType=${side}&first=10&lang=en&sort=desc&status=finished&withStatistics=true`;
      try {
        const r = await fetch(`/rapi/matches/soccer/${matchSlug}/team-matches?${q}`, { credentials: 'same-origin' });
        if (r.ok) events = events.concat(P.collect(await r.json()));
        else warnings.push(`team-matches ${side}: HTTP ${r.status} — rămân doar meciurile din pagină`);
      } catch (e) {
        warnings.push(`team-matches ${side}: ${e.message} — rămân doar meciurile din pagină`);
      }
    }
    // dubluri între stare și /rapi: o singură intrare pe slug, cea cu statistici
    const bySlug = new Map();
    for (const e of events) bySlug.set(e.slug, P.merge(bySlug.get(e.slug), e));
    events = [...bySlug.values()];
    const home = P.teamMatches(events, target.home_slug, { exclude: matchSlug });
    const away = P.teamMatches(events, target.away_slug, { exclude: matchSlug });
    if (home.length < 10) warnings.push(`gazda: doar ${home.length} meciuri terminate`);
    if (away.length < 10) warnings.push(`oaspetele: doar ${away.length} meciuri terminate`);
    return {
      ok: home.length > 0 && away.length > 0,
      source: 'scores24',
      url,
      match_slug: matchSlug,
      kickoff_utc: target.date,
      home: { slug: target.home_slug, name: target.home },
      away: { slug: target.away_slug, name: target.away },
      home_matches: home,
      away_matches: away,
      warnings,
    };
  })();
})();
