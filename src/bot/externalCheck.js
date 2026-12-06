/**
 * Verificare externă (scores24.live) pentru pick-urile din /bets.
 *
 * Principiu: sursa externă NU înlocuiește pick-ul nostru și nu reordonează
 * după părerea ei. E doar o greutate în plus la cântărirea riscului:
 *   - argumente pro/contra pentru selecția NOASTRĂ,
 *   - absențe de lot pe care motorul nu le vede,
 *   - mișcarea cotei între sursa noastră și cea de pe pagină.
 * Efectele posibile sunt doar prudente: un flag `downgrade`, o miză redusă,
 * coborârea unui pick sub cele necontestate. Niciodată „promovare" — valoarea
 * predictivă a scores24 nu e încă măsurată pe istoricul nostru.
 *
 * Datele vin dintr-un JSON scris de agent după navigare (vezi SKILL.md).
 */
import { flag } from './screening.js';
import { devigProportional } from '../betting/odds.js';
import { slipProbability } from './sieve.js';
import { weighFiveDollar } from './fiveDollarCheck.js';
import { weighPlayerElo } from './playerEloCheck.js';

/** Prag de mișcare a pieței (pp, de-vigat) împotriva pick-ului ca să conteze. */
import { VERIFY, favourite, verifyList, decideAll, decisionSummary } from './decisions.js';

export const MARKET_MOVE_PP = 5;
/** Câte absențe confirmate pe partea pick-ului declanșează prudența, chiar fără „key". */
export const ABSENCE_COUNT = 3;
/** De la câte schimbări în primul 11 (față de echipa obișnuită) rotația e „masivă". */
export const ROTATION_CHANGES = 5;

/**
 * Rotația anunțată, pe echipe. Agentul o scrie din știri sau din echipa de start:
 * `rotation: [{ team: 'home'|'away', level: 'heavy'|'partial', changes, source }]`.
 * „Masivă" = `level: 'heavy'` sau cel puțin ROTATION_CHANGES schimbări.
 */
export function rotationOf(ext, team) {
  const r = (ext?.rotation ?? []).find((x) => x && x.team === team);
  if (!r) return null;
  const heavy = r.level === 'heavy' || (Number.isFinite(r.changes) && r.changes >= ROTATION_CHANGES);
  return { ...r, heavy };
}

const GRID = 9; // scoruri 0..8 — suficient ca să decidă incluziunea/disjuncția seturilor

const norm = (s) => String(s ?? '')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[–—]/g, '-').replace(/(\d),(\d)/g, '$1.$2')
  .replace(/\s+/g, ' ').trim();

const STOP = new Set(['fc', 'cf', 'ac', 'sc', 'afc', 'club', 'calcio', 'city', 'united', 'real', 'the', 'de', 'and']);
const tokens = (name) => norm(name).split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !STOP.has(t));

/** Ce echipă e numită în text: 'home' | 'away' | null. Dacă apar ambele, câștigă prima. */
export function whichTeam(text, names) {
  const t = norm(text);
  let best = null;
  for (const side of ['home', 'away']) {
    for (const n of names[side] ?? []) {
      for (const tok of tokens(n)) {
        const i = t.search(new RegExp(`\\b${tok}\\b`));
        if (i >= 0 && (!best || i < best.i)) best = { side, i };
      }
    }
  }
  return best?.side ?? null;
}

const S = (side) => (side === 'home' ? '1' : '2');

/** Secțiuni scores24 care sunt hedging, nu opinia lor principală: nu declanșează EXTERNAL_CONTRADICTS. */
export const HEDGE_KINDS = new Set(['alternative', 'player_prop']);

/**
 * Transformă textul unui pick extern în vocabularul nostru de selecții.
 * Întoarce null pentru piețe pe care nu le comparăm (cornere, cartonașe…).
 */
