# Taskuri 004

- [x] T001 Contractul copiat în `contracts/`, md5 verificat
- [x] T002 `dataFetcher`: 13 funcții + `FOOTYSTATS_ROUTES`; `tests/footystatsContract.test.js` (YAML ↔ client)
- [x] T003 `src/bot/footystats.js` + fixture `tests/fixtures/footystats-*.json` (date reale, tăiate)
- [x] T004 `scripts/footystats.js` (cache, `--fresh`, `--max-calls`, scope admin, 404 ⇒ null)
- [x] T005 `matchDetail --footystats=`; `detailStep` scrub; SubQ `buildInput`
- [x] T006 `marketMatrix`: `collectOdds` + surse `footystats_xg` / `footystats_potentials`; `footystatsCheck`
- [x] T007 `pickReasons` / `sieveReason`; `composeSlips`
- [x] T008 lot estimat: `lineupCheck`, `lineupRisk`, `matchContext`, alert
- [x] T009 `bets.js`: `push-odds --footystats=`, `lineup --footystats=`; `rerun` + `src/lib/rerun.js`
- [x] T010 `tests/footystatsCoverage.test.js` (R16)
- [x] T011 slice-uri (`extensions/bets`), SKILL.md, CLAUDE.md, `.opencode/`
- [x] T012 `npm test` verde, `npm run lint`
- [ ] T013 review 1 CLEAN (spec/plan) · review 2 CLEAN (cod) · review 3 CLEAN (producție)
- [ ] T014 PR, merge `main`, `./scripts/deploy.sh`, verificare pe server
