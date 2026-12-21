import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { kickoffRo, leagueLabel, matchIndex, matchCells, byKickoff, mdCell } from '../src/lib/matchInfo.js';
import { resolveApiKey } from '../src/config.js';

test('kickoffRo: ora României, cu ziua în română (iarnă UTC+2, vară UTC+3)', () => {
  assert.equal(kickoffRo('2026-12-10T17:45:00.000Z'), 'joi 10.12, 19:45');
  assert.equal(kickoffRo('2026-12-12T11:00:00Z'), 'sâm 12.12, 13:00');
  assert.equal(kickoffRo('2026-07-01T17:45:00Z'), 'mie 01.07, 20:45');
  // miezul nopții românești: 22:00Z iarna e deja ziua următoare
  assert.equal(kickoffRo('2026-12-13T22:30:00Z'), 'lun 14.12, 00:30');
  assert.equal(kickoffRo(null), '—');
  assert.equal(kickoffRo('nu e dată'), '—');
});

test('leagueLabel: țara în față pe ligile care n-o spun; necunoscute rămân la fel', () => {
  assert.equal(leagueLabel('First Division A'), 'Belgia – First Division A (Jupiler Pro League)');
  assert.equal(leagueLabel('Ligat HaAl'), 'Israel – Ligat HaAl');
  assert.equal(leagueLabel('Europa League'), 'Europa League');
  assert.equal(leagueLabel('Super League'), 'Super League', 'ambiguă (Elveția / Grecia) fără profil: neschimbată');
  assert.equal(leagueLabel('Super League', { country: 'Elveția' }), 'Elveția – Super League', 'țara din profilul ligii');
  assert.equal(leagueLabel('Super League', { slug: 'super-league-grasshopper-vs-luzern-2026-12-19' }), 'Elveția – Super League');
  assert.equal(leagueLabel('Super League', { slug: 'super-league-aek-vs-paok-2026-12-19' }), 'Super League');
  assert.equal(leagueLabel('Super League Greece'), 'Grecia – Super League');
  assert.equal(leagueLabel(undefined), '—');
});

test('matchIndex: din matchDetail, din raport și din liste; sursele ulterioare completează', () => {
  const detail = { matches: { a: { match: { home: 'A', away: 'B', league: 'Ligue 1', kickoff: '2026-12-11T19:45:00Z' } } } };
  const report = { candidates: [{ slug: 'c', match: { home: 'C', away: 'D', league: 'Ekstraklasa', kickoff: '2026-12-11T17:00:00Z' } }],
    excluded: [{ slug: 'a', match: { home: 'A2' } }] };
  const idx = matchIndex(detail, report, [{ slug: 'e', match: { home: 'E', away: 'F' } }], null);
  assert.equal(idx.size, 3);
  assert.equal(idx.get('a').home, 'A2');
  assert.equal(idx.get('a').league, 'Ligue 1', 'câmpul lipsă din sursa ulterioară nu se pierde');
  assert.equal(idx.get('c').league, 'Ekstraklasa');
});

test('matchCells: ora, liga, numele; fără index → numele din etichetă, apoi din slug', () => {
  const idx = matchIndex({ matches: { g: { match: { home: 'Genk', away: 'OHL', league: 'First Division A', kickoff: '2026-12-11T19:45:00Z' } } } });
  assert.deepEqual(matchCells('g', idx), { when: 'vin 11.12, 21:45', league: 'Belgia – First Division A (Jupiler Pro League)', name: 'Genk – OHL', kickoff: '2026-12-11T19:45:00Z' });
  const x = matchCells('nu-e', idx, 'Celje – Olympiacos: X2');
  assert.equal(x.name, 'Celje – Olympiacos');
  assert.equal(x.when, '—');
  assert.equal(x.league, '—');
  assert.equal(matchCells('nu-e', idx).name, 'Nu E');
  assert.equal(matchCells('nu-e', null, 'Under 4.5').name, 'Nu E', 'eticheta fără „:" nu e un nume de meci');
  assert.equal(matchCells('nu-e', null, 'Celje – Olympiacos: Scor 2:1').name, 'Celje – Olympiacos', 'selecția cu „:" nu intră în nume');
});

