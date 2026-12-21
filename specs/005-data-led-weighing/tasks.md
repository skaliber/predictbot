# Tasks: Cântărirea pariurilor pe date măsurate (005-data-led-weighing)

**Input**: documentele din `specs/005-data-led-weighing/` (`plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/`, `quickstart.md`)
**Prerequisites**: plan.md, spec.md (citite); constituția v1.0.0 (`.specify/memory/constitution.md`)
**Tests**: cerute explicit de constituția II și de spec (FR-024): testele se scriu ÎNAINTE de implementare, pe valori analitice, fără rețea.
**Format**: `- [ ] T### [P?] [US?] descriere cu cale de fișier`; `[P]` = se poate rula în paralel (fișiere diferite, fără dependență de un task neterminat).
**Flux obligatoriu (CLAUDE.md)**: cod → test → commit → push; niciun commit fără `npm test` verde; mesaj `tip(modul): descriere`.

## Ordinea fazelor și dependențe

- Phase 1 → Phase 2 (blochează tot) → US1 (Phase 3) = MVP.
- US3 (Phase 4) și US4 (Phase 5) pot rula în paralel cu US1 după Phase 2 (fișiere diferite).
- Phase 6 (etichete de ligă) înainte de US2: tabelele din `dayReport` au nevoie de țara ligii.
- US2 (Phase 7) depinde de US1 (clasa, `tiersForMatches`), de Phase 5 (`allowlistStatus` / allowlist) și de Phase 6.
- US5 (Phase 8) depinde de Phase 4 (deciziile finale din registru) și de Phase 7 (`slipOptions`, `dayReport`).
- Poveștile sunt grupate după dependențe, nu strict după prioritate: US2 (P1) vine după US3/US4 (P2) pentru că le folosește (allowlist, etichete).
- Phase 9 (anexa de server) și Phase 10 (Polish) la final.
- Corespondență cu fazele din plan.md: Faza A = Phase 1–5, Faza B = Phase 6–7, Faza C = Phase 8, Faza D = Phase 9. Abateri față de plan.md (intenționate): `funnel.js` stă în Phase 7 (e consumat de `dayReport`, nu de măsurătorile din Faza A), iar `config/market-allowlist.json` + `allowlistStatus` în Phase 5 (le folosește matricea de acoperire).

## Strategie de implementare

1. **MVP** = Phase 1 + Phase 2 + US1: clasa de date calibrată și profilul ligilor (SC-001), fără schimbare de comportament în selecție.
2. Apoi US3 + US4 în paralel (măsurare: registru + matrice de acoperire), apoi US2 (comportament: clasa ordonează lista scurtă, fișe, pâlnie, FR-021).
3. La final US5 (combinații, surse noi doar `lower_only` / `info`) și anexa de server.
4. Fiecare fază se comite și se împinge separat; `npm test` verde la fiecare commit.

---

## Phase 1: Setup (structură comună)

Fără schimbare de comportament. Creează scheletul din plan.md (Project Structure).

- [ ] T001 Creează directorul `config/` și `.gitkeep`-ul lui în `config/.gitkeep`; verifică că `config/` nu e în `.gitignore` (`.gitignore`)
- [ ] T002 Creează directorul `src/routes/` cu `src/routes/.gitkeep` (clienții noi de rute vin aici, nu în `src/dataFetcher.js`)
- [ ] T003 Creează `data/reports/` cu `data/reports/.gitkeep` și adaugă în `.gitignore` doar `data/reports/*/` (rapoartele zilei nu se comit, scheletul da)
- [ ] T004 Copiază fixture-ul pâlniei: fișierul `tests/fixtures/run-26-funnel.json` e deja comis (verifică cu `git ls-files`); verifică `cmp tests/fixtures/run-26-funnel.json specs/005-data-led-weighing/data/run-26-funnel.json` (identice) și notează în `tests/fixtures/README.md` ce conține (chei: `evaluated`, `candidates`, `council_passed`, `shortlist_main`, `shortlist_reserve`, `excluded`, `decisions`, `slips`)
- [ ] T005 [P] Creează `tests/fixtures/route-probe-sample.json`: 3 meciuri × 5 rute din `specs/005-data-led-weighing/data/route-probe-2026-12-21.json` (cu un caz `calibration_gate`, un `not_computed`, un 404 și un `available: true`)
- [ ] T006 Rulează `npm install && npm test && npm run lint` și notează în `specs/005-data-led-weighing/checklists/baseline.md` numărul de teste verzi și fișiere lint (linie de bază înainte de orice schimbare: 887 teste, 185 fișiere)

## Phase 2: Foundational (blochează toate poveștile)

Orice poveste de mai jos depinde de aceste task-uri. Fără rețea în teste (constituția II).

- [ ] T007 [P] Scrie `tests/dataFetcherExports.test.js`: `request` și `orNull` sunt funcții exportate; `orNull` întoarce `null` la `ApiError` 404 și aruncă la alt status (fără rețea, cu `request` simulat prin promise)
- [ ] T008 Exportă `request` și `orNull` din `src/dataFetcher.js` (linia 38 și linia 267; adaugă `export`, nu schimba comportamentul); verifică că `tests/footystatsContract.test.js` rămâne verde
- [ ] T009 Scrie `tests/runFeatures.test.js`: normalizatorul pur din `scripts/runFeatures.js` (exportat) pe un răspuns `history` fals produce forma din `data/run-features-1-26.json` și extrage `n=20`; extrage `lineup_type` (official / predicted / last_xi) și `granular_n_line` din „n=…” (câmpurile adăugate în T011) (ex. „n=20” ⇒ 20); fără rețea
- [ ] T010 Scrie `scripts/runFeatures.js`: extrage din serverul `/bets` (`history`) per rulare și per meci rândurile `[selecție, surse, verdict, …, prob]` și pașii (`detail`, `fotmob`, `scores24` etc.), cu `--runs=1-26`, `--out=<fișier>`, fără căi absolute (R11; înlocuiește `data/extract-features.mjs`); log pe stderr, JSON pe stdout/`--out`
- [ ] T011 În `scripts/runFeatures.js` extrage și `lineup_type` (official / predicted / last_xi) și `granular_n_line` (n-ul liniei din motivul de respingere `n=…`, din `rows[i][4]`) ca câmpuri noi pe meci (R1; fișierul comis nu le are)
- [ ] T012 Adaugă în `scripts/runFeatures.js` `--help` și exit 2 la argument lipsă, cu mesaj în română
- [ ] T013 Construiește `tests/fixtures/run-features-sample.json`: subset din `specs/005-data-led-weighing/data/run-features-1-26.json` care conține OBLIGATORIU cele 6 meciuri din 21 dec (Chelsea–Aston Villa, Safa–Qarabag, Digenis–Omonia Aradippou, HamKam–Kongsvinger, Rio Ave–Benfica, Trabzonspor–Kocaelispor) plus câte 2 meciuri din fiecare clasă de ligă (mare, mică, cupă, fără date) și un meci fără pas `detail`
- [ ] T014 [P] Scrie `tests/fixtures/README.md` secțiunea „run-features-sample”: cum s-a extras subsetul (comanda) și de ce are cele 6 meciuri (SC-003)
- [ ] T015 Commit „feat(fetcher,scripts): export request/orNull, runFeatures, fixture-uri” după `npm test && npm run lint` verzi; `git push -u origin claude/jolly-einstein-db6404` (retry până la 4 ori la eroare de rețea)

## Phase 3: User Story 1 - Profilul de date pe ligi și clasa fiecărui meci (Priority: P1) 🎯 MVP

**Goal**: fiecare meci are clasă A–D din date (nu din numele ligii), fiecare ligă un profil; cuartilele se calibrează o dată și se îngheață.

