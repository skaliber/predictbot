# Specificație: Cântărirea tuturor pariurilor pe date măsurate (ligi, rute, piețe, combinații)

**Feature Branch**: `claude/jolly-einstein-db6404` (directorul specificației: `specs/005-data-led-weighing`)

**Created**: 2026-12-21

**Status**: Draft

**Input**: cererea utilizatorului din 21 dec 2026: analizează datele care vin pe ligi și ligile cu date lipsă; scrie un spec
care să permită să se cântărească limpede cum se lucrează ligile (ligile cu date au prioritate, doar ligile majore; o ligă
cu date proaste cade sub ligile secundare); toate opțiunile trebuie expuse, nu un număr finit ca până acum; identifică
datele din API, toate rutele și pe care nu le folosim în analiză; ce piețe nu le exploatăm și ce combinații de piețe nu
intră în calcul; spec clar, bazat pe date.

Toate cifrele de mai jos sunt **măsurate**, nu presupuse. Metoda și datele brute sunt în
[`data/`](data/) (`run-features-1-26.json` se reproduce fără rețea; `extract-features.mjs` și `probe-routes.mjs` sunt scripturile de extragere originale, cu căi absolute și server live; `route-probe-2026-12-21.json` e rezultatul probei).

---

## Date măsurate (baza specificației)

### M1. Ce intră și ce iese din cântărire (serverul, rulările 1–26, 13–21 dec 2026)

- 26 de rulări pe server; **252 de meciuri unice, 34 de ligi** (fișierul `run-features-1-26.json` păstrează ultima rulare a fiecărui meci: 12 valori distincte de `run`, restul rulărilor își au meciurile suprascrise). 250 au matrice de piețe; 2 n-au niciun pas salvat (un meci MLS și Kocaelispor), deci 33 din cele 34 de ligi au meciuri cu pași (MLS e doar fără pași).
- Matricea evaluează **19.406 de rânduri** (~78 pe meci, 108 selecții distincte). Verdictele:
  `respins` 18.658 (96,1%), `candidat_sigur` 195, `candidat_valoare` 36, `fara_cota` 464, `neevaluat` 53.
  Doar **231 de rânduri (1,2%)** ajung candidați.
- Motivul respingerii celor 18.658: „doar granular brut — nu confirmă singur” **12.496** (67% din respinse, 64% din toate
  rândurile); EV sub prag 1.828 (inclusiv 21 cu cota minimă lipsă); fără cotă și șansă prudentă sub prag 1.632; o singură sursă (`own`) 1.008; surse în dezacord
  877; o singură sursă (Bet365 sau `pc_totals`) 353; altele 464 (granular calibrat sub 50%, granular unilateral, `FOOTYSTATS_*` etc.; suma celor șase motive de mai sus = 18.194 din 18.658).
- Rularea 26 (11 meciuri), pâlnia: **871** piețe evaluate → **14** candidați (12 siguri, 2 valoare) + 18 fără cotă → **11**
  pariuri trec de consiliu (3/3, ≥ 78%) → **5 + 1 rezervă** pe lista scurtă → 6 meciuri validate → **2 confirmate, 4 respinse**
  la votul orb → **1 bilet** publicat (3 leguri, dintre care unul respins la vot).

### M2. Familiile de piețe: câte surse independente au

| Familie | Selecții distincte | Rânduri | Surse medii / rând | Rânduri cu ≥ 2 surse | Cotă reală | Siguri | Valoare |
|---|---|---|---|---|---|---|---|
| Goluri pe echipă (Home/Away Over/Under) | 23 | 4.818 | 0,21 | 0% | 3% | 0 | 0 |
| Cornere | 14 | 3.486 | 0,00 | 0% | 1% | 0 | 0 |
| Reprize (1H / 2H) | 12 | 2.988 | 0,00 | 0% | 0% | 0 | 0 |
| Cartonașe | 10 | 2.305 | 0,00 | 0% | 1% | 0 | 0 |
| Goluri total (Peste / Sub) | 25 | 2.827 | 3,26 | 86% | 48% | 160 | 24 |
| Handicap asiatic | 14 | 975 | 1,94 | 97% | 5% | 2 | 4 |
| 1X2 | 3 | 750 | 5,27 | 100% | 98% | 1 | 4 |
| Dublă șansă | 3 | 750 | 5,27 | 100% | 97% | 32 | 1 |
| BTTS | 2 | 500 | 4,36 | 99% | 51% | 0 | 3 |
| DNB | 2 | 7 | 0,00 | 0% | 100% | 0 | 0 |