test('byKickoff: cronologic, fără oră la final', () => {
  const idx = matchIndex([{ slug: 'b', match: { kickoff: '2026-12-11T10:00:00Z' } }, { slug: 'a', match: { kickoff: '2026-12-10T10:00:00Z' } }]);
  assert.deepEqual([{ slug: 'z' }, { slug: 'b' }, { slug: 'a' }].sort(byKickoff(idx)).map((r) => r.slug), ['a', 'b', 'z']);
});

test('resolveApiKey: PREDICT_KEY (numele din env-ul proiectului), apoi PREDICTCAMP_API_KEY', () => {
  assert.equal(resolveApiKey({ PREDICT_KEY: 'p' }), 'p');
  assert.equal(resolveApiKey({ PREDICTCAMP_API_KEY: 'c' }), 'c');
  assert.equal(resolveApiKey({ PREDICT_KEY: 'p', PREDICTCAMP_API_KEY: 'c' }), 'p');
  assert.equal(resolveApiKey({ PREDICT_KEY: '  ', PREDICTCAMP_API_KEY: ' c ' }), 'c');
  assert.equal(resolveApiKey({}), undefined);
  // Ambele setate, diferite: avertisment fără valori; egale sau doar una: tăcere.
  const w = [];
  assert.equal(resolveApiKey({ PREDICT_KEY: 'secret-p', PREDICTCAMP_API_KEY: 'secret-c' }, (m) => w.push(m)), 'secret-p');
  resolveApiKey({ PREDICT_KEY: 'k', PREDICTCAMP_API_KEY: ' k ' }, (m) => w.push(m));
  resolveApiKey({ PREDICTCAMP_API_KEY: 'k' }, (m) => w.push(m));
  assert.equal(w.length, 1);
  assert.match(w[0], /valori diferite/);
  assert.ok(!/secret/.test(w[0]), 'avertismentul nu conține cheile');
});

test('mdCell: „|" scăpat, rând nou → spațiu, gol → „—"', () => {
  assert.equal(mdCell('a | b\nc'), 'a \\| b c');
  assert.equal(mdCell(null), '—');
  assert.equal(mdCell(0), '0');
  assert.equal(leagueLabel("Ligat ha'Al"), 'Israel – Ligat HaAl');
});

test('slugName: nume lizibil din slug, fără dată; gol → „—"', async () => {
  const { slugName } = await import('../src/lib/matchInfo.js');
  assert.equal(slugName('europa-league-nk-celje-vs-olympiacos-2026-12-10'), 'Europa League Nk Celje – Olympiacos');
  assert.equal(slugName('ghost-slug'), 'Ghost Slug');
  assert.equal(slugName(''), '—');
  assert.equal(slugName(undefined), '—');
});

test('leagueLabel: toate cele 34 de ligi din rulările 1–26 au țara în față, pe fiecare meci (Super League după echipe)', () => {
  const all = JSON.parse(readFileSync(new URL('../specs/005-data-led-weighing/data/run-features-1-26.json', import.meta.url), 'utf8'));
  assert.equal(new Set(all.map((r) => r.league)).size, 34);
  for (const r of all) {
    const label = leagueLabel(r.league, { slug: r.slug });
    assert.match(label, / – /, `${r.league} (${r.slug}) → ${label}`);
    assert.doesNotMatch(label, /-vs-/);
  }
  assert.equal(leagueLabel('Super League', { slug: 'super-league-thun-vs-sion-2026-12-14' }), 'Elveția – Super League');
  assert.equal(leagueLabel('Super League', { slug: 'super-league-vaduz-vs-lugano-2026-12-14' }), 'Elveția – Super League');
  assert.equal(leagueLabel('Super League', { slug: 'super-league-division-vs-aek-2026-12-14' }), 'Super League'); // „sion” nu e în „division”
});
