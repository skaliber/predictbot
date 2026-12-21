# Cercetare (Faza 0): decizii pentru cântărirea pe date măsurate

Toate cifrele vin din [data/](data/) (rulările 1–26, 252 de meciuri, 34 de ligi). Nu mai există marcaje `NEEDS CLARIFICATION`.

## R1. Cum se calculează clasa de date a unui meci

**Decizie**: scor 0–10, suma ponderilor surselor prezente **pe acel meci**, apoi clasă din praguri absolute.

| Sursă prezentă pe meci | Pondere |
|---|---|
| Granular PredictCamp calibrat (n ≥ 10) | 3,0 |
| Granular de rezervă scores24 (necalibrat) | 1,0 |
| Lot oficial FotMob (XI anunțat) | 2,0 (estimat / `last_xi`: 1,0) |
| Surse independente pe 1X2: ≥ 5 / ≥ 4 / ≥ 3 | 1,5 / 1,0 / 0,5 |
| Cotă 1X2 reală | 1,0 |
| Bet365 pe goluri / BTTS | 1,0 |
| FootyStats xG verificat | 0,5 |
| Presă / absențe verificate (pasul `news`) | 0,5 |
| Lab sau `ml-1x2` disponibil | 0,5 |

**Derivarea din date** (`dataTier.js` pe `run-features-1-26.json`): `steps.fotmob = ok` se tratează ca lot **oficial** în fixture (fișierul nu are `lineup_type`); în rularea live, `scripts/runFeatures.js` extrage și `lineup_type`, iar `predicted` / `last_xi` valorează 1,0. „Granular calibrat n ≥ 10”: câmpul `sample` din `run-features` e eșantionul de splituri (10 + 10), nu n-ul liniei, iar `granular_n` e lungimea listei; de aceea regula pe fișierul istoric e `granular_source = predictcamp` ⇒ calibrat (n = 20 observat în motivele de respingere), `scores24` ⇒ necalibrat. În rularea live, `scripts/runFeatures.js` extrage câmpul nou `granular_n_line` (n-ul liniei testate) și regula devine `granular_n_line ≥ 10`.

Maxim 10,0 (3,0 + 2,0 + 1,5 + 1,0 + 1,0 + 0,5 + 0,5 + 0,5; granularul scores24 și lotul FotMob estimat sunt alternative la
cel calibrat / oficial, nu se adună cu ele). **Pragurile nu sunt fixate în plan.** Valorile absolute ale pragurilor nu pot fi fixate înainte de a rula ponderile pe cele ~250 de meciuri (aproximările făcute în review au dat rezultate diferite pe
întreg intervalul, deci nu se citează). De aceea clasele se definesc prin **cuartilele** scorurilor celor ~250 de meciuri:
A ≥ Q3, B ≥ mediană, C ≥ Q1, D sub Q1. Se calculează o singură dată (`scripts/dataTiers.js --calibrate`), se scriu în `config/data-tiers.json` cu data și numărul de
meciuri și se înghețe (se recalculează doar la cerere, ca clasa unui meci să nu se schimbe între rulări). Acceptarea nu depinde de o valoare absolută, ci de ordinea
măsurată: LaLiga, Serie A, Premier League, Bundesliga și Liga I au media peste ligile cu cupe și fallback, cupele cu ≥ 3 meciuri (Copa del Rey, Coupe de France, Taça de Portugal, KNVB Beker) cu media sub Primeira Liga și Süper Lig,
Cipru și Azerbaidjan sub ele. Eliteserien (2 meciuri) e „insuficient măsurat” (R2) și nu intră în ordine.

**Rațiune**: tabelul M3 arată că numărul de surse (3,0–6,4 pe 1X2) și prezența FotMob / Bet365 / granular PredictCamp separă ligile
mai bine decât numele. Un scor pe meci prinde și cazurile în care o ligă „bună” are un meci slab (Trabzonspor, 21 dec: observație manuală din fișa locală — 4 absenți, lot estimat — nesalvată în `data/`).

**Alternative respinse**: (a) listă de ligi majore — exact ce nu vrea utilizatorul; (b) clasă doar pe ligă — nu vede meciul slab dintr-o
ligă bună; (c) cuartile recalculate zilnic — clasa unui meci s-ar schimba fără ca datele lui să se schimbe.

