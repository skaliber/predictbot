# PredictBot — instrucțiuni pentru agent

Bot de predicții fotbal peste **PredictCamp API**, cu modele statistice proprii
(Dixon-Coles, Monte Carlo, Elo, Poisson), matematică de pariuri (de-vig, edge,
Kelly) și 7 personalități care decid diferit pe același meci.

## Flux obligatoriu
**cod → test → commit → push**. Niciun commit fără `npm test` verde.

```bash
npm test          # node --test
npm run lint      # node --check pe toate .js (scripts/lint.js)
```

## Arhitectură

```
Claude Agent (orchestrator)
  └── .claude/skills/          football-data · betting · markets  (commit-uite în repo)
  └── src/dataFetcher.js       PredictCamp public API v1
  └── src/models/              poisson · dixonColes · elo · monteCarlo · ensemble
  └── src/betting/             odds (devig Shin/proporțional) · kelly (edge, EV, arbitraj)
  └── src/bot/                 personalities · botLogic · reasoning
  └── src/server.js            HTTP API   /api/bots/:botId/predict
  └── src/cron/                botPredictCrawler.js (zilnic 06:00)
```

## PredictCamp API — ce trebuie știut

Base: `https://predictcamp.ro/api/public/v1` · autentificare: header **`X-Api-Key`** ·
locale: `X-Locale: ro` · rate limit: 120 req/min pe endpoint-urile de date.

| Endpoint | Ce întoarce | Capcane |
|---|---|---|
| `GET /matches` | listă + `consensus`, `ensemble_prediction`, `bot_agreement_pct` | **`limit` max 50** (peste → 400); `from`/`to` doar `YYYY-MM-DD`. `listMatches` paginează doar cu `limit` > 50 (implicit întoarce o pagină, 50 de rânduri) |
| `GET /matches/{slug}/models` | `poisson`, `elitul.dixon_coles`, `elitul.monte_carlo`, `elo`, `glicko2`, `ensemble`, `models_consensus` | **doar înainte de start**; după meci → `422 MODELS_NOT_AVAILABLE` |
| `GET /matches/{slug}/context` | H2H (ultimele 10), formă (ultimele 5/echipă), statistici sezon | cache 1h; `form_order: newest_first` |
| `GET /matches/{slug}/bots` | predicțiile boților PredictCamp | **nu** `/bot-predictions` — calea aia nu există (500) |
| `GET /matches/{slug}/ml-1x2` | probabilități ML calibrate | doar PL/LaLiga/Bundesliga/Serie A/Ligue 1; 404 în rest sau când modelul e oprit |
| `GET /matches/{slug}/corner-card-trends` | medii colțuri/cartonașe/șuturi, linii, încredere | `eligible: false` pe ligile fără acoperire |
| `GET /matches/{slug}/granular-stats` | Over/Under, BTTS, forme, goluri pe minut, poziție | fiecare secțiune e nullable independent |
| `GET /matches/{slug}/lab` | modelele comune ProphitBet: `anchored` (nivelul pieței) și `independent` (fără cotă) | doar 1X2; `models: []` pe ligile nepregătite; vezi „ProphitBet Lab” |
| `GET /bots` | catalogul de boți PredictCamp | — |

### Cotele vin din API, dar numai pe chei cu scope admin

`GET /matches` și `GET /matches/{slug}` întorc `market_odds` (1X2 de la
livescore) **doar** dacă `user_api_keys.scope = 'admin'`. Pe o cheie publică
câmpul lipsește complet — de aceea nu apare în specul OpenAPI public.

```json
"market_odds": { "odds_1": 1.25, "odds_x": 5, "odds_2": 11,
                 "source": "livescore", "updated_at": "..." }
```

Ordinea de precedență a cotelor în bot:
1. cote explicite (`--odds` la CLI, `odds` în body-ul POST) → `odds_source: "furnizate"`
2. `market_odds` din bundle → `odds_source: "predictcamp_market_odds"`
3. niciuna → `edge_pct`/`kelly_stake` rămân `null`, selecția merge pe încredere

Nu orice meci are cote — sunt disponibile în principal pe ligile mari, și
lipsesc pentru fixture-uri îndepărtate. `value-hunter` **refuză** să parieze
fără cote, by design.

**Rolul ≠ scope-ul.** `users.role = 'admin'` ridică limitele (rate limit, cotă
zilnică, plafon de pagină); `user_api_keys.scope = 'admin'` dă acces la
`market_odds`. Sunt privilegii independente.

### Rate limit: 120/min public, 6000/min pe conturi admin

Un bundle costă până la 7 cereri (cu `/ml-1x2` și `/lab`). Refetch-ul per personalitate înmulțea costul
cu 7 și epuiza fereastra după ~3 meciuri. **Fetch-ul se face o singură dată per
meci** (`predictMatchForBots`) și se refolosește la toate personalitățile.
`src/lib/rateLimiter.js` ține un token bucket (`API_MAX_RPM`, implicit 100), iar
un 429 blochează tot procesul până expiră `ratelimit-reset`. Pe cheie admin
poate urca la 1000+ — plafonul serverului e 6000/min.

Atenție: limitarea per cheie a fost reparată în spec 087. Înainte, limiterul
rula *înaintea* autentificării, deci „120/min/cheie" era de fapt 120/min/IP.

`limit` la `/matches` e plafonat la **50** pe chei normale și **500** pe conturi
admin. `listMatches` / `listMatchesWithMeta` paginează singure când primesc
`limit` > 50; fără `limit` întorc doar prima pagină (50).

**Probabilitățile din API sunt procente (0–100).** Intern lucrăm cu fracții (0–1);
conversia se face o singură dată, în `buildModelSources`.

`ensemble.prediction` e predicția autoritară a PredictCamp; `models_consensus`
raportează doar semnal de acord, nu o predicție.

**`single_source` — acord care nu e consens.** Pe meciurile fără bază de ligă
(naționale: Liga Națiunilor, preliminarii) toate modelele PredictCamp derivă din
același rating Elo (eloratings.net). API-ul semnalează asta prin
`models_consensus.reason = 'single_source'` și/sau `ensemble.single_source = true`.
Atunci „100% acord" e un singur vot repetat: `screening.isSingleSource()` îl
detectează, `CONSENSUS_VS_MARKET` devine `SINGLE_SOURCE_VS_MARKET` (`downgrade`),
iar `safetyScore` nu mai dă bonus de acord. **Nu** raporta aceste cazuri
platformei drept bug de calibrare — e comportament documentat.

