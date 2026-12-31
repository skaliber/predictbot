/**
 * Motivele unui pick, din date (cerința din 12 dec 2026: „pick-urile să nu fie
 * halucinate … fiecare decizie argumentată într-o coloană, cu 10 motive bazate
 * pe date").
 *
 * Ca `reasoning.js`, nu cheamă niciun LLM: fiecare motiv e o cifră citită din
 * fișa `matchDetail` (modele, granular, teren, H2H, formă, clasament, piață),
 * din pick (consiliu, surse), din panel (voturi) și din a doua opinie
 * (scores24 / FotMob). Lipsește o sursă → lipsește motivul. Nu se completează
 * până la 10 cu nimic inventat.
 *
 * O cifră care NU susține pick-ul nu e trecută la motive: merge la `cautions`,
 * ca să se vadă și ce e împotrivă.
 */

import { footystatsReasons } from './footystatsCheck.js';
import { labReasons } from './labCheck.js';
import { refereeCaution } from './routeSources.js';
import { countAbsent } from '../lib/playerNames.js';
import { classifyExternalPick, relation } from './externalCheck.js';

const LINE_RE = /^(?:(Home|Away)\s+)?(Over|Under)\s+(\d+(?:\.5)?)$/;

/** Ce fel de pick e: rezultat (cu părțile câștigătoare), goluri pe meci, BTTS, echipă, altul. */
export function parseSelection(selection) {
  const s = String(selection ?? '').trim();
  const res = { '1': ['1'], X: ['X'], '2': ['2'], '1X': ['1', 'X'], X2: ['X', '2'], '12': ['1', '2'] };
  if (res[s]) return { kind: 'result', outcomes: res[s], side: s.includes('X') && s.length === 1 ? null : (s.includes('1') && !s.includes('2') ? 'home' : s.includes('2') && !s.includes('1') ? 'away' : null) };
  const dnb = /^DNB ([12])$/.exec(s);
  if (dnb) return { kind: 'result', outcomes: [dnb[1]], dnb: true, side: dnb[1] === '1' ? 'home' : 'away' };
  const ah = /^AH ([12]) ([+-]\d+(?:\.\d+)?)$/.exec(s);
  if (ah) return { kind: 'handicap', side: ah[1] === '1' ? 'home' : 'away', line: Number(ah[2]) };
  if (s === 'BTTS Yes' || s === 'BTTS No') return { kind: 'btts', yes: s === 'BTTS Yes' };
  if (/^(Corners|Cards)\s/.test(s)) return { kind: 'other' };
  const m = LINE_RE.exec(s);
  if (m) {
    const out = { kind: m[1] ? 'team_goals' : 'goals', over: m[2] === 'Over', line: Number(m[3]) };
    if (m[1]) out.side = m[1] === 'Home' ? 'home' : 'away';
    return out;
  }
  return { kind: 'other' };
}

const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const r0 = (x) => Math.round(x);
const r1 = (x) => Math.round(x * 10) / 10;
/** Procent 0–100 din fracție sau procent. */
const pct100 = (x) => { const v = num(x); return v === null ? null : v <= 1 ? v * 100 : v; };

/** Scorurile dintr-un șir („… 0-0 …", „W2-0 L0-1"): totaluri de goluri. */
function totalsFrom(list) {
  const out = [];
  for (const raw of list) {
    const m = /(?:^|[\sWDL])(\d{1,2})-(\d{1,2})(?:\s|$)/.exec(` ${raw} `);
    if (m) out.push({ h: Number(m[1]), a: Number(m[2]) });
  }
  return out;
}

/** P(pick) din liniile „Over" (0–100) ale unei surse; null dacă linia lipsește. */
function lineProb(overPct, sel) {
  const v = pct100(overPct);
  if (v === null) return null;
  return sel.over ? v : 100 - v;
}

/** Probabilitatea pick-ului de goluri pe meci din calculul propriu (`own`). */
function ownGoals(own, sel) {
  if (!own) return null;
  const L = sel.line;
  const key = { 0.5: null, 1.5: 'over15', 2.5: 'over25', 3.5: 'over35', 4.5: null }[L];
  if (L === 3.5 && !sel.over && num(own.under35) !== null) return own.under35;
  if (L === 4.5 && num(own.under45) !== null) return sel.over ? 100 - own.under45 : own.under45;
  if (key && num(own[key]) !== null) return sel.over ? own[key] : 100 - own[key];
  return null;
}

