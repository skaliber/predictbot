# Contract API „bets": PredictBot ↔ PredictCamp

Versiune `1.0.0` (13 dec 2026). Sursa regulilor portate: `predictbot` @ `ce48ac6`.
Planul aprobat de owner: tabelele, pașii și refuzurile de mai jos.

## Principii

1. **Serverul decide.** Un pas se acceptă doar în ordine și doar cu schema validă. Agentul nu are câmpuri de tip skip / force / override.
2. **Doar inserare** pentru istoric: o reluare = `attempt` nou. Nimic nu se rescrie, nimic nu se șterge.
3. **Fără fallback local.** Dacă API-ul e căzut, fluxul se oprește.

## Acces

Bază `/api/public/v1/bets`, header `X-Api-Key`. Cere `user_api_keys.scope='admin'` **și** `users.role='admin'`;
altfel `403 ADMIN_KEY_REQUIRED`. Rutele lipsesc din OpenAPI-ul public. Fără cache Redis pe răspunsuri; payload-urile
nu se loghează. Corp max. 1 MB (un meci pe cerere). Scrierile sunt idempotente: același
(run, match, step, agent_id, payload_sha256) întoarce rândul existent cu `200`; unul nou dă `201`.
`payload_sha256` îl calculează serverul.

Răspuns de refuz: `{ "error": "<text>", "code": "<COD>", "details": [...] }`, plus un rând în `bets_rejections`.

| HTTP code | COD | Când |
|---|---|---|
| 403 | ADMIN_KEY_REQUIRED | scope sau rol lipsă |
| 404 | NOT_FOUND | run / meci / alertă inexistentă |
| 422 | SCHEMA_INVALID | corpul nu respectă `schemas/*.json` (`details` = căile greșite) |
| 409 | STEP_OUT_OF_ORDER | o precondiție din tabelul pașilor nu e îndeplinită (`details` = ce lipsește) |
| 409 | GATE_INCOMPLETE | shortlist / decide / slips / close cu meciuri, membri, validatori, voturi sau alerte lipsă |
| 409 | SEALED | citire sigilată |
| 409 | SLIP_INVALID | leg neadmis, meci dublat, aritmetică greșită |
| 409 | RUN_CLOSED | scriere pe o rulare `closed` / `abandoned` |

## Rularea

`POST /runs` (`schemas/run.json`). **Serverul construiește lista de meciuri** din tabelul lui `matches`:
status TIMED/SCHEDULED, kickoff în `[window_from, window_to]`. Agentul nu trimite lista. `scope_slugs`
(opțional) doar când owner-ul cere meciuri anume; rularea primește atunci `scope='user_list'`.
Același `idempotency_key` întoarce aceeași rulare. Fereastră fără meciuri → `201` cu `matches: []`.

Status rulare: `open → collecting → council → shortlisted → validating → voting → decided → published → monitoring → closed`,
plus `abandoned` (`POST /runs/{id}/abandon {reason}`; o rulare abandonată nu are bilete valide).
Statusul îl derivă serverul din date.

Status meci (`bets_run_matches.data_status`), pus **doar de server**: `pending | collecting | complete | blocked | ruled_out`.
`ruled_out` când meciul (din datele serverului) a început, e CANCELLED / POSTPONED / SUSPENDED, ori kickoff-ul a ieșit
din fereastră; `blocked` când un pas obligatoriu e `failed` / `blocked_budget`. Meciurile `ruled_out` nu mai
țin gate-urile rulării și nu pot fi pe shortlist sau bilet.

## Pași pe meci: `POST /runs/{id}/matches/{slug}/steps/{step}`

Corp: `schemas/step.json` + `payload` validat cu `schemas/step-{step}.json`.
`status`: `ok | unavailable | blocked_budget | failed`. `unavailable` cere `attempts[]` (url, http_status, at) și `reason`.

| step | precondiție | reguli server pentru `ok` |
|---|---|---|
| `engine` | meciul în rulare | — |
| `detail` | engine ok | `payload.granular_source` ∈ predictcamp, scores24, missing |
| `scores24` | detail | `raw` prezent; `match_date` la ≤ 1 zi de kickoff. `unavailable`: min. 1 attempt |
| `fotmob` | detail | `raw` prezent; `kickoff_utc` la ≤ 24h; numele ambelor echipe prezente |
| `news` | scores24 și fotmob au status | fiecare absență și rotație are `source_url` |
| `odds` | news | min. o cotă `1/X/2` și una pe goluri, altfel `unavailable`; `bet365`/`playerelo` opționale aici |

