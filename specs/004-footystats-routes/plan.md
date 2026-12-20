# Plan 004: rutele FootyStats în fluxul /bets

## Date reale verificate (20 dec 2026, cheia `predictbot/prd`, scope admin: `ratelimit` 6000/min, `provider_raw` prezent)
- `/matches/{slug}/data` ≈ 375 KB: `xg.prematch_*`, `ppg`, `potentials`, `prematch_snapshots[]`, `team_form{home,away}[]` (3 ferestre × 1046 chei),
  `lineups`, `referee`, `h2h`, `trends`. Slug-ul meciului din PredictCamp merge direct; slug-urile echipelor sunt `home.slug` / `away.slug`
  din răspuns (ex. `acf-fiorentina`, nu `fiorentina`: `/teams/fiorentina/data` dă 404).
- `/matches/{slug}/odds` ≈ 64 KB: `average[]` (piață × selecție, `fetched_at` diferit pe rând), `bookmakers[]` (nume afișat: „FT Result" Home/Draw/Away,
  „Goals Over/Under" „Over 2.5", „Both Teams To Score" Yes/No), `implied` (de-vig, informativ, nu intră în dosar).
- `/teams/{slug}/data` ≈ 3 MB (toate sezoanele): **nu** se cheamă pe fiecare meci; forma pre-meci vine din `team_form` de la meci.
  `get_team_data` are client și test, folosit doar la cerere (`--with-team-data`).
- Ultimul meci al echipei: `/teams/{slug}/stats?period=last5` → `matches[0].slug` (nou → vechi) → `/matches/{slug}/data` → `lineups`.
- Cost pe meci: 1 (date) + 1 (cote) + 2 (statistici echipe, cache pe echipă) + 2 (meciurile precedente, cache pe slug) ≈ 6 cereri; sub limiter.

## Module noi / modificate
| fișier | ce |
|---|---|
| `src/dataFetcher.js` | 13 funcții (`getMatchData` … `getFsManager`), `FOOTYSTATS_ROUTES` (tabel operationId → cale) exportat pentru testul de contract |
| `src/bot/footystats.js` | normalizatori puri: `prematchBlock`, `formWindows`, `oddsOffers`, `estimatedLineup`, `buildMatchBlock`, `sideProbsFromXg` |
| `scripts/footystats.js` | colectează per meci, cache pe disc, `--fresh`, `--max-calls`, scrie `data/external/footystats-<data>.json` |
| `src/bot/footystatsCheck.js` | flag-uri `note` / `downgrade` din xG, PPG, lot estimat |
| `scripts/matchDetail.js` | `--footystats=` ⇒ `d.footystats` (fără cote) |
| `src/bot/betsPayloads.js` | `detailStep` scrub pe blocul `footystats`; `oddsStep` primește `footystats` |
| `src/bot/marketMatrix.js` | `collectOdds({footystats})`, `PROB_SOURCES` + `footystats_xg` / `footystats_potentials` (doar coboară) |
| `src/bot/pickReasons.js` | motive / avertismente din `m.footystats` |
| `src/bot/lineupCheck.js`, `scripts/lineupRisk.js`, `src/bot/matchContext.js` | lot estimat ca bază de rotație și ca răspuns la „formația și forma" |
| `src/bot/subq.js` | verificare că `buildInput` poartă `footystats` și nu cote (test) |
| `scripts/bets.js` | `push-detail --footystats=`, `push-odds --footystats=`, `rerun` |
| `src/lib/rerun.js` | pur: planul de arhivare (copiere / mutare), cheia de generație, validările (`published` cere `--force`), cererea veche |
| `scripts/matchPipeline.js`, `scripts/marketSelector.js` | citesc `footystats-<data>.json` |
| `extensions/bets/build.py` + `.claude/skills/bets/SKILL.md` + `CLAUDE.md` | pașii și regulile; `python3 extensions/bets/build.py --install` regenerează slice-urile |

## Consumatorii fișei (lista de acoperire pentru R16)
1. dosar consiliu r1/r2, validatori, votanți orbi ← `detailStep` ← `d.footystats`
2. SubQ (`buildInput`, `dossierBlock`) ← `detailStep`
3. `sourceProbs` / `evaluateRow` / `marketMatrix` (sita pe piețe)
4. `screening` / `footystatsCheck` (flag-uri pe pick-ul motorului)
5. `pickReasons` / `sieveReason` / `composeSlips` (motive, avertismente)
6. `collectOdds` / `oddsStep` / `matchPipeline` (cote)
7. `lineupRisk` / `alert` / `matchContext` (lot estimat)
8. `matchPipeline` (etapă opțională `footystats`; cotele pe goluri FootyStats satisfac `odds_goals`), `council.js` (dosarul local), `goalsContext` /
   `betsCompose` (prin `pickReasons`), `reviewPanel --detail`, `runDocs` (textul pasului `detail`)
Dacă un consumator citește fișa fără a trece prin `d.footystats`, testul de acoperire îl numește.

## Ordine și livrare
spec ⇒ **review 1** (spec/plan față de contract și cod) ⇒ client + contract test ⇒ normalizatori ⇒ script ⇒ integrări 3–7 ⇒ rerun ⇒ slice-uri și docs ⇒
`npm test` (o singură dată, `--test-concurrency=2`) + `npm run lint` ⇒ **review 2** (cod) ⇒ fixuri ⇒ **review 3** (pregătire de producție:
deploy, secrete, rerun, regresii) ⇒ commit + PR ⇒ merge `main` ⇒ `./scripts/deploy.sh` ⇒ verificare pe server (`/health`, rulare uscată a `footystats.js` pe un meci).