**Independent Test**: `node scripts/dataTiers.js --features=specs/005-data-led-weighing/data/run-features-1-26.json --markdown` reproduce tabelul M3 (±1 pp) și ordinea: LaLiga, Serie A, Premier League, Bundesliga, Liga I > Primeira Liga, Süper Lig > Cipru, Azerbaidjan; cupele (Copa del Rey, Coupe de France, Taça de Portugal, KNVB Beker) sub Primeira/Süper Lig; Eliteserien „insuficient măsurat”. Acoperă FR-001..FR-005, SC-001.

- [ ] T016 [US1] Scrie testele ÎNTÂI în `tests/dataTier.test.js`: ponderile din R1 însumează exact 10,0 (3,0 + 2,0 + 1,5 + 1,0 + 1,0 + 0,5 + 0,5 + 0,5, cu alternativele scores24 1,0 și FotMob estimat 1,0 care nu se adună cu cele calibrate / oficiale) — valori analitice
- [ ] T017 [US1] În `tests/dataTier.test.js`: caz `matchDataScore` pentru un meci cu toate sursele ⇒ 10,0; fără nicio sursă ⇒ 0 și `missing[]` pe fiecare sursă cu `state` și `reason`
- [ ] T018 [US1] În `tests/dataTier.test.js`: granular `scores24` ⇒ 1,0 (nu 3,0); `lineup_type: last_xi` sau `predicted` ⇒ FotMob 1,0, `official` ⇒ 2,0; `steps.fotmob=ok` fără `lineup_type` (fixture vechi) ⇒ tratat ca oficial (R1)
- [ ] T019 [US1] În `tests/dataTier.test.js`: `state` = `indisponibilă` (cu motiv: Turnstile, 404, `admin_scope_only`, buget) față de `lipsă` (caz limită din spec: pagină indisponibilă nu e „lipsă”)
- [ ] T020 [US1] În `tests/dataTier.test.js`: `leagueProfile` cu < 3 meciuri ⇒ `tier = "insuficient"` (MLS 1 meci, Erovnuli 1 meci, Eliteserien 2 meciuri); `granular_pc_pct + granular_s24_pct + granular_none_pct = 100`
- [ ] T021 [US1] În `tests/dataTier.test.js`: prior de ligă — meci fără pas `detail` într-o ligă cu 10 meciuri ⇒ `score` = media ligii și `league_prior_used = true`; în ligă cu 1 meci ⇒ `score = 0` (D) cu `missing` care spune de ce (R2)
- [ ] T022 [US1] În `tests/dataTier.test.js`: cuartilele se calculează DOAR pe meciurile cu fișă (`league_prior_used = false`); clasă A ≥ Q3, B ≥ mediană, C ≥ Q1, D sub Q1; margini exacte pe valori sintetice
- [ ] T023 [US1] În `tests/dataTier.test.js`: (cuartilele se calculează în test cu `calibrateQuartiles` pe `specs/005-data-led-weighing/data/run-features-1-26.json`, nu din `config/data-tiers.json`) regresie pe `tests/fixtures/run-features-sample.json`: Chelsea–Aston Villa ia clasa A, Safa–Qarabag (FotMob 0%) și Digenis (FotMob 33%) sub A; Trabzonspor primește clasă mai mică decât media Süper Lig (observație din R1)
- [ ] T024 [US1] În `tests/dataTier.test.js`: adaptorul `matchInputFromDetail(detail)` — transformă un `detail.json` (`matchDetail`: `granular_source`, `sheet.fotmob`, `lineup_type`, surse 1X2, `odds`, `bet365`, `footystats`, `news`) în intrarea lui `matchDataScore` (aceeași formă ca un rând din `run-features`); pe un detail din `tests/fixtures/match-bundle.json` dă aceleași surse prezente ca rândul corespunzător
- [ ] T025 [US1] Implementează `src/bot/dataTier.js`: `DEFAULT_CONFIG` definit în cod (ponderile din R1, `tier_window_pp: 10`, cuartile necalibrate (fără cuartile `tierOf` întoarce „necalibrat”, nu A–D)) și acceptat prin parametru; `config/data-tiers.json` apare abia la calibrare și îl suprascrie; testele primesc config prin parametru; `WEIGHTS`, `matchDataScore(matchRow, config)` ⇒ `{score, tier, present[], missing[], league_prior_used}` (data-model.md, MatchDataScore)
- [ ] T026 [US1] Implementează în `src/bot/dataTier.js` `leagueProfile(rows, config)` ⇒ câmpurile `LeagueProfile` din `specs/005-data-led-weighing/data-model.md` (`n_matches`, procente pe surse, `sources_1x2_mean`, `sources_over25_mean`, `score_mean`, `tier`, `measured_at`, `runs`)
- [ ] T027 [US1] Implementează în `src/bot/dataTier.js` `tierOf(score, quartiles)` și `calibrateQuartiles(scores)` (Q1, mediană, Q3, `n`, `date`) — funcții pure, fără rețea
- [ ] T028 [US1] Implementează în `src/bot/dataTier.js` `matchInputFromDetail(detail)` (adaptorul din date live) și `tiersForMatches(details, config)` ⇒ `Map<slug,'A'|'B'|'C'|'D'>` (interfața cerută de `shortlistCouncil(picks, { tiers })`, R3)
- [ ] T029 [US1] Scrie `scripts/dataTiers.js`: CLI subțire (`--features=`, `--calibrate`, `--write`, `--markdown`, `--json`); `--calibrate --write` scrie `config/data-tiers.json` cu `quartiles`, `n_matches`, `calibrated_at`, `weights` și `tier_window_pp: 10`; fără `--write` doar tipărește
- [ ] T030 [US1] Rulează `node scripts/dataTiers.js --features=specs/005-data-led-weighing/data/run-features-1-26.json --calibrate --write` o singură dată și comite `config/data-tiers.json` (valorile înghețate; validează-l față de `specs/005-data-led-weighing/contracts/data-tier.schema.json`: cuartile + `tier_window_pp`, fără `thresholds`)
- [ ] T031 [US1] Adaugă în `tests/dataTier.test.js` un test de schemă: `config/data-tiers.json` respectă `contracts/data-tier.schema.json` (câmpuri obligatorii, `tier_window_pp` ≥ 0) și ponderile din config însumează 10,0
- [ ] T032 [P] [US1] Verifică și notează în `specs/005-data-led-weighing/checklists/phase-a-us1.md` (SC-001): Chelsea–Aston Villa ≥ Q3 după calibrare, ordinea relativă a mediilor pe ligă și reproducerea tabelului M3 ±1 pp (fixture `run-features-1-26.json`)
- [ ] T033 [US1] În `tests/dataTier.test.js`: test SC-001 pe `specs/005-data-led-weighing/data/run-features-1-26.json`: ordinea mediilor (mari > Primeira/Süper Lig > Cipru/Azerbaidjan; cupele sub Primeira/Süper Lig) **și** procentele din M3 ±1 pp pentru 5 ligi alese
- [ ] T034 [US1] Randează profilul ligilor în `scripts/dataTiers.js --markdown`: tabel `Liga (țara) | Meciuri | Clasă | Granular PC % | scores24 % | FotMob % | Surse 1X2 | Bet365 % | Cotă reală %`; liga cu țara în față prin `leagueLabel` din `src/lib/matchInfo.js` (etichetele complete pe cele 34 de ligi vin din Phase 6; testul US1 nu verifică țara pe cele 15 ligi lipsă, fallback = numele ligii fără slug), niciodată slug
- [ ] T035 [US1] Commit „feat(dataTier): clasa de date A–D și profilul ligilor” după `npm test && npm run lint` verzi; push pe `claude/jolly-einstein-db6404`

## Phase 4: User Story 3 - Registrul de rute: ce folosim și ce nu (Priority: P2)

**Goal**: registru cu 77 de intrări (47 unelte de date + 30 rute `/bets`), fiecare în exact un grup, cu consumator, decizie și disponibilitate pe ligi; test care pică la rută nouă sau dispărută.

**Independent Test**: `node scripts/routeRegistry.js --check` iese 0 pe registrul comis și 1 când se scoate o intrare din `config/route-registry.json`; `node --test tests/routeRegistry.test.js tests/routeProbe.test.js`. Acoperă FR-011..FR-014, SC-005. (Rulează în paralel cu US1 după Phase 2.)