**13.597 de rânduri (70%)** (goluri pe echipă + cornere + reprize + cartonașe; DNB, cu 7 rânduri, e tratat separat în FR-016) aparțin unor familii care nu au nicio a doua sursă, deci nu pot deveni candidat niciodată, oricât de
bune ar fi cifrele granularului. Pariuri pe jucători (marcator, cartonaș pe jucător) nu au nicio piesă în matrice.

### M3. Datele pe ligi (250 de meciuri cu pași, din cele 252; 33 de ligi cu pași, din cele 34)

Numitorul procentelor e 250 (meciurile care au cel puțin un pas salvat); Süper Lig are 11 meciuri în total, 10 cu pași.

Sursa granularului (din 252 de meciuri): PredictCamp 211, scores24 (rezervă) 37, lipsă 4 (din cele 250 cu pași: lipsă 2). FotMob indisponibil: 37 din 250 (14,8%). Cote reale pe
pașii de cote indisponibile: 38 din 250 (15,2%). FootyStats încercat pe 69 de meciuri (din 20 dec): 60 reușite, 9 „meciul nu
există în FootyStats”. Lab: 13 meciuri. Surse medii pe rândul 1X2 / Peste 2.5 și acoperirea celorlalte surse, pe ligi:

| Liga | Meciuri | Granular PC | Granular scores24 | FotMob | Surse 1X2 / Peste 2.5 | Bet365 | FS xG | Cotă 1X2 reală |
|---|---|---|---|---|---|---|---|---|
| LaLiga | 14 | 100% | 0% | 100% | 6,4 / 6,9 | 100% | 43% | 100% |
| Serie A | 15 | 100% | 0% | 100% | 6,3 / 6,6 | 93% | 33% | 100% |
| Premier League | 14 | 100% | 0% | 100% | 6,2 / 6,6 | 93% | 36% | 100% |
| Bundesliga | 11 | 100% | 0% | 100% | 6,1 / 6,4 | 82% | 27% | 100% |
| Liga I | 10 | 100% | 0% | 90% | 6,1 / 6,4 | 90% | 30% | 100% |
| Primeira Liga | 8 | 100% | 0% | 100% | 5,6 / 6,3 | 0% | 63% | 100% |
| Eredivisie | 9 | 100% | 0% | 100% | 5,6 / 6,1 | 0% | 56% | 100% |
| Super League Grecia | 9 | 100% | 0% | 100% | 5,4 / 5,9 | 0% | 44% | 100% |
| Süper Lig | 10 | 100% | 0% | 100% | 5,4 / 5,8 | 0% | 40% | 100% |
| Cypriot First Division | 9 | 100% | 0% | **33%** | 5,6 / 6,1 | 0% | 56% | 100% |
| Championship | 12 | 100% | 0% | 100% | 5,0 / 5,0 | 0% | 0% | 100% |
| Conference League | 18 | 100% | 0% | 94% | 4,5 / 4,6 | 0% | 0% | 100% |
| Azerbaijan Premier League | 9 | 100% | 0% | **0%** | 4,6 / 5,0 | 0% | 0% (0/4 FS) | 100% |
| Eliteserien | 2 | **0%** | **100%** | 100% | 4,5 / 4,0 | 0% | 0% | 100% |
| Copa del Rey | 14 | 7% | **93%** | 71% | 4,1 / 4,1 | 0% | 0% | 100% |
| KNVB Beker | 4 | 0% | 100% | 50% | 4,3 / 4,0 | 0% | 0% | 100% |
| Coupe de France | 15 | 7% | 80% | 47% | 4,5 / 3,2 | 0% | 7% | 100% |
| Taça de Portugal | 5 | 20% | 80% | 40% | 3,8 / 4,2 | 0% | 0% | **40%** |
| Erovnuli Liga | 1 | 0% | 100% | 0% | 3,0 / 4,0 | 0% | 0% | **0%** |

(Tabelul complet pe cele 34 de ligi e în `data/run-features-1-26.json`; cifrele se reproduc din `run-features-1-26.json`, fără rețea; refacerea din server o face `scripts/runFeatures.js` din plan, nu `data/extract-features.mjs`, care are căi absolute și cere server live.)

