# Registrul rutelor API: toate, cu decizie

Baza: `https://predictcamp.ro/api/public/v1`. Sursa listei: cele 47 de unelte de date PredictCamp (MCP) și `specs/001-bets-pipeline/contracts/contract.md`
(30 de rute `/bets`). Grupul și consumatorul sunt măsurate din cod (`grep` pe `src/`, `scripts/`) la 21 dec 2026.
`decision`: **keep** = rămâne cum e; **integrate** = devine sursă/consumator nou; **probe** = se măsoară pe 34 de ligi înainte să se decidă; **ignore** = nu schimbă nicio decizie (motiv scris).
`role`: cum intră în probabilitate (`independent`, `lower_only`, `info`).

## A. Rute de date apelate din cod în flux (17)

| Unealtă | Cale | Consumatori (în JSON: primul = `consumer`, restul în `notes`) | Decizie | Notă |
|---|---|---|---|---|
| `list_matches` | `GET /matches` | `src/bot/betslips.js` (prin `getUpcomingMatchesWithMeta`), `src/cli.js:70` și `src/index.js:61` (prin `getUpcomingMatches`), `scripts/bets.js:196`; scripturi de cercetare: `backtest.js:86`, `optimizeWeights.js:37`, `validateGranular.js:26`, `validatePersonalities.js:29`, `validateTiers.js:34`, `hypotheses.js:43`, `experiments.js:42` | keep | limit 50 / 500 admin |
| `get_match` | `GET /matches/{slug}` | `scripts/subq.js:105`, `scripts/council.js:121`, `scripts/settle.js:30`, `scripts/backtest.js:152` (și `fetchMatchBundle` ca rezervă, din `src/bot/betslips.js:143`, `src/index.js:19,40`); `extractOdds` doar citește răspunsul | keep | `market_odds` doar cheie admin |
| `get_match_bot_predictions` | `GET /matches/{slug}/bots` | `src/dataFetcher.js` (`fetchMatchBundle`, `DEFAULT_INCLUDE`), apelat din `src/bot/betslips.js:143`, `src/index.js:19,40`; direct și din `scripts/council.js:71-72` | integrate (afișare; `source_role`: info) | boții derivă din aceleași modele: nu sunt independenți (R9); apar pe fișă, nu în probabilitate |
| `get_match_ml_1x2` | `GET /matches/{slug}/ml-1x2` | `src/dataFetcher.js` (`fetchMatchBundle`) din `src/bot/betslips.js:143`, `src/index.js:19,40`; `scripts/council.js:71-72`; intră deja în probabilitate prin `src/bot/botLogic.js` (`mlSource`) | probe (propus: integrate) | a răspuns 12/14 în probă, inclusiv în afara celor 5 ligi (CLAUDE.md: 404 în rest); se măsoară pe 34 de ligi dacă poate număra ca sursă independentă pe 1X2 în matrice; fără client nou |
| `get_match_models` | `GET /matches/{slug}/models` | `scripts/matchDetail.js:183`; `src/dataFetcher.js` (`fetchMatchBundle`) din `src/bot/betslips.js:143`, `src/index.js:19,40` | keep | doar înainte de start |
| `get_match_context` | `GET /matches/{slug}/context` | `scripts/matchDetail.js:183`; `src/dataFetcher.js` (`fetchMatchBundle`) din `src/bot/betslips.js:143`, `src/index.js:19,40` | keep | H2H, formă |
| `get_match_granular_stats` | `GET /matches/{slug}/granular-stats` | `scripts/matchDetail.js:183`, `src/bot/betslips.js:136,148` (`src/bot/granularSheet.js` doar parsează răspunsul) | keep | sursa granularului; clasa A depinde de ea |
| `get_match_corner_card_trends` | `GET /matches/{slug}/corner-card-trends` | `scripts/matchDetail.js:184`; `src/dataFetcher.js` (`fetchMatchBundle`, `DEFAULT_INCLUDE`) din `src/bot/betslips.js:143`, `src/index.js:19,40` | keep | `eligible: true` 14/14 în proba din 21 dec; `false` posibil pe alte ligi (CLAUDE.md) |
| `get_match_totals` | `GET /matches/{slug}/totals` | `scripts/matchDetail.js:184` | keep | extins în raport: corners / sot / handicap citite și raportate chiar când `calibration_gate` (R5, FR-014) |
| `get_team` | `GET /teams/{slug}` | `src/bot/teamData.js:10` (wrapper cu funcții injectate; apelat din `scripts/bets.js:208`, `scripts/subq.js:57`), `scripts/council.js:57` | keep | |
| `get_team_trends` | `GET /teams/{slug}/trends` | `src/bot/teamData.js:12` (din `scripts/bets.js:208`, `scripts/subq.js:57`), `scripts/council.js:59` | keep | |
| `get_team_stats` | `GET /teams/{slug}/stats` | `src/bot/teamData.js:12` (din `scripts/bets.js:208`, `scripts/subq.js:57`), `scripts/footystats.js:37`, `src/bot/footystatsCollect.js:27`, `scripts/council.js:59` | keep | `period=last10` (teamData) și `last5` (footystats) |
| `list_lab_models` | `GET /lab/models` | `scripts/matchDetail.js` (import la linia 36) | keep | |
| `get_lab_model_evaluation` | `GET /lab/models/{id}/evaluation` | `scripts/matchDetail.js` (import la linia 36) | keep | |
| `get_match_lab` | `GET /matches/{slug}/lab` | `scripts/matchDetail.js` (import la linia 36) | keep | |
| `get_match_data` | `GET /matches/{slug}/data` | `src/bot/footystatsCollect.js:23`, `scripts/footystats.js:41` | keep | `admin_scope_only` fără scope |
| `get_match_odds` | `GET /matches/{slug}/odds` | `src/bot/footystatsCollect.js:38` | keep | cote pe case |

