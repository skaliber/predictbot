import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate } from '../src/lib/schema.js';
import { createBetsClient, check, schema } from '../src/lib/betsApi.js';
import * as P from '../src/bot/betsPayloads.js';
import { countAbsent } from '../src/lib/playerNames.js';
import { collectOdds } from '../src/bot/marketMatrix.js';
import { pickReasons } from '../src/bot/pickReasons.js';
import { leagueCompatible, shortlist } from '../src/bot/fiveDollarCheck.js';


const AT = '2026-12-13T08:00:00Z';
const fm = { ok: true, url: 'https://www.fotmob.com/match/1', kickoff_utc: AT, lineup_type: 'last_xi',
  home: { name: 'A', formation: '4-3-3', starters: [{ name: 'x' }], unavailable: [] }, away: { name: 'B', formation: null, starters: [{ name: 'y' }] } };
const ext = { found: true, url: 'https://scores24.live/m', match_date: '2026-12-13', odds_1x2: [1.5, 4, 6], news_summary: 'ok',
  absences: [{ team: 'home', player: 'z', status: 'out', key: true, source_url: 'https://x.ro/a' }], fotmob: fm };
const res = (status, body) => ({ status, ok: status < 400, headers: { get: () => '0' }, text: async () => JSON.stringify(body) });

test('pașii construiți din fișiere respectă schemele', () => {
  const steps = {
    engine: P.engineStep({ slug: 's', tier: 'SAFE', flags: [{ code: 'NO_ODDS', severity: 'note' }], pick: { selection: '1', prob_pct: 71, odds: 1.4 } }),
    detail: P.detailStep({ granular_source: 'predictcamp_one_sided', engine_pick: { selection: '1' }, granular_check: {}, own_vs_engine_pick: 1 }),
    scores24: P.scores24Step(ext, { at: AT }),
    fotmob: P.fotmobStep(ext, { at: AT }),
    news: P.newsStep(ext),
    odds: P.oddsStep({ candidate: { market_odds: [1.5, 4, 6] }, manual: { source: 'betano', odds: { 'Under 3.5': 1.5 } }, at: AT }),
  };
  for (const [name, s] of Object.entries(steps)) {
    assert.deepEqual(validate(schema('step'), s), [], name);
    assert.deepEqual(validate(schema(`step-${name}`), s.payload), [], name);
  }
  assert.equal(steps.engine.payload.pick.prob, 0.71);
  assert.equal(steps.detail.payload.granular_source, 'missing');
  assert.doesNotMatch(JSON.stringify(steps.detail.payload), /engine_pick|granular_check/);
});

test('nu se completează ce lipsește', () => {
  assert.throws(() => P.scores24Step({ found: false, reason: 'x' }, { at: AT }), /tried/);
  assert.throws(() => P.fotmobStep({ fotmob: { ...fm, home: { name: 'A' } } }, { at: AT }), /starters/);
  // FotMob fără lineup întoarce formation: "" — serverul o cere null
  assert.equal(P.lineupOf({ home: { formation: '' }, away: { formation: '' } }).home.formation, null);
  const l = P.lineupOf({ home: { formation: '4-3-3', starters: ['A'], starters_market_value: 697546915, average_age: 26.2 }, away: { starters_market_value: null } });
  assert.equal(l.home.squad_value_eur, 697546915);
  assert.equal(l.home.average_age, 26.2);
  assert.equal(l.away.squad_value_eur, null);
  assert.ok(!JSON.stringify(l).includes('market'));
  assert.throws(() => P.newsStep({ news_summary: 'x', absences: [{ team: 'home', player: 'z', status: 'out' }] }), /source_url/);
  assert.throws(() => P.oddsStep({ candidate: { market_odds: [1.5, 4, 6] }, at: AT }), /cote/);
  const u = P.scores24Step({ found: false, reason: 'x', tried: ['https://scores24.live/a'] }, { at: AT });
  assert.equal(u.status, 'unavailable');
  assert.deepEqual(validate(schema('step'), u), []);
});