Concluzii măsurate: (a) **numele ligii nu prezice datele**: Conference League, Coupe de France și Taça de Portugal au mai
puține surse decât ligi „secundare” ca Super League Grecia sau NB I; (b) Bet365 acoperă doar LaLiga, Serie A, Premier League, Bundesliga și Liga I (Ligue 1: 3 meciuri, Bet365 pe 2); (c) cupele și
ligile mici cad pe granularul de rezervă scores24 (necalibrat; n-ul liniei apare doar în textul motivelor de respingere (`rows[i][4]`), nu ca câmp separat); (d) FotMob lipsește integral pe Azerbaijan și pe 2/3
din Cipru.

### M4. Rutele API (47 de unelte PredictCamp; măsurate din cod și din apeluri reale)

| Grup | Nr. | Rute |
|---|---|---|
| **Apelate din cod în flux** | 17 | `list_matches`, `get_match`, `get_match_bot_predictions`, `get_match_ml_1x2` (prin `fetchMatchBundle`, `DEFAULT_INCLUDE`), `get_match_models`, `get_match_context`, `get_match_granular_stats`, `get_match_corner_card_trends`, `get_match_totals`, `get_team`, `get_team_trends`, `get_team_stats`, `list_lab_models`, `get_lab_model_evaluation`, `get_match_lab`, `get_match_data`, `get_match_odds` |
| **Funcție în client, nicio apelare din cod** | 14 | `get_match_stats` (citită doar de agent prin MCP, la reglare), `list_bots`, `get_lab_model`, `get_team_data`, `get_league`, `get_league_season`, `get_fs_match`, `get_fs_team`, `get_fs_season`, `get_fs_player`, `get_fs_referee`, `get_fs_manager`, `list_fs_leagues`, `list_fs_countries` |
| **Fără funcție în client** | 16 | `get_match_ai_analyses`, `get_match_batch_simulations`, `explain_bot_prediction`, `simulate_match`, `get_job_status`, `get_match_of_the_day`, `get_post_match_report`, `get_team_players`, `get_team_squad`, `get_team_standings`, `list_team_matches`, `list_lab_backtests`, `get_lab_backtest`, `get_lab_calibration`, `search_news`, `health_check` |

Probe reale pe 14 meciuri din 21 dec (`data/route-probe-2026-12-21.json`):
- `/totals` goluri: disponibil 14/14. **Cornere: 0/14** (`calibration_gate` 9, `not_computed` 5). **Șuturi pe poartă: 0/14**
  (`calibration_gate` 8, `league_not_served` 1, `not_computed` 5). Handicapul din `/totals`: 14/14.
- Observații manuale din 21 dec (apeluri MCP, nesalvate în `data/`, fără alt fișier care să le susțină): `get_match_batch_simulations` (consens din 10 rulări: 1X2,
  `avg_btts_pct`, `avg_over25_pct`) și `get_match_ai_analyses` au răspuns `complete` / cu text pe Chelsea–Villa; `get_team_standings` și `search_news` s-au folosit de mână la
  rularea 26 (clasament, presă), fără cod. Se reiau măsurat în probele din plan.
- Presupunere din CLAUDE.md, nemăsurată: 6.000 de cereri/minut pe conturi cu `users.role = admin` (planul lucrează cu 120/min până la măsurarea headerelor `ratelimit-*` în probe).

### M5. Combinațiile

- Biletele de azi: leguri pe **meciuri diferite**, 2–3 leguri, ținta 1,5–1,6; serverul acceptă max. 3 buildere. Lista scurtă: max. 6 + 2
  rezerve, **un rând pe meci**, plafon pe tip (3 rezultat / 2 Sub / 2 Peste / 1 altele), aceeași linie o dată.
- Combinațiile pe **același meci** (rezultat + goluri, rezultat + BTTS, dublă șansă + goluri) se calculează (`sameMatchCombos`),
  dar nu intră în picks, nici în bilete.
- Nu există bilete de 4+ leguri, sisteme, nici combinații cu probabilitate comună corelată în tabelele de opțiuni
  (șansa unui bilet = produsul șanselor).
- Votul orb compară șansa cu pragul 1/cotă: pe rularea 26, **4 din 6** pariuri votate au fost respinse doar de prag
  (0/3 votanți peste prag); cele 2 confirmate **nu aveau cotă reală** (prag 50%). Constituția (principiul I) spune că
  probabilitatea decide, iar cota informează.
