# Checklist faza A / US3: registrul rutelor (SC-005)

Măsurat la 21 dec 2026 cu `node scripts/withSecrets.js node scripts/routeRegistry.js --probe --max-calls=700`
(rezultatul comis: `specs/005-data-led-weighing/data/route-probe-live.json`). Fereastra de meciuri a zilei (21–28 dec, pauza de
sărbători) a avut doar **11 ligi** cu meciuri, nu 34: cifrele de mai jos sunt pe aceste 11 ligi, 135 de cereri. Rutele fără id
(`get_fs_player`, `get_fs_referee` unde `/data` n-are arbitru) sunt `not_probed: no_id`, nu „indisponibile”.

| Rută | Ligi ok / testate | Motive de indisponibilitate | Decizie finală |
|---|---|---|---|
| get_match_ml_1x2 | 11/11 | — | integrate (lower_only), consumator existent |
| get_team_data | 10/10 | — | ignore (dublează `/data`) |
| get_league | 10/10 | — | integrate (info) |
| get_league_season | 10/10 | — | integrate (info) |
| get_fs_season | 10/10 | — | ignore |
| get_fs_player | 0/0 (11 fără id) | no_id | probe (nemăsurat) |
| get_fs_referee | 5/5 (6 fără id) | no_id | integrate (info) |
| list_fs_leagues | 1/1 | — | integrate (info) |
| get_lab_backtest / list_lab_backtests | 0/10, 0/1 | validation_pending | ignore (se revizuiește când Lab validează) |
| get_match_ai_analyses | 7/11 | not_found ×4 | integrate (info) |
| get_match_batch_simulations | 11/11 | — | integrate (lower_only) |
| get_post_match_report | 0/11 | http_500 (meciuri neterminate) | ignore |
| get_team_players / get_team_squad | 10/10 | — | integrate (info) |
| get_team_standings | 0/10 | http_500 | probe (cale presupusă, de verificat) |
| list_team_matches | 0/10 | BAD_REQUEST (parametri lipsă) | probe |
| search_news | 0/1 | http_500 (fără interogare) | probe |
| health_check | 1/1 | — | integrate (pasul 0) |

Rezultat: 15 `probe` propuse `integrate` / 4 `ignore` ⇒ 10 `integrate`, 5 `ignore`, 4 rămase `probe` (nemăsurate util: SC-005 cere
deciziile pe rutele măsurate; restul își păstrează `probe` cu motivul scris).

- [X] 77 de intrări, 17 / 14 / 16 / 30 pe grupuri (`tests/routeRegistry.test.js`)
- [X] `scripts/routeRegistry.js --check` iese 0; iese 1 fără o intrare (testat)
- [X] Fiecare rută are consumator, decizie și disponibilitate unde s-a putut măsura
