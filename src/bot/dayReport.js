/**
 * Raportul zilei (spec 005, `contracts/report-sections.md`): UN document, secțiunile în ordine fixă.
 * Faza 7 acoperă secțiunile 0–6 și 10; 7–9 (combinații, acoperirea piețelor, rute) 11 (builderele PredictCamp, spec 006) și 12 (predicțiile boților, spec 011) se adaugă prin `extra`.
 *
 * Funcții pure, fără rețea. Intrările vin din motor / pâlnie / fișele pariurilor; nicio cifră nu se inventează.
 * Orice tabel cu meciuri începe cu `Ora (RO) | Liga | Meci`, cronologic, fără slug-uri (`matchInfo.js`).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { kickoffRo, leagueLabel, mdCell, slugName } from '../lib/matchInfo.js';
import { funnelMarkdown } from './funnel.js';
import { legCardsMarkdown } from './legCards.js';
import { optionsParts } from './slipOptions.js';
import { SHORTLIST } from './council.js';
import { loadTierConfig, tierOf } from './dataTier.js';

export const SECTION_TITLES = {
  0: 'Preluări de loc',
  1: 'Pâlnia',
  2: 'Profilul ligilor zilei',
  3: 'Meciurile pe clase',
  4: 'Fișa fiecărui pariu',
  5: 'Bilete publicate (votate)',
  6: 'Buildere 1.5–1.6, aproape de țintă, duble',
  7: 'Combinații',
  8: 'Acoperirea piețelor',
  9: 'Rute',
  10: 'Limite ale serverului',
  11: 'Builderele PredictCamp (informativ, nevotate)',
  12: 'Predicțiile boților (informativ, nu schimbă alegerea)',
};

const SOURCE_LABEL = {
  fotmob: 'FotMob', bet365: 'Bet365', footystats_xg: 'FootyStats xG', lab_or_ml1x2: 'Lab / ml-1x2', granular: 'Granular',
  sources_1x2: 'Surse 1X2', odds_1x2_real: 'Cotă 1X2 reală', news_verified: 'Presă verificată', fișă: 'Fișă',
};
const label = (s) => SOURCE_LABEL[s] ?? s;
const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1).replace('.', ',') : '—');

/** „FotMob: indisponibilă (motiv)” sau „Bet365: lipsă (motiv)”. */
export const missingText = (m) => `${label(m.source)}: ${m.state}${m.reason ? ` (${m.reason})` : ''}`;

const nameOf = (slug, index) => {
  const m = index.get(slug);
  return m?.home && m?.away ? `${m.home} – ${m.away}` : slugName(slug);
};
const whenOf = (s, index, fallback) => Date.parse(index.get(s)?.kickoff ?? fallback ?? '') || Infinity;

function takeoversSection(takeovers) {
  if (!takeovers?.length) return '_nicio preluare de loc în această rulare_';
  return takeovers.map((t) => `- locul **${t.seat ?? t.place ?? '?'}**${t.name ? ` (${t.name})` : ''}: ${t.reason ?? 'fără motiv declarat'}`).join('\n');
}

