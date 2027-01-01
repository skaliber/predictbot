# Taskuri

## Faza 1 – Fundație
- [ ] T001 `src/bot/blindBots.js` + `tests/blindBots.test.js`; `contextFrom` mutat din `liveWeight.js` (FR-005, FR-006, SC-002)
- [ ] T002 `slimPrediction` păstrează parametrii modelelor și ponderile salvate (aditiv)

## Faza 2 – Măsurarea (regulile înghețate întâi)
- [ ] T003 `src/bot/botAgreement.js` + `tests/botAgreement.test.js`, pe date sintetice cu răspuns cunoscut (FR-012…025)
- [ ] T004 `scripts/botAgreement.js` + test de script (FR-011, SC-003, SC-004)
- [ ] T005 review independent al codului de măsurare, înainte de rulare
- [ ] T006 rulare pe server, `validation/`, `BACKTEST.md`

## Faza 3 – Tabelul și dosarul orb
- [ ] T007 `src/lib/crawlerStore.js` + test (FR-001)
- [ ] T008 `src/bot/botTable.js` + `tests/botTable.test.js` (FR-002…004, FR-008, FR-009)
- [ ] T009 `scripts/bots.js`, `matchDetail.js`, `matchPipeline.js` (FR-003, FR-010)
- [ ] T010 `bets.js`, `betsPayloads.js`, `subq.js`, `dayReport.js` + teste (FR-004, FR-007, FR-008)

## Faza 4 – Decizia
- [ ] T011 FR-024 trece: corecția în verdictul „sigur” al matricei (FR-019), cu ponderea măsurată și teste. Nu trece: testul din FR-026

## Faza 5 – Documente și livrare
- [ ] T012 `build.py` + `--install`; skill-urile `bets`, `betting`, `predictbot-edge`; `CLAUDE.md`, `AGENTS.md`, `README.md`
- [ ] T013 review-uri în runde până la zero CRITICAL / HIGH; `npm test`, `npm run lint`
- [ ] T014 PR, merge, deploy, verificare reală pe meciurile de azi și mâine (doar citire)