Fix PredictCamp (25 sep 2026, verificat în producție pe 30 de meciuri NL):
λ gazdă și λ oaspete ies acum exact din formulă (înainte gazda primea ×0.970 pe
toate), avantajul terenului e din nou +50 Elo întreg în Poisson/MC/DC/boți,
iar Peste 2.5 pe meciurile echilibrate a urcat cu ~1 pp. Când modelul dă
oaspetele favorit contra pieței (Italia–Belgia, Ungaria–Ucraina), cauza e
diferența Elo (Belgia +78, Ucraina +70), nu un bug. Regula de pauză lungă
(×0.97 doar pe gazdă) rămâne asimetrică pe cluburi până se măsoară pe istoric.

Fără cheie toate endpoint-urile de date întorc `401 INVALID_API_KEY`. Cheia se citește din
`PREDICT_KEY` (numele din mediul proiectului), apoi din `PREDICTCAMP_API_KEY` (`.env` vechi,
VPS) — `resolveApiKey` în `src/config.js`. În sandbox, Node trece prin proxy doar cu
`NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt`.
Testele **nu** ating rețeaua — rulează pe `tests/fixtures/match-bundle.json`.

## Skill-uri instalate (`.claude/skills/`, commit-uite pentru sandbox)

Instalate din `machina-sports/sports-skills`. Sunt **documentație + CLI Python**
(`sports-skills <skill> <comandă>`); botul nu depinde de ele la runtime, dar
agentul le poate folosi pentru explorare.

- **`football-data`** — 21 de comenzi, 13 ligi (PL, La Liga, Bundesliga, Serie A,
  Ligue 1, CL, EL…): fixtures, clasamente, H2H, marcatori.
- **`betting`** — matematică pură, fără apeluri de rețea: `convert_odds`, `devig`,
  `find_edge`, `evaluate_bet`, `find_arbitrage`, `parlay_analysis`, `line_movement`.
- **`markets`** — prețuri Kalshi / Polymarket.

Reimplementate nativ în JS (`src/betting/`) ca să ruleze headless pe VPS fără Python.
Semantica e identică — dacă schimbi un skill, sincronizează și modulul JS + testele.

Reinstalare / actualizare:
```bash
npx -y skills add machina-sports/sports-skills --skill betting --agent claude-code
```

## Modele — decizii de design

- **Dixon-Coles**: `fitDixonColes` folosește **scaling iterativ multiplicativ**
  (IPF / EM pentru Poisson log-liniar), nu gradient descent. Gradientul numeric
  pe likelihood-ul complet derivă pe eșantioane mici (λ ajunge la clamp).
  ρ se estimează separat, prin grilă 1-D pe termenul τ, cu forțele fixate.
- **Identificabilitate**: media geometrică a atacurilor = 1, compensată în apărări.
  Fără asta, `attack + c` / `defence − c` lasă λ neschimbat și parametrii derivă.
- **Time decay**: `φ(t) = exp(-ξ·zile)`, ξ = 0.0065/zi (half-life ~107 zile).
- **Monte Carlo** eșantionează din **matricea Dixon-Coles**, nu din două Poisson
  independente — altfel se pierde corecția τ. PRNG determinist (mulberry32) cu seed.
- **De-vig**: implicit **Shin** (corectează favourite-longshot bias), rezolvat prin
  **bisecție** pe z. Proporțional e disponibil ca `method: 'proportional'`.
  Edge-ul se calculează întotdeauna vs probabilitatea de-vigată, niciodată vs cota brută.
- **Ensemble**: ponderi per personalitate, re-normalizate după excluderea surselor lipsă. `lab` (mediana ancorată
  ProphitBet, spec 008) are 0.15 la ai-analyst / statisticianul / value-hunter, 0.43 la forma-zilei (30%, măsurat, spec 010), 0.10 la istoricul /
  underdog-lover și lipsește la matematicianul; fără laborator ieșirea e identică cu cea de dinainte.

## Personalități (`src/bot/personalities.js`)

| id | stil | ponderi dominante | politică |
|---|---|---|---|
| `ai-analyst` | analitic, compară tot | DC 40 / Elo 30 / Poisson 20 / PC 10 | edge ≥ 3%, încredere ≥ 52% |
| `statisticianul` | conservator, medii | Poisson 45 / DC 30 | edge ≥ 4%, încredere ≥ 58%, fără egal |
| `forma-zilei` | momentum ultimele 5 | Elo 40 / DC 30 | edge ≥ 2%, încredere ≥ 50% |
| `istoricul` | H2H obsesiv | DC 35 / Poisson 25 | pondere H2H ≤ 25%, crește cu eșantionul |
| `matematicianul` | Dixon-Coles pur | DC 85 / Poisson 15 | include correct score |
| `value-hunter` | doar preț greșit | DC 35 / Elo 25 | **cere cote**, edge ≥ 5%, rank pe edge |
| `underdog-lover` | contrarian | DC 40 / Poisson 30 | exclude favoritul pe 1X2, cozi Monte Carlo |

Fiecare personalitate schimbă **trei** lucruri: ponderile de blending, ajustarea de
context (`adjust`), și politica de selecție + vocea. Diferențierea e verificată de test:
două personalități nu au voie să copieze aceeași selecție pe același meci.

## Reasoning
`src/bot/reasoning.js` **nu cheamă niciun LLM** — construiește textul din puncte de
date verificabile, ca să fie reproductibil și auditabil. Dacă adaugi o sursă de date,
adaugă și bullet-ul corespunzător.

## Skill-ul `/bets`

`.claude/skills/bets/SKILL.md` + `scripts/betslips.js` + `src/bot/screening.js`.

Împărțirea e intenționată: **scriptul face calculul determinist** (filtrare,
reguli de excludere, scoring, compunerea biletelor), **skill-ul spune agentului
cum să interpreteze** flag-urile și cum să prezinte. Regulile de screening sunt
testate (`tests/screening.test.js`) — nu le muta în prompt.

**Nimic pe dinafară** (`src/bot/decisions.js`, `src/bot/ownEstimate.js`,
`scripts/matchDetail.js`). Raportul are `decisions[]`, un rând cu motivul pe
fiecare meci, și `verify_list`, meciurile cu favorit ≥ 60% sau pick pe goluri
≥ 65%. Lista se verifică integral (fișă, calcul propriu, presă), iar
`crossCheck` listează ce a rămas neverificat. `--limit` e implicit 500, nu 60.