export function parseExternalPick(raw, names = {}, { side: forcedSide } = {}) {
  const t = norm(raw);
  if (!t || /corner|card|yellow|booking|foul|shot|offside|throw/.test(t)) return null;
  // Piețele pe repriză nu se compară cu un pick pe tot meciul
  if (/\b(first|second|1st|2nd) half\b|half[- ]?time|\bht\b/.test(t)) return null;
  const side = forcedSide ?? whichTeam(t, names);
  const line = (() => { const m = t.match(/\(?\s*([+-]?\d+(?:\.\d+)?)\s*\)?/g); return m ? Number(m.at(-1).replace(/[()\s]/g, '')) : null; })();

  if (/both teams to score|btts/.test(t)) return /\bno\b/.test(t) ? 'BTTS No' : 'BTTS Yes';
  if (/will not score|not to score|fail to score/.test(t) && side) return `${S(side)} Under 0.5`;
  if (/\bto score\b|will score/.test(t) && side && !/total/.test(t)) return `${S(side)} Over 0.5`;
  if (/no draw|double chance.*12|\b12\b/.test(t)) return '12';
  if (/will not lose|or draw|double chance|draw no lose/.test(t) && side) return side === 'home' ? '1X' : 'X2';
  if (/handicap/.test(t) && side && line !== null) return line === 0 ? `DNB ${S(side)}` : `AH ${S(side)} ${line > 0 ? '+' : ''}${line}`;
  if (/draw no bet|\bdnb\b/.test(t) && side) return `DNB ${S(side)}`;
  if (/total|over|under|goals/.test(t) && /over|under/.test(t) && line !== null) {
    const dir = /over/.test(t) ? 'Over' : 'Under';
    return side ? `${S(side)} ${dir} ${line}` : `${dir} ${line}`;
  }
  if (/^draw$|\bdraw\b/.test(t)) return 'X';
  if (/win|victory|winner/.test(t) && side) return S(side);
  return null;
}

/** Selecție → predicat pe scorul final (h, a). Pentru linii întregi, „void" contează ca nepierdut. */
export function outcomeSet(sel) {
  if (!sel) return null;
  const s = String(sel).trim();
  const fixed = {
    '1': (h, a) => h > a, X: (h, a) => h === a, '2': (h, a) => h < a,
    '1X': (h, a) => h >= a, X2: (h, a) => h <= a, '12': (h, a) => h !== a,
    'DNB 1': (h, a) => h >= a, 'DNB 2': (h, a) => h <= a,
    'BTTS Yes': (h, a) => h > 0 && a > 0, 'BTTS No': (h, a) => h === 0 || a === 0,
  };
  if (fixed[s]) return fixed[s];
  let m = s.match(/^(Over|Under) (\d+(?:\.\d+)?)$/);
  if (m) { const L = +m[2]; return m[1] === 'Over' ? (h, a) => h + a > L : (h, a) => h + a < L; }
  m = s.match(/^([12]) (Over|Under) (\d+(?:\.\d+)?)$/);
  if (m) {
    const L = +m[3]; const g = m[1] === '1' ? (h) => h : (h, a) => a;
    return m[2] === 'Over' ? (h, a) => g(h, a) > L : (h, a) => g(h, a) < L;
  }
  m = s.match(/^AH ([12]) ([+-]?\d+(?:\.\d+)?)$/);
  if (m) {
    const L = +m[2]; const diff = m[1] === '1' ? (h, a) => h - a : (h, a) => a - h;
    return Number.isInteger(L) ? (h, a) => diff(h, a) + L >= 0 : (h, a) => diff(h, a) + L > 0;
  }
  return null;
}

/**
 * Relația dintre pick-ul nostru și cel extern, pe mulțimea scorurilor:
 *   agrees        — aceeași mulțime sau ei merg mai agresiv în direcția noastră
 *   agrees_weaker — ei aleg o variantă mai sigură a aceleiași idei (ex. 1X vs 1)
 *   contradicts   — niciun scor nu le face pe ambele să iasă
 *   orthogonal    — piețe diferite, compatibile
 */
export function relation(ours, theirs) {
  const A = outcomeSet(ours), B = outcomeSet(theirs);
  if (!A || !B) return 'unknown';
  let both = 0, onlyA = 0, onlyB = 0;
  for (let h = 0; h < GRID; h++) for (let a = 0; a < GRID; a++) {
    const x = A(h, a), y = B(h, a);
    if (x && y) both++; else if (x) onlyA++; else if (y) onlyB++;
  }
  if (!both) return 'contradicts';
  if (!onlyB) return 'agrees';
  if (!onlyA) return 'agrees_weaker';
  return 'orthogonal';
}

