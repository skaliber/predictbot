import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { parseExternalPick } from '../src/bot/externalCheck.js';

// Același fișier rulează în pagină; fără `document` întoarce parserul pur.
const P = vm.runInThisContext(readFileSync(new URL('../.claude/skills/bets/scores24-extract.js', import.meta.url), 'utf8'));
const fx = (name) => readFileSync(new URL(`./fixtures/scores24/${name}`, import.meta.url), 'utf8');
const H = (...xs) => xs.map(([tag, text]) => ({ tag, text }));

test('americanToDecimal: valori cunoscute', () => {
  assert.equal(P.americanToDecimal(-139), 1.72);
  assert.equal(P.americanToDecimal(269), 3.69);
  assert.equal(P.americanToDecimal(369), 4.69);
  assert.equal(P.americanToDecimal(-100), 2);
  assert.equal(P.americanToDecimal(100), 2);
  assert.equal(P.americanToDecimal(-400), 1.25);
  assert.equal(P.americanToDecimal(0), null);
});

test('parseOdd: zecimal, virgulă, american, gunoi', () => {
  assert.equal(P.parseOdd('1.52'), 1.52);
  assert.equal(P.parseOdd('1,52'), 1.52);
  assert.equal(P.parseOdd('6'), 6);
  assert.equal(P.parseOdd('-139'), 1.72);
  assert.equal(P.parseOdd('+269'), 3.69);
  assert.equal(P.parseOdd('150'), 2.5, 'fără semn, dar ≥ 100 → american');
  assert.equal(P.parseOdd('ODDS'), null);
  assert.equal(P.parseOdd('1'), null, 'cota 1 nu există');
});

test('parseHeaderOdds: format american (sandbox) și zecimal, cu sau fără bare', () => {
  assert.deepEqual(P.parseHeaderOdds('Milan\n30.11.26\n21:45\n1\n-139\nX\n+269\n2\n+369\nOverview'), [1.72, 3.69, 4.69]);
  assert.deepEqual(P.parseHeaderOdds('x\n1 | -139 | X | +269 | 2 | +369\n'), [1.72, 3.69, 4.69]);
  assert.deepEqual(P.parseHeaderOdds(fx('espanyol-getafe.txt')), [1.97, 3.25, 4.3], 'peste numărătoarea inversă 15:30:11');
  assert.equal(P.parseHeaderOdds('fără cote aici'), null);
});

test('parsePick: toate formatele de pe 2026-11-30', () => {
  const cases = [
    ["We're backing Both Teams to Score - Yes at 1.52*.", 'Both Teams to Score - Yes', 1.52],
    ['a flurry of goals on Monday looks unlikely. Prediction - Total Goals - Under 2.5, odds 1.52*', 'Total Goals - Under 2.5', 1.52],
    ['The bet is Espanyol to win on corners, at odds of 1.58*', 'Espanyol to win on corners', 1.58],
    ['👉Prediction: Craiova Total goals Over (1,5) (odds: 1.78)', 'Craiova Total goals Over (1,5)', 1.78],
    ['Trends\n👉Prediction: Craiova Handicap (+2,5)', 'Craiova Handicap (+2,5)', null],
    ['Total Goals - Under 2.5 is priced @1.97', 'Total Goals - Under 2.5', 1.97],
    ['For those willing to take a risk - Milan Team Total Goals - Over 1.5 in the First Half at odds of 4.50*.',
      'Milan Team Total Goals - Over 1.5 in the First Half', 4.5],
    ['An alternative bet is Cagliari to Win or Draw at odds of 2.17*.', 'Cagliari to Win or Draw', 2.17],
    ['Our pick is X2 at -120*', 'X2', 1.83],
    // live, Cagliari–Milan: „at the back" nu e „we back"
    ['Milan have been vulnerable at the back recently, conceding and scoring in 6 of their last 7 Serie A matches. ' +
      'Our pick is Both Teams to Score - Yes at odds of 1.81*.', 'Both Teams to Score - Yes', 1.81],
    ['We expect a cagey game. Total Corners - Over 8.5 at 1.76*.', 'Total Corners - Over 8.5', 1.76],
  ];
  for (const [body, raw, odds] of cases) {
    const p = P.parsePick(body);
    assert.ok(p, body);
    assert.equal(p.raw, raw, body);
    assert.equal(p.odds, odds, body);
  }
  assert.equal(P.parsePick('1:1 - 11.55% (odds 7)\n1:0 - 10.32% (odds 7)'), null, 'scor corect algoritmic — nu e un pick');
});

