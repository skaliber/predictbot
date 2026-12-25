/**
 * Simulator al API-ului /bets, scris după contract.md (1.0.0–1.0.4), pentru
 * rulări cap-coadă ale CLI-ului. NU e serverul PredictCamp: verifică fluxul și
 * clientul, nu implementarea serverului.
 */
import http from 'node:http';
import { createHash } from 'node:crypto';
import { validate } from '../../src/lib/schema.js';
import { schema } from '../../src/lib/betsApi.js';
import { validateDossier, reconcile, voteGrid, median, probFor } from '../../src/bot/reviewPanel.js';
import { sideOfSelection } from '../../src/bot/marketSelector.js';
import { wrongEvidence } from '../../src/lib/evidence.js';

const STEPS = ['engine', 'detail', 'scores24', 'fotmob', 'news', 'odds'];
const PRE = { detail: ['engine'], scores24: ['detail'], fotmob: ['detail'], news: ['scores24', 'fotmob'], odds: ['news'] };
const sha = (x) => createHash('sha256').update(typeof x === 'string' ? x : JSON.stringify(x)).digest('hex');
const isGoals = (s) => /^(Home |Away )?(Over|Under) |^BTTS /.test(s);
const no = (status, code, error) => { throw Object.assign(new Error(error), { status, code }); };
const must = (name, b) => { const e = validate(schema(name), b); if (e.length) no(422, 'SCHEMA_INVALID', `${name}: ${e.slice(0, 4).join('; ')}`); };
const near = (a, b) => Math.abs(a - b) <= 0.011;

