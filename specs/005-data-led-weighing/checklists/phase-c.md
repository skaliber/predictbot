# Faza 8 (US5) — combinații și surse noi

**Rulat**: 21 dec 2026 · `npm test`: 1042 pass / 0 fail · `npm run lint`: 216 fișiere, 0 erori · `node scripts/routeRegistry.js --check`: ieșire 0.

| Cerință | Unde | Test |
|---|---|---|
| FR-019/FR-020 combinații pe același meci (șansă din matrice, notă de corelație) | `src/bot/combos.js` `matrixCombos` | `tests/combos.test.js` (valori analitice: P(1X ∧ Peste 1.5) = 0,50 față de produs 0,4875) |
| FR-019 bilete de 4–5 leguri (produs, rotația scoate legul) | `multiCombos`, `limitPool` | `tests/combos.test.js`, `tests/council.test.js` |
| SC-007 secțiunile 7–9 în raportul zilei | `src/bot/dayReportExtra.js` | `tests/dayReport.test.js` (M2: 19.406 / 13.597; FR-013; FR-018) |
| FR-011 clienți noi din rute `integrate` | `src/routes/sources.js` | `tests/routesSources.test.js` |
| FR-011/FR-012 colectare per meci și pe zi, `preflightHealth` | `src/bot/routeCollect.js` | `tests/routeCollect.test.js` |
| `routesSheet` (fără proză de piață, fără `market*`, 12 KB) | `src/bot/betsPayloads.js` | `tests/betsPayloads.test.js` |
| Surse `lower_only`: batch-simulations (1X2, 2.5, BTTS), model propriu din λ pe echipă; `info`: arbitru | `src/bot/routeSources.js`, `marketSelector.js`, `pickReasons.js`, `legCards.js` (`source_role`) | `tests/marketSelector.test.js` |
| `--check` cere clienți exportați, fără excepția de consumator | `src/lib/routeRegistry.js` | `tests/routeRegistry.test.js` |

## Decizii și limite (spuse, nu ascunse)
- `get_lab_backtest`, `list_lab_backtests`, `search_news`, `get_post_match_report` au decizia finală `ignore` în registru (Lab `validation_pending`, `http_500`); de aceea `collectDayRoutes` cheamă doar `list_fs_leagues` și `health_check`, iar `sources.js` nu are clienți pentru ele (task-ul T129 le enumera ca țintă, dar regula lui „doar `integrate`” are prioritate).
- Reprizele ca sursă `own_lambda`: selectorul nu evaluează piețe de repriză (nu sunt în `selectionUniverse`), deci modelul din λ acoperă azi doar golurile pe echipă; reprizele rămân „informativ, fără confirmare” în matricea de acoperire.
- Forma răspunsului `get_fs_referee` nu e publicată (OpenAPI fără scheme): `refereeCaution` acceptă mai multe nume de câmp și nu inventează cifre când lipsesc.
- `limitPool`: combinațiile de 4–5 leguri se calculează pe cele mai probabile leguri dacă C(n,5) > 20.000 (pool-ul rămas e complet); aplicat ca limită de calcul.

## După review (runda 1: NOT_CLEAN, 4 blocante)
- `routesSheet` taie acum și rutele pe echipă (`{home,away}`) și are rezervă care taie restul, cel mai mare întâi; nu mai aruncă pe loturi reale.
- `scripts/bets.js slip-options` conectează `matrices` (matricea DC din `selector_input.dc`), `tiers`, `rotations` (scores24) și `extra` (secțiunile 7–9, acoperirea din înregistrările matricei); logica e în `src/bot/comboInputs.js`, testată.
- `matrixCombos` primește `rotation` / `risk` și returnează `[]` când rotația e masivă (T122).
- `collectDayRoutes` e apelat din `matchDetail.js` (o dată pe rulare, `routes-day.json`), iar `bets.js` și `dayReport.js --routes-day=` îl citesc în secțiunea 9.
- `list_team_matches` cerea `status` (upcoming | finished); clientul acceptă `status`, dar din 21 dec 2026 rutele pe echipă nu se mai colectează.
- `batch_simulations` intră și în matricea de piețe (`marketMatrix`, `LOWER_ONLY_SOURCES`) deci apare în fișa pariului; `source_role` e testat pe cardul din `legCards()`. `granular_raw` are rolul `confirms_only_with_another` (ca în selector).

## Limite rămase (spuse)
- `dayReport.js` offline nu are matrice DC în fișierul funnel: combinațiile pe același meci rămân goale acolo; calea de producție (`bets.js slip-options --markdown`) le calculează.
- `own_lambda` apare în selector, nu în matricea de piețe (matricea nu are λ pe echipă în `detail`).
- Disponibilitatea pe ligi din registru e agregată pe ligile probei; secțiunea 9 o spune, nu o filtrează pe ligile zilei.
- Cost: ~5 cereri pe meci (rutele pe echipă nu se mai colectează din 21 dec 2026; înainte ~15); trec prin `request` și deci prin limiter-ul `API_MAX_RPM`; `--no-routes` le oprește.
- `limitPool`: `total` e după filtrul de rotație; legurile scoase de rotație nu apar în notă.
- Runda 2: matricea de acoperire din `coverageRowsFromRecords` exclude sursele `lower_only` (R9), cu test.
- Rotația combinațiilor vine din scores24 (`rotationsFor`); `risk: 'high'` din `lineupRisk` (FotMob) nu e conectat în `slip-options` (nu există lineup oficial în fișierele rulării la acest pas). Costul era ~17 cereri pe meci; din 21 dec 2026 rutele pe echipă nu se mai colectează (~5 cereri), iar blocul `routes` încape în 12 KB fără tăieri (arbitrul și sezonul ligii se comprimă în `routesSheet`).
