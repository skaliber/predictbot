import test from 'node:test';
import assert from 'node:assert/strict';
import {
  activeLabModels, labLeagueFor, unmappedLeagues, normalizeMatchLab, deltaVerdict,
  evaluationSummary, createLabClient, labMarkdown,
} from '../src/bot/labCheck.js';

const NOTICE = 'Model experimental din laboratorul ProphitBet; nu este o predicție PredictCamp, nu apare pe site și nu este o recomandare.';
const model = (id, league_id, algorithm, status = 'active') => ({ id, league_id, algorithm, target: 'result', status, calibrated: true, calibrator_version: 1 });
const MODELS = { experimental: true, notice: NOTICE, available: true, models: [
  model(1, 128, 'lda'), model(3, 128, 'svm'), model(7, 128, 'lightgbm'), model(2, 4493, 'random_forest'), model(9, 279, 'svm', 'suspended'),
] };
// Forma de producție (10 dec 2026), Wisła Płock – Raków.
const pred = (model_id, p1, px, p2, extra = {}) => ({
  model_id, issued_at: '2026-12-10T09:22:05.774Z', frozen: false, calibrator_version: 1,
  probabilities: { 1: p1, X: px, 2: p2 }, double_chance: { 12: p1 + p2, '1X': p1 + px, X2: px + p2 }, ...extra,
});
const MATCH_LAB = { experimental: true, notice: NOTICE, available: true, match_slug: 'ekstraklasa-a-vs-b-2026-12-11',
  models: [pred(1, 0.42818, 0.2641, 0.30772), pred(3, 0.46198, 0.26042, 0.27759), pred(7, 0.50045, 0.23496, 0.26459)] };
const EKS = { home: 'Wisla Plock', away: 'Rakow', league: 'Ekstraklasa', kickoff: '2026-12-11T17:00:00Z' };

test('activeLabModels: doar active; feed oprit → []', () => {
  assert.deepEqual(activeLabModels(MODELS).map((m) => m.id), [1, 3, 7, 2]);
  assert.deepEqual(activeLabModels({ experimental: true, available: false, reason: 'feed_disabled' }), []);
  assert.deepEqual(activeLabModels(null), []);
});

test('labLeagueFor: liga după nume, doar dacă are model activ (Liga MX are doar unul suspendat)', () => {
  const act = activeLabModels(MODELS);
  assert.equal(labLeagueFor(EKS, act), 128);
  assert.equal(labLeagueFor({ league: 'First Division A' }, act), 4493);
  assert.equal(labLeagueFor({ league: 'Liga MX' }, act), null, 'model suspendat → liga nu e acoperită');
  assert.equal(labLeagueFor({ league: 'Premier League' }, act), null);
  assert.equal(labLeagueFor({}, act), null);
  assert.deepEqual(unmappedLeagues([model(1, 128, 'lda'), model(2, 77777, 'knn')]), [77777]);
});

test('normalizeMatchLab: fiecare model separat, fracții, dubla șansă; fără medie', () => {
  const n = normalizeMatchLab(MATCH_LAB, activeLabModels(MODELS));
  assert.equal(n.available, true);
  assert.equal(n.models.length, 3, 'trei modele, nu un „consens"');
  const lda = n.models.find((m) => m.algorithm === 'lda');
  assert.equal(lda.p1, 0.42818);
  assert.equal(lda.px, 0.2641);
  assert.equal(lda.p2, 0.30772);
  assert.ok(Math.abs(lda.p1 + lda.px + lda.p2 - 1) < 1e-4, '1X2 însumează 1');
  assert.ok(Math.abs(lda.p1x - (lda.p1 + lda.px)) < 1e-9);
  assert.equal(n.notice, NOTICE);
  assert.ok(!('avg' in n) && !('consensus' in n));
});

test('normalizeMatchLab: acceptă și câmpurile din specificație (p1/px/p2, predicted_at)', () => {
  const n = normalizeMatchLab({ available: true, models: [{ model_id: 2, p1: 0.6, px: 0.2, p2: 0.2, p1x: 0.8, p12: 0.8, px2: 0.4, predicted_at: 't', actual: '1', log_loss: 0.51, settled_at: 's', frozen: true }] }, activeLabModels(MODELS));
  assert.deepEqual([n.models[0].p1, n.models[0].px2, n.models[0].issued_at, n.models[0].actual, n.models[0].log_loss, n.models[0].frozen], [0.6, 0.4, 't', '1', 0.51, true]);
});

