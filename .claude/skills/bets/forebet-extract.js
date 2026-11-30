// Runs IN THE PAGE of a Forebet list (today / tomorrow / league:
// https://www.forebet.com/en/football-tips-and-predictions-for-today etc.).
// Forebet has no agent mode (checked 2026-11-30: no llms.txt, /.well-known/*, WebMCP or tool forms),
// so the data is read straight from the DOM — no clicks, so the ads do not get in the way.
// First it removes ads and overlays from the page (visual only: Chrome cannot block their requests
// the way Playwright's route() can), then it returns the rows. Interprets nothing.
await (async () => {
  // 0) The list loads in pieces: the first view has ~40 rows, the rest come via the "More" button
  //    (onclick ltodrows(...), an AJAX call — not a link, so no ad opens). On 2026-11-30: 44 → 107 rows.
  for (let i = 0, prev = -1; i < 10; i++) {
    const n = document.querySelectorAll('.rcnt').length;
    const more = document.querySelector('span[onclick^="ltodrows"]');
    if (!more || n === prev) break;
    prev = n;
    more.click();
    await new Promise((r) => setTimeout(r, 2000));
  }

  // 1) Clean the view: ad iframes, AdSense slots, fixed overlays that cover the content
  let removed = 0;
  const kill = (el) => { el.remove(); removed++; };
  document.querySelectorAll('iframe, ins.adsbygoogle, [id^="google_ads"], [id*="div-gpt-ad"], [class*="adsbygoogle"]').forEach(kill);
  for (const el of document.querySelectorAll('body *')) {
    const s = getComputedStyle(el);
    if ((s.position === 'fixed' || s.position === 'sticky') && Number(s.zIndex) >= 1000 && !el.closest('.rcnt')) kill(el);
  }
  document.documentElement.style.overflow = 'auto';
  document.body.style.overflow = 'auto';

  // 2) The match rows
  const t = (root, sel) => root.querySelector(sel)?.innerText?.trim() || null;
  const num = (s) => (s == null || s === '' || s === '-' ? null : Number(String(s).replace(',', '.')));
  const rows = [...document.querySelectorAll('.rcnt')].map((r) => {
    const probs = [...r.querySelectorAll('.fprc > span')].map((s) => num(s.innerText));
    const odds = [...r.querySelectorAll('.prmod .haodd > span')].map((s) => num(s.innerText)).filter(Number.isFinite);
    const date = t(r, '.date_bah'); // "30/11/2026 5:00" — Forebet shows the time in the browser's time zone
    const href = r.querySelector('a[href*="/matches/"]')?.getAttribute('href')?.split('?')[0] ?? null;
    return {
      league: t(r, '.shortTag'),
      home: t(r, '.homeTeam'),
      away: t(r, '.awayTeam'),
      date_local: date,
      probs_1x2: probs.length === 3 ? probs : null,        // percent, Forebet's own model
      pick: t(r, '.forepr'),                               // '1' | 'X' | '2'
      predicted_score: t(r, '.ex_sc.tabonly'),             // "2 - 1"
      avg_goals: num(t(r, '.avg_sc.tabonly')),
      odds_1x2: odds.length >= 3 ? odds.slice(0, 3) : null,
      live_minute: t(r, '.l_min'),
      live_score: t(r, '.l_scr'),
      // rows loaded via "More" already carry absolute links
      url: href ? new URL(href, location.origin).href : null,
    };
  }).filter((x) => x.home && x.away);

  return { ok: rows.length > 0, url: location.href.split('?')[0], ads_removed: removed, n: rows.length, rows };
})();
