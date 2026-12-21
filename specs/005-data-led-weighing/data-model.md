# Model de date (Faza 1)

## LeagueProfile
| Câmp | Tip | Regulă |
|---|---|---|
| `league` | string | numele din `league_name` al API-ului; fără slug |
| `country` | — | nu se stochează: afișarea o derivă cu `leagueLabel` din numele ligii |
| `n_matches` | int | meciuri măsurate; < 3 ⇒ `tier = "insuficient"` |
| `granular_pc_pct`, `granular_s24_pct`, `granular_none_pct` | 0–100 | suma = 100 |
| `fotmob_pct`, `bet365_pct`, `footystats_xg_pct`, `odds_1x2_real_pct` | 0–100 | |
| `sources_1x2_mean`, `sources_over25_mean` | float | media numărului de surse pe rândul respectiv |
| `score_mean` | float 0–10 | media `MatchDataScore.score` |
| `tier` | `A`\|`B`\|`C`\|`D`\|`insuficient` | din `score_mean` și pragurile din config |
| `measured_at`, `runs` | date, int[] | |

## MatchDataScore
| Câmp | Tip | Regulă |
|---|---|---|
| `slug`, `kickoff_at`, `league` | | |
| `score` | float 0–10 | suma ponderilor din `config/data-tiers.json`; maximul ponderilor simultane = 10,0 |
| `tier` | A–D | A ≥ Q3, B ≥ mediană, C ≥ Q1, D sub Q1 ale scorurilor măsurate (cuartile calibrate o dată, `config/data-tiers.json`) |
| `present[]` | `{source, weight, detail}` | sursele numărate |
| `missing[]` | `{source, state, reason}` | `state` = `lipsă` \| `indisponibilă` (cu motivul: Turnstile, 404, `admin_scope_only`, buget) |
| `league_prior_used` | bool | adevărat doar când meciul n-are fișă completă |

## LegCard (extinde `legCards.js`)
Câmpurile existente (probabilități pe surse, granular, încredere, pro/contra, cotă, prag, stare vot, motiv) plus `data_tier`, `data_missing[]`, `threshold_note`
(prag diferit cotă reală vs fără cotă) și `vote_state`: `confirmat` | `respins_la_vot` | `esuat_la_validare` | `fara_vot_orb` (cu `why`: plafon tip, un rând pe meci, rezervă, șansă; la plafoane `why.retained = {selection, prob}` = pariul reținut în locul lui, derivat din `council_passed` + `shortlist_main` + `shortlist_reserve`, după cauza din `reason` a rândului din `excluded[]` potrivit prin perechea (`slug`, `selection`) (fără rând potrivit: `why = {cauză: necunoscută}`, fără motiv inventat): aceeași selecție deja pe listă ⇒ acea linie; „un pick pe meci” ⇒ pariul de pe listă cu același slug; plafon pe tip ⇒ pariul de pe listă de același tip cu `prob` minimă (fixture-ul n-are acest caz: test sintetic) (`prob` = șansa din consiliu, nu `final_prob`), completat de `legCards.js` / `dayReport.js`; `excluded[].reason` brut din server nu e suficient, nu are cifre).

## RouteEntry
| Câmp | Tip | Regulă |
|---|---|---|
| `id` | string | numele uneltei (`get_match_totals`) sau `bets:<VERB> <cale>` |
| `path_verified` | bool | adevărat doar cu dovadă în repo (`dataFetcher.js`, OpenAPI 004, contract); la `false` calea nu se compară în test |
| `proposed` | `integrate`\|`ignore`\|null | la `decision: probe`: ce se propune după probe |
| `method`, `path` | string | |
| `group` | `used`\|`client_unused`\|`no_client`\|`bets_server` | |
| `consumer` | string \| null | fișierul principal care o apelează din cod (în tabelul din `contracts/route-registry.md` celula listează toți consumatorii; la serializare primul e `consumer`, restul `notes`); obligatoriu la `used` / `integrate`; `null` la `probe` și `ignore` fără client (o rută `probe` apelată deja din cod, ca `get_match_ml_1x2`, are consumator) |
| `notes` | string, opțional | ceilalți consumatori și observații |
| `decision` | `keep`\|`integrate`\|`probe`\|`ignore` | |
| `reason` | string | obligatoriu; la `ignore` spune de ce nu schimbă o decizie |
| `availability` | `{leagues_tested, ok, unavailable, reasons{}}` \| null | din probe; obligatoriu pentru a trece o rută din `probe` în `integrate` / `ignore` |
| `source_role` | `lower_only`\|`independent`\|`info`\|null | cum intră în probabilitate |

## CoverageRow
`family`, `distinct_selections`, `rows`, `mean_sources`, `pct_ge2_sources`, `pct_real_odds`, `sigur`, `valoare`, `proposed_source`, `status`
(`confirmabil` | `informativ_fara_confirmare` | `neacoperit`); familia „jucători” apare mereu cu `neacoperit` (FR-017). Plus `unused_fields[]` pe `/totals` (corners, sot, handicap) când nu intră în nicio piață (FR-014).

## Funnel
`evaluated`, `candidates` (obiect `{sigur, valoare, fara_cota}` copiat din fixture; pe rularea 26: 12 / 2 / 18), `council_passed`, `shortlist_main`, `shortlist_reserve`, `validated`, `confirmed`, `rejected_at_vote`, `failed_validation`, `no_blind_vote`, `published_slips`;
derivare din fixture (`run-26-funnel.json`): `validated` = nr. `decisions`; `confirmed` / `rejected_at_vote` = `decisions[].verdict` `confirmed` / `dropped`; `failed_validation` = (`shortlist_main` + `shortlist_reserve`) − `decisions`; `no_blind_vote` = `council_passed` − (`shortlist_main` + `shortlist_reserve`); `published_slips` = lungimea `slips`.
invariant: `council_passed = confirmed + rejected_at_vote + failed_validation + no_blind_vote` (un pariu pe listă care pică la validare nu primește vot; unul din afara listei e `no_blind_vote`).

## Combo
`legs[]` (`slug`, `selection`), `kind` (`same_match` \| `multi`), `prob` și `prob_method` (`matrix` \| `product`), `correlation_note` (`joint − product`, doar `same_match`),
`odds` (reală / estimată), `vote_state` (toate legurile `confirmat` ⇒ publicabil), `min_tier`.

## Tranziții de stare (LegCard.vote_state)
`fara_vot_orb` → (intră pe lista scurtă la rerulare) → `confirmat` | `respins_la_vot`. Un pariu nu dispare: fiecare stare e afișată.
