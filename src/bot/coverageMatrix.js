/**
 * Matricea de acoperire pe familii de piețe (spec 005, FR-014..FR-017, R5): câte surse independente are fiecare familie.
 * Intrarea: rândurile `run-features` (`scripts/runFeatures.js`), cu `rows[]` = `[selecție, surse[], verdict, cotăReală, motiv, prob_eval]`.
 */

/** Familia unei selecții din matrice (ordinea contează: prefixele specifice întâi). */
export function familyOf(selection) {
  const s = String(selection);
  if (/^(Home|Away) (Over|Under)/.test(s)) return 'Goluri pe echipă';
  if (/^Corners /.test(s)) return 'Cornere';
  if (/^[12]H (Over|Under)/.test(s)) return 'Reprize';
  if (/^Cards /.test(s)) return 'Cartonașe';
  if (/^(Over|Under) /.test(s)) return 'Goluri total';
  if (/^AH /.test(s)) return 'Handicap asiatic';
  if (/^DNB /.test(s)) return 'DNB';
  if (/^BTTS /.test(s)) return 'BTTS';
  if (s === '1' || s === 'X' || s === '2') return '1X2';
  if (s === '1X' || s === 'X2' || s === '12') return 'Dublă șansă';
  return 'Altele';
}

export const FAMILY_ORDER = ['Goluri pe echipă', 'Cornere', 'Reprize', 'Cartonașe', 'Goluri total', 'Handicap asiatic', '1X2', 'Dublă șansă', 'BTTS', 'DNB', 'Altele'];

/** Decizia scrisă pe familiile fără a doua sursă (FR-016, R5); toate rămân nevalidate, doar informative. */
export const FAMILY_DECISIONS = {
  'Goluri pe echipă': 'model propriu din λ gazdă / oaspete (Poisson pe echipă), nevalidat',
  Reprize: 'derivat din λ cu fracția de goluri pe repriză a ligii (granular `halves`), nevalidat',
  Cornere: '`/totals` corners când `calibration_gate` trece; altfel modelul NB existent (informativ)',
  Cartonașe: '`corner-card-trends` + arbitrul din `get_fs_referee`; neconfirmabilă până există a doua sursă',
  DNB: 'dutching din 1X2 (există); neconfirmabilă separat',
};
export const PLAYERS_SOURCE = 'get_team_players / get_team_squad';
/** DNB (7 rânduri) rămâne separat în FR-016 și nu intră în cele 13.597. */
export const SEPARATE_FAMILIES = ['DNB'];

const r2 = (x) => Math.round(x * 100) / 100;
const pct = (n, d) => (d ? Math.round((100 * n) / d) : 0);

/**
 * @param {object[]} matches rânduri run-features
 * @param {{totalsSamples?: object[]}} [opts] răspunsuri `/totals` (brute sau rezumate de probă) pentru nota despre Cornere
 * @returns {object[]} CoverageRow[]: family, distinct_selections, rows, mean_sources, pct_ge2_sources, pct_real_odds, sigur, valoare, proposed_source, status
 */
export function coverageMatrix(matches, { totalsSamples = null } = {}) {
  const fam = new Map();
  for (const m of matches) {
    for (const [sel, sources, verdict, realOdds] of m.rows ?? []) {
      const f = familyOf(sel);
      if (!fam.has(f)) fam.set(f, { sel: new Set(), rows: 0, src: 0, ge2: 0, real: 0, sigur: 0, valoare: 0 });
      const a = fam.get(f);
      a.sel.add(sel); a.rows += 1; a.src += (sources ?? []).length;
      if ((sources ?? []).length >= 2) a.ge2 += 1;
      if (realOdds === 1) a.real += 1;
      if (verdict === 'candidat_sigur') a.sigur += 1;
      if (verdict === 'candidat_valoare') a.valoare += 1;
    }
  }
  const out = [];
  for (const f of FAMILY_ORDER) {
    const a = fam.get(f);
    if (!a) continue;
    const pctGe2 = pct(a.ge2, a.rows);
    out.push({
      family: f, distinct_selections: a.sel.size, rows: a.rows, mean_sources: r2(a.src / a.rows),
      pct_ge2_sources: pctGe2, pct_real_odds: pct(a.real, a.rows), sigur: a.sigur, valoare: a.valoare,
      proposed_source: FAMILY_DECISIONS[f] ?? null,
      status: pctGe2 < 50 ? 'informativ_fara_confirmare' : 'confirmabil',
    });
  }
  const note = totalsNote(totalsSamples);
  if (note) {
    const c = out.find((x) => x.family === 'Cornere');
    if (c) c.probe_note = note;
  }
  // FR-017: jucătorii apar mereu, chiar fără rânduri.
  out.push({
    family: 'Jucători (marcator, cartonaș, pase)', distinct_selections: 0, rows: 0, mean_sources: 0, pct_ge2_sources: 0, pct_real_odds: 0,
    sigur: 0, valoare: 0, proposed_source: PLAYERS_SOURCE, status: 'neacoperit',
  });
  return out;
}

/**
 * Nota despre Cornere: câte meciuri au `/totals` corners disponibil și de ce nu.
 * Acceptă răspunsuri brute (`totals.corners.available`) sau rezumate de probă (`corners`, `corners_reason`).
 */