- [ ] T036 [US3] Creează `config/api-tools.snapshot.json`: cele 47 de nume de unelte MCP PredictCamp (lista din `specs/005-data-led-weighing/spec.md` M4: 17 + 14 + 16), `taken_at: 2026-12-21`, `source: "lista de unelte MCP PredictCamp"`
- [ ] T037 [US3] Creează `config/route-registry.json` din `specs/005-data-led-weighing/contracts/route-registry.md`: grupul A (17 rute `used`), cu `id`, `method`, `path`, `path_verified`, `group`, `consumer` (primul fișier din celulă), `notes` (restul consumatorilor), `decision` copiată din contract (15 rute `keep`; `get_match_bot_predictions` = `integrate`, rol `info`, consumator rămâne `src/dataFetcher.js`; `get_match_ml_1x2` = `probe` propus `integrate`, consumator rămâne `src/dataFetcher.js` / `src/bot/botLogic.js`); cele 19 rute `probe` sunt numărate în A (1) + C (7) + D (11), `reason`
- [ ] T038 [US3] Adaugă în `config/route-registry.json` grupul C (14 rute `client_unused`), cu `get_match_stats` marcat `keep` (citită doar de agent prin MCP la reglare) și restul cu `decision` și `proposed` din tabelul C
- [ ] T039 [US3] Adaugă în `config/route-registry.json` grupul D (16 rute `no_client`), cu `path_verified: false` unde calea e „(presupusă)”, `consumer: null`, `decision` ∈ {`probe`, `ignore`} și `proposed` (D: 11 `probe` — 10 propuse `integrate`, 1 propusă `ignore` — plus 5 `ignore`, zero `keep`; totalul pe A + C + D e 19 `probe`: 15 propuse `integrate` / 4 `ignore`)
- [ ] T040 [US3] Adaugă în `config/route-registry.json` grupul E (30 rute `bets_server`, id `bets:<VERB> <cale>`) din `specs/001-bets-pipeline/contracts/contract.md`; include `GET /runs?date=` (fără metodă în `src/lib/betsApi.js`, care are 29 de metode)
- [ ] T041 [US3] Scrie testele ÎNTÂI în `tests/routeRegistry.test.js`: registrul are exact 77 de intrări (47 + 30), fiecare în exact un grup; 17 / 14 / 16 pe grupuri; 19 rute provenite din probe (decizia inițială `probe`; după task-ul de decizie finală din Phase 4 (după probe) ele sunt `integrate` / `ignore`, deci testul numără `proposed != null` + `decision` ∈ {probe, integrate, ignore} = 19); JSON-ul respectă `contracts/route-registry.schema.json`
- [ ] T042 [US3] În `tests/routeRegistry.test.js`: pică când snapshot-ul are o unealtă fără intrare în registru (și invers) — registru cu o intrare scoasă ⇒ eroare cu numele rutei
- [ ] T043 [US3] În `tests/routeRegistry.test.js`: pică când o intrare `integrate` sau `used` nu are `consumer` (string nenul; EXCEPTAT de la verificarea existenței pe disc este doar valoarea exactă `src/routes/sources.js`, până când T130 scoate excepția; orice alt consumator trebuie să existe); trece `consumer: null` la `probe` / `ignore` fără client (data-model.md, RouteEntry)
- [ ] T044 [US3] În `tests/routeRegistry.test.js`: fiecare rută cu `path_verified: true` se potrivește cu `FOOTYSTATS_ROUTES` (rutele FS) sau, pentru restul, cu tabelul explicit unealtă ⇒ `{fn, path}` din `src/lib/routeRegistry.js` (calea din tabel se compară cu registrul, iar `fn` trebuie să fie un export al `src/dataFetcher.js`); cele cu `path_verified: false` nu intră în comparație
- [ ] T045 [US3] În `tests/routeRegistry.test.js`: cele 30 de rute `/bets` se compară cu `specs/001-bets-pipeline/contracts/contract.md`, care NU are tabel de rute (rutele sunt în proză și blocuri de cod): testul definește extragerea (regex `(GET|POST|PUT|DELETE) /…`), normalizarea (fără query `?role=`, `…/` ⇒ prefix, `steps/detail` ⇒ `steps/{step}`, dedup) și o listă explicită de excepții până la exact 30 și cu metodele din `src/lib/betsApi.js` (29; `GET /runs?date=` marcată fără metodă)
- [ ] T046 [US3] Implementează `src/lib/routeRegistry.js`: `loadRegistry()`, `FETCHER_TABLE` (tabelul explicit unealtă ⇒ `{fn, path}` pentru rutele din grupurile A–C cu client existent care NU sunt în `FOOTYSTATS_ROUTES` (acelea se acoperă din `FOOTYSTATS_ROUTES`, fără dublură): `getBotPredictions`, `getMl1x2`, `getMatchStats`, `listBots`, `getLabModel` și restul din A; cele 4 rute C `getLeague`, `getLeagueSeason`, `listFsLeagues`, `getFsReferee` sunt deja în `FOOTYSTATS_ROUTES` și NU intră în `FETCHER_TABLE`; numele funcțiilor nu urmează camelCase-ul uneltei, ex. `get_match_granular_stats` ⇒ `getGranularStats`, `list_lab_models` ⇒ `getLabModels`), `validateRegistry(registry, snapshot, FETCHER_TABLE + FOOTYSTATS_ROUTES, contract)` cu excepția de existență pentru consumatorul `src/routes/sources.js` (T043/T053, scoasă la T130) ⇒ `{ok, unclassified[], missing[], noConsumer[]}`, `groupCounts()`; funcții pure
- [ ] T047 [US3] Scrie `scripts/routeRegistry.js`: `--check` (exit 1 la rută neclasificată / dispărută / `integrate` fără consumator), `--snapshot` (reîmprospătare manuală a `config/api-tools.snapshot.json` din lista de unelte MCP PredictCamp, dată de agent în `--tools=<fișier>`; scriptul nu poate interoga singur lista MCP). Limita FR-013: „rută nouă” = diferență între lista actuală dată prin `--tools=` și registru; fără reîmprospătare manuală detecția nu vede rute noi, `--markdown` (tabel folosite / neintegrate / indisponibile)
- [ ] T048 [P] [US3] Scrie `tests/routeProbe.test.js`: `probeRoutes` cu `call` simulat pe `tests/fixtures/route-probe-sample.json` — `calibration_gate` și `not_computed` apar cu motiv (nu „lipsă”), 404 ⇒ `available: false`, `no_id` ⇒ `not_probed`, oprire la 429 și la `maxCalls` (fără rețea)
- [ ] T049 [US3] Scrie `src/routes/probe.js`: `probeRoutes({ leagues, routes, call, maxCalls })` pe cele 19 rute `probe` (R8): id-uri (`fsSeasonId`, `fsPlayerId`, `fsRefereeId`, `league_id`) din `list_fs_leagues`, `/matches/{slug}/data`, `get_league`; fără id ⇒ `not_probed: no_id`; `health_check` o dată; scrie `available`, `reason` (404, `calibration_gate`, `not_computed`, `admin_scope_only`), `latency`
- [ ] T050 [US3] În `src/routes/probe.js`: buget `--max-calls=700`, cache pe disc în `.bets/tmp/probe-cache/`, oprire la 429 (folosește `limiter` și `ApiError` din `src/dataFetcher.js`), rezultat cu `leagues_tested`, `ok`, `unavailable`, `reasons{}`
- [ ] T051 [US3] Adaugă în `scripts/routeRegistry.js` `--probe --max-calls=700 --out=data/reports/<data>/route-probe.json` (prin `node scripts/withSecrets.js`), care scrie rezultatul și completează `availability` în registru la cerere (`--write`)
- [ ] T052 [US3] Rulează o dată `node scripts/withSecrets.js node scripts/routeRegistry.js --probe --max-calls=700` pe cele 34 de ligi și salvează `data/reports/2026-12-21/route-probe.json` și COPIAZĂ rezultatul în `specs/005-data-led-weighing/data/route-probe-live.json` (comis, ca dovadă pentru SC-005; `data/reports/*/` e ignorat de git); dacă API-ul e căzut, oprește-te și spune (regula „API-ul nu răspunde”)
- [ ] T053 [US3] După probe, setează în `config/route-registry.json` decizia finală (`integrate` cu `consumer: "src/routes/sources.js"` dacă ruta nu are consumator în cod; `get_match_ml_1x2` și `get_match_bot_predictions` își păstrează consumatorul existent (`consumer: src/dataFetcher.js` la ambele; `src/bot/botLogic.js` doar în `notes`); rutele C propuse `integrate` (`get_league`, `get_league_season`, `list_fs_leagues`, `get_fs_referee`) au fetcher, dar niciun consumator, deci primesc `consumer: "src/routes/sources.js"` (wrapper); `proposed` se păstrează după decizia finală; `source_role: null` la `health_check` (rol „—” în contract) — fișier planificat în Phase 8, deci `--check` nu cere ca fișierul să existe la acest commit — sau `ignore`) pe fiecare din cele 19 rute `probe`, cu cifre în `reason` (`availability.ok` din `leagues_tested`) și `source_role` (`lower_only` / `info`); rutele nemăsurate rămân `probe`
- [ ] T054 [P] [US3] Documentează în `specs/005-data-led-weighing/checklists/phase-a-us3.md` rezultatul probei: câte rute răspund pe câte ligi, ce motive de indisponibilitate, deciziile finale (SC-005)
- [ ] T055 [US3] Commit „feat(routes): registrul celor 77 de rute și probe” după `npm test && npm run lint` verzi; push

