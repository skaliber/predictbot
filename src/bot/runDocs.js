/**
 * Spec, plan și taskuri pe rulare (contract 1.0.6). Textul se generează din
 * rularea de pe server, nu de un agent: aceleași meciuri, aceleași ID-uri.
 * Bifele le dă serverul (din ce e salvat), `renderTasks` doar le desenează.
 */
export const RULES = [
  ['R1', 'Fiecare meci și fiecare piață au un rând cu verdict și motiv; nimic nu dispare tacit.'],
  ['R2', 'Fiecare piață aleasă, la consiliu și la vot, citează ≥3 dovezi exacte din dosar (≥2 cifre).'],
  ['R3', 'Probabilitatea e minimul surselor; un candidat cere ≥2 surse.'],
  ['R4', 'Voturile sunt oarbe: fără pick-urile noastre și fără voturile altora; nu se rescriu după dezvăluire.'],
  ['R5', 'Fiecare agent are loc, nume și secret propriu; preluarea se raportează.'],
  ['R6', 'Rotația masivă scoate piețele de rezultat pe echipa respectivă; golurile cer granular utilizabil.'],
  ['R7', 'Probabilitatea decide, cota informează: nicio cotă nu blochează un pick (lipsa ei se înlocuiește cu cota estimată 1/prob); valoarea (EV) cere cotă reală; builderele sigure au legs ≥80%, builderele au min. 3 legs pe piețe diferite, cota totală 1.5–1.6 e țintă de prezentare.'],
  ['R8', 'Zero bilete e un rezultat valid; miza și cotele puse le confirmă doar utilizatorul.'],
];
const PER_MATCH = [
  ['engine', 'Motorul'], ['detail', 'Fișa și granularul'], ['scores24', 'scores24'], ['fotmob', 'FotMob'], ['news', 'Presă și lot'],
  ['odds', 'Cote'], ['markets', 'Matricea de piețe'], ['council1', 'Consiliu, runda 1'], ['council2', 'Consiliu, runda 2'],
];
const RUN = [
  ['shortlist', 'Lista scurtă'], ['validation', 'Validarea datelor'], ['vote', 'Vot orb'], ['decide', 'Decizia'], ['slips', 'Bilete'],
  ['placed', 'Bilet pus'], ['alert', 'Alerte'], ['result', 'Rezultate'],
];
const HOW = {
  engine: 'betslips.js → push-engine', detail: 'matchDetail.js → push-detail', scores24: 'browser → push-scores24', fotmob: 'browser → push-fotmob',
  news: 'presă cu source_url → push-news', odds: 'surse cu oră → push-odds', markets: 'matchPipeline.js → push-markets',
  council1: '3 agenți independenți → post council --round=1', council2: 'aceiași 3, cu argumente → post council --round=2',
};
// Serverul validează etapele (docsService: MATCH_STAGES / RUN_STAGES) și respinge una nouă: pasul SubQ trăiește în titlurile taskurilor existente.
const SUBQ_TITLES = {
  markets: 'Matricea de piețe; apoi pasul SubQ pe toată rularea (pas de client, informativ)',
  council1: 'Consiliu, runda 1, cu opinia SubQ în dosar unde există (pas de client, informativ)',
};
const REQUEST = '## Cererea utilizatorului (cuvânt cu cuvânt)';
const NOTES = '## Cerințe adăugate';
/** Cererea și cerințele din spec-ul curent, ca să treacă în versiunea următoare. */
export function readSpec(spec = '') {
  const part = (h) => spec.split(`${h}\n`)[1]?.split('\n## ')[0].trim() ?? '';
  return { request: part(REQUEST), notes: part(NOTES).split('\n').map((l) => l.replace(/^- /, '')).filter(Boolean) };
}
const teams = (m) => `${m.home} – ${m.away}`;
const sorted = (matches) => [...matches].sort((a, b) => String(a.kickoff_at).localeCompare(String(b.kickoff_at)));

