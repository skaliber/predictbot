# Plan de implementare: Cântărirea pariurilor pe date măsurate

**Branch**: `claude/jolly-einstein-db6404` (directorul: `specs/005-data-led-weighing`) | **Date**: 2026-12-21 | **Spec**: [spec.md](spec.md)

**Input**: [spec.md](spec.md), baza măsurată din [data/](data/), constituția v1.0.0.

## Summary

Spec-ul cere patru lucruri măsurabile: (1) clasă de date A–D pe meci, decisă din surse și nu din numele ligii;
(2) toate pariurile care trec de consiliu cântărite și expuse cu fișă, fără plafon de afișare; (3) un registru al
**tuturor** rutelor API (47 de unelte de date + rutele serverului `/bets`), cu decizie pentru fiecare; (4) matrice de
acoperire a piețelor și combinații (același meci, 4+ leguri).

Abordarea tehnică: module pure noi în `src/bot/` și `src/lib/` (fără rețea în teste), config în `config/`, scripturi de
raport în `scripts/`, integrare în `shortlistCouncil` (înlocuiește `majorBonus`) și în `slip-options`. Rutele
neintegrate trec întâi printr-un **probe măsurat pe 34 de ligi** (task de măsurare), apoi fiecare primește decizie
înregistrată în registru; nimic nu intră în probabilitate fără dovadă (principiul de prudență: sursele noi doar coboară,
ca scores24 și FootyStats, până se măsoară pe istoric).

## Technical Context

**Language/Version**: Node.js (ESM), serverul rulează Node 20; testele `node --test tests/*.test.js` (fără glob intern).

**Primary Dependencies**: doar cele existente (`dataFetcher.js`, `marketMatrix.js`, `sameMatch.js`, `legCards.js`, `slipOptions.js`, `council.js`); nicio dependență nouă.

**Storage**: fișiere JSON: `config/data-tiers.json`, `config/route-registry.json`, `config/market-allowlist.json`; rapoarte în `data/reports/<data>/`; istoricul rulărilor vine din serverul `/bets` (`history`), cache local în `.bets/tmp/`.

**Testing**: `node --test`, valori analitice, fixture-uri în `tests/fixtures/` (extrase din `specs/005-data-led-weighing/data/`), fără rețea (constituția II).

**Target Platform**: sandbox + VPS (`/var/www/predictbot`, port 3081), fără Python.

**Project Type**: bibliotecă + CLI (scripturi `node scripts/*.js`).

**Performance Goals**: profilul și matricea de acoperire pe 252 de meciuri în sub 5 s locale; probe-ul de rute pe 34 de ligi (19 rute, ~18 cereri pe ligă + 1 pe `/matches/{slug}/data` pentru id-uri, ≈ 650) sub 120 cereri/min (limiter existent), cu `--max-calls=700` și cache.

**Constraints**: contractul serverului `/bets` are prioritate (lista scurtă 6 + 2, un rând pe meci, plafoane pe tip se schimbă doar printr-o anexă de contract și pe server); secretele doar prin `withSecrets.js`; rate limit 120/min pe chei publice, 6.000/min pe admin; PlayerElo 500/lună, 5Dollar 60/oră se respectă.

**Scale/Scope**: 34 de ligi, ~250 de meciuri pe 9 zile, ~78 de rânduri pe meci; registru de 47 de rute de date + 30 de rute `/bets`; probe ≈ 650 de cereri (`--max-calls=700`).

## Constitution Check

