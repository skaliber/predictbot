import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, readFileSync as rf, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { slugName } from '../src/lib/matchInfo.js';
import { join } from 'node:path';
import { dayReport, writeDayExport, SECTION_TITLES } from '../src/bot/dayReport.js';
import { funnel, funnelInputFromRun } from '../src/bot/funnel.js';
import { legCards } from '../src/bot/legCards.js';
import { slipOptions } from '../src/bot/slipOptions.js';
import { matchDataScore, leagueProfiles, loadTierConfig } from '../src/bot/dataTier.js';

const load = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const FX = load('./fixtures/run-26-funnel.json');
const ROWS = load('./fixtures/run-features-sample.json');
const CFG = loadTierConfig();
const SL = [...FX.shortlist_main, ...FX.shortlist_reserve];

const scored = ROWS.filter((r) => !r.err).map((r) => ({ slug: r.slug, league: r.league, kickoff: r.kickoff, result: matchDataScore(r, CFG) }));
const profiles = leagueProfiles(ROWS.filter((r) => !r.err), CFG);
const index = new Map(ROWS.map((r) => [r.slug, { home: r.slug.split('-vs-')[0].split('-').slice(-2).join(' '), away: r.slug.split('-vs-')[1].replace(/-2026.*/, ''), league: r.league, kickoff: r.kickoff }]));
for (const p of FX.council_passed) if (!index.has(p.slug)) { const [home, away] = slugName(p.slug).split(' – '); index.set(p.slug, { home, away, league: 'Premier League', kickoff: '2026-12-21T18:00:00Z' }); }

const opts = slipOptions({ eligible: FX.council_passed, decisions: FX.decisions, published: FX.slips });
const cards = legCards({ legs: opts.legs, eligible: FX.council_passed, excluded: FX.excluded, shortlist: SL, decisions: FX.decisions });
const f = funnel(FX);
const build = (extra = {}) => dayReport({ date: '2026-12-21', takeovers: [], funnel: f, scored, profiles, cards, opts, index, ...extra });