## R2. Profilul de ligă și ligile cu puține meciuri

**Decizie**: profilul = medii ale scorurilor meciurilor măsurate, doar cu ≥ 3 meciuri; sub 3, clasa ligii e „insuficient măsurat” și
clasa meciului vine doar din datele lui (spec, caz limită). **Prior de ligă**: se aplică doar când meciul n-are pasul `detail` (fără fișă) și liga are ≥ 3 meciuri măsurate:
`score = media ligii`, `league_prior_used = true`. Fără fișă și fără profil ⇒ `score = 0` (D) cu `missing` care spune de ce. Cuartilele se calculează **doar pe meciurile cu fișă**
(`league_prior_used = false`), ca priorul să nu se hrănească din sine. Caz de test: meci fără `detail` într-o ligă cu 10 meciuri ⇒ scor = media ligii; într-o ligă cu 1 meci ⇒ D.

**Rațiune**: ligile cu 1–2 meciuri (Erovnuli, MLS) nu susțin o medie.

## R3. Cum ordonează clasa lista scurtă

**Efect măsurat al ferestrei**: pe rularea 26 candidații au 0,78–0,88, deci toți cei 11 sunt la ≤ 10 pp de cel mai bun și ordinea e în practică după clasă, apoi probabilitate. E intenționat (cererea utilizatorului din 21 dec: ligile cu date au prioritate) și e un parametru; minimul cerut de SC-003 e ~7 pp.

**Interfață**: `shortlistCouncil(picks, { tiers })` primește `tiers` = `Map<slug, 'A'|'B'|'C'|'D'>` calculat de `dataTier.js` din `detail`; fără `tiers` comportamentul e ordinea după probabilitate (fără `majorBonus`). Fereastra e `tier_window_pp` în `config/data-tiers.json`, valoare 10 din SC-003 (Chelsea Peste 1.5 înaintea lui Digenis/Shafa la diferență sub 10 pp); se poate recalibra, e un parametru, nu o constantă din cod.

**Decizie**: `shortlistCouncil` (candidații sunt deja ≥ 78% și 3/3) ia pe fiecare loc candidatul cu cea mai mare probabilitate, dar între candidații aflați la **cel mult 10 pp**
de acesta îi ordonează după clasă (A → D), apoi după probabilitate; în afara ferestrei de 10 pp decide probabilitatea. `majorBonus` (+0,02) și `MAJOR_LEAGUE_PREFIXES` se scot.
Plafoanele pe tip rămân (le impune serverul). Nimeni nu e exclus pe clasă: clasa D coboară în ordine doar cât timp există un candidat A–C în fereastră; fără el, intră.

**Rațiune**: pe 21 dec, Shafa (Azerbaidjan) și Digenis (Cipru) au luat 2 din 5 locuri, iar Chelsea Peste 1.5 a ieșit fiindcă „Over 1.5” era deja pe listă (HamKam, 85%; `sameSelection`), nu pe plafonul pe tip.
Un bonus de 2 pp nu mută nimic când probabilitățile sunt 78–93%.

**Ordinea operațiilor**: ordonarea pe clasă se face **înainte** de regula „aceeași linie cel mult o dată” (`sameSelection`), altfel Chelsea Peste 1.5 (clasa A) rămâne în urma lui HamKam Over 1.5 (85%), care ocupă linia; în fereastra de 10 pp Chelsea trece înainte și ia linia.

**Alternative respinse**: bonus mai mare (tot un număr ales din cap); excluderea clasei D (spec: toate opțiunile rămân expuse).

## R4. Ce se face cu limita serverului (6 + 2, un rând pe meci)

**Decizie**: nu se atinge din client. Raportul cântărește **toate** pariurile care trec de consiliu cu fișă; cele din afara listei sunt „fără vot
orb”, cu motivul exact al plafonului. Anexa de contract propusă (`contracts/server-extension.md`) cere: listă extinsă, mai multe rânduri pe
meci, plafoane pe clasă de date.

**Rațiune**: constituția: o regulă din contract se schimbă doar printr-o anexă și o schimbare pe server.

