#!/usr/bin/env node
/**
 * /speckit-bets-run cap-coadă pe simulator: CLI-ul și scripturile reale, agenți
 * jucați determinist.  node tests/sim/run.js --report=r.json --detail=d.json [--only=A,B]
 * Sursele web (scores24, FotMob, presă, cote pe goluri) sunt inventate pe scenariu.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFakeServer } from './fakeServer.js';
import { flatten } from '../../src/lib/evidence.js';
import { buildersFile } from '../../src/bot/matchBuilders.js';

const repo = path.resolve(new URL('../..', import.meta.url).pathname);
const exec = promisify(execFile);
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const report = JSON.parse(fs.readFileSync(args.report));
const detail = JSON.parse(fs.readFileSync(args.detail));
const bf = buildersFile(args.detail);
const builders = fs.existsSync(bf) ? JSON.parse(fs.readFileSync(bf)) : null;
const all = [...report.candidates, ...report.excluded];
const DATE = all[0].match.kickoff.slice(0, 10);
const AT = new Date().toISOString();
const slugOf = (s) => s.replace(/[^a-z0-9]+/gi, '-').toLowerCase();

const side = (name, rotate = 0) => ({ name, formation: '4-3-3', unavailable: [], starters: Array.from({ length: 11 }, (_, i) => ({ name: `${slugOf(name)}-${i < rotate ? 'rez' : 'tit'}${i}` })) });

function world(sc) {
  const ext = {};
  const odds = {};
  for (const c of all) {
    const k = c.slug;
    const v = sc.match?.(k, c) ?? {};
    const url = `https://scores24.live/sim/${k}`;
    const fotmob = v.fotmob === 'none' ? { ok: false, reason: 'negăsit', tried: ['https://www.fotmob.com/search'] }
      : v.fotmob === 'noxi' ? { ok: true, url: `https://www.fotmob.com/sim/${k}`, home: { name: c.match.home }, away: { name: c.match.away } }
        : { ok: true, url: `https://www.fotmob.com/sim/${k}`, kickoff_utc: c.match.kickoff, lineup_type: 'last_xi', home: side(c.match.home), away: side(c.match.away) };
    ext[k] = v.scores24 === 'none' ? { found: false, reason: 'pagina nu există', tried: ['https://scores24.live/en/soccer'], fotmob, news_reason: 'nicio știre', news_tried: ['https://news.example/search'] }
      : { found: true, url, match_date: c.match.kickoff.slice(0, 10), odds_1x2: c.market_odds, picks: [], news_summary: 'fără absențe majore', absences: [], rotation: v.rotation ? [{ team: v.rotation, level: 'heavy', changes: 7, source_url: url }] : [], fotmob };
    // Cote pe goluri „citite la casă": preț corect − 6% marjă, din probabilitatea motorului.
    odds[k] = v.noOdds ? { unavailable: 'casa nu listează', tried: ['https://casa.example/'] }
      : { source: 'sim-casa', odds: { 'Over 1.5': 1.25, 'Under 3.5': 1.32, 'Under 4.5': 1.16, 'Over 2.5': 1.9, 'BTTS Yes': 1.85 } };
  }
  return { ext, odds };
}

async function play(name, sc) {
  const fx = { now: AT, finished: new Set(), matches: all.map((c) => ({ slug: c.slug, home: c.match.home, away: c.match.away, league: c.match.league, kickoff_at: c.match.kickoff })) };
  const sim = createFakeServer(fx);
  await new Promise((r) => sim.server.listen(0, '127.0.0.1', r));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `bets-${name}-`));
  const env = { ...process.env, PREDICTCAMP_API_BASE_URL: `http://127.0.0.1:${sim.server.address().port}/api/public/v1`, PREDICT_KEY: 'sim', GIT_DIR: path.join(repo, '.git') };
  fs.symlinkSync(path.join(repo, 'config'), path.join(tmp, 'config'));
  const notes = [];
  const errors = [];
  const sh = async (script, argv, input) => {
    const p = exec('node', [path.join(repo, 'scripts', script), ...argv], { cwd: tmp, env, maxBuffer: 1 << 26 });
    if (input !== undefined) { p.child.stdin.end(typeof input === 'string' ? input : JSON.stringify(input)); }
    try { const { stdout } = await p; return { code: 0, stdout }; } catch (e) { return { code: e.code, stdout: e.stdout, stderr: e.stderr }; }
  };
  const cli = async (argv, input, { expectFail = false } = {}) => {
    const r = await sh('bets.js', argv, input);
    let json = null;
    try { json = JSON.parse(r.stdout); } catch { /* fără JSON */ }
    if (r.code !== 0 && !expectFail) errors.push(`${argv.slice(0, 2).join(' ')} → ${(r.stderr || '').split('\n')[0]}${json?.failed ? ` ${json.failed.length} eșecuri, prima: ${json.failed[0].slug}: ${json.failed[0].error}` : ''}`);
    return { ...r, json };
  };
  const write = (f, d) => { const p = path.join(tmp, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(d)); return p; };
  const { ext, odds } = world(sc);
  const rep = write('report.json', report);
  const det = write('detail.json', detail);
  if (builders) write('detail-builders.json', builders);
  const ex = write(`ext/scores24-${DATE}.json`, { matches: ext, fetched_at: AT });
  const od = write(`ext/odds-${DATE}.json`, odds);
  const kick = all.map((c) => c.match.kickoff).sort();

  await cli(['open', `--from=${kick[0]}`, `--to=${kick.at(-1)}`]);
  const early = await cli(['decide'], undefined, { expectFail: true });
  notes.push(`decide înainte de date: ${early.code ? 'refuzat' : 'ACCEPTAT (bug)'}`);
  const seats = {};
  const seat = async (role, s, extra = []) => { const r = await cli(['seat', `--role=${role}`, `--seat=${s}`, `--name=sim-${s}`, ...extra]); seats[s] = r.json?.secret; };
  const noDocs = await cli(['push-engine', `--report=${rep}`], undefined, { expectFail: true });
  notes.push(`motor înainte de spec/plan/taskuri: ${noDocs.code ? 'refuzat' : 'ACCEPTAT (bug)'}`);
  await seat('reviewer', 'r1');
  const review = async (verdict, findings, slugs, extra = {}) => {
    const d = (await cli(['docs', '--show'])).json;
    return cli(['post', 'docs-review', `--agent=${seats.r1}`, '--file=-'], { sha256: d.sha256, verdict, findings, checked: { matches: slugs, rules: ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8'] } }, extra);
  };
  const noRequest = await cli(['docs'], undefined, { expectFail: true });
  notes.push(`docs fără cererea utilizatorului: ${noRequest.code ? 'refuzat' : 'ACCEPTAT (bug)'}`);
  await cli(['docs', '--request=-'], 'fa-mi bilete sigure pe meciurile de azi, miza `mică` $50');
  notes.push(`cerere verbatim: ${(await cli(['docs', '--show'])).code === 0 && sim.runs[0].docs[0].spec.includes('`mică` $50') ? 'da' : 'NU (bug)'}`);
  const slate = (await cli(['status'])).json.matches.map((m) => m.slug);
  if (sc.dirtyReview) {
    const lazy = await review('CLEAN', [], slate.slice(1), { expectFail: true });
    notes.push(`CLEAN cu un meci neverificat: ${lazy.code ? 'refuzat' : 'ACCEPTAT (bug)'}`);
    await review('NOT_CLEAN', ['lipsește cerința: fără Under 4.5'], slate);
    const blocked = await cli(['push-engine', `--report=${rep}`], undefined, { expectFail: true });
    notes.push(`motor după NOT_CLEAN: ${blocked.code ? 'refuzat' : 'ACCEPTAT (bug)'}`);
    const flip = await review('CLEAN', [], slate, { expectFail: true });
    notes.push(`CLEAN peste NOT_CLEAN, aceeași versiune: ${flip.code ? 'refuzat' : 'ACCEPTAT (bug)'}`);
    await cli(['docs', '--note=fără Under 4.5']);
  }
  await review('CLEAN', [], slate);
  await cli(['push-engine', `--report=${rep}`]);
  await cli(['push-detail', `--detail=${det}`]);
  if (sc.blocked) {
    const m = sim.runs[0].matches.at(-1);
    m.steps.fotmob = { status: 'failed' };
    notes.push('un meci blocat după o sursă eșuată');
  }
  for (const s of ['scores24', 'fotmob', 'news']) await cli([`push-${s}`, `--external=${ex}`]);
  await cli(['push-odds', `--report=${rep}`, `--external=${ex}`, `--manual=${od}`]);
  const pl = await sh('matchPipeline.js', [`--report=${rep}`, `--detail=${det}`, `--date=${DATE}`, `--dir=${path.join(tmp, 'ext')}`, `--out=${path.join(tmp, 'pipeline')}`]);
  if (pl.code && pl.code !== 3) errors.push(`matchPipeline ${pl.code}: ${pl.stderr.slice(0, 200)}`);
  notes.push(`matricea: cod ${pl.code}`);
  const pdir = path.join(tmp, 'pipeline', DATE);
  await cli(['push-markets', `--pipeline=${pdir}`]);
  const rec = (slug) => JSON.parse(fs.readFileSync(path.join(pdir, `${slug}.json`)));

  for (const c of ['c1', 'c2', 'c3']) await seat('council', c);
  const status = (await cli(['status'])).json;
  const data = status.matches.filter((m) => m.data_status !== 'ruled_out' && m.steps.detail === 'ok');
  // Consiliul: cel mai probabil rezultat și cea mai probabilă linie de goluri, din matricea reală.
  const best = (slug, re) => rec(slug).markets.filter((m) => re.test(m.selection) && m.prob_eval >= 0.73 && m.odds >= 1.15).sort((a, b) => b.prob_eval - a.prob_eval)[0];
  // Agentul citează din dosarul primit: 3 valori reale, preferând cifrele despre formă și modele.
  const cite = (steps) => { const all3 = flatten(steps); const nice = all3.filter((e) => /\/(own|ensemble|form|monte_carlo|granular|totals_goals)\//.test(e.path) && typeof e.value === 'number'); return (nice.length >= 3 ? nice : all3.filter((e) => typeof e.value === 'number')).slice(0, 3); };
  const picksFor = (slug) => [best(slug, /^(1|2|1X|X2)$/), best(slug, /^(Over|Under) /)].filter(Boolean).map((m) => ({ selection: m.selection, prob: Math.min(1, Math.max(0.75, m.prob_eval + (sc.optimism ?? 0.05))), argument: 'sim: matrice' }));
  for (const round of sc.rounds ?? [1, 2]) {
    for (const c of ['c1', 'c2', 'c3']) {
      const dos = (await cli(['dossier', '--role=council', `--round=${round}`, `--member=${c}`, `--agent=${seats[c]}`])).json;
      for (const m of data) {
        const ev = cite(dos.matches.find((x) => x.slug === m.slug).steps);
        const picks = picksFor(m.slug).filter(() => !(sc.dropLate && round === 3 && m === data[0] && c !== 'c3')).map((p) => ({ ...p, evidence: ev, ...(round > 1 ? { action: 'keep' } : {}) }));
        if (sc.invented && c === 'c1' && round === 1 && m === data[0] && picks.length) {
          const lie = await cli(['post', 'council', `--round=${round}`, `--agent=${seats[c]}`, '--file=-'], { member: c, slug: m.slug, rationale: 'sim', picks: picks.map((p) => ({ ...p, evidence: [{ path: ev[0].path, value: 99.9 }, ev[1], ev[2]] })) }, { expectFail: true });
          notes.push(`dovadă inventată: ${lie.code ? 'refuzată' : 'ACCEPTATĂ (bug)'}`);
        }
        await cli(['post', 'council', `--round=${round}`, `--agent=${seats[c]}`, '--file=-'], { member: c, slug: m.slug, rationale: 'sim', picks, ...(picks.length ? {} : { no_pick_reason: 'nimic peste 73%' }) });
      }
    }
  }
  const sl = await cli(['push-shortlist', `--report=${rep}`, `--external=${ex}`, `--pipeline=${pdir}`]);
  const list = [...(sl.json?.shortlist ?? []), ...(sl.json?.reserves ?? [])];
  const why = {};
  for (const x of sl.json?.excluded ?? []) { const k = x.reason.replace(/\d+(\.\d+)?/g, 'N'); why[k] = (why[k] ?? 0) + 1; }
  notes.push(`listă scurtă: ${list.map((p) => `${p.slug.split('-vs-')[0].slice(-18)} ${p.selection} ${p.prob.toFixed(2)}@${p.odds}`).join('; ') || 'GOALĂ'}`);
  notes.push(`excluse: ${Object.entries(why).map(([k, n]) => `${k} ×${n}`).join('; ') || '—'}`);

  const slugs = list.map((p) => p.slug);
  if (sc.postpone && slugs.length) {
    const late = slugs.shift(); // o singură dată: în predicat ar goli lista la fiecare meci comparat
    const m = sim.runs[0].matches.find((x) => x.slug === late);
    m.ruled_out = 'POSTPONED';
    notes.push(`amânat după lista scurtă: ${m.slug.split('-vs-')[0].slice(-18)}`);
  }
  const SOURCES = ['predictcamp_match', 'predictcamp_models', 'predictcamp_context', 'predictcamp_granular', 'predictcamp_corner_card_trends', 'predictcamp_team_stats', 'scores24', 'fotmob', 'news'];
  for (const v of ['v1', 'v2', 'v3']) await seat('validator', v);
  for (const [i, v] of ['v1', 'v2', 'v3'].entries()) for (const [j, slug] of slugs.entries()) {
    const checks = sc.dispute && j === 0 && i === 0 ? [{ field: 'absences_home', ours: 'apt', found: 'OUT', source: 'club', severity: 'blocking' }] : [];
    const src = sc.missingSource && j === 0 && i === 2 ? SOURCES.slice(0, -1) : SOURCES;
    await cli(['post', 'validation', `--slug=${slug}`, `--agent=${seats[v]}`, '--file=-'], { validator: v, sources_checked: src, data_checks: checks });
  }
  const nx = async () => { const r = await cli(['next']); if (!r.json) throw new Error('next: ' + r.stderr + ' / ' + errors.join(' ; ') + ' / ' + sim.log.slice(-4).join(' ; ')); return r.json.tasks; };
  if (sc.missingSource || sc.dispute) notes.push(`next după validare: ${(await nx()).map((t) => t.step).join(',')}`);
  if (sc.missingSource) await cli(['post', 'validation', `--slug=${slugs[0]}`, `--agent=${seats.v3}`, '--file=-'], { validator: 'v3', sources_checked: SOURCES, data_checks: [] });
  if (sc.dispute && slugs.length) {
    await cli(['post', 'resolution', `--slug=${slugs[0]}`, '--file=-'], { field: 'absences_home', found: 'OUT', resolved_value: 'OUT', source_url: 'https://club.example/comunicat' });
    notes.push(`după rezolvare: ${(await nx()).map((t) => t.step).join(',')}`);
    await cli(['push-markets', `--pipeline=${pdir}`, `--slug=${slugs[0]}`]);
    await cli(['push-shortlist', `--report=${rep}`, `--external=${ex}`, `--pipeline=${pdir}`]);
    notes.push(`după markets + listă refăcute: ${[...new Set((await nx()).map((t) => t.step))].join(',')}`);
  }

  for (const a of ['a1', 'a2', 'a3']) await seat('voter', a);
  const sent = {};
  const vote = async (a, slug, note = 'inițial') => {
    const d = (await cli(['dossier', '--role=voter', `--member=${a}`, `--agent=${seats[a]}`, `--slug=${slug}`])).json;
    if (!d) return;
    const leak = JSON.stringify(d).match(/"(picks_ours|shortlist|council|council_prob|engine_pick|granular_check|tier)"/);
    if (leak) errors.push(`dosarul votantului conține ${leak[1]}`);
    const ours = list.filter((p) => p.slug === slug);
    const clamp = (x) => Math.max(0, Math.min(1, x));
    // Grila poate avea linia opusă („Over 4.5” pentru pick-ul „Under 4.5”): se răspunde cu complementul.
    const flip = (k) => k.replace(/Over|Under/, (w) => (w === 'Over' ? 'Under' : 'Over'));
    const prob = (k) => {
      const p = ours.find((x) => x.selection === k);
      const q = ours.find((x) => x.selection === flip(k) && x.selection !== k);
      return p ? clamp(p.prob + (sc.voterBias ?? 0.01)) : q ? clamp(1 - q.prob - (sc.voterBias ?? 0.01)) : 0.4;
    };
    const ev = cite(d.steps);
    const picks = ours.filter((p) => clamp(p.prob + (sc.voterBias ?? 0.01)) >= 0.75).map((p) => p.selection);
    await cli(['post', 'vote', `--slug=${slug}`, `--agent=${seats[a]}`, '--file=-'], sent[`${a}|${slug}`] = { voter: a, dossier_sha256: d.dossier_sha256, probs: Object.fromEntries(d.grid.map((k) => [k, prob(k)])), picks, reasons: picks.map((s) => ({ selection: s, argument: 'sim: cifrele citate', evidence: ev })), evidence: ev, rationale: `sim: vot ${note}` });
  };
  for (const a of ['a1', 'a2', 'a3']) for (const slug of (a === 'a3' && sc.diesMidway ? slugs.slice(0, 1) : slugs)) await vote(a, slug);
  if (sc.diesMidway) {
    await seat('voter', 'a3', ['--takeover-reason=a murit la jumătate']);
    const rest = (await nx()).filter((t) => t.step === 'vote');
    notes.push(`a3 nou are de votat ${rest.length} din ${slugs.length} meciuri`);
    for (const slug of slugs.slice(1)) await vote('a3', slug);
  }
  if (sc.takeover) {
    const stolen = await cli(['seat', '--role=voter', '--seat=a1', '--name=intrus'], undefined, { expectFail: true });
    notes.push(`loc ocupat fără motiv: ${stolen.code ? 'refuzat' : 'ACCEPTAT (bug)'}`);
    const fake = await cli(['post', 'vote', `--slug=${slugs[0]}`, `--agent=${seats.a2}`, '--file=-'], { voter: 'a1', dossier_sha256: '0'.repeat(64), probs: { 1: 0.5 }, picks: [], rationale: 'x' }, { expectFail: true });
    notes.push(`a2 votează ca a1: ${fake.code ? 'refuzat' : 'ACCEPTAT (bug)'}`);
    await seat('voter', 'a1', ['--takeover-reason=agent căzut']);
    notes.push(`după preluare: ${[...new Set((await nx()).map((t) => t.step))].join(',')}`);
    // voturile dezvăluite ale lui a1 rămân: preluarea nu cere vot nou pe ele
  }
  if (sc.revote && slugs.length) {
    const late = await cli(['post', 'vote', `--slug=${slugs[0]}`, `--agent=${seats.a1}`, '--file=-'], { ...sent[`a1|${slugs[0]}`], rationale: 'rescris după dezvăluire' }, { expectFail: true });
    notes.push(`vot rescris după dezvăluire: ${late.code ? 'refuzat' : 'ACCEPTAT (bug)'}`);
  }
  await cli(['decide']);
  if (sc.lateNote) {
    await cli(['docs', '--note=miză maximă 50 lei']);
    notes.push(`next după cerință târzie: ${(await nx()).map((t) => t.step).join(',')}`);
    await seat('reviewer', 'r1', ['--takeover-reason=review nou']);
    await review('CLEAN', [], slate);
  }
  if (sc.revote && slugs.length) {
    const h = (await cli(['history', `--slug=${slugs[0]}`])).json;
    notes.push(`istoric: runde ${h.rounds.map((x) => x.round).join(',')}; voturi ${h.votes.map((x) => `v${x.version}×${x.ballots.length}${x.ballots.every((b) => b.superseded) ? ' (înlocuit)' : ''}`).join(', ')}`);
  }
  let rp = (await cli(['report'])).json;
  const verdicts = {};
  for (const d of rp.decisions) verdicts[d.verdict] = (verdicts[d.verdict] ?? 0) + 1;
  notes.push(`decizie: ${JSON.stringify(verdicts)}`);
  if (args.debug) notes.push(...rp.decisions.map((d) => `${d.slug.slice(0, 30)} ${d.selection} ${d.verdict} final=${d.final_prob} ev=${d.ev} voturi=${d.ballots.map((b) => b.prob)} | ${d.reason}`), `lista: ${rp.shortlist.map((r) => `${r.selection} ${r.prob}@${r.odds}`)}`);
  await cli(['compose-slips', `--detail=${det}`, `--external=${ex}`, `--out=${path.join(tmp, 'slips.json')}`]);
  await cli(['post', 'slips', `--file=${path.join(tmp, 'slips.json')}`]);
  rp = (await cli(['report'])).json;
  notes.push(`bilete: ${rp.slips.map((s) => `${s.kind} ${s.legs.length} leg @${s.total_odds} p=${s.prob.toFixed(2)}`).join('; ') || 'ZERO'}`);
  // Builderele PredictCamp (spec 006): în secțiunea 11 a raportului, niciodată în ce pleacă la server sau în dosare.
  const day = await sh('bets.js', ['slip-options', `--report=${rep}`, `--external=${ex}`, `--pipeline=${pdir}`, `--detail=${det}`, '--markdown', '--no-export', `--date=${DATE}`]);
  const own = day.stdout?.split('## 11. ')[1] ?? '';
  if (day.code) errors.push(`slip-options → ${(day.stderr || '').split('\n')[0]}`);
  notes.push(`secțiunea 11: ${own.match(/\*\*\d+ buildere\.\*\*/)?.[0] ?? 'fără buildere în fișă'}`);
  const versions = new Set(Object.values(builders?.matches ?? {}).map((b) => b.model_version).filter(Boolean));
  if ([...versions].some((v) => JSON.stringify(sim.trace).includes(v))) errors.push('builderul PredictCamp a ajuns la server');
  if (rp.takeovers.length) notes.push(`preluări în raport: ${rp.takeovers.map((t) => `${t.seat} (${t.reason})`).join(', ')}`);
  notes.push(`next după publicare: ${[...new Set((await nx()).map((t) => t.step))].join(',') || 'gol'}`);

  if (rp.slips.length && !sc.noPlace && !sc.expire) {
    const s = rp.slips[0];
    await cli(['post', 'placed', `--slip=${s.id}`, '--file=-'], { stake: 50, currency: 'RON', legs: s.legs.map((l) => ({ leg_no: l.leg_no, placed_odds: l.odds })) });
    for (const l of s.legs) {
      const lu = (await cli(['lineup', `--external=${ex}`, `--slug=${l.slug}`])).json;
      await cli(['post', 'alert', '--file=-'], { slip_id: s.id, leg_no: l.leg_no, baseline: { lineup: lu, odds: { [l.selection]: l.odds }, status: 'TIMED' } });
    }
    fx.now = '2100-01-01T00:00:00.000Z';
    const due = (await cli(['alerts-due'])).json.alerts;
    for (const [i, a] of due.entries()) {
      const base = a.baseline.lineup;
      const rotated = sc.lateRotation && i === 0 && base ? { ...base, lineup_type: 'confirmed', home: { ...base.home, starters: base.home.starters.map((n, k) => (k < 6 ? `rez${k}` : n)) } } : base && { ...base, lineup_type: 'confirmed' };
      await cli(['alert-claim', `--alert=${a.id}`]);
      const body = (verdict) => ({ agent_id: 'recheck', verdict, rationale: 'sim', observed: { lineup: rotated, odds: a.baseline.odds, status: 'TIMED', sources: [{ url: 'https://www.fotmob.com/sim', at: AT }] } });
      if (sc.lateRotation && i === 0) {
        const lie = await cli(['post', 'alert-check', `--alert=${a.id}`, '--file=-'], body('still_valid'), { expectFail: true });
        notes.push(`6 schimbări cu still_valid: ${lie.code ? 'refuzat' : 'ACCEPTAT (bug)'}`);
      }
      const chk = await cli(['post', 'alert-check', `--alert=${a.id}`, '--file=-'], body(sc.lateRotation && i === 0 ? 'invalid' : 'still_valid'));
      await cli(['alert-email', `--alert=${a.id}`, `--check=${chk.json?.attempt ?? 1}`, '--message-id=sim-1']);
    }
    const close1 = await cli(['close'], undefined, { expectFail: true });
    notes.push(`close înainte de rezultate: ${close1.code ? 'refuzat' : 'ACCEPTAT (bug)'}`);
    for (const l of s.legs) {
      fx.finished.add(l.slug);
      await cli(['post', 'result', `--slip=${s.id}`, `--leg=${l.leg_no}`, '--file=-'], { result: sc.unresolved ? 'unresolved' : 'won', official: { score: '2-0' } });
    }
    await cli(['close']);
  } else if (sc.expire && rp.slips.length) {
    fx.now = '2100-01-01T00:00:00Z';
    notes.push(`next după ultimul start, bilete nepuse: ${(await nx()).map((t) => t.step).filter((v, i, a) => a.indexOf(v) === i).join(',')}`);
    const c = await cli(['close']);
    notes.push(`close cu bilete nepuse: ${c.code ? 'REFUZAT (bug)' : 'reușit'}`);
  } else if (sc.noPlace) {
    const tomorrow = await cli(['open', '--from=2100-01-01T00:00:00Z', '--to=2100-01-02T00:00:00Z'], undefined, { expectFail: true });
    notes.push(`rularea de mâine cu cea de azi publicată: ${tomorrow.code ? `refuzată — ${tomorrow.stderr.split('\n')[0]}` : 'deschisă'}`);
  }
  notes.push(`status final: ${sim.runs[0] ? (await cli(['status', '--run=1'])).json?.status : '—'}`);
  const tasksFile = path.join(tmp, '.bets', 'runs', '1', 'tasks.md');
  await cli(['next'], undefined, { expectFail: true });
  if (fs.existsSync(tasksFile)) {
    const t = fs.readFileSync(tasksFile, 'utf8');
    notes.push(`taskuri bifate: ${(t.match(/- \[x\]/g) ?? []).length}/${(t.match(/- \[.\]/g) ?? []).length}`);
    if (args.keep) fs.copyFileSync(tasksFile, args.keep);
  }
  sim.server.close();
  if (args.trace) fs.writeFileSync(args.trace, JSON.stringify(sim.trace));
  fs.rmSync(tmp, { recursive: true, force: true });
  return { notes, errors: errors.slice(0, 8), more: Math.max(0, errors.length - 8), refusals: [...new Set(sim.log.map((l) => l.slice(0, 170)))].slice(0, 8) };
}

export const SCENARIOS = {
  A: { title: 'zi curată' },
  B: { title: 'surse ostile: scores24 lipsă, FotMob fără XI / negăsit, fără cote pe goluri', match: (k, c) => { const i = all.indexOf(c); return { scores24: i % 3 === 0 ? 'none' : undefined, fotmob: i % 4 === 0 ? 'noxi' : i % 3 === 0 ? 'none' : undefined, noOdds: i % 5 === 1 }; } },
  C: { title: 'rotație masivă pe gazde peste tot', match: () => ({ rotation: 'home' }) },
  D: { title: 'un meci de pe lista scurtă e amânat', postpone: true },
  E: { title: 'votanții nu sunt de acord', voterBias: -0.3 },
  F: { title: 'sursă sărită + dispută blocantă', dispute: true, missingSource: true },
  G: { title: 'votant căzut, intrus', takeover: true },
  K: { title: 'votant mort la jumătatea meciurilor', diesMidway: true },
  H: { title: 'bilet nepus, rularea de mâine', noPlace: true },
  I: { title: 'rotație la reverificare, meci nereglabil', lateRotation: true, unresolved: true },
  L: { title: 'review NOT_CLEAN, spec actualizat, apoi CLEAN', dirtyReview: true },
  M: { title: 'bilete nepuse, închidere după ultimul start', expire: true },
  N: { title: 'meci blocat, rularea tot se închide', blocked: true },
  O: { title: 'cerință adăugată după decizie, al doilea review', lateNote: true },
  J: { title: 'dovezi inventate, runda 3 renunță, vot rescris', invented: true, rounds: [1, 2, 3], dropLate: true, revote: true },
};

for (const [k, sc] of Object.entries(SCENARIOS)) {
  if (args.only && !args.only.split(',').includes(k)) continue;
  let r;
  try { r = await play(k, sc); } catch (e) { r = { notes: [], errors: [`scenariul a crăpat: ${e.stack.slice(0, 1500)}`], refusals: [] }; }
  console.log(`\n=== ${k}: ${sc.title}`);
  for (const n of r.notes) console.log(`  ${n}`);
  for (const e of r.errors) console.log(`  ✖ ${e}`);
  if (r.more) console.log(`  … încă ${r.more}`);
  if (r.errors.length) process.exitCode = 1;
  if (r.errors.length) for (const l of r.refusals) console.log(`    · ${l}`);
}
process.exit();