function resultProb(src, sel) {
  if (!src) return null;
  const map = { '1': src.home, X: src.draw, '2': src.away };
  const parts = sel.outcomes.map((o) => num(map[o]));
  if (parts.some((p) => p === null)) return null;
  if (sel.dnb) {
    const d = num(src.draw);
    return d === null || d >= 100 ? null : (parts[0] / (100 - d)) * 100;
  }
  return parts.reduce((a, b) => a + b, 0);
}

const sideName = (m, side) => (side === 'home' ? m?.match?.home ?? 'gazda' : m?.match?.away ?? 'oaspetele');

/**
 * @param {object} a
 * @param {string} a.selection
 * @param {object} [a.detail]   intrarea din matchDetail (`matches[slug]`)
 * @param {object} [a.pick]     intrarea din picks-<data>.json (prob, odds, council_support, sources)
 * @param {object} [a.panel]    rândul din decizia panelului (votes[], final_prob, verdict)
 * @param {object} [a.external] intrarea scores24-<data>.json a meciului (cu blocul fotmob)
 * @param {number} [a.max=10]
 * @returns {{ reasons: string[], cautions: string[] }}
 */
export function pickReasons({ selection, detail: m = null, pick = null, panel = null, external = null, max = 10 }) {
  const sel = parseSelection(selection);
  const pro = [];
  const con = [];
  // Un prag simplu de susținere: ≥ 60% pentru pick, altfel e o cifră împotrivă.
  const judge = (p, text) => { if (p === null || p === undefined) return; (p >= 60 ? pro : con).push(text); };

  // 1. Panelul (vot orb) și consiliul.
  const votes = (panel?.votes ?? []).filter((v) => num(v.prob) !== null);
  if (votes.length) {
    const fin = pct100(panel.final_prob);
    const text = `panel orb: ${votes.map((v) => `${r0(pct100(v.prob))}%`).join(' / ')}${fin !== null ? ` → final ${r0(fin)}%` : ''}${panel.verdict ? ` (${panel.verdict})` : ''}`;
    // Un verdict „dropped" / „half_stake" nu e argument pentru pick, oricât de mare ar fi șansa.
    if (panel.verdict && panel.verdict !== 'confirmed') con.push(text);
    else judge(fin ?? Math.min(...votes.map((v) => pct100(v.prob))), text);
  }
  if (num(pick?.council_support) !== null) {
    const cp = pct100(pick.council_prob ?? pick.prob);
    const text = `consiliu ${pick.council_support}/3${cp !== null ? `, șansă ${r0(cp)}%` : ''}${pick.model_probs?.length ? ` (plafonată la modele: ${pick.model_probs.map((x) => `${r0(pct100(typeof x === 'object' && x !== null ? x.prob : x))}%`).join(' / ')})` : ''}`;
    (pick.council_support >= 2 ? pro : con).push(text);
  }

  if (m) {
    const own = m.own ?? null;
    const mc = m.monte_carlo ?? null;
    const tg = m.totals_goals ?? null;
    const gs = m.granular_sheet ?? null;
    const hh = gs?.home_at_home ?? null;
    const aa = gs?.away_away ?? null;
    const h2h = m.h2h ?? null;

    if (sel.kind === 'goals') {
      const L = sel.line;
      const dir = sel.over ? 'peste' : 'sub';
      // 2. Modelele pe linie.
      const pOwn = ownGoals(own, sel);
      if (pOwn !== null) judge(pOwn, `Poisson propriu (medii acasă/deplasare): ${dir} ${L} ${r0(pOwn)}%`);
      const pTot = lineProb(tg?.lines?.[String(L)], sel);
      if (pTot !== null) judge(pTot, `totalurile PredictCamp: ${dir} ${L} ${r0(pTot)}%`);
      if (L === 2.5 && num(mc?.over25) !== null) judge(sel.over ? mc.over25 : 100 - mc.over25, `Monte Carlo: ${dir} 2.5 ${r0(sel.over ? mc.over25 : 100 - mc.over25)}%`);
      // 3. Goluri așteptate.
      const ex = tg?.expected;
      if (num(ex?.total) !== null) {
        const ok = sel.over ? ex.total > L : ex.total < L;
        (ok ? pro : con).push(`goluri așteptate ${r1(ex.total)} (${r1(ex.home ?? 0)} + ${r1(ex.away ?? 0)}) față de linia ${L}`);
      }
      // 4. Granularul calibrat (frecvența istorică pe linie).
      const g = (m.granular_safe ?? []).find((x) => x.selection === selection);
      if (g) pro.push(`granular ${g.calibrated ? 'calibrat' : 'brut'}: ${r0(g.freq_pct)}% (Wilson brut ≥ ${r0(g.ci_low)}%), n=${g.n}`);
      if (L === 2.5) {
        const g25 = (m.granular ?? []).find((x) => x.market === 'over_2_5');
        if (g25 && num(g25.freq_pct) !== null) judge(sel.over ? g25.freq_pct : 100 - g25.freq_pct, `granular Peste 2.5: ${r0(g25.freq_pct)}% (liga ${r0(g25.league_pct ?? 0)}%)`);
      }
      // 5. Pe teren.
      if (num(hh?.avg_goals) !== null && num(aa?.avg_goals) !== null) {
        const avg = (hh.avg_goals + aa.avg_goals) / 2;
        const ok = sel.over ? avg > L : avg < L;
        (ok ? pro : con).push(`pe teren: ${sideName(m, 'home')} acasă ${r1(hh.avg_goals)} goluri/meci, ${sideName(m, 'away')} în deplasare ${r1(aa.avg_goals)} (n=${hh.sample_size ?? '?'}/${aa.sample_size ?? '?'})`);
      }
      if (!sel.over && num(aa?.scored_per_match) !== null && aa.scored_per_match < 1.2) pro.push(`${sideName(m, 'away')} marchează ${r1(aa.scored_per_match)}/meci în deplasare`);
      if (sel.over && num(hh?.scored_per_match) !== null && hh.scored_per_match >= 1.8) pro.push(`${sideName(m, 'home')} marchează ${r1(hh.scored_per_match)}/meci acasă`);
      // 6. H2H pe linie.
      const ht = totalsFrom(h2h?.last ?? []);
      if (ht.length >= 3) {
        const hit = ht.filter((t) => (sel.over ? t.h + t.a > L : t.h + t.a < L)).length;
        (hit / ht.length >= 0.6 ? pro : con).push(`H2H: ${hit}/${ht.length} ${dir} ${L} în ultimele ${ht.length}${num(h2h.avg_goals) !== null ? `; media pe ${h2h.n ?? ht.length}: ${r1(h2h.avg_goals)} goluri` : ''}`);
      }
      // 7. Forma: ultimele 5 ale fiecărei echipe, pe linie.
      for (const side of ['home', 'away']) {
        const f = String(m.form?.[side] ?? '').split(/\s+/).filter(Boolean);
        const ft = totalsFrom(f);
        if (ft.length >= 4) {
          const hit = ft.filter((t) => (sel.over ? t.h + t.a > L : t.h + t.a < L)).length;
          (hit / ft.length >= 0.6 ? pro : con).push(`${sideName(m, side)}, ultimele ${ft.length}: ${hit}/${ft.length} ${dir} ${L} (${f.join(' ')})`);
        }
      }
    } else if (sel.kind === 'team_goals') {
      const L = sel.line;
      const dir = sel.over ? 'peste' : 'sub';
      const who = sideName(m, sel.side);
      const key = `${sel.side}_over_${String(L).replace('.', '_')}`;
      if (num(own?.[key]) !== null) judge(sel.over ? own[key] : 100 - own[key], `Poisson propriu: ${who} ${dir} ${L} goluri ${r0(sel.over ? own[key] : 100 - own[key])}%`);
      const lam = num(tg?.expected?.[sel.side]);
      if (lam !== null) ((sel.over ? lam > L : lam < L) ? pro : con).push(`goluri așteptate ${who}: ${r1(lam)} față de linia ${L}`);
      const g = (m.granular_safe ?? []).find((x) => x.selection === selection);
      if (g) pro.push(`granular ${g.calibrated ? 'calibrat' : 'brut'}: ${r0(g.freq_pct)}% (Wilson brut ≥ ${r0(g.ci_low)}%), n=${g.n}`);
      const v = sel.side === 'home' ? hh : aa;
      const o = sel.side === 'home' ? aa : hh;
      if (num(v?.scored_per_match) !== null) ((sel.over ? v.scored_per_match > L : v.scored_per_match < L) ? pro : con).push(`${who} marchează ${r1(v.scored_per_match)}/meci ${sel.side === 'home' ? 'acasă' : 'în deplasare'} (n=${v.sample_size ?? '?'})`);
      if (num(o?.conceded_per_match) !== null) ((sel.over ? o.conceded_per_match > L : o.conceded_per_match < L) ? pro : con).push(`adversarul primește ${r1(o.conceded_per_match)}/meci ${sel.side === 'home' ? 'în deplasare' : 'acasă'}`);
      if (num(v?.failed_to_score_pct) !== null && L === 0.5) (sel.over ? (v.failed_to_score_pct <= 20 ? pro : con) : (v.failed_to_score_pct >= 40 ? pro : con)).push(`${who} n-a marcat în ${r0(v.failed_to_score_pct)}% din meciuri`);
    } else if (sel.kind === 'btts') {
      const pOwn = num(own?.btts);
      if (pOwn !== null) judge(sel.yes ? pOwn : 100 - pOwn, `Poisson propriu: BTTS ${sel.yes ? 'Da' : 'Nu'} ${r0(sel.yes ? pOwn : 100 - pOwn)}%`);
      if (num(mc?.btts) !== null) judge(sel.yes ? mc.btts : 100 - mc.btts, `Monte Carlo: BTTS ${sel.yes ? 'Da' : 'Nu'} ${r0(sel.yes ? mc.btts : 100 - mc.btts)}%`);
      const gb = (m.granular ?? []).find((x) => x.market === 'btts');
      if (gb && num(gb.freq_pct) !== null) judge(sel.yes ? gb.freq_pct : 100 - gb.freq_pct, `granular BTTS: ${r0(gb.freq_pct)}% (liga ${r0(gb.league_pct ?? 0)}%)`);
      if (num(aa?.failed_to_score_pct) !== null) (sel.yes ? (aa.failed_to_score_pct <= 25 ? pro : con) : (aa.failed_to_score_pct >= 30 ? pro : con)).push(`${sideName(m, 'away')} n-a marcat în ${r0(aa.failed_to_score_pct)}% din deplasări`);
    } else if (sel.kind === 'result' || sel.kind === 'handicap') {
      if (sel.kind === 'result') {
        const pOwn = resultProb(own, sel);
        if (pOwn !== null) judge(pOwn, `Poisson propriu: ${selection} ${r0(pOwn)}%${m.own_vs_favourite?.contradicts ? ' (ligi/medii diferite de piață — vezi atenționarea)' : ''}`);
        const pMc = resultProb(mc, sel);
        if (pMc !== null) judge(pMc, `Monte Carlo: ${selection} ${r0(pMc)}%`);
        const ens = m.ensemble;
        if (ens?.prediction) (sel.outcomes.includes(ens.prediction) ? pro : con).push(`ansamblul PredictCamp: ${ens.prediction} (încredere ${ens.confidence ?? '?'}%)${ens.single_source ? ', o singură sursă (Elo)' : ''}`);
        const fav = m.favourite;
        if (fav?.side && num(fav.prob) !== null) {
          const favIn = sel.outcomes.includes(fav.side);
          const src = /pia/i.test(String(fav.source ?? '')) || num(fav.odds) !== null ? 'piața de-vigată' : `favoritul după ${fav.source ?? 'model'} (fără cotă)`;
          (favIn ? pro : con).push(`${src}: favorit ${fav.side} ${r0(pct100(fav.prob))}%${num(fav.odds) !== null ? ` @${fav.odds}` : ''}`);
        }
      }
      const side = sel.side;
      if (side) {
        const v = side === 'home' ? hh : aa;
        const o = side === 'home' ? aa : hh;
        if (num(v?.win_pct) !== null) (v.win_pct >= 40 ? pro : con).push(`${sideName(m, side)} câștigă ${r0(v.win_pct)}% ${side === 'home' ? 'acasă' : 'în deplasare'} (n=${v.sample_size ?? '?'}), marchează ${r1(v.scored_per_match ?? 0)}, primește ${r1(v.conceded_per_match ?? 0)}`);
        if (num(o?.win_pct) !== null) (o.win_pct <= 40 ? pro : con).push(`${sideName(m, side === 'home' ? 'away' : 'home')} câștigă ${o.win_pct <= 40 ? 'doar ' : ''}${r0(o.win_pct)}% ${side === 'home' ? 'în deplasare' : 'acasă'}`);
        const ppg = side === 'home' ? gs?.form?.home_ppg : gs?.form?.away_ppg;
        const oppg = side === 'home' ? gs?.form?.away_ppg : gs?.form?.home_ppg;
        if (num(ppg) !== null && num(oppg) !== null) (ppg >= oppg ? pro : con).push(`forma (puncte/meci): ${sideName(m, side)} ${r1(ppg)} vs ${r1(oppg)}`);
        const t = gs?.table;
        const tp = side === 'home' ? t?.home?.position : t?.away?.position;
        const op = side === 'home' ? t?.away?.position : t?.home?.position;
        if (num(tp) !== null && num(op) !== null) (tp < op ? pro : con).push(`clasament: ${sideName(m, side)} locul ${tp}, adversarul locul ${op}${t.size ? ` din ${t.size}` : ''}`);
        // Bilanțul V-E-Î nu spune nimic despre acoperirea unui handicap: doar pe 1X2 / dublă șansă / DNB.
        if (sel.kind === 'result' && h2h?.record && num(h2h.n) !== null) {
          const [w, d, l] = String(h2h.record).split('-').map(Number);
          if ([w, d, l].every(Number.isFinite)) {
            const good = side === 'home' ? w + (sel.outcomes.includes('X') ? d : 0) : l + (sel.outcomes.includes('X') ? d : 0);
            (good / h2h.n >= 0.5 ? pro : con).push(`H2H ${h2h.record} (V-E-Î gazdă) în ultimele ${h2h.n}`);
          }
        }
      }
    }
    // Avertisment general: calculul propriu contrazice favoritul pieței.
    if (m.own_vs_favourite?.contradicts && sel.kind === 'result' && sel.outcomes.includes(m.favourite?.side)) con.push(`calculul propriu ${r0(m.own_vs_favourite.own_pct)}% vs piață ${r0(m.own_vs_favourite.ref_pct)}% (diferență ${r1(m.own_vs_favourite.gap_pp)}pp)`);
  }

  // 8. Cota și sursele declarate de selector.
  if (num(pick?.odds) !== null && pick.odds > 1) {
    const p = pct100(pick.prob);
    const be = 100 / pick.odds;
    const text = `cotă reală ${pick.odds}${pick.odds_source ? ` (${pick.odds_source})` : ''}${p !== null ? `; prag de rentabilitate ${r0(be)}% vs șansa noastră ${r0(p)}%` : ''}`;
    // Sub pragul de rentabilitate cota e un argument contra (marja casei), nu pentru.
    (p === null || p >= be ? pro : con).push(text);
  }

  // 9. Presa și lotul (a doua opinie).
  if (external) {
    if (external.found && external.editor_pick?.raw) {
      // Doar un pick al editorului care merge în aceeași direcție e motiv; unul incompatibil e contra.
      const names = { home: [external.teams?.home, m?.match?.home].filter(Boolean), away: [external.teams?.away, m?.match?.away].filter(Boolean) };
      const theirs = classifyExternalPick(external.editor_pick.raw, names).selection;
      const rel = theirs ? relation(selection, theirs) : 'unknown';
      const text = `scores24, editorul: „${external.editor_pick.raw}"${num(external.editor_pick.odds) !== null ? ` @${external.editor_pick.odds}` : ''}`;
      if (rel === 'agrees' || rel === 'agrees_weaker') pro.push(`${text} — aceeași direcție (reper, nu greutate)`);
      else if (rel === 'contradicts') con.push(`${text} — incompatibil cu pick-ul`);
    }
    if (external.found && external.news_found === false) con.push('scores24: pagina fără „Latest news" — lotul nu e verificat de acolo');
    const abs = Array.isArray(external.absences) ? external.absences.filter((a) => a.status === 'out') : [];
    const fm = external.fotmob?.ok ? external.fotmob : null;
    if (abs.length || fm) {
      // Același jucător apare și în presă, și pe FotMob, cu nume scrise diferit: se numără o dată.
      const per = (side) => countAbsent(abs.filter((a) => a.team === side).map((a) => a.player), (fm?.[side]?.unavailable ?? []).map((u) => u.name));
      const keyOut = abs.filter((a) => a.key);
      const text = `lot: absenți ${sideName(m, 'home')} ${per('home')}, ${sideName(m, 'away')} ${per('away')}${keyOut.length ? ` (cheie: ${keyOut.map((a) => a.player).join(', ')})` : ''}${fm ? ` · FotMob ${fm.lineup_type ?? '?'}` : ''}`;
      const ourSide = sel.side ?? null;
      // Lista de absenți e motiv doar când arată că partea noastră e întreagă; pe goluri e doar notă (contra, de citit).
      if (ourSide && !keyOut.some((a) => a.team === ourSide)) pro.push(text);
      else con.push(ourSide ? text : `${text} — de citit pe goluri, nu e argument`);
    }
    if (Array.isArray(external.rotation) && external.rotation.length) {
      for (const r of external.rotation) con.push(`rotație ${sideName(m, r.team)}: ${r.level}${r.changes ? `, ${r.changes} schimbări` : ''}`);
    }
  }

  // FootyStats (spec 004): xG, formă pre-meci și lotul estimat, motive și avertismente din bloc.
  if (m?.footystats) {
    const bp = pct100(pick?.prob);
    const f = footystatsReasons(selection, m.footystats, bp === null ? null : bp / 100);
    pro.push(...f.reasons);
    con.push(...f.cautions);
  }

  // Lab (spec 008): independentele care se despart de piață. În banda de zgomot nu produc nimic.
  const lab = labReasons(selection, m?.lab_full);
  pro.push(...lab.reasons);
  con.push(...lab.cautions);

  // Arbitrul (`get_fs_referee`, rol `info`): doar avertisment pe cartonașe, nu motiv pro și nu schimbă șansa.
  const ref = refereeCaution(selection, m?.routes);
  if (ref) con.push(ref);

  // Presa, lotul și FootyStats au loc rezervat: altfel modelele (primele în listă) le-ar tăia la 10.
  const isPress = (r) => /^scores24|^lot:/.test(r);
  const isFs = (r) => /^footystats:/.test(r);
  const press = pro.filter(isPress).slice(0, 2);
  const fsr = pro.filter(isFs).slice(0, 4);
  const rest = pro.filter((r) => !isPress(r) && !isFs(r)).slice(0, Math.max(0, max - press.length - fsr.length));
  return { reasons: [...rest, ...press, ...fsr].slice(0, max), cautions: con };
}