Flag-uri cu `severity: exclude` scot pick-ul; `downgrade` îl coboară din SAFE;
`note` doar se raportează. Dacă adaugi o regulă nouă, adaug-o în
`src/bot/screening.js` cu test, nu în SKILL.md.

**Valoare și reverificare** (`src/bot/slipValue.js`, `src/bot/lineupCheck.js`).
Toate biletele primesc aceeași măsură: `slipValue` (cotă × șansă − 1), iar
pragul de cotă `minOdds` se aplică la fel și 1X2-urilor, și golurilor. După ce
utilizatorul pune biletul, agentul programează reverificări la start − 55 min:
`rotationCheck` (ultimul XI vs echipa oficială, ≥5 schimbări = fără 1X2) și
`goalsShapeSignal` pe Sub/Peste. De la 19 dec 2026 riscul de echipă se judecă pe
**orice piață** (`lineupRisk`, `scripts/lineupRisk.js`): rotația ≥5 la oricare
echipă e risc `high` și pe goluri (ultimul XI defensiv + rotație masivă = nu se
mai joacă la fel), iar cashout-ul se sugerează doar cu semnal contrar piesei și
verificat (`cashoutVerdict`). Anunță la fiecare verificare. Forebet e scos
din flux: din sandbox dă doar challenge Cloudflare.

**A doua opinie (scores24.live).** Agentul navighează cu browserul (Cloudflare
dă 403 la `curl`), extrage pagina meciului cu
`.claude/skills/bets/scores24-extract.js` și scrie
`data/external/scores24-<data>.json`; `scripts/crossCheck.js` +
`src/bot/externalCheck.js` cântăresc determinist. Regula de bază: **pick-urile
rămân ale noastre** — scores24 doar coboară în sită / înjumătățește miza când
contrazice, are absențe pe partea noastră sau cota s-a mutat ≥5pp. Acordul lor
nu promovează nimic până nu e măsurat pe istoric.

Singura excepție de la „doar prudență" e **rotația**: un pick 1X2 pe o echipă
care joacă cu rezervele (`rotation[]` în JSON, `level: heavy` sau ≥5 schimbări)
primește `EXTERNAL_ROTATION` cu `severity: exclude`. Pick-ul iese din sită, iar
biletul cu el primește `do_not_play`. Piețele de goluri nu sunt atinse.

**Contextul pe goluri** (`src/bot/goalsContext.js`, `scripts/goalsContext.js`). Un pick pe
goluri se judecă pe forma pe teren, frecvența liniei (echipe și ligă), H2H și media ligii, nu doar pe
pragul de șansă: pe 18–19 dec 2026 toate candidatele erau linii extreme (Sub 4.5, Peste 0.5).
`goalsContext` dă `supports` / `mixed` / `contradicts` / `thin`, `tightestLines` cea mai strânsă
linie susținută, `lineBias` semnalează liste aplecate spre Sub / linii extreme; `compose-slips`
le pune pe leg ca motive și cautions. Informativ: nu schimbă pragul de 78% al serverului.

**Contextul obligatoriu pe meci** (`src/bot/matchContext.js`, `scripts/matchContext.js`, cerința din 19 dec
2026). Șase întrebări pe fiecare meci, din date: valoarea lotului față de adversar, formația și forma, meciul
dinainte, meciul următor, miza în competiție, miza la următorul eveniment (rotație). `push-detail` aduce
`next_match` / `next_stake` în `payload.teams`; FotMob dă lotul și formația; clasamentul vine din fișa granular.
`dominance` numește echipa dominantă (≥ 2 din 3 semnale): ea nu iese din listă doar pe dezacord între surse, ci
pe un motiv din context. Necunoscutul se spune, nu se presupune. Declanșator: Barcelona – Sociedad, 19 dec.

**Tabelele prezentate** (`src/lib/matchInfo.js`): orice tabel cu meciuri începe cu
`Ora (RO) | Liga | Meci`, cronologic, liga cu țara în față (`leagueLabel`). Niciodată
slug-uri. `reviewPanel --markdown` le ia din `--detail`.

**Panelul de review** (`src/bot/reviewPanel.js`, `scripts/reviewPanel.js`,
Pasul 3d în SKILL.md). Are trei etape, cu agenți separați:

1. Trei validatori reiau datele din **toate** sursele (`REQUIRED_SOURCES`).
   Un meci trece mai departe doar `validated`: acoperire completă la toți și
   nicio dispută blocantă nerezolvată.
2. Trei votanți primesc dosarul validat și votează orb, fără pick-urile
   noastre și fără voturile celorlalți.
3. `reconcile` ia decizia: mediana dintre noi și ei, majoritate față de pragul
   cotei.

Două secțiuni în decizie: **valoarea** (confirmate, EV > 0) are prioritate,
apoi **builderele sigure** (`buildSafeBuilders`: leguri confirmate ≥ 80%, câte
2–3 pe builder). Sigurele nu se exclud pentru marjă sau cotă mică; EV-ul se
arată ca notă. Un vot dat înainte de ultima validare/rezolvare nu se numără. Rezultatele pe cifre se reglează doar
din `/matches/{slug}/stats` (`settleCount`).

**Fișa granular completă** (`src/bot/granularSheet.js`,
`src/bot/granularFallback.js`, `.claude/skills/bets/scores24-form-extract.js`,
Pasul 1b). `matchDetail` citește tot `/granular-stats`: liniile de goluri,
reprizele, totalurile pe echipă, colțurile, cartonașele, terenul și forma.
Doar golurile pe meci și BTTS sunt calibrate; restul e frecvență brută și nu
confirmă singur. Când PredictCamp n-are granular sau e unilateral (o echipă
fără istoric, tipic în cupe), rezerva vine de pe scores24: ultimele 10 meciuri
ale fiecărei echipe, în forma răspunsului PredictCamp. Extragerea se
folosește doar dacă echipele și data se potrivesc cu meciul nostru.
`GRANULAR_NEUTRAL` înseamnă că frecvența e la media ligii, nu că lipsesc
datele. Un pick pe goluri **fără granular utilizabil** (lipsă, unilateral,
eroare, nici în rezumat, nici în fișa completă) sau cu linia calibrată sub 50%
(n ≥ 10) e `exclude` în motor. În builderele
sigure și la valoare, `reviewPanel --detail=<matchDetail.json>` lasă un leg pe
goluri doar cu `granular_source` predictcamp sau scores24; fără `--detail` nu
intră niciunul. `verify_list` include și
favoriții ≥60% excluși de motor.