test('parseEditor: cotă americană și zecimală, scor prezis, bilanț', () => {
  const am = P.parseEditor('Our main bet is Milan to win. Predicted score: 1:3.\nMILAN TO WIN\nODDS\n-143\nPublished: 29/11/2026, 12:41\nInsaf Gataulin\nFootball expert\n150\n5\n111\n266 predictions');
  assert.equal(am.raw, 'MILAN TO WIN');
  assert.equal(am.odds, 1.7);
  assert.deepEqual(am.predicted_score, [1, 3]);
  assert.deepEqual(am.expert, { name: 'Insaf Gataulin', won: 150, void: 5, lost: 111, total: 266 });
  const dec = P.parseEditor('Key statistics:\nBOTH TEAMS TO SCORE – (YES)\nODDS\n1.9\nPublished: 29/11/2026, 08:20');
  assert.deepEqual([dec.raw, dec.odds], ['BOTH TEAMS TO SCORE – (YES)', 1.9]);
  assert.equal(P.parseEditor(null), null);
  // „⭐ Editor's Prediction", Casa Pia–Braga, live
  const cp = P.parseEditor('The pick is Casa Pia to Score - No. Predicted score: 0:1.\nCASA PIA WILL NOT SCORE GOAL\nODDS\n1.89\nPublished: 28/11/2026, 22:24\nDmitry Kochergin\nFootball expert\n169\n3\n103\n275 predictions');
  assert.deepEqual([cp.raw, cp.odds, cp.predicted_score], ['CASA PIA WILL NOT SCORE GOAL', 1.89, [0, 1]]);
  assert.equal(parseExternalPick(cp.raw, { home: ['Casa Pia'], away: ['Braga'] }), '1 Under 0.5');
});

test('parseEditor: formatul fără blocul ODDS (2026-12-09) — pick și scor din text', () => {
  // Betis–Como, pagina reală din 9 dec 2026
  const betis = P.parseEditor("The meeting in Seville ... will not give up points easily. Correct score prediction: 2:2. Editor's prediction: Both Teams to Score - Yes.\nPublished: 08.12\nYaroslav Tkachev\nfootball expert\n38\n1\n28\n67 predictions");
  assert.deepEqual([betis.raw, betis.odds, betis.predicted_score, betis.raw_source], ['Both Teams to Score - Yes', null, [2, 2], 'text']);
  assert.equal(parseExternalPick(betis.raw, { home: ['Real Betis'], away: ['Como'] }), 'BTTS Yes');
  assert.deepEqual(betis.expert, { name: 'Yaroslav Tkachev', won: 38, void: 1, lost: 28, total: 67 });
  const cases = [
    ["The editor's main prediction is Southampton Team Total Goals - Over 1.5. The predicted score is 2:0.", 'Southampton Team Total Goals - Over 1.5', [2, 0]],
    ['The main prediction is Total Goals - Under 2.5. Correct score prediction: 1:1.', 'Total Goals - Under 2.5', [1, 1]],
    ['The risk is an early goal. The bet is Total Goals - Under 3.5. Predicted score: 1:1.', 'Total Goals - Under 3.5', [1, 1]],
    ["Correct score prediction: 1:3. Editor's prediction: Atletico Madrid Team Total Goals - Over 1.5.", 'Atletico Madrid Team Total Goals - Over 1.5', [1, 3]],
  ];
  for (const [txt, raw, sc] of cases) {
    const r = P.parseEditor(txt);
    assert.deepEqual([r.raw, r.predicted_score, r.raw_source], [raw, sc, 'text'], txt);
  }
  const withOdds = P.parseEditor("Editor's prediction: Over 2.5 at odds of 1.85*.");
  assert.deepEqual([withOdds.raw, withOdds.odds], ['Over 2.5', 1.85]);
  // fără pick în text: raw null, scorul tot se citește
  const none = P.parseEditor('Expect the Zhytomyr side to seize the initiative. Predicted score: 0-2');
  assert.deepEqual([none.raw, none.raw_source, none.predicted_score], [null, null, [0, 2]]);
  // blocul ODDS are prioritate față de text
  const both = P.parseEditor('Our main bet is Milan to win. Predicted score: 1:3.\nMILAN TO WIN\nODDS\n-143');
  assert.deepEqual([both.raw, both.raw_source], ['MILAN TO WIN', 'odds_block']);
});

