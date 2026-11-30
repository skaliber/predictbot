// Extractor pentru o pagină de meci scores24.live (…/en/soccer/m-DD-MM-YYYY-<gazdă>-<oaspete>-prediction).
// Se rulează ÎN PAGINĂ (javascript_tool / evaluate). Întoarce date brute; nu interpretează nimic.
// Știrile rămân text — agentul le transformă în `absences[]` (vezi SKILL.md, Pasul 3).
(() => {
  const root = document.querySelector('main') || document.body;
  const text = root.innerText.replace(/ /g, ' ').replace(/\n{2,}/g, '\n');
  const between = (a, bs) => {
    const i = text.indexOf(a);
    if (i < 0) return null;
    const rest = text.slice(i + a.length);
    const ends = bs.map((b) => rest.indexOf(b)).filter((j) => j > 0);
    return rest.slice(0, ends.length ? Math.min(...ends) : 3000).trim();
  };
  const num = (s) => Number(String(s).replace(',', '.'));

  // Cotele 1X2 din header: „1\n1.27\nX\n6\n2\n7.6"
  const o = text.match(/\n1\n(\d+(?:\.\d+)?)\nX\n(\d+(?:\.\d+)?)\n2\n(\d+(?:\.\d+)?)\n/);

  // Pick-urile din secțiunile „… Prediction": „We're backing <pick> at 1.52*"
  const picks = [];
  for (const h of root.querySelectorAll('h2, h3')) {
    const title = h.innerText.trim();
    if (!/Prediction$/i.test(title) || /Lineups/i.test(title)) continue;
    let body = '';
    for (let n = h.nextElementSibling; n && !/^H[23]$/.test(n.tagName); n = n.nextElementSibling) body += `${n.innerText}\n`;
    const m = body.match(/(?:backing|back|go with|bet on|recommend|pick is|opt for)\s+(.+?)\s+at\s+(\d+(?:[.,]\d+)?)\*/i)
      // fallback: ultima propoziție care se termină în „at 1.85*"
      ?? body.match(/([^.\n]{3,140}?)\s+at\s+(\d+(?:[.,]\d+)?)\*/i);
    if (m) picks.push({ section: title, raw: m[1].trim(), odds: num(m[2]) });
  }

  // Editor's Pick: piață cu majuscule + „ODDS\n1.67", scor prezis, bilanț expert
  const ed = between("Editor's Pick", ['Will this prediction come true?', 'Other predictions']);
  let editor = null;
  if (ed) {
    const pm = ed.match(/\n([^\n]+)\nODDS\n(\d+(?:[.,]\d+)?)/);
    const sc = ed.match(/Predicted score:\s*(\d+)\s*[:\-]\s*(\d+)/i);
    const st = ed.match(/\n(\d+)\n(\d+)\n(\d+)\n(\d+) predictions/);
    const author = ed.match(/Published:[^\n]*\n([^\n]+)\n([^\n]*expert[^\n]*)/i);
    editor = {
      raw: pm ? pm[1].trim() : null,
      odds: pm ? num(pm[2]) : null,
      predicted_score: sc ? [Number(sc[1]), Number(sc[2])] : null,
      // Ordinea pe pagină: câștigate · returnate · pierdute · total
      expert: st ? { name: author?.[1]?.trim() ?? null, won: +st[1], void: +st[2], lost: +st[3], total: +st[4] } : null,
      summary: ed.split('\n')[0].slice(0, 600),
    };
  }

  // Știri pe echipe: blocul „Latest news" are câte un h3 per echipă
  const news = [];
  const nh = [...root.querySelectorAll('h2, h3')].find((h) => /^Latest news$/i.test(h.innerText.trim()));
  if (nh) {
    const scope = nh.parentElement;
    for (const h of scope.querySelectorAll('h3')) {
      let body = '';
      for (let n = h.nextElementSibling; n && !/^H[23]$/.test(n.tagName); n = n.nextElementSibling) body += `${n.innerText}\n`;
      if (body.trim()) news.push({ team: h.innerText.trim(), text: body.trim().slice(0, 2000) });
    }
    // Pe multe pagini echipele nu sunt h3 separate — textul vine într-un singur bloc.
    if (!news.length) news.push({ team: null, text: between('Latest news', ['Predicted Lineups', 'Total Goals Prediction'])?.slice(0, 3000) ?? null });
  }

  const ld = [...document.querySelectorAll('script[type="application/ld+json"]')]
    .map((s) => { try { return JSON.parse(s.textContent); } catch { return null; } })
    .find((j) => j?.['@type'] === 'NewsArticle');

  return {
    url: location.href.split('?')[0],
    title: root.querySelector('h1')?.innerText.trim() ?? document.title,
    published_at: ld?.datePublished ?? null,
    odds_1x2: o ? [num(o[1]), num(o[2]), num(o[3])] : null,
    editor_pick: editor,
    picks,
    news,
    lineups: between('Predicted Lineups', ['Total Goals Prediction', 'Prediction\n'])?.slice(0, 800) ?? null,
  };
})();
