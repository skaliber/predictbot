# Spec 004: cele 13 rute FootyStats din contractul PredictCamp, în tot fluxul /bets

**Stare:** în lucru (20 dec 2026). Planul: [plan.md](plan.md). Taskurile: [tasks.md](tasks.md).
**Contract:** [contracts/public-api.openapi.yaml](contracts/public-api.openapi.yaml) = copia exactă (md5 `a591546d…`) a
`specs/173-footystats-history-source/contracts/public-api.openapi.yaml` din PredictCamp, în producție (`origin/main`, 20 dec 2026).
Orice schimbare a contractului se copiază din PredictCamp, nu se editează aici; testul de contract pică dacă fișierul și clientul se despart.

## Cererea (utilizatorul, 20 dec 2026, cuvânt cu cuvânt)

> integrează noul contract predictcamp specs/173-footystats-history-source/contracts/public-api.openapi.yaml care e în prod;
> aici trebuie să integrezi în flow 13 rute noi cu cote, xG și formă pre-meci. să incluzi și lotul din meciul precedent ca lot
> estimativ pentru meciurile ce urmează să fie analizate; să treci prin review să iasă clean, să faci deploy și să permiți cu
> flow-ul rerularea unei zile dacă este necesară. [...] te duci până în prod și merge în main.
> și să le integrezi în sitele de decizie și la consiliu și context la SubQ, peste tot aceste date să nu fie scăpate.

## Cerințe

**Clientul (13 rute, una la una cu contractul)**
- **R1** `src/dataFetcher.js` are câte o funcție pentru fiecare dintre cele 13 `operationId` (`get_match_data`, `get_match_odds`,
  `get_team_data`, `get_league`, `get_league_season`, `get_fs_match`, `get_fs_team`, `get_fs_season`, `list_fs_leagues`,
  `list_fs_countries`, `get_fs_player`, `get_fs_referee`, `get_fs_manager`), cu calea și parametrii din contract (`page`/`per_page`
  la `get_fs_season`; id-ul ligii publice e text; `fsSeasonId` întreg). Un test citește YAML-ul și pică dacă o cale sau un
  `operationId` nu are funcție, ori dacă clientul cheamă o cale care nu e în contract.
- **R2** 404 pe `/matches/{slug}/data` sau `/odds` e normal (meci îndepărtat, neingerat): intrarea meciului e `ok: false` cu motivul,
  fișa poartă `footystats: { available: false, reason }` și pasul `detail` continuă. Orice altă eroare (5xx, 400) oprește pasul meciului.
- **R3** Scope: cheia noastră e `admin` (primește `provider_raw` și câmpurile de furnizor). Fără scope admin, răspunsul vine cu
  `provider_fields: "admin_scope_only"` și fără xG / cote / formă: atunci blocul meciului e `unavailable` cu motivul, nu gol tăcut.

**Datele pre-meci (doar ce se știa înainte de start)**
- **R4** xG pre-meci: se acceptă ca sursă de decizie doar din `prematch_snapshots[]` cu `fetched_at` < start (ultimul). Fără snapshot,
  `xg.prematch_home/away` din rândul meciului se arată (`source: "match"`), dar cu `verified: false`: nu intră în `footystats_xg`, fiindcă nu are oră.
  `xg.home/away` (post-meci) nu intră niciodată; xG ≤ 0 = nenregistrat. La fel `ppg` și `potentials` (ultimul snapshot dinainte de start).
- **R5** Forma pre-meci: ferestrele 5 / 6 / 10 din `team_form`, cu lista exactă de chei din `FORM_KEYS` (matches, PPG, goluri date / primite,
  xG pentru / împotrivă, BTTS %, Peste 2.5 %, porți nule %, colțuri), `overall` și `venue` (terenul echipei). O fereastră cu `last_match_at` ≥ start
  sau `null` se respinge cu motiv (`form.rejected[]`); formele sunt „acum" (`as_of`), nu point-in-time, și se spune.