> Numerotarea secțiunilor A, C, D, E păstrează literele din prima versiune a registrului (B, „doar dosarul vechi”, a dispărut când `get_match_bot_predictions` și `get_match_ml_1x2` s-au dovedit apelate prin `fetchMatchBundle`).

## C. Funcție în client, fără nicio apelare din cod (14)

| Unealtă | Cale | Decizie | Rol | Motiv / ce se măsoară |
|---|---|---|---|---|
| `get_match_stats` | `GET /matches/{slug}/stats` | keep | info | `getMatchStats` (`dataFetcher.js:221`) nu e apelată din `src/` sau `scripts/`; agentul o citește prin MCP la reglare (constituția IV). Rămâne sursa oficială; se adaugă consumator în cod doar dacă `settle` o cere |
| `list_bots` | `GET /bots` | ignore | — | catalog; nu schimbă nicio probabilitate |
| `get_lab_model` | `GET /lab/models/{id}` | ignore | — | hiperparametri; `evaluation` ajunge pentru afirmația „mai bun decât piața” |
| `get_team_data` | `GET /teams/{slug}/data` | probe (propus: ignore) | lower_only | date FootyStats pe echipă; util când meciul n-are `/matches/{slug}/data` |
| `get_league` | `GET /leagues/{id}` | probe (propus: integrate) | info | acoperirea ligii (profil de ligă, FR-001) |
| `get_league_season` | `GET /leagues/{id}/seasons/{fsSeasonId}` | probe (propus: integrate) | info | tabelă sezon pentru Q5 de context când granularul n-are `table` |
| `get_fs_match` | `GET /fs/matches/{id}` | ignore | — | dublează `/matches/{slug}/data`; fără cheie internă de meci |
| `get_fs_team` | `GET /fs/teams/{id}` | ignore | — | dublează `/teams/{slug}/data` |
| `get_fs_season` | `GET /fs/seasons/{id}` | probe (propus: ignore) | info | medii pe sezon pentru ligile fără granular PC |
| `get_fs_player` | `GET /fs/players/{id}` | probe (propus: ignore) | info | singura cale spre piețe pe jucători (neacoperite azi) |
| `get_fs_referee` | `GET /fs/referees/{id}` | probe (propus: integrate) | info | arbitru → cartonașe (familie cu 2.305 rânduri fără a doua sursă); selectorul nu are piață de cartonașe, deci apare doar ca `caution` pe fișa pariului, nu coboară nicio probabilitate |
| `get_fs_manager` | `GET /fs/managers/{id}` | ignore | — | nicio piață nu depinde de antrenor |
| `list_fs_leagues` | `GET /fs/leagues` | probe (propus: integrate) | info | tabela de corespondență ligă → id FS pentru profil (înlocuiește `LAB_LEAGUE_NAMES` manual unde se poate) |
| `list_fs_countries` | `GET /fs/countries` | ignore | — | doar etichete de țară; `leagueLabel` le are deja |

