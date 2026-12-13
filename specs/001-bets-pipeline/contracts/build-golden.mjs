/** Fixture-uri „golden" din funcțiile reale; port-ul din PredictCamp trebuie să dea același rezultat. */
import { writeFileSync } from 'node:fs';
import { reconcile, voteGrid, validateDossier, REQUIRED_SOURCES } from '../../../src/bot/reviewPanel.js';

const save = (name, v) => writeFileSync(new URL(name, import.meta.url), `${JSON.stringify(v, null, 1)}\n`);
const vote = (voter, rows) => ({ voter, predictions: rows.map(([slug, probs, picks = []]) => ({ slug, probs, picks })) });

const picks = [
  { slug: 'confirmed', selection: 'Over 1.5', prob: 0.82, odds: 1.3 },
  { slug: 'half-median', selection: 'Under 3.5', prob: 0.6, odds: 1.3 },
  { slug: 'half-minority', selection: '1X', prob: 0.85, odds: 1.25 },
  { slug: 'dropped', selection: '2', prob: 0.8, odds: 1.2 },
  { slug: 'no-odds', selection: 'BTTS No', prob: 0.55, odds: 0 },
  { slug: 'two-votes', selection: '1', prob: 0.8, odds: 1.4 },
];
const all = (a, b, c, d, e, f) => [['confirmed', a], ['half-median', b], ['half-minority', c], ['dropped', d], ['no-odds', e], ...(f ? [['two-votes', f]] : [])];
const votes = [
  vote('a1', all({ 'Over 1.5': 0.85 }, { 'Over 3.5': 0.2 }, { 1: 0.6, X: 0.25, 2: 0.15 }, { 2: 0.7 }, { 'BTTS Yes': 0.4 }, { 1: 0.75 })),
  vote('a2', all({ 'Over 1.5': 0.79 }, { 'Under 3.5': 0.78 }, { '1X': 0.7 }, { 2: 0.6 }, { 'BTTS No': 0.55 }, { 1: 0.72 })),
  vote('a3', all({ 'Over 1.5': 0.7 }, { 'Under 3.5': 0.55 }, { '1X': 0.7 }, { 2: 0.5 }, { 'BTTS No': 0.45 }, null)),
];
save('golden-decide.json', { picks, votes, expected: reconcile(picks, votes), grid: voteGrid(picks) });

const src = REQUIRED_SOURCES;
const val = (validator, matches) => ({ validator, matches: matches.map(([slug, sources_checked, data_checks = []]) => ({ slug, sources_checked, data_checks })) });
const block = { field: 'absences_home', ours: 'apt', found: 'out', source: 'fotmob', severity: 'blocking' };
const validators = ['v1', 'v2', 'v3'].map((v, i) => val(v, [
  ['ok', src], ['incomplete', i === 2 ? src.slice(1) : src], ['disputed', src, i === 0 ? [block] : []], ['stale', src, i === 0 ? [block] : []],
]));
const resolutions = [{ slug: 'stale', field: 'absences_home', found: 'out', resolved_value: 'out', source: 'club' }];
const slugs = ['ok', 'incomplete', 'disputed', 'stale'];
save('golden-validate.json', { slugs, validators, resolutions, expected: validateDossier(slugs, validators, { resolutions }) });