- **R6** Cotele, doar reale și bune de pariat: prețul fiecărei case (`bookmakers[]`) pe `FT Result`, `Goals Over/Under` (liniile 0.5–4.5) și
  `Both Teams To Score` (whitelist exactă: „1st Half Goals" etc. nu trec), cu `recorded_before_kickoff === true`, `fetched_at` < start și preț > 1.
  Se trimit casele de referință (bet365, Pinnacle) și cea mai bună cotă dintre case, fiecare cu `at = fetched_at` al rândului (`oddsStep` primește
  `at` pe ofertă). `average[]` e preț de referință, nu preț de pariat: nu intră în `offers`, nu dă EV și nu e „cea mai bună cotă reală";
  se păstrează în fișier (`reference`) pentru afișare. Plafon: ≤ 3 oferte pe selecție. Cotele ajung doar în pasul `odds` și în matrice;
  **nu** intră în dosarul consiliului, al validatorilor și al votanților orbi, nici la SubQ (constituția I).
- **R7** Lotul estimativ: pentru fiecare echipă, XI-ul din ultimul ei meci terminat (`/teams/{slug}/stats?period=last5`, `matches[0]`,
  apoi `/matches/{slug}/data`, `lineups.<parte>.starters`), cu numele, tricoul, meciul sursă (slug, data, competiția, scorul),
  zilele de pauză, banca, schimbările făcute și cartonașele roșii din acel meci. Marcat `lineup_type: "estimated_previous_match"`
  și `estimated: true`. E estimare, nu echipă oficială: nu înlocuiește FotMob / scores24 și nu primește niciodată
  `confirmed`. Dacă ultimul meci e din altă competiție (cupă) sau dacă are < 11 titulari, se spune în `caveats[]`.

**Peste tot, nimic scăpat**
- **R8** Un singur fișier, `data/external/footystats-<data>.json`, scris de `scripts/footystats.js`; de acolo îl citesc toți.
- **R9** Fișa (`matchDetail`) poartă blocul `footystats` fără cote; `detailStep` îl trimite în `payload.sheet` ⇒ ajunge în dosarul
  consiliului (runda 1 și 2), la validatori și la votanții orbi (dosarul vine de la server din pașii salvați).
- **R10** SubQ: `buildInput` îl primește prin același `detailStep`; testul verifică liniile `/detail/sheet/footystats/...` în intrarea SubQ,
  și că nicio cotă nu a intrat.
- **R11** Sitele de decizie: `sourceProbs` primește două surse noi, `footystats_xg` (Poisson din xG pre-meci) și `footystats_potentials`
  (procentele FootyStats pe Peste/Sub/BTTS). Ca scores24 și granularul brut, **doar coboară**: sub minimul celorlalte surse
  contează în `prob_eval`, dar nu confirmă singure și nu numără la „≥ 2 surse". Dezacord ≥ 15 pp ⇒ `downgrade` cu cod
  (`FOOTYSTATS_DISAGREES`). Nu se schimbă niciun prag existent (78 %, 80 %, EV).
- **R12** Flag-uri (`footystatsCheck`): xG contrazice favoritul / liniile de goluri; PPG contrar; lot estimat cu pauză scurtă, roșu sau altă competiție.
  `severity: note | downgrade`, niciodată `exclude`: sursa nu e măsurată pe istoric. Singura excluderea din familia asta rămâne cea de rotație
  ≥ 5 (R15), și doar cu lot **oficial** observat.
- **R13** `pickReasons` adaugă motive (xG, formă, lot estimat) și `cautions` (contra), fără LLM; `sieveReason` le arată.
- **R14** Cotele reale FootyStats intră în `collectOdds` (`source: footystats:<casa>` / `footystats:medie`) ⇒ `oddsStep`, matricea,
  EV și „cea mai bună cotă reală". Cotele estimate rămân estimate; cele FootyStats nu sunt niciodată `estimated`.
- **R15** Lotul estimativ e doar **bază de comparație**: când FotMob n-are `last_xi`, `alert.lineup` primește XI-ul estimat cu `lineup_type: "last_xi"`
  (enumul schemei de alertă e închis; `estimated` și `basis: "footystats_previous_match"` rămân în `sheet.footystats.estimated_lineup`, unde `lineup_type` e
  `estimated_previous_match`). `lineupRisk` îl folosește ca `baseline`; rotația ≥ 5 exclude (constituția V) doar cu lot oficial observat la start − 55 min,
  niciodată pe estimat. `matchContext` („formația și forma") îl citește. Sursa lotului e un meci TERMINAT cu start înaintea meciului analizat; altfel `null`.
- **R16** Un test de acoperire (`tests/footystatsCoverage.test.js`) pornește de la un singur bundle și verifică, pe rând, fiecare
  consumator din R9–R15. Dacă se adaugă un consumator nou de fișă (de ex. alt script care citește `detail`), testul de acoperire
  trebuie extins; lista consumatorilor e în plan.

**Rerularea unei zile**
- **R17** `bets.js rerun --date=YYYY-MM-DD [--run=N] --reason="…" [--slugs=a,b] [--fresh] [--force] [--dry-run]` (doar la cererea utilizatorului):
  rularea veche se află din `.bets/active-run.json` sau din `--run=N` (nu există endpoint de listare); fereastra și domeniul vin din `api.status(N)`.
  Ordinea: (1) validări (`published` / `monitoring` cu bilete cer `--force`), (2) arhivare locală prin **copiere**, (3) `open` cu generație nouă
  (o cheie `…#<gen>`, care nu poate întoarce rularea veche; peste 9 generații = eroare), (4) `active-run.json` nou, cu `with_subq` / `subq_all` preluate,
  (5) abia apoi `abandon` pe cea veche dacă nu e `closed` / `abandoned`. Un eșec la (3) nu schimbă nimic. Fără `--fresh` se păstrează sursele de browser
  (`scores24-`, `odds-`, `news` etc.) și se arhivează doar `footystats-`, `data/pipeline/<data>/`, `picks-`, `shortlist-`; cu `--fresh`, tot ce e al zilei.
  `data/archive/` e în `.gitignore`. Rularea nouă n-are documente: `rerun` dă cererea veche din `.bets/runs/<vechi>/spec.md`, iar pasul `docs` se reia.
- **R18** `/speckit-bets-run` documentează `--rerun=<data>` și trece cererea prin `rerun`; garda `betsGuard` rămâne valabilă.

**Flux și livrare**
- **R19** Textul pasului `detail` din `runDocs.js` se actualizează (nu apare pas nou: serverul respinge etape necunoscute). Slice-urile `detail` și `odds` rulează `footystats.js` și trimit cu `--footystats=`; `engine`, `markets`, `shortlist`, `slips` citesc
  același fișier. Textele skill-urilor și `CLAUDE.md` spun explicit unde se folosesc datele (consiliu, validatori, voturi, SubQ).
- **R20** Review în runde separate (spec, cod, pregătire de producție), fiecare cu agent independent, unul câte unul, până la `CLEAN`.
  Teste pe rând (regula „un singur proces de test"). Merge pe `main`, apoi `./scripts/deploy.sh`.

- **R21** Validatorii nu atestă FootyStats (`validation.json:sources_checked` e enum închis): `REQUIRED_SOURCES` rămâne neschimbat.
  Blocul `footystats` stă doar în `sheet` (nu în `payload.teams`, care are `additionalProperties: false`), are un plafon de 12 KB și nicio cheie `market*`.
- **R22** Rate limit: `footystats.js` folosește limiterul comun, `--max-calls` implicit 250, și citește `ratelimit-remaining` ca să se oprească singur.

## Ce nu e în scop
- Niciun pas nou pe server (`/api/public/v1/bets` nu se schimbă): datele merg în `detail.sheet` (obiect liber) și în `odds.offers`.
- Nicio schimbare de probabilitate pe model (Dixon-Coles etc.) și niciun prag nou; FootyStats e sursă de **prudență**, ca scores24,
  până se măsoară pe istoric (`config/market-allowlist.json` rămâne neatins).
- `/fs/players`, `/fs/referees`, `/fs/managers`, `/fs/countries`, `/fs/leagues`, `/leagues/*`, `/fs/seasons|matches|teams` au client + test
  de contract, dar fluxul le folosește doar punctual: arbitrul meciului (`get_fs_referee`, o dată pe meci, în fișă) și clasamentul calculat
  al sezonului (`get_league_season`, pentru miza din `matchContext`) rămân opționale (`--with-referee`, `--with-table`).