export function createFakeServer(fixtures) {
  const runs = [];
  const log = [];
  const trace = [];
  let ids = 0;

  const out = (m) => m.ruled_out;
  const dataStatus = (m) => out(m) ? 'ruled_out'
    : Object.values(m.steps).some((s) => ['failed', 'blocked_budget'].includes(s.status)) || (m.steps.engine && m.steps.engine.status !== 'ok') || (m.steps.detail && m.steps.detail.status !== 'ok') ? 'blocked'
      : STEPS.every((k) => m.steps[k]) && m.markets ? 'complete' : Object.keys(m.steps).length ? 'collecting' : 'pending';
  const live = (r) => r.matches.filter((m) => !out(m));
  const withData = (r) => live(r).filter((m) => m.steps.detail?.status === 'ok');
  const councilDone = (r, m, round) => ['c1', 'c2', 'c3'].every((c) => r.council.some((x) => x.round === round && x.slug === m.slug && x.member === c && !x.superseded));
  const short = (r) => r.shortlist?.rows ?? [];
  const lastRound = (r) => [5, 4, 3, 2, 1].find((n) => withData(r).every((m) => councilDone(r, m, n))) ?? 0;
  const version = (list, match) => list.filter(match).length + 1;
  const proven = (steps, lists) => { const bad = lists.flatMap((e) => wrongEvidence(steps, e)); if (bad.length) no(422, 'SCHEMA_INVALID', `dovezi care nu există în dosar: ${bad.join(', ')}`); };
  const shortMatches = (r) => [...new Set(short(r).map((x) => x.slug))].map((s) => r.matches.find((m) => m.slug === s)).filter((m) => !out(m));
  const votesOf = (r, slug) => r.votes.filter((v) => v.slug === slug && !v.superseded && v.shortlist === r.shortlist?.attempt);
  const state = (r, m) => {
    const v = r.validations.filter((x) => x.slug === m.slug && !x.superseded).map((x) => ({ validator: x.validator, matches: [{ slug: m.slug, sources_checked: x.sources_checked, data_checks: x.data_checks }] }));
    const res = r.resolutions.filter((x) => x.slug === m.slug).map((x) => ({ slug: m.slug, field: x.field, found: x.found, resolved_value: x.resolved_value, source: new URL(x.source_url).host, note: x.note }));
    const d = validateDossier([m.slug], v, { resolutions: res })[m.slug];
    // La stale_pick serverul cere markets și shortlist mai noi decât rezolvarea (nu flag-ul picks_updated).
    if (d.status === 'stale_pick') {
      const last = Math.max(...r.resolutions.filter((x) => x.slug === m.slug).map((x) => x.seq));
      if (m.marketsSeq > last && (r.shortlist?.seq ?? 0) > last) return { ...d, status: 'validated' };
    }
    return d;
  };
  const status = (r) => r.closed ? 'closed' : r.abandoned ? 'abandoned'
    : r.slips ? (r.slips.some((s) => s.placed) ? 'monitoring' : 'published') : r.decisions ? 'decided'
      : r.votes.length ? 'voting' : r.validations.length ? 'validating' : r.shortlist ? 'shortlisted' : r.council.length ? 'council'
        : r.matches.some((m) => Object.keys(m.steps).length) ? 'collecting' : 'open';

  const docsSha = (d) => sha(JSON.stringify([d.spec, d.plan, d.tasks]));
  const cleanDocs = (r) => { const d = r.docs.at(-1); return Boolean(d?.reviews.at(-1)?.verdict === 'CLEAN'); };
  const RULE_IDS = ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8'];
  // Bilete publicate, niciunul pus, iar ultimul start al legurilor a trecut.
  const unplayed = (r) => Boolean(r.slips?.length) && !r.slips.some((s) => s.placed)
    && r.slips.every((s) => s.legs.every((l) => r.matches.find((x) => x.slug === l.slug).kickoff_at <= fixtures.now));
  function taskState(r, t) {
    const m = t.slug && r.matches.find((x) => x.slug === t.slug);
    if (m && dataStatus(m) === 'blocked' && !(/^council/.test(t.stage) && m.steps.detail?.status === 'ok') && !(t.stage === 'markets' ? m.markets : m.steps[t.stage])) return { done: true, note: 'blocat: sursă eșuată' };
    if (['placed', 'alert', 'result'].includes(t.stage) && unplayed(r)) return { done: true, note: 'bilet nepus' };
    if (m && out(m)) return { done: true, note: `scos: ${m.ruled_out ?? 'ruled_out'}` };
    if (m) {
      if (t.stage === 'markets') return { done: Boolean(m.markets) };
      if (/^council/.test(t.stage)) return m.steps.detail && m.steps.detail.status !== 'ok' ? { done: true, note: 'fără date' } : { done: councilDone(r, m, Number(t.stage.at(-1))) };
      return { done: Boolean(m.steps[t.stage]) };
    }
    const sm = r.shortlist ? shortMatches(r) : [];
    const placed = (r.slips ?? []).filter((s) => s.placed);
    const none = r.slips && !r.slips.length;
    const done = { shortlist: () => Boolean(r.shortlist), validation: () => Boolean(r.shortlist) && (Boolean(r.slips) || sm.every((x) => state(r, x).status === 'validated')),
      vote: () => Boolean(r.shortlist) && sm.every((x) => votesOf(r, x.slug).length >= 3), decide: () => Boolean(r.decisions), slips: () => Boolean(r.slips),
      placed: () => Boolean(none || placed.length), alert: () => Boolean(none || (placed.length && placed.every((s) => s.legs.every((l) => r.alerts.some((a) => a.slip_id === s.id && a.leg_no === l.leg_no))))),
      result: () => Boolean(none || (placed.length && placed.every((s) => s.legs.every((l) => l.result)))) }[t.stage];
    return { done: done?.() ?? false };
  }

  function next(r) {
    // După publicare, alertele, rezultatele și close nu depind de review.
    if (!r.slips && !r.docs.length) return [{ step: 'docs' }];
    if (!r.slips && !cleanDocs(r)) return [{ step: 'docs_review' }];
    const t = [];
    const add = (step, m, extra = {}) => t.push({ step, slug: m?.slug ?? null, ...extra });
    for (const step of [...STEPS, 'markets']) {
      for (const m of live(r)) {
        if (dataStatus(m) === 'blocked') continue;
        const done = step === 'markets' ? m.markets : m.steps[step];
        const pre = step === 'markets' ? ['odds'] : PRE[step] ?? [];
        if (!done && pre.every((p) => m.steps[p])) add(step, m);
      }
      if (t.length) return t;
    }
    for (const round of [1, 2]) {
      for (const m of withData(r)) if (!councilDone(r, m, round)) add(`council${round}`, m);
      if (t.length) return t;
    }
    if (!r.shortlist) return [{ step: 'shortlist' }];
    if (!r.slips) {
      for (const m of shortMatches(r)) {
        const d = state(r, m).status;
        if (d === 'incomplete') add('validation', m); else if (d === 'disputed') add('resolution', m); else if (d === 'stale_pick') add('markets', m, { note: 'stale_pick' });
      }
      if (t.length) return t;
      for (const m of shortMatches(r)) if (votesOf(r, m.slug).length < 3) add('vote', m);
      if (t.length) return t;
      return [{ step: r.decisions ? 'slips' : 'decide' }];
    }
    for (const s of r.slips) if (!s.placed) add('placed', null, { slip_id: s.id, waits_owner: true });
    for (const s of r.slips.filter((x) => x.placed)) for (const l of s.legs) {
      const al = r.alerts.find((a) => a.slip_id === s.id && a.leg_no === l.leg_no);
      if (!al) add('alert', { slug: l.slug }, { slip_id: s.id });
      else if (al.status === 'scheduled' && al.due_at <= fixtures.now) add('alert_check', { slug: l.slug }, { alert_id: al.id });
      if (!l.result && fixtures.finished.has(l.slug)) add('result', { slug: l.slug }, { slip_id: s.id, leg_no: l.leg_no });
    }
    if (!t.filter((x) => x.step !== 'placed').length && (!r.slips.length || unplayed(r) || (r.slips.some((s) => s.placed) && canClose(r)))) add('close');
    return t;
  }
  const canClose = (r) => r.slips && r.slips.filter((s) => s.placed).every((s) => s.legs.every((l) => l.result && r.alerts.some((a) => a.slip_id === s.id && a.leg_no === l.leg_no && ['done', 'missed', 'cancelled'].includes(a.status))));

  const view = (r) => ({ run_id: r.id, window_from: r.window_from, window_to: r.window_to, status: status(r), matches: r.matches.map((m) => ({ slug: m.slug, home: m.home, away: m.away, league: m.league, kickoff_at: m.kickoff_at, data_status: dataStatus(m), status_reason: m.ruled_out ?? null, steps: Object.fromEntries(Object.entries(m.steps).map(([k, v]) => [k, v.status])) })),
    missing: Object.fromEntries([...STEPS, 'markets'].map((k) => [k, live(r).filter((m) => (k === 'markets' ? !m.markets : !m.steps[k])).map((m) => m.slug)])) });

  function seatOf(r, secret, role, seat) {
    const s = r.seats.find((x) => !x.superseded && x.role === role && x.seat === seat);
    if (!secret || !s || s.hash !== sha(secret)) no(403, 'SEAT_MISMATCH', `headerul nu e al locului ${role} ${seat}`);
    return s;
  }

  function dossier(r, q, secret) {
    seatOf(r, secret, q.role, q.member);
    if (q.role === 'council') {
      const strip = (v) => Array.isArray(v) ? v.map(strip) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !/odds|market|price|bookmaker|implied|edge|ev_pct|favourite/i.test(k)).map(([k, x]) => [k, strip(x)])) : v;
      return { matches: withData(r).map((m) => ({ slug: m.slug, steps: strip(Object.fromEntries(['detail', 'scores24', 'fotmob', 'news'].map((k) => [k, m.steps[k]?.payload]))),
        ...(Number(q.round) > 1 ? { previous_rounds: r.council.filter((x) => x.round < Number(q.round) && x.slug === m.slug && !x.superseded).map(({ member, round, picks, rationale }) => ({ member, round, picks, rationale })) } : {}) })) };
    }
    const ms = shortMatches(r).filter((m) => !q.slug || m.slug === q.slug);
    const base = (m) => ({ slug: m.slug, match: { home: m.home, away: m.away, league: m.league, kickoff_at: m.kickoff_at } });
    if (q.role === 'validator') return { matches: ms.map((m) => ({ ...base(m), ours: Object.fromEntries(['detail', 'scores24', 'fotmob', 'news', 'odds'].map((k) => [k, m.steps[k]?.payload])) })) };
    const m = ms[0];
    if (!m || state(r, m).status !== 'validated') no(409, 'STEP_OUT_OF_ORDER', 'meciul nu e validat');
    const body = { ...base(m), steps: { detail: m.steps.detail.payload, news: m.steps.news.payload }, resolutions: r.resolutions.filter((x) => x.slug === m.slug),
      grid: voteGrid(short(r).filter((x) => x.slug === m.slug)) };
    return { ...body, role: 'voter', dossier_sha256: sha(body) };
  }

  function shortlist(r, b) {
    must('shortlist', b);
    for (const m of live(r)) if (!['complete', 'blocked'].includes(dataStatus(m))) no(409, 'GATE_INCOMPLETE', `${m.slug} e ${dataStatus(m)}`);
    for (const m of withData(r)) if (!councilDone(r, m, 2)) no(409, 'GATE_INCOMPLETE', `runda 2 incompletă pe ${m.slug}`);
    const seen = new Set();
    for (const row of b.rows) {
      const m = r.matches.find((x) => x.slug === row.slug);
      const bad = (w) => no(422, 'SCHEMA_INVALID', `${row.slug} ${row.selection}: ${w}`);
      if (!m || out(m)) bad('meci ruled_out');
      if (seen.has(row.slug)) bad('două rânduri pe meci'); seen.add(row.slug);
      const ps = r.council.filter((x) => x.round === lastRound(r) && x.slug === row.slug && !x.superseded).map((x) => x.picks.find((p) => p.selection === row.selection)).filter(Boolean);
      if (ps.length < 3) bad(`doar ${ps.length}/3`);
      if (Math.abs(median(ps.map((p) => p.prob)) - row.council_prob) > 0.001) bad('council_prob ≠ mediana');
      const mk = m.markets?.find((x) => x.selection === row.selection);
      const cap = Math.min(row.council_prob, ...row.model_probs.map((x) => x.prob), ...['model', 'own'].map((k) => mk?.prob_by_source[k]).filter(Number.isFinite).map((p) => p + 0.01));
      if (row.prob > cap + 0.001) bad(`prob ${row.prob} > plafon ${cap}`);
      if (row.prob < 0.78 || row.odds < 1.15) bad('sub prag');
      if (row.odds > 0 && !(mk && near(mk.odds, row.odds))) bad(`cota ${row.odds} ≠ markets ${mk?.odds ?? '—'}`);
      const rot = (m.steps.news?.payload?.rotation ?? []).find((x) => x.team === sideOfSelection(row.selection) && (x.level === 'heavy' || x.changes >= 5));
      if (rot) bad('rotație');
      const e = m.steps.engine.payload;
      if (e.excluded && e.pick?.selection === row.selection) bad('exclus de motor');
      if (![m.steps.scores24?.status, m.steps.fotmob?.status].includes('ok')) bad('nici scores24 nici fotmob ok');
    }
    r.shortlist = { attempt: (r.shortlist?.attempt ?? 0) + 1, rows: b.rows, excluded: b.excluded, seq: ++ids };
    r.decisions = null;
    return { id: ids };
  }

  function decide(r) {
    if (!r.shortlist) no(409, 'GATE_INCOMPLETE', 'lipsește lista scurtă');
    const ms = shortMatches(r);
    for (const m of ms) if (state(r, m).status !== 'validated') no(409, 'GATE_INCOMPLETE', `${m.slug} e ${state(r, m).status}`);
    for (const m of ms) if (votesOf(r, m.slug).length < 3) no(409, 'GATE_INCOMPLETE', `voturi lipsă pe ${m.slug}`);
    const picks = short(r).filter((x) => ms.some((m) => m.slug === x.slug));
    const votes = ['a1', 'a2', 'a3'].map((a) => ({ voter: a, predictions: r.votes.filter((v) => v.voter === a && !v.superseded && v.shortlist === r.shortlist.attempt).map((v) => ({ slug: v.slug, probs: v.probs, picks: v.picks })) }));
    const rec = reconcile(picks, votes);
    r.decisions = rec.rows.map((row) => ({ id: ++ids, slug: row.slug, selection: row.selection, verdict: row.verdict, reason: row.reason ?? '', final_prob: row.final_prob, ev: row.ev ?? null,
      ballots: votesOf(r, row.slug).map((v) => ({ voter: v.voter, prob: probFor(v.probs, row.selection), supports: v.picks.includes(row.selection) })) }));
    return { id: ids, ids: r.decisions.map((d) => d.id) };
  }

  function slips(r, b) {
    must('slips', b);
    if (!r.decisions) no(409, 'GATE_INCOMPLETE', 'lipsește decide');
    const used = new Set();
    for (const s of b.slips) {
      const bad = (w) => no(409, 'SLIP_INVALID', `${s.kind}: ${w}`);
      for (const l of s.legs) {
        const d = r.decisions.find((x) => x.slug === l.slug && x.selection === l.selection);
        const row = short(r).find((x) => x.slug === l.slug && x.selection === l.selection);
        const m = r.matches.find((x) => x.slug === l.slug);
        if (!d || !row || out(m)) bad(`leg fără decizie curentă ${l.slug} ${l.selection}`);
        if (Math.abs(l.prob - d.final_prob) > 0.001 || !near(l.odds, row.odds)) bad('prob/cotă diferite de decizie');
        if (isGoals(l.selection) && !['predictcamp', 'scores24'].includes(m.steps.detail.payload.granular_source)) bad('leg pe goluri fără granular');
        if (s.kind === 'value' && !(d.verdict === 'confirmed' && d.final_prob * l.odds > 1 && !row.unvalidated)) bad('nu e valoare');
        if (s.kind === 'builder') {
          if (d.final_prob < 0.8 || d.ballots.filter((x) => x.prob >= 0.8).length < 2) bad('sub 80%');
          if (used.has(l.slug)) bad('meci în două buildere'); used.add(l.slug);
        }
      }
      if (s.kind === 'builder' && (s.legs.length < 2 || new Set(s.legs.map((l) => l.slug)).size !== s.legs.length)) bad('2–3 meciuri diferite');
      if (s.kind === 'value' && s.legs.length > 2) bad('max 2 leguri');
      if (!near(s.total_odds, s.legs.reduce((o, l) => o * l.odds, 1)) || Math.abs(s.prob - s.legs.reduce((p, l) => p * l.prob, 1)) > 0.001) bad('aritmetică');
    }
    if (b.slips.filter((s) => s.kind === 'builder').length > 3) no(409, 'SLIP_INVALID', 'max 3 buildere');
    r.slips = b.slips.map((s) => ({ ...s, id: ++ids, placed: false, legs: s.legs.map((l, i) => ({ ...l, leg_no: i + 1 })) }));
    return { id: ids, ids: r.slips.map((s) => s.id) };
  }

  function handle(method, url, body, secret) {
    const u = new URL(url, 'http://x');
    if (u.pathname.endsWith('/v1/health')) return { status: 'ok' }; // `bets.js open` verifică API-ul întâi (spec 005)
    const p = u.pathname.replace(/^\/api\/public\/v1\/bets/, '').split('/').filter(Boolean);
    const q = Object.fromEntries(u.searchParams);
    if (p[0] === 'runs' && p.length === 1) {
      must('run', body);
      const same = runs.find((r) => r.key === body.idempotency_key);
      if (same) return view(same);
      const r = { id: runs.length + 1, window_from: body.window_from, window_to: body.window_to, key: body.idempotency_key, seats: [], docs: [], council: [], validations: [], resolutions: [], votes: [], alerts: [],
        matches: fixtures.matches.filter((m) => !body.scope_slugs || body.scope_slugs.includes(m.slug)).map((m) => ({ ...m, steps: {} })) };
      runs.push(r);
      return view(r);
    }
    if (p[0] === 'alerts') {
      if (p[1] === 'due') return { alerts: runs.flatMap((r) => r.alerts.filter((a) => a.status === 'scheduled' && a.due_at <= fixtures.now)) };
      const r = runs.find((x) => x.alerts.some((a) => a.id === Number(p[1])));
      const a = r?.alerts.find((x) => x.id === Number(p[1])) ?? no(404, 'NOT_FOUND', 'alertă');
      if (p[2] === 'claim') { a.status = 'claimed'; return { id: a.id }; }
      if (p[2] === 'checks' && p[4] === 'email') { a.email = body.email_message_id; return { id: a.id }; }
      must('alert-check', body);
      const names = (s) => [...(s?.home?.starters ?? []), ...(s?.away?.starters ?? [])];
      if (body.verdict === 'still_valid' && a.baseline.lineup && !body.observed.lineup) no(422, 'SCHEMA_INVALID', 'still_valid fără echipe');
      const changes = a.baseline.lineup && body.observed.lineup ? names(a.baseline.lineup).filter((n) => !names(body.observed.lineup).includes(n)).length : 0;
      if (changes >= 5 && body.verdict === 'still_valid') no(422, 'SCHEMA_INVALID', `${changes} schimbări cu still_valid`);
      a.status = body.verdict === 'unpublished_lineup' ? (a.retried ? 'missed' : 'scheduled') : 'done';
      a.retried = true;
      return { id: ++ids, attempt: 1, shifts: { changes }, alert_status: a.status };
    }
    if (p[0] === 'slips') {
      const r = runs.find((x) => x.slips?.some((s) => s.id === Number(p[1])));
      const s = r?.slips.find((x) => x.id === Number(p[1])) ?? no(404, 'NOT_FOUND', 'bilet');
      if (r.closed || r.abandoned) no(409, 'RUN_CLOSED', 'închisă');
      if (p[2] === 'placed') { must('placed', body); s.placed = true; s.stake = body.stake; return { id: s.id }; }
      must('result', body);
      const l = s.legs.find((x) => x.leg_no === Number(p[3]));
      if (body.result !== 'unresolved' && !fixtures.finished.has(l.slug)) no(422, 'SCHEMA_INVALID', 'meci neterminat');
      l.result = body.result;
      for (const a of r.alerts.filter((x) => x.slip_id === s.id && x.leg_no === l.leg_no && body.result === 'unresolved')) a.status = 'cancelled';
      return { id: ++ids };
    }
    const r = runs[Number(p[1]) - 1] ?? no(404, 'NOT_FOUND', 'rulare');
    const [, , a, slug, b] = p;
    if (method === 'GET') {
      if (!a) return view(r);
      if (a === 'docs') {
        const d = r.docs.at(-1);
        return { current: d ? { version: r.docs.length, sha256: d.sha256, spec: d.spec, plan: d.plan, tasks: d.tasks.map((t) => ({ ...t, ...taskState(r, t) })), review: d.reviews.at(-1) ?? null } : null,
          versions: r.docs.map((x, i) => ({ version: i + 1, sha256: x.sha256, reviews: x.reviews })) };
      }
      if (a === 'next') return { status: status(r), tasks: next(r).slice(0, Number(q.limit ?? 50)) };
      if (a === 'dossier') return dossier(r, q, secret);
      if (a === 'council') {
        const round = Number(q.round ?? lastRound(r));
        if (lastRound(r) < 2) no(409, 'SEALED', 'runda 2 incompletă');
        if (r.shortlist && !shortMatches(r).some((m) => state(r, m).status === 'stale_pick') && !shortMatches(r).every((m) => votesOf(r, m.slug).length >= 3)) no(409, 'SEALED', 'există listă scurtă curentă');
        return { round, positions: r.council.filter((x) => x.round === round && !x.superseded).map(({ member, slug: s, picks }) => ({ member, slug: s, picks })) };
      }
      if (a === 'history') {
        const s = q.match;
        const sealed = short(r).some((x) => x.slug === s) && votesOf(r, s).length < 3;
        const group = (list, key) => [...new Set(list.map((x) => x[key]))].sort().map((v) => [v, list.filter((x) => x[key] === v)]);
        return { slug: s,
          rounds: sealed ? [] : group(r.council.filter((x) => x.slug === s), 'round').map(([round, positions]) => ({ round, positions: positions.map(({ member, name, version: v, superseded = false, picks, rationale, created_at }) => ({ member, name, version: v, superseded, picks, rationale, created_at })) })),
          votes: sealed ? [] : group(r.votes.filter((x) => x.slug === s), 'version').map(([v, ballots]) => ({ version: v, ballots: ballots.map(({ voter, name, probs, picks, reasons, evidence, rationale, dossier_sha256, shortlist: n, superseded = false, created_at }) => ({ voter, name, probs, picks, reasons, evidence, rationale, dossier_sha256, shortlist_attempt: n, superseded, created_at })) })) };
      }
      if (a === 'report') return { run_id: r.id, status: status(r), matches: view(r).matches, shortlist: short(r), decisions: r.decisions ?? [], slips: r.slips ?? [], alerts: r.alerts,
        takeovers: r.seats.filter((s) => s.reason && s.role !== 'reviewer').map((s) => ({ role: s.role, seat: s.seat, name: s.name, reason: s.reason })) };
      no(404, 'NOT_FOUND', a);
    }
    if (a === 'abandon') { r.abandoned = true; return { id: r.id }; }
    if (r.closed || r.abandoned) no(409, 'RUN_CLOSED', 'rulare închisă');
    if (a === 'docs') {
      must('docs', body);
      const h = docsSha(body);
      if (r.docs.at(-1)?.sha256 !== h) r.docs.push({ ...body, sha256: h, reviews: [] });
      return { version: r.docs.length, sha256: h };
    }
    if (a === 'docs-review') {
      must('docs-review', body);
      const seat = seatOf(r, secret, 'reviewer', 'r1');
      const d = r.docs.at(-1);
      if (d?.sha256 !== body.sha256) no(409, 'STEP_OUT_OF_ORDER', 'review pe o versiune veche');
      const unchecked = [...r.matches.map((m) => m.slug).filter((s) => !body.checked.matches.includes(s)), ...RULE_IDS.filter((i) => !body.checked.rules.includes(i))];
      if (body.verdict === 'CLEAN' && (body.findings.length || unchecked.length)) no(422, 'SCHEMA_INVALID', `CLEAN cere findings gol și tot verificat; neverificat: ${unchecked.join(', ')}`);
      if (body.verdict === 'NOT_CLEAN' && !body.findings.length) no(422, 'SCHEMA_INVALID', 'NOT_CLEAN fără findings');
      if (body.verdict === 'CLEAN' && r.docs.some((v) => v.sha256 === d.sha256 && v.reviews.some((x) => x.verdict === 'NOT_CLEAN'))) no(409, 'STEP_OUT_OF_ORDER', 'versiunea a fost respinsă: trimite una nouă');
      d.reviews.push({ ...body, name: seat.name });
      return { version: r.docs.length, verdict: body.verdict };
    }
    if (a === 'seats') {
      const hash = sha(secret ?? '');
      const held = r.seats.find((s) => !s.superseded && s.role === body.role && s.seat === body.seat);
      if (held?.hash === hash) return { id: held.id, ...body };
      if (r.seats.some((s) => !s.superseded && s.hash === hash)) no(409, 'SEAT_TAKEN', 'secretul ține deja un loc');
      if (held && !body.takeover_reason) no(409, 'SEAT_TAKEN', `${body.seat} e ocupat`);
      if (held && body.role === 'reviewer') held.superseded = true;
      if (held && body.role !== 'reviewer') {
        if (r.slips?.some((s) => s.placed)) no(409, 'STEP_OUT_OF_ORDER', 'bilet deja pus');
        held.superseded = true;
        // 1.0.5 §10: voturile deja dezvăluite (3 pe lista curentă) rămân și numără.
        const revealed = new Set(r.votes.map((x) => x.slug).filter((s) => r.shortlist && votesOf(r, s).length >= 3));
        for (const x of [...r.council, ...r.validations]) if (x.seatId === held.id) x.superseded = true;
        for (const x of r.votes) if (x.seatId === held.id && !revealed.has(x.slug)) x.superseded = true;
        if (body.role === 'council' && r.shortlist) r.shortlist = null;
        r.decisions = null;
      }
      r.seats.push({ id: ++ids, role: body.role, seat: body.seat, name: body.name, hash, reason: held ? body.takeover_reason : null });
      return { id: ids, role: body.role, seat: body.seat, name: body.name };
    }
    if (a === 'council') {
      must('council', body);
      const round = Number(slug);
      const seat = seatOf(r, secret, 'council', body.member);
      const m = r.matches.find((x) => x.slug === body.slug);
      if (!m?.markets || out(m)) no(409, 'STEP_OUT_OF_ORDER', 'markets lipsă sau meci scos');
      if (!(round >= 1 && round <= 5) || (round > 1 && !withData(r).every((x) => councilDone(r, x, round - 1)))) no(409, 'STEP_OUT_OF_ORDER', `runda ${round - 1} incompletă`);
      proven(dossier(r, { role: 'council', member: body.member, round: String(round) }, secret).matches.find((x) => x.slug === m.slug).steps, body.picks.map((p) => p.evidence));
      const prev = r.council.filter((x) => x.round === round && x.slug === m.slug && x.member === body.member);
      for (const x of prev) x.superseded = true;
      r.council.push({ ...body, round, seatId: seat.id, name: seat.name, version: prev.length + 1, created_at: new Date().toISOString() });
      return { id: ++ids };
    }
    if (a === 'shortlist') { if (r.slips?.some((s) => s.placed)) no(409, 'STEP_OUT_OF_ORDER', 'bilet pus'); return shortlist(r, body); }
    if (a === 'decide') return decide(r);
    if (a === 'slips') return slips(r, body);
    if (a === 'alerts') {
      must('alert', body);
      const s = r.slips.find((x) => x.id === body.slip_id && x.placed) ?? no(409, 'STEP_OUT_OF_ORDER', 'bilet nepus');
      const leg = s.legs.find((x) => x.leg_no === body.leg_no);
      const m = r.matches.find((x) => x.slug === leg.slug);
      r.alerts.push({ id: ++ids, run_id: r.id, slip_id: s.id, leg_no: leg.leg_no, slug: leg.slug, due_at: new Date(Date.parse(m.kickoff_at) - 55 * 60000).toISOString(), status: 'scheduled', baseline: body.baseline });
      return { id: ids };
    }
    if (a === 'close') {
      if (!r.slips || !canClose(r)) no(409, 'GATE_INCOMPLETE', 'alerte sau rezultate lipsă');
      const open = (r.docs.at(-1)?.tasks ?? []).filter((t) => !taskState(r, t).done);
      if (open.length) no(409, 'GATE_INCOMPLETE', `taskuri nebifate: ${open.map((t) => t.id).join(', ')}`);
      r.closed = true; return { id: r.id }; }
    if (a === 'matches') {
      const m = r.matches.find((x) => x.slug === slug) ?? no(404, 'NOT_FOUND', 'meci');
      if (b === 'steps') {
        if (!cleanDocs(r)) no(409, 'GATE_INCOMPLETE', 'spec / plan / taskuri fără review CLEAN');
        const step = p[5];
        must('step', body);
        if (body.status === 'ok') must(`step-${step}`, body.payload);
        for (const x of PRE[step] ?? []) if (!m.steps[x]) no(409, 'STEP_OUT_OF_ORDER', `${step} cere ${x}`);
        if (body.status === 'ok' && step === 'scores24' && Math.abs(Date.parse(body.payload.match_date) - Date.parse(m.kickoff_at)) > 2 * 864e5) no(422, 'SCHEMA_INVALID', 'match_date departe de kickoff');
        if (body.status === 'ok' && step === 'fotmob' && Math.abs(Date.parse(body.payload.kickoff_utc) - Date.parse(m.kickoff_at)) > 864e5) no(422, 'SCHEMA_INVALID', 'kickoff_utc diferă');
        m.steps[step] = body;
        return { id: ++ids };
      }
      if (b === 'markets') {
        must('markets', body);
        if (!m.steps.odds) no(409, 'STEP_OUT_OF_ORDER', 'markets cere odds');
        for (const x of body.rows) { const v = Object.values(x.prob_by_source); if (v.length && Math.abs(Math.min(...v) - x.prob_eval) > 0.001) no(422, 'SCHEMA_INVALID', `${x.selection}: prob_eval`); }
        m.markets = body.rows; m.marketsSeq = ++ids;
        return { id: ids };
      }
      if (b === 'validations') {
        must('validation', body);
        const seat = seatOf(r, secret, 'validator', body.validator);
        if (!shortMatches(r).includes(m)) no(409, 'STEP_OUT_OF_ORDER', 'nu e pe shortlist');
        for (const x of r.validations) if (x.slug === m.slug && x.validator === body.validator) x.superseded = true;
        r.validations.push({ ...body, slug: m.slug, seatId: seat.id });
        return { id: ++ids };
      }
      if (b === 'resolutions') { must('resolution', body); r.resolutions.push({ ...body, slug: m.slug, seq: ++ids }); return { id: ids }; }
      if (b === 'votes') {
        must('vote', body);
        const seat = seatOf(r, secret, 'voter', body.voter);
        const d = dossier(r, { role: 'voter', member: body.voter, slug: m.slug }, secret);
        if (d.dossier_sha256 !== body.dossier_sha256) no(409, 'STEP_OUT_OF_ORDER', 'dosar vechi');
        const lack = d.grid.filter((k) => !/corner|card/i.test(k) && !(k in body.probs));
        if (lack.length) no(422, 'SCHEMA_INVALID', `lipsesc din probs: ${lack.join(', ')}`);
        proven(d.steps, [body.evidence, ...body.reasons.map((x) => x.evidence)]);
        const unexplained = body.picks.filter((p) => !body.reasons.some((x) => x.selection === p));
        if (unexplained.length) no(422, 'SCHEMA_INVALID', `fără motiv: ${unexplained.join(', ')}`);
        const unsealed = votesOf(r, m.slug).length >= 3;
        const mine = r.votes.filter((x) => x.slug === m.slug && x.voter === body.voter).at(-1);
        if (unsealed && (!mine || (mine.dossier_sha256 === body.dossier_sha256 && mine.shortlist === r.shortlist.attempt))) no(409, 'SEALED', 'voturile meciului au fost deja vizibile');
        const v = version(r.votes, (x) => x.slug === m.slug && x.voter === body.voter);
        for (const x of r.votes) if (x.slug === m.slug && x.voter === body.voter) x.superseded = true;
        r.votes.push({ ...body, slug: m.slug, shortlist: r.shortlist.attempt, seatId: seat.id, name: seat.name, version: v, created_at: new Date().toISOString() });
        return { id: ++ids };
      }
    }
    return no(404, 'NOT_FOUND', url);
  }

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let code = 200;
      let body;
      try { body = handle(req.method, req.url, raw ? JSON.parse(raw) : null, req.headers['x-bets-agent']); } catch (err) {
        code = err.status ?? 500; body = { code: err.code ?? 'SIM_BUG', error: err.status ? err.message : err.stack };
        log.push(`${code} ${body.code} ${req.method} ${req.url.replace(/.*\/bets/, '')}: ${err.message.slice(0, 160)}`);
      }
      trace.push({ method: req.method, path: req.url.replace(/.*\/bets/, ''), seat: Boolean(req.headers['x-bets-agent']), body: raw ? JSON.parse(raw) : null, code, response: body });
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    });
  });
  return { server, runs, log, trace, fixtures };
}
