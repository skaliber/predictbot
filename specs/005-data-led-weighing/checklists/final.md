# Verificare finală (T149, T150) — 21 dec 2026

## Quickstart
| Pas | Rezultat |
|---|---|
| 1. `npm test && npm run lint` | OK: 0 eșecuri, 0 erori (vezi comitul final) |
| 2. `node scripts/dataTiers.js --features=…run-features-1-26.json --markdown` | rulat offline; ligile A: La Liga, Serie A, Premier League, Bundesliga, Liga 1, Ligue 1, Super League GR, Ekstraklasa; cupele (EFL Cup, Conference League) în C |
| 3. `node scripts/routeRegistry.js --check` | OK, exit 0: 17 / 14 / 16 + 30 |
| 3b. `--probe` | live (cere cheie și rețea): nerulat acum; rezultatele probei din 21 dec sunt în `specs/005-data-led-weighing/data/route-probe-2026-12-21.json` |
| 4. `node scripts/coverage.js …` | OK: 13.597 din 19.406 rânduri (70%) fără a doua sursă, 195 siguri, 36 valoare, 231 candidați |
| 5. `node scripts/dayReport.js --funnel=tests/fixtures/run-26-funnel.json --markdown` | OK offline: pâlnie 11 = 2 + 4 + 0 + 5; secțiunile 0–10; `slip-options` cu rulare activă: live, nerulat |
| 6. `tests/combos.test.js` | OK: P(1X ∧ Peste 1.5) = 0,50 față de produs 0,4875 |

## Constituție (v1.0.0) pe diff
- I probabilitatea decide, cota informează: clasa ordonează, nu exclude; combinațiile pe cotă estimată sunt marcate „est.”; nicio cotă nu scoate un pariu.
- II cod → test → commit → push, `npm test` verde, fără rețea în teste (clienții noi folosesc `makeSources` cu `request` injectat).
- III regulile în cod, cu teste (`combos`, `routeSources`, `comboInputs`, `dataTier`), nu în prompt; SKILL-urile doar trimit la comenzi.
- IV verificare completă: toate pariurile au fișă; reglarea rămâne doar din `/matches/{slug}/stats`.
- V rotația scoate rezultatul și combinațiile (`blockedByRotation`, `matrixCombos`); limită: rotația vine din scores24, nu și din `lineupRisk`.
- VI fără secrete în repo; nimic pe DosarJust, SEAP, pretbox, PredictCamp; serverul nu e modificat (P1–P4 sunt propunere, comentariu în PR #31).

## T148 (grep)
Gol pe `src scripts .claude/skills extensions CLAUDE.md AGENTS.md`. Pe `tests` rămân 3 aserțiuni negative („nu mai există”): `pickReasons.test.js`, `shortlistTier.test.js`, `council.test.js`. „ligi majore” din `.claude/skills/bets/SKILL.md` e o notă de backtest, nu o listă de ligi.