/** Partea pe care o „ține" o selecție (pentru absențe): 'home' | 'away' | null. */
export function sideOf(sel) {
  const s = String(sel ?? '');
  if (/^(1|1X|DNB 1|AH 1 .*)$/.test(s)) return 'home';
  if (/^(2|X2|DNB 2|AH 2 .*)$/.test(s)) return 'away';
  return null;
}

/* ---------- FotMob (a third source: lineups, formations, absences) ---------- */

/** FotMob types that mean "does not play". */
const FOTMOB_OUT = /injur|suspen|red card|international|ill|personal/i;

/**
 * Brings the FotMob block into OUR home/away orientation. The agent sets `swapped: true`
 * when FotMob's home team is our away team (the order in the FotMob slug is not home–away).
 */
export function orientFotmob(fm) {
  if (!fm?.swapped) return fm;
  return { ...fm, swapped: false, home: fm.away, away: fm.home,
    form_last5: fm.form_last5 ? { home: fm.form_last5.away, away: fm.form_last5.home } : fm.form_last5 };
}

/**
 * FotMob's unavailable players → `absences[]` in the same vocabulary as scores24.
 * `key` = market value at least the team's average starter value (FotMob lists no minutes for
 * absent players, so value is the only objective importance proxy on the page).
 */
export function fotmobAbsences(fm) {
  const out = [];
  for (const team of ['home', 'away']) {
    const t = fm?.[team];
    if (!t?.unavailable?.length) continue;
    const avgStarter = Number.isFinite(t.starters_market_value) ? t.starters_market_value / 11 : null;
    for (const p of t.unavailable) {
      const doubtful = /doubt|question|50/i.test(String(p.expected_return ?? '')) || /doubt/i.test(String(p.type ?? ''));
      const status = doubtful ? 'doubtful' : FOTMOB_OUT.test(String(p.type ?? '')) ? 'out' : 'doubtful';
      const key = avgStarter !== null && Number.isFinite(p.market_value) && p.market_value >= avgStarter;
      out.push({ team, player: p.name, status, key, source: 'fotmob', reason: p.type ?? null });
    }
  }
  return out;
}

const lastName = (s) => norm(s).split(' ').filter(Boolean).pop() ?? '';

/** Joins the absences from two sources; the same player (team + last name) appears once, keeping the strictest form. */
export function mergeAbsences(a = [], b = []) {
  const rank = { out: 2, doubtful: 1, returned: 0 };
  const byKey = new Map();
  for (const x of [...a, ...b]) {
    if (!x?.player) continue;
    const k = `${x.team}|${lastName(x.player)}`;
    const prev = byKey.get(k);
    if (!prev) { byKey.set(k, { ...x }); continue; }
    if ((rank[x.status] ?? 0) > (rank[prev.status] ?? 0)) prev.status = x.status;
    prev.key = prev.key || !!x.key;
    prev.source = [...new Set(String(`${prev.source ?? 'scores24'},${x.source ?? 'scores24'}`).split(','))].join(',');
  }
  return [...byKey.values()];
}

/**
 * Lineup-strength note: the attack of the pick's side against the defence of the opponent
 * (FotMob season ratings). Information only — not validated on our history, it moves no tier.
 */