## D. Fără funcție în client (16)

| Unealtă | Cale | Decizie | Rol | Motiv / ce se măsoară |
|---|---|---|---|---|
| `get_lab_calibration` | `GET /lab/calibration/{id}` *(din CLAUDE.md, tabelul Lab)* | ignore | — | lab rămâne informativ, `evaluation` ajunge |
| `get_lab_backtest` | `GET /lab/backtests/{leagueId}/result` *(din CLAUDE.md, tabelul Lab)* | probe (propus: integrate) | info | poate valida o piață pe ligă (alimentează `market-allowlist`, doar citire) |
| `list_lab_backtests` | `GET /lab/backtests` *(din CLAUDE.md, tabelul Lab)* | probe (propus: integrate) | info | idem |
| `get_match_ai_analyses` | `GET /matches/{slug}/ai-analyses` *(presupusă)* | probe (propus: integrate) | info | text + scor propus; apare pe fișă, fără probabilitate |
| `get_match_batch_simulations` | `GET /matches/{slug}/batch-simulations` *(presupusă)* | probe (propus: integrate) | lower_only | piețe: goluri, BTTS, 1X2; consens din 10 rulări (`avg_btts_pct`, `avg_over25_pct`); aceleași modele ⇒ nu numără ca sursă independentă |
| `explain_bot_prediction` | `GET /bots/{id}/explain` *(presupusă)* | ignore | — | explicația unui bot; nu intră în decizie |
| `simulate_match` | `POST /simulate` *(presupusă)* | ignore | — | scenariu „ce-ar fi”, asincron; nu e dată despre meciul real |
| `get_job_status` | `GET /jobs/{id}` *(presupusă)* | ignore | — | doar pentru `simulate_match` |
| `get_match_of_the_day` | `GET /match-of-the-day` *(presupusă)* | ignore | — | alegere editorială, nu dată |
| `get_post_match_report` | `GET /matches/{slug}/post-match-report` *(presupusă)* | probe (propus: ignore) | info | verificare încrucișată la reglare (rezultatul oficial rămâne `/stats`, constituția IV) |
| `get_team_players` | `GET /teams/{slug}/players` *(presupusă)* | integrate (client; necolectat din 21 dec 2026) | info | absențe/lot când FotMob lipsește (Azerbaidjan 0%, Cipru 33%) |
| `get_team_squad` | `GET /teams/{slug}/squad` *(presupusă)* | probe (propus: integrate) | info | idem; baza pentru piețe pe jucători |
| `get_team_standings` | `GET /leagues/{id}/standings` *(presupusă)* | probe (propus: integrate) | info | Q5 din contextul obligatoriu; azi se ia de mână |
| `list_team_matches` | `GET /teams/{slug}/matches` *(presupusă)* | probe (propus: integrate) | info | zile de pauză / meciul următor când `/teams/{slug}` dă 404 |
| `search_news` | `GET /news/search` *(presupusă)* | probe (propus: integrate) | info | candidații pentru pasul `news`; sursa rămâne deschisă de agent (`source_url`) |
| `health_check` | `GET /health` *(presupusă)* | probe (propus: integrate) | — | pasul 0: API căzut ⇒ oprire (regula „API-ul nu răspunde: te oprești”) |

> Căile marcate *(presupusă)* (grupul D) nu au dovadă în repo (singurul OpenAPI e cel din spec 004, doar FS). Se confirmă la prima rulare a lui `scripts/routeRegistry.js --probe`
> și se corectează în `config/route-registry.json` (`path_verified`). Numele uneltei e cheia stabilă; testul nu compară căile neverificate; căile din tabelul Lab al CLAUDE.md sunt documentate, dar fără client.

## E. Rutele serverului `/bets` (30)

Bază `/api/public/v1/bets`; consumator: `src/lib/betsApi.js` prin `scripts/bets.js`. Toate: `keep` (contractul 1.0.x are prioritate).

