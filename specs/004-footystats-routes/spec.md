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
- **R2** 404 pe aceste rute nu e eroare de flux (`null` explicit, ca la `teamData`); orice altă eroare oprește pasul meciului.
- **R3** Scope: cheia noastră e `admin` (primește `provider_raw` și câmpurile de furnizor). Fără scope admin, răspunsul vine cu
  `provider_fields: "admin_scope_only"` și fără xG / cote / formă: atunci blocul meciului e `unavailable` cu motivul, nu gol tăcut.

**Datele pre-meci (doar ce se știa înainte de start)**
- **R4** xG pre-meci: `xg.prematch_home/away` și `prematch_source`, doar dacă vin dintr-un `prematch_snapshots[]` cu
  `fetched_at` < start, sau din rândul meciului dinainte de start. `xg.home/away` (post-meci) nu intră niciodată într-o analiză pre-meci.
  Același lucru pentru `ppg` și `potentials` (cel mai recent snapshot dinainte de start).
- **R5** Forma pre-meci: ferestrele 5 / 6 / 10 din `team_form` (overall, plus acasă / deplasare cum vin), cu cheile curate:
  PPG, goluri date / primite, xG pentru / împotrivă, BTTS %, Peste 2.5 %, porți nule %, colțuri. `as_of` și `last_match_at`
  rămân pe fiecare fereastră. Dacă `last_match_at` e după start, fereastra se respinge (scurgere de viitor).
- **R6** Cotele: `average[]` din `/matches/{slug}/odds` pe piețele pe care le folosește fluxul (1X2, dublă șansă, Peste/Sub
  0.5–4.5, BTTS) și prețul fiecărei case pe 1X2 / Peste-Sub / BTTS. Doar rânduri cu `recorded_before_kickoff !== false`, preț > 1,
  fiecare cu `at = fetched_at`. Cotele ajung doar în pasul `odds` și în matricea de piețe; **nu** intră în dosarul consiliului,
  al validatorilor și al votanților orbi, nici la SubQ (constituția I; consiliul pornește din date).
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
- **R12** Flag-uri: `footystatsCheck` (xG contrazice favoritul / liniile de goluri; formă PPG contrară; lot estimat cu absențe
  cheie față de ultimul meci) cu `severity: note | downgrade`, niciodată `exclude`: sursa nu e măsurată pe istoric.
- **R13** `pickReasons` adaugă motive (xG, formă, lot estimat) și `cautions` (contra), fără LLM; `sieveReason` le arată.
- **R14** Cotele reale FootyStats intră în `collectOdds` (`source: footystats:<casa>` / `footystats:medie`) ⇒ `oddsStep`, matricea,
  EV și „cea mai bună cotă reală". Cotele estimate rămân estimate; cele FootyStats nu sunt niciodată `estimated`.
- **R15** Lotul estimativ e baza de rotație când FotMob n-are `last_xi`: `alert.lineup` primește blocul cu `lineup_type`
  `estimated_previous_match`, iar `lineupRisk` îl poate folosi ca `baseline` (cu `estimated` în ieșire). `matchContext`
  („formația și forma") îl citește. Rotația ≥ 5 față de un lot estimat are aceeași regulă, dar cu `basis: estimated` în motiv.
- **R16** Un test de acoperire (`tests/footystatsCoverage.test.js`) pornește de la un singur bundle și verifică, pe rând, fiecare
  consumator din R9–R15. Dacă se adaugă un consumator nou de fișă (de ex. alt script care citește `detail`), testul de acoperire
  trebuie extins; lista consumatorilor e în plan.

**Rerularea unei zile**
- **R17** `bets.js rerun --date=YYYY-MM-DD --reason="…" [--slugs=a,b] [--fresh]` (doar la cererea utilizatorului, ca `abandon`):
  închide rularea ne-terminată a zilei (`abandon` cu motiv; cele `closed` / `abandoned` nu se ating), arhivează local
  `data/external/*-<data>*.json` și `data/pipeline/<data>/` în `data/archive/<data>-run<N>/`, șterge cache-ul FootyStats al zilei
  (`--fresh`) și deschide o rulare nouă pe aceeași fereastră (cheia de idempotență cu generație nouă). Rularea veche rămâne
  citibilă cu `--run=N`; biletele deja publicate nu se șterg.
- **R18** `/speckit-bets-run` documentează `--rerun=<data>` și trece cererea prin `rerun`; garda `betsGuard` rămâne valabilă.

**Flux și livrare**
- **R19** Slice-urile `detail` și `odds` rulează `footystats.js` și trimit cu `--footystats=`; `engine`, `markets`, `shortlist`, `slips` citesc
  același fișier. Textele skill-urilor și `CLAUDE.md` spun explicit unde se folosesc datele (consiliu, validatori, voturi, SubQ).
- **R20** Review în runde separate (spec, cod, pregătire de producție), fiecare cu agent independent, unul câte unul, până la `CLEAN`.
  Teste pe rând (regula „un singur proces de test"). Merge pe `main`, apoi `./scripts/deploy.sh`.

## Ce nu e în scop
- Niciun pas nou pe server (`/api/public/v1/bets` nu se schimbă): datele merg în `detail.sheet` (obiect liber) și în `odds.offers`.
- Nicio schimbare de probabilitate pe model (Dixon-Coles etc.) și niciun prag nou; FootyStats e sursă de **prudență**, ca scores24,
  până se măsoară pe istoric (`config/market-allowlist.json` rămâne neatins).
- `/fs/players`, `/fs/referees`, `/fs/managers`, `/fs/countries`, `/fs/leagues`, `/leagues/*`, `/fs/seasons|matches|teams` au client + test
  de contract, dar fluxul le folosește doar punctual: arbitrul meciului (`get_fs_referee`, o dată pe meci, în fișă) și clasamentul calculat
  al sezonului (`get_league_season`, pentru miza din `matchContext`) rămân opționale (`--with-referee`, `--with-table`).