export function fotmobLineupNote(fm, side) {
  const h = fm?.home, a = fm?.away;
  if (!h?.formation && !a?.formation) return null;
  const kind = { lastStarting11: 'ultimul 11 de start (nu e o predicție)', predicted: 'echipă probabilă', confirmed: 'echipă confirmată' }[fm.lineup_type] ?? (fm.lineup_type || 'necunoscut');
  const r = (x) => (Number.isFinite(x) ? x.toFixed(2) : '–');
  const desc = (t) => `${t.name ?? '?'} ${t.formation ?? '?'} (rating ${r(t.avg_rating)}; atac ${r(t.by_line?.att?.avg_rating)}, ` +
    `${t.by_line?.att?.goals ?? 0} goluri; apărare ${r(t.by_line?.def?.avg_rating)})`;
  let message = `FotMob — ${kind}: ${desc(h ?? {})} vs ${desc(a ?? {})}.`;
  const meta = { lineup_type: fm.lineup_type ?? null, home: h?.by_line ?? null, away: a?.by_line ?? null };
  if (side) {
    const mine = side === 'home' ? h : a, opp = side === 'home' ? a : h;
    const att = mine?.by_line?.att?.avg_rating, def = opp?.by_line?.def?.avg_rating;
    if (Number.isFinite(att) && Number.isFinite(def)) {
      meta.attack_vs_defence = Math.round((att - def) * 100) / 100;
      message += ` Atacul părții noastre vs apărarea adversă: ${r(att)} vs ${r(def)}.`;
    }
  }
  if (fm.lineup_type === 'lastStarting11') message += ' Reverifică aproape de start, când apare echipa probabilă/confirmată.';
  return { message, meta };
}

/* ---------- Forebet (its own 1X2 model, predicted score, average goals) ---------- */

/** Same orientation rule as FotMob: `swapped: true` when Forebet's home team is our away team. */
export function orientForebet(fb) {
  if (!fb?.swapped) return fb;
  const p = fb.probs_1x2, o = fb.odds_1x2;
  const flip = { '1': '2', '2': '1', X: 'X' };
  const sc = String(fb.predicted_score ?? '').match(/(\d+)\s*-\s*(\d+)/);
  return { ...fb, swapped: false,
    probs_1x2: Array.isArray(p) ? [p[2], p[1], p[0]] : p,
    odds_1x2: Array.isArray(o) ? [o[2], o[1], o[0]] : o,
    pick: flip[fb.pick] ?? fb.pick,
    predicted_score: sc ? `${sc[2]} - ${sc[1]}` : fb.predicted_score };
}

/**
 * Forebet next to our pick: agreement or contradiction of its 1X2 pick, its predicted score.
 * Always `note` — Forebet is not measured on our history, so it moves no tier and no stake.
 */
export function weighForebet(ours, fb, out) {
  const pr = Array.isArray(fb.probs_1x2) ? ` (${fb.probs_1x2.join('/')} %)` : '';
  if (fb.pick && ['1', 'X', '2'].includes(fb.pick)) {
    const rel = relation(ours, fb.pick);
    if (rel === 'contradicts') {
      out.contra.push(`Forebet alege „${fb.pick}"${pr} — incompatibil cu „${ours}"`);
      out.flags.push(flag('FOREBET_DISAGREES', 'note',
        `Modelul Forebet alege „${fb.pick}"${pr}, incompatibil cu „${ours}". Informativ: Forebet nu e validat pe istoricul nostru.`));
    } else if (rel === 'agrees' || rel === 'agrees_weaker') out.pro.push(`Forebet alege „${fb.pick}"${pr} — aceeași direcție`);
  }
  const sc = String(fb.predicted_score ?? '').match(/(\d+)\s*-\s*(\d+)/);
  const set = outcomeSet(ours);
  if (sc && set) {
    const [h, a] = [Number(sc[1]), Number(sc[2])];
    (set(h, a) ? out.pro : out.contra).push(`scorul prezis de Forebet (${h}:${a}) ${set(h, a) ? 'face pick-ul câștigător' : 'pierde pick-ul'}`);
  }
}

const IDX = { '1': 0, X: 1, '2': 2 };
const pct = (x) => `${(x * 100).toFixed(0)}%`;

/**
 * Cântărește pick-ul nostru față de pagina externă a meciului.
 * @param {string} ours            selecția noastră ('1', 'Over 2.5', …) — nu se schimbă niciodată
 * @param {object|null} ext        intrarea din JSON-ul scores24 pentru meci
 * @param {object} ctx             { home, away, marketOdds: [o1,ox,o2] | null }
 */