test('T095: secțiunile 0–6 și 10 apar în ordine, cu titlurile din contract', () => {
  const r = build();
  const heads = [...r.markdown.matchAll(/^## (\d+)\. (.+)$/gm)].map((m) => Number(m[1]));
  assert.deepEqual(heads, [0, 1, 2, 3, 4, 5, 6, 10]);
  for (const n of heads) assert.ok(r.markdown.includes(`## ${n}. ${SECTION_TITLES[n]}`));
  assert.deepEqual(r.sections.map((s) => s.n), heads);
});

test('T095: orice tabel cu meciuri începe cu Ora (RO) | Liga | Meci, cronologic, fără slug-uri', () => {
  const r = build();
  const tables = r.markdown.split('\n\n').filter((b) => /^\| Ora \(RO\)/.test(b));
  assert.ok(tables.length >= 4);
  for (const t of tables) {
    assert.match(t.split('\n')[0], /^\| Ora \(RO\) \| Liga \| Meci \|/);
    assert.ok(t.split('\n').length >= 3);
  }
  const bad = r.markdown.match(/.{30}(-vs-|-2026-12-\d\d).{20}/g); assert.ok(!bad, 'slug-uri: ' + JSON.stringify(bad));
  // cronologic în secțiunile 3 și 4 (în fiecare tabel, zi + oră)
  for (const n of [3, 4]) {
    for (const t of r.sections.find((s) => s.n === n).md.split('\n\n').filter((b) => /^\| Ora \(RO\)/.test(b))) {
      const times = t.split('\n').slice(2).map((l) => l.split('|')[1].trim().replace(/^\S+ /, '')).filter((x) => /^\d\d\.\d\d, /.test(x));
      assert.ok(times.length > 0);
      assert.deepEqual(times, [...times].sort(), `secțiunea ${n}`);
    }
  }
});

test('T096 (FR-005): secțiunile 2 și 3 arată sursele lipsă cu starea și motivul', () => {
  const s2 = build().sections.find((s) => s.n === 2).md;
  const s3 = build().sections.find((s) => s.n === 3).md;
  assert.match(s3, /FotMob: indisponibilă \(FotMob indisponibil \(pagină blocată \/ 404\)\)/);
  assert.match(s3, /Bet365: lipsă \(fără piață Bet365\)/);
  assert.match(s2, /FotMob: indisponibilă/);
  // clasele A → D în ordine
  const order = [...s3.matchAll(/### Clasa ([ABCD])/g)].map((m) => m[1]);
  assert.deepEqual(order, [...order].sort());
  assert.ok(order.length >= 3);
});

test('T097 (FR-023, FR-007): fișa arată șansa, cota (reală / est.), pragul și nota; nu taie rânduri', () => {
  const s4 = build().sections.find((s) => s.n === 4).md;
  assert.match(s4, /prag diferit: cotă reală vs fără cotă/);
  const rows = s4.split('\n').filter((l) => /^\| \S+ \d\d\.\d\d, \d\d:\d\d/.test(l));
  assert.equal(rows.length, cards.length);
  assert.ok(rows.length >= 11);
  // 30 de pariuri sintetice ⇒ 30 de rânduri
  const many = Array.from({ length: 30 }, (_, i) => ({ slug: `x${i}-vs-y-2026-12-21`, selection: 'Over 1.5', prob: 0.8, odds: 1.2, odds_estimated: false, status: 'x' }));
  const idx = new Map(many.map((l) => [l.slug, { home: `X${i2(l)}`, away: 'Y', league: 'Premier League', kickoff: '2026-12-21T18:00:00Z' }]));
  function i2(l) { return l.slug.split('-')[0]; }
  const big = dayReport({ date: '2026-12-21', funnel: f, scored, profiles, cards: legCards({ legs: many }), opts, index: idx });
  assert.equal(big.sections.find((s) => s.n === 4).md.split('\n').filter((l) => /^\| \S+ \d\d\.\d\d, \d\d:\d\d/.test(l)).length, 30);
});

test('T098 (SC-004): la vot cifra din motiv = final_prob în %, prag 1/cotă prezent', () => {
  const s4 = build().sections.find((s) => s.n === 4).md;
  for (const d of FX.decisions.filter((x) => x.verdict === 'dropped')) {
    const row = s4.split('\n').find((l) => l.includes(d.selection) && l.includes('respins') && new RegExp(`șansă ${String(Number((d.final_prob * 100).toFixed(1))).replace('.', ',')}%`).test(l));
    assert.ok(row, `${d.slug.slice(0, 30)} ${d.selection}`);
    assert.match(row, /prag \d+%/);
    assert.ok(row.includes(d.reason.match(/\(\d+%\)/)[0]) || row.includes(d.reason), 'prag din reason');
  }
});

test('T099 (SC-004): prag de șansă, plafon cu cifrele ambilor, dezacord de consiliu, validare', () => {
  const md = build().sections.find((s) => s.n === 4).md;
  const ath = FX.excluded.find((e) => e.slug.includes('athletic'));
  const legs = [
    { slug: ath.slug, selection: 'Over 1.5', prob: 0.75, odds: 1.2, odds_estimated: false, status: 'x' },
    { slug: FX.excluded.find((e) => e.slug.includes('safa')).slug, selection: 'Home Under 1.5', prob: 0.8, odds: 1.2, odds_estimated: false, status: 'x' },
  ];
  const c = legCards({ legs, excluded: FX.excluded, shortlist: SL });
  const idx = new Map(legs.map((l) => [l.slug, { home: 'A', away: 'B', league: 'LaLiga', kickoff: '2026-12-21T18:00:00Z' }]));
  const t = dayReport({ date: '2026-12-21', funnel: f, scored, profiles, cards: c, opts, index: idx }).sections.find((s) => s.n === 4).md;
  assert.match(t, /șansă 75% < 78%/);
  assert.match(t, /consiliu 2\/3 < 3\/3/);
  assert.match(md, /80% față de 85%/); // Chelsea ⇒ HamKam
  assert.match(md, /85% față de 80%/); // Trabzonspor Sub 4.5 ⇒ 1X
  const val = legCards({ legs: [{ slug: 'v', selection: '1', prob: 0.8, odds: 1.2, odds_estimated: false, status: 'x' }], decisions: [FX.decisions[0]], shortlist: [{ slug: 'v', selection: '1', prob: 0.8 }], validations: { v: { sources_checked: ['scores24'] } } });
  const tv = dayReport({ date: '2026-12-21', funnel: f, scored, profiles, cards: val, opts, index: new Map([['v', { home: 'A', away: 'B', league: 'LaLiga', kickoff: '2026-12-21T18:00:00Z' }]]) }).sections.find((s) => s.n === 4).md;
  assert.match(tv, /1\/9 surse acoperite/);
});

test('T100: 0 motive fără cifră pe toate rândurile din fixture (5 fără vot + 4 respinse + 3 pre-consiliu)', () => {
  const preCouncil = FX.excluded.filter((e) => !FX.council_passed.some((p) => p.slug === e.slug && p.selection === e.selection));
  const legs = [...FX.council_passed, ...preCouncil.map((e) => ({ slug: e.slug, selection: e.selection, prob: 0.75, odds: 1.2 }))]
    .map((p) => ({ slug: p.slug, selection: p.selection, prob: p.prob, odds: p.odds, odds_estimated: false, status: 'x' }));
  const all = legCards({ legs, eligible: FX.council_passed, excluded: FX.excluded, shortlist: SL, decisions: FX.decisions });
  const withReason = all.filter((c) => c.vote_state !== 'confirmat');
  assert.ok(withReason.length >= 12);
  for (const c of withReason) {
    const text = c.rejection_reason ?? c.not_voted_reason ?? '';
    // cifra trebuie legată de cazul concret: șansa pariului, final_prob / pragul, șansa celui reținut sau n/3
    const d = FX.decisions.find((x) => x.slug === c.slug && x.selection === c.selection);
    const wanted = d ? [String(Number((d.final_prob * 100).toFixed(1))).replace('.', ','), 'prag \\d+%']
      : c.why?.retained ? [String(Math.round(c.prob * 100)), String(Math.round(c.why.retained.prob * 100))]
        : [c.why?.rule === 'dezacord_consiliu' ? '\\d/3 < 3/3' : '\\d+% < 78%'];
    for (const w of wanted) assert.match(text, new RegExp(w), `${c.selection} ${c.slug.slice(0, 25)}: „${text}” fără ${w}`);
  }
});

test('T101 (FR-007): exportul integral ajunge în data/reports/<data>/ cu toate rândurile', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rep-'));
  const r = build();
  const files = writeDayExport(r, { dir, date: '2026-12-21' });
  assert.ok(existsSync(files.md));
  const md = rf(files.md, 'utf8');
  assert.equal(md, r.markdown);
  const json = JSON.parse(rf(files.cards, 'utf8'));
  assert.equal(json.length, cards.length);
});

test('secțiunea 0 pune preluările de loc primele; 10 spune limitele serverului cu numere', () => {
  const r = build({ takeovers: [{ seat: 'c2', reason: 'agent căzut' }] });
  assert.match(r.sections[0].md, /c2.*agent căzut/);
  const s10 = r.sections.find((s) => s.n === 10).md;
  assert.match(s10, /6 \+ 2/);
  assert.match(s10, /un rând pe meci/);
  assert.match(s10, /1\/cotă/);
  assert.match(s10, new RegExp(`${f.no_blind_vote} fără vot orb`));
});

// ---- T126 (Faza 8): secțiunile 7–9 ----
import { combosSection, coverageSection, routesSection } from '../src/bot/dayReportExtra.js';
import { coverageSummary, coverageMatrix as coverageMatrixOf } from '../src/bot/coverageMatrix.js';

const REG = load('../config/route-registry.json');
const SNAP = load('../config/api-tools.snapshot.json');
const ALL_RUNS = load('../specs/005-data-led-weighing/data/run-features-1-26.json');
const withExtra = (over = {}) => build({ extra: [combosSection(opts, index), coverageSection(ALL_RUNS, { missing: false, entries: [], path: 'config/market-allowlist.json' }), routesSection(REG, SNAP, { leagues: ['Premier League'] })], ...over });

test('T126: ordinea completă 0–10, cu titlurile din contract', () => {
  const r = withExtra();
  const heads = [...r.markdown.matchAll(/^## (\d+)\. (.+)$/gm)].map((m) => Number(m[1]));
  assert.deepEqual(heads, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  for (const n of heads) assert.ok(r.markdown.includes(`## ${n}. ${SECTION_TITLES[n]}`));
});

test('T126: secțiunea 8 reproduce M2 (19.406 rânduri, 13.597 fără a doua sursă) și spune „informativ, fără confirmare”', () => {
  const md = coverageSection(ALL_RUNS, { missing: false, entries: [], path: 'p' }).md;
  assert.deepEqual(coverageSummary(coverageMatrixOf(ALL_RUNS)), { total_rows: 19406, no_second_source_rows: 13597, pct_no_second_source: 70, sigur: 195, valoare: 36, candidates: 231 });
  assert.match(md, /informativ, fără confirmare/);
  assert.match(md, /Goluri pe echipă/);
});

test('T126/FR-018: lipsa allowlist-ului se spune în secțiunea 8', () => {
  const md = coverageSection(ALL_RUNS, { missing: true, entries: [], path: 'config/market-allowlist.json' }).md;
  assert.match(md, /lipsește/);
  assert.match(md, /config\/market-allowlist\.json/);
});

test('T126/FR-013: ruta nouă neclasificată e semnalată, iar registrul curent n-are niciuna', () => {
  assert.match(routesSection(REG, SNAP).md, /nicio rută neclasificată/);
  const md = routesSection(REG, { ...SNAP, tools: [...SNAP.tools, 'get_new_route'] }).md;
  assert.match(md, /neclasificate/);
  assert.match(md, /get_new_route/);
});

test('T126: secțiunea 9 numără grupurile și arată indisponibilitatea pe ligi, ignoratele cu motiv', () => {
  const md = routesSection(REG, SNAP, { leagues: ['Premier League'] }).md;
  assert.match(md, /\| folosite \| 17 \|/);
  assert.match(md, /get_match_ml_1x2.*4\/18 ligi indisponibile/);
  assert.match(md, /Neintegrate/);
});

test('T126: secțiunea 7 arată combinațiile pe același meci și cele de 4–5 leguri', () => {
  const md = combosSection(opts, index).md;
  assert.match(md, /Combinații pe același meci/);
  assert.match(md, /Bilete de 4–5 leguri/);
});

test('T126: secțiunea 9 arată starea zilei din routes-day.json, sau spune că n-a fost colectată', () => {
  const day = { date: '2026-12-21', routes: { health_check: { status: 'ok' }, list_fs_leagues: { status: 'failed', reason: 'HTTP 500' } } };
  const md = routesSection(REG, SNAP, { routesDay: day }).md;
  assert.match(md, /health_check ok · list_fs_leagues failed \(HTTP 500\)/);
  assert.match(routesSection(REG, SNAP).md, /nu au fost colectate/);
});

import { spawnSync } from 'node:child_process';
test('CLI: ieșirea mare prin pipe nu se trunchiază (process.exitCode, nu process.exit)', () => {
  const r = spawnSync('sh', ['-c', 'node scripts/dayReport.js --funnel=tests/fixtures/run-26-funnel.json --markdown | cat'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.ok(r.stdout.length > 70000, `doar ${r.stdout.length} caractere`);
  assert.match(r.stdout, /## 10\. /);
});