test('schema refuză câmpurile de ocolire și voturile în procente', () => {
  assert.throws(() => check('run', { idempotency_key: 'k', window_from: AT, window_to: AT, flow_version: '1', code_sha: 'a', skip: true }), /nepermis skip/);
  assert.throws(() => check('vote', { voter: 'a1', dossier_sha256: '0'.repeat(64), probs: { 1: 55 }, picks: [], rationale: 'r' }), /> 1/);
  assert.throws(() => check('council', { member: 'c1', slug: 's', rationale: 'r', picks: [] }), /no_pick_reason/);
  assert.throws(() => check('council', { member: 'c1', slug: 's', rationale: 'r', picks: [{ selection: '1', prob: 0.8, argument: 'a' }] }), /evidence/);
});

test('clientul reia pe 500, apoi raportează codul serverului; validează înainte de trimitere', async () => {
  let n = 0;
  const api = createBetsClient({ base: 'http://x/bets', apiKey: 'k', sleep: async () => {},
    fetchImpl: async () => (++n === 1 ? res(500, {}) : res(409, { code: 'STEP_OUT_OF_ORDER', error: 'detail lipsește' })) });
  await assert.rejects(api.decide(1), (e) => e.code === 'STEP_OUT_OF_ORDER' && n === 2);
  assert.throws(() => api.vote(1, 's', {}), /lipsește voter/);
  assert.equal(n, 2);
});

test('marketsBody: EV ca fracție, cotă lipsă = 0', () => {
  const b = P.marketsBody({ markets: [{ selection: '1', probs: { engine: 0.6 }, prob_eval: 0.6, odds: null, ev_pct: 5.5, verdict: 'respins', reasons: ['a', 'b'] }] });
  assert.equal(b.rows[0].ev, 0.055);
  assert.equal(b.rows[0].odds, 0);
  assert.deepEqual(validate(schema('markets'), b), []);
});

test('betsGuard: blochează cât sunt sarcini, se oprește fără progres, păzește emailul', async () => {
  const { decide } = await import('../scripts/hooks/betsGuard.js');
  const api = { next: async () => ({ tasks: [{ step: 'vote', slug: 's' }, { step: 'placed', waits_owner: true }] }), status: async () => ({ status: 'voting' }) };
  let state = { run_id: 1 };
  for (let i = 0; i < 3; i += 1) { const r = await decide({ hook_event_name: 'Stop' }, { state, api }); assert.equal(r.code, 2); state = r.save; }
  assert.equal((await decide({ hook_event_name: 'Stop' }, { state, api })).code, 0);
  assert.equal((await decide({ hook_event_name: 'Stop' }, { state: null, api })).code, 0);
  assert.equal((await decide({}, { state, api: { next: async () => ({ tasks: [{ step: 'placed', waits_owner: true }] }) } })).code, 0);
  const mail = (subject) => decide({ hook_event_name: 'PreToolUse', tool_input: { subject } }, { state, api });
  assert.equal((await mail('[PredictBot] Biletele de azi')).code, 2);
  assert.equal((await mail('[PredictBot] Reverificare 18:00 RO')).code, 0);
  assert.equal((await mail('altceva')).code, 2);
  assert.equal((await mail(undefined)).code, 2);
});

test('extensia speckit: fiecare pas din next are un slice instalat', async () => {
  const { existsSync, readFileSync } = await import('node:fs');
  const run = readFileSync(new URL('../extensions/bets/commands/speckit.bets.run.md', import.meta.url), 'utf8');
  for (const step of ['engine', 'detail', 'scores24', 'fotmob', 'news', 'odds', 'markets', 'council1', 'council2', 'shortlist', 'validation', 'vote', 'decide', 'slips', 'alert', 'alert_check', 'result']) {
    assert.ok(run.includes(`| \`${step}\` |`), step);
  }
  for (const [, name] of run.matchAll(/`\/speckit-bets-([a-z0-9-]+)`/g)) {
    assert.ok(existsSync(new URL(`../extensions/bets/commands/speckit.bets.${name}.md`, import.meta.url)), name);
  }
});

test('slice-urile instalate trimit doar la fișiere și comenzi care există', async () => {
  const { existsSync, readdirSync, readFileSync } = await import('node:fs');
  const root = new URL('../', import.meta.url);
  const cli = readFileSync(new URL('scripts/bets.js', root), 'utf8');
  const skills = readdirSync(new URL('.claude/skills/', root)).filter((d) => d.startsWith('speckit-bets-'));
  assert.equal(skills.length, 23);
  for (const d of skills) {
    const md = readFileSync(new URL(`.claude/skills/${d}/SKILL.md`, root), 'utf8');
    for (const [p] of md.matchAll(/(?:\.specify\/[\w./-]*)?scripts\/[\w./-]+\.js/g)) assert.ok(existsSync(new URL(p, root)), `${d}: ${p}`);
    for (const [, c] of md.matchAll(/scripts\/bets\.js ([a-z][a-z0-9-]*)/g)) assert.match(cli, new RegExp(`(async ${c}\\(\\)|'?${c}'?:|async '${c}'\\(\\))`), `${d}: ${c}`);
  }
});