| Principiu | Verdict | Cum e respectat |
|---|---|---|
| I. Probabilitatea decide, cota informează | **PASS cu excepție justificată** | Efect măsurat pe rularea 26: candidații au 0,78–0,88, deci toți 11 sunt în fereastra de 10 pp față de 0,88 și ordinea e practic după clasă, apoi probabilitate; fereastra e parametru (`tier_window_pp`), minimul cerut de SC-003 e ~7 pp (Shafa / Digenis 87% vs Chelsea ~80%), iar valoarea 10 se poate coborî după măsurare. Excepție: în fereastra de 10 pp față de cea mai mare probabilitate, clasa de date poate trece înaintea probabilității (ex. Chelsea Peste 1.5, ≥ 78% în consiliu, granular 79,6%, înaintea lui Shafa X2, 87% în consiliu). Justificare: cererea explicită a utilizatorului din 21 dec 2026 (ligile cu date au prioritate) și faptul că probabilitatea e minimul surselor, deci una de 88% pe 2 surse cântărește mai puțin decât 80% pe 6. În afara ferestrei decide probabilitatea; nimeni nu e exclus pe clasă. Se documentează în CLAUDE.md (task T-doc mai jos) și în descrierea PR-ului, conform guvernanței. FR-023 afișează pragul 1/cotă dar nu respinge nimic pe cotă lipsă. Votul orb din server rămâne, iar discrepanța (cote reale mici vs fără cotă) se documentează ca dependență de server. |
| II. Cod → test → commit → push | PASS | Fiecare modul nou are test cu valori analitice și fixture; `npm test` verde înainte de commit. |
| III. Reguli în cod, nu în prompt | PASS condiționat | Clasa, registrul, acoperirea și combinațiile sunt module testate. Pragurile claselor sunt cuartile calibrate la Faza A (nu valori fixate acum); gate-ul se închide când `config/data-tiers.json` există cu data calibrării. |
| IV. Verificare completă, reglare oficială | PASS | Toate pariurile cu fișă și motiv; `verify_list` neatins; reglarea rămâne din `/stats`. |
| V. Rotația scoate rezultatul | PASS | Combinațiile pe același meci moștenesc rotația (orice piață de rezultat pe echipa rotită iese și din combinații). |
| VI. Secrete și server partajat | PASS | Probe-ul de rute folosește `withSecrets.js`; nu se scrie nicio cheie în `data/`; nu se ating alte aplicații. |

**Constrângerea suplimentară**: plafonul listei scurte nu poate fi schimbat din client. Plan: anexă de contract propusă
(`contracts/server-extension.md`), nu cod. Fără ea, pariurile din afara listei rămân „fără vot orb”. Nu e o încălcare.

**Re-evaluare după design**: PASS pe toate; fără intrări în Complexity Tracking.

## Project Structure

### Documentație (acest feature)

```text
specs/005-data-led-weighing/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
├── data/                              # baza măsurată (rulări 1–26)
└── contracts/
    ├── route-registry.md              # TOATE rutele: 47 de date + 30 /bets, cu decizie
    ├── route-registry.schema.json     # forma config/route-registry.json
    ├── data-tier.schema.json          # profil de ligă, clasă de meci, config cuartile + tier_window_pp
    ├── report-sections.md             # secțiunile raportului zilei și ordinea lor
    └── server-extension.md            # anexă de contract propusă (limita 6+2, un rând pe meci)
```

### Cod sursă (rădăcina depozitului)