| # | Rută | Rol în flux |
|---|---|---|
| 1 | `POST /runs` | deschide rularea |
| 2 | `GET /runs?date=` | rulările unei zile; în contract, **fără metodă în `betsApi.js`** și neapelată din `src/` sau `scripts/` (29 de metode pentru 30 de rute) |
| 3 | `GET /runs/{id}` | stare pe pas |
| 4 | `POST /runs/{id}/abandon` | abandon (doar la cererea utilizatorului) |
| 5 | `GET /runs/{id}/next` | sarcinile în ordine |
| 6 | `GET /runs/{id}/history?match=` | istoric pe meci (sursa cifrelor din spec) |
| 7 | `GET /runs/{id}/report` | raportul serverului |
| 8 | `POST /runs/{id}/docs` | spec/plan/taskuri |
| 9 | `GET /runs/{id}/docs` | citire documente |
| 10 | `POST /runs/{id}/docs-review` | review r1 |
| 11 | `POST /runs/{id}/seats` | locuri c/v/a/r |
| 12 | `POST /runs/{id}/matches/{slug}/steps/{step}` | pașii pe meci |
| 13 | `POST /runs/{id}/matches/{slug}/markets` | matricea |
| 14 | `POST /runs/{id}/council/{round}` | consiliu |
| 15 | `GET /runs/{id}/council?round=` | poziții (sigilat) |
| 16 | `GET /runs/{id}/dossier` | dosare pe rol |
| 17 | `POST /runs/{id}/shortlist` | lista scurtă (6 + 2) |
| 18 | `POST /runs/{id}/matches/{slug}/validations` | validatori |
| 19 | `POST /runs/{id}/matches/{slug}/resolutions` | rezolvări |
| 20 | `POST /runs/{id}/matches/{slug}/votes` | vot orb |
| 21 | `POST /runs/{id}/decide` | decizia |
| 22 | `POST /runs/{id}/slips` | bilete |
| 23 | `POST /slips/{id}/placed` | bilet pus |
| 24 | `POST /runs/{id}/alerts` | alerte start − 55 |
| 25 | `GET /alerts/due` | scadente |
| 26 | `POST /alerts/{id}/claim` | lease |
| 27 | `POST /alerts/{id}/checks` | reverificare |
| 28 | `POST /alerts/{id}/checks/{n}/email` | email trimis |
| 29 | `POST /slips/{id}/legs/{n}/result` | rezultat pe leg |
| 30 | `POST /runs/{id}/close` | închidere |

Rutele 17, 18–20 sunt cele afectate de limita din [server-extension.md](server-extension.md).

## Reguli de verificare (test `routeRegistry.test.js`)

1. Cele 47 de unelte din lista API au exact o intrare (A–D); numărul pe grupuri: 17 + 14 + 16.
2. Cele 30 de rute `/bets` din `contract.md` au intrare (E); o rută nouă din contract fără intrare pică testul.
3. `integrate` cere `consumer` string nenul (fișierul trebuie să existe pe disc, fără excepții: `src/routes/sources.js` există din Faza 8); numele exportului clientului nou din `sources.js` = camelCase din numele uneltei; pentru fetcherele existente (ex. `get_match_bot_predictions` ⇒ `getBotPredictions`, `get_match_ml_1x2` ⇒ `getMl1x2`) se folosește un tabel explicit unealtă ⇒ fetcher (`FETCHER_TABLE`, fără rutele din `FOOTYSTATS_ROUTES`); cele 4 rute C (`getLeague`, `getLeagueSeason`, `listFsLeagues`, `getFsReferee`) sunt acoperite din `FOOTYSTATS_ROUTES`, iar `sources.js` doar le re-exportă sub același nume din `dataFetcher.js`; `probe` cere `proposed` și trece în `integrate` / `ignore` doar cu `availability` completată; rutele fără client au `consumer: null` până când decizia finală (T053) le setează; consumatorul declarat e `src/routes/sources.js`, iar fișierul există (Faza 8, T129); `--check` cere un client exportat pentru fiecare rută `integrate` fără fetcher și cele 4 re-exporturi C.
4. `ignore` cere un motiv non-gol.
5. Nicio rută `lower_only` nu numără la „≥ 2 surse” (R9).