/**
 * De ce a ajuns un meci în sită (lista supusă votului): regulile listei scurte
 * îndeplinite, plus primele 3 motive din date și presa.
 */
export function sieveReason({ selection, detail = null, pick = null, panel = null, external = null, dataTier = null }) {
  const parts = [];
  if (num(pick?.council_support) !== null) parts.push(`consiliu ${pick.council_support}/3`);
  if (num(pick?.prob) !== null) parts.push(`șansă ${r0(pct100(pick.prob))}%`);
  if (num(pick?.odds) !== null && pick.odds > 1) parts.push(`cotă ${pick.odds}`);
  if (dataTier?.tier && dataTier.tier !== 'necalibrat') parts.push(`clasa ${dataTier.tier}: ${String(dataTier.score).replace('.', ',')}/10, ${dataTier.n_sources} surse`);
  const { reasons, cautions } = pickReasons({ selection, detail, pick, panel: null, external, max: 10 });
  const data = reasons.filter((r) => !/^consiliu|^cotă reală|^scores24|^lot:|^footystats:/.test(r)).slice(0, 3);
  const fsOne = reasons.find((r) => /^footystats:/.test(r));
  const press = reasons.find((r) => /^scores24|^lot:/.test(r)) ?? cautions.find((r) => /^scores24|^lot:|^rotație/.test(r));
  return [parts.join(', '), ...data, ...(fsOne ? [fsOne] : []), press ? `presă: ${press}` : 'presă: necitită'].filter(Boolean).join(' · ')
    + (cautions.length ? ` · ⚠️ ${cautions.length} contra` : '');
}

export default { parseSelection, pickReasons, sieveReason };