```text
config/
├── data-tiers.json                    # ponderi, praguri A–D, versiune, data calibrării
├── route-registry.json                # cele 47 + 30 de rute: grup, consumator, decizie
├── api-tools.snapshot.json            # lista comisă a celor 47 de unelte (sursa de adevăr a testului)
└── market-allowlist.json              # NOU, inițial [] (azi lipsește)
# `config/` e director nou (nu există în repo; `marketValidation.js` așteaptă `config/market-allowlist.json` și întoarce listă goală fără el)

src/bot/marketValidation.js                # MODIFICAT (FR-018): `allowlistStatus()` (NOU) raportează lipsa lui `config/market-allowlist.json`; `loadAllowlist` rămâne neschimbată (acceptă doar tablou, altfel `[]`) (azi întoarce `[]` fără semnal)
src/bot/betsCompose.js                  # MODIFICAT: `composeSlips` nu pune în bilet leguri respinse la vot (FR-021; azi P1 conține Trabzonspor 1X); `composeShortlist` (linia 53) pasează `{ tiers }` la `shortlistCouncil`
scripts/council.js                      # MODIFICAT: apelul `shortlistCouncil` (linia 127) pasează `{ tiers }`
scripts/reviewPanel.js                  # MODIFICAT: nu mai importă `isMajorLeague` (liniile 23, 312); `sieveReason` primește clasa, nu `major`
src/bot/pickReasons.js                  # MODIFICAT: textul „ligă cu date complete (+2pp)” (liniile ~299–304) devine clasa de date + fereastra
AGENTS.md, CLAUDE.md                    # MODIFICAT (T-doc): fraza „+2pp / majorBonus” (AGENTS.md:361)
extensions/bets/commands/speckit.bets.shortlist.md  # MODIFICAT (sursa skill-ului); apoi `python3 extensions/bets/build.py --install` regenerează `.claude/skills/speckit-bets-*`; plus `.claude/skills/bets/SKILL.md`
scripts/bets.js                         # MODIFICAT: `slip-options` apelează dayReport.js; `compose-slips` folosește regula nouă; `open` face pasul 0 `health_check` (API căzut ⇒ oprire)
scripts/matchDetail.js                  # MODIFICAT: CLI; apelează `src/bot/routeCollect.js` și pune rezultatul în fișă
src/lib/schema.js                       # MODIFICAT: `validate` acceptă `type` ca tablou (schema registrului folosește ["string","null"]); test în tests/schema.test.js (NOU)
src/bot/betsPayloads.js                 # MODIFICAT: `routesSheet` (curățat de proză de piață, plafon 12 KB) pentru `sheet.routes`, ca `footystatsSheet`
src/bot/marketSelector.js               # MODIFICAT: `get_match_batch_simulations` ca sursă `lower_only` (nu numără la „≥ 2 surse”)
src/dataFetcher.js                     # MODIFICAT: se exportă `request` și `orNull` (azi locale), pentru src/routes/sources.js

src/lib/
├── matchInfo.js                       # MODIFICAT: `LEAGUE_LABEL` acoperă azi 19 din cele 34 de ligi măsurate; se extinde la toate, ca „liga cu țara în față” să funcționeze
└── routeRegistry.js                   # încarcă registrul, diff față de lista de unelte / contract

src/bot/
├── dataTier.js                        # leagueProfile(), matchDataScore(), tierOf()
├── coverageMatrix.js                  # matricea pe familii (M2), sursa propusă, familia „jucători” neacoperită, câmpuri /totals nefolosite (FR-014, FR-017)
├── dayReport.js                       # raportul zilei: secțiunile din contracts/report-sections.md (SC-008)
├── combos.js                          # combinații: același meci (matrice) + 2..N leguri
├── funnel.js                          # pâlnia cu verificarea sumei stărilor
├── council.js                         # MODIFICAT: shortlistCouncil ordonează după clasă, nu majorBonus
├── legCards.js                        # MODIFICAT: clasa pe fișă
└── slipOptions.js                     # MODIFICAT: tabele cu combinații noi, clasă, fără plafon de afișare

src/bot/routeCollect.js                 # NOU: `collectMatchRoutes` (per meci) și `collectDayRoutes` (rezultat în data/pipeline/<data>/routes-day.json); sources injectat, fără rețea în teste
src/routes/                            # clienți noi, fiecare doar după decizia din registru
├── sources.js                         # batch_simulations, ai_analyses, standings, squad, … (după probe; `ml_1x2` are deja client); folosește `request`, `limiter`, `ApiError`, `orNull` din dataFetcher.js (120 req/min), nu un client nou
└── probe.js                           # probe pe ligi, scrie data/reports/<data>/route-probe.json

scripts/
├── dayReport.js                       # CLI subțire: --funnel=<fixture> --markdown; folosit și de bets.js slip-options
├── dataTiers.js                       # profil + clase + calibrare praguri (--calibrate)
├── routeRegistry.js                   # verifică registrul (exit 1 la rută neclasificată), --probe
├── coverage.js                        # matricea de acoperire
└── runFeatures.js                     # extragerea cifrelor din server (parametrizat, fără căi absolute)
# raportul zilei NU extinde scripts/report.js (leaderboard acuratețe): iese din `bets.js slip-options --markdown`, care apelează dayReport.js

tests/
├── dataTier.test.js
├── routeRegistry.test.js
├── coverageMatrix.test.js
├── combos.test.js
├── matchInfo.test.js                  # ACTUALIZAT: etichete de țară pentru toate cele 34 de ligi (FR-001, raport)
├── funnel.test.js   # + caz sintetic cu failed_validation > 0
├── routesSources.test.js              # clienții din src/routes/sources.js, fără rețea (constituția II)
├── routeCollect.test.js               # NOU: parametrii rutelor, `no_id`, rutele pe zi
├── betsPayloads.test.js               # NOU: `routesSheet` (scrub + plafon 12 KB)
├── routeProbe.test.js                 # probe.js pe route-probe-sample.json, fără rețea
├── dayReport.test.js                  # SC-004 (la vot: cifra din motiv = `final_prob` formatată în %, nu orice „%”; la prag: șansa și pragul; potrivire `excluded[]` prin (`slug`, `selection`); la plafon (inclusiv plafon pe tip, caz sintetic): șansa pariului și `why.retained.prob`; la validare: surse acoperite vs cerute, test sintetic; la dezacord între surse / consiliu: cifrele de acord din motiv, ex. „2/3 < 3/3”), SC-008
├── shortlistTier.test.js
├── legCards.test.js                   # ACTUALIZAT: clasa, vote_state, threshold_note (FR-008)
├── bets.test.js                       # ACTUALIZAT: regresie FR-021 pe `run-26-funnel.json`
├── pickReasons.test.js                # ACTUALIZAT: `major: true` (linia 86) → clasa de date
├── council.test.js                    # ACTUALIZAT (conține și testele `slipOptions`): fără majorBonus, fereastra de 10 pp, fără plafon de afișare, aceeași linie în bilete diferite (FR-022)
├── marketSelector.test.js             # ACTUALIZAT: `config/market-allowlist.json` lipsă / gol (FR-018)
└── fixtures/
    ├── run-features-sample.json       # subset din data/run-features-1-26.json; include obligatoriu cele 6 meciuri din 21 dec (Chelsea, Shafa, Digenis, HamKam, Rio Ave, Trabzonspor), pentru SC-003
    ├── run-26-funnel.json             # COMIS (11 pariuri, lista scurtă 5+1, voturi, bilet): baza SC-002..SC-004; copie în specs/…/data/
    └── route-probe-sample.json
```