export function weighPick(ours, ext, { home, away, marketOdds = null, modelProb = null } = {}) {
  const fm = ext?.fotmob?.ok ? orientFotmob(ext.fotmob) : null;
  const fb = ext?.forebet?.found ? orientForebet(ext.forebet) : null;
  // 5DollarFootballAPI (Bet365): intră doar pe lista scurtă, deci poate lipsi și când scores24 există
  const fd = ext?.fivedollar ?? null;
  // PlayerElo: tot doar pe lista scurtă (500 de cereri pe lună)
  const pe = ext?.playerelo ?? null;
  const out = { selection: ours, found: !!ext?.found || !!fm || !!fb || !!fd?.found || !!pe?.found, verdict: 'negăsit', pro: [], contra: [], flags: [], relations: [] };
  if (!ext?.found) {
    // `tried` = the pages the agent opened in Chrome; without them "not found" cannot be checked
    const tried = Array.isArray(ext?.tried) ? ext.tried.filter(Boolean) : [];
    out.flags.push(flag('EXTERNAL_NOT_FOUND', 'note',
      tried.length
        ? `Meciul n-a fost găsit pe scores24 (căutat în: ${tried.join(', ')}) — fără a doua opinie.`
        : 'Meciul n-a fost găsit pe scores24 și nu e notat unde s-a căutat — fără a doua opinie; verifică manual.',
      { tried }));
    // FotMob may still have the match: continue only with its part
    if (!fm && !fb && !fd && !pe) return out;
  }
  // The page was opened but has no "Latest news": different from "not found" and from "no absences"
  if (ext.found && ext.news_found === false) {
    out.flags.push(flag('EXTERNAL_NO_NEWS', 'note',
      'Pagina scores24 a meciului nu are secțiunea „Latest news" — lotul nu e verificat din sursa asta.'));
  }
  const names = { home: [home, ext.teams?.home].filter(Boolean), away: [away, ext.teams?.away].filter(Boolean) };
  const theirs = [
    ...(ext.editor_pick?.raw ? [{ source: 'editor', raw: ext.editor_pick.raw, odds: ext.editor_pick.odds, side: ext.editor_pick.side }] : []),
    ...(ext.picks ?? []).map((p) => ({ source: p.section ?? 'pick', kind: p.kind, raw: p.raw, odds: p.odds, side: p.side })),
  ];
  for (const p of theirs) {
    const sel = parseExternalPick(p.raw, names, { side: p.side });
    if (!sel) continue;
    const rel = relation(ours, sel);
    // „If the Match Takes a Different Turn" / pariu pe jucător = hedging-ul lor, nu opinia principală
    const hedge = HEDGE_KINDS.has(p.kind);
    out.relations.push({ ...p, selection: sel, relation: rel, ...(hedge ? { hedge: true } : {}) });
    const label = `scores24 (${p.source}): „${p.raw}"${p.odds ? ` @ ${p.odds}` : ''}`;
    if (rel === 'agrees') out.pro.push(`${label} — aceeași direcție`);
    else if (rel === 'agrees_weaker') out.pro.push(`${label} — aceeași direcție, dar aleg varianta mai sigură`);
    else if (rel === 'contradicts') out.contra.push(`${label} — incompatibil cu „${ours}"${hedge ? ' (doar varianta lor de rezervă)' : ''}`);
  }

  const contradicted = out.relations.filter((r) => r.relation === 'contradicts' && !r.hedge);
  if (contradicted.length) {
    out.flags.push(flag('EXTERNAL_CONTRADICTS', 'downgrade',
      `scores24 recomandă ${contradicted.map((r) => `„${r.raw}"`).join(', ')} — incompatibil cu pick-ul nostru „${ours}". ` +
      'Pick-ul rămâne al nostru, dar nu mai e SAFE; citește argumentele lor înainte de a-l pune pe bilet.',
      { theirs: contradicted.map((r) => r.selection) }));
  }

  const score = ext.editor_pick?.predicted_score;
  const ourSet = outcomeSet(ours);
  if (Array.isArray(score) && ourSet) {
    const [h, a] = score;
    if (ourSet(h, a)) out.pro.push(`scorul prezis de ei (${h}:${a}) face pick-ul nostru câștigător`);
    else {
      out.contra.push(`scorul prezis de ei (${h}:${a}) pierde pick-ul nostru`);
      if (!contradicted.length) {
        out.flags.push(flag('EXTERNAL_SCORE_DISAGREES', 'note',
          `Scorul prezis de scores24 (${h}:${a}) nu e compatibil cu „${ours}". Semnal slab — un singur scor exact.`));
      }
    }
  }

  // Absențe: le extrage agentul din „Latest news". Contează doar cele confirmate.
  // + FotMob's unavailable players (deterministic, see fotmobAbsences); duplicates by name are dropped.
  const abs = mergeAbsences(
    (ext.absences ?? []).filter((x) => x && (x.team === 'home' || x.team === 'away')),
    fm ? fotmobAbsences(fm) : [],
  );
  const side = sideOf(ours);
  const out_ = (t) => abs.filter((x) => x.team === t && x.status === 'out');
  const fmt = (xs) => xs.map((x) => `${x.player}${x.key ? ' (cheie)' : ''}`).join(', ');
  if (side) {
    const opp = side === 'home' ? 'away' : 'home';
    const mine = out_(side), theirsOut = out_(opp);
    if (mine.some((x) => x.key) || mine.length >= ABSENCE_COUNT) {
      out.flags.push(flag('EXTERNAL_KEY_ABSENCE', 'downgrade',
        `Absențe pe partea pick-ului: ${fmt(mine)}. Motorul nu vede lotul — verifică dacă sunt titulari.`, { absences: mine }));
      out.contra.push(`absențe pe partea noastră: ${fmt(mine)}`);
    } else if (mine.length) out.contra.push(`absențe minore pe partea noastră: ${fmt(mine)}`);
    if (theirsOut.length) out.pro.push(`absențe la adversar: ${fmt(theirsOut)}`);
  } else {
    const all = abs.filter((x) => x.status === 'out');
    if (all.some((x) => x.key)) {
      out.flags.push(flag('EXTERNAL_ABSENCES', 'note',
        `Absențe cheie raportate: ${fmt(all.filter((x) => x.key))} — pe o piață de goluri, verifică dacă sunt atacanți/fundași.`));
    }
  }
  // Rotație: o echipă care joacă cu rezervele nu se pariază pe 1X2 (cazul Como–Cremonese, 2 dec 2026:
  // 11 schimbări, cotă 1.23, pierdut). E singura regulă externă care scoate pick-ul, nu doar îl coboară.
  if (side) {
    const rot = rotationOf(ext, side);
    const what = rot && `${Number.isFinite(rot.changes) ? `${rot.changes} schimbări` : 'rotație'} în primul 11${rot.source ? ` (${rot.source})` : ''}`;
    if (rot?.heavy && ours in IDX) {
      out.flags.push(flag('EXTERNAL_ROTATION', 'exclude',
        `Echipa pe care mizează „${ours}" joacă cu rezervele: ${what}. Regulă: fără 1X2 pe o echipă rotită masiv.`, { rotation: rot }));
      out.contra.push(`rotație masivă pe partea noastră: ${what}`);
    } else if (rot) {
      out.flags.push(flag('EXTERNAL_ROTATION_NOTE', 'note', `Rotație pe partea pick-ului: ${what}.`, { rotation: rot }));
      out.contra.push(`rotație pe partea noastră: ${what}`);
    }
    const oppRot = rotationOf(ext, side === 'home' ? 'away' : 'home');
    if (oppRot) out.pro.push(`rotație la adversar${Number.isFinite(oppRot.changes) ? ` (${oppRot.changes} schimbări)` : ''}`);
  }

  const doubtful = abs.filter((x) => x.status === 'doubtful');
  if (doubtful.length) out.flags.push(flag('EXTERNAL_DOUBTFUL', 'note', `Incerți: ${fmt(doubtful)}.`));

  // Mișcarea pieței: cotele din pagină vs cotele noastre, ambele de-vigate.
  if (ours in IDX && Array.isArray(marketOdds) && Array.isArray(ext.odds_1x2) && ext.odds_1x2.every((o) => o > 1)) {
    const k = IDX[ours];
    const before = devigProportional(marketOdds)[k], now = devigProportional(ext.odds_1x2)[k];
    const movePp = (now - before) * 100;
    out.market_move_pp = Math.round(movePp * 10) / 10;
    if (movePp <= -MARKET_MOVE_PP) {
      out.flags.push(flag('EXTERNAL_MARKET_MOVED', 'downgrade',
        `Cota pe „${ours}" s-a mutat împotriva noastră: ${pct(before)} → ${pct(now)} (de-vigat). ` +
        'De obicei înseamnă știri de lot deja prețuite.', { before, now }));
      out.contra.push(`piața a coborât șansa de la ${pct(before)} la ${pct(now)}`);
    } else if (movePp >= MARKET_MOVE_PP) out.pro.push(`piața a urcat șansa de la ${pct(before)} la ${pct(now)}`);
  }

  if (out.relations.some((r) => r.relation === 'agrees' || r.relation === 'agrees_weaker') && !contradicted.length) {
    out.flags.push(flag('EXTERNAL_AGREES', 'note',
      'scores24 merge în aceeași direcție. Informativ — acordul lor nu e validat pe istoric, nu crește tier-ul.'));
  }

  if (fm) {
    const note = fotmobLineupNote(fm, sideOf(ours));
    if (note) out.flags.push(flag('FOTMOB_LINEUP', 'note', note.message, note.meta));
  }
  if (fb) weighForebet(ours, fb, out);
  if (fd) {
    const w = weighFiveDollar(ours, fd, { modelProb });
    out.flags.push(...w.flags); out.pro.push(...w.pro); out.contra.push(...w.contra);
    out.bet365 = { market_prob: w.market_prob, opening_prob: w.opening_prob, drift_pp: w.drift_pp };
  }
  if (pe) {
    const w = weighPlayerElo(ours, pe);
    out.flags.push(...w.flags); out.pro.push(...w.pro); out.contra.push(...w.contra);
    out.playerelo = { prob: w.prob, lineup_based: !!pe.lineup?.lineup_based };
  }

  const ed = ext.editor_pick?.expert;
  if (ed && ed.won + ed.lost > 0) out.expert = { ...ed, hit_rate: ed.won / (ed.won + ed.lost) };

  const hasDown = out.flags.some((f) => f.severity === 'downgrade');
  const hasExclude = out.flags.some((f) => f.severity === 'exclude');
  out.verdict = hasExclude ? 'exclus' : hasDown ? 'prudență' : out.pro.length && !out.contra.length ? 'susținut' : out.contra.length ? 'mixt' : 'neutru';
  return out;
}