test('normalizeMatchLab: model suspendat dispare; feed oprit și models: [] nu sunt erori', () => {
  const act = activeLabModels({ available: true, models: [model(1, 128, 'lda'), model(3, 128, 'svm', 'suspended')] });
  assert.deepEqual(normalizeMatchLab(MATCH_LAB, act).models.map((m) => m.algorithm), ['lda']);
  assert.deepEqual(normalizeMatchLab({ available: false, reason: 'validation_pending', notice: NOTICE }, act), { available: false, reason: 'validation_pending', notice: NOTICE, models: [] });
  const empty = normalizeMatchLab({ available: true, models: [] }, act);
  assert.equal(empty.available, true);
  assert.equal(empty.reason, 'no_models');
});

test('deltaVerdict: „mai bun" doar cu intervalul întreg sub 0', () => {
  assert.equal(deltaVerdict({ delta_log_loss: -0.026, ci: [-0.04, -0.012] }).verdict, 'mai bun (interval sub 0)');
  assert.equal(deltaVerdict({ delta_log_loss: 0.014, ci: [-0.018, 0.045] }).verdict, 'neconcludent (intervalul trece prin 0)');
  assert.equal(deltaVerdict({ delta_log_loss: 0.03, ci: [0.01, 0.05] }).verdict, 'mai slab (interval peste 0)');
  assert.equal(deltaVerdict({ delta_log_loss: -0.05 }).verdict, 'fără interval', 'Δ negativ fără interval nu e „mai bun"');
  assert.equal(deltaVerdict(null).verdict, 'fără date');
});

test('evaluationSummary: n = 0 (producție, 10 dec) → încă fără meciuri, referințe fără date', () => {
  const e = evaluationSummary({ available: true, model_id: 1, status: 'active', evaluation: { n: 0, few_matches: true, log_loss: null, references: { market: null, ml1x2: null, ensemble: null } } });
  assert.equal(e.n, 0);
  assert.equal(e.few_matches, true);
  assert.equal(e.market.verdict, 'fără date');
});

function fakeApi({ models = MODELS, matchLab = MATCH_LAB, matchErr = null, modelsErr = null } = {}) {
  const calls = { models: 0, match: 0, evaluation: 0 };
  let t = Date.parse('2026-12-10T12:00:00Z');
  const client = createLabClient({
    fetchModels: async () => { calls.models++; if (modelsErr) throw modelsErr; return models; },
    fetchMatchLab: async () => { calls.match++; if (matchErr) throw matchErr; return typeof matchLab === 'function' ? matchLab() : matchLab; },
    fetchEvaluation: async () => { calls.evaluation++; const e = new Error('nf'); e.status = 404; e.code = 'LAB_MODEL_NOT_FOUND'; throw e; },
    now: () => t,
  });
  return { client, calls, advance: (ms) => { t += ms; } };
}

test('client: ligă fără model → nicio cerere pe meci', async () => {
  const { client, calls } = fakeApi();
  const r = await client.forMatch('pl-x', { league: 'Premier League', kickoff: '2026-12-11T15:00:00Z' });
  assert.equal(r.covered, false);
  assert.equal(r.reason, 'league_not_covered');
  assert.equal(calls.match, 0);
});

test('client: feed oprit → „nu există date", fără excepție și fără cereri pe meci', async () => {
  const { client, calls } = fakeApi({ models: { experimental: true, notice: NOTICE, available: false, reason: 'feed_disabled' } });
  const r = await client.forMatch('ekstraklasa-a-vs-b-2026-12-11', EKS);
  assert.deepEqual([r.covered, r.available, r.reason, r.models.length, calls.match], [false, false, 'feed_disabled', 0, 0]);
});

test('client: 404 pe meci / pe evaluare → models: [] și „fără date", nu eroare', async () => {
  const e = new Error('Meci negăsit'); e.status = 404; e.code = 'MATCH_NOT_FOUND';
  const { client } = fakeApi({ matchErr: e });
  const r = await client.forMatch('ekstraklasa-x', EKS);
  assert.deepEqual([r.covered, r.available, r.reason, r.models.length], [true, true, 'no_models', 0]);
  const ev = await client.evaluation(999);
  assert.equal(ev.reason, 'model_not_found');
  assert.equal(ev.market.verdict, 'fără date');
});

test('client: 5xx pe meci → available:false cu motiv, fără excepție', async () => {
  const e = new Error('down'); e.status = 503;
  const { client } = fakeApi({ matchErr: e });
  const r = await client.forMatch('ekstraklasa-x', EKS);
  assert.deepEqual([r.available, r.reason], [false, 'error: 503']);
});