**Structure Decision**: proiect unic (CLI + bibliotecă). Modulele noi urmează convenția existentă (`src/bot/*` logică pură, `src/lib/*`
infrastructură, `scripts/*` CLI subțire). `src/routes/` e nou doar pentru clienții de rute activate din registru, ca să nu umfle `dataFetcher.js`.

## Faze

**Faza A (măsurare, fără schimbare de comportament)** — `config/route-registry.json` + `config/api-tools.snapshot.json` (alocate aici), `scripts/runFeatures.js` (extrage și `lineup_type`), export `request`/`orNull` din `dataFetcher.js` (necesar probei), `scripts/dataTiers.js`, `scripts/coverage.js`, `scripts/routeRegistry.js` (+ `src/routes/probe.js`), `dataTier.js` (calibrarea cuartilelor, verificarea că Chelsea ≥ Q3), `coverageMatrix.js`, `routeRegistry.js` + snapshot, `funnel.js` (doar calculul pâlniei din fixture), probe pe 34 de ligi. Rezultat: rapoarte reproductibile, SC-001, SC-005, SC-006.

**Faza B (comportament)** — clasa în `shortlistCouncil` și în fișe (cu `council.js`, `scripts/council.js`, `betsCompose.js`, `scripts/reviewPanel.js`, `pickReasons.js` și T-doc: AGENTS.md / CLAUDE.md / sursa skill-urilor și `build.py --install`), tabelele fără plafon, `dayReport.js` (raportul cu pâlnia, SC-002, SC-004 și SC-008), `betsCompose.js` (FR-021), `scripts/bets.js` (`slip-options` → `src/bot/dayReport.js`; `compose-slips`), `src/bot/legCards.js` (clasa și `vote_state` pe fișă), `scripts/dayReport.js` (CLI), `src/lib/matchInfo.js`, `src/bot/marketValidation.js` și `config/market-allowlist.json` (FR-018). Rezultat: SC-002, SC-003, SC-004, SC-008 (`shortlistCouncil(picks, { tiers })`, fereastra `tier_window_pp`).

**Faza C (surse și combinații)** — clienții de rute decise „integrare” în registru (`src/routes/sources.js`), `combos.js` (combinațiile din matrice) și tabelele de combinații din `slipOptions.js` plus secțiunea 7 din `dayReport.js` (mutate din B în C, ca să nu apară înaintea `combos.js`). Rezultat: SC-007; sursele noi doar coboară.

**Maparea cerințelor pe module și teste**

