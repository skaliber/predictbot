/**
 * Rerularea unei zile (spec 004, R17). Pur ca logică, cu API-ul și fișierele injectate: testat fără rețea.
 *
 * Ordinea e făcută ca un eșec la mijloc să nu lase ziua fără rulare:
 *   1. validări (nimic nu se schimbă);  2. arhivare prin COPIERE;  3. `open` pe o generație nouă;
 *   4. starea activă nouă;  5. `abandon` pe rularea veche;  6. ștergerea originalelor arhivate.
 * Fără `--fresh` rămân sursele de browser (scores24, FotMob, presă, cote citite la casă): se invalidează doar
 * ce depinde de rulare (footystats, pipeline, picks, shortlist, selector).
 */
import path from 'node:path';

export const FINISHED = new Set(['closed', 'abandoned']);
/** Rulări cu bilete la utilizator: abandonarea lor cere `--force`. */
export const HAS_SLIPS = new Set(['published', 'monitoring']);
export const MAX_GEN = 9;
/** Fișierele care depind de rulare: se invalidează la orice rerulare. */
export const RUN_BOUND = (date) => [`footystats-${date}.json`, `picks-${date}.json`, `shortlist-${date}.json`, `selector-${date}.json`];

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Ziua (UTC) pe care o acoperă fereastra rulării. */
export function windowDays(from, to) {
  const days = new Set();
  for (let t = Date.parse(from); t <= Date.parse(to) + 1; t += 86400000) days.add(new Date(t).toISOString().slice(0, 10));
  days.add(String(to).slice(0, 10));
  return days;
}

/** Fișierele de arhivat. `names` = conținutul lui data/external. */
export function archivePlan({ date, names, fresh }) {
  const bound = new Set(RUN_BOUND(date));
  const external = names.filter((n) => (fresh ? n.includes(date) : bound.has(n)));
  return { external, pipeline: `data/pipeline/${date}` };
}

/** Cheia de idempotență a generației `gen` (≥ 2) pentru aceeași fereastră. */
export const genKey = ({ from, to, slugs = null, gen }) => `${from}|${to}|${slugs?.join(',') ?? '*'}#${gen}`;