export function buildDocs(run, { window: [from, to] = [], request, notes = [], withSubq = false } = {}) {
  const matches = sorted(run.matches);
  const spec = [
    `# Spec — rularea ${run.run_id}`, '',
    `Fereastră: ${from ?? '?'} → ${to ?? '?'}. Meciuri: ${matches.length}.`, '',
    REQUEST, request, '',
    '## Ce căutăm', '- Valoare: piețe confirmate de panel, cu cotă reală și EV > 0.', '- Buildere sigure: min. 3 legs pe meciuri și piețe diferite, motive din date, șansă cât mai mare, cota totală țintă 1.5–1.6; cota (reală sau estimată) e doar informativă.', '',
    '## Ce trebuie obținut', '- Date complete pe fiecare meci (sau motivul pentru care lipsesc).', '- Decizie pe fiecare rând de pe lista scurtă și bilete (sau zero, cu motiv).', '',
    '## Reguli', ...RULES.map(([id, t]) => `- ${id}: ${t}`),
    ...(withSubq ? ['', '## Rulare cu SubQ', '- Pasul `subq` (client, între matrice și consiliu): SubQ Snap și Savant primesc datele fără cote și fără pick-uri, o singură dată, înainte de runda 1; implicit jumătate din meciuri primesc opinia în dosar, restul sunt control (`--subq-all`: toate).', '- E informativă: nu intră în probabilitate, listă sau decizie și nu e dovadă.'] : []),
    ...(notes.length ? ['', NOTES, ...notes.map((n) => `- ${n}`)] : []),
  ].join('\n');
  const plan = [
    `# Plan — rularea ${run.run_id}`, '', '## Meciuri', '| ID | Start (UTC) | Liga | Meci |', '|---|---|---|---|',
    ...matches.map((m) => `| ${m.slug} | ${m.kickoff_at} | ${m.league} | ${teams(m)} |`), '',
    '## Ce se face pe fiecare meci și cum', ...PER_MATCH.map(([s, t], i) => `${i + 1}. ${t}: ${HOW[s]}`), '',
    ...(withSubq ? ['## Între matrice și consiliu (pe toată rularea)', 'subq.js ask → push-detail --subq: SubQ Snap și Savant pe meciurile din cohorta „cu”; pasul îl cere `next`, înainte de council1.', ''] : []),
    '## După aceea, pe toată rularea', 'push-shortlist → 3 validatori → 3 votanți orbi → decide → compose-slips → bilet pus + alerte → rezultate → close.',
  ].join('\n');
  const tasks = [
    ...matches.flatMap((m) => PER_MATCH.map(([stage, title]) => ({ stage, slug: m.slug, title: `${(withSubq && SUBQ_TITLES[stage]) || title}: ${teams(m)}` }))),
    ...RUN.map(([stage, title]) => ({ stage, slug: null, title })),
  ].map((t, i) => ({ id: `T${String(i + 1).padStart(3, '0')}`, ...t }));
  return { spec, plan, tasks };
}

/** Ce lipsește din documente față de rulare; [] = acoperă tot. */
export function checkDocs(run, { spec = '', plan = '', tasks = [] }, { withSubq = false } = {}) {
  // Oglinda verificării serverului (docsService: MATCH_STAGES / RUN_STAGES): o etapă nouă ar fi respinsă acolo.
  const known = new Set([...PER_MATCH, ...RUN].map(([stage]) => stage));
  const gaps = tasks.filter((t) => !known.has(t.stage)).map((t) => `etapă necunoscută pe server: ${t.stage}`);
  gaps.push(...RULES.filter(([id]) => !spec.includes(`${id}:`)).map(([id]) => `spec fără ${id}`));
  for (const m of run.matches) {
    if (!plan.includes(`| ${m.slug} |`)) gaps.push(`plan fără ${m.slug}`);
    for (const [stage] of PER_MATCH) if (!tasks.some((t) => t.slug === m.slug && t.stage === stage)) gaps.push(`fără task ${stage} pe ${m.slug}`);
  }
  if (withSubq) {
    if (!spec.includes('## Rulare cu SubQ')) gaps.push('spec fără secțiunea „Rulare cu SubQ”');
    if (!plan.includes('subq.js ask')) gaps.push('plan fără pasul subq');
    for (const m of run.matches) for (const stage of ['markets', 'council1']) if (!/SubQ/.test(tasks.find((t) => t.slug === m.slug && t.stage === stage)?.title ?? '')) gaps.push(`task ${stage} pe ${m.slug} fără pasul SubQ`);
  }
  for (const [stage] of RUN) if (!tasks.some((t) => t.stage === stage)) gaps.push(`fără task ${stage}`);
  return gaps;
}

export const renderTasks = (tasks) => ['# Taskuri', '', ...tasks.map((t) => {
  const text = `${t.id} ${t.title}`;
  return `${t.done ? `- [x] ~~${text}~~` : `- [ ] ${text}`}${t.note ? ` (${t.note})` : ''}`;
})].join('\n') + '\n';
