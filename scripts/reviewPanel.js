#!/usr/bin/env node
/**
 * Panelul de review pentru /bets: dosarul validat (etapa 1), voturile oarbe
 * (etapa 2) și decizia (etapa 3), plus biletul „sigur" din ce a trecut.
 *
 *   node scripts/reviewPanel.js --date=2026-12-10 [--dir=data/external] [--markdown]
 *
 * Citește din --dir:
 *   picks-<data>.json              [{ slug, selection, prob, odds, label }] — pick-urile motorului
 *   review-<data>-v*.json          validatorii (etapa 1)
 *   review-<data>-resolutions.json disputele rezolvate din sursa primară (opțional)
 *   vote-<data>-a*.json            votanții (etapa 2)
 * Fără fișiere de vot, raportează doar starea dosarului.
 */
import fs from 'node:fs';
import path from 'node:path';
import { validateDossier, reconcile, buildSafeSlip } from '../src/bot/reviewPanel.js';

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  // Doar primul „=" separă cheia: o cale cu „=" în ea rămâne întreagă.
  const s = a.replace(/^--/, '');
  const i = s.indexOf('=');
  return i < 0 ? [s, true] : [s.slice(0, i), s.slice(i + 1)];
}));
const date = args.date;
if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
  console.error('usage: node scripts/reviewPanel.js --date=YYYY-MM-DD [--dir=data/external] [--markdown]');
  process.exit(2);
}
if (args.dir !== undefined && (typeof args.dir !== 'string' || !args.dir)) {
  console.error('--dir cere o cale: --dir=data/external');
  process.exit(2);
}
const dir = args.dir ?? 'data/external';
const read = (f) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  } catch (err) {
    console.error(`nu pot citi ${path.join(dir, f)}: ${err.message}`);
    process.exit(1);
  }
};
const readList = (f) => {
  const x = read(f);
  if (!Array.isArray(x)) {
    console.error(`${path.join(dir, f)} trebuie să fie o listă JSON ([...]), nu ${typeof x}`);
    process.exit(1);
  }
  return x;
};
const files = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
// Ordinea contează: la reluări câștigă ultimul fișier, deci v10 trebuie să vină
// după v9, nu între v1 și v2 (sortarea lexicografică le amestecă).
const fileNo = (f) => Number(/(\d+)\.json$/.exec(f)?.[1] ?? 0);
// Un fișier fără nume (sau care nu e obiect) s-ar comasa sub `undefined` și ar
// număra ca agent în plus la `stage`: îl refuzăm explicit.
const pickFiles = (re, nameKey, listKey) => files.filter((f) => re.test(f)).sort((a, b) => fileNo(a) - fileNo(b)).map((f) => {
  const x = read(f);
  if (!x || typeof x !== 'object' || Array.isArray(x) || typeof x[nameKey] !== 'string' || !x[nameKey]) {
    console.error(`${path.join(dir, f)} trebuie să fie un obiect JSON cu "${nameKey}" (ex. { "${nameKey}": "..." })`);
    process.exit(1);
  }
  // O listă care nu e array (ex. "predictions": { ... }) s-ar pierde tacit.
  if (x[listKey] !== undefined && !Array.isArray(x[listKey])) {
    console.error(`${path.join(dir, f)}: "${listKey}" trebuie să fie o listă JSON ([...])`);
    process.exit(1);
  }
  return x;
});

const picks = files.includes(`picks-${date}.json`) ? readList(`picks-${date}.json`) : [];
// Fără slug sau selecție, pick-ul n-ar intra niciodată în dosar / grilă: stadiul
// ar rămâne blocat pe awaiting_validation / awaiting_votes, cu motivul greșit.
const nonEmpty = (s) => typeof s === 'string' && s.trim() !== '';
const badPick = picks.findIndex((p) => !p || typeof p !== 'object' || Array.isArray(p) || !nonEmpty(p.slug) || !nonEmpty(p.selection));
if (badPick >= 0) {
  console.error(`${path.join(dir, `picks-${date}.json`)}: intrarea ${badPick} trebuie să fie un obiect { slug, selection, prob, odds }, cu slug și selection nevide`);
  process.exit(1);
}
const validators = pickFiles(new RegExp(`^review-${date}-v\\d+\\.json$`), 'validator', 'matches');
const resolutions = files.includes(`review-${date}-resolutions.json`) ? readList(`review-${date}-resolutions.json`) : [];
const votes = pickFiles(new RegExp(`^vote-${date}-a\\d+\\.json$`), 'voter', 'predictions');

const slugs = [...new Set([...picks.map((p) => p.slug), ...validators.flatMap((v) => (v.matches ?? []).filter((m) => m && typeof m === 'object').map((m) => m.slug))])];
const dossier = validateDossier(slugs, validators, { resolutions });
// Reconcilierea rulează și fără voturi: un pick invalid se vede (awaiting_picks)
// înainte de a lansa votanții, nu abia după ce au votat.
const reconciled = reconcile(picks, votes, { dossier });
const decision = votes.length ? reconciled : { rows: [], panel_suggestions: [] };

const safeLegs = decision.rows
  .filter((r) => r.verdict === 'confirmed' && Number.isFinite(r.odds) && r.final_prob !== null)
  .map((r) => ({ slug: r.slug, selection: r.selection, label: r.label, prob: r.final_prob, odds: r.odds }));