Markets: `POST /runs/{id}/matches/{slug}/markets` (`markets.json`), după `odds` cu status. Serverul recalculează
`prob_eval = min(prob_by_source)` și refuză diferențe > 0.001; `verdict` ∈ candidat_valoare, candidat_sigur, fara_cota, respins, neevaluat.

`PROB`: toate probabilitățile sunt fracții 0–1. `odds` > 1, sau `0` = fără cotă.
`selection` se scrie ca în motor: `1 X 2 1X X2 12`, `DNB 1`, `AH 2 +1.5`, `Over 2.5`, `Under 4.5`, `BTTS Yes`, `Corners Over 9.5`, `Cards Under 4.5`, `Home Over 0.5`.

## Consiliu

`POST /runs/{id}/council/{round}` (`council.json`): un membru, un meci pe cerere. `picks[]` (max. 2: un rezultat, unul
goluri/BTTS/cornere) sau `no_pick_reason`. „Meci cu date" = `detail` ok și nu `ruled_out`.
- runda 1: cere `markets` pe meci. Membri: `c1`, `c2`, `c3`.
- runda 2: cere r1 de la toți 3 pe **toate** meciurile cu date; fiecare pick are `action` keep|change|add, iar
  renunțările se scriu în `dropped[]` cu motiv.

`GET /runs/{id}/dossier?role=council&round=1|2&member=cN`: datele pașilor **fără nicio cheie de cotă / piață**
(filtrul `stripOdds` din `src/bot/council.js`: chei care se potrivesc `/odds|market|price|bookmaker|implied|edge|ev_pct|favourite/i`,
la orice adâncime); la runda 2 include pozițiile r1.

## Lista scurtă: `POST /runs/{id}/shortlist` (`shortlist.json`)

Cere r2 de la 3 membri pe toate meciurile cu date. Serverul verifică fiecare rând (referință: `shortlistCouncil`):
3/3 membri au selecția în r2; `council_prob` = mediana r2; `prob` ≤ min(council_prob, model_probs); `prob` ≥ 0.78;
`odds` informativă (anexa 1.0.8: nu filtrează; `0` = fără cotă reală, clientul arată cota estimată 1/prob); max. 1 rând pe meci în total (principale + rezerve); max. 6 principale și 2 rezerve;
plafon pe clasă (`pickClass`) pe principale 3 result / 2 under / 2 over / 1 other, +1 pe rezerve;
aceeași selecție non-result max. o dată; meciul nu e `ruled_out`; scores24 **sau** fotmob e `ok` pe meci.
Lista poate fi goală. Un nou shortlist (attempt+1) suprascrie logic pe cel vechi și invalidează voturile (`superseded_at`).

## Validare

`POST /runs/{id}/matches/{slug}/validations` (`validation.json`), validatori `v1..v3`, doar pe shortlist.
`GET …/dossier?role=validator` întoarce **doar** slug, echipe, liga, kickoff.
`POST …/resolutions` (`resolution.json`). Starea meciului = `validateDossier` (`src/bot/reviewPanel.js`):
`incomplete | disputed | stale_pick | validated`. La `stale_pick`, în loc de flag-ul `picks_updated` din cod,
serverul cere un `markets` mai nou decât rezolvarea și un shortlist nou.

## Vot orb

`POST /runs/{id}/matches/{slug}/votes` (`vote.json`), votanți `a1..a3`, doar pe meciuri `validated`.
`GET …/dossier?role=voter`: datele validate + rezolvările + `grid` (`voteGrid`), **fără** shortlist, pick-uri, voturi,
consiliu. `dossier_sha256` din vot trebuie să fie cel întors de dossier. O grilă cu o valoare > 1 → 422.
Orice cheie din `grid` fără corner/card e obligatorie în `probs` (pe cornere/cartonașe poate lipsi).

## Sigilare (409 SEALED)

- r1 al altui membru: până există r1 de la toți 3 pe meci.
- voturi, shortlist, decizii, consiliu pentru `role=voter`: niciodată prin dossier; prin `history` doar după 3 voturi pe meci.

## Decizia: `POST /runs/{id}/decide` (corp gol)

Cere 3 voturi valide pe fiecare rând de shortlist al unui meci `validated`. Serverul rulează port-ul lui
`reconcile` + `probFor` + `median` (fixture `golden-decide.json`; rezultatul trebuie să fie identic).