test('client: cache — TTL 1 h, dar expiră la start', async () => {
  const { client, calls, advance } = fakeApi();
  const soon = { ...EKS, kickoff: '2026-12-10T12:30:00Z' };
  await client.forMatch('s', soon);
  await client.forMatch('s', soon);
  assert.equal(calls.match, 1, 'a doua oară din cache');
  advance(31 * 60 * 1000);
  await client.forMatch('s', soon);
  assert.equal(calls.match, 2, 'după start cache-ul de dinainte expiră');
  const later = { ...EKS, kickoff: '2026-12-11T17:00:00Z' };
  await client.forMatch('t', later);
  advance(59 * 60 * 1000);
  await client.forMatch('t', later);
  assert.equal(calls.match, 3);
  advance(2 * 60 * 1000);
  await client.forMatch('t', later);
  assert.equal(calls.match, 4, 'TTL de cel mult 1 h');
  assert.equal(calls.models, 2, 'lista de modele are și ea TTL 1 h');
});

test('client: meci după start (frozen) — rămâne în cache, nu se mai cere', async () => {
  const frozen = { ...MATCH_LAB, models: MATCH_LAB.models.map((p) => ({ ...p, frozen: true, actual: '1', log_loss: 0.84, settled_at: '2026-12-11T19:00:00Z' })) };
  const { client, calls, advance } = fakeApi({ matchLab: frozen });
  const started = { ...EKS, kickoff: '2026-12-10T11:00:00Z' };
  const r = await client.forMatch('f', started);
  assert.ok(r.models.every((m) => m.frozen && m.actual === '1'));
  advance(5 * 60 * 60 * 1000);
  await client.forMatch('f', started);
  assert.equal(calls.match, 1, 'predicția înghețată nu se mai schimbă');
});

test('labMarkdown: un rând pe algoritm, notice-ul afișat, fără limbaj de pariu', () => {
  const lab = { covered: true, ...normalizeMatchLab(MATCH_LAB, activeLabModels(MODELS)) };
  const md = labMarkdown(lab, { 1: evaluationSummary({ evaluation: { n: 0, few_matches: true, references: {} } }) });
  const rows = md.split('\n').filter((l) => /^\| (lda|svm|lightgbm) /.test(l));
  assert.equal(rows.length, 3);
  assert.match(md, /\| lda \| 42\.8% \| 26\.4% \| 30\.8% \| 69\.2% \| 73\.6% \| 57\.2% \|/);
  assert.match(md, /încă fără meciuri decontate/);
  assert.ok(md.includes(NOTICE), 'notice-ul apare');
  assert.ok(!/pariaz|miz[aă]|cot[aă]|\bEV\b|ROI|consens|medie/i.test(md), md);
  assert.equal(labMarkdown({ covered: false }), null, 'ligă neacoperită → niciun bloc');
  assert.match(labMarkdown({ covered: true, available: false, reason: 'feed_disabled', models: [] }), /nu există date/);
  assert.match(labMarkdown({ covered: true, available: true, models: [] }), /niciun model/);
});