// Votanții rulează în paralel: până nu au scris toți trei, decizia e provizorie.
// Se numără votanții care au votat efectiv fiecare meci validat din pick-uri,
// nu doar numele de fișiere: un fișier gol sau parțial nu încheie votul.
const votersOn = (slug) => new Set(votes
  .filter((v) => (v.predictions ?? []).some((p) => p && typeof p === 'object' && p.slug === slug))
  .map((v) => v.voter)).size;
const pickSlugs = [...new Set(picks.map((p) => p.slug))];
// Un pick pe un meci încă disputed / stale_pick / incomplete așteaptă rezolvarea
// și revalidarea: decizia nu e finală până nu trece și el (sau nu e scos din picks).
const unvalidated = pickSlugs.filter((s) => dossier[s]?.status !== 'validated');
// `insufficient_votes` nu e o decizie: o grilă fără linia pick-ului cere un vot refăcut.
const pendingSlugs = [...new Set([
  ...pickSlugs.filter((s) => dossier[s]?.status === 'validated' && votersOn(s) < 3),
  ...decision.rows.filter((r) => r.verdict === 'insufficient_votes').map((r) => r.slug),
])];
// `invalid_pick` cere corectarea picks-<data>.json: biletul sigur s-ar compune
// altfel fără un leg care, corectat, poate intra în el.
const invalidPicks = reconciled.rows.filter((r) => r.verdict === 'invalid_pick');
// Fără picks-<data>.json (sau cu o listă goală) nu există ce decide: „decided"
// cu zero rânduri ar ascunde un fișier uitat (biletul sigur n-ar avea din ce să
// se compună).
const hasPicks = picks.length > 0;
const stage = new Set(validators.map((v) => v.validator)).size < 3 ? 'awaiting_validators'
  : unvalidated.length ? 'awaiting_validation'
    : !hasPicks || invalidPicks.length ? 'awaiting_picks'
      : new Set(votes.map((v) => v.voter)).size < 3 || pendingSlugs.length ? 'awaiting_votes' : 'decided';
// Biletul sigur se compune doar din decizia finală, nu din una provizorie.
const safe = stage === 'decided'
  ? buildSafeSlip(safeLegs)
  : { slip: null, reason: `decizie provizorie (${stage}) — biletul sigur se compune după validarea tuturor meciurilor și toți votanții` };

const out = {
  date,
  stage,
  counts: {
    picks: picks.length,
    validators: new Set(validators.map((v) => v.validator)).size,
    votes: new Set(votes.map((v) => v.voter)).size,
    validator_files: validators.length,
    vote_files: votes.length,
  },
  // Înainte de vot decizia e goală: pick-urile invalide se listează separat,
  // ca `awaiting_picks` să spună și ce intrare trebuie corectată.
  invalid_picks: invalidPicks.map((r) => ({ slug: r.slug, selection: r.selection, reason: r.reason })),
  dossier, decision, safe_slip: safe,
};

if (!args.markdown) {
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
} else {
  const pct = (x) => (x === null || x === undefined ? '—' : `${Math.round(x * 100)}%`);
  const cell = (x) => String(x ?? '—').replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const L = [`## Panel de review — ${date} (${out.stage})`, ''];
  L.push(`Validatori: ${out.counts.validators} · votanți: ${out.counts.votes} · pick-uri: ${picks.length}`, '');
  L.push('### Etapa 1 — dosarul de date', '', '| Meci | Stare | Detaliu |', '|---|---|---|');
  for (const [slug, d] of Object.entries(dossier)) L.push(`| ${cell(slug)} | ${d.status} | ${cell(d.reason)} |`);
  if (out.invalid_picks.length) {
    L.push('', '**Pick-uri invalide** (corectează picks-<data>.json):');
    for (const r of out.invalid_picks) L.push(`- ${r.slug}: ${r.selection} — ${r.reason}`);
  }
  if (votes.length) {
    L.push('', '### Etapa 2–3 — vot orb și decizie', '', '| Meci | Pick | Cotă | Noi | Votanți | Final | EV | Verdict |', '|---|---|---|---|---|---|---|---|');
    for (const r of decision.rows) {
      L.push(`| ${cell(r.slug)} | ${cell(r.label)} | ${r.odds ?? '—'} | ${pct(r.our_prob)} | ${r.votes.map((b) => `${cell(b.voter)} ${pct(b.prob)}`).join(', ')} | ${pct(r.final_prob)} | ${r.ev === null ? '—' : `${(r.ev * 100).toFixed(1)}%`} | **${r.verdict}** — ${cell(r.reason)} |`);
    }
    if (decision.panel_suggestions.length) {
      L.push('', '**Găsite de votanți, nu de noi** (trec întâi prin motor și pragul de cotă):');
      for (const s of decision.panel_suggestions) L.push(`- ${s.slug}: ${s.selection} — ${s.voters.join(', ')}, median ${pct(s.median_prob)}`);
    }
    L.push('', '### Biletul sigur (leguri ≥ 80%, fiecare la cotă corectă)');
    L.push(safe.slip
      ? `${safe.slip.legs.map((l) => `${l.label} @${l.odds}`).join(' + ')} → cotă ${safe.slip.odds}, șansă ${pct(safe.slip.prob)}, EV ${safe.slip.ev_pct}%`
      : `_${safe.reason}_`);
  }
  process.stdout.write(`${L.join('\n')}\n`);
}