- La lista scurtă din 21 dec, **Shafa–Qarabag X2** (Azerbaidjan, FotMob 0%) și **Digenis–Omonia Sub 4.5** (Cipru, FotMob 33%)
  au luat 2 din 5 locuri, iar **Chelsea–Villa Peste 1.5** (Premier League, 6,6 surse; observație manuală din `detail.json` local, negit-at: granular calibrat 79,6% pe n=20)
  a ieșit din listă fiindcă „Over 1.5” era deja pe ea (HamKam–Kongsvinger, 85%): regula „aceeași linie cel mult o dată”. Bonusul pentru ligi mari e +2 pp pe o listă de prefixe scrisă de mână.

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Profilul de date pe ligi și clasa fiecărui meci (Priority: P1)

Utilizatorul deschide raportul zilei și vede, pentru fiecare ligă și pentru fiecare meci, cât de multă și cât de bună e informația:
câte surse independente, ce granular, dacă există lot oficial, cotă reală, presă. Fiecare meci are o **clasă de date (A / B / C / D)**,
iar clasa decide prioritatea. O ligă „mare” cu date proaste cade sub o ligă secundară cu date bune.

**Why this priority**: toate celelalte decizii (ce se votează, ce se prezintă primul, ce primește încredere) depind de clasă. Azi
prioritatea vine dintr-o listă de nume și un bonus de 2 pp.

**Independent Test**: se rulează profilul pe cele 252 de meciuri din rulările 1–26 și se compară clasele cu tabelul M3. Se verifică
că scorul mediu al ligilor LaLiga, Serie A, Premier League, Bundesliga și Liga I e peste cel al Primeira Liga și Süper Lig, care e peste cel al
Copa del Rey, Coupe de France, Taça de Portugal și KNVB Beker (ligi cu ≥ 3 meciuri; Eliteserien, cu 2 meciuri, rămâne „insuficient măsurat”); Cipru și Azerbaidjan sub Primeira Liga și Süper Lig. Clasele A–D sunt cuartile ale scorurilor
măsurate (Q3 / mediană / Q1), calibrate o dată; criteriul de acceptare e ordinea relativă a mediilor pe ligă, nu valori absolute.

**Acceptance Scenarios**:

1. **Given** un meci din Premier League cu granular PredictCamp, FotMob, Bet365 și FootyStats, **When** se calculează clasa, **Then** meciul e A și raportul arată sursele care au contat.
2. **Given** un meci din Azerbaijan Premier League fără FotMob și fără FootyStats, **When** se calculează clasa, **Then** meciul e sub clasa lui Primeira Liga, cu motivul („FotMob: lipsă; FootyStats: lipsă”).
3. **Given** un meci din Conference League sau Coupe de France cu granular de rezervă scores24, **When** se calculează clasa, **Then** meciul nu primește prioritate pentru numele competiției.
4. **Given** o ligă cu mai puțin de 3 meciuri măsurate, **When** se calculează profilul, **Then** clasa liguii e „insuficient măsurat”, iar clasa meciului vine doar din datele acelui meci.

---

### User Story 2 - Toate pariurile cântărite și expuse, fără plafon (Priority: P1)

Utilizatorul vede **toate** pariurile care au trecut de consiliu, nu doar lista scurtă. Fiecare are probabilitatea pe fiecare sursă,
granularul (linie, n, calibrat, interval), clasa de date, nota de încredere cu motiv, motive pro și contra din date, cota (reală sau
estimată) și pragul 1/cotă, plus motivul pentru care a fost sau nu la vot și, dacă a fost respins, de ce.

**Why this priority**: cererea explicită: toate opțiunile, cu motive și probabilități clare; azi o listă de 6 + 2, cu un rând pe
meci, lasă 5 din 11 pariuri fără validare și vot.

**Independent Test**: pe rularea 26, raportul listează 11 pariuri, fiecare cu fișa completă; suma pariurilor din toate tabelele
(confirmat + respins la vot + eșuat la validare + fără vot orb) este 11, niciunul nu dispare.

**Acceptance Scenarios**:

1. **Given** 11 pariuri care au trecut de consiliu, **When** raportul se generează, **Then** fiecare apare cu fișă, și un total pe stări arată 11 = confirmate + respinse la vot + eșuate la validare + fără vot orb.
2. **Given** un pariu scos de plafonul serverului (ex. Chelsea–Villa Peste 1.5), **When** se afișează, **Then** apare cu motivul exact (ex. „aceeași linie e deja pe listă”, plafon pe tip, un rând pe meci) și cu nota de încredere din datele lui, nu cu „fără vot orb” simplu.
3. **Given** un pariu respins de votul orb, **When** se afișează, **Then** motivul conține șansa finală, cota, pragul 1/cotă și numărul de votanți peste prag.
4. **Given** nicio ligă din clasa A și multe din D, **When** se ordonează, **Then** ordinea e clasa, apoi probabilitatea; nicio listă nu e tăiată la un număr fix, iar tabelele lungi se pot pagina sau exporta.