const cautious = (w) => w?.flags?.some((f) => f.severity === 'downgrade');
const excluded = (w) => !!w?.flags?.some((f) => f.severity === 'exclude');

/**
 * Sita, recântărită. Pick-urile NU se schimbă și ordinea pieței se păstrează
 * în interiorul fiecărui grup — doar pick-urile cu prudență coboară sub cele
 * necontestate. Lista originală rămâne în raport, alături.
 */
export function balanceSieve(play, weighed, { top = 4 } = {}) {
  const out = play.filter((p) => excluded(weighed[p.slug]));
  const kept = play.filter((p) => !excluded(weighed[p.slug]));
  const clean = kept.filter((p) => !cautious(weighed[p.slug]));
  const flagged = kept.filter((p) => cautious(weighed[p.slug]));
  const ordered = [...clean, ...flagged].slice(0, top);
  const withSieve = ordered.map((p) => ({ ...p, sieve: { prob: p.prob } }));
  return {
    play: ordered.map((p) => ({ slug: p.slug, pick: p.pick, prob: p.prob, caution: cautious(weighed[p.slug]) })),
    moved_down: flagged.map((p) => p.slug),
    excluded: out.map((p) => p.slug),
    slip2: withSieve.length >= 2 ? slipProbability(withSieve, 2) : null,
    slip3: withSieve.length >= 3 ? slipProbability(withSieve, 3) : null,
  };
}