## Phase 5: User Story 4 - Acoperirea piețelor: ce nu exploatăm (Priority: P2)

**Goal**: matrice de acoperire pe familii de piețe care reproduce M2 (13.597 de rânduri = 70% fără a doua sursă), cu decizia pe familie și câmpurile `/totals` nefolosite.

**Independent Test**: `node scripts/coverage.js --features=specs/005-data-led-weighing/data/run-features-1-26.json --markdown` reproduce M2. Acoperă FR-014..FR-018, SC-006.

- [ ] T056 [US4] Scrie testele ÎNTÂI în `tests/coverageMatrix.test.js`: `coverageMatrix(rows)` pe `specs/005-data-led-weighing/data/run-features-1-26.json` ⇒ 19.406 rânduri, 13.597 (70%) fără a doua sursă, 195 sigur, 36 valoare, candidați 231; familiile din tabelul M2
- [ ] T057 [US4] În `tests/coverageMatrix.test.js`: decizia scrisă pe TOATE cele 5 familii fără a doua sursă (FR-016): goluri pe echipă ⇒ model propriu din λ; reprize ⇒ derivat din λ cu fracția pe repriză; cornere ⇒ `/totals` când trece poarta, altfel informativ (0/14 azi, `calibration_gate` / `not_computed`); cartonașe ⇒ `corner-card-trends` + arbitru; DNB (7 rânduri) ⇒ dutching din 1X2; fiecare cu `proposed_source` sau „neconfirmabilă” și `status: informativ_fara_confirmare`; goluri pe echipă = 0% cu ≥ 2 surse
- [ ] T058 [US4] În `tests/coverageMatrix.test.js`: familia „jucători” apare mereu cu `status: neacoperit` (FR-017), chiar dacă nu are rânduri; DNB (7 rânduri) rămâne în FR-016 dar nu în cele 13.597
- [ ] T059 [P] [US4] Creează `tests/fixtures/totals-sample.json`, `tests/fixtures/corner-card-trends-sample.json` și `tests/fixtures/lab-sample.json`, extrase din `specs/005-data-led-weighing/data/route-probe-2026-12-21.json` și `tests/fixtures/match-bundle.json` (răspunsuri reale pe 1 meci, cu `corners` / `sot` / `handicap` neutilizate)
- [ ] T060 [US4] În `tests/coverageMatrix.test.js`: `unused_fields[]` listează câmpurile care nu intră în nicio piață din TOATE cele trei rute apelate (FR-014): `/totals` (`corners`, `sot`, handicap), `/corner-card-trends` (câmpurile care nu ajung în fișă / piață) și `/lab` (modelele cu `experimental: true` fără consumator în probabilitate); un câmp folosit nu apare
- [ ] T061 [US4] Implementează `src/bot/coverageMatrix.js`: `coverageMatrix(rows, { probe })` ⇒ `CoverageRow[]` (`family`, `distinct_selections`, `rows`, `mean_sources`, `pct_ge2_sources`, `pct_real_odds`, `sigur`, `valoare`, `proposed_source`, `status`) conform `data-model.md`
- [ ] T062 [US4] În `src/bot/coverageMatrix.js` adaugă tabela deciziilor pe familie din R5 (sursă propusă sau „neconfirmabilă”) și `unusedFields({ totals, cornerCardTrends, lab })` pe cele trei rute (FR-014); familia sintetică `jucători` (fără rânduri) cu `status: neacoperit` și `proposed_source: get_team_players / get_team_squad` apare mereu (FR-017); tabela deciziilor acoperă toate cele 5 familii din R5 (decizia e scrisă aici, nu în Phase 8)
- [ ] T063 [US4] Scrie `scripts/coverage.js`: `--features=`, `--probe=`, `--markdown`, `--json`; tabel markdown cu familii, rânduri, surse medii, % ≥ 2 surse, status
- [ ] T064 [US4] Adaugă în `tests/marketSelector.test.js` caz „fișier `config/market-allowlist.json` lipsă / gol”: nicio piață nu e promovată și `UNVALIDATED_MARKET` rămâne `downgrade`; `loadAllowlist` pe cale inexistentă întoarce în continuare lista goală (neschimbat), iar `allowlistStatus` raportează `missing: true`
- [ ] T065 [US4] Adaugă în `src/bot/marketValidation.js` (lângă `loadAllowlist`, linia 60) funcția nouă `allowlistStatus(path = 'config/market-allowlist.json')` ⇒ `{ entries, missing, path }`; `loadAllowlist()` rămâne NESCHIMBATĂ (întoarce lista, cum o folosesc `src/bot/betslips.js:352`, `src/bot/betsCompose.js:17` și `:31`, `scripts/marketSelector.js:64`, `isPromoted` / `marketStatus` și testele existente)
- [ ] T066 [US4] Creează `config/market-allowlist.json` cu conținutul `[]` (tablou gol: `loadAllowlist` acceptă DOAR tablou, un obiect ar fi ignorat în tăcere; nota despre pragul n ≥ 200, CLV > 0, ROI > 0 stă în `allowlistStatus` și în `CLAUDE.md`, nu în fișier) (FR-018, R5)
- [ ] T067 [US4] Commit „feat(coverage): matricea de acoperire și allowlist” după `npm test && npm run lint` verzi; push

## Phase 6: Etichete de ligă pentru tabele (înainte de US2)

Prerechizit de afișare pentru tabelele din US2 (CLAUDE.md „Tabelele prezentate”, SC-008); nu e poveste de utilizator.

- [ ] T068 [P] Actualizează `tests/matchInfo.test.js` (linia 20, care cere azi `Super League` neschimbată): etichete de țară pentru toate cele 34 de ligi și cazul ambiguu
- [ ] T069 Corectează `src/lib/matchInfo.js` `LEAGUE_LABEL`: acoperă toate cele 34 de ligi (azi 19/34); `Super League` e ambiguă Elveția/Grecia ⇒ țara se ia din profilul ligii, nu din numele singur; tabelele de meciuri nu afișează niciodată slug
- [ ] T070 Commit „fix(matchInfo): etichete de țară pe cele 34 de ligi” după `npm test && npm run lint` verzi; push

## Phase 7: User Story 2 - Toate pariurile cântărite și expuse, fără plafon (Priority: P1)