test('sectionKind: toate variantele de Editor și secțiunile de hedging', () => {
  for (const t of ["⭐️ Editor's Pick", "⭐ Editor's Prediction", 'Editorial Prediction']) assert.equal(P.sectionKind(t), 'editor', t);
  assert.equal(P.sectionKind('If the Match Takes a Different Turn'), 'alternative');
  assert.equal(P.sectionKind('High-Risk Bet'), 'high_risk');
  assert.equal(P.sectionKind('Player Prop Bet'), 'player_prop');
  assert.equal(P.sectionKind('Total Goals Prediction'), 'main');
  // titlurile cu emoji din dec 2026
  assert.equal(P.sectionKind('🎯 Safe bet'), 'safer');
  assert.equal(P.sectionKind('😱 Risky bet'), 'high_risk');
  assert.equal(P.sectionKind('🚀 Player stats bet'), 'player_prop');
});

test('parsePage Cagliari–Milan (cote americane): header, Editor\'s Pick, știri pe echipe, tipuri de secțiuni', () => {
  const r = P.parsePage({
    text: fx('cagliari-milan.txt'),
    url: 'https://scores24.live/en/soccer/m-29-11-2026-cagliari-calcio-milan-prediction?x=1',
    title: 'Cagliari vs Milan Prediction 30/11/2026 – H2H Stats, Trends, Odds & Tips - Football',
    headings: H(['H1', 'Cagliari vs Milan Prediction, H2H Stats & Betting Tips 30 November 2026'], ['H2', 'Latest news'],
      ['H3', 'Cagliari'], ['H3', 'Milan'], ['H2', 'Total Goals Prediction'], ['H2', 'Player Prop Bet'],
      ['H2', 'High-Risk Bet'], ['H2', 'Safer Bet'], ['H2', 'If the Match Takes a Different Turn'],
      ["H2", "⭐ Editor's Pick"], ['H2', 'Will this prediction come true?']),
  });
  assert.deepEqual(r.odds_1x2, [1.72, 3.69, 4.69]);
  assert.equal(r.match_date, '2026-11-30');
  assert.equal(r.url_date, '2026-11-29', 'data din URL e a publicării, nu a meciului');
  assert.equal(r.url, 'https://scores24.live/en/soccer/m-29-11-2026-cagliari-calcio-milan-prediction');
  assert.deepEqual([r.editor_pick.raw, r.editor_pick.odds], ['MILAN TO WIN', 1.7]);
  assert.deepEqual(r.editor_pick.predicted_score, [1, 3]);
  assert.equal(r.news_found, true);
  assert.deepEqual(r.news.map((n) => n.team), ['Cagliari', 'Milan']);
  assert.match(r.news[0].text, /Felici/);
  assert.match(r.news[1].text, /Gabbia/);
  const byKind = Object.fromEntries(r.picks.map((p) => [p.kind, p.raw]));
  assert.deepEqual(byKind, {
    main: 'Both Teams to Score - Yes',
    player_prop: 'Alphadjo Cissé to score',
    high_risk: 'Milan Team Total Goals - Over 1.5 in the First Half',
    safer: 'Milan to Score',
    alternative: 'Cagliari to Win or Draw',
  });
});

test('parsePage Craiova–Dinamo: pagină generată, „Editorial Prediction", fără Latest news', () => {
  const r = P.parsePage({
    text: fx('craiova-dinamo.txt'),
    url: 'https://scores24.live/en/soccer/m-28-11-2026-craiova-dinamo-bucuresti-prediction',
    title: 'Universitatea Craiova vs Dinamo B Prediction 30/11/2026 – H2H Stats, Trends, Odds & Tips - Football',
    headings: H(['H1', 'Universitatea Craiova vs Dinamo B Prediction, H2H Stats & Betting Tips 30 November 2026'],
      ['H2', 'Match Result Prediction'], ['H2', 'Total Goals Prediction'], ['H2', 'Corners Prediction'],
      ['H2', 'Correct Score Prediction'], ['H2', 'Editorial Prediction'], ['H2', 'Will this prediction come true?']),
  });
  assert.deepEqual(r.odds_1x2, [1.73, 3.6, 4.5]);
  assert.equal(r.match_date, '2026-11-30');
  assert.equal(r.kickoff_local, '20:00');
  assert.equal(r.news_found, false, 'pagina chiar n-are secțiunea — nu e eroare de selector');
  assert.deepEqual(r.picks.map((p) => [p.section, p.raw, p.odds]), [
    ['Match Result Prediction', 'Craiova Handicap (+2,5)', null],
    ['Total Goals Prediction', 'Craiova Total goals Over (1,5)', 1.78],
    ['Corners Prediction', 'Corners - Craiova Total Under (5,5)', 1.67],
  ]);
  assert.deepEqual([r.editor_pick.raw, r.editor_pick.odds], ['BOTH TEAMS TO SCORE – (YES)', 1.9]);
  assert.deepEqual(r.editor_pick.expert, { name: 'Scores24 Editorial', won: 1164, void: 0, lost: 831, total: 1995 });
});