## Bilete: `POST /runs/{id}/slips` (`slips.json`)

Cere decide. Reguli:
- fiecare leg are o decizie curentă; `prob` = `final_prob`, `odds` = cota din shortlist (la `placed` se pot trimite cotele reale);
- `value`: verdict `confirmed`, EV > 0, `unvalidated=false`; 1–2 leguri;
- `builder`: 2–3 leguri, meciuri diferite; fiecare leg `final_prob` ≥ 0.80, iar verdict `confirmed` **sau** majoritatea
  voturilor ≥ 0.80; și la `confirmed` majoritatea ≥ 0.80; leg pe goluri doar cu `granular_source` predictcamp|scores24;
  aceeași selecție non-result max. o dată pe builder; un meci într-un singur builder; max. 3 buildere;
- `total_odds` = produsul (±0.01), `prob` = produsul (±0.001);
- fiecare leg are `reasons[]` nevid.
Compunerea (ținta 1.5–1.7) rămâne în PredictBot.

`GET /runs/{id}/report`: meciurile cu status și motiv, shortlist, decizii cu voturi, bilete (ora, liga, echipe).

## Bilet pus, alerte, reglare

- `POST /slips/{id}/placed` (`placed.json`): cote reale pe leg, miză, moneda.
- `POST /runs/{id}/alerts` (`alert.json`): câte una pe leg pus (slip_id, leg_no); `due_at` = kickoff − 55 min (serverul
  îl calculează); `baseline` = XI, formații, `lineup_type`, cote, status la analiză. Rularea nu poate trece în
  `monitoring`/`closed` cu un leg pus fără alertă.
- `GET /alerts/due`: scadente; `POST /alerts/{id}/claim` (lease 20 min).
- `POST /alerts/{id}/checks` (`alert-check.json`). **Serverul calculează `shifts`** față de baseline:
  `players_in`, `players_out` (nume întreg; numele de familie doar când e unic — `rotationCheck` din
  `src/bot/lineupCheck.js`), `changes`, `formation_from/to`, `odds_pp`, `status_from/to`. ≥ 5 schimbări sau meci
  anulat cu `verdict='still_valid'` → 422. `verdict` ∈ still_valid, warning, invalid, unpublished_lineup.
  `unpublished_lineup` lasă alerta deschisă și programează o reîncercare la start − 25 min.
  `email_message_id` se trimite în cerere sau ulterior cu `POST /alerts/{id}/checks/{n}/email`.
