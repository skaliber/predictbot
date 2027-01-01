---
name: speckit-bets-council-r1
description: '/bets pasul 11: Consiliu, runda 1. Folosește când rularea /speckit-bets-run cere pasul `council1`; nu pentru întrebări despre un singur meci.'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.council-r1.md
---

# Pasul 11: Consiliu, runda 1

$ARGUMENTS

**Cine:** 3 subagenți (c1, c2, c3), independenți. **Regulile de judecată:** `.opencode/skills/bets/SKILL.md`, Pasul 3c-ter. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` arată pasul `council1`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

**Locul tău, primul lucru:** `node scripts/withSecrets.js node scripts/bets.js seat --role=council --seat=cN --name="<numele tău>"`. Secretul primit e doar al tău: îl dai în `--agent=` și **nu** îl scrii în fișiere, în răspuns sau în prompturi. Orchestratorul nu rulează `seat`. Agent căzut: cel nou preia cu `--takeover-reason="…"`, iar tot ce trimisese locul nu mai numără și se reface.

Fiecare membru primește doar dosarul lui (`node scripts/withSecrets.js node scripts/bets.js dossier --role=council --round=1 --member=cN --agent=<secret>`, apoi același cu `--paths`), fără cote. Cel mult 2 pick-uri pe meci (rezultat + goluri), șansă ≥ 75%, argument din cifre. Fără pick: `no_pick_reason`. Pornește-i **unul câte unul**. Orchestratorul nu scrie în locul lor.

- Un singur subagent pe loc, pentru toate meciurile; îl reiei cu `SendMessage` (runda 2, revalidare, vot nou). Un agent nou înseamnă preluare și reface ce trimisese locul (la vot: doar meciurile nedezvăluite).

## Analiza

Ordinea de judecată: 1) formă și formă pe teren; 2) `own` vs ensemble / Monte Carlo; 3) H2H; 4) granular (linie calibrată, n, interval); 5) oboseală și rotație (`/detail/teams/home|away/fatigue`: zile de pauză, meciuri în 14 zile, ultimul meci și competiția; `null` = necunoscut, nu odihnit); 6) absențe. Abia apoi alegi piața. Pe goluri: o linie extremă (Sub 4.5, Peste 0.5) trece aproape oricând și nu e dovadă. Ceri contextul cu `node scripts/goalsContext.js --detail=<detail.json> --pick="slug|Under 4.5"`: forma pe teren, frecvența liniei la echipe și în ligă, H2H și media ligii, cu cifre. Propui linia pe care o susține contextul (`Cea mai strânsă linie susținută`), nu cea care doar trece pragul de șansă. Context obligatoriu pe meci, înainte de orice pick (6 întrebări, `node scripts/matchContext.js --detail=<detail.json> --external=data/external/scores24-<data>.json`): 1) cât valorează XI-ul față de adversar (`/fotmob/home|away/starters_market_value`); 2) ce formație joacă și cu ce formă pe teren; 3) ce meci a avut înainte (`/detail/teams/…/fatigue`); 4) ce meci urmează (`/detail/teams/…/next_match`); 5) ce miză are în competiție (`/detail/sheet/granular_sheet/table`); 6) ce miză are la următorul eveniment (`next_stake`: cupă europeană în ≤4 zile = rotație probabilă). Răspunsul fiecărei întrebări apare în `argument`; lipsa datelor se scrie „necunoscut”, nu se presupune. Echipă mare (lot ≥2×, clasament ≥8 poziții, goluri/meci ≥1 diferență) nu iese din listă din prudență sau fiindcă sursele nu se aliniază: ieșirea cere un motiv din context (rotație, absențe, miză la următorul), cu cifră.

`/detail/sheet/footystats/…`: `prematch.xg` (cu `verified`), `prematch.ppg`, `prematch.potentials`, `form.home|away[]` și `estimated_lineup.home|away` (cu `caveats[]`). Citează-le la fel ca pe restul căilor. xG-ul și potențialele sunt ale furnizorului, nu o piață; lotul estimat nu e echipa oficială.

`/detail/sheet/lab/median` e mediana unor modele fără cotă, mai slabe decât piața: context pe 1X2, nu argument principal. `covered: false` = liga nu e acoperită, nu un semnal.

`/detail/sheet/bots` arată șansele 1/X/2 ale celor 7 boți PredictBot, fără preț, și câți au aceeași direcție. Întâi îți formezi părerea din date, abia apoi te uiți la ele. Nu e dovadă (`bets.js post` refuză căile de sub el) și nu schimbă singur o șansă: boții folosesc aceleași modele, deci 7 din 7 nu sunt 7 păreri independente. Unde te contrazic, recitești datele, nu te aliniezi.
- **Dovezi, nu afirmații.** `dossier … --paths --slug=<meci>` (mereu pe un singur meci, altfel ieșirea se taie) listează `cale⇥valoare`. Fiecare piață aleasă citează cel puțin 3 dovezi copiate de acolo, exact: căi diferite, minimum 2 cu valoare numerică; slug-ul, sursa, URL-ul și datele nu contează ca dovadă. Serverul le compară și refuză ce nu se potrivește. Ce nu e în dosar nu se scrie nici în `argument`.
- Pe fiecare piață: cel puțin o cifră care susține și, dacă există, cea mai puternică împotrivă (o spui în `argument`).

## Rulări cu SubQ

Unele meciuri au `/detail/sheet/subq` (SubQ Snap și Savant). Formează-ți **întâi** părerea din date, apoi compară; spune în `argument` unde diferi. E informativ: nu e dovadă (citirea de sub calea aceea e refuzată). `key_facts` trimit la căi reale: poți cita calea originală.

## Forma cererii

```jsonc
{"member":"c1","slug":"…","rationale":"…","picks":[{"selection":"1X","prob":0.82,"argument":"…","evidence":[{"path":"/detail/sheet/own/home","value":45.2},{"path":"/detail/sheet/totals_goals/lines/2.5","value":0},{"path":"/…","value":"…"}]}]}
// fără pick: "picks":[], "no_pick_reason":"…". O cerere pe membru și pe meci.
```

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js post council --round=1 --agent=<secret> --file=- <<'EOF'
<JSON-ul din „Forma cererii”>
EOF
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

3 poziții pe fiecare meci. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

## Reguli care nu se negociază

- Forma API de aici are prioritate față de SKILL.md: agenții **nu** scriu fișierele `council-*`, `review-*`, `vote-*`, `picks-*` din `data/external`, iar `reviewPanel.js` și `council.js` nu se rulează. SKILL.md spune doar cum judeci.
- Subagenții pornesc unul câte unul, chiar dacă SKILL.md spune „în paralel”.
- Retrimiți un pas deja acceptat (date corectate, sursă revenită) cu `push-… --slug=S`.
- Sursa nu răspunde sau n-are buget: `bets.js step --slug=S --step=<pas> --status=failed|blocked_budget --reason="…"` (doar pașii pe meci).

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Pagina nu există: `unavailable`, din fișier, cu paginile deschise.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.