**Pipeline-ul pe meci** (`src/bot/marketMatrix.js`, `src/bot/matchPipeline.js`,
`scripts/matchPipeline.js`, Pasul 3c+). Fiecare meci din raport trece prin
aceleași etape (motor, fișă, granular, scores24, FotMob, presă, cote 1X2 și pe
goluri), iar fiecare piață primește un rând în matrice: probabilitatea din
fiecare sursă, `prob_eval` = minimul lor, cea mai bună cotă reală, EV și un
verdict cu motiv. Rezultatul e `data/pipeline/<data>/<slug>.json` plus
`index.json`. Pick-urile le scrie selectorul multi-piață; `reviewPanel
--pipeline=<dir>` refuză să pornească fără gate complet și cere, pentru fiecare
candidat al matricei lipsă din pick-uri, motivul selectorului din
`selector-<data>.json` (`explainUnpicked`). `--no-pipeline` doar explicit.
Cotele pe goluri citite la casă intră prin `data/external/odds-<data>.json`.

**Bet365 din 5DollarFootballAPI** (`src/lib/fiveDollar.js`,
`src/bot/fiveDollarCheck.js`, `scripts/fiveDollarOdds.js`). Cheia e
`FIVE_DOLLAR_APIKEY` (cu doi de L, așa e setată în env; vechiul `FIVE_DOLAR_APIKEY` e
acceptat ca rezervă). Planul Free are **60
de cereri/oră pe tot contul** și acoperă doar top-5 ligi. De aceea scriptul
rulează doar pe lista scurtă de după motor (sita + legurile, max. 8 meciuri):
~10 cereri, cache pe disc și oprire singură la `--max-calls`, la rezervă sau la
429. Aduce piața pe Over/Under și BTTS plus mișcarea cotei de la deschidere.
Efectul e la fel de prudent ca la scores24 (`BET365_DRIFT`,
`BET365_NOT_FAVOURED`).

**PlayerElo** (`src/lib/playerElo.js`, `src/bot/playerEloCheck.js`,
`scripts/playerElo.js`). Cheia e `PLAYERELO_API_KEY`. Cota e **500 de cereri pe
LUNĂ**. `/v1/usage` e gratuit, iar bugetul zilei e (rămase − 20) / zile rămase,
max. 8. Rulează tot doar pe lista scurtă. Predicția per meci se cere doar cu
echipele anunțate sau pentru legurile pe goluri. E un model, nu o piață: estimarea
provizorie dă doar note; doar lineup-based sub 40% dă `PLAYERELO_LINEUP_AGAINST`
(downgrade). OpenAPI-ul nu publică schemele, deci normalizatorii acceptă mai
multe nume de câmpuri și semnalează `format_warning` când nu recunosc nimic.

**ProphitBet Lab, modelele comune** (`src/bot/labCheck.js`, `src/lib/labStore.js`, spec 008, Pasul 1c;
PredictCamp 196, din 31 dec 2026). 22 de modele 1X2, aceleași pe toate ligile, în două roluri:

- **`anchored` (11)** pornesc de la cotă: la nivelul pieței, calibrate, **fără avantaj sigur**. Mediana lor pe
  rezultat, readusă la suma 1, e sursa `market_lab` din matrice și selector și sursa `lab` din amestecul
  personalităților. Lângă piața de-vigată doar coboară și nu numără la „≥ 2 surse” (e aceeași cotă citită a doua
  oară); fără piață numără ca o sursă, dar nu deblochează o valoare. Nu ține loc de piața de-vigată la valoare (`MODEL_ONLY_EDGE` rămâne) și nu
  intră în votul de acord al modelelor.
- **`independent` (11)**, fără cotă, sunt sub piață: niciodată sursă de șansă. `summary.versus_market`
  (`above` / `below`) dă nota `LAB_INDEPENDENT_DISAGREES` și un motiv pro sau contra în fișă; `inside_noise` nu e semnal.

Motorul `/bets` rulează **fără** `lab` în amestec: șansa lui ajunge în dosarul orb al consiliului și plafonează lista
scurtă, deci ancoratele intră acolo o singură dată, ca `market_lab`. Amestecul cu `lab` e doar la personalități
(CLI, crawler, API HTTP).

Un model intră doar activ în `/lab/models` și arătat pe ligă (`shown`); ancoratele și calibrate, cu distanța față de
piață măsurată și nu sigur mai slabă. După start contează doar predicția `frozen`, emisă înainte de start. Liga vine
din `/lab/leagues` (nume → id, doar ligile cu modele arătate); ligile neacoperite nu costă cereri. Dacă
`/lab/leagues` nu răspunde, rămâne filtrul API-ului, care întoarce oricum doar modelele arătate pe ligă; după 2 căderi la rând
pe meci laboratorul face pauză 5 minute. `available: false`,
`models: []`, 404 și 422 = sursă lipsă, cu motiv, nu eroare. `/evaluation` nu se cere (22 de cereri, `n = 0`).

**Rolurile oarbe nu văd ancoratele** (conțin cota): blocul întreg e în `<detail>-lab.json` și îl citesc doar pașii
care au voie să vadă cote (`withLab`); `detail.lab` are numai mediana independentelor, fără comparație cu piața.
Nu da calea `-lab.json` consiliului, validatorilor, votanților sau SubQ. Doar 1X2, dublă șansă și DNB. Ponderile din
personalități sunt măsurate pe predicțiile live, cu prețul de-vigat ca proxy (spec 010, `BACKTEST.md`): doar forma-zilei a trecut regula (0.43); restul (0.10–0.15) au rămas
**neconfirmate**. Nu spune nicăieri că modelele bat piața.

| `GET` | Ce întoarce |
|---|---|
| `/lab/models` | cele 22 de modele: `id`, `role`, `algorithm`, `status`, `calibrated`, `leagues[]` (`league_id`, `state`) |
| `/lab/leagues` | ligile: `league_id`, `name`, `models_shown`, pregătirea ligii |
| `/lab/models/{id}` | hiperparametri, split-uri, raportul de antrenare |
| `/lab/models/{id}/evaluation`, `/lab/calibration/{id}`, `/lab/backtests…` | evaluare pe meciuri decontate, calibrare, backtest (nefolosite de bot) |
| `/matches/{slug}/lab` | `models[]` (`role`, `probabilities {1,X,2}`, `market_distance`, `issued_at`, `frozen`) și `summary` pe rol |