## R5. Surse noi pentru piețele fără a doua sursă (70% din rânduri)

| Familie | Sursă propusă | Statut |
|---|---|---|
| Goluri pe echipă (4.818 rânduri) | model propriu: λ gazdă / oaspete din matricea DC, Poisson pe echipă | candidat, **nevalidat**, doar „informativ” până la walk-forward |
| Reprize (2.988) | derivat din λ cu fracția de goluri pe repriză a ligii (granular `halves`) | nevalidat, informativ |
| Cornere (3.486) | `/totals` corners când `calibration_gate` trece; altfel modelul NB existent | `/totals` 0/14 azi → rămâne informativ |
| Cartonașe (2.305) | `corner-card-trends` + arbitrul din `fs/referees` (probe) | informativ; probă de acoperire pe arbitri |
| DNB (7) | dutching din 1X2 (există); rândurile din matrice au 0 surse (0% cu ≥ 2) | informativ; nu intră în 13.597 (volum de 7 rânduri), dar rămâne în FR-016 |
| Jucători (marcator, cartonaș) | `fs/players`, `team_players` | neacoperit; listat, nu evaluat |

**Decizie**: nicio familie nouă nu devine „sigur” sau „valoare” fără intrare în `config/market-allowlist.json` (n ≥ 200, CLV > 0, ROI > 0).
Până atunci se afișează cu probabilitatea granularului și intervalul, marcate „informativ, fără confirmare”.

**Rațiune**: conform CLAUDE.md, „doar piețele validate walk-forward intră la valoare”, iar `config/market-allowlist.json` lipsește azi.

## R6. Combinațiile

**Decizie**: `combos.js` enumeră (a) combinații pe același meci din matrice (reutilizează `jointProb` din `sameMatch.js`: 1X + Peste 1.5, 1 + BTTS,
dublă șansă + goluri), cu șansă comună din matrice și nota de corelație (`joint − produs`); (b) bilete pe meciuri diferite de 2, 3, 4, 5 leguri,
cu șansa produs. Fără plafon de afișare pe fișe, Tabelul 2 și export; plafonul de 3 apariții pe leg se aplică doar tabelelor de bilete 3–5 (regulă de acoperire, declarată în FR-007).
Doar biletele cu toate legurile confirmate la vot se publică pe server; restul „fără vot orb”.

**Rațiune**: azi `same_match[]` e calculat și aruncat; produsul subestimează corelațiile pozitive.

## R7. Registrul de rute

**Decizie**: `config/route-registry.json` cu **47 de rute de date + 30 de rute `/bets`** (vezi [contracts/route-registry.md](contracts/route-registry.md)).
Grupurile: 17 apelate din cod (inclusiv `get_match_bot_predictions` și `get_match_ml_1x2`, cerute de `fetchMatchBundle` prin `DEFAULT_INCLUDE`, apelat din `betslips.js:143`), 14 cu funcție dar neapelate din cod (inclusiv `get_match_stats`, citită doar de agent prin MCP la reglare), 16 fără funcție.
Fiecare intrare: `id`, `method`, `path`, `path_verified` (adevărat doar unde există dovadă în repo: `dataFetcher.js`, OpenAPI 004, contract), `group` (`used` /
`client_unused` / `no_client` / `bets_server`), `consumer`, `decision` (`keep` / `integrate` / `probe` / `ignore`), `proposed` (la `probe`: `integrate` / `ignore`),
`reason`, `availability` (din probe). O rută fără client are `consumer: null` și decizie `probe`, `ignore` sau `keep` (la `probe` devine `integrate` (cu consumator) doar în Faza C, după probe). Căile cu
`path_verified: false` nu intră în nicio comparație de test până la probe. `scripts/routeRegistry.js` pică (exit 1) când:
o unealtă din lista API nu are intrare, o intrare nu mai există, sau o rută `integrate` nu are consumator.

