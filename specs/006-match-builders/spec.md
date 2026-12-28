# Specificație: builderele PredictCamp în fluxul /bets

**Feature Branch**: `006-match-builders` · **Created**: 2026-12-25 · **Status**: implementat, în review

**Input**: PredictCamp publică din 24 dec 2026 un builder pe meci (două selecții, șansă combinată, preț de referință):
`GET /builders?date=`, `GET /matches/{slug}/builder`, `GET /builders/model`. Cerința: să intre în fluxul de pariere, separat,
fără să slăbească nicio poartă.

## Date măsurate (API real, 25 dec 2026)

- 26 dec: 29 de meciuri în slate, 29 cu builder. Zilele fără meciuri: `count: 0`.
- Prețul de referință e în fereastra 1.6–2 și e **produsul cotelor medii**; un Bet Builder la casă plătește de regulă mai puțin.
- Modelul `builder_v3-early-7a6f0bd8`: test final 0 buildere, live 0 buildere, deci **nevalidat**. Piața are ponderea 0,791 în probabilitate.
- Exemplu: Club Brugge – Charleroi, Goluri Peste 1.5 (84%) + Cornere Sub 11.5 (59%), combinat 50%, preț 1.6: cota corectă 2, EV −20%.

## Cerințe

- **FR-001** Fiecare meci cu fișă are în `<detail>-builders.json` builderul sau `{ status, reason }`. Un apel pe zi (București); apel pe meci
  doar pentru cele nelistate, ca să aibă motivul. Zero apeluri pe meci când builderele sunt oprite sau lista a căzut;
  prima citire căzută pe meci oprește restul. Fișa se scrie înainte de primul apel.
- **FR-002** Nicio stare (`BUILDERS_OFF`, 404, 422, 5xx, formă necunoscută, lipsă preț) nu oprește fișa sau raportul.
- **FR-003** Builderul e **o singură sursă**: nu intră în `prob_eval`, nu numără la „≥ 2 surse", nu schimbă clasa de date, motivele, consiliul, votul
  sau biletele.
- **FR-004** Consiliul, validatorii, votanții și SubQ **nu îl văd**: probabilitatea lui vine în cea mai mare parte din cote, deci ar aduce piața în dosarul orb
  (constituția, principiul I). Stă în fișierul lui, pentru că textele de pas dau calea lui `detail.json` și votanților
  (`matchContext.js --detail=`); `detailStep` îl scoate oricum. Fișa trimisă are aceleași chei ca înainte.
- **FR-005** Raportul zilei are secțiunea 11: ambele selecții cu șansele lor, șansa combinată **din API** (niciodată produsul), prețul de referință, cota corectă 1/p,
  EV-ul, și când e negativ; versiunea modelului și „nevalidat încă" cât timp testul final are 0 buildere.
- **FR-006** Fiecare leg se compară cu rândul nostru din matrice: `de acord` (diferență sub 15 pp), `nu e de acord` (≥ 15 pp), `neevaluat` (sub 2 surse,
  piață necunoscută sau doar granular brut). „De acord" nu e confirmare: ambele citesc PredictCamp și piața.
- **FR-007** Builderele nu intră în bilete. Rotația masivă pe partea selecției (principiul V) și meciul scos din rulare se marchează cu ⛔.
- **FR-008** Se păstrează ultima citire dinainte de start și se reglează din `/matches/{slug}/stats` (principiul IV). `builder.result` stă alături; o diferență
  se raportează și nu se numără. Ora curentă a meciului se citește întâi: mutat cu peste o oră = nerezolvat definitiv, „reprogramat”; ora necitită =
  în așteptare. Un builder retras înainte de start e marcat și nu se reglează. O citire căzută păstrează verdictele deja scrise. Raport: declarat față de observat, Brier, randament la prețul de referință, avertisment sub 100 de buildere.

## Nu se face

- **Crawlerul** (`botPredictCrawler.js`) și **serverul HTTP**: crawlerul scrie predicțiile personalităților, iar builderul nu e o personalitate și nu votează;
  API-ul păstrează 60 de zile, deci nu se pierde istoric.
- **Contractul serverului /bets**: neschimbat; nimic despre buildere nu pleacă la server. Vezi [`contracts/server-proposal.md`](contracts/server-proposal.md).

## Goluri + cartonașe (PredictCamp spec 189)

- **FR-009** `cards_total` se numește `Cards Over|Under N` (în matrice: sursele de cartonașe pe care le avem, altfel `neevaluat`). Perechea n-are preț: fără preț de
  referință, EV sau randament. Ponderea pieței din secțiunea 11 nu se aplică jumătății de cartonașe și textul o spune.
- **FR-010** Total cartonașe = galbene + roșii din `/matches/{slug}/stats`, toate patru cifrele prezente; al doilea galben numărat o dată, ca roșu
  (verificat pe Getafe – Levante, 20 dec 2026: evenimente 4 și 3+1, `/stats` galbene 4-3, roșii 0-1).
- **FR-011** Ca site-ul: citit la cel puțin 24 h după start; prelungiri = `void`; fără număr la 72 h de la start = `void`, definitiv. `void` nu intră în
  rata observată; un verdict PredictCamp diferit se raportează ca diferență. Builderele fără cartonașe se reglează ca înainte.
