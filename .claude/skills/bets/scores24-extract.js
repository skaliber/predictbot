// Extractor pentru o pagină de meci scores24.live (…/en/soccer/m-DD-MM-YYYY-<gazdă>-<oaspete>-prediction).
//
// Două moduri, aceeași sursă:
//   - ÎN PAGINĂ (javascript_tool / page.evaluate): citește DOM-ul și întoarce datele meciului.
//   - ÎN NODE (fără `document`): întoarce parserul pur — testat în tests/scores24Extract.test.js.
// Toată logica de parsare e în `P` și lucrează doar pe text; DOM-ul doar adună textul și titlurile.
// Știrile rămân text — agentul le transformă în `absences[]` (vezi SKILL.md, Pasul 3).
(() => {
  const ODD = '([+-]?\\d+(?:[.,]\\d+)?)';
  // O bucată de propoziție: fără punct final, dar cu zecimale („Over 1.5 in the First Half")
  const SENT = '((?:[^.\\n]|\\.(?=\\d)){3,160}?)';

  const P = {
    /** Cotă americană → zecimală: −139 → 1 + 100/139, +269 → 1 + 269/100. */
    americanToDecimal(x) {
      const v = Number(x);
      if (!Number.isFinite(v) || v === 0) return null;
      return Math.round((v < 0 ? 1 + 100 / -v : 1 + v / 100) * 100) / 100;
    },

    /**
     * O cotă din pagină, oricare format: „1.52", „1,52", „6" (zecimal) sau „-139", „+269" (american).
     * Americanul se recunoaște după semn sau după |x| ≥ 100 (nicio cotă zecimală reală nu e 100).
     */
    parseOdd(s) {
      if (s === null || s === undefined) return null;
      const t = String(s).trim().replace(',', '.');
      if (!/^[+-]?\d+(?:\.\d+)?$/.test(t)) return null;
      const v = Number(t);
      if (/^[+-]/.test(t) || Math.abs(v) >= 100) return P.americanToDecimal(v);
      return v > 1 ? v : null;
    },

    /** Cotele 1X2 din header: „1\n1.97\nX\n3.25\n2\n4.3" sau „1 | -139 | X | +269 | 2 | +369". */
    parseHeaderOdds(text) {
      const sep = '[\\s|]+';
      const m = String(text).match(new RegExp(`(?:^|\\n)1${sep}${ODD}${sep}X${sep}${ODD}${sep}2${sep}${ODD}(?=\\s|$)`));
      if (!m) return null;
      const o = [m[1], m[2], m[3]].map(P.parseOdd);
      return o.every((x) => x > 1) ? o : null;
    },

    /** Data meciului din header („30.11.26\n22:00") → „2026-11-30". Data din URL NU e data meciului. */
    parseHeaderDate(text) {
      const m = String(text).match(/(?:^|\n)(\d{2})\.(\d{2})\.(\d{2})\n(\d{2}:\d{2})(?=\n)/);
      return m ? { date: `20${m[3]}-${m[2]}-${m[1]}`, time: m[4] } : null;
    },

    /** Tipul secțiunii: contează la cântărire (o „alternativă" nu e opinia lor principală). */
    sectionKind(title) {
      const t = String(title);
      // Apostroful poate fi tipografic: „⭐️ Editor’s Prediction" (dec 2026)
      // „⭐ Editors' Prediction" (apostroful după s), „📌 Editorial Prediction"
      if (/Editor['’]?s['’]? (Pick|Prediction)|Editorial (Pick|Prediction)/i.test(t)) return 'editor';
      // „If the match doesn't go to plan" / „… goes off script" / „… Takes a Different Turn"
      if (/Different Turn|Alternative|go to plan|off script/i.test(t)) return 'alternative';
      // Titlurile noi au emoji și altă formulare (dec 2026): „🎯 Safe bet", „😱 Risky bet", „🚀 Player stats bet"
      if (/High[- ]Risk|Risky bet/i.test(t)) return 'high_risk';
      if (/Player (Prop|stats)|Bet on player/i.test(t)) return 'player_prop';
      if (/Safer? Bet/i.test(t)) return 'safer';
      return 'main';
    },

    /**
     * Pick-ul dintr-o secțiune. Formate văzute pe 2026-11-30:
     *   „We're backing Both Teams to Score - Yes at 1.52*"
     *   „The bet is Espanyol to win on corners, at odds of 1.58*"
     *   „Prediction - Total Goals - Under 2.5, odds 1.52*"
     *   „👉Prediction: Craiova Total goals Over (1,5) (odds: 1.78)"
     *   „👉Prediction: Craiova Handicap (+2,5)"            (fără cotă)
     *   „… Under 2.5 is priced @1.97"
     */
    parsePick(body) {
      const b = String(body ?? '').replace(/ /g, ' ');
      const KEY = /^.*\b(?:backing|we back|go with|bet on|recommend|pick is|opt for|bet is|choice is|(?:we|i|and)\s+choose|option is|option for the (?:match|game) is|pick for the (?:match|game) is|suggest(?:\s+considering)?|bet for the match is)\s+(?:to\s+(?:back|go with)\s+)?/i;
      const clean = (s) => s.trim()
        // doar ce urmează după ULTIMUL cuvânt-cheie și după ultima propoziție încheiată
        // („vulnerable at the back recently, … Our pick is X" → „X")
        .replace(KEY, '')
        .replace(/^.*[.!?]\s+(?=[A-Z])/, '')
        // argumentul dinaintea concluziei: „However, 15 of … under 3.5 goals, so Total Goals - Over 2.5"
        .replace(/^.*[,;]\s*(?:and\s+)?(?:so|therefore|hence|thus|which is why|that['’]s why)\s+(?=[A-Z0-9])/, '')
        .replace(/^(?:for those willing to take a risk|for the brave|alternatively)\s*[-–:,]\s*/i, '')
        .replace(/^(?:Bet|Pick|Prediction)\s*:\s*/i, '')
        .replace(/^(?:is|that)\s+/i, '')
        .replace(/[\s,;:–-]+$/, '').trim();
      const tries = [
        // „Prediction - X, odds 1.52*" / „👉Prediction: X (odds: 1.78)"
        new RegExp(`Prediction\\s*[-–:]\\s*([^\\n]+?),?\\s*\\(?odds:?\\s*${ODD}\\)?\\*?`, 'i'),
        // „backing X at 1.52*", „The bet is X, at odds of 1.58*"
        new RegExp(`\\b(?:backing|we back|go with|bet on|recommend|pick is|opt for|bet is|choice is|(?:we|i|and)\\s+choose|option is|bet for the match is)\\s+(?:to\\s+(?:back|go with)\\s+)?([^\\n]+?),?\\s+at\\s+(?:odds\\s+of\\s+)?${ODD}\\*`, 'i'),
        // „X is priced @1.97" / „X @ 1.97"
        new RegExp(`${SENT}\\s+(?:is\\s+)?priced\\s+(?:at\\s+)?@?\\s*${ODD}`, 'i'),
        new RegExp(`${SENT}\\s*@\\s*${ODD}`, 'i'),
        // fallback: o propoziție care se termină în „at 1.85*" (ex. „… take a risk - X at odds of 4.50*")
        new RegExp(`${SENT},?\\s+at\\s+(?:odds\\s+of\\s+)?${ODD}\\*`, 'i'),
      ];
      for (const re of tries) {
        const m = b.match(re);
        if (m) {
          const raw = clean(m[1]);
          // „We’re backing this bet at 1.67*": piața e într-o propoziție de dinainte, nu se ghicește
          // … dar un tipar de mai jos („Total over 2.5 @ 1.67") poate încă găsi piața.
          if (/^(?:this|that|the) (?:bet|option|pick)$/i.test(raw)) continue;
          if (raw) return { raw, odds: P.parseOdd(m[2]) };
        }
      }
      // „👉Prediction: Craiova Handicap (+2,5)" — fără cotă
      const nm = b.match(/👉\s*Prediction:\s*([^\n]+)/i);
      if (nm) return { raw: clean(nm[1].replace(/\(odds[^)]*\)/i, '')), odds: null };
      // fără cotă (dec 2026): „Bet: Total Yellow Cards - Over 3.5.", „The bet is Total Corners - Over 8.5.",
      // „Prediction - Total Yellow Cards - Under 5.5.", „… our pick is Total Yellow Cards - Over 2.5."
      const nc = b.match(/(?:\bBet\s*:|\bPrediction\s*[-–:]|\bbet is|\bpick is)\s*((?:[^.\n]|\.(?=\d))+)\./i);
      if (nc) {
        const raw = clean(nc[1]);
        if (raw && !/^(?:this|that|the) (?:bet|option|pick)$/i.test(raw)) return { raw, odds: null };
      }
      return null;
    },

    /**
     * Pick-ul editorului scris în text, când pagina n-are blocul „\nODDS\n" (format văzut pe
     * 2026-12-09). Variante:
     *   „Correct score prediction: 2:2. Editor's prediction: Both Teams to Score - Yes."
     *   „The editor's main prediction is Southampton Team Total Goals - Over 1.5. The predicted score is 2:0."
     *   „The main prediction is Total Goals - Under 2.5. Correct score prediction: 1:1."
     *   „The bet is Total Goals - Under 3.5. Predicted score: 1:1."
     * Se ia ULTIMA apariție (concluzia textului). Propoziția se termină la un punct care nu e zecimală.
     */
    parseEditorText(text) {
      const re = /(?:Editor['’]?s\s+(?:main\s+)?prediction\s*(?::|is)|(?:main|editor['’]?s)\s+(?:prediction|pick|bet)\s+is|editorial\s+(?:pick|prediction)\s+is|\b(?:The|Our)\s+(?:main\s+)?(?:bet|pick)\s+is)\s*:?\s*((?:[^.\n]|\.(?=\d))+)/gi;
      let last = null;
      for (const m of String(text ?? '').matchAll(re)) last = m;
      if (!last) return null;
      let raw = last[1].trim();
      // cota, dacă e în aceeași propoziție: „… at odds of 1.85*" / „(odds: 1.78)"
      const om = raw.match(new RegExp(`,?\\s*(?:\\(?odds:?\\s*|at\\s+(?:odds\\s+of\\s+)?@?)${ODD}\\)?\\*?$`, 'i'));
      const odds = om ? P.parseOdd(om[1]) : null;
      if (om) raw = raw.slice(0, om.index).trim();
      return raw ? { raw, odds } : null;
    },

    /** Scorul prezis, în oricare formulare: „Predicted score: 1:3", „Correct score prediction: 2:2", „The predicted score is 2:0". */
    parseScore(text) {
      const m = String(text ?? '').match(/(?:Predicted score|Correct score prediction|predicted score is)\s*:?\s*(?:is\s+)?(\d+)\s*[:\-–]\s*(\d+)/i);
      return m ? [Number(m[1]), Number(m[2])] : null;
    },

    /** Editor's Pick / Editor's Prediction / Editorial Prediction. */
    parseEditor(block) {
      if (!block) return null;
      const ed = `\n${block}`;
      // Formatul vechi: titlul pick-ului pe un rând, apoi „ODDS" și cota. Altfel, pick-ul din text.
      // Format nou (dec 2026): „PICK\nPLACE A BET\n-137" în loc de „PICK\nODDS\n1.72"
      const pm = ed.match(new RegExp(`\\n([^\\n]+)\\n(?:ODDS|PLACE A BET)\\n${ODD}(?=\\n|$)`));
      const tp = pm ? null : P.parseEditorText(ed.split(/\nPublished:/i)[0]);
      const sc = P.parseScore(ed);
      const st = ed.match(/\n(\d+)\n(\d+)\n(\d+)\n(\d+) predictions/);
      const author = ed.match(/Published:[^\n]*\n([^\n]+)\n([^\n]*expert[^\n]*)/i);
      const first = ed.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
      return {
        raw: pm ? pm[1].trim() : tp?.raw ?? null,
        odds: pm ? P.parseOdd(pm[2]) : tp?.odds ?? null,
        // 'odds_block' = rândul de deasupra „ODDS"; 'text' = propoziția editorului (format nou)
        raw_source: pm ? 'odds_block' : tp ? 'text' : null,
        predicted_score: sc,
        // Ordinea pe pagină: câștigate · returnate · pierdute · total
        expert: st ? { name: author?.[1]?.trim() ?? null, won: +st[1], void: +st[2], lost: +st[3], total: +st[4] } : null,
        summary: first.slice(0, 600),
      };
    },

    /** Împarte textul paginii pe titluri, în ordinea din document. `headings`: [{ tag, text }]. */
    splitSections(text, headings) {
      const t = `\n${text}\n`;
      const found = [];
      let from = 0;
      for (const h of headings) {
        const title = String(h.text ?? '').trim();
        if (!title) continue;
        const i = t.indexOf(`\n${title}\n`, from);
        if (i < 0) continue;
        found.push({ tag: h.tag, title, start: i, bodyStart: i + title.length + 2 });
        from = i + title.length + 1;
      }
      return found.map((s, k) => ({
        tag: s.tag, title: s.title,
        body: t.slice(s.bodyStart, k + 1 < found.length ? found[k + 1].start : undefined).trim(),
      }));
    },

    /** Pagina întreagă, din text + titluri. Pur — nu atinge DOM-ul. */
    parsePage({ text, headings = [], title = '', url = '', published_at = null }) {
      const txt = String(text ?? '').replace(/ /g, ' ').replace(/\n{2,}/g, '\n');
      const secs = P.splitSections(txt, headings);

      const picks = [];
      let editorBlock = null;
      for (const s of secs) {
        const kind = P.sectionKind(s.title);
        if (kind === 'editor') { editorBlock = s.body; continue; }
        if (/Lineups|Will this prediction|Other predictions|Head-to-Head|Latest news|Correct Score/i.test(s.title)) continue;
        if (kind === 'main' && !/Prediction$|Bet$|forecast|props|stats/i.test(s.title)) continue;
        const p = P.parsePick(s.body);
        if (p) picks.push({ section: s.title, kind, ...p });
      }

      // Știri: titlul „Latest news" urmat de câte un titlu per echipă (h3)
      const news = [];
      const ni = secs.findIndex((s) => /^Latest news$/i.test(s.title));
      if (ni >= 0) {
        for (let k = ni + 1; k < secs.length && secs[k].tag === 'H3'; k++) {
          if (secs[k].body) news.push({ team: secs[k].title, text: secs[k].body.slice(0, 2000) });
        }
        if (!news.length && secs[ni].body) news.push({ team: null, text: secs[ni].body.slice(0, 3000) });
      }

      const lin = secs.find((s) => /^Predicted Lineups$/i.test(s.title));
      const hd = P.parseHeaderDate(txt);
      const td = String(title).match(/(\d{2})\/(\d{2})\/(\d{4})/);
      const ud = String(url).match(/\/m-(\d{2})-(\d{2})-(\d{4})-/);
      return {
        url: String(url).split('?')[0],
        title,
        // Data reală a meciului: din header („30.11.26"), apoi din titlu. URL-ul are data publicării.
        match_date: hd?.date ?? (td ? `${td[3]}-${td[2]}-${td[1]}` : null),
        kickoff_local: hd?.time ?? null,
        url_date: ud ? `${ud[3]}-${ud[2]}-${ud[1]}` : null,
        // false = pagina există, dar n-are „Latest news" (paginile generate automat, ex. Liga I) — nu „negăsit"
        news_found: news.some((n) => n.text),
        published_at,
        odds_1x2: P.parseHeaderOdds(txt),
        editor_pick: P.parseEditor(editorBlock),
        picks,
        news,
        lineups: lin ? lin.body.slice(0, 800) : null,
      };
    },
  };

  if (typeof document === 'undefined') return P;

  const root = document.querySelector('main') || document.body;
  const ld = [...document.querySelectorAll('script[type="application/ld+json"]')]
    .map((s) => { try { return JSON.parse(s.textContent); } catch { return null; } })
    .find((j) => j?.['@type'] === 'NewsArticle');
  return P.parsePage({
    text: root.innerText,
    headings: [...root.querySelectorAll('h1, h2, h3')].map((h) => ({ tag: h.tagName, text: h.innerText.trim() })),
    title: document.title,
    url: location.href,
    published_at: ld?.datePublished ?? null,
  });
})();