test('parsePage Espanyol–Getafe: formatele „Prediction - …, odds" și „The bet is …, at odds of"', () => {
  const r = P.parsePage({
    text: fx('espanyol-getafe.txt'),
    title: 'Espanyol vs Getafe Prediction 30/11/2026 – H2H Stats, Trends, Odds & Tips - Football',
    url: 'https://scores24.live/en/soccer/m-28-11-2026-espanyol-barcelona-getafe-prediction',
    headings: H(['H1', 'Espanyol vs Getafe Prediction, H2H Stats & Betting Tips 30 November 2026'],
      ['H2', 'Total Goals Prediction'], ['H2', 'Corners Prediction'], ['H2', 'Will this prediction come true?']),
  });
  assert.equal(r.match_date, '2026-11-30');
  assert.equal(r.url_date, '2026-11-28');
  assert.equal(r.editor_pick, null);
  assert.deepEqual(r.picks.map((p) => [p.raw, p.odds]), [['Total Goals - Under 2.5', 1.52], ['Espanyol to win on corners', 1.58]]);
});

test('lanțul extractor → vocabularul nostru: pick-urile extrase se traduc corect', () => {
  const names = { home: ['Universitatea Craiova', 'Craiova'], away: ['Dinamo Bucuresti'] };
  assert.equal(parseExternalPick('Craiova Handicap (+2,5)', names), 'AH 1 +2.5');
  assert.equal(parseExternalPick('Craiova Total goals Over (1,5)', names), '1 Over 1.5');
  assert.equal(parseExternalPick('Total Goals - Under 2.5', names), 'Under 2.5');
  assert.equal(parseExternalPick('Corners - Craiova Total Under (5,5)', names), null);
  assert.equal(parseExternalPick('Milan Team Total Goals - Over 1.5 in the First Half', { home: ['Cagliari'], away: ['Milan'] }), null,
    'piețele pe repriză nu se compară cu pick-ul pe meci');
});

// Paginile din 10 dec 2026 (format dump: URL, „H2: titlu", „=====", innerText)
const dumpPage = (name) => {
  const [head, text] = fx(name).split('\n=====\n');
  const lines = head.split('\n');
  const headings = lines.slice(1).map((l) => { const m = l.match(/^(H\d): ?(.*)$/); return m && { tag: m[1], text: m[2] }; }).filter(Boolean);
  return P.parsePage({ text, headings, url: lines[0], title: headings[0]?.text });
};

test('parsePage 10 dec 2026: Editor’s Prediction cu apostrof tipografic și „PLACE A BET"', () => {
  const r = dumpPage('bournemouth-plzen-2026-12-10.txt');
  assert.ok(r.editor_pick, 'pick-ul editorului e prins');
  assert.equal(r.editor_pick.raw, 'BOURNEMOUTH TOTAL GOALS OVER (2,5)');
  assert.equal(r.editor_pick.odds, 1.73, '-137 american');
  assert.deepEqual(r.editor_pick.predicted_score, [3, 0]);
  assert.equal(r.editor_pick.expert.total, 69);
  const raws = r.picks.map((p) => p.raw);
  // „We see no need to complicate the prediction and choose X" → X
  assert.ok(raws.includes('Total Goals - Over 2.5'), raws.join(' | '));
  // „We’re backing this bet at 1.67*": piața nu e în propoziție → nu se inventează
  assert.ok(!raws.includes('this bet'), raws.join(' | '));
  assert.equal(r.picks.find((p) => /Player/.test(p.section)).kind, 'player_prop');
  assert.equal(r.picks.find((p) => /Safe bet/.test(p.section)).kind, 'safer');
});

test('parsePage 10 dec 2026: „editorial pick is", „A risky option is", alternativa „doesn’t go to plan"', () => {
  const r = dumpPage('real-sociedad-torreense-2026-12-10.txt');
  assert.equal(r.editor_pick.raw, 'REAL SOCIEDAD TOTAL GOALS OVER (2,5)');
  assert.deepEqual(r.editor_pick.predicted_score, [4, 1]);
  const risky = r.picks.find((p) => p.kind === 'high_risk');
  assert.equal(risky.raw, 'Torreense to Score in the First Half');
  assert.equal(risky.odds, 3.2);
  assert.equal(P.sectionKind("👀 If the match doesn't go to plan"), 'alternative');
  // textul editorului, fără blocul de cotă
  assert.match(P.parseEditorText('… the main Scores24 editorial pick is Real Sociedad Team Total Goals - Over 2.5. Correct score prediction: 4:1.').raw, /^Real Sociedad Team Total Goals - Over 2\.5$/);
  assert.equal(P.parsePick('Bet: Both Teams to Score - Yes at 1.80*').raw, 'Both Teams to Score - Yes');
});