**Goal**: clasa ordonează lista scurtă în loc de `majorBonus`; toate cele 11 pariuri care trec de consiliu apar cu fișă completă și stare de vot; fiecare respingere are motiv cu cifre; pâlnia verifică suma; biletele publicate conțin doar leguri confirmate.

**Independent Test**: `node scripts/dayReport.js --funnel=tests/fixtures/run-26-funnel.json --markdown` arată 11 = 2 + 4 + 0 + 5; `node --test tests/funnel.test.js tests/dayReport.test.js tests/shortlistTier.test.js tests/legCards.test.js tests/council.test.js tests/bets.test.js`. Acoperă FR-004, FR-006..FR-010, FR-021..FR-023, SC-002..SC-004, SC-008. Depinde de Phase 3 (clasa), Phase 5 (`loadAllowlist`) și Phase 6 (etichete de ligă).

- [ ] T071 [US2] Scrie testele ÎNTÂI în `tests/funnel.test.js`: pe `tests/fixtures/run-26-funnel.json` ⇒ `evaluated` 871, `council_passed` 11, `shortlist_main` 5, `shortlist_reserve` 1, `validated` 6, `confirmed` 2, `rejected_at_vote` 4, `failed_validation` 0, `no_blind_vote` 5, `published_slips` 1; invariant 11 = 2 + 4 + 0 + 5
- [ ] T072 [US2] În `tests/funnel.test.js`: caz sintetic cu `failed_validation > 0` ((main + reserve) − decizii > 0) și verifică că invariantul se păstrează; caz sintetic în care suma nu iese ⇒ `funnel()` aruncă eroare explicită (nu trunchiază)
- [ ] T073 [US2] În `tests/funnel.test.js`: `funnelInputFromRun({ rep, list, decisions, slips })` construiește din raportul live forma fixture-ului (`evaluated`, `candidates` ca obiect `{sigur, valoare, fara_cota}` (12 / 2 / 18 pe rularea 26), `council_passed`, `shortlist_main`, `shortlist_reserve`, `excluded`, `decisions`, `slips`) și `funnel()` dă aceleași numere ca pe fixture
- [ ] T074 [US2] Implementează `src/bot/funnel.js`: `funnelInputFromRun(run)` (adaptor din raportul live) și `funnel(fixture)` cu derivările din `data-model.md` (`validated` = nr. `decisions`; `confirmed` / `rejected_at_vote` din `decisions[].verdict` `confirmed` / `dropped`; `failed_validation`; `no_blind_vote`; `published_slips` = `slips.length`) și verificarea invariantului
- [ ] T075 [US2] Scrie testele ÎNTÂI în `tests/shortlistTier.test.js`: `shortlistCouncil(picks, { tiers })` — între candidații la ≤ `tier_window_pp` (10) de cel mai bun ordinea e clasă apoi probabilitate; în afara ferestrei decide probabilitatea; nimeni nu e exclus pe clasă (D intră dacă nu există A–C în fereastră)
- [ ] T076 [US2] În `tests/shortlistTier.test.js`: fără `tiers` ordinea e doar după probabilitate (fără `majorBonus`); fereastra se citește din `config/data-tiers.json` (`tier_window_pp`) și se poate suprascrie prin `opts`
- [ ] T077 [US2] În `tests/shortlistTier.test.js`: ordonarea pe clasă se face ÎNAINTE de `sameSelection` — Chelsea Peste 1.5 (A, 0,80) trece înaintea lui HamKam Over 1.5 (0,85, aceeași linie) și ia linia; SC-003: cuartilele cu `calibrateQuartiles` pe `run-features-1-26.json`, iar `tiers`  calculat din `tests/fixtures/run-features-sample.json` (Chelsea înaintea lui Digenis Sub 4.5 și Safa X2 la diferență de 7 pp)
- [ ] T078 [US2] În `tests/shortlistTier.test.js`: plafoanele pe tip (3 rezultat / 2 Sub / 2 Peste / 1 altele) și „un pick pe meci” rămân neschimbate
- [ ] T079 [US2] Modifică `src/bot/council.js`: scoate `majorBonus` din `SHORTLIST` (linia 275), `MAJOR_LEAGUE_PREFIXES` (linia 277), `isMajorLeague` (linia 301 și exportul din linia 357) și scorul de la linia 313; rescrie docblock-ul de la linia 271 și orice alt text cu „majorBonus”, „+2pp” sau „ligi majore” din `src/bot/council.js`; adaugă `tiers` și `tier_window_pp` în `shortlistCouncil(picks, opts)` (linia 304) cu ordinea din R3
- [ ] T080 [US2] Modifică `scripts/council.js`: adaugă flagul `--detail=<fișier>` pe ramura `--merge` (liniile ~95–127; azi `detail` există doar pe `--dossier`, liniile 41–43) și în `usage` (linia 28); calculează `tiers` cu `tiersForMatches` din `src/bot/dataTier.js` și pasează-l la `shortlistCouncil` (linia 127); fără `--detail` ⇒ fără `tiers`, ordonare doar pe probabilitate
- [ ] T081 [US2] Modifică `src/bot/betsCompose.js` `composeShortlist` (linia 31, apelul `shortlistCouncil(picks)` la linia 53): adaugă `detail` în obiectul de parametri al `composeShortlist` (`tiers` se derivă intern din `detail`); în `scripts/bets.js` comenzile reale `push-shortlist` (linia 233, apelează `composeShortlist` la linia 236) și `slip-options` (liniile 241–248, apel la linia 245) primesc `--detail=` și îl pasează; fără detail ⇒ fără `tiers` (R3)
- [ ] T082 [US2] Adaugă în `tests/bets.test.js` testul pentru `composeShortlist` cu `detail`: pe un candidat set cu Chelsea A și Safa D la 7 pp, `composeShortlist` cu `detail` adăugat în obiectul de parametri pune Chelsea înainte; fără `detail` ordinea e doar pe probabilitate (FR-004)
- [ ] T083 [US2] Modifică `scripts/reviewPanel.js` (liniile 23 și 312): scoate referințele la `isMajorLeague` / `majorBonus` și folosește `tiers`; `grep -rn "isMajorLeague\|MAJOR_LEAGUE_PREFIXES\|majorBonus" src scripts tests` trebuie să iasă gol
- [ ] T084 [US2] Actualizează `tests/pickReasons.test.js` (linia 86): aserțiunea pe `major: true` ⇒ pe clasa de date; actualizează testele din `tests/council.test.js` care folosesc `majorBonus` / `isMajorLeague`
- [ ] T085 [US2] Modifică `src/bot/pickReasons.js`: `major: true` ⇒ clasa de date (`data_tier`) în motive și `sieveReason` („clasa A: 9,5/10, 6 surse” în loc de „ligă majoră”)
- [ ] T086 [US2] Scrie testele ÎNTÂI în `tests/legCards.test.js`: fișa are `data_tier`, `data_missing[]`, `threshold_note` („prag diferit: cotă reală vs fără cotă”) și `vote_state` ∈ {`confirmat`, `respins_la_vot`, `esuat_la_validare`, `fara_vot_orb`} (FR-006, FR-023)
- [ ] T087 [US2] În `tests/legCards.test.js`: `why.retained` — aceeași selecție deja pe listă ⇒ acea linie (Chelsea Peste 1.5 ⇒ HamKam Over 1.5 0,85); „un pick pe meci” ⇒ pariul de pe listă cu același slug (Rio Ave Peste 1.5 ⇒ Rio Ave X2 0,843; Trabzonspor Sub 4.5 ⇒ Trabzonspor 1X 0,80 de pe rezervă); `prob` = șansa din consiliu, nu `final_prob`
- [ ] T088 [US2] În `tests/legCards.test.js`: `excluded[]` se potrivește prin perechea (`slug`, `selection`) (Famalicão are X2 și Under 4.5 cu motive diferite); fără rând potrivit ⇒ `why = { cauză: "necunoscută" }`, fără motiv inventat; plafon pe tip (caz sintetic) ⇒ pariul de același tip cu `prob` minimă
- [ ] T089 [US2] În `tests/legCards.test.js`: FR-023 pe valori — cu cotă reală 1,12 ⇒ pragul 1/cotă 89% și `threshold_note` „prag diferit: cotă reală vs fără cotă”; fără cotă reală ⇒ prag 50% și cota estimată 1/șansă marcată „est.”; fișa afișează AMBELE cifre (șansa finală și pragul)
- [ ] T090 [US2] Modifică `src/bot/legCards.js`: adaugă `data_tier`, `data_missing[]`, `threshold_note`, `vote_state` și `why.retained` conform `data-model.md`, folosind funnel / `decisions` / `excluded` din fixture-ul sau din raportul serverului
- [ ] T091 [US2] În `src/bot/legCards.js`: respingerea la vot ia cifrele din `decisions[]` (`final_prob`, prag 1/cotă din `reason`, `votes_supporting`), nu eticheta liniei; respingerea pe prag de șansă păstrează „75% < 78%”; dezacordul de consiliu păstrează „2/3 < 3/3” (FR-008)
- [ ] T092 [US2] În `src/bot/legCards.js`: la validare picată motivul poartă cifra regulii (surse acoperite față de cele cerute din `REQUIRED_SOURCES`); nota de încredere rămâne descriptivă și nu schimbă șansa (FR-010)
- [ ] T093 [US2] Scrie testele ÎNTÂI în `tests/dayReport.test.js`: secțiunile 0–6 și 10 din `contracts/report-sections.md` apar în ordine (secțiunile 7–9 se testează în Phase 8) și un tabel cu meciuri începe cu `Ora (RO) | Liga | Meci`, cronologic, fără slug-uri (SC-008)
- [ ] T094 [US2] În `tests/dayReport.test.js`: FR-005 — secțiunile 2 și 3 pe `tests/fixtures/run-features-sample.json` arată sursele lipsă cu motiv („indisponibilă: <motiv>” sau „lipsă”): Safa–Qarabag cu „FotMob: lipsă”, un meci cu Turnstile ca „indisponibilă”
- [ ] T095 [US2] În `tests/dayReport.test.js`: FR-023 în raport — fișa afișează șansa finală, cota (reală / „est.”), pragul și nota „prag diferit” (Section 4); FR-007 — secțiunile 4 și 7 nu taie rânduri la un număr fix
- [ ] T096 [US2] În `tests/dayReport.test.js`: SC-004 la vot — cifra din motiv = `final_prob` formatată în % (ex. 90,5%), nu orice „%”; prag 1/cotă prezent; pe cele 4 respingeri din fixture
- [ ] T097 [US2] În `tests/dayReport.test.js`: SC-004 la prag („75% < 78%” pe Athletic Over 1.5 și Famalicão X2), la plafon (șansa pariului și `why.retained.prob`, ex. „80% față de 85%”), la dezacord („2/3 < 3/3” pe Safa), la validare (caz sintetic: surse acoperite vs cerute)
- [ ] T098 [US2] În `tests/dayReport.test.js`: „0 motive fără cifră” pe toate rândurile din `tests/fixtures/run-26-funnel.json` (5 fără vot orb + 4 respinse + 3 pre-consiliu)
- [ ] T099 [US2] În `tests/dayReport.test.js`: tabelele lungi (secțiunile 4 și 7) nu se taie la un număr fix; exportul integral în `data/reports/<data>/` conține toate rândurile (FR-007)
- [ ] T100 [US2] Implementează `src/bot/dayReport.js`: secțiunile 0–6 și 10 din `contracts/report-sections.md` (preluări de loc, pâlnie, profilul ligilor zilei, meciurile pe clase, fișa fiecărui pariu, biletele publicate, buildere/aproape de țintă/duble, limitele serverului 6 + 2 / un rând pe meci / prag 1/cotă); secțiunile 7–9 se adaugă în Phase 8
- [ ] T101 [US2] Scrie `scripts/dayReport.js`: CLI subțire (`--funnel=<fixture>`, `--markdown`, `--out=data/reports/<data>/`); rulează fără rețea pe fixture; NU extinde `scripts/report.js` (leaderboard de acuratețe)
- [ ] T102 [US2] Fă `scripts/bets.js slip-options` să apeleze `src/bot/dayReport.js` pentru `--markdown` (scrie exportul integral în `data/reports/<data>/` și la `slip-options --markdown` (FR-007); păstrează flagurile existente `--report`, `--external`, `--pipeline`, `--detail`); verifică `tests/bets.test.js` verde
- [ ] T103 [US2] Actualizează `tests/council.test.js` (conține testele `slipOptions`): fără plafon de afișare în Tabelul 2, aceeași linie în bilete diferite, un leg în ≤ 3 bilete doar pe tabelele 3–5 (FR-022)
- [ ] T104 [US2] Modifică `src/bot/slipOptions.js`: scoate plafonul de afișare din Tabelul 2 și din fișe; păstrează „un leg în cel mult 3 bilete” DOAR pentru tabelele 3–5 (FR-007); aceeași linie și același meci pot apărea în bilete diferite, într-un bilet meciurile rămân diferite (FR-022)
- [ ] T105 [US2] Scrie testul ÎNTÂI în `tests/bets.test.js` (lângă linia 117): pe `tests/fixtures/run-26-funnel.json`, `composeSlips` nu mai compune biletul 15 (conține Trabzonspor 1X respins la vot, 81% față de pragul 89%); pe rularea 26 rămân 2 confirmate ⇒ nicio compunere de builder de 3 leguri, doar o dublă (FR-021, efect acceptat)
- [ ] T106 [US2] Modifică `src/bot/betsCompose.js` `composeSlips`: publică pe server doar bilete cu toate legurile `confirmat` (`vote_state`); restul se marchează „fără vot orb” și rămân în tabele; adaugă nota de efect în ieșire
- [ ] T107 [US2] Modifică `scripts/bets.js` `compose-slips` să afișeze motivul când un bilet nu se publică (leg respins la vot / fără vot orb) și să scrie biletele nepublicabile în `.bets/tmp/slips-unvoted.json` (nu se trimit serverului)
- [ ] T108 [US2] T-doc: actualizează `CLAUDE.md` secțiunea „Lista scurtă”: `majorBonus +2pp` ⇒ fereastra `tier_window_pp` (10 pp), clasa de date, `shortlistCouncil(picks, { tiers })`, fără `MAJOR_LEAGUE_PREFIXES`; adaugă paragraf nou „Clasa de date” (`src/bot/dataTier.js`, `config/data-tiers.json`, cuartile înghețate)
- [ ] T109 [US2] T-doc: actualizează `AGENTS.md` (linia 361) cu aceeași regulă și `CLAUDE.md` secțiunea „Fișa fiecărui pariu” cu `vote_state`, `why.retained`, `threshold_note`
- [ ] T110 [US2] T-doc: actualizează sursa skill-ului `extensions/bets/commands/speckit.bets.shortlist.md` (comanda `push-shortlist`, linia ~30, primește `--detail=.bets/tmp/detail.json`) (și, la nevoie, `speckit.bets.present.md` / `speckit.bets.slips.md`) și rulează `python3 extensions/bets/build.py --install` ca `.claude/skills/speckit-bets-*` să se regenereze; verifică `git diff --stat .claude/skills` doar pe slice-urile atinse
- [ ] T111 [US2] T-doc: actualizează `.claude/skills/bets/SKILL.md` doar cu trimiteri la regulile din cod (constituția III: regulile nu se mută în prompt)
- [ ] T112 [US2] Rulează `quickstart.md` pasul 5: `node scripts/dayReport.js --funnel=tests/fixtures/run-26-funnel.json --markdown` ⇒ pâlnie 11 = 2 + 4 + 0 + 5 și fiecare respingere cu cifră; notează rezultatul în `specs/005-data-led-weighing/checklists/phase-b.md`
- [ ] T113 [US2] Rulează `node --test tests/shortlistTier.test.js tests/legCards.test.js tests/funnel.test.js tests/dayReport.test.js tests/council.test.js tests/bets.test.js tests/pickReasons.test.js tests/marketSelector.test.js` și apoi `npm test && npm run lint` complet; zero eșecuri
- [ ] T114 [US2] Commit „feat(council): clasa ordonează lista scurtă, fișe cu stare de vot, pâlnie” după `npm test && npm run lint` verzi; push; actualizează descrierea PR #31