| Cerință | Modul | Test |
|---|---|---|
| FR-004 | `council.js`, `scripts/council.js`, `scripts/reviewPanel.js`, `pickReasons.js`, `betsCompose.js` | `shortlistTier.test.js`, `council.test.js`, `pickReasons.test.js` |
| FR-011, FR-012 | `routeRegistry.js`, `src/routes/probe.js`, `src/routes/sources.js` | `routeProbe.test.js` (disponibilitate), `routesSources.test.js` (clienți integrați) |
| Etichete `Ora (RO) / Liga / Meci` cu țara (CLAUDE.md „Tabelele prezentate”; SC-008) | `src/lib/matchInfo.js` (`LEAGUE_LABEL` pe toate cele 34 de ligi; `Super League` e ambiguă Elveția/Grecia, deci țara se ia din profilul ligii, nu din numele singur) | `matchInfo.test.js` (se schimbă aserțiunea de la linia 20, care cere azi `Super League` neschimbată) |
| SC-001 / R11 | `scripts/runFeatures.js` | `dataTier.test.js` (fixture) |
| FR-011 (client) | `src/dataFetcher.js` (export `request`/`orNull`) | `routesSources.test.js` |
| FR-001..FR-005 | `dataTier.js`, `scripts/dataTiers.js`, `config/data-tiers.json`; randat în `dayReport.js` (secțiunile 2–3) | `dataTier.test.js`, `dayReport.test.js` |
| FR-006, FR-008, FR-010, FR-023 | `legCards.js`, `dayReport.js` | `legCards.test.js`, `dayReport.test.js` |
| FR-007 | `slipOptions.js`, `dayReport.js` | `council.test.js` (slipOptions), `dayReport.test.js` |
| FR-009 | `funnel.js` | `funnel.test.js` |
| FR-011..FR-014 (raport) | `dayReport.js` (secțiunea 9) | `dayReport.test.js` |
| FR-013 | `routeRegistry.js`, `config/route-registry.json` | `routeRegistry.test.js` |
| FR-014 | `coverageMatrix.js` (`unused_fields`) | `coverageMatrix.test.js` |
| FR-015..FR-017 | `coverageMatrix.js`, `scripts/coverage.js`; randat în `dayReport.js` (secțiunea 8) | `coverageMatrix.test.js`, `dayReport.test.js` |
| FR-018 | `config/market-allowlist.json`, `src/bot/marketValidation.js` (MODIFICAT: `allowlistStatus()` raportează lipsa fișierului, `loadAllowlist` neschimbată), `dayReport.js` secțiunea 8 | `marketSelector.test.js` (existent) + caz fișier lipsă |
| FR-019, FR-020 | `combos.js`, `sameMatch.js`; randat în `dayReport.js` (secțiunea 7, extins în Faza C) | `combos.test.js` (valori analitice), `dayReport.test.js` |
| FR-021 | `betsCompose.js` (`composeSlips`), `scripts/bets.js` | `bets.test.js` (existent, linia 117) + test nou pe fixture: biletul 15 cu Trabzonspor 1X respins nu se mai compune |
| FR-022 | `combos.js`, `slipOptions.js` | `combos.test.js`, `council.test.js` (slipOptions) |
| FR-024 | toate; reguli în `src/`, nu în SKILL.md | revizuirea constituției III la PR |
| SC-001 | `dataTier.js` | `dataTier.test.js` pe fixture: ordinea relativă a mediilor pe ligă **și** reproducerea tabelului M3 ±1 pp |
| SC-002, SC-004, SC-008 | `funnel.js`, `dayReport.js` | `funnel.test.js`, `dayReport.test.js` |
| SC-003 | `council.js` | `shortlistTier.test.js`, `council.test.js` |
| SC-005 | `routeRegistry.js`, `config/api-tools.snapshot.json` | `routeRegistry.test.js` |
| SC-006 | `coverageMatrix.js` | `coverageMatrix.test.js` |
| SC-007 | `combos.js` | `combos.test.js` |

**Task de documentare (T-doc)**: la Faza B se actualizează `CLAUDE.md` (secțiunea „Lista scurtă”: `majorBonus +2pp` → fereastra `tier_window_pp`, clasa de date, `shortlistCouncil(picks, { tiers })`) și skill-urile `/bets` / `speckit-bets-shortlist`, ca principiul I și guvernanța cer.

**Faza D (server)** — anexa de contract; implementarea pe server e în afara acestui depozit.

Ordinea contează: B depinde de A (clasa), C depinde de decizia din registru (A).