## FootyStats din contractul 173 (`src/bot/footystats*.js`, `scripts/footystats.js`, spec 004)

13 rute noi în `src/dataFetcher.js` (`FOOTYSTATS_ROUTES`, verificate de `tests/footystatsContract.test.js` față de `specs/004-footystats-routes/contracts/public-api.openapi.yaml`). Botul folosește `/matches/{slug}/data` (xG pre-meci, PPG, potențiale, formă pe 3 ferestre, loturi), `/matches/{slug}/odds` (prețuri pe case) și lotul din ultimul meci al echipei. Fără cheie cu scope admin, răspunsul are `provider_fields: "admin_scope_only"` și nu are xG/cote/formă: blocul spune `available: false` cu motivul.

- **Scurgeri:** xG doar din snapshot dinainte de start (`verified`); cote doar `recorded_before_kickoff: true`, `fetched_at < start`, >1; media caselor = referință; formă respinsă dacă `last_match_at` lipsește sau ≥ start.
- **Lot estimativ** = starterii ultimului meci terminat (`estimated: true`, `caveats`). În alertă: `lineup_type: "last_xi"` (enumul schemei e închis) + `estimated`. Rotația exclude doar față de echipa oficială (`lineupRisk`: `watch` pe una neoficială).
- **Integrare fără server nou:** blocul stă în `detail.sheet.footystats` (`footystatsSheet`, max. 12 KB, fără chei `market*`), deci îl primesc consiliul, validatorii (nu e sursă obligatorie), votanții și SubQ. Cotele reale merg doar în `odds.offers` (`at` pe ofertă). Consumatori: `marketMatrix`, `marketSelector` (surse `lower_only`), `pickReasons`/`sieveReason`, `matchPipeline` (etapă opțională), `matchContext`, `council.js`. `tests/footystatsCoverage.test.js` urmărește un bundle prin toți; consumator nou = test nou acolo.
- **Prudență, ca scores24:** doar coboară / notează, niciodată `exclude`, nemăsurat pe istoric.
- **Rerulare zi:** `node scripts/withSecrets.js node scripts/bets.js rerun --date=YYYY-MM-DD --reason="…" --dry-run`, apoi fără `--dry-run` (`src/lib/rerun.js`; doar la cererea utilizatorului). Ordinea: validare → arhivare prin copiere în `data/archive/` → `open` pe generație nouă → stare activă (păstrează `with_subq`) → abandon vechea → ștergerea originalelor. Cu bilete publicate cere `--force`.

## Consiliul de agenți (`src/bot/council.js`, Pasul 3c-ter)

Pick-urile pornesc din **date**, iar cotele se atașează la final. În
`/speckit-bets-run`, dosarul consiliului îl dă serverul (`bets.js dossier`), din
pașii salvați, fără cote. Evoluția fiecărei echipe (`teamEvolution`: forma pe 10,
scorurile, tendințele, zilele de pauză și meciurile din 14 zile) intră prin
`push-detail`: `src/bot/teamData.js` citește `/teams/{slug}`, `/trends` și
`/stats?period=last10`, iar rezultatul pleacă în `payload.teams` (contract
1.0.7, `/detail/teams/home|away/…`). Echipa fără fișă (404) = `null` explicit;
altă eroare oprește pasul meciului. Votantul orb nu vede `teams` (regulă de
server). Boții PredictCamp și `ml-1x2` apar doar în dosarul vechi
(`council.js --dossier`). Trei agenți propun independent (runda 1), apoi discută
(runda 2). `mergeCouncil` păstrează ce susțin ≥ 2 din 3, iar `councilPicks` caută
cota abia acum. `mergePicks` le pune în `picks-<data>.json` lângă selector, apoi
trec prin panel (validatori, vot orb, buildere).

**Probabilitatea decide, cota informează** (cerința din 13 dec 2026, constituția
v1.0.0, principiul I). Consiliul, lista scurtă, panelul și builderele aleg pe
șansă și pe acord; nicio cotă (lipsă sau mică) nu exclude un pick. Fără cotă
reală, `withOdds` (`src/bot/council.js`) derivă una estimată `1/prob`, marcată
`odds_source: "estimată"` / `odds_estimated: true` și notată pe leg. Valoarea (EV)
rămâne doar pe cote reale. Serverul trebuie să accepte `odds: 0` în shortlist.

**Lista scurtă (max. 6).** Consiliul propune zeci de candidați; la panel și în
buildere merg doar cei din `shortlist-<data>.json` (`shortlistCouncil`): acord
3/3, șansă ≥ 78%, un pick pe meci (rezultatul întâi), plafon
pe tip (3 rezultat / 2 Sub / 2 Peste / 1 altele). Sortarea e pe **clasa de date** (spec 005):
`shortlistCouncil(picks, { tiers })` pune întâi clasa (A…D) printre candidații aflați la
cel mult `tier_window_pp` (10 pp, din `config/data-tiers.json`) de cel mai bun, apoi șansa;
fără `tiers` ordinea e doar pe șansă. Nu mai există niciun bonus de ligă și nicio listă de prefixe de ligi majore:
nicio ligă nu e „majoră” după nume, doar după datele măsurate. Plus 2 rezerve. Aceeași linie
(ex. „Under 4.5") cel mult o dată pe listă (`sameSelection`). `reviewPanel --all` ignoră lista,
explicit. `bets.js push-shortlist|slip-options --detail=<detail.json>` și `council.js --merge
--detail=` calculează clasele.

**Clasa de date** (`src/bot/dataTier.js`, `config/data-tiers.json`, `scripts/dataTiers.js`,
spec 005). Fiecare meci primește un scor 0–10 din ce date există efectiv (granular calibrat,
FotMob oficial, câte surse pe 1X2, cotă reală, Bet365, xG verificat, presă, Lab / ml-1x2) și o
clasă A/B/C/D după cuartilele înghețate din `config/data-tiers.json` (recalibrare doar cu
`--calibrate --write --force`). O ligă are clasă doar cu ≥ `min_league_matches` (3) meciuri
măsurate; altfel „insuficient". Clasa ordonează, nu exclude: un meci D rămâne în tabele cu
sursele lipsă și motivul.

**Toate opțiunile de bilete** (`src/bot/slipOptions.js`, `bets.js slip-options --markdown`, cerința din 20 dec 2026): lista scurtă (max. 6, plafoane pe tip) dă cu 5 meciuri la vot un singur builder, iar utilizatorul vrea toate variantele. După `slips`, prezentarea are cinci tabele: 1) biletele publicate pe server (validatori + vot orb), 2) toate pariurile care au trecut de consiliu (3/3, ≥78%), 3) buildere în ținta 1.5–1.6, 4) aproape de țintă (1.3–1.5 / 1.6–1.8), 5) duble. Aceeași linie (ex. „Peste 1.5”) și același meci pot apărea în bilete diferite; într-un bilet meciurile sunt diferite, iar un leg apare în cel mult 3 bilete pe tabel. Doar Tabelul 1 e votat; restul sunt marcate „fără vot orb”, nu se trimit serverului, cota estimată e notată „est.”.

