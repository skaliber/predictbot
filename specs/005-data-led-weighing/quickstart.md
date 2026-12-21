# Quickstart: validarea feature-ului 005

Prerechizit: `export NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt`; cheile prin `node scripts/withSecrets.js`. Testele nu ating rețeaua.

## 1. Teste și lint (constituția II)
```bash
npm test && npm run lint
```
Așteptat: 0 eșecuri; testele noi `dataTier`, `routeRegistry`, `coverageMatrix`, `combos`, `funnel`, `dayReport`, `shortlistTier` trec pe fixture.

## 2. Profilul ligilor și clasele (US1, SC-001)
```bash
node scripts/dataTiers.js --features=specs/005-data-led-weighing/data/run-features-1-26.json --calibrate --write   # întâi, o singură dată; scrie cuartilele în config/data-tiers.json
node scripts/dataTiers.js --features=specs/005-data-led-weighing/data/run-features-1-26.json --markdown
```
Așteptat (după calibrare pe cuartile, nu pe praguri fixe): scorul mediu al ligilor LaLiga, Serie A, Premier League, Bundesliga și Liga I e peste cel al Primeira Liga și Süper Lig; scorul mediu al Copa del Rey, Coupe de France, Taça de Portugal și KNVB Beker e sub al acestora (Eliteserien, cu 2 meciuri, e „insuficient măsurat”); Cipru și Azerbaidjan sub Primeira Liga și Süper Lig; procentele reproduc tabelul M3 (±1 pp). Dacă ordinea nu iese, se corectează ponderile din `config/data-tiers.json`, nu testul.

## 3. Registrul de rute (US3, SC-005)
```bash
node scripts/routeRegistry.js --check             # compară cu config/api-tools.snapshot.json; exit 1 la rută neclasificată; 47 (17 + 14 + 16) + 30
node scripts/withSecrets.js node scripts/routeRegistry.js --probe --max-calls=700 --out=data/reports/2026-12-21/route-probe.json
```
Așteptat: 47 de unelte în exact un grup (17 / 14 / 16), 30 de rute `/bets`; probe pe 34 de ligi pentru cele 19 rute cu decizie `probe`, cu motiv la fiecare indisponibilitate.

## 4. Acoperirea piețelor (US4, SC-006)
```bash
node scripts/coverage.js --features=specs/005-data-led-weighing/data/run-features-1-26.json --markdown
```
Așteptat: 13.597 de rânduri (70%) fără a doua sursă, pe familii ca în spec (M2).

## 5. Fișe, pâlnie și combinații pe rularea 26 (US2, SC-002, SC-003, SC-004)
```bash
# fără rețea, din fixture-ul comis: doar pâlnia (11 = 2 + 4 + 0 + 5), starea votului și motivele respingerii (SC-002, SC-004):
node scripts/dayReport.js --funnel=tests/fixtures/run-26-funnel.json --markdown
# clasele (Chelsea ≥ Q3 după calibrarea de la pasul 2), ordinea față de Shafa / Digenis (SC-003) se verifică offline cu `node --test tests/dataTier.test.js tests/shortlistTier.test.js` (fixture-ul `tests/fixtures/run-features-sample.json` se creează în Faza A; combinațiile din matrice, SC-007, se verifică doar la pasul 6). `tiers` se calculează din el (conține cele 6 meciuri din 21 dec: Chelsea, Shafa, Digenis, HamKam, Rio Ave, Trabzonspor) și se compară cu `run-26-funnel.json`; cardul complet (SC-002) cere datele live:
# cere rulare activă (`--run=N` sau `.bets/active-run.json`) și `--external`:
node scripts/withSecrets.js node scripts/bets.js slip-options --report=.bets/tmp/report.json \
  --external=data/external/scores24-2026-12-21.json --detail=.bets/tmp/detail.json --pipeline=data/pipeline/2026-12-21 --markdown
```
Așteptat: pâlnie cu confirmate + respinse la vot + eșuate la validare + fără vot orb = 11; Chelsea–Villa Peste 1.5 (clasă A) înaintea lui Digenis Sub 4.5 și Shafa X2 la diferență de șansă sub 10 pp; fiecare respingere cu cifră.

## 6. Test analitic (SC-007)
`tests/combos.test.js`: pe matrice cunoscută, `P(1X ∧ Peste 1.5)` = suma celulelor; diferă de produsul marginalelor cu valoarea calculată de mână.