test('lista scurtă: cota din matrice, filtrele serverului; biletele din decizie', async () => {
  const { composeShortlist, composeSlips } = await import('../src/bot/betsCompose.js');
  const slugs = ['a', 'b', 'c', 'd'];
  const rounds = ['c1', 'c2', 'c3'].flatMap((member) => slugs.map((slug) => ({ member, slug, picks: [{ selection: '1', prob: 0.85, argument: 'x' }] })));
  const externals = { a: { found: true }, b: { found: true }, c: { found: true, rotation: [{ team: 'home', level: 'heavy' }] }, d: { found: false } };
  const rows = Object.fromEntries(slugs.map((s) => [s, [{ selection: '1', odds: 1.45, odds_source: 'x' }]]));
  const steps = { a: { scores24: 'ok' }, b: { fotmob: 'ok' }, c: { scores24: 'ok' }, d: { scores24: 'unavailable', fotmob: 'unavailable' } };
  const sl = composeShortlist({ rounds, candidates: slugs.map((slug) => ({ slug })), rows, externals, steps, active: slugs, allowlist: [] });
  assert.deepEqual(sl.shortlist.map((p) => [p.slug, p.odds]), [['a', 1.45], ['b', 1.45]]);
  assert.equal(sl.excluded.filter((x) => /rotație|FotMob/.test(x.reason)).length, 2);
  assert.deepEqual(validate(schema('shortlist'), P.shortlistBody(sl)), []);
  const ballots = [1, 2, 3].map((i) => ({ voter: `a${i}`, prob: 0.85, supports: true }));
  const report = { shortlist: sl.shortlist.map((p) => ({ ...p, odds: 1.27 })), decisions: ['a', 'b'].map((slug) => ({ slug, selection: '1', verdict: 'confirmed', final_prob: 0.85, ballots })) };
  const { slips } = composeSlips({ report, details: {}, externals });
  // Builderul cere min. 3 leguri pe piețe diferite (13 dec 2026): cu 2 leguri nu iese.
  assert.deepEqual(slips.map((s) => s.kind), ['value', 'value']);
  assert.deepEqual(validate(schema('slips'), { slips }), []);
});

test('presa și FotMob fără XI', () => {
  assert.throws(() => P.newsStep({ found: false, reason: 'pagina nu există' }), /news_summary/);
  assert.match(P.newsStep({ news_reason: 'nimic', news_tried: ['https://x.ro'] }).payload.summary, /căutat/);
  assert.equal(P.fotmobStep({ fotmob: { ok: true, url: fm.url, home: { name: 'A' }, away: { name: 'B' } } }, { at: AT }).status, 'unavailable');
});

test('ieșire FotMob tăiată nu trece drept „fără XI”', () => {
  assert.throws(() => P.fotmobStep({ fotmob: { ...fm, home: { name: 'A' }, away: { name: 'B' } } }, { at: AT }), /starters/);
});

test('locul agentului: secretul merge în header, nu în corp', async () => {
  const seen = [];
  const api = createBetsClient({ base: 'http://x/bets', apiKey: 'k', fetchImpl: async (url, o) => { seen.push({ url, o }); return res(200, { positions: [] }); } });
  await api.seat(1, { role: 'voter', seat: 'a1', name: 'n' }, 's3cret');
  await api.dossier(1, { role: 'voter', member: 'a1' }, 's3cret');
  await api.councilPositions(1);
  assert.equal(seen[0].o.headers['X-Bets-Agent'], 's3cret');
  assert.ok(!seen[0].o.body.includes('s3cret'));
  assert.equal(seen[1].o.headers['X-Bets-Agent'], 's3cret');
  assert.equal(seen[2].o.headers['X-Bets-Agent'], undefined);
});