**Fișa fiecărui pariu** (`src/bot/legCards.js`, `bets.js slip-options --detail=<detail.json> --markdown`, cerința din 21 dec 2026). Serverul acceptă max. 6 + 2 rezerve și un rând pe meci la lista scurtă, deci doar ele trec prin validatori și vot orb. Restul pariurilor care au trecut de consiliu nu dispar: fiecare primește un rând cu șansa pe surse, granular (n, calibrat, interval), motive pro / contra din date, **nota de încredere** (ridicată / medie / scăzută, cu motiv) și motivul pentru care nu e la vot sau a fost respins (șansă, cotă, prag 1/cotă). Nota descrie, nu schimbă șansa și nu scoate pariul din tabele.
Fișa (spec 005) adaugă `data_tier`, `data_missing[]`, `vote_state` (`confirmat` / `respins_la_vot` / `esuat_la_validare` /
`fara_vot_orb`), `threshold_note` și `why.retained` (pariul reținut în locul lui, cu șansa din consiliu: „80% față de 85%").
FR-023: șansa și pragul apar împreună; cu cotă reală pragul e 1/cotă, fără cotă reală 50% („prag diferit: cotă reală vs fără cotă").
`bets.js slip-options --markdown` scrie **raportul zilei** (`src/bot/dayReport.js`, secțiunile din
`specs/005-data-led-weighing/contracts/report-sections.md`) și exportul integral în `data/reports/<data>/`; `scripts/dayReport.js`
îl reface dintr-un fișier, fără rețea. `compose-slips` publică doar bilete cu toate legurile confirmate la vot (FR-021); restul merg în
`.bets/tmp/slips-unvoted.json`, cu motivul.

**Builderele țintesc cota 1.5–1.6, min. 3 leguri pe piețe diferite, cu motive din date** (cerința din 12 dec
2026). `buildSafeBuilders(legs, { targetOdds: [1.5, 1.6], minLegsPerBuilder: 3, distinctMarkets: true })` alege combinația de
2–3 leguri pe meciuri diferite, cu cota în țintă și cea mai mare șansă (−3pp
pe leg neconfirmat la comparație; pool-ul pe meciuri, max. 3 linii pe meci). Aceeași
linie apare cel mult o dată pe builder. `reviewPanel` folosește ținta implicit
(`--target=off` o oprește). Fiecare leg primește `reasons[]` (max. 10) și
`cautions[]` din `src/bot/pickReasons.js`, fără LLM, doar cifre din fișă,
consiliu, panel și presă. Ce e împotrivă merge la `cautions`. `sieve[]` explică
de ce fiecare pick a ajuns la vot. `--markdown` scoate ambele tabele, care se
prezintă în chat.

**Același meci și identitatea echipei** (secțiunile 3–4 din instrucțiunile
proiectului). `selectMarkets` dă `same_match[]`: rezultat + goluri pe același
meci (`src/bot/sameMatch.js`). Șansa vine din matrice, ca minim motor / propriu,
cu cota minimă; nu intră în picks. `classifyFallback(…, { marketFair })` dă
`FALLBACK_SUSPECT_IDENTITY` (notă) când echipa e pe fallback DC, deși piața îi
dă ≥ 55%: posibil `team_id` duplicat.

**Ce s-a schimbat după 12 dec 2026** (ambele buildere pierdute; analiza pe
188 de pick-uri: sigurele 87–89% față de ~82% estimat, valoarea 5/15, ROI −32%):
- șansa consiliului e plafonată la modele (`modelProbs`: motor + propriu);
- `--merge` recitește statusul (`src/bot/matchStatus.js`): CANCELLED / POSTPONED
  ies. La reglare, un meci ne-FINISHED e „nerezolvat", nu „void" (`settleBlock`).
  Corvinul – Botoșani era CANCELLED în PredictCamp, deși s-a jucat 2–1;
- în buildere, un leg ne-`confirmed` costă 3pp la comparația combinațiilor (`buildSafeBuilders`);
- valoarea cere piața de-vigată în surse și șansă ≥ 40% (`MODEL_ONLY_EDGE`,
  `VALUE_LOW_PROB`, doar pe valoare; sigurul nu e atins).

## Registru de rute, acoperire, combinații (spec 005)

- **Registrul de rute** (`config/route-registry.json`, 81 de intrări: 51 de unelte de date + 30 de rute `/bets`; `config/api-tools.snapshot.json` = lista API comisă). Fiecare rută are grup, decizie
  (`keep` / `integrate` / `probe` / `ignore`, cu motiv), `consumer` și `source_role` (`lower_only` doar coboară, `info` doar se afișează). `node scripts/routeRegistry.js --check` pică la rută neclasificată,
  dispărută, fără consumator sau fără client exportat din `src/routes/sources.js`; `--probe` măsoară disponibilitatea pe ligi (cache pe disc, plafon de cereri). Rută nouă în API = rând nou aici, nu în cod.
- **Clienți și colectare** (`src/routes/sources.js`, `src/bot/routeCollect.js`): doar rutele `integrate` fără fetcher în `dataFetcher.js`. `matchDetail.js` colectează per meci (`detail.routes`, ~5 cereri; `--no-routes` le oprește; rutele pe echipă `get_team_players` / `get_team_squad` / `get_team_standings` / `list_team_matches` nu se mai colectează din 21 dec 2026, iar `routesSheet` comprimă arbitrul și sezonul ligii ca toate rutele să încapă în 12 KB)
  și o dată pe zi (`data/routes/<data>/routes-day.json`); `bets.js open` începe cu `preflightHealth`. În fișă ajung prin `routesSheet` (fără proză de piață, fără `market*`, 12 KB). `batch_simulations` și modelul propriu din λ
  sunt `lower_only` (nu numără la „≥ 2 surse”); arbitrul e `info`, doar `caution` pe cartonașe.
- **Matricea de acoperire** (`src/bot/coverageMatrix.js`, `scripts/coverage.js`, `scripts/runFeatures.js` extrage trăsăturile din `history`): pe familii de piețe, câte rânduri au ≥ 2 surse, cotă reală, siguri, valoare. Familiile fără a doua
  sursă (goluri pe echipă, reprize, cornere, cartonașe, DNB) sunt „informativ, fără confirmare”, nu confirmare. Lipsa `config/market-allowlist.json` se spune în raport.
- **Combinații** (`src/bot/combos.js`, `src/bot/comboInputs.js`): pe același meci șansa vine din matricea DC (nu din produs), cu nota de corelație; 4–5 leguri pe meciuri diferite au șansa din produs. Rotația masivă (scores24) sau riscul `high`
  scoate combinația. Cota e estimată (`est.`), nu se trimit serverului. Dacă pool-ul e prea mare se combină cele mai probabile leguri și tabelul spune câte din câte.
- **Propuneri pentru server** (P1–P4) sunt în `specs/005-data-led-weighing/contracts/server-extension.md`: propunere, nu implementare.

## Builderele PredictCamp (spec 006)

`matchDetail.js` scrie, după fișă, `<detail>-builders.json`: pe fiecare meci perechea PredictCamp (două selecții, șansă combinată, preț de referință) sau
motivul pentru care lipsește (`src/bot/matchBuilders.js`; un apel `/builders` pe zi, iar prima cădere oprește apelurile pe meci). E **o singură sursă**, în care piața are cea mai mare pondere: nu numără la „≥ 2 surse", nu e vot, nu
intră în bilete și nu stă în `detail.json`, a cărui cale o primesc și rolurile oarbe: consiliul, validatorii, votanții și SubQ nu îl văd. Apare doar în **secțiunea 11** din raportul zilei, cu
EV-ul la prețul de referință (și când e negativ), cu „nevalidat încă" cât timp testul final al modelului are 0 buildere și cu legurile comparate cu matricea
noastră („de acord" nu e o confirmare independentă). Șansa combinată e cea din API, niciodată produsul legurilor. Nu confunda aceste perechi cu builderele
noastre 1.5–1.6 din `slip-options`.

Ultima citire dinainte de start rămâne în `data/builders/` (local); `scripts/builders.js settle` o reglează din statistica oficială, iar `report` arată
rata observată față de cea declarată. Un verdict diferit de `builder.result` se raportează și nu se numără.
Un meci mutat cu peste o oră rămâne nerezolvat („reprogramat"), iar un builder retras înainte de start nu se reglează. O citire căzută nu schimbă nimic din ce e scris.

## Predicțiile boților în `/bets` (spec 011, informativ)

`matchDetail.js` scrie `<detail>-bots.json` (`src/bot/botTable.js`, `src/bot/botSources.js`, `src/lib/crawlerStore.js`): pe (bot, meci) ultima predicție a
crawler-ului cu `computed_at` < start, citită fără scriere (pe server din disc, altfel prin SSH). Dacă lipsește vreun bot și meciul n-a început, **toți 7** se
calculează pe loc, fără salvare; altfel „lipsește”, cu motiv. `--no-bots` sare colectarea; o cădere nu oprește fișa.

- **Dosarul** primește prin `push-detail` doar `sheet.bots` (`blindBlock`): șansele 1/X/2 reconstituite din λ și Elo (`src/bot/blindBots.js`), fără `lab`,
  `predictcamp` și `ml`, direcția, acordul și media. Nicio cotă, valoare, EV, încredere sau alegere. `bets.js post council|vote` refuză dovezi de sub
  `/detail/sheet/bots`; SubQ nu îl primește.
- **Raportul**: secțiunea 12, cu alegerea, 1/X/2, încrederea, valoarea, EV-ul și acordul N din 7. Nu da calea `-bots.json` rolurilor oarbe: are prețul.
- **Fără pondere.** Măsurat cu reguli fixate dinainte (`BACKTEST.md`): la acordul și media boților nu s-a găsit informație peste preț. Un test arată că matricea,
  lista scurtă și biletele sunt identice cu și fără boți. 7 din 7 nu sunt 7 păreri independente.

## Selector multi-piață (`--markets=all`)

`src/bot/marketSelector.js` + `src/models/corners.js` + `src/models/handicap.js`
+ `src/bot/marketValidation.js` + `scripts/marketSelector.js`.

Pe fiecare meci evaluează 1X2, dubla șansă, DNB, handicapul asiatic (liniile
±1.5 / ±2.5), golurile 0.5–4.5, totalurile pe echipă, BTTS și cornerele
7.5–12.5. Scoate **sigurul** (cea mai strânsă linie ≥ 80% pe familie) și
**valoarea** (cotă reală, EV > 0, cota ≥ `minOdds`).

- **Probabilitatea e minimul surselor:** motorul (matricea DC), calculul
  propriu (Poisson din mediile acasă/deplasare), granularul calibrat, piața
  de-vigată și modelul de cornere. Granularul brut doar coboară. E a doua
  sursă doar lângă una care confirmă. Un candidat cere **≥ 2 surse**.
  Dezacordul ≥ 15pp e `downgrade` (Benfica −1.5: 78% vs 41%).
- **În cupe** (ligi diferite) calculul propriu nu intră pe piețele de
  rezultat, ci doar pe totaluri.
- **Excluderi ca în motor:** goluri fără granular utilizabil, linia
  calibrată sub 50%, fallback DC dublu și rotația masivă. Rotația scoate orice
  piață de rezultat pe echipa aceea, inclusiv AH și DNB.
- **Cotele vin doar din surse reale:** `market_odds` 1X2, dutching din 1X2
  pentru 1X / X2 / 12 / DNB (prețul se poate replica împărțind miza), Bet365
  pe Peste/Sub și BTTS (`over_under_odds` / `btts_odds`) și cotele citate de
  scores24. Fără cotă, `odds: 0`, iar pick-ul nu intră la valoare.
- **Handicap:** linia e a părții alese (`AH 2 +1.5`). `prob_eq` = A / B din
  EV = o·A − B, deci pe liniile .5 e chiar P(câștig). Cota corectă e B / A.
- **Cornere:** binomial negativ pe echipă (dispersia 1.25), shrinkage cu k = 8
  spre media 5.3 / 4.6. Parametrii **nu sunt calibrați**.

**Ce e validat (gating la valoare).** O piață nouă intră la „valoare" doar cu
walk-forward pe cote de închidere: n ≥ 200, CLV > 0 și ROI > 0. Intrarea
corespunzătoare se pune în `config/market-allowlist.json`, iar `isPromoted`
o verifică. Până atunci piața e `UNVALIDATED_MARKET` (`downgrade`):

| Piață | Stare | Dovadă |
|---|---|---|
| 1X2, dublă șansă, Peste/Sub, BTTS | existente (cum erau în motor) | niciuna nu are PASS walk-forward (O/U 2.5: 0/66); DC −1.4% ROI |
| handicap asiatic | **nevalidat** | 0 PASS din 19 slice-uri |
| DNB, totaluri pe echipă, cornere | **nevalidat** | nemăsurate (cornerele nu sunt în replay) |

O piață nevalidată poate fi **leg sigur** (trece prin panel), dar valoarea ei
rămâne în `value_unvalidated` (umbră). Se arată și se măsoară, nu se joacă
ca valoare. `reviewPanel` o mută singur acolo, după `unvalidated: true` din
`picks-<data>.json`.

Fluxul: `betslips --markets=all` → `matchDetail` → scores24 / 5Dollar →
`marketSelector --write` scrie `picks-<data>.json` → panelul. Grila de vot o
dă `reviewPanel --grid`.

## A doua opinie SubQ (`--with-subq`)

`/speckit-bets-run --with-subq` adaugă pasul `subq` între `markets` și `council1`
(`scripts/subq.js`, `src/bot/subq.js`, specs/003-subq-advisory). SubQ Snap și
Savant primesc datele fără cote și fără pick-uri; rezultatul ajunge în
`detail.sheet.subq` pe jumătate din meciuri (restul: control; `--subq-all` pe
toate). E informativ: nu intră în probabilitate, listă sau decizie și nu e
dovadă. Cheia: `SUBQ_API_KEY`, local din secret-manager `dosarjust/prd`.

## Comenzi

```bash
npm run upcoming                                   # meciuri în fereastra 2–48h
node src/cli.js predict <slug> --odds=2.10,3.40,3.60
node src/cli.js compare <slug> --odds=1.30,5.5,9.0 # toate personalitățile
node src/cli.js bots
npm run crawler                                    # generează + salvează predicții
npm run settle                                     # atașează rezultatele reale
npm run report                                     # leaderboard acuratețe/ROI
npm run bets -- --hours=48 --markdown              # bilete (motorul pentru /bets)
node scripts/betslips.js --hours=12 --hours-min=0 --markets=all > r.json   # + selectorul multi-piață
node scripts/marketSelector.js --report=r.json --detail=d.json --external=s24.json --date=YYYY-MM-DD --write
node scripts/dataTiers.js --features=f.json --markdown   # clasa de date pe meci și profilul pe ligă
node scripts/routeRegistry.js --check              # registrul de rute vs lista API și clienții
node scripts/coverage.js --features=f.json --markdown  # acoperirea pe familii de piețe
node scripts/dayReport.js --funnel=<fișier> --markdown # raportul zilei, offline
node scripts/withSecrets.js node scripts/builders.js collect --detail=<detail.json>  # recitește builderele PredictCamp înainte de start
node scripts/builders.js show --detail=<detail.json> [--pipeline=data/pipeline/<data>]   # secțiunea 11, fără rețea
node scripts/withSecrets.js node scripts/bots.js collect --detail=<detail.json>   # predicțiile celor 7 boți; `show` = secțiunea 12, fără rețea
node scripts/withSecrets.js node scripts/builders.js settle   # reglarea builderelor; `report` = declarat față de observat
npm run backtest -- --refit --limit=200            # walk-forward Dixon-Coles
npm run serve                                      # HTTP API pe PORT (3081)
./scripts/deploy.sh                                # deploy pe 62.171.157.32
```

## Capcane de operare

- **Rulează scripturile direct, nu prin `npm run`**, când parsezi ieșirea: npm
  scrie bannerul (`> predictbot@0.1.0 settle`) pe stdout și strică JSON-ul.
  `node scripts/settle.js | jq` ✅ — `npm run settle | jq` ❌.
- **Log-urile merg pe stderr**, la toate nivelurile. stdout e doar pentru
  rezultatul programului.
- `npm test` folosește `node --test tests/*.test.js` — globul intern al `--test`
  există doar din Node 22, iar serverul are Node 20.

## Reguli

1. **Teste pentru orice modificare.** Matematica se testează cu valori analitice
   cunoscute, nu cu snapshot-uri.
2. **Nu chema rețeaua din teste.** Folosește fixture-ul.
3. **Probabilitățile trebuie să însumeze 1.** Există teste pentru asta în fiecare model.
4. **Serverul e partajat.** PredictBot trăiește în `/var/www/predictbot`, pe portul
   **3081**, cu procese PM2 proprii (`predictbot-api`, `predictbot-crawler`).
   Nu atinge DosarJust, SEAP, pretbox sau PredictCamp. Detalii de conectare,
   harta porturilor și pașii de deploy: **[.claude/server.md](.claude/server.md)**.
5. **Secretele nu se commit-ează.** Pe local cheile se iau de pe server: `node scripts/withSecrets.js <comandă>` (secret-manager `predictbot/prd`, vezi `.claude/server.md`). Cheia PredictCamp (`PREDICT_KEY` / `PREDICTCAMP_API_KEY`) trăiește doar în
   `/var/www/predictbot/.env` (chmod 600) și în `.env`-ul local.
6. Commit: `tip(modul): descriere` — ex. `feat(models): adaugă Glicko-2`.

## `/speckit-bets-run` — fluxul /bets impus de server

Același flux, în 20 de slice-uri Spec Kit (`extensions/bets/`, generate de
`build.py --install`, care repară și căile rescrise de instalare).
Fiecare pas se salvează prin `scripts/bets.js` în API-ul PredictCamp
`/api/public/v1/bets` (contract: `specs/001-bets-pipeline/contracts/`). Serverul
ține ordinea, voturile sigilate, decizia și biletele; `scripts/hooks/betsGuard.js`
(în `.claude/settings.json`) nu lasă turul să se încheie cu rularea neterminată.
`/bets` rămâne până după o zi rulată în paralel; atunci se scot `--no-pipeline`,
`--no-status-check`, `--no-lab`, `--all`, `--target=off` și SKILL-ul vechi.
