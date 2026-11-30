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

/** Prag de mișcare a pieței (pp, de-vigat) împotriva pick-ului ca să conteze. */
export const MARKET_MOVE_PP = 5;
/** Câte absențe confirmate pe partea pick-ului declanșează prudența, chiar fără „key". */
export const ABSENCE_COUNT = 3;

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

/**
 * Transformă textul unui pick extern în vocabularul nostru de selecții.
 * Întoarce null pentru piețe pe care nu le comparăm (cornere, cartonașe…).
 */
export function parseExternalPick(raw, names = {}, { side: forcedSide } = {}) {
  const t = norm(raw);
  if (!t || /corner|card|yellow|booking|foul|shot|offside|throw/.test(t)) return null;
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

const IDX = { '1': 0, X: 1, '2': 2 };
const pct = (x) => `${(x * 100).toFixed(0)}%`;

/**
 * Cântărește pick-ul nostru față de pagina externă a meciului.
 * @param {string} ours            selecția noastră ('1', 'Over 2.5', …) — nu se schimbă niciodată
 * @param {object|null} ext        intrarea din JSON-ul scores24 pentru meci
 * @param {object} ctx             { home, away, marketOdds: [o1,ox,o2] | null }
 */
export function weighPick(ours, ext, { home, away, marketOdds = null } = {}) {
  const out = { selection: ours, found: !!ext?.found, verdict: 'negăsit', pro: [], contra: [], flags: [], relations: [] };
  if (!ext?.found) {
    out.flags.push(flag('EXTERNAL_NOT_FOUND', 'note', 'Meciul n-a fost găsit pe scores24 — fără a doua opinie.'));
    return out;
  }
  const names = { home: [home, ext.teams?.home].filter(Boolean), away: [away, ext.teams?.away].filter(Boolean) };
  const theirs = [
    ...(ext.editor_pick?.raw ? [{ source: 'editor', raw: ext.editor_pick.raw, odds: ext.editor_pick.odds, side: ext.editor_pick.side }] : []),
    ...(ext.picks ?? []).map((p) => ({ source: p.section ?? 'pick', raw: p.raw, odds: p.odds, side: p.side })),
  ];
  for (const p of theirs) {
    const sel = parseExternalPick(p.raw, names, { side: p.side });
    if (!sel) continue;
    const rel = relation(ours, sel);
    out.relations.push({ ...p, selection: sel, relation: rel });
    const label = `scores24 (${p.source}): „${p.raw}"${p.odds ? ` @ ${p.odds}` : ''}`;
    if (rel === 'agrees') out.pro.push(`${label} — aceeași direcție`);
    else if (rel === 'agrees_weaker') out.pro.push(`${label} — aceeași direcție, dar aleg varianta mai sigură`);
    else if (rel === 'contradicts') out.contra.push(`${label} — incompatibil cu „${ours}"`);
  }

  const contradicted = out.relations.filter((r) => r.relation === 'contradicts');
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
  const abs = (ext.absences ?? []).filter((x) => x && (x.team === 'home' || x.team === 'away'));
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

  const ed = ext.editor_pick?.expert;
  if (ed && ed.won + ed.lost > 0) out.expert = { ...ed, hit_rate: ed.won / (ed.won + ed.lost) };

  const hasDown = out.flags.some((f) => f.severity === 'downgrade');
  out.verdict = hasDown ? 'prudență' : out.pro.length && !out.contra.length ? 'susținut' : out.contra.length ? 'mixt' : 'neutru';
  return out;
}

const cautious = (w) => w?.flags?.some((f) => f.severity === 'downgrade');

/**
 * Sita, recântărită. Pick-urile NU se schimbă și ordinea pieței se păstrează
 * în interiorul fiecărui grup — doar pick-urile cu prudență coboară sub cele
 * necontestate. Lista originală rămâne în raport, alături.
 */
export function balanceSieve(play, weighed, { top = 4 } = {}) {
  const clean = play.filter((p) => !cautious(weighed[p.slug]));
  const flagged = play.filter((p) => cautious(weighed[p.slug]));
  const ordered = [...clean, ...flagged].slice(0, top);
  const withSieve = ordered.map((p) => ({ ...p, sieve: { prob: p.prob } }));
  return {
    play: ordered.map((p) => ({ slug: p.slug, pick: p.pick, prob: p.prob, caution: cautious(weighed[p.slug]) })),
    moved_down: flagged.map((p) => p.slug),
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
    const risky = s.legs.filter((l) => cautious(weighed[`${l.slug ?? l.match?.slug}|${l.pick?.selection}`]));
    const stake = risky.length ? Math.max(min, Math.round(s.stake_ron / 2)) : s.stake_ron;
    return {
      id: s.id, stake_ron: s.stake_ron, suggested_stake_ron: stake,
      reasons: risky.map((l) => `${l.match.home}–${l.match.away} (${l.pick.selection})`),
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
    weighed[`${slug}|${l.pick?.selection}`] = weighPick(l.pick?.selection, matches[slug], ctxOf(slug));
  }
  return {
    source: external?.source ?? 'scores24',
    fetched_at: external?.fetched_at ?? null,
    weighed,
    sieve_original: report.sieve?.play?.map((p) => ({ slug: p.slug, pick: p.pick, prob: p.prob })) ?? [],
    sieve_balanced: balanceSieve(report.sieve?.play ?? [], weighed, { top }),
    stakes: stakePlan(report.slips ?? [], weighed),
  };
}

export default { parseExternalPick, outcomeSet, relation, weighPick, balanceSieve, stakePlan, crossCheck };