export function totalsNote(samples) {
  if (!Array.isArray(samples) || !samples.length) return null;
  let ok = 0; const reasons = {};
  for (const x of samples) {
    const raw = x?.totals?.corners ?? x?.data?.totals?.corners;
    const available = raw ? raw.available === true : x?.corners === true;
    if (available) ok += 1;
    else { const r = raw?.reason ?? x?.corners_reason ?? 'not_available'; reasons[r] = (reasons[r] ?? 0) + 1; }
  }
  return `/totals corners disponibil pe ${ok}/${samples.length} meciuri${Object.keys(reasons).length ? `; indisponibil: ${Object.entries(reasons).map(([k, v]) => `${k} ×${v}`).join(', ')}` : ''}`;
}

/** Rânduri din familiile fără a doua sursă (DNB, cu 7 rânduri, rămâne separat în FR-016). */
export function coverageSummary(matrix) {
  const total = matrix.reduce((a, r) => a + r.rows, 0);
  const none = matrix.filter((r) => r.status === 'informativ_fara_confirmare' && !SEPARATE_FAMILIES.includes(r.family)).reduce((a, r) => a + r.rows, 0);
  const sigur = matrix.reduce((a, r) => a + r.sigur, 0);
  const valoare = matrix.reduce((a, r) => a + r.valoare, 0);
  return { total_rows: total, no_second_source_rows: none, pct_no_second_source: pct(none, total), sigur, valoare, candidates: sigur + valoare };
}

/** Câmpurile folosite de o piață sau de fișă; restul sunt „nefolosite” (FR-014). */
const USED = {
  totals: ['totals.goals', 'match', 'kind', 'note'],
  cornerCardTrends: [
    'eligible', 'match_slug',
    ...['home_team', 'away_team'].flatMap((t) => ['corners', 'cards'].flatMap((k) => ['avg', 'line', 'side', 'confidence_pct'].map((f) => `${t}.${k}.${f}`))),
    'home_team.name', 'away_team.name',
  ],
};

function leaves(o, prefix = '', out = []) {
  if (o !== null && typeof o === 'object' && !Array.isArray(o)) {
    if (!Object.keys(o).length) out.push(prefix);
    for (const [k, v] of Object.entries(o)) leaves(v, prefix ? `${prefix}.${k}` : k, out);
  } else out.push(prefix);
  return out;
}
const covered = (path, used) => used.some((u) => path === u || path.startsWith(`${u}.`));

/**
 * `unused_fields[]`: câmpurile din `/totals`, `/corner-card-trends` și `/lab` care nu intră în nicio piață sau probabilitate.
 * @returns {{route: string, field: string, available?: boolean, reason?: string}[]}
 */
export function unusedFields({ totals, cornerCardTrends, lab } = {}) {
  const out = [];
  if (totals) {
    for (const key of ['corners', 'sot']) {
      const t = totals.totals?.[key];
      if (t) out.push({ route: '/totals', field: `totals.${key}`, available: t.available ?? null, reason: t.reason ?? null });
    }
    if (totals.handicap) out.push({ route: '/totals', field: 'handicap', available: totals.handicap.available ?? null, reason: totals.handicap.reason ?? null });
    for (const p of leaves(totals.totals?.goals ?? {}, 'totals.goals')) if (!covered(p, USED.totals)) out.push({ route: '/totals', field: p });
  }
  if (cornerCardTrends) {
    for (const p of leaves(cornerCardTrends)) if (!covered(p, USED.cornerCardTrends)) out.push({ route: '/corner-card-trends', field: p });
  }
  if (lab) {
    // Ancoratele intră în matrice (`market_lab`, spec 008); independentele sunt doar semnal, iar modelele fără rol nu au consumator.
    if (lab.experimental === true && (lab.models ?? []).some((m) => m?.role !== 'anchored')) out.push({ route: '/lab', field: 'models', available: lab.available ?? null, reason: 'experimental' });
  }
  return out;
}

const STATUS_LABEL = { informativ_fara_confirmare: 'informativ, fără confirmare', confirmabil: 'confirmabil', neacoperit: 'neacoperit' };

export function coverageMarkdown(matrix) {
  const notes = matrix.filter((r) => r.probe_note).map((r) => `\n_${r.family}: ${r.probe_note}._`);
  const L = ['| Familie | Selecții | Rânduri | Surse medii | ≥ 2 surse | Cotă reală | Siguri | Valoare | Status | Sursă propusă |', '|---|---|---|---|---|---|---|---|---|---|'];
  for (const r of matrix) {
    L.push(`| ${r.family} | ${r.distinct_selections} | ${r.rows.toLocaleString('ro-RO')} | ${String(r.mean_sources).replace('.', ',')} | ${r.pct_ge2_sources}% | ${r.pct_real_odds}% | ${r.sigur} | ${r.valoare} | ${STATUS_LABEL[r.status] ?? r.status} | ${r.proposed_source ?? '—'} |`);
  }
  return `${L.join('\n')}\n${notes.join('\n')}${notes.length ? '\n' : ''}`;
}