/**
 * Miza pe bilet, recântărită: legurile rămân aceleași; un bilet cu un leg
 * „prudență" primește jumătate din miză, ca riscul să nu fie concentrat acolo.
 */
export function stakePlan(slips, weighed, { min = 25 } = {}) {
  return slips.map((s) => {
    const key = (l) => `${l.slug ?? l.match?.slug}|${l.pick?.selection}`;
    const name = (l) => `${l.match.home}–${l.match.away} (${l.pick.selection})`;
    const dead = s.legs.filter((l) => excluded(weighed[key(l)]));
    const risky = s.legs.filter((l) => !excluded(weighed[key(l)]) && cautious(weighed[key(l)]));
    // un leg exclus scoate biletul: nu se joacă așa cum e
    const stake = dead.length ? 0 : risky.length ? Math.max(min, Math.round(s.stake_ron / 2)) : s.stake_ron;
    return {
      id: s.id, stake_ron: s.stake_ron, suggested_stake_ron: stake,
      reasons: [...dead, ...risky].map(name),
      ...(dead.length ? { do_not_play: true, excluded_legs: dead.map(name) } : {}),
    };
  });
}

/** Rulează cântărirea pe tot raportul /bets. */
export function crossCheck(report, external, { top = 4 } = {}) {
  const matches = external?.matches ?? {};
  const bySlug = new Map([...(report.candidates ?? []), ...(report.sieve?.play ?? [])].map((c) => [c.slug, c]));
  const weighed = {}; // cheie: slug (pick-ul sitei) și slug|selecție (legurile biletelor)
  const ctxOf = (slug) => {
    const c = bySlug.get(slug);
    return { home: c?.match?.home, away: c?.match?.away, marketOdds: c?.market_odds ?? null };
  };
  for (const p of report.sieve?.play ?? []) weighed[p.slug] = weighPick(p.pick, matches[p.slug], ctxOf(p.slug));
  for (const s of report.slips ?? []) for (const l of s.legs) {
    const slug = l.slug ?? l.match?.slug;
    const modelProb = Number.isFinite(l.pick?.prob_pct) ? l.pick.prob_pct / 100 : null;
    weighed[`${slug}|${l.pick?.selection}`] = weighPick(l.pick?.selection, matches[slug], { ...ctxOf(slug), modelProb });
  }
  return {
    source: external?.source ?? 'scores24',
    fetched_at: external?.fetched_at ?? null,
    weighed,
    sieve_original: report.sieve?.play?.map((p) => ({ slug: p.slug, pick: p.pick, prob: p.prob })) ?? [],
    sieve_balanced: balanceSieve(report.sieve?.play ?? [], weighed, { top }),
    stakes: stakePlan(report.slips ?? [], weighed),
    ...verification(report, matches, weighed, ctxOf),
  };
}