test('parsePick: „choose" doar la persoana întâi; „this bet" lasă loc tiparelor următoare', () => {
  // „Many punters choose Arsenal at 1.30*" nu mai dă pick-ul „Arsenal @1.30"
  const many = P.parsePick('Many punters choose Arsenal at 1.30*, we prefer Over 2.5 @ 1.9');
  assert.notEqual(many.raw, 'Arsenal');
  assert.equal(many.odds, 1.9);
  assert.equal(P.parsePick('We choose to back BTTS at 1.72*').raw, 'BTTS');
  assert.ok(!P.parsePick('Fans will choose the hosts, but the visitors have Over 2.5 at 1.80*').raw.startsWith('the hosts'));
  assert.equal(P.parsePick('We see no need to complicate the prediction and choose Total Goals - Over 2.5 at odds of 1.35*.').raw, 'Total Goals - Over 2.5');
  assert.equal(P.parsePick("We're backing this bet at 1.67*. Total over 2.5 @ 1.67").raw, 'Total over 2.5');
});

test('formatele din 10 dec 2026: Editors\', off script, forecast, pick-uri fără cotă', () => {
  assert.equal(P.sectionKind("⭐ Editors' Prediction"), 'editor');
  assert.equal(P.sectionKind('📌 Editorial Prediction'), 'editor');
  assert.equal(P.sectionKind('👀 If the match goes off script'), 'alternative');
  assert.equal(P.sectionKind("👀 If the match doesn't go to plan"), 'alternative');
  assert.equal(P.sectionKind('🚀 Bet on player stats'), 'player_prop');
  assert.equal(P.sectionKind('🚀 Player props'), 'player_prop');
  for (const [body, raw] of [
    ['Both sides are physical. Bet: Total Yellow Cards - Over 3.5.', 'Total Yellow Cards - Over 3.5'],
    ['Lots of crosses expected. The bet is Total Corners - Over 8.5.', 'Total Corners - Over 8.5'],
    ['Prediction - Total Yellow Cards - Under 5.5.', 'Total Yellow Cards - Under 5.5'],
    ['For this match, our pick is Total Yellow Cards - Over 2.5.', 'Total Yellow Cards - Over 2.5'],
  ]) assert.deepEqual(P.parsePick(body), { raw, odds: null }, body);
  assert.equal(P.parsePick('A reliable option for the match is Total Corners - Under 10.5 at 1.40*').raw, 'Total Corners - Under 10.5');
  // secțiunile noi ajung în picks (înainte erau sărite de filtrul pe titlu)
  const txt = ['🚩 Corner kicks forecast', 'We expect a tight game. We\'re backing Total Corners - Under 10.5 at 1.40*',
    '👀 If the match goes off script', 'Bet: Sunderland to win at 4.20*'].join('\n');
  const page = P.parsePage({ text: txt, headings: H(['H2', '🚩 Corner kicks forecast'], ['H2', '👀 If the match goes off script']) });
  assert.deepEqual(page.picks.map((p) => [p.kind, p.raw]), [['main', 'Total Corners - Under 10.5'], ['alternative', 'Sunderland to win']]);
});

test('parsePick: argumentul dinaintea concluziei nu e pick-ul (Charlton–Swansea, 12.12.2026)', () => {
  const body = 'However, 15 of Charlton Athletic’s last 17 home matches have seen under 3.5 goals, so Total Goals - Over 2.5 at odds of 1.87*';
  const p = P.parsePick(body);
  assert.equal(p.raw, 'Total Goals - Over 2.5');
  assert.equal(p.odds, 1.87);
});

test('raw cu argument → piața din fraza finală: Over 2.5, nu Under 3.5', () => {
  const raw = 'However, 15 of Charlton Athletic’s last 17 home matches have seen under 3.5 goals, so Total Goals - Over 2.5';
  const names = { home: ['Charlton Athletic'], away: ['Swansea City'] };
  assert.equal(parseExternalPick(raw, names), 'Over 2.5');
  assert.equal(parseExternalPick('Swansea have lost five in a row away, therefore Charlton Athletic to win', names), '1');
  // fără conector concluziv nimic nu se schimbă
  assert.equal(parseExternalPick('Total Goals - Under 3.5', names), 'Under 3.5');
  assert.equal(parseExternalPick('Charlton Athletic to win and Over 2.5', names), '1 & Over 2.5');
});
