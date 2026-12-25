# Raportul zilei: secțiunile și ordinea lor (SC-008)

Un singur document (`bets.js slip-options --markdown`, care apelează `src/bot/dayReport.js`; `scripts/report.js` rămâne leaderboardul de acuratețe), fără alte fișiere de deschis. Orice tabel cu meciuri începe cu
`Ora (RO) | Liga | Meci`, cronologic, liga cu țara în față; niciodată slug-uri (CLAUDE.md, `matchInfo.js`).

| # | Secțiune | Conținut | Cerință |
|---|---|---|---|
| 0 | Preluări de loc | `takeovers` primele | existent |
| 1 | Pâlnia | piețe → candidați → consiliu → listă → validate → confirmate → bilete; suma stărilor = total | FR-009, SC-002 |
| 2 | Profilul ligilor zilei | liga, meciuri, clasă, surse lipsă cu motiv | FR-001, FR-005 |
| 3 | Meciurile pe clase | A → D, cu lista surselor lipsă | FR-002..FR-004 |
| 4 | Fișa fiecărui pariu | toate cele care trec de consiliu: surse, granular, clasă, încredere, pro/contra, cotă, prag, stare vot, motiv | FR-006..FR-008, FR-010, FR-023 |
| 5 | Bilete publicate (votate) | tabelul 1 existent | FR-021 |
| 6 | Buildere 1.5–1.6, aproape de țintă, duble | tabelele 3–5 existente, fără plafon de afișare | FR-007, FR-019 |
| 7 | Combinații | același meci (probabilitate din matrice, notă de corelație) și 4+ leguri | FR-019..FR-022 |
| 8 | Acoperirea piețelor | matricea pe familii, „informativ, fără confirmare”; lipsa lui `config/market-allowlist.json` (FR-018) | FR-015..FR-018 |
| 9 | Rute | registrul: folosite / neintegrate / indisponibile pe ligile zilei | FR-011..FR-014 |
| 10 | Limite ale serverului | 6 + 2, un rând pe meci, prag 1/cotă; ce rămâne „fără vot orb” | R4, R10 |
| 11 | Builderele PredictCamp | perechea fiecărui meci sau motivul lipsei, preț de referință, 1/p, EV, comparația legurilor; informativ, nevotat | spec 006 |

Tabelele lungi (4, 7) se paginează în chat și se exportă întregi în `data/reports/<data>/`; nicio listă nu se taie la un număr fix.