- **Alertă ratată** (job pe server, la 5 min): `due_at` + 15 min fără check → status `missed` și email la contul
  admin care a creat rularea („[PredictCamp bets] Reverificare RATATĂ", cu meciul, ora, legul).
- `POST /slips/{id}/legs/{n}/result` (`result.json`): `won|lost|void|unresolved`. Serverul refuză `won|lost|void`
  dacă meciul nu e FINISHED la el. `void` doar pe linie întreagă atinsă.
- `POST /runs/{id}/close`: cere alerte închise și rezultate pe toate legurile puse.

## Citiri

`GET /runs/{id}` (status, pe fiecare pas: ok / lipsă cu slug-uri), `GET /runs/{id}/next?limit=N` (sarcini
`{step, slug, agent_id?}` în ordinea corectă; goală = nimic de făcut), `GET /runs/{id}/history?match=slug`,
`GET /runs?date=YYYY-MM-DD`.

## Tabele (toate noi, prefix `bets_`; `match_id INT REFERENCES matches(id)`)

| Tabel | Coloane | Indexi |
|---|---|---|
| bets_runs | id BIGSERIAL, idempotency_key, run_date, window_from, window_to, scope, status, flow_version, code_sha, api_key_id, user_id, created_at, closed_at, abandon_reason | UNIQUE(idempotency_key); (run_date DESC) |
| bets_run_matches | run_id, match_id, slug, kickoff_at, data_status, status_reason | PK(run_id, match_id); (match_id); (run_id, data_status) |
| bets_match_steps | run_id, match_id, step, status, attempt, record_id, updated_at | PK(run_id, match_id, step); (run_id, step) WHERE status <> 'ok' |
| bets_step_records | id, run_id, match_id, step, agent_id, attempt, payload JSONB, payload_sha256, sources JSONB, schema_version, created_at | UNIQUE(run_id, match_id, step, agent_id, attempt); UNIQUE(run_id, match_id, step, agent_id, payload_sha256); (match_id, step, created_at DESC) |
| bets_market_evals | run_id, match_id, selection, prob_by_source JSONB, prob_eval, odds, odds_source, ev, verdict, reason, record_id | PK(run_id, match_id, selection, record_id); (run_id, verdict) |
| bets_council_positions | id, run_id, match_id, member, round, selection NULL, prob, action, argument, rationale, attempt, created_at | UNIQUE(run_id, match_id, member, round, selection, attempt) NULLS NOT DISTINCT; (run_id, round) |
| bets_shortlist | run_id, attempt, match_id, selection, rank, is_reserve, prob, council_prob, model_probs JSONB, odds, odds_source, unvalidated, created_at | PK(run_id, attempt, match_id); (run_id, rank) |
| bets_validations | id, run_id, match_id, validator, attempt, sources_checked TEXT[], data_checks JSONB, created_at | UNIQUE(run_id, match_id, validator, attempt) |
| bets_resolutions | id, run_id, match_id, field, found JSONB, resolved_value JSONB, source_url, note, created_at | (run_id, match_id) |
| bets_votes | id, run_id, match_id, voter, attempt, probs JSONB, picks JSONB, rationale, dossier_sha256, superseded_at, created_at | UNIQUE(run_id, match_id, voter, attempt); (run_id, match_id) |
| bets_decisions | id, run_id, match_id, selection, verdict, reason, final_prob, ev, ballots JSONB, vote_ids BIGINT[], computed_at | (run_id, match_id, computed_at DESC) |
| bets_slips | id, run_id, kind, total_odds, prob, stake, currency, status, placed_at, created_at | (run_id); (status) WHERE status='placed' |
| bets_slip_legs | slip_id, leg_no, match_id, selection, odds, placed_odds, prob, decision_id, reasons JSONB, cautions JSONB | PK(slip_id, leg_no); UNIQUE(slip_id, match_id); (match_id) |
| bets_alerts | id, run_id, slip_id, leg_no, match_id, due_at, status, claimed_at, baseline JSONB, missed_email_at | (due_at) WHERE status IN ('scheduled','claimed'); (run_id); UNIQUE(slip_id, leg_no, due_at) |
| bets_alert_checks | id, alert_id, attempt, observed JSONB, shifts JSONB, verdict, rationale, email_message_id, created_at | UNIQUE(alert_id, attempt) |
| bets_leg_results | id, slip_id, leg_no, result, official JSONB, settled_at | (slip_id, leg_no, settled_at DESC) |
| bets_rejections | id, run_id NULL, endpoint, code, detail JSONB, at | (run_id, at DESC) |

PredictCamp poate ajusta tipuri, constrângeri și nume de indexi după convențiile lui; corpurile cererilor,
codurile de refuz și regulile rămân. Orice abatere se scrie în spec cu motiv.

## Anexă 1.0.1: formele răspunsurilor la citire

Scrierile întorc `201`/`200` cu `{ "id": <int> }` (POST /runs: `{ "run_id", "status", "matches": [{slug, match_id, kickoff_at, home, away, league, data_status}] }`).

```jsonc
GET /runs/{id}
{ "run_id":1, "status":"collecting", "scope":"window", "window_from":"…", "window_to":"…",
  "matches":[{"slug":"…","home":"…","away":"…","league":"…","kickoff_at":"…","data_status":"collecting","status_reason":null,
              "steps":{"engine":"ok","detail":"missing"}}],
  "missing":{"detail":["slug", "…"]} }            // gol = nimic de făcut la pasul respectiv

GET /runs/{id}/next?limit=N
{ "status":"collecting", "tasks":[{"step":"detail","slug":"…","agent_id":null}] }   // step: engine|detail|scores24|fotmob|news|odds|markets|council1|council2|shortlist|validation|resolution|vote|decide|slips|placed|alert|alert_check|result|close
// "placed" e singura sarcină care așteaptă owner-ul: se marchează "waits_owner": true

GET /runs/{id}/dossier?role=…&member=…&slug=…
{ "role":"voter", "slug":"…", "match":{home,away,league,kickoff_at}, "steps":{"detail":{…},"news":{…}},
  "grid":["1","X",…], "dossier_sha256":"<64 hex>" }   // grid și sha doar la voter; fără slug → listă în "matches"

GET /runs/{id}/report
{ "run_id":1, "status":"decided", "matches":[{slug,home,away,league,kickoff_at,data_status,status_reason}],
  "shortlist":[{slug,selection,rank,is_reserve,prob,odds,odds_source,unvalidated}],
  "decisions":[{id,slug,selection,verdict,reason,final_prob,ev,ballots:[{voter,prob,supports}]}],
  "slips":[{id,kind,status,total_odds,prob,stake,legs:[{leg_no,slug,selection,odds,placed_odds,prob,reasons,cautions}]}],
  "alerts":[{id,slip_id,leg_no,slug,due_at,status}] }

GET /alerts/due
{ "alerts":[{id,run_id,slip_id,leg_no,slug,selection,due_at,status,baseline,match:{home,away,league,kickoff_at}}] }
```

## Anexă 1.0.2: reguli adăugate la sign-off (au prioritate)

1. **Poarta granular pe goluri** se aplică oricărui leg pe goluri (Peste/Sub, BTTS, totaluri pe echipă), la **valoare și la buildere**: pasul `detail` cu `granular_source` `predictcamp` sau `scores24`. Refuz: `SLIP_INVALID`.
2. **Rotația:** dacă pasul `news` are pe o echipă `level: "heavy"` sau `changes ≥ 5`, orice selecție pe partea ei (`1`, `1X`, `DNB 1`, `AH 1 …` = gazde; `2`, `X2`, `DNB 2`, `AH 2 …` = oaspeți) e refuzată la shortlist (`SCHEMA_INVALID`) și pe bilet (`SLIP_INVALID`).
3. **Motorul:** dacă pasul `engine` are `excluded: true`, selecția egală cu `pick.selection` nu intră pe shortlist.
4. **Cotele nu se inventează:** un rând de shortlist cu `odds > 0` trebuie să aibă aceeași cotă (±0.01) ca rândul acelei selecții din ultima evaluare `markets` a meciului.
5. **D12:** al doilea `unpublished_lineup` închide alerta ca `missed` (nu `done`) și trimite emailul, cu motivul „echipele n-au fost publicate". Ownerul trebuie să afle că reverificarea nu s-a făcut.

## Anexă 1.0.3: corecturi din review (au prioritate)

1. `bets_shortlist.unvalidated` se calculează pe server: `true` pentru handicap asiatic, DNB, totaluri pe echipă, cornere și cartonașe, indiferent ce trimite clientul (allowlist-ul de piețe promovate e azi gol).
2. `GET /runs/{id}/dossier?role=validator` întoarce pe fiecare meci, pe lângă identitate, `ours`: `steps.{detail,scores24,fotmob,news,odds}` cu payload-urile curente. Fără shortlist, consiliu, motor sau voturi.
3. `POST /alerts/{id}/checks` întoarce `{ "id", "attempt", "shifts", "alert_status" }`.
4. `GET /runs/{id}/next` întoarce doar sarcini care se pot face acum: `alert_check` doar dacă `due_at ≤ now`; `result` doar dacă meciul e FINISHED, CANCELLED sau POSTPONED; `close` doar dacă închiderea ar reuși. `placed` are `waits_owner: true` și dispare după ultimul start al legurilor rulării.
5. `unresolved` contează ca rezultat la `close` (meci CANCELLED / POSTPONED sau fără statistică oficială).
6. `GET /runs/{id}/report` și `/history` nu dau `shortlist[].selection/prob/odds` pentru un meci `validated` cu mai puțin de 3 voturi (confirmă D14).

7. Plafonul de probabilitate al unui rând de shortlist ține cont și de sursele `model` și `own` din ultima evaluare `markets` (±0.01); clientul aplică același plafon.
8. `next` întoarce `close` doar dacă (a) există cel puțin un leg pus, toate legurile puse au rezultat și alertele sunt închise, sau (b) nu există niciun leg pus și a trecut ultimul start al legurilor din bilete, sau (c) rularea n-are niciun bilet. Cât `placed` (`waits_owner`) e în listă, `close` nu apare.

## Anexă 1.0.4: locurile agenților (au prioritate)

Fiecare agent cu rol își generează singur un secret (32 octeți aleatori, hex) și ocupă un loc cu un nume. Serverul păstrează doar `sha256(secret)`. Secretul merge în headerul `X-Bets-Agent`, pe lângă cheia admin.

1. `POST /runs/{id}/seats` cu `{ "role": "council"|"validator"|"voter", "seat": "c1..c3"|"v1..v3"|"a1..a3", "name": "<1–60 caractere>", "takeover_reason"?: "<text>" }` și headerul. Răspuns `{ "id", "role", "seat", "name" }`. Același secret pe același loc → 200.
2. Un secret ține un singur loc într-o rulare (`UNIQUE(run_id, agent_hash)`): al doilea → 409 `SEAT_TAKEN`. Loc ocupat de alt secret → 409 `SEAT_TAKEN`, afară de cazul cu `takeover_reason`.
3. **Preluare** (agent căzut): cu `takeover_reason`, locul trece la noul secret, iar **tot ce trimisese locul** (poziții, validări, voturi) devine `superseded` și nu mai numără. Deținătorul vechi rămâne în istoric, cu motivul. După decizie preluarea e refuzată.
4. Headerul e obligatoriu și trebuie să fie al locului din cerere la: `POST …/council/{round}` (`member`), `POST …/validations` (`validator`), `POST …/votes` (`voter`) și `GET …/dossier?role=council|validator|voter` (`member` = locul). Fără header, secret necunoscut sau alt loc → 403 `SEAT_MISMATCH`.
5. Rapoartele și istoricul arată lângă fiecare poziție, validare și vot: `seat`, `name`, `agent_hash` (primele 12 caractere). Tabela `bets_seats(id, run_id, role, seat, name, agent_hash, claimed_at, superseded_at, takeover_reason)`; `UNIQUE(run_id, role, seat) WHERE superseded_at IS NULL`; rândurile de poziții, validări și voturi au `seat_id`.
6. `GET /runs/{id}/council?round=2` întoarce `{ "positions": [{ "member", "slug", "picks": [...] }] }`, doar când toți cei 3 membri au trimis runda pe fiecare meci cu date; altfel 409 `SEALED`. Clientul compune lista scurtă din el și **nu mai păstrează copii locale** ale pozițiilor.
7. `GET /runs/{id}/council?round=2` răspunde 409 `SEALED` dacă există deja o listă scurtă curentă, afară de cazul în care un meci de pe ea e `stale_pick` sau fiecare meci de pe ea are 3 voturi. `GET /runs/{id}/history` și `/report` nu dau pozițiile consiliului pentru un meci de pe lista curentă cu mai puțin de 3 voturi.
9. Dosarele `council` și `voter` nu conțin, la nicio adâncime din pașii de date, cheile `engine_pick`, `own_vs_engine_pick`, `granular_check` (pick-ul nostru). `decide` fără listă scurtă curentă → 409 `GATE_INCOMPLETE`.
8. `GET /runs/{id}/report` întoarce `takeovers: [{ "role", "seat", "name", "reason" }]` (gol dacă n-a fost niciuna).

## Anexă 1.0.5: dovezi exacte, versiuni și runde (au prioritate)

### Dovezi (nimic inventat)
`evidence[]` = `{ "path": "<cale>", "value": <string|number|boolean> }`. Calea e un **JSON Pointer (RFC 6901)**, relativ la `steps` al meciului din dosarul rolului (după filtrare); `/<pas>` este payload-ul pasului (ex. `/detail/sheet/totals_goals/lines/2.5`).
1. `council`: fiecare `picks[]` are `evidence` cu minimum 3 intrări distincte.
2. `vote`: `evidence` cu minimum 3 intrări (și când `picks` e gol) și `reasons[]` = `{ selection, argument, evidence (≥3) }`, câte una pentru **fiecare** selecție din `picks`.
3. Serverul rezolvă fiecare cale în dosarul curent și compară: numere ±0.001, restul identic. Cale inexistentă, valoare diferită, valoare ne-scalară, selecție fără motiv → 422 `SCHEMA_INVALID`, cu căile greșite în `details`.
4. Dovezile se salvează cu poziția / votul (JSONB) și apar în istoric și raport.

### Versiuni și runde (doar inserare)
5. Fiecare retrimitere cu alt conținut a aceluiași loc pe același meci e o **versiune** nouă (`version` 1, 2, …); cele vechi rămân, cu `superseded: true`.
6. Rundele consiliului sunt `1..5`. Runda `n` cere runda `n−1` de la toți 3 pe toate meciurile cu date; minimum 2 runde. Lista scurtă folosește **ultima rundă completă**. `GET /runs/{id}/council` fără `round` întoarce ultima rundă completă (`{ "round": n, "positions": [...] }`).
7. `GET /runs/{id}/history?match=<slug>` (și `report.matches[]`, cu aceeași sigilare):
```jsonc
{ "slug":"…",
  "rounds":[ { "round":1, "positions":[ {"member":"c1","name":"…","agent_hash":"…","version":1,"superseded":false,"picks":[…],"rationale":"…","created_at":"…"} ] } ],
  "votes":[ { "version":1, "ballots":[ {"voter":"a1","name":"…","agent_hash":"…","probs":{…},"picks":[…],"reasons":[…],"evidence":[…],"rationale":"…","dossier_sha256":"…","shortlist_attempt":1,"superseded":false,"created_at":"…"} ] } ],
  "validations":[ { "version":1, "records":[ … ] } ],
  "markets":[ { "version":1, "rows":[ … ] } ], "shortlists":[ { "version":1, "rows":[ … ] } ], "decisions":[ { "version":1, "rows":[ … ] } ] }
```
`rounds`, `votes` și celelalte sunt mereu array-uri, chiar cu un singur element sau goale.
8. Căile dintr-un `evidence[]` sunt distincte; minimum 2 valori numerice; nu sunt dovezi căile care trec prin `slug`, `match`, `source`, `granular_source`, `url`, `fetched_at`, `updated_at`, `at`, `date`, `kickoff`, `kickoff_utc`, `utc_date`.
9. Sigilarea (1.0.4 §7) se aplică pe `GET /runs/{id}/council` cu orice `round` și fără. În `history` / `report`, pozițiile rundei n pe un meci apar doar după ce toți 3 au trimis runda n pe acel meci.
10. Vot orb: după ce un meci are 3 voturi valide pe lista curentă, un vot cu alt conținut → 409 `SEALED`, afară de cazul în care s-au schimbat `dossier_sha256` sau lista scurtă. Preluarea unui loc de votant nu anulează voturile acelui loc pe meciurile deja dezvăluite (3 voturi valide pe lista curentă): ele rămân și numără, iar noul agent votează doar meciurile rămase. Are prioritate față de 1.0.4 §3.

## Anexă 1.0.6: spec, plan, taskuri și review înainte de flux
Scheme: `schemas/docs.json`, `schemas/docs-review.json`. Tabele: `bets_docs(run_id, version, sha256, spec, plan, tasks jsonb, created_at)`, `bets_doc_reviews(doc_id, seat_id, verdict, findings jsonb, checked jsonb, created_at)`. Doar inserare.
1. `POST /runs/{id}/docs` `{spec, plan, tasks[{id,stage,slug,title}]}` → `{version, sha256}`. Serverul calculează `sha256`; același conținut → aceeași versiune. Fiecare meci al rulării apare în `plan` și are taskuri.
2. `POST /runs/{id}/docs-review` cu headerul locului `role: "reviewer"`, `seat: "r1"` (rol nou în `seats`). `sha256` diferit de versiunea curentă → 409. `CLEAN` cere `findings: []`, `checked.matches` = toate meciurile și `checked.rules` = R1..R8 (altfel 422); `NOT_CLEAN` cere findings.
3. **Poartă:** fără `CLEAN` pe versiunea curentă, `steps`, `markets`, `council`, `shortlist`, `validations`, `votes`, `decide`, `slips` → 409 `GATE_INCOMPLETE`. O versiune nouă închide poarta la loc.
4. `next` întoarce `{step:"docs"}` fără documente și `{step:"docs_review"}` fără `CLEAN`, înaintea oricărui alt pas.
5. `GET /runs/{id}/docs` → `{ current: {version, sha256, spec, plan, tasks[{id,stage,slug,title,done,note?}], review}, versions:[{version, sha256, reviews[]}] }`. `done` îl calculează serverul din ce e salvat: pași pe meci (meci scos = bifat, cu nota), matrice, runda completă a meciului, lista scurtă, toate validările, 3 voturi pe fiecare meci de pe listă, decizia, biletele, puse, alerte, rezultate (fără bilete: bifate).
6. `close` cu vreun task nebifat → 409 `GATE_INCOMPLETE`.
7. `report` include `docs` (ca la §5).
8. `done` = true și pentru etapele rămase ale unui meci `blocked` (nota „blocat: <motiv>”) și pentru `placed`, `alert`, `result` când niciun leg n-a fost pus și a trecut ultimul start al legurilor din bilete, sau rularea n-are bilete. Consiliul pe un meci cu `detail` ok se bifează doar din runde.
9. Locul `reviewer` se poate prelua oricând, și după decizie; preluarea nu anulează nimic și nu apare în `takeovers`.
10. După publicarea biletelor, `alert`, `alert_check`, `result` și `close` apar în `next` și fără `CLEAN`; `close` nu cere review.
11. `spec` conține cererea utilizatorului cuvânt cu cuvânt. `GET /runs/{id}` întoarce `window_from` și `window_to`.
12. `NOT_CLEAN` leagă versiunea: `CLEAN` pe o versiune care are deja un `NOT_CLEAN` → 409 `STEP_OUT_OF_ORDER`, oricine ar fi reviewerul. E nevoie de o versiune nouă (`sha256` diferit). Un `sha256` respins rămâne respins și dacă e retrimis mai târziu ca versiune nouă.

## Anexă 1.0.7: evoluția echipelor în pasul `detail` (au prioritate)

`POST /runs/{id}/matches/{slug}/steps/detail`:

```jsonc
"payload": {
  "granular_source": "predictcamp",
  "sheet": { },
  "teams": {                       // opțional (clienți ≤ 1.0.6 nu îl trimit); nu poate fi null
    "home": TeamEvolution | null,  // obligatorii ambele când `teams` există; null = echipă fără fișă
    "away": TeamEvolution | null
  }
}

TeamEvolution = {                  // obiect; chei în plus permise; cele de mai jos obligatorii
  "form_last10": string | null,    // "WWWLWWDWWL"
  "season": object | null,         // key_facts: {season, matches, win_pct, goals_per_match}
  "last10": null | {               // obiect liber (server: doar object | null)
    "results": {"w":7,"d":1,"l":2,"matches":10} | null,
    "goals_for_pm": {"all":2.5,"home":3.2,"away":1.8} | null,
    "goals_against_pm": {"all":1.1,"home":0.4,"away":1.8} | null,
    "btts": "5/10" | null,
    "clean_sheets": "3/10" | null,
    "over": {"2.5":"8/10"},
    "scores": ["5-1"]              // max. 8, goluri echipă-adversar, cronologic
  },
  "fatigue": {                     // obiect, niciodată null
    "rest_days": number(>=0) | null,
    "matches_last_14d": integer(>=0) | null,   // numărate în ultimele 10
    "last_match": null | {"date":"2026-12-10","match":"A – B","competition":"Europa League"}
  },
  "trends": [string]               // max. 8, fără propoziții de piață
}
```

Toate competițiile intră (statisticile echipei au `competition_scope: all_competitions`).

1. `teams` e opțional. Prezent, forma greșită → 422 `SCHEMA_INVALID`; `teams` are doar `home` și `away`.
2. `dossier?role=council` îl include (dovezi: `/detail/teams/…`); `role=validator` îl vede ca restul payload-ului.
3. `dossier?role=voter` nu îl conține, nici la citire, nici la verificarea dovezilor. Voturile deja date nu se invalidează.

## Anexa 1.0.8 — cota e informativă (13 dec 2026)

`POST /runs/{id}/shortlist` nu mai respinge rânduri pentru `odds` mică sau `0`. Probabilitatea (≥ 0.78, acord 3/3) decide;
cota reală se trimite când există, altfel `odds: 0`, iar clientul afișează cota estimată `1/prob` marcată „estimată".
Biletele de tip `builder` pot purta cote estimate; `value` cere în continuare cotă reală și EV > 0.

## Anexă propusă (spec 005): limitele listei scurte și ale votului — propunere, nu implementare

Nu schimbă nicio regulă de mai sus. Propunerile P1–P4 (lista completă la vot, mai multe rânduri pe meci, același criteriu de probabilitate pentru toate rândurile,
`data_tier` și `missing[]` în raportul rulării) sunt în `specs/005-data-led-weighing/contracts/server-extension.md` și cer o modificare pe server, în afara acestui depozit,
după decizia utilizatorului. Până atunci clientul cântărește tot și marchează „fără vot orb”.

## Extensie de client: pasul `subq` (nu face parte din contractul de server)

La rulările deschise cu `--with-subq`, `bets.js` inserează local pasul `subq` între `markets` și `council1` și trimite rezultatul prin `push-detail --subq`, ca `detail.sheet.subq`. Serverul nu cunoaște pasul. `POST /docs` respinge orice `stage` în afara listei lui (`unknown stage`), deci pasul **nu are task propriu**: apare în spec (`## Rulare cu SubQ`), în plan și în titlurile taskurilor `markets` și `council1` de pe fiecare meci, care rămân etape valide și se bifează normal (specs/003-subq-advisory).