export async function executeRerun({ api, args, activeState, fsx, sha, flowVersion, now = () => new Date().toISOString() }) {
  const date = args.date;
  if (!DATE.test(date ?? '')) throw new Error('lipsește --date=YYYY-MM-DD');
  if (typeof args.reason !== 'string' || !args.reason.trim()) throw new Error('lipsește --reason="…" (rerularea se face doar la cererea utilizatorului)');
  if (args.run === true || (args.run !== undefined && !/^\d+$/.test(String(args.run)))) throw new Error('--run=N cere un număr');
  const oldId = args.run ?? activeState?.run_id;
  if (oldId === undefined || oldId === null) throw new Error('nicio rulare activă: dă --run=N (rularea veche a zilei; nu există endpoint de listare)');
  if (activeState?.run_id !== undefined && String(activeState.run_id) !== String(oldId) && !args['replace-active']) {
    throw new Error(`rularea activă e ${activeState.run_id}, nu ${oldId}: rerularea ar înlocui starea ei activă (și steagurile SubQ); adaugă --replace-active dacă asta vrei`);
  }
  const old = await api.status(oldId);
  if (!windowDays(old.window_from, old.window_to).has(date)) throw new Error(`rularea ${oldId} (${old.window_from} → ${old.window_to}) nu acoperă ${date}`);
  const slugs = typeof args.slugs === 'string' ? args.slugs.split(',').filter(Boolean) : null;
  if (old.scope && old.scope !== 'window' && !slugs) throw new Error(`rularea ${oldId} are domeniul „${old.scope}": dă --slugs= ca rularea nouă să aibă același domeniu`);
  const hasSlips = HAS_SLIPS.has(old.status);
  if (hasSlips && !args.force && !args['dry-run']) throw new Error(`rularea ${oldId} e „${old.status}" (are bilete la utilizator): rerularea o abandonează; adaugă --force dacă asta vrei`);

  const names = fsx.list('data/external');
  const plan = archivePlan({ date, names, fresh: Boolean(args.fresh) });
  const archiveDir = `data/archive/${date}-run${oldId}`;
  const summary = { date, old_run: oldId, old_status: old.status, fresh: Boolean(args.fresh), archive_dir: archiveDir,
    archive: [...plan.external.map((n) => `data/external/${n}`), ...(fsx.exists(plan.pipeline) ? [plan.pipeline] : [])] };
  if (args['dry-run']) return { dry_run: true, ...summary, ...(hasSlips && !args.force ? { warning: `rularea e „${old.status}": rerularea reală cere --force` } : {}) };

  // 2. copiere (originalele se șterg abia la final)
  for (const rel of summary.archive) fsx.copy(rel, path.join(archiveDir, rel.replace(/^data\//, '')));

  // 3. rulare nouă, generație nouă; cheia veche nu poate întoarce rularea veche
  const from = old.window_from, to = old.window_to;
  let created = null;
  const open = async (gen) => api.openRun({ idempotency_key: genKey({ from, to, slugs, gen }), window_from: from, window_to: to,
    flow_version: flowVersion, code_sha: sha, ...(slugs ? { scope_slugs: slugs } : {}) });
  if (args['abandon-first'] && !FINISHED.has(old.status)) await api.abandon(oldId, `rerun ${date}: ${args.reason}`);
  for (let gen = 2; gen <= MAX_GEN + 1; gen += 1) {
    if (gen > MAX_GEN) throw new Error(`peste ${MAX_GEN} generații pe fereastra asta: deschide o rulare cu o fereastră nouă`);
    const r = await open(gen).catch((e) => {
      if (/\b(overlap|active|conflict)\b/i.test(`${e.code ?? ''} ${e.message}`) || e.status === 409) throw new Error(`serverul refuză a doua rulare pe fereastră (${e.message}); rerulează cu --abandon-first`);
      throw e;
    });
    if (String(r.run_id) === String(oldId) || FINISHED.has(r.status)) continue;
    // O cheie care întoarce o rulare deja pornită (alta decât cea veche) nu se adoptă: ar arhiva fișierele unui flux în mers.
    // Singura excepție: o rulare încă fără pași (`collecting`), ca la reluarea după un abandon eșuat.
    if (r.status !== undefined && r.status !== 'collecting') throw new Error(`cheia generației ${gen} întoarce rularea ${r.run_id} în starea „${r.status}": nu o adopt; verifică-o cu \`bets.js status\``);
    created = r;
    break;
  }

  // 4. abandon pe cea veche (dacă nu e deja terminată) ÎNAINTE de starea activă: dacă eșuează, la reluare
  // starea activă arată tot rularea veche, iar cheia generației întoarce rularea nouă, încă goală.
  if (!FINISHED.has(old.status) && !args['abandon-first']) await api.abandon(oldId, `rerun ${date}: ${args.reason}`);

  // 5. starea activă nouă, cu flagurile SubQ ale celei vechi
  const carried = activeState && String(activeState.run_id) === String(oldId) ? activeState : {};
  fsx.writeActive({ run_id: created.run_id, window: `${from}|${to}`, opened_at: now(),
    ...(carried.with_subq ? { with_subq: true } : {}), ...(carried.subq_all ? { subq_all: true } : {}), rerun_of: oldId });

  // 6. ce s-a arhivat iese din loc, ca rularea nouă să-l refacă
  for (const rel of summary.archive) fsx.remove(rel);

  // cererea veche, pentru pasul `docs` al rulării noi
  const oldSpec = fsx.read(`.bets/runs/${oldId}/spec.md`);
  return { ...summary, new_run: created.run_id, new_status: created.status, with_subq: Boolean(carried.with_subq), request_from: oldSpec ? `.bets/runs/${oldId}/spec.md` : null,
    next: 'rulează `bets.js docs --request=-` (cererea veche e în spec.md al rulării vechi), apoi `/speckit-bets-run` merge mai departe cu `next`' };
}

export default { executeRerun, archivePlan, windowDays, genKey, FINISHED, HAS_SLIPS, RUN_BOUND, MAX_GEN };
