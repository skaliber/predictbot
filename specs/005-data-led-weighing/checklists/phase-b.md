# Checklist Faza 7 (US2): clasa ordonează lista scurtă, fișe cu stare de vot, pâlnie

Rulat pe 21 dec 2026, fără rețea, pe fixture-ele din `tests/fixtures/`.

## Quickstart pasul 5

`node scripts/dayReport.js --funnel=tests/fixtures/run-26-funnel.json --features=tests/fixtures/run-features-sample.json --markdown`

- [x] Secțiunile 0–6 și 10, în ordine; secțiunile 7–9 vin în Faza 8
- [x] Pâlnia: `11 = 2 + 4 + 0 + 5` (confirmate + respinse la vot + picate la validare + fără vot orb), 871 piețe evaluate → 11 consiliu → 5 + 1 listă → 6 validate → 1 bilet
- [x] Cele 4 respingeri la vot cu cifre din decizie: Safa X2 „șansă 90%, cotă 1.07, prag 93%”; Craiova 1X „șansă 90,5%, prag 97%”; Omonia Sub 4.5 „șansă 89%, prag 95%”; Trabzonspor 1X „șansă 81%, prag 89%”
- [x] Cele 5 fără vot orb, cu șansa ambilor: Chelsea Peste 1.5 „80% față de 85%” (HamKam), Trabzonspor Sub 4.5 „85% față de 80%” (1X de pe rezervă), Rio Ave Peste 1.5 „78% față de 84%” (X2), Olympiakos Nicosia și Famalicão Sub 4.5 față de 87% (Omonia)
- [x] Cele 3 pre-consiliu (șansă 75% < 78% pe Athletic Peste 1.5 și Famalicão X2; consiliu 2/3 < 3/3 pe Safa Gazdă Sub 1.5): motivul păstrează cifrele
- [x] Tabelele cu meciuri încep cu `Ora (RO) | Liga | Meci`, liga cu țara în față, fără slug-uri

## Reguli verificate prin teste

- [x] FR-004: la ≤ 10 pp ordinea e clasă apoi șansă (`tests/shortlistTier.test.js`, `tests/bets.test.js`); fără `tiers` doar șansa
- [x] FR-007: Tabelul 2 și fișele fără plafon; un leg în ≤ 3 bilete doar pe tabelele 3–5 (`tests/council.test.js`)
- [x] FR-008, SC-004: 0 motive fără cifră pe toate rândurile din fixture (`tests/dayReport.test.js`)
- [x] FR-021: `composeSlips` publică doar bilete cu toate legurile confirmate; builderul cu Trabzonspor 1X rămâne în `.bets/tmp/slips-unvoted.json` (`tests/bets.test.js`)
- [x] FR-023: șansa și pragul apar împreună, cu nota „prag diferit: cotă reală vs fără cotă” (`tests/legCards.test.js`)

## Limite cunoscute

- `validations` (cifra surselor acoperite la validare) se completează din `status` doar când serverul expune `sources_checked` pe meci; până atunci fișa spune „fără cifre de la server”, nu inventează.
- Regenerarea `.claude/skills/speckit-bets-*` s-a făcut prin aceleași înlocuiri în copiile instalate, pentru că `specify` nu e instalat în sandbox; sursa e `extensions/bets/build.py`.
- Clasa live: `tierExtras` (`src/bot/dataTier.js`) aduce din rularea live ce fișa singură n-are (surse pe 1X2, cotă reală, Bet365, FotMob, presă), ca la calibrarea cuartilelor; fără ele un detail bogat iese D (test în `tests/dataTier.test.js`). Căile vechi: `council.js --merge --detail` ordonează pe clasă doar cu `--pipeline=<dir>` (rânduri + pași din record), altfel avertizează și ordonează pe șansă; `reviewPanel.js` omite „clasa …” din motivul sitei când n-are extras (`tierInfoFromDetail` ⇒ null), ca să nu scrie un D fals.
- `slip-options --markdown` scrie exportul în `data/reports/<data>/`; `--no-export` îl oprește.
- `lineup_type` necunoscut cu FotMob `ok`: live se socotește estimat (1,0 p), calibrarea a socotit „oficial” (2,0 p); decizie păstrată (prudență), diferența e de cel mult 1 punct.
- Neacoperit: test end-to-end al ramurii `council.js --merge --detail --pipeline` (piesele au teste separate).