## Phase 8: User Story 5 - Toate combinațiile, nu doar triplele pe meciuri diferite (Priority: P3)

**Goal**: combinații pe același meci (probabilitate din matrice, notă de corelație) și bilete de 2–5 leguri pe meciuri diferite (produs), în tabele cu marcajul „fără vot orb”; sursele noi integrate doar ca `lower_only` / `info`.

**Independent Test**: `node --test tests/combos.test.js tests/routesSources.test.js`; pe o matrice cunoscută `P(1X ∧ Peste 1.5)` = suma celulelor ≠ produsul marginalelor (SC-007). Depinde de Phase 4 (deciziile din registru) și Phase 7 (`slipOptions`, `dayReport`).

- [ ] T115 [US5] Scrie testele ÎNTÂI în `tests/combos.test.js`: pe o matrice de scoruri cunoscută (valori analitice), `P(1X ∧ Peste 1.5)` = suma celulelor, diferă de produsul marginalelor cu valoarea calculată de mână, `correlation_note = joint − product` (SC-007)
- [ ] T116 [US5] În `tests/combos.test.js`: combinații pe același meci — 1 + BTTS, dublă șansă + goluri, rezultat + goluri; `prob_method: matrix`; nicio combinație contradictorie (ex. 1 + 2) nu apare
- [ ] T117 [US5] În `tests/combos.test.js`: bilete pe meciuri diferite de 2, 3, 4, 5 leguri cu `prob_method: product`, cotă reală sau estimată („est.”), `vote_state` al biletului = toate legurile confirmate ⇒ publicabil, altfel „fără vot orb”
- [ ] T118 [US5] În `tests/combos.test.js`: un bilet de 4 leguri din intervalul cotei apare în tabelul lui cu șansa = produsul; o combinație cu un leg din clasa D se așază sub cele din A/B la șansă comparabilă (`min_tier`)
- [ ] T119 [US5] În `tests/combos.test.js`: aceeași linie / același meci în bilete diferite (FR-022); într-un bilet meciurile sunt diferite, cu excepția combinațiilor declarate `same_match`
- [ ] T120 [US5] În `tests/combos.test.js`: rotația (constituția V) — un leg de rezultat (1 / X2 / 1X / AH / DNB) pe echipa cu rotație `heavy` sau ≥ 5 schimbări scoate toată combinația; piețele de goluri pe același meci nu sunt atinse de rotație (`lineupRisk` cere decizie separată)
- [ ] T121 [US5] Implementează `src/bot/combos.js`: `matrixCombos(matrix, picks)` (funcție NOUĂ, wrapper peste `jointProb` din `src/bot/sameMatch.js`; NU redefini `sameMatchCombos(mats, opts)`, care există deja la linia 35 și rămâne neschimbată) (reutilizează `jointProb` din `src/bot/sameMatch.js`) și `multiCombos(legs, { minLegs: 2, maxLegs: 5, targetOdds })` ⇒ `Combo[]` conform `data-model.md` (`kind`, `prob`, `prob_method`, `correlation_note`, `odds`, `vote_state`, `min_tier`)
- [ ] T122 [P] [US5] Scrie ÎNTÂI în `tests/council.test.js` (testele `slipOptions`): tabelele de combinații randate conțin mențiunea „șansă din produs” pe bilete cu meciuri diferite și „din matrice” + nota de corelație pe combinații pe același meci (FR-020), marcajul „fără vot orb” și „est.” pe cota estimată, fără plafon de afișare (FR-019)
- [ ] T123 [US5] Modifică `src/bot/slipOptions.js`: adaugă tabelele de combinații (același meci; 4+ leguri) marcate „fără vot orb”, cu cota estimată notată „est.”; nu se trimit serverului
- [ ] T124 [P] [US5] Extinde `tests/dayReport.test.js`: ordinea completă a secțiunilor 0–10 din `contracts/report-sections.md`; secțiunile 7, 8, 9 apar; ruta nouă „neclasificată” e semnalată (FR-013); matricea din secțiunea 8 reproduce M2 pe fixture
- [ ] T125 [US5] Adaugă secțiunea 7 „Combinații” în `src/bot/dayReport.js` (probabilitate din matrice, notă de corelație) și secțiunea 8 „Acoperirea piețelor” (inclusiv mesajul de lipsă a `config/market-allowlist.json`, FR-018, din `allowlistStatus`) (din `coverageMatrix.js`, „informativ, fără confirmare”, lipsa lui `config/market-allowlist.json`) și secțiunea 9 „Rute” (din registru, folosite / neintegrate / indisponibile pe ligile zilei, rută neclasificată semnalată)
- [ ] T126 [US5] Scrie `tests/routesSources.test.js`: fiecare client NOU din `src/routes/sources.js` (nume de export prin convenția camelCase) prin `makeSources({ request: simulat, orNull })` — calea corectă, `orNull` pe 404, forma normalizată; pentru cele 4 re-exporturi C un test de identitate (`sources.getLeague === dataFetcher.getLeague`, la fel pentru celelalte 3), fără apel de rețea (constituția II)
- [ ] T127 [US5] Scrie `src/routes/sources.js`: clienți pentru rutele cu decizia finală `integrate` din registru (un client NOU pentru FIECARE rută cu decizia finală `integrate` care nu are deja fetcher în `src/dataFetcher.js` (cele cu fetcher existent nu se dublează) ; ținta: clienți noi pentru rutele D propuse `integrate`: `get_match_batch_simulations`, `get_match_ai_analyses`, `get_team_standings`, `get_team_squad`, `get_team_players`, `list_team_matches`, `search_news`, `get_lab_backtest`, `list_lab_backtests`, `health_check`; plus re-exporturile `export { getLeague, getLeagueSeason, listFsLeagues, getFsReferee } from '../dataFetcher.js'` (rutele C propuse `integrate`; fetcherele există deja în `dataFetcher.js` și în `FOOTYSTATS_ROUTES`, nu se duplică; consumatorul lor devine `src/routes/sources.js`, care le apelează din flux, vezi task-ul de conectare). Convenția numelui de export se aplică DOAR clienților noi din `sources.js` (aceeași în `--check` și în teste): camelCase din numele uneltei (`get_match_batch_simulations` ⇒ `getMatchBatchSimulations`, `health_check` ⇒ `healthCheck`); pentru rutele cu fetcher existent (`get_match_bot_predictions` ⇒ `getBotPredictions`, `get_match_ml_1x2` ⇒ `getMl1x2`) `--check` folosește un tabel explicit unealtă ⇒ fetcher în `src/lib/routeRegistry.js`; exportă `makeSources({ request, orNull })` (injecție de dependențe, ca testele să nu aibă nevoie de `mock.module`, inexistent pe Node 20) și exporturile numite legate la valorile implicite `request`, `orNull`, `limiter`, `ApiError` din `src/dataFetcher.js`; fără bibliotecă HTTP nouă
- [ ] T128 [US5] Adaugă în `tests/marketSelector.test.js` și `tests/legCards.test.js`: o sursă `lower_only` coboară probabilitatea fără să deblocheze „≥ 2 surse”; una `info` nu schimbă nimic
- [ ] T129 [US5] Conectează FIECARE rută `integrate` la un loc de apel real, listat în `config/route-registry.json` la `notes`: rutele cu `source_role` `lower_only`/`info` din `src/bot/matchDetail.js` (fișa) și `src/bot/legCards.js` (afișare); `get_team_standings`, `get_team_squad`, `get_team_players`, `list_team_matches`, `search_news` în `matchDetail`; `get_match_batch_simulations`, `get_match_ai_analyses` în `legCards`; `get_lab_backtest`, `list_lab_backtests`, `health_check` în `src/bot/dayReport.js` (secțiunea 9); `get_league`, `get_league_season`, `list_fs_leagues`, `get_fs_referee` în `matchDetail`. Test în `tests/routesSources.test.js` cu client injectat: fiecare rută `integrate` este apelată cel puțin o dată din locul declarat. Conectează sursele noi la fișă ca `lower_only` (doar coboară probabilitatea) sau `info` (doar afișare), conform `source_role` din registru (`null` la `health_check` = nu se conectează la fișă); ele NU numără la „≥ 2 surse” (R9); adaugă `source_role` pe fișa pariului în `src/bot/legCards.js`
- [ ] T130 [US5] Actualizează `contracts/route-registry.md` (doar descrierea; `config/route-registry.json` rămâne neschimbat, decizia finală e scrisă în Phase 4); scoate excepția de existență pentru `src/routes/sources.js` (testul cere acum fișierul pe disc); adaugă aserțiunea în `tests/routeRegistry.test.js`, în `scripts/routeRegistry.js --check` și tabelul explicit unealtă ⇒ fetcher în `src/lib/routeRegistry.js` (`FETCHER_TABLE` NU se extinde: rutele C `getLeague`, `getLeagueSeason`, `listFsLeagues`, `getFsReferee` rămân acoperite din `FOOTYSTATS_ROUTES`, iar `--check` verifică separat că `sources.js` le re-exportă sub același nume din `dataFetcher.js`) că FIECARE rută `integrate` are un client exportat din `src/routes/sources.js` sau, dacă are deja unul, din `src/dataFetcher.js`; `node scripts/routeRegistry.js --check` iese 0
- [ ] T131 [US5] Implementează decizia deja scrisă în `src/bot/coverageMatrix.js` (Phase 5): pentru goluri pe echipă și reprize adaugă modelul propriu din λ (Poisson pe echipă din matricea DC) ca sursă `lower_only` în `src/bot/marketSelector.js`, cu test pe valori analitice în `tests/marketSelector.test.js`; cornerele, cartonașele și DNB rămân „informativ, fără confirmare” (nevalidate, fără walk-forward)
- [ ] T132 [US5] Rulează `node --test tests/combos.test.js tests/routesSources.test.js tests/dayReport.test.js tests/routeRegistry.test.js` și `npm test && npm run lint`; zero eșecuri; notează în `specs/005-data-led-weighing/checklists/phase-c.md` (SC-007)
- [ ] T133 [US5] Commit „feat(combos): combinații și surse noi lower_only” după `npm test && npm run lint` verzi; push

## Phase 9: Faza D - anexa de contract pentru server

Fără cod pe server (în afara depozitului). Constituția: contractul `/bets` are prioritate.

- [ ] T134 Verifică `specs/005-data-led-weighing/contracts/server-extension.md` (P1–P4) față de rezultatele măsurate la final (pâlnia pe rularea 26, voturile) și actualizează cifrele dacă s-au schimbat
- [ ] T135 Adaugă în `specs/001-bets-pipeline/contracts/contract.md` o secțiune „Anexă propusă (spec 005)” care trimite la `server-extension.md`, FĂRĂ a schimba regulile actuale; marchează clar „propunere, nu implementare”
- [ ] T136 Deschide în PR-ul #31 un comentariu doar cu lista P1–P4 și cere decizia utilizatorului înainte de orice modificare pe server (nu se atinge DosarJust, SEAP, pretbox, PredictCamp)

## Phase 10: Polish & cross-cutting

Închidere: documentație, verificare completă, review.

- [ ] T137 Actualizează `CLAUDE.md` cu paragrafe scurte pentru: registrul de rute (`config/route-registry.json`, `scripts/routeRegistry.js --check`), matricea de acoperire (`scripts/coverage.js`), raportul zilei (`scripts/dayReport.js`), combinații (`src/bot/combos.js`) și `scripts/runFeatures.js`
- [ ] T138 Adaugă comenzile noi în secțiunea „Comenzi” din `CLAUDE.md`: `node scripts/dataTiers.js …`, `node scripts/routeRegistry.js --check`, `node scripts/coverage.js …`, `node scripts/dayReport.js --funnel=… --markdown`
- [ ] T139 Verifică `grep -rniE "isMajorLeague|MAJOR_LEAGUE_PREFIXES|majorBonus|\+2 ?pp|ligile cu date complete" src scripts tests .claude/skills extensions CLAUDE.md AGENTS.md` ⇒ gol; verifică că nu mai există referiri la o listă de ligi majore scrisă de mână
- [ ] T140 Rulează `quickstart.md` pașii 1–6 în ordine și bifează fiecare în `specs/005-data-led-weighing/checklists/final.md`; pașii care cer date live (probe, `slip-options` cu rulare activă) se marchează „live”, cei offline se rulează
- [ ] T141 Verifică constituția (principii I–VI) pe diff: probabilitatea decide, cota informează; `npm test` verde; regulile în cod, nu în prompt; rotația scoate rezultatul; fără secrete în repo; nimic pe DosarJust, SEAP, pretbox, PredictCamp
- [ ] T142 Actualizează `specs/005-data-led-weighing/checklists/requirements.md`: bifează punctele rezolvate de implementare (FR-017, FR-018, FR-022, FR-023 au acum teste)
- [ ] T143 Rulează `npm test && npm run lint` complet, apoi commit `feat(weighing): …` cu atribuirea cerută, push pe `claude/jolly-einstein-db6404`, actualizează descrierea PR #31 (draft)

---

## Exemple de execuție în paralel

- După Phase 2: US1 (`src/bot/dataTier.js`, `scripts/dataTiers.js`), US3 (`src/lib/routeRegistry.js`, `src/routes/probe.js`) și US4 (`src/bot/coverageMatrix.js`, `scripts/coverage.js`) ating fișiere diferite și pot merge în paralel.
- Task-urile de test din fișiere diferite se scriu în paralel; cele care ating același fișier rulează secvențial (de aceea nu au `[P]`).
- Subagenții pornesc unul câte unul și niciunul cât rulează o suită de teste (regula din `/speckit-bets-run`).

## Acoperirea cerințelor (generată din text; `LIPSĂ` = de reparat)

| Cerință | Task-uri |
|---|---|
| FR-001..FR-003, SC-001 (test + impl) | T016, T017, T018, T019, T020, T021, T022, T023, T024, T031, T033, T025, T026, T027, T028, T029 |
| FR-005 (test + impl) | T094, T017, T100 |
| FR-006, FR-010 (test + impl) | T086, T087, T088, T089, T113, T128, T090, T091, T092 |
| FR-007 (test + impl) | T095, T099, T102, T104 |
| FR-008, SC-004 (test + impl) | T096, T097, T091, T087, T090, T109 |
| FR-009, SC-002 (test + impl) | T071, T072, T073, T113, T074 |
| FR-011, FR-012, SC-005 (test + impl) | T041, T042, T043, T044, T045, T130, T132, T048, T046, T127, T049, T047, T037, T038, T039, T040, T053, T129, T137 |
| FR-013 (test + impl) | T047, T124, T125 |
| FR-014 (test + impl) | T060, T062 |
| FR-015, FR-016, FR-017, SC-006 (test + impl) | T056, T057, T058, T060, T061, T062, T063 |
| FR-018 (test + impl) | T064, T065, T066, T125 |
| FR-019, FR-020, SC-007 (test + impl) | T115, T116, T117, T118, T119, T120, T132, T121, T122, T123 |
| FR-021 (test + impl) | T105, T106, T107 |
| FR-022 (test + impl) | T103, T104, T119, T142 |
| FR-023 (test + impl) | T086, T089, T095, T142, T090 |
| FR-024 (constituția III) | T108, T109, T110, T111 |
| FR-004, SC-003 (test + impl) | T075, T076, T077, T078, T113, T079, T080, T081 |
| SC-008 (test + impl) | T093, T100, T101 |