---

### User Story 3 - Registrul de rute: ce folosim și ce nu (Priority: P2)

Utilizatorul vede un registru cu toate cele 77 de rute (47 de unelte de date + 30 de rute `/bets`): dacă intră în flux, ce alimentează, dacă răspunde pe ligile zilei, cu ce
motiv de nedisponibilitate, și care rute nu sunt folosite deloc, cu decizia (integrăm / ignorăm, cu motiv).

**Why this priority**: azi 30 din 47 de rute nu sunt apelate din cod în analiză; unele (batch simulations, totals pe cornere; `ml-1x2` e apelat, dar nu numără ca sursă independentă la ≥ 2 surse) ar putea
da o a doua sursă pe piețe care nu pot fi confirmate.

**Independent Test**: registrul listează 77 de intrări (47 de unelte de date + 30 de rute `/bets`); fiecare e în exact un grup (cele 47 de unelte de date: apelată din cod / funcție neapelată / fără funcție; cele 30 de rute ale serverului: grupul `bets_server`); un test pică dacă lista de unelte comisă (snapshot) are o rută fără intrare în registru sau invers; snapshot-ul se reîmprospătează explicit din lista API.

**Acceptance Scenarios**:

1. **Given** lista de 47 de unelte, **When** registrul se construiește, **Then** fiecare are grupul, consumatorul și ultima disponibilitate pe ligi.
2. **Given** o rută nouă apărută în API, **When** registrul se reconstruiește, **Then** apare ca „nouă, neclasificată” și raportul o semnalează.
3. **Given** o rută care răspunde cu `not_computed` sau `calibration_gate`, **When** apare în registru, **Then** motivul se arată, nu „lipsă”.

---

### User Story 4 - Acoperirea piețelor: ce nu exploatăm (Priority: P2)

Utilizatorul vede, pe familii de piețe, câte surse independente are fiecare, de ce 70% din rânduri nu pot deveni candidat și ce sursă
ar debloca fiecare familie.

**Why this priority**: 13.597 din 19.406 de rânduri (cornere, cartonașe, reprize, goluri pe echipă) nu au nicio a doua sursă și sunt
respinse de fiecare dată; se pierd opțiuni fără o decizie conștientă.

**Independent Test**: matricea de acoperire se reface din rulările 1–26 și reproduce tabelul M2 (rânduri, surse medii, procent ≥ 2 surse).

**Acceptance Scenarios**:

1. **Given** familia „Goluri pe echipă”, **When** matricea de acoperire se afișează, **Then** arată 0% cu ≥ 2 surse și numește sursa posibilă (model propriu din λ-urile meciului) sau „neconfirmabilă”.
2. **Given** familia „Cornere”, **When** se verifică `/totals`, **Then** raportul arată că ruta e indisponibilă (`calibration_gate` / `not_computed`) și că rămâne doar granularul brut.
3. **Given** o piață fără a doua sursă, **When** apare în tabele, **Then** e marcată „informativ, fără confirmare”, cu probabilitatea granularului și intervalul ei, nu ascunsă.

---

### User Story 5 - Toate combinațiile, nu doar triplele pe meciuri diferite (Priority: P3)

Utilizatorul vede combinații pe meciuri diferite (2, 3 și mai multe leguri) și combinații pe **același meci** (rezultat + goluri, rezultat
+ BTTS, dublă șansă + goluri), cu probabilitatea comună calculată din matricea meciului, nu din produs.

**Why this priority**: azi combinațiile corelate și biletele de 4+ leguri nu intră în calcul; produsul subestimează sau supraestimează șansa comună.

**Independent Test**: pe un meci cu matrice cunoscută, probabilitatea comună „1X + Peste 1.5” egalează suma celulelor matricei și diferă de produsul marginalelor; testul folosește valori analitice.

**Acceptance Scenarios**:

1. **Given** un meci cu 1X și Peste 1.5 candidate, **When** se compune combinația pe același meci, **Then** șansa comună vine din matrice și corelația se notează.
2. **Given** un bilet de 4 leguri pe meciuri diferite în intervalul cotei, **When** se enumeră, **Then** apare în tabelul lui, cu șansa = produsul și marcajul „fără vot orb”.
3. **Given** o combinație cu un leg din clasa D, **When** se ordonează, **Then** se așază sub combinațiile cu leguri din A/B la șansă comparabilă.

---

### Edge Cases

- Ligă cu mai puțin de 3 meciuri măsurate (MLS: 1 meci, fără date; Erovnuli: 1 meci): clasa liguii „insuficient măsurat”, clasa meciului din datele lui.
- Meci în care FotMob e disponibil, dar cu `lineup_type: predicted` sau `last_xi`: nu se numără ca lot oficial; clasa nu urcă.
- Pagină indisponibilă (Cloudflare, Turnstile): sursa e „indisponibilă”, nu „lipsă”, cu motivul; nu se ocolește.
- Rută care răspunde 404 sau `available: false`: se înregistrează motivul exact, nu o valoare goală.
- Două pariuri identice pe aceeași linie în meciuri diferite (ex. „Sub 4.5”): apar amândouă în opțiuni; plafonul de listă scurtă e o limită a serverului, nu o regulă de afișare.
- Pariu fără cotă reală: cota estimată 1/șansă, marcată „est.”, nu iese din tabele.
- Probabilități pe surse care diferă ≥ 15 pp: apar toate sursele, iar nota de încredere coboară.

## Requirements *(mandatory)*

### Functional Requirements

**Date pe ligi**
- **FR-001**: Sistemul MUST calcula, la fiecare rulare, un **profil de date pe ligă** din rulările anterioare ale serverului: numărul de meciuri, procentul cu granular PredictCamp / rezervă scores24 / lipsă, FotMob, numărul mediu de surse pe 1X2 și Peste 2.5, Bet365, FootyStats, cotă 1X2 reală.
- **FR-002**: Sistemul MUST atribui fiecărui **meci** o clasă de date (A, B, C, D) dintr-un scor determinist pe sursele prezente pentru **acel** meci, cu profilul ligii ca prior doar când meciul are date puține. Pragurile claselor se ajustează din distribuția măsurată (ex. cuartile pe meciurile cu fișă (250)) și se scriu într-un fișier de configurare, nu în prompt.
- **FR-003**: Clasa MUST depinde de date, nu de numele competiției. O ligă majoră cu date proaste MUST rămâne sub o ligă secundară cu date bune.
- **FR-004**: Clasa MUST reordona candidații la lista scurtă: între candidații aflați la cel mult `tier_window_pp` (10 pp, parametru în configurare, justificat de SC-003) de cea mai mare probabilitate, ordinea e clasa (A → D), apoi probabilitatea; în afara ferestrei decide probabilitatea. Clasa MUST ajunge la selecție ca parametru explicit (slug → clasă), nu din numele ligii. Regula MUST înlocui bonusul fix de +2 pp și lista de prefixe „ligi majore”.
- **FR-005**: Pentru fiecare meci, raportul MUST spune care surse lipsesc și de ce („indisponibilă: <motiv>” sau „lipsă”).

**Expunerea tuturor opțiunilor**
- **FR-006**: Toate pariurile care trec de consiliu MUST apărea într-o **fișă a pariului**: probabilitatea pe fiecare sursă și minimul, granularul (n, calibrat, interval), clasa meciului, nota de încredere cu motiv, motive pro / contra din date, cota reală sau estimată, pragul 1/cotă, starea votului și motivul.
- **FR-007**: Nicio listă de afișare MUST NOT fi tăiată la un număr fix; tabelele lungi MUST fi paginate sau exportabile integral. Plafonul „un leg în cel mult 3 bilete” rămâne regulă de acoperire doar pe tabelele de bilete 3–5, nu taie fișele, Tabelul 2 și exportul integral. Limitele serverului (lista scurtă 6 + 2, un rând pe meci) MUST fi afișate ca limite ale votului, nu ca limite ale cântăririi.
- **FR-008**: Fiecare respingere (la vot, la validare, pe prag de șansă / cotă / acord între surse) MUST avea motiv cu cifre: regula, șansa, cota, pragul, sursele în dezacord. Pariurile lăsate pe dinafară de plafoanele listei scurtă (aceeași linie deja pe listă, un rând pe meci, plafon pe tip) nu sunt respingeri, dar motivul lor MUST purta șansa pariului și a celui reținut (ex. „85% față de 80%”), nu doar eticheta regulii.
- **FR-009**: Raportul MUST arăta pâlnia pe pași cu numere (piețe evaluate → candidați → trecuți de consiliu → listă scurtă → validate → confirmate → bilete) și MUST verifica că suma stărilor egală cu totalul.
- **FR-010**: Nota de încredere MUST descrie, nu schimba probabilitatea și nu scoate un pariu din tabele.