**Sursa de adevăr**: nu există în repo o listă citibilă din cod a celor 47 de unelte (singurul OpenAPI e FS, spec 004). Se comite un snapshot, `config/api-tools.snapshot.json` (47 de nume, data luării, sursa: lista de unelte MCP PredictCamp), iar testul compară registrul cu snapshot-ul, cu `FOOTYSTATS_ROUTES`, cu fetcherele exportate din `dataFetcher.js` și cu rutele din `contract.md`. `routeRegistry.js --snapshot` îl reface din lista de unelte furnizată de agent (`--tools=<fișier>`), explicit, nu automat. SC-005 = „registrul = snapshot”: o unealtă nouă apare întâi în snapshot (pas manual vizibil în PR), apoi testul cere intrare.

**Alternative respinse**: registru doar în documentație — nu pică când apare o rută nouă (constituția III).

## R8. Probe de disponibilitate pe ligi

**Decizie**: `routeRegistry.js --probe` cheamă, pe un meci reprezentativ din fiecare din cele 34 de ligi, **exact** rutele cu decizie `probe` din registru (19):
`get_match_ml_1x2`, `get_match_ai_analyses`, `get_match_batch_simulations`, `get_post_match_report`, `get_team_data`, `get_team_players`, `get_team_squad`, `list_team_matches`,
`get_team_standings`, `get_league`, `get_league_season`, `get_fs_season`, `get_fs_player`, `get_fs_referee`, `list_fs_leagues`, `get_lab_backtest`, `list_lab_backtests`, `search_news`, `health_check`
(`health_check` o dată, nu pe ligă). Identificatorii cerați (`fsSeasonId`, `fsPlayerId`, `fsRefereeId`, `league_id`) se iau din `list_fs_leagues`, `/matches/{slug}/data` și `get_league`; fără id obținut,
rezultatul e `not_probed: no_id`, nu eșec. Buget: ~18 cereri pe ligă + 1 pentru `/matches/{slug}/data` (id-uri FS) × 34 ≈ 650, deci `--max-calls=700`, cache pe disc, oprire la 429; scrie `available`, `reason` (404, `calibration_gate`, `not_computed`, `admin_scope_only`), `latency`.
Decizia finală `integrate` / `ignore` se ia după probe, cu cifre în registru.

**Rațiune**: 14 meciuri nu acoperă 34 de ligi; nu se integrează ce n-a fost măsurat.

## R9. Cum intră sursele noi în probabilitate

**Decizie**: sursele noi sunt `lower_only` (doar coboară probabilitatea și apar pe fișă) sau `info` (doar fișă, fără efect asupra probabilității), după coloana `source_role` din registru;, ca scores24 și FootyStats, **nu** numără la „≥ 2 surse”,
până la o măsurare pe istoric. Excepția posibilă: `ml-1x2` (CLAUDE.md: calibrat pe 5 ligi, 404 în rest; în proba din 21 dec a răspuns totuși pe 12 din 14 meciuri, inclusiv în afara celor 5 ligi, deci se verifică în probe) pe 1X2 — decizie după probe și după compararea
cu rezultatul real pe rulările 1–26.

**Rațiune**: `batch_simulations` și boții PredictCamp derivă din aceleași modele, deci nu sunt independenți (același argument ca `single_source`).

## R10. Pragul 1/cotă la vot

**Decizie**: client: fișa arată șansa finală, cota (reală / estimată), pragul și diferența, și marchează „prag diferit: cotă reală vs fără cotă”.
Server: anexa cere ca votantul să fie măsurat față de aceeași regulă pentru toate rândurile (fără prag 50% pentru „fără cotă”).

**Rațiune**: pe rularea 26, 4 din 6 respinse doar pe prag, cele 2 confirmate fără cotă reală (prag 50%). Contrazice principiul I, nu se poate repara din client.

## R11. Reproductibilitate

**Decizie**: extragerea originală (`data/extract-features.mjs`, `data/probe-routes.mjs`) cere serverul live și un fișier local gitignorat (`.bets/tmp/allmatches.json`), deci nu se reproduce pe un clone. Se mută în `scripts/runFeatures.js` (parametrizat: `--out`, lista rulărilor din API-ul `/bets`, fără căi absolute). Cifrele din spec se reproduc **din** `data/run-features-1-26.json` (comițit) cu `scripts/dataTiers.js` și `scripts/coverage.js`, fără rețea; refacerea din server e un pas separat, cu `withSecrets.js`.