test('matchDetail --markdown: blocul Lab doar pe liga acoperită, cu notice; Premier League fără cerere /lab', async () => {
  const http = await import('node:http');
  const { execFile } = await import('node:child_process');
  const { writeFileSync, mkdtempSync, readFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const labHits = [];
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (p.endsWith('/lab/models')) return send(200, MODELS);
    if (/\/lab\/models\/\d+\/evaluation$/.test(p)) return send(200, { available: true, evaluation: { n: 0, few_matches: true, references: { market: null } } });
    if (p.endsWith('/lab')) { labHits.push(p); return send(200, MATCH_LAB); }
    return send(404, { error: 'nf', code: 'NOT_FOUND' });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const dir = mkdtempSync(join(tmpdir(), 'lab-'));
  const reportPath = join(dir, 'report.json');
  const outPath = join(dir, 'detail.json');
  writeFileSync(reportPath, JSON.stringify({ candidates: [
    { slug: 'eks', match: EKS },
    { slug: 'pl', match: { home: 'Arsenal', away: 'Everton', league: 'Premier League', kickoff: '2026-12-11T15:00:00Z' } },
  ], excluded: [] }));
  try {
    const script = fileURLToPath(new URL('../scripts/matchDetail.js', import.meta.url));
    const res = await new Promise((resolve) => execFile(process.execPath, [script, `--report=${reportPath}`, '--slugs=eks,pl', `--out=${outPath}`, '--markdown'],
      { env: { ...process.env, PREDICTCAMP_API_BASE_URL: `http://127.0.0.1:${server.address().port}`, PREDICT_KEY: 'test', API_RETRIES: '0' }, timeout: 20000 },
      (err, stdout, stderr) => resolve({ stdout, stderr, code: err?.code ?? 0 })));
    assert.equal(labHits.length, 1, `doar meciul din Ekstraklasa cere /lab\n${res.stderr}`);
    assert.ok(labHits[0].endsWith('/matches/eks/lab'), labHits[0]);
    const md = res.stdout;
    assert.match(md, /### Lab \(experimental\)/);
    assert.match(md, /Polonia – Ekstraklasa · Wisla Plock – Rakow/);
    assert.match(md, /\| lightgbm \| 50% \|/);
    assert.ok(md.includes(NOTICE));
    assert.ok(!/Arsenal – Everton\*\*/.test(md), 'liga fără model nu primește bloc');
    const out = JSON.parse(readFileSync(outPath, 'utf8'));
    assert.equal(out.matches.eks.lab.models.length, 3);
    assert.equal(out.matches.pl.lab, undefined);
    assert.equal(out.lab.active_models, 4);
    assert.deepEqual(out.lab.unmapped_leagues, []);
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('review 4: notice-ul apare și fără date, și când răspunsul pe meci nu-l are', async () => {
  assert.ok(labMarkdown({ covered: true, available: false, reason: 'validation_pending', notice: NOTICE, models: [] }).includes(NOTICE));
  assert.ok(labMarkdown({ covered: true, available: true, notice: NOTICE, models: [] }).includes(NOTICE));
  const { notice, ...noNotice } = MATCH_LAB;
  const { client } = fakeApi({ matchLab: noNotice });
  const r = await client.forMatch('s', EKS);
  assert.equal(r.notice, NOTICE, 'notice-ul vine din /lab/models');
  const e = new Error('nf'); e.status = 404;
  const r404 = await fakeApi({ matchErr: e }).client.forMatch('s', EKS);
  assert.ok(labMarkdown(r404).includes(NOTICE));
});

test('review 4: un verdict din API fără interval nu trece drept „mai bun"; Δ rotunjit; format necunoscut semnalat', () => {
  assert.equal(deltaVerdict({ delta_log_loss: -0.05, verdict: 'better than market' }).verdict, 'fără interval');
  const d = deltaVerdict({ delta_log_loss: -0.0123456, ci: [-0.0312345, -0.00654321] });
  assert.deepEqual([d.delta, d.ci], [-0.012, [-0.031, -0.007]]);
  const u = deltaVerdict({ diff: -0.02, lo: -0.03, hi: -0.01 });
  assert.equal(u.verdict, 'format necunoscut');
  assert.deepEqual(u.format_warning, ['diff', 'lo', 'hi']);
});

test('review 4: după start, fără predicții înghețate → cache scurt, nu cerere la fiecare apel', async () => {
  const { client, calls, advance } = fakeApi({ matchLab: { available: true, notice: NOTICE, models: [] } });
  const started = { ...EKS, kickoff: '2026-12-10T11:00:00Z' };
  for (let i = 0; i < 5; i++) await client.forMatch('x', started);
  assert.equal(calls.match, 1);
  advance(6 * 60 * 1000);
  await client.forMatch('x', started);
  assert.equal(calls.match, 2, 'după 5 min se cere din nou');
});

test('review 4: un model suspendat între timp dispare și din cache-ul înghețat', async () => {
  const frozen = { ...MATCH_LAB, models: MATCH_LAB.models.map((p) => ({ ...p, frozen: true })) };
  let models = MODELS;
  const calls = { match: 0 };
  let t = Date.parse('2026-12-10T12:00:00Z');
  const client = createLabClient({ fetchModels: async () => models, fetchMatchLab: async () => { calls.match++; return frozen; }, fetchEvaluation: async () => ({}), now: () => t });
  const started = { ...EKS, kickoff: '2026-12-10T11:00:00Z' };
  assert.equal((await client.forMatch('f', started)).models.length, 3);
  models = { ...MODELS, models: MODELS.models.map((m) => (m.id === 7 ? { ...m, status: 'suspended' } : m)) };
  t += 61 * 60 * 1000;
  const r = await client.forMatch('f', started);
  assert.equal(calls.match, 1, 'predicția înghețată nu se cere din nou');
  assert.deepEqual(r.models.map((m) => m.algorithm), ['lda', 'svm']);
});

test('review 4: eroarea la /evaluation nu arată ca „încă fără meciuri"; id-uri text vs număr; frozen „false"', async () => {
  const { client } = fakeApi();
  const lab = await client.forMatch('s', EKS);
  const ev = await client.evaluation(1);
  assert.match(labMarkdown(lab, { 1: ev }), /\| fără date \(model_not_found\) \|/);
  const n = normalizeMatchLab({ available: true, models: [{ ...pred('1', 0.5, 0.25, 0.25), frozen: 'false', issued_at: 12345 }] }, activeLabModels(MODELS));
  assert.equal(n.models.length, 1, '„1" și 1 sunt același model');
  assert.equal(n.models[0].frozen, false);
  assert.equal(n.models[0].issued_at, null);
  assert.ok(labMarkdown({ covered: true, ...n }), 'issued_at non-text nu crapă');
});

test('review 4: excepție null din fetcher nu crapă clientul', async () => {
  const client = createLabClient({ fetchModels: async () => { throw null; }, fetchMatchLab: async () => MATCH_LAB, fetchEvaluation: async () => { throw undefined; } });
  const r = await client.forMatch('s', EKS);
  assert.deepEqual([r.available, r.reason], [false, 'error: necunoscută']);
  assert.equal((await client.evaluation(1)).reason, 'error: necunoscută');
});

test('review 5: fără oră de start → TTL 1 h chiar dacă e înghețat; /evaluation available:false are motiv', async () => {
  const frozen = { ...MATCH_LAB, models: MATCH_LAB.models.map((p) => ({ ...p, frozen: true })) };
  const { client, calls, advance } = fakeApi({ matchLab: frozen });
  const noKick = { ...EKS, kickoff: null };
  await client.forMatch('k', noKick);
  advance(61 * 60 * 1000);
  await client.forMatch('k', noKick);
  assert.equal(calls.match, 2);
  const e = evaluationSummary({ data: { available: false, reason: 'feed_off' } });
  assert.equal(e.reason, 'feed_off');
  assert.match(labMarkdown({ covered: true, available: true, models: [normalizeMatchLab(MATCH_LAB, activeLabModels(MODELS)).models[0]] }, { 1: e }), /fără date \(feed_off\)/);
});

test('review 5: interval mic nu devine 0, interval inversat ordonat, câmpuri goale = „fără date", | scăpat', () => {
  const small = deltaVerdict({ delta_log_loss: -0.0002, ci: [-0.0004, -0.0001] });
  assert.deepEqual([small.delta, small.ci], [-0.0002, [-0.0004, -0.0001]]);
  assert.equal(deltaVerdict({ delta_log_loss: -0.02, ci: [0.01, -0.05] }).verdict, 'neconcludent (intervalul trece prin 0)');
  assert.equal(deltaVerdict({ delta_log_loss: null, ci: null }).verdict, 'fără date');
  const m = { ...normalizeMatchLab(MATCH_LAB, activeLabModels(MODELS)).models[0], algorithm: 'x|y' };
  const row = labMarkdown({ covered: true, available: true, models: [m] }).split('\n').find((l) => l.startsWith('| x'));
  assert.equal(row.split(/(?<!\\)\|/).length - 2, 10, row);
  const fw = labMarkdown({ covered: true, available: true, models: [m] }, { [m.model_id]: { n: 30, market: deltaVerdict({ lo: 1 }) } });
  assert.match(fw, /format necunoscut \(lo\)/);
});

test('review 5: un cache filtrat la zero modele dă reason no_models', async () => {
  const frozen = { ...MATCH_LAB, models: MATCH_LAB.models.map((p) => ({ ...p, frozen: true })) };
  let models = MODELS;
  let t = Date.parse('2026-12-10T12:00:00Z');
  const client = createLabClient({ fetchModels: async () => models, fetchMatchLab: async () => frozen, fetchEvaluation: async () => ({}), now: () => t });
  const started = { ...EKS, kickoff: '2026-12-10T11:00:00Z' };
  assert.equal((await client.forMatch('z', started)).models.length, 3);
  // Cele trei modele cu predicții sunt suspendate; liga rămâne acoperită printr-un model nou, fără predicție.
  models = { ...MODELS, models: [...MODELS.models.filter((m) => m.league_id !== 128), model(99, 128, 'naive_bayes')] };
  t += 61 * 60 * 1000;
  const r = await client.forMatch('z', started);
  assert.deepEqual([r.models.length, r.reason], [0, 'no_models']);
});