**Rute**
- **FR-011**: Sistemul MUST ține un **registru al rutelor** cu cele 47 de unelte de date PredictCamp **și cele 30 de rute ale serverului `/bets`** (77 de intrări): grupul (apelată din cod / funcție fără apelare / fără funcție), consumatorul, disponibilitatea pe ligile zilei și motivul când nu răspunde.
- **FR-012**: Pentru fiecare rută nefolosită, registrul MUST păstra o decizie: integrare (cu piața sau sursa pe care o alimentează) sau ignorare (cu motiv).
- **FR-013**: O rută nouă din API MUST apărea ca „neclasificată” și MUST fi semnalată în raport.
- **FR-014**: Rutele deja apelate (`/totals`, `/corner-card-trends`, `/lab`) MUST fi verificate pe câmpurile care nu ajung în nicio piață (corners / sot din `/totals`, handicap); ce nu se folosește MUST fi listat.

**Piețe**
- **FR-015**: Sistemul MUST produce o **matrice de acoperire** pe familii (ca în M2): rânduri, surse medii, procent cu ≥ 2 surse, cotă reală, candidați; MUST marca familiile fără a doua sursă drept „informativ, fără confirmare”.
- **FR-016**: Pentru fiecare familie fără a doua sursă (goluri pe echipă, reprize, cornere, cartonașe, DNB) MUST exista o decizie scrisă: sursă independentă propusă (model propriu derivat din λ, `/totals` când trece poarta de calibrare) sau „neconfirmabilă”.
- **FR-017**: Piețele de pe jucători (marcator, cartonaș, pase decisive) MUST fi listate ca „neacoperite” până există o sursă (`get_team_players`, `get_team_squad`) și o validare.
- **FR-018**: Promovarea unei piețe la „valoare” MUST rămâne condiționată de validarea walk-forward (n ≥ 200, CLV > 0, ROI > 0); fișierul `config/market-allowlist.json` MUST exista (azi lipsește, deci nicio piață nu e promovată) sau lipsa lui MUST fi spusă în raport.

**Combinații**
- **FR-019**: Tabelele de opțiuni MUST include combinații pe meciuri diferite de 2, 3 și mai multe leguri și combinații pe același meci (rezultat + goluri, rezultat + BTTS, dublă șansă + goluri).
- **FR-020**: Probabilitatea combinațiilor pe același meci MUST veni din matricea meciului; pe meciuri diferite, din produs, cu mențiunea explicită.
- **FR-021**: (efect: pe rularea 26 rămân 2 pariuri confirmate, deci nu se poate compune niciun builder de 3 leguri, doar o dublă; consecința e acceptată și se rezolvă prin propunerea P3 din `contracts/server-extension.md`) Clientul MUST compune pentru publicare pe server doar bilete ale căror leguri sunt toate confirmate prin validatori și vot orb; restul MUST fi marcate „fără vot orb” și MUST rămâne în tabele. Regulă nouă: la rularea 26 biletul P1 a conținut un leg respins la vot (Trabzonspor 1X, final 81% față de pragul de 89%; voturile 80 / 82 / 82% sunt observație manuală, nesalvată în `data/`), comportament de corectat în `compose-slips`.
- **FR-022**: Aceeași linie sau același meci MUST putea apărea în bilete diferite; într-un bilet, meciurile MUST fi diferite (cu excepția combinațiilor declarate pe același meci).

**Decizie și constituție**
- **FR-023**: Când votul compară șansa cu pragul 1/cotă, raportul MUST afișa ambele cifre pentru fiecare pariu și MUST nota când pragul diferă (cotă reală față de „fără cotă”), fiindcă azi pariurile fără cotă trec cu prag 50%, iar cele cu cotă reală mică cad.
- **FR-024**: Toate regulile noi MUST trăi în cod, cu teste pe valori analitice și fără apeluri de rețea; skill-urile doar le interpretează (constituția, principiul III).

### Key Entities

