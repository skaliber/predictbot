#!/usr/bin/env node
/**
 * Panelul de review pentru /bets: dosarul validat (etapa 1), voturile oarbe
 * (etapa 2) și decizia (etapa 3), plus biletul „sigur" din ce a trecut.
 *
 *   node scripts/reviewPanel.js --date=2026-12-10 --pipeline=data/pipeline/2026-12-10 [--dir=data/external] [--detail=<matchDetail.json>[,<alt.json>]] [--target=1.5,1.7|off] [--markdown]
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
import { withLab } from '../src/lib/labStore.js';
import { matchIndex, matchCells, byKickoff } from '../src/lib/matchInfo.js';
import { validateDossier, reconcile, buildSafeBuilders, granularGate, isGoalsSelection, voteGrid } from '../src/bot/reviewPanel.js';
import { breakEvenOdds } from '../src/bot/slipValue.js';
import { sideOf } from '../src/bot/externalCheck.js';
import { picksCoverage, explainUnpicked } from '../src/bot/matchPipeline.js';
import { pickReasons, sieveReason } from '../src/bot/pickReasons.js';
import { tierInfoFromDetail } from '../src/bot/dataTier.js';

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  // Doar primul „=" separă cheia: o cale cu „=" în ea rămâne întreagă.
  const s = a.replace(/^--/, '');
  const i = s.indexOf('=');
  return i < 0 ? [s, true] : [s.slice(0, i), s.slice(i + 1)];
}));
const date = args.date;
if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
  console.error('usage: node scripts/reviewPanel.js --date=YYYY-MM-DD --pipeline=data/pipeline/<data> | --no-pipeline [--dir=data/external] [--detail=a.json,b.json] [--cross=cross.json] [--target=1.5,1.7|off] [--grid] [--markdown]');
  process.exit(2);
}
if (args.dir !== undefined && (typeof args.dir !== 'string' || !args.dir)) {
  console.error('--dir cere o cale: --dir=data/external');
  process.exit(2);
}
const dir = args.dir ?? 'data/external';
if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
  console.error(`directorul panelului nu există: ${dir}`);
  process.exit(2);
}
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
const pickFiles = (re, nameKey, listKey, skip = []) => files.filter((f) => re.test(f) && !skip.includes(f)).sort((a, b) => fileNo(a) - fileNo(b)).map((f) => {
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

const allPicks = files.includes(`picks-${date}.json`) ? readList(`picks-${date}.json`) : [];
// Fără slug sau selecție, pick-ul n-ar intra niciodată în dosar / grilă: stadiul
// ar rămâne blocat pe awaiting_validation / awaiting_votes, cu motivul greșit.
const nonEmpty = (s) => typeof s === 'string' && s.trim() !== '';
const badPick = allPicks.findIndex((p) => !p || typeof p !== 'object' || Array.isArray(p) || !nonEmpty(p.slug) || !nonEmpty(p.selection));
if (badPick >= 0) {
  console.error(`${path.join(dir, `picks-${date}.json`)}: intrarea ${badPick} trebuie să fie un obiect { slug, selection, prob, odds }, cu slug și selection nevide`);
  process.exit(1);
}
// Lista scurtă a consiliului (shortlist-<data>.json, scrisă de council --merge):
// la panel și în buildere merg doar pick-urile ei (cel mult 6) și rezervele.
// `--all` ignoră lista scurtă, explicit.
let shortlist = null;
if (!args.all && files.includes(`shortlist-${date}.json`)) {
  const sl = read(`shortlist-${date}.json`);
  shortlist = [...(sl.picks ?? []), ...(sl.reserves ?? [])].filter((p) => p && p.slug && p.selection);
}
const shortKeys = shortlist ? new Set(shortlist.map((p) => `${p.slug}|${p.selection}`)) : null;
const picks = shortKeys ? allPicks.filter((p) => shortKeys.has(`${p.slug}|${p.selection}`)) : allPicks;
if (shortKeys && picks.length < shortKeys.size) {
  const have = new Set(picks.map((p) => `${p.slug}|${p.selection}`));
  console.error(`shortlist-${date}.json: ${[...shortKeys].filter((k) => !have.has(k)).join(', ')} lipsesc din picks-${date}.json — rulează council --merge --write`);
  process.exit(1);
}
// --grid: cheile grilei de vot (aceleași pentru toți votanții), apoi ieșire.
if (args.grid) {
  process.stdout.write(`${JSON.stringify(voteGrid(picks))}\n`);
  process.exit(0);
}
// Gate-ul pipeline-ului (scripts/matchPipeline.js): fără toate etapele făcute pe
// fiecare meci, panelul nu pornește. Pick-urile le scrie selectorul; fiecare
// candidat al matricei care lipsește din ele trebuie să aibă motivul selectorului
// (selector-<data>.json), altfel e o scăpare și panelul se oprește.
// Excepția trebuie cerută explicit (--no-pipeline) și apare în raport.
if (args.pipeline === undefined && !args['no-pipeline']) {
  console.error(`lipsește --pipeline=data/pipeline/${date} (sau --no-pipeline, explicit): fiecare meci trebuie să treacă prin pipeline`);
  process.exit(2);
}
let pipelineCoverage = null;
if (typeof args.pipeline === 'string') {
  const pdir = args.pipeline;
  let index;
  try { index = JSON.parse(fs.readFileSync(path.join(pdir, 'index.json'), 'utf8')); } catch (err) {
    console.error(`nu pot citi ${path.join(pdir, 'index.json')}: ${err.message} — rulează întâi scripts/matchPipeline.js`);
    process.exit(1);
  }
  if (!index.gate?.complete) {
    console.error(`pipeline incomplet: ${index.gate?.incomplete ?? '?'} meciuri cu etape lipsă — panelul nu pornește:`);
    for (const b of index.gate?.blocking ?? []) console.error(`  ${b.slug} · ${b.stage}: ${b.reason}`);
    process.exit(3);
  }
  const records = index.matches.map((m) => JSON.parse(fs.readFileSync(path.join(pdir, `${m.slug}.json`), 'utf8')));
  const selector = files.includes(`selector-${date}.json`) ? read(`selector-${date}.json`) : null;
  pipelineCoverage = explainUnpicked(picksCoverage(allPicks, records), selector);
  const unexplained = pipelineCoverage.unpicked.filter((u) => !u.explained);
  if (unexplained.length) {
    console.error(`${unexplained.length} candidați ai pipeline-ului lipsesc din picks-${date}.json fără motiv de la selector:`);
    for (const u of unexplained) console.error(`  ${u.slug} · ${u.selection} (${u.kind}): ${u.reason}`);
    console.error('rulează marketSelector --write pe aceleași date, sau adaugă pick-ul și raportează-l ca abatere');
    process.exit(3);
  }
}
// Valoarea pe o piață fără dovadă walk-forward (selectorul o marchează `unvalidated`)
// nu se promovează: rămâne în `value_unvalidated`, arătată separat.
const unvalidatedKeys = new Set(picks.filter((p) => p.unvalidated === true).map((p) => `${p.slug}|${p.selection}`));
const validators = pickFiles(new RegExp(`^review-${date}-v\\d+\\.json$`), 'validator', 'matches');
const resolutions = files.includes(`review-${date}-resolutions.json`) ? readList(`review-${date}-resolutions.json`) : [];
// Un vot dat înainte de ultima validare / rezolvare a fost dat pe date care
// între timp s-au schimbat: nu se numără, votantul votează din nou.
const mtime = (f) => fs.statSync(path.join(dir, f)).mtimeMs;
const dataFiles = files.filter((f) => new RegExp(`^review-${date}-(v\\d+|resolutions)\\.json$`).test(f));
const dataTime = dataFiles.length ? Math.max(...dataFiles.map(mtime)) : 0;
const voteRe = new RegExp(`^vote-${date}-a\\d+\\.json$`);
const staleVotes = files.filter((f) => voteRe.test(f) && mtime(f) < dataTime);
const votes = pickFiles(voteRe, 'voter', 'predictions', staleVotes);

const slugs = [...new Set([...picks.map((p) => p.slug), ...validators.flatMap((v) => (v.matches ?? []).filter((m) => m && typeof m === 'object').map((m) => m.slug))])];
const dossier = validateDossier(slugs, validators, { resolutions });
// Reconcilierea rulează și fără voturi: un pick invalid se vede (awaiting_picks)
// înainte de a lansa votanții, nu abia după ce au votat.
const reconciled = reconcile(picks, votes, { dossier });
const decision = votes.length ? reconciled : { rows: [], panel_suggestions: [] };

// Legurile pe goluri fără granular utilizabil (matchDetail --detail) nu intră în buildere.
let detail = null;
if (args.detail !== undefined) {
  // Mai multe fișiere (pick-uri pe zile diferite): --detail=a.json,b.json — se comasează.
  detail = { matches: {} };
  const detailFiles = typeof args.detail === 'string' ? args.detail.split(',').filter(Boolean) : [];
  if (!detailFiles.length) {
    console.error('--detail cere cel puțin un fișier: --detail=detail.json[,alt.json]');
    process.exit(2);
  }
  for (const f of detailFiles) {
    try { Object.assign(detail.matches, withLab(JSON.parse(fs.readFileSync(f, 'utf8')).matches, f)); } catch (err) {
      console.error(`nu pot citi --detail=${f}: ${err.message}`);
      process.exit(1);
    }
  }
}
// Sigurele se judecă pe șansă (≥ 80% în buildSafeBuilders), nu pe pragul cotei:
// un leg de 85% la cota 1.14 (EV negativ) iese „dropped" / „half_stake" la valoare,
// dar intră în builder cu nota de marjă. Doar voturile complete contează, iar
// orice leg sigur (și „confirmed") cere majoritatea votanților ≥ 80%: mediana cu noi
// plus un singur votant mare n-ajunge (78/79/95 + noi 90 → median 85, dar nu e sigur).
const SAFE_VERDICTS = new Set(['confirmed', 'half_stake', 'dropped']);
const SAFE_MIN = 0.8;
const votersSafe = (r) => {
  const v = (r.votes ?? []).filter((b) => Number.isFinite(b.prob));
  return v.length > 0 && v.filter((b) => b.prob >= SAFE_MIN).length * 2 > v.length;
};
// --cross=<crossCheck.json>: pick-urile scoase de a doua opinie (rotație: echipa joacă cu
// rezervele) nu intră nici la valoare, nici în buildere. Doar 1X2 pe partea aceea; golurile rămân.
let crossOut = [];
let crossUnverified = [];
if (args.cross !== undefined) {
  if (typeof args.cross !== 'string' || !args.cross) {
    console.error('--cross cere fișierul JSON scris de crossCheck: --cross=cross.json');
    process.exit(2);
  }
  try {
    const cj = JSON.parse(fs.readFileSync(args.cross, 'utf8'));
    crossOut = cj.external_excluded ?? [];
    // Meciurile rămase neverificate (presă / lot necitite, ex. lot nepublicat) nu intră în panel.
    crossUnverified = Array.isArray(cj.unverified) ? cj.unverified : [];
  } catch (err) {
    console.error(`nu pot citi --cross=${args.cross}: ${err.message}`);
    process.exit(1);
  }
}
const blockedBy = (r) => crossUnverified.includes(r.slug) || crossOut.find((x) => x.slug === r.slug && !isGoalsSelection(r.selection)
  && (x.side ? sideOf(r.selection) === x.side : x.selection === r.selection));
const crossBlocked = decision.rows.filter((r) => blockedBy(r));
const blockedKeys = new Set(crossBlocked.map((r) => `${r.slug}|${r.selection}`));
// Granularul se verifică pe toate rândurile care pot ajunge la valoare sau în buildere;
// majoritatea votanților se cere abia la builder (valoarea are regula ei: confirmed + EV > 0).
const gate = granularGate(decision.rows
  .filter((r) => SAFE_VERDICTS.has(r.verdict) && Number.isFinite(r.odds) && r.final_prob !== null && !blockedKeys.has(`${r.slug}|${r.selection}`))
  .map((r) => ({ slug: r.slug, selection: r.selection, label: r.label, prob: r.final_prob, odds: r.odds, verdict: r.verdict })), detail);
const votersOk = new Set(decision.rows.filter(votersSafe).map((r) => `${r.slug}|${r.selection}`));
// Fără --detail, legurile pe goluri n-au fost verificate pe granular: builderele
// nu se compun cu ele (1X2 trec). Cu --detail, cele scoase nu intră nici la valoare.
const goalsUnchecked = gate.unchecked ? gate.kept.filter((l) => isGoalsSelection(l.selection)) : [];
const safeCandidates = (gate.unchecked ? gate.kept.filter((l) => !isGoalsSelection(l.selection)) : gate.kept)
  .filter((l) => votersOk.has(`${l.slug}|${l.selection}`));
// Pentru afișare: doar rândurile care chiar puteau fi valoare (confirmed) sau leg sigur
// (majoritatea votanților ≥ 80%) — un „dropped" de 50% nu e „reținut de granular".
const confirmedKeys = new Set(decision.rows.filter((r) => r.verdict === 'confirmed').map((r) => `${r.slug}|${r.selection}`));
const relevant = (l) => votersOk.has(`${l.slug}|${l.selection}`) || confirmedKeys.has(`${l.slug}|${l.selection}`);
const gateDropped = new Set([...gate.dropped, ...goalsUnchecked].map((d) => `${d.slug}|${d.selection}`));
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
// Valoarea are prioritate: pick-urile confirmate cu EV > 0, după EV.
// Valoare reținută de gate: confirmate cu EV > 0, dar fără granular utilizabil.
const valueHeldRows = decision.rows.filter((r) => r.verdict === 'confirmed' && Number.isFinite(r.ev) && r.ev > 0
  && gateDropped.has(`${r.slug}|${r.selection}`));
const valueHeld = valueHeldRows.length;
const valueAll = decision.rows
  .filter((r) => r.verdict === 'confirmed' && Number.isFinite(r.ev) && r.ev > 0 && !gateDropped.has(`${r.slug}|${r.selection}`)
    && !blockedKeys.has(`${r.slug}|${r.selection}`))
  .sort((a, b) => b.ev - a.ev)
  .map((r) => ({ slug: r.slug, selection: r.selection, label: r.label, odds: r.odds, prob: r.final_prob, ev_pct: Math.round(r.ev * 1000) / 10 }));
const valueBets = valueAll.filter((v) => !unvalidatedKeys.has(`${v.slug}|${v.selection}`));
const valueUnvalidated = valueAll.filter((v) => unvalidatedKeys.has(`${v.slug}|${v.selection}`));
// Legurile sigure fără cotă: buildSafeBuilders le sare (fără cotă nu există bilet), dar
// le arătăm cu cota minimă de la care merită (break-even), ca utilizatorul să citească cota la casă.
const safeUnpriced = decision.rows
  .filter((r) => r.final_prob !== null && r.final_prob >= SAFE_MIN && !Number.isFinite(r.odds) && votersSafe(r)
    && !blockedKeys.has(`${r.slug}|${r.selection}`) && (!isGoalsSelection(r.selection) || (detail && ['predictcamp', 'scores24'].includes(detail.matches?.[r.slug]?.granular_source))))
  .map((r) => ({ slug: r.slug, selection: r.selection, label: r.label, prob: r.final_prob, break_even_odds: breakEvenOdds(r.final_prob) }));
// Un pick poate fi și single de valoare, și leg de builder: rămâne în ambele (cele
// două secțiuni se judecă separat), dar se semnalează — expunerea pe acel rezultat se adună.
const valueKeys = new Set(stage === 'decided' ? valueBets.map((v) => `${v.slug}|${v.selection}`) : []);
const safeLegs = safeCandidates;
// Biletul sigur se compune doar din decizia finală, nu din una provizorie.
// Ținta de cotă pe builder (12 dec 2026: „a × b × c pe la 1.5–1.7"): --target=1.5,1.7 implicit,
// --target=off revine la compunerea veche (în ordinea legurilor).
let targetOdds = [1.5, 1.7];
if (args.target !== undefined) {
  if (args.target === 'off') targetOdds = null;
  else {
    targetOdds = String(args.target).split(',').map(Number);
    if (targetOdds.length !== 2 || !targetOdds.every((x) => x > 1) || targetOdds[1] < targetOdds[0]) {
      console.error('--target cere două cote: --target=1.5,1.7 (sau --target=off)');
      process.exit(2);
    }
  }
}
const safe = stage === 'decided'
  ? buildSafeBuilders(safeLegs, { targetOdds })
  : { builders: [], leftover: [], reason: `decizie provizorie (${stage}) — builderele sigure se compun după validarea tuturor meciurilor și toți votanții` };
// Motivele din date (src/bot/pickReasons.js, fără LLM): pe fiecare leg de builder, și
// „de ce a ajuns în sită" pe fiecare pick supus votului. Presa vine din scores24-<data>.json.
const external = files.includes(`scores24-${date}.json`) ? (read(`scores24-${date}.json`)?.matches ?? {}) : {};
const pickByKey = new Map(allPicks.map((p) => [`${p.slug}|${p.selection}`, p]));
const rowByKey = new Map(decision.rows.map((r) => [`${r.slug}|${r.selection}`, r]));
const reasonsFor = (slug, selection) => pickReasons({ selection, detail: detail?.matches?.[slug] ?? null,
  pick: pickByKey.get(`${slug}|${selection}`) ?? null, panel: rowByKey.get(`${slug}|${selection}`) ?? null, external: external[slug] ?? null });
for (const b of safe.builders) {
  for (const l of b.legs) Object.assign(l, reasonsFor(l.slug, l.selection));
}
const inBuilder = new Map(safe.builders.flatMap((b) => b.legs.map((l) => [`${l.slug}|${l.selection}`, b.id])));
const sieve = picks.map((p) => {
  const k = `${p.slug}|${p.selection}`;
  const r = rowByKey.get(k);
  return { slug: p.slug, selection: p.selection, label: p.label, odds: parseFloat(p.odds) || null, prob: p.prob ?? null,
    verdict: r?.verdict ?? null, final_prob: r?.final_prob ?? null, builder: inBuilder.get(k) ?? null,
    why: sieveReason({ selection: p.selection, detail: detail?.matches?.[p.slug] ?? null, pick: p, external: external[p.slug] ?? null, dataTier: detail?.matches?.[p.slug] ? tierInfoFromDetail(detail.matches[p.slug]) : null }) };
});

const out = {
  date,
  stage,
  // null = rulat cu --no-pipeline: pick-urile n-au fost verificate față de matrice.
  pipeline: pipelineCoverage ? { ok: pipelineCoverage.ok, unpicked: pipelineCoverage.unpicked, extra: pipelineCoverage.extra } : null,
  counts: {
    picks: picks.length,
    validators: new Set(validators.map((v) => v.validator)).size,
    votes: new Set(votes.map((v) => v.voter)).size,
    validator_files: validators.length,
    vote_files: votes.length,
  },
  // Înainte de vot decizia e goală: pick-urile invalide se listează separat,
  // ca `awaiting_picks` să spună și ce intrare trebuie corectată.
  // Voturi date înainte de ultima validare/rezolvare: ignorate, se votează din nou.
  stale_votes: staleVotes,
  invalid_picks: invalidPicks.map((r) => ({ slug: r.slug, selection: r.selection, reason: r.reason })),
  dossier, decision,
  value_bets: stage === 'decided' ? valueBets : [],
  // Piețe nevalidate (handicap, cornere, totaluri pe echipă, DNB): confirmate cu EV > 0, dar nepromovate.
  value_unvalidated: stage === 'decided' ? valueUnvalidated : [],
  // Sigure (≥ 80%, majoritatea votanților) fără cotă: nu intră în buildere până nu se citește cota.
  safe_unpriced: stage === 'decided' ? safeUnpriced : [],
  safe_builders: safe,
  target_odds: targetOdds,
  // Lista supusă votului, cu motivul (din date și presă) pentru care a ajuns acolo.
  sieve,
  // scoase de crossCheck (rotație) — fără 1X2 pe echipa cu rezervele
  cross_excluded: crossBlocked.map((r) => ({ slug: r.slug, selection: r.selection, label: r.label,
    reason: crossUnverified.includes(r.slug) ? 'unverified' : 'rotation' })),
  cross_checked: args.cross !== undefined,
  // Fără --cross, valoarea și builderele nu au trecut prin excluderile de rotație: provizorii.
  provisional_no_cross: stage === 'decided' && args.cross === undefined,
  // Sugestiile votanților, fără meciurile rămase neverificate sau pick-urile scoase pentru rotație.
  panel_suggestions: decision.panel_suggestions.filter((s) => !blockedBy(s)),
  value_held_by_gate: (stage === 'decided' ? valueHeldRows : []).map((r) => ({ slug: r.slug, selection: r.selection, label: r.label })),
  // Doar legurile care chiar au intrat într-un builder (nu leftover / sub 80% la mediană).
  value_also_in_builders: safe.builders.flatMap((b) => b.legs).filter((l) => valueKeys.has(`${l.slug}|${l.selection}`)).map((l) => ({ slug: l.slug, selection: l.selection })),
  granular_gate: { unchecked: gate.unchecked, dropped: gate.dropped.filter(relevant), goals_unchecked: goalsUnchecked.filter(relevant).map((l) => ({ slug: l.slug, selection: l.selection, label: l.label })) },
};

if (!args.markdown) {
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
} else {
  const pct = (x) => (x === null || x === undefined ? '—' : `${Math.round(x * 100)}%`);
  const cell = (x) => String(x ?? '—').replace(/\|/g, '\\|').replace(/\n/g, ' ');
  // Regula de prezentare: fiecare tabel are „Ora (RO) | Liga | Meci" (src/lib/matchInfo.js),
  // din fișa matchDetail (--detail). Fără ea, numele vine din etichetă, ora și liga sunt „—".
  const idx = matchIndex(detail);
  const mc = (slug, label) => matchCells(slug, idx, label);
  const head3 = (slug, label) => { const c = mc(slug, label); return `${cell(c.when)} | ${cell(c.league)} | ${cell(c.name)}`; };
  const sel = (r) => r.selection ?? r.label;
  // Eticheta pick-ului dă numele meciului când --detail lipsește sau nu-l are: niciodată slug-ul.
  const labelOf = new Map(picks.map((p) => [p.slug, p.label]));
  const sorted = (rows) => [...rows].sort(byKickoff(idx));
  const L = [`## Panel de review — ${date} (${out.stage})`, ''];
  L.push(`Validatori: ${out.counts.validators} · votanți: ${out.counts.votes} · pick-uri: ${picks.length}`, '');
  if (!detail) L.push('_fără --detail: ora și liga lipsesc din tabele (rulează cu --detail=<matchDetail.json>)_', '');
  if (out.stale_votes.length) L.push(`**Voturi ignorate** (date înainte de ultima validare/rezolvare — se votează din nou): ${out.stale_votes.join(', ')}`, '');
  L.push('### Etapa 1 — dosarul de date', '', '| Ora (RO) | Liga | Meci | Stare | Detaliu |', '|---|---|---|---|---|');
  for (const { slug, d } of sorted(Object.entries(dossier).map(([slug, d]) => ({ slug, d })))) L.push(`| ${head3(slug, labelOf.get(slug))} | ${d.status} | ${cell(d.reason)} |`);
  if (out.invalid_picks.length) {
    L.push('', '**Pick-uri invalide** (corectează picks-<data>.json):');
    for (const r of out.invalid_picks) L.push(`- ${cell(mc(r.slug, r.label ?? labelOf.get(r.slug)).name)}: ${r.selection} — ${r.reason}`);
  }
  if (votes.length) {
    L.push('', '### Etapa 2–3 — vot orb și decizie', '', '| Ora (RO) | Liga | Meci | Pick | Cotă | Noi | Votanți | Final | EV | Verdict |', '|---|---|---|---|---|---|---|---|---|---|');
    for (const r of sorted(decision.rows)) {
      L.push(`| ${head3(r.slug, r.label)} | ${cell(sel(r))} | ${r.odds ?? '—'} | ${pct(r.our_prob)} | ${r.votes.map((b) => `${cell(b.voter)} ${pct(b.prob)}`).join(', ')} | ${pct(r.final_prob)} | ${r.ev === null ? '—' : `${(r.ev * 100).toFixed(1)}%`} | **${r.verdict}** — ${cell(r.reason)} |`);
    }
    if (out.panel_suggestions.length) {
      L.push('', '**Găsite de votanți, nu de noi** (trec întâi prin motor și pragul de cotă):', '', '| Ora (RO) | Liga | Meci | Pick | Votanți | Mediană |', '|---|---|---|---|---|---|');
      for (const s of sorted(out.panel_suggestions)) L.push(`| ${head3(s.slug, labelOf.get(s.slug))} | ${cell(s.selection)} | ${s.voters.join(', ')} | ${pct(s.median_prob)} |`);
    }
    if (out.cross_excluded.length) {
      L.push('', '**Scoase de a doua opinie** (rotație: fără 1X2 / dublă șansă pe echipa cu rezervele; neverificat: presa / lotul necitite):', '', '| Ora (RO) | Liga | Meci | Pick | Motiv |', '|---|---|---|---|---|');
      for (const r of sorted(out.cross_excluded)) L.push(`| ${head3(r.slug, r.label)} | ${cell(sel(r))} | ${r.reason === 'unverified' ? 'neverificat' : 'rotație'} |`);
    } else if (!out.cross_checked) L.push('', '_fără --cross: excluderile din crossCheck (rotație) nu sunt aplicate — rulează cu --cross=<crossCheck.json>_');
    L.push('', '### Valoare — prioritate (confirmate de panel, EV > 0)');
    if (out.value_bets.length) {
      L.push('', '| Ora (RO) | Liga | Meci | Pick | Cotă | Șansă | EV |', '|---|---|---|---|---|---|---|');
      for (const v of sorted(out.value_bets)) L.push(`| ${head3(v.slug, v.label)} | ${cell(sel(v))} | ${v.odds} | ${pct(v.prob)} | +${v.ev_pct}% |`);
      if (out.value_held_by_gate.length) L.push('');
      for (const h of out.value_held_by_gate) L.push(`- _reținut de granular: ${cell(h.label ?? h.selection)} — confirmat cu EV > 0, dar fără granular utilizabil (vezi la Sigure)_`);
      const both = out.value_also_in_builders;
      if (both.length) L.push('', `_⚠️ și leg în builderele sigure: ${both.map((v) => `${cell(mc(v.slug, labelOf.get(v.slug)).name)} (${cell(v.selection)})`).join(', ')} — miza pe același rezultat se adună; spune-o utilizatorului_`);
    } else {
      L.push(stage !== 'decided' ? `_decizie provizorie (${stage})_`
        : valueHeld ? `_niciun pick de valoare care să treacă de granular (${valueHeld} reținute — vezi mai jos, la Sigure)_`
          : '_niciun pick de valoare confirmat_');
    }
    if (out.value_unvalidated.length) {
      L.push('', '**Umbră — piețe nevalidate** (confirmate, EV > 0, dar fără dovadă walk-forward: se notează, nu se joacă ca valoare):', '', '| Ora (RO) | Liga | Meci | Pick | Cotă | Șansă | EV |', '|---|---|---|---|---|---|---|');
      for (const v of sorted(out.value_unvalidated)) L.push(`| ${head3(v.slug, v.label)} | ${cell(sel(v))} | ${v.odds} | ${pct(v.prob)} | +${v.ev_pct}% |`);
    }
    L.push('', '### Sigure — buildere de 2–3 (leguri ≥ 80%, majoritatea votanților ≥ 80%; EV negativ doar notat)');
    if (out.provisional_no_cross) L.push('_⚠️ PROVIZORIU: fără --cross, rotația și meciurile neverificate nu sunt scoase — nu prezenta builderele ca finale_');
    const shownUnchecked = goalsUnchecked.filter(relevant);
    if (shownUnchecked.length) L.push(`_⚠️ fără --detail: legurile pe goluri (${shownUnchecked.map((l) => cell(l.label ?? l.selection)).join(', ')}) nu intră nici în buildere, nici la valoare, până nu rulezi cu --detail=<matchDetail.json>_`);
    else if (gate.unchecked) L.push('_fără --detail: niciun leg pe goluri de verificat_');
    for (const d of gate.dropped.filter(relevant)) L.push(`- scos (fără granular utilizabil): ${cell(d.label ?? d.selection)} — ${d.reason}`);
    if (safe.builders.length) {
      for (const b of safe.builders) {
        L.push('', `**Builder ${b.id}** → cotă ${b.odds}${b.target ? ` (țintă ${b.target[0]}–${b.target[1]})` : ''}, șansă ${pct(b.prob)}` + (b.margin_note ? ` — _${b.margin_note}_` : `, EV +${b.ev_pct}%`), '');
        if (b.target_note) L.push(`_⚠️ ${b.target_note}_`, '');
        L.push('| Ora (RO) | Liga | Meci | Pick | Cotă | Șansă | De ce (motive din date) |', '|---|---|---|---|---|---|---|');
        for (const l of sorted(b.legs)) {
          const why = [
            ...(l.reasons ?? []).map((x, n) => `${n + 1}) ${x}`),
            ...((l.cautions ?? []).length ? [`⚠️ contra: ${l.cautions.join('; ')}`] : []),
            ...(l.margin_note ? [`_${l.margin_note}_`] : []),
          ];
          L.push(`| ${head3(l.slug, l.label)} | ${cell(sel(l))} | ${l.odds} | ${pct(l.prob)} | ${cell(why.join(' · ') || '— (fără date în fișă: rulează cu --detail)')} |`);
        }
      }
      if (safe.leftover.length) L.push('', `- rămase în afara builderelor: ${safe.leftover.map((l) => `${cell(mc(l.slug, l.label).name)} ${cell(sel(l))} @${l.odds}`).join(', ')}`);
    } else {
      L.push(`_${safe.reason}_`);
    }
    if (out.sieve.length) {
      L.push('', '### Sita — meciurile supuse la vot', '', '| Ora (RO) | Liga | Meci | Pick | Cotă | Șansă | Panel | De ce a ajuns în sită |', '|---|---|---|---|---|---|---|---|');
      for (const v of sorted(out.sieve)) {
        const panelCell = [v.verdict ?? 'fără vot', v.final_prob !== null ? pct(v.final_prob) : null, v.builder ? `→ Builder ${v.builder}` : null].filter(Boolean).join(' ');
        L.push(`| ${head3(v.slug, v.label)} | ${cell(sel(v))} | ${v.odds ?? '—'} | ${pct(v.prob)} | ${cell(panelCell)} | ${cell(v.why)} |`);
      }
    }
    if (out.safe_unpriced.length) {
      L.push('', '**Sigure fără cotă** (citește cota la casă; intră în builder doar la o cotă ≥ cota minimă):', '', '| Ora (RO) | Liga | Meci | Pick | Șansă | Cota minimă |', '|---|---|---|---|---|---|');
      for (const u of sorted(out.safe_unpriced)) L.push(`| ${head3(u.slug, u.label)} | ${cell(sel(u))} | ${pct(u.prob)} | ${u.break_even_odds} |`);
    }
  }
  process.stdout.write(`${L.join('\n')}\n`);
}