test('dovezile: pointeri reali, distincte, cu cifre; liniile „2.5” merg', async () => {
  const { flatten, wrongEvidence } = await import('../src/lib/evidence.js');
  const steps = { detail: { slug: 's', granular_source: 'x', sheet: { own: { home: 45.2 }, lines: { 2.5: { over: 61 } }, form: { home: ['W'] }, x: null } } };
  const all = flatten(steps);
  assert.deepEqual(all.map((e) => e.path), ['/detail/sheet/own/home', '/detail/sheet/lines/2.5/over', '/detail/sheet/form/home/0']);
  assert.deepEqual(wrongEvidence(steps, all), []);
  const [a, b, c] = all;
  assert.deepEqual(wrongEvidence(steps, [a, b, { path: c.path, value: 'L' }]), [c.path]);
  assert.deepEqual(wrongEvidence(steps, [a, b, { ...a, value: 45.2005 }]), [a.path]);
  assert.deepEqual(wrongEvidence(steps, [a, b, { path: '/detail/slug', value: 's' }]), ['/detail/slug']);
  assert.deepEqual(wrongEvidence(steps, [a, c, { path: '/detail/__proto__', value: 'x' }]), ['/detail/__proto__', '(sub 2 dovezi numerice)']);
});

test('spec, plan, taskuri: acoperă fiecare meci; lipsurile se văd', async () => {
  const { buildDocs, checkDocs, readSpec, renderTasks } = await import('../src/bot/runDocs.js');
  const m = (slug, kickoff_at) => ({ slug, kickoff_at, league: 'L', home: slug, away: 'x' });
  const run = { run_id: 7, matches: [m('b', '2026-12-13T12:00:00Z'), m('a', '2026-12-13T10:00:00Z')] };
  const d = buildDocs(run, { window: ['f', 't'], request: 'bilete sigure', notes: ['fără Under 4.5'] });
  assert.deepEqual(checkDocs(run, d), []);
  assert.match(d.spec, /fără Under 4\.5/);
  assert.equal(d.tasks[0].slug, 'a'); // cronologic
  assert.deepEqual(readSpec(d.spec), { request: 'bilete sigure', notes: ['fără Under 4.5'] });
  assert.deepEqual(checkDocs({ run_id: 7, matches: [...run.matches, m('c', 'z')] }, d).slice(0, 2), ['plan fără c', 'fără task engine pe c']);
  assert.match(renderTasks([{ id: 'T001', title: 'x', done: true }, { id: 'T002', title: 'y', done: false }]), /- \[x\] ~~T001 x~~\n- \[ \] T002 y/);
});