/**
 * Verificarea completă: fiecare meci din `verify_list` (favorit ≥ 60% sau pick pe
 * goluri ≥ 65%, vezi decisions.js) trebuie să aibă intrare în fișierul extern.
 * Cele fără intrare apar în `unverified` — agentul nu răspunde până nu le verifică.
 * Pe cele verificate le cântărim pe selecția care le-ar pune pe bilet.
 */
function verification(report, matches, weighed, ctxOf) {
  const all = [...(report.candidates ?? []), ...(report.excluded ?? [])];
  const list = report.verify_list ?? verifyList(report.candidates ?? []);
  const verified = new Map();
  const unverified = [];
  for (const slug of list) {
    if (!matches[slug]) { unverified.push(slug); continue; }
    const c = all.find((x) => x.slug === slug);
    const fav = c ? favourite(c) : null;
    const sel = fav && fav.prob >= VERIFY.favMin ? fav.side : (c?.pick?.selection ?? fav?.side);
    verified.set(slug, weighed[slug] ?? weighPick(sel, matches[slug], ctxOf(slug)));
  }
  // Și meciurile din fișier care nu erau pe listă (verificate în plus) contează ca verificate.
  for (const slug of Object.keys(matches)) {
    if (verified.has(slug)) continue;
    const c = all.find((x) => x.slug === slug);
    if (!c) continue;
    verified.set(slug, weighed[slug] ?? weighPick(c.pick?.selection ?? favourite(c)?.side, matches[slug], ctxOf(slug)));
  }
  const decisions = decideAll(report, { verified });
  return { verify_list: list, unverified, verified: Object.fromEntries(verified), decisions, decision_summary: decisionSummary(decisions) };
}

export default { parseExternalPick, outcomeSet, relation, weighPick, balanceSieve, stakePlan, crossCheck };