function profilesSection(scored, profiles, index, cfg = loadTierConfig()) {
  const by = new Map();
  for (const s of scored) { if (!by.has(s.league)) by.set(s.league, []); by.get(s.league).push(s); }
  const rows = [...by].map(([league, items]) => {
    // fără profil dat: media scorurilor meciurilor zilei și clasa ei, pe aceleași cuartile înghețate
    const scores = items.map((x) => x.result.score).filter(Number.isFinite);
    const mean = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
    const p = profiles?.get?.(league) ?? (mean === null ? null : { score_mean: mean, tier: items.length < (cfg.min_league_matches ?? 3) ? 'insuficient' : tierOf(mean, cfg.quartiles) });
    const missing = new Map();
    for (const it of items) for (const m of it.result.missing ?? []) {
      const k = missingText(m);
      missing.set(k, (missing.get(k) ?? 0) + 1);
    }
    const sample = items.find((x) => x.slug)?.slug;
    return { league, p, n: items.length, label: leagueLabel(league, { slug: sample }), missing: [...missing].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} — ${n}/${items.length}`) };
  }).sort((a, b) => (b.p?.score_mean ?? -1) - (a.p?.score_mean ?? -1));
  const head = '| Liga (țara) | Meciuri | Clasă | Scor mediu | Surse lipsă, cu starea și motivul (din câte meciuri) |\n|---|---|---|---|---|';
  const body = rows.map((r) => `| ${mdCell(r.label)} | ${r.n} | ${r.p?.tier ?? '—'} | ${f1(r.p?.score_mean)} | ${mdCell(r.missing.join('; ') || 'nimic lipsă')} |`);
  return `${head}\n${body.join('\n')}`;
}

function tiersSection(scored, index) {
  const classes = ['A', 'B', 'C', 'D'];
  const out = [];
  for (const c of classes) {
    const items = scored.filter((s) => s.result.tier === c).sort((a, b) => whenOf(a.slug, index, a.kickoff) - whenOf(b.slug, index, b.kickoff));
    if (!items.length) continue;
    const rows = items.map((s) => {
      const m = index.get(s.slug);
      return `| ${mdCell(kickoffRo(m?.kickoff ?? s.kickoff))} | ${mdCell(leagueLabel(m?.league ?? s.league, { slug: s.slug }))} | ${mdCell(nameOf(s.slug, index))} | ${f1(s.result.score)} | ${mdCell((s.result.missing ?? []).map(missingText).join('; ') || 'nimic lipsă')} |`;
    });
    out.push(`### Clasa ${c} (${items.length})\n\n| Ora (RO) | Liga | Meci | Scor | Surse lipsă |\n|---|---|---|---|---|\n${rows.join('\n')}`);
  }
  return out.join('\n\n') || '_niciun meci cu fișă măsurată_';
}

function limitsSection(funnel) {
  const noVote = funnel?.no_blind_vote;
  return [
    `- Lista scurtă acceptată de server: **${SHORTLIST.top} + ${SHORTLIST.reserves}** rezerve, **un rând pe meci**.`,
    '- Votul orb compară șansa finală cu pragul **1/cotă** (cu cotă reală); fără cotă reală pragul e 50% și cota estimată 1/șansă se marchează „est.”.',
    `- Ce rămâne în afara listei nu primește validare și vot orb: **${noVote ?? '—'} fără vot orb**. Pariurile rămân în tabele, cu șansa și motivul din date; nu sunt respingeri.`,
    '- Doar biletele cu toate legurile confirmate la vot se publică pe server (FR-021); restul sunt alternative marcate „fără vot orb”.',
  ].join('\n');
}

/**
 * @param {object} a
 * @param {string} a.date
 * @param {object[]} [a.takeovers]
 * @param {object} a.funnel      rezultatul `funnel()`
 * @param {object[]} [a.scored]  `[{ slug, league, kickoff, result: matchDataScore(...) }]`
 * @param {Map} [a.profiles]     `leagueProfiles(...)`
 * @param {object[]} [a.cards]   `legCards(...)`
 * @param {object} [a.opts]      `slipOptions(...)`
 * @param {Map} a.index          slug → { home, away, league, kickoff }
 * @param {object[]} [a.extra]   `[{ n, md }]` pentru secțiunile 7–9 (Faza 8), 11 (spec 006) și 12 (spec 011)
 */
export function dayReport({ date, takeovers = [], funnel, scored = [], profiles = null, cards = [], opts = null, index = new Map(), extra = [] }) {
  const parts = opts ? optionsParts(opts, index) : null;
  const sections = [
    { n: 0, md: takeoversSection(takeovers) },
    { n: 1, md: funnel ? funnelMarkdown(funnel) : '_pâlnie indisponibilă_' },
    { n: 2, md: profilesSection(scored, profiles, index) },
    { n: 3, md: tiersSection(scored, index) },
    { n: 4, md: cards.length ? `${cards.length} pariuri au trecut de consiliu; fiecare are un rând, fără plafon de afișare.\n\n${legCardsMarkdown(cards, index)}` : '_niciun pariu nu a trecut de consiliu_' },
    { n: 5, md: parts ? parts.published : '_fără bilete_' },
    { n: 6, md: parts ? [parts.in_target, parts.near, parts.doubles, parts.note].join('\n\n') : '_fără combinații_' },
    ...extra.filter((e) => (e.n >= 7 && e.n <= 9) || e.n === 11 || e.n === 12),
    { n: 10, md: limitsSection(funnel) },
  ].sort((a, b) => a.n - b.n);
  const markdown = [`# Raportul zilei ${date}`, ...sections.map((s) => `## ${s.n}. ${SECTION_TITLES[s.n]}\n\n${s.md}`)].join('\n\n');
  return { date, sections, markdown, cards };
}

/** Exportul integral: `data/reports/<data>/report.md` + `cards.json` (FR-007: nu se taie nimic). */
export function writeDayExport(report, { dir = path.join('data', 'reports', report.date), date = report.date } = {}) {
  mkdirSync(dir, { recursive: true });
  const md = path.join(dir, 'report.md');
  const cards = path.join(dir, 'cards.json');
  writeFileSync(md, report.markdown);
  writeFileSync(cards, `${JSON.stringify(report.cards ?? [], null, 2)}\n`);
  return { dir, md, cards, date };
}

export default { dayReport, writeDayExport, missingText, SECTION_TITLES };