test('rulare cu SubQ: pasul e în spec, plan și titlurile taskurilor (etape valide pe server)', async () => {
  const { buildDocs, checkDocs } = await import('../src/bot/runDocs.js');
  const run = { run_id: 8, matches: [{ slug: 'a', kickoff_at: '2026-12-13T10:00:00Z', league: 'L', home: 'a', away: 'x' }] };
  const d = buildDocs(run, { window: ['f', 't'], request: 'r', withSubq: true });
  assert.deepEqual(checkDocs(run, d, { withSubq: true }), []);
  // serverul respinge etapele necunoscute: aceleași etape ca fără SubQ, același număr de taskuri
  const plain = buildDocs(run, { window: ['f', 't'], request: 'r' });
  assert.deepEqual(d.tasks.map((t) => [t.id, t.stage, t.slug]), plain.tasks.map((t) => [t.id, t.stage, t.slug]));
  assert.ok(!d.tasks.some((t) => t.stage === 'subq'));
  assert.match(d.tasks.find((t) => t.stage === 'council1').title, /SubQ/);
  assert.match(d.plan, /subq\.js ask/);
  assert.match(d.spec, /## Rulare cu SubQ/);
  // fără flag: nimic din SubQ
  assert.ok(!/SubQ/.test(plain.spec + plain.plan + plain.tasks.map((t) => t.title).join()));
  assert.equal(checkDocs(run, plain, { withSubq: true }).length, 4);
  // o etapă nouă ar fi respinsă de server: o prindem și local
  assert.deepEqual(checkDocs(run, { ...d, tasks: [...d.tasks, { id: 'T999', stage: 'subq', slug: null, title: 'x' }] }, { withSubq: true }), ['etapă necunoscută pe server: subq']);
  // „SubQ” în cererea utilizatorului nu ține loc de secțiune
  const sneaky = buildDocs(run, { window: ['f', 't'], request: 'cu SubQ te rog' });
  assert.ok(checkDocs(run, sneaky, { withSubq: true }).includes('spec fără secțiunea „Rulare cu SubQ”'));
});

test('textul de piață nu ajunge în payload: dosarul consiliului e fără cote', () => {
  const e = { url: 'https://scores24.live/x', match_date: '2026-12-13', odds_1x2: [1.28, 6, 10],
    picks: ['Lautaro to score (odds 1.96)'],
    editor_pick: { raw: 'BTTS', summary: 'The bookmakers see Inter as clear favourites. Torino still score often.' },
    news: [{ team: 'Inter', text: 'Bastoni is out. Our bet is priced at 1.78.\nThuram is back.' }] };
  const { payload } = P.scores24Step(e, { at: '2026-12-13T09:00:00Z' });
  const text = JSON.stringify({ ...payload, odds_1x2: null, raw: { ...payload.raw, odds_1x2: null } });
  assert.doesNotMatch(text, /bookmaker|favourite|\bbet\b|priced|\(odds/i);
  assert.equal(payload.editor_pick.summary, 'Torino still score often.');
  assert.equal(payload.news[0].text, 'Bastoni is out. Thuram is back.');
  assert.equal(payload.url, e.url);
  assert.deepEqual(payload.odds_1x2, [1.28, 6, 10]); // cheile de cote rămân: le scoate serverul
});

test('shortlist cu slugs: doar meciurile rulării, și cele fără pick în sită', () => {
  const m = (home) => ({ home, away: 'B', kickoff: '2026-12-13T14:00:00Z', league: 'L' });
  const report = { sieve: { play: [{ slug: 'alt', match: m('X'), pick: '1' }] },
    candidates: [{ slug: 'a', match: m('A') }, { slug: 'alt', match: m('X') }], excluded: [{ slug: 'b', match: m('C') }] };
  assert.deepEqual(shortlist(report, { slugs: ['a', 'b'] }).map((x) => x.slug), ['a', 'b']);
  assert.deepEqual(shortlist(report).map((x) => x.slug), ['alt']);
});

test('motorul: proza și sursa de piață nu intră în payload, codurile de flag rămân', () => {
  const { payload } = P.engineStep({ slug: 's', tier: 'SAFE', excluded: false,
    flags: [{ code: 'MODEL_ONLY_EDGE', severity: 'note', message: 'Fără cote disponibile. Forma e slabă.' }],
    sieve: { source: 'piață', probs: [0.3, 0.28, 0.42] }, selector_input: { a: 1 },
    support: { sources: [{ source: 'piață', prob: 0.8 }, { source: 'motor', prob: 0.7, notes: ['cu 72% vs piață 80%'] }] } });
  assert.equal(payload.sieve, undefined);
  assert.equal(payload.selector_input, undefined);
  assert.equal(P.engineStep({ slug: "s", reasoning: { summary: "Aleg Sub 2.5" }, no_bet_reason: "x" }).payload.reasoning, undefined);
  assert.equal(P.scrubMarketText("The striker of Cote d'Ivoire is out."), "The striker of Cote d'Ivoire is out.");
  assert.equal(P.scrubMarketText('Price is fit.'), 'Price is fit.');
  assert.equal(P.scrubMarketText('Casele de pariuri dau 1.45. We make City 1.20 to win.'), '');
  for (const t of ['Total Goals - Over 2.5 at 1.3', 'Both Teams to Score - Yes at 1.76', 'Under 3.5 @1.97']) assert.equal(P.scrubMarketText(t), '');
  assert.equal(P.scrubMarketText('They concede at 1.3 goals per game.'), 'They concede at 1.3 goals per game.');
  assert.equal(P.scrubMarketText('Over 2.5 goals'), 'Over 2.5 goals');
  assert.equal(payload.flags[0].code, 'MODEL_ONLY_EDGE');
  assert.equal(payload.flags[0].message, 'Forma e slabă.');
  assert.deepEqual(payload.support.sources, [{ source: 'motor', prob: 0.7, notes: [] }]);
});

test('cotele Bet365 de goluri și BTTS intră din 5Dollar, nu doar 1X2', () => {
  const offers = collectOdds({ fiveDollar: { found: true, market: { over_under_odds: { 2.5: { over: 1.8, under: 2.0 } }, btts_odds: { yes: 1.7, no: 2.1 } } } });
  assert.deepEqual(offers.map((o) => `${o.selection}@${o.odds}`), ['Over 2.5@1.8', 'Under 2.5@2', 'BTTS Yes@1.7', 'BTTS No@2.1']);
});

test('liga 5Dollar cu țară și „I” e aceeași ligă; alte ligi rămân diferite', () => {
  assert.ok(leagueCompatible('Bundesliga', 'Germany Bundesliga I'));
  assert.ok(leagueCompatible('Ligue 1', 'France Ligue 1'));
  assert.ok(!leagueCompatible('Bundesliga', 'Germany Bundesliga II'));
  assert.ok(!leagueCompatible('Serie A', 'Italy Serie B'));
});

test('absențele din presă și FotMob se numără o dată', () => {
  const external = { found: true, absences: [{ team: 'away', player: 'Adrien Rabiot', status: 'out' }],
    fotmob: { ok: true, away: { unavailable: [{ name: 'Rabiot' }, { name: 'Matteo Gabbia' }] } } };
  const r = pickReasons({ selection: 'Under 4.5', detail: null, pick: {}, panel: null, external });
  assert.match([...r.reasons, ...r.cautions].join(' '), /absenți gazda 0, oaspetele 2/);
});

test('același jucător scris diferit se numără o dată; omonimele de prenume nu se unesc', () => {
  assert.equal(countAbsent(['Unai Egiluz', 'Emerson Palmieri', 'Víctor Valdepeñas'], ['Unai Eguiluz', 'Emerson', 'Valde']), 3);
  assert.equal(countAbsent(['Dani Carvajal'], ['Daniel Carvajal']), 1);
  assert.equal(countAbsent(['Vinicius Junior'], ['Neymar Junior']), 2);
});

test('composeShortlist cu detail: la ≤ 10 pp clasa de date ia înainte; fără detail doar șansa (FR-004)', async () => {
  const { composeShortlist } = await import('../src/bot/betsCompose.js');
  const { tiersForMatches } = await import('../src/bot/dataTier.js');
  const rich = { slug: 'rich', match: { league: 'Premier League' }, granular_source: 'predictcamp', granular_sheet: { markets: [{ calibrated: true, n: 30 }] }, ensemble: { prediction: '1' }, own: { home: 60 }, monte_carlo: { home: 60 }, lab: { covered: true, models: [] }, footystats: { available: false, reason: 'admin_scope_only' } };
  const poor = { slug: 'poor', match: { league: 'Liga X' }, granular_source: null, ensemble: null, own: null, monte_carlo: null, lab: null, footystats: { available: false, reason: 'admin_scope_only' } };
  const detail = { matches: { rich, poor } };
  const { loadTierConfig } = await import('../src/bot/dataTier.js');
  const tierConfig = { ...loadTierConfig(), quartiles: { q1: 1, median: 2, q3: 3 } };
  const tiers = tiersForMatches(detail.matches, tierConfig);
  assert.ok('ABCD'.indexOf(tiers.get('rich')) < 'ABCD'.indexOf(tiers.get('poor')), `${tiers.get('rich')} vs ${tiers.get('poor')}`);
  const mk = (probs) => ['c1', 'c2', 'c3'].flatMap((member) => Object.entries(probs).map(([slug, prob]) => ({ member, slug, picks: [{ selection: '1', prob, argument: 'x' }] })));
  const base = { candidates: [{ slug: 'rich' }, { slug: 'poor' }], rows: { rich: [], poor: [] }, externals: { rich: {}, poor: {} }, steps: { rich: { scores24: 'ok' }, poor: { scores24: 'ok' } }, active: ['rich', 'poor'], allowlist: [] };
  const rounds = mk({ rich: 0.8, poor: 0.87 }); // 7 pp
  assert.deepEqual(composeShortlist({ ...base, rounds }).shortlist.map((p) => p.slug), ['poor', 'rich']);
  assert.deepEqual(composeShortlist({ ...base, rounds, detail, tierConfig }).shortlist.map((p) => p.slug), ['rich', 'poor']);
  assert.equal(composeShortlist({ ...base, rounds, detail, tierConfig }).shortlist[0].data_tier, tiers.get('rich'));
});

test('T107 (FR-021): pe rularea 26 biletul cu Trabzonspor 1X respins la vot nu se mai publică', async () => {
  const { composeSlips } = await import('../src/bot/betsCompose.js');
  const { readFileSync: rfs } = await import('node:fs');
  const fx = JSON.parse(rfs(new URL('./fixtures/run-26-funnel.json', import.meta.url), 'utf8'));
  const ballots = (d) => [1, 2, 3].map((i) => ({ voter: `a${i}`, prob: d.final_prob, supports: d.verdict === 'confirmed' }));
  const report = { shortlist: [...fx.shortlist_main, ...fx.shortlist_reserve], decisions: fx.decisions.map((d) => ({ ...d, ballots: ballots(d) })) };
  const details = Object.fromEntries(fx.decisions.map((d) => [d.slug, { granular_source: 'predictcamp' }]));
  const out = composeSlips({ report, details, externals: {} });
  const names = (list) => list.flatMap((s) => s.legs.map((l) => `${l.slug}|${l.selection}`));
  // nimic publicat nu conține un leg respins la vot
  const dropped = new Set(fx.decisions.filter((d) => d.verdict === 'dropped').map((d) => `${d.slug}|${d.selection}`));
  assert.ok(!names(out.slips).some((k) => dropped.has(k)));
  assert.ok(!out.slips.some((s) => s.kind === 'builder'), 'cu 2 confirmate nu iese builder de 3 leguri');
  // biletul nepublicabil rămâne local, cu motivul și cifrele (prag 1/cotă)
  assert.ok(out.unvoted.length >= 1);
  const trab = out.unvoted.find((u) => u.legs.some((l) => l.slug.includes('trabzonspor') && l.selection === '1X'));
  assert.ok(trab, 'builderul cu Trabzonspor 1X e nepublicabil');
  assert.match(trab.reason, /1X \(dropped, 81%, cotă .*, prag \d+%\) nu e confirmat la vot/);
  assert.match(out.note, /nu se publică \(FR-021\)/);
  assert.deepEqual(validate(schema('slips'), { slips: out.slips }), []);
});

test('composeSlips: peste 10 motive disponibile, legul rămâne în schema `slips` și păstrează contextul pe goluri', async () => {
  const { composeSlips } = await import('../src/bot/betsCompose.js');
  const line = { freq_pct: 90, home_pct: 90, away_pct: 90, league_pct: 80, n: 40, calibrated: true };
  const detail = {
    granular_source: 'predictcamp', match: { home: 'A', away: 'B' }, own: { over15: 90, over25: 80 }, monte_carlo: { over25: 70 },
    totals_goals: { expected: { total: 3.4, home: 2, away: 1.4 }, lines: { 1.5: 90 } },
    granular_safe: [{ selection: 'Over 1.5', freq_pct: 90, ci_low: 80, n: 40, calibrated: true }],
    granular_sheet: { home_at_home: { avg_goals: 3.4, scored_per_match: 2.1, conceded_per_match: 1.2, sample_size: 10 },
      away_away: { avg_goals: 3.2, scored_per_match: 1.5, conceded_per_match: 1.8, sample_size: 10 }, markets: { 'Over 1.5': line } },
    h2h: { n: 5, avg_goals: 3, last: ['2025-01 A 2-1 B', '2025-01 A 2-2 B', '2024-01 A 3-1 B', '2024-01 A 2-0 B'] },
    form: { home: 'W2-1 W3-0 D1-1 W2-0 L1-2', away: 'W2-1 W3-0 D1-1 W2-0 L1-2' },
  };
  const pick = { slug: 's', selection: 'Over 1.5', prob: 0.85, odds: 1.3, council_support: 3, odds_source: 'x' };
  const panel = { slug: 's', selection: 'Over 1.5', verdict: 'confirmed', final_prob: 0.85, ballots: [{ prob: 0.85 }, { prob: 0.86 }, { prob: 0.87 }] };
  const all = pickReasons({ selection: 'Over 1.5', detail, pick, panel: { votes: panel.ballots, final_prob: 0.85, verdict: 'confirmed' }, external: null, max: 50 }).reasons;
  assert.ok(all.length >= 10, `fixture-ul dă doar ${all.length} motive`);
  const { slips } = composeSlips({ report: { shortlist: [pick], decisions: [panel] }, details: { s: detail }, externals: {} });
  assert.equal(slips.length, 1);
  assert.equal(slips[0].legs[0].reasons.length, 10);
  assert.match(slips[0].legs[0].reasons.at(-1), /^context goluri: /);
  check('slips', { slips });
});
