# Taskuri 004

- [ ] T001 Contractul copiat în `contracts/`, md5 verificat
- [ ] T002 `dataFetcher`: 13 funcții + `FOOTYSTATS_ROUTES`; `tests/footystatsContract.test.js` (YAML ↔ client)
- [ ] T003 `src/bot/footystats.js` + fixture `tests/fixtures/footystats-*.json` (date reale, tăiate)
- [ ] T004 `scripts/footystats.js` (cache, `--fresh`, `--max-calls`, scope admin, 404 ⇒ null)
- [ ] T005 `matchDetail --footystats=`; `detailStep` scrub; SubQ `buildInput`
- [ ] T006 `marketMatrix`: `collectOdds` + surse `footystats_xg` / `footystats_potentials`; `footystatsCheck`
- [ ] T007 `pickReasons` / `sieveReason`; `composeSlips`
- [ ] T008 lot estimat: `lineupCheck`, `lineupRisk`, `matchContext`, alert
- [ ] T009 `bets.js`: `push-detail|push-odds --footystats=`; `rerun` + `src/lib/rerun.js`
- [ ] T010 `tests/footystatsCoverage.test.js` (R16)
- [ ] T011 slice-uri (`extensions/bets`), SKILL.md, CLAUDE.md, `.opencode/`
- [ ] T012 `npm test` verde, `npm run lint`
- [ ] T013 review 1 CLEAN (spec/plan) · review 2 CLEAN (cod) · review 3 CLEAN (producție)
- [ ] T014 PR, merge `main`, `./scripts/deploy.sh`, verificare pe server