- **Profil de ligă**: numele ligii, numărul de meciuri măsurate, procente pe surse, surse medii pe 1X2 și Peste 2.5; se reface din rulările serverului.
- **Clasă de date (A/B/C/D)**: etichetă pe meci, din scorul surselor prezente, cu lista surselor lipsă și motivul.
- **Fișa pariului**: selecția, probabilitățile pe surse, granularul, clasa, nota de încredere, motivele pro/contra, cota, pragul, starea votului, motivul.
- **Registrul de rute**: cele 77 de rute (47 + 30), grupul, consumatorul, disponibilitatea pe ligi, decizia.
- **Matricea de acoperire a piețelor**: familie → rânduri, surse medii, procent ≥ 2 surse, candidați, sursa posibilă.
- **Combinație**: set de leguri (pe meciuri diferite sau pe același meci), probabilitate comună, cotă, stare de vot.
- **Pâlnie**: numerele pe pașii dintre piețele evaluate și biletele publicate.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% din meciurile unei rulări au clasă de date (A–D) și lista surselor lipsă cu motiv; profilul reproduce tabelul M3 pe rulările 1–26 (aceleași procente, ±1 pp).
- **SC-002**: Pe rularea 26 (pâlnia se verifică pe fixture; fișa completă, cu probabilități pe surse și granular, se verifică pe datele live), toate cele 11 pariuri care au trecut de consiliu apar cu fișă completă, iar confirmate + respinse la vot + eșuate la validare + fără vot orb = 11.
- **SC-003**: Pe rularea 26, Chelsea–Villa Peste 1.5 (clasă așteptată A, verificată la Faza A: scor ≥ Q3 după calibrare) se ordonează înaintea lui Digenis–Omonia Sub 4.5 și Shafa–Qarabag X2 (clase mai mici) la o diferență de șansă sub 10 pp.
- **SC-004**: Fiecare respingere din raport (la vot, la validare, pe prag) și fiecare pariu lăsat pe dinafară de un plafon are un motiv cu cifre din date, nu din eticheta liniei: la vot șansa finală a pariului respins și pragul 1/cotă; la prag de șansă șansa și pragul (ex. 75% față de 78%); la plafon șansa pariului și a celui reținut; la validare cifra regulii care a picat (surse acoperite față de cele cerute; fixture-ul n-are niciun caz, deci se testează sintetic); la dezacord de consiliu sau de surse cifrele de acord (ex. 2/3 față de 3/3, sau cele două șanse): 0 motive fără cifră.
- **SC-005**: Registrul acoperă 47 din 47 de unelte de date și 30 din 30 de rute `/bets`, fiecare în exact un grup; un test pică când snapshot-ul comis de unelte sau contractul `/bets` are o rută fără intrare (sau invers).
- **SC-006**: Matricea de acoperire reproduce tabelul M2 (13.597 de rânduri, 70%, fără a doua sursă) și arată pentru fiecare familie decizia: sursă propusă sau „neconfirmabilă”.
- **SC-007**: Pe un meci cu matrice cunoscută, șansa comună a unei combinații pe același meci diferă de produsul marginalelor cu valoarea corectă (test analitic).
- **SC-008**: Raportul zilei se citește fără să deschizi alt fișier: pâlnia, profilul ligilor, fișele, tabelele de bilete și rutele neacoperite sunt în același document.

## Assumptions

- Serverul PredictCamp /bets nu aparține acestui depozit; plafonul listei scurte (6 + 2, un rând pe meci) și regula votului se schimbă doar prin anexă de contract și modificare pe server (constituția, constrângeri). Până atunci, cântărirea tuturor pariurilor se face în client și e marcată „fără vot orb”.
- Clasa de date se bazează pe prezența și calitatea surselor, nu pe rezultatele pariurilor; nu e o evaluare a calibrării unei ligi.
- Pragurile claselor (cuartile ale scorurilor măsurate) se calibrează o singură dată în Faza A a implementării, nu în plan, se păstrează în configurare și se recalculează doar la cerere.
- Rutele „fără funcție în client” au nevoie de un client și de un test de contract înainte să intre în flux; decizia de integrare e un pas de planificare, nu de specificare.
- Un model propriu derivat din λ-urile meciului poate da o a doua sursă pentru golurile pe echipă și reprize; pentru cornere și cartonașe, parametrii nu sunt calibrați, deci rămân „informativ”.
- Datele brute din `data/` provin din API-ul serverului la 21 dec 2026 și din istoricul rulărilor 1–26; ele se regenerează cu scripturile din același director.
- Reverificările, reglarea și emailurile rămân neschimbate.
