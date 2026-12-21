# Checklist faza A / US3: registrul rutelor (SC-005)

Măsurat la 21 dec 2026 cu `node scripts/withSecrets.js node scripts/routeRegistry.js --probe --max-calls=700`
(rezultatul comis: `specs/005-data-led-weighing/data/route-probe-live.json`; 258 de cereri de probă + 34 de pregătire). Fereastra de
meciuri (21 zile înainte) a avut **18 ligi** cu meciuri, nu 34 (pauza de sărbători): abatere de la T054, cifrele sunt pe cele 18; ruta
post-meci a fost probată pe 42 de ligi cu meciuri terminate în ultimele 14 zile. `get_fs_player` n-are id în nicio probă
(`not_probed: no_id`), deci nu e „indisponibilă”.

| Rută | Ligi ok / testate | Motive de indisponibilitate | Decizie finală |
|---|---|---|---|
| get_match_ml_1x2 | 14/18 | not_found ×3, not_validated_for_competition ×1 | integrate (lower_only), consumator existent |
| get_team_data | 17/17 | — | ignore (dublează `/data`) |
| get_league / get_league_season | 17/17 | — | integrate (info) |
| get_fs_season | 17/17 | — | ignore |
| get_fs_player | 0/0 (18 fără id) | no_id | probe (nemăsurat) |
| get_fs_referee | 5/5 (13 fără id) | no_id | integrate (info) |
| list_fs_leagues | 1/1 | — | integrate (info) |
| get_lab_backtest / list_lab_backtests | 0/17, 0/1 | validation_pending | ignore (se revizuiește când Lab validează) |
| get_match_ai_analyses | 7/18 | not_found ×11 | integrate (info) |
| get_match_batch_simulations | 18/18 | — | integrate (lower_only) |
| get_post_match_report | 0/42 | http_500 (și pe meciuri terminate) | ignore (de raportat serverului) |
| get_team_players / get_team_squad | 17/17 | — | integrate (info) |
| get_team_standings (`/teams/{slug}/standings`) | 17/17 | — | integrate (info) |
| list_team_matches (`?status=upcoming`) | 17/17 | — | integrate (info) |
| search_news (`?q=`) | 0/1 | http_500 cu `q` valid | ignore (revizuiește dacă serverul o repară) |
| health_check | 1/1 | — | integrate (pasul 0) |

Rezultat: din 19 rute `probe` (15 propuse `integrate`, 4 `ignore`) ies 12 `integrate`, 6 `ignore`, 1 `probe`.
Prima probă (11 ligi) a dat `BAD_REQUEST` / `http_500` la `list_team_matches` și `get_team_standings` din cauza parametrilor și
a căii presupuse; corectate (query obligatoriu, `/teams/{slug}/standings`) și reluate înainte de decizie.

- [X] 77 de intrări, 17 / 14 / 16 / 30 pe grupuri (`tests/routeRegistry.test.js`)
- [X] `scripts/routeRegistry.js --check` iese 0; iese 1 fără o intrare (testat)
- [X] Fiecare rută are consumator, decizie și disponibilitate unde s-a putut măsura; `availability` din registru = proba comisă (test)
