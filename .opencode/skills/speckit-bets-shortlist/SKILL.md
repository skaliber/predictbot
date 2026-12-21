---
name: speckit-bets-shortlist
description: '/bets pasul 13: Lista scurtă. Folosește când rularea /speckit-bets-run cere pasul `shortlist`; nu pentru întrebări despre un singur meci.'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.shortlist.md
---

# Pasul 13: Lista scurtă

$ARGUMENTS

**Cine:** scriptul. **Regulile de judecată:** `.opencode/skills/bets/SKILL.md`, Pasul 3c-ter (lista scurtă). **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` arată pasul `shortlist`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

Lista o compune comanda din pozițiile rundei 2, cu cotele din matrice și filtrele serverului (rotație, motor, scores24/FotMob). Nu o edita de mână și nu rula `council.js`.

## Analiza

Citește `excluded[]`: fiecare candidat scos are motiv. Prezinți și motivele. Dacă lista e aplecată spre linii extreme sau Sub (`node scripts/goalsContext.js --detail=… --shortlist=… --markdown`, `bias.biased`), o spui, cu contextul fiecărui pick pe goluri. Context obligatoriu pe meci, înainte de orice pick (6 întrebări, `node scripts/matchContext.js --detail=<detail.json> --external=data/external/scores24-<data>.json`): 1) cât valorează XI-ul față de adversar (`/fotmob/home|away/starters_market_value`); 2) ce formație joacă și cu ce formă pe teren; 3) ce meci a avut înainte (`/detail/teams/…/fatigue`); 4) ce meci urmează (`/detail/teams/…/next_match`); 5) ce miză are în competiție (`/detail/sheet/granular_sheet/table`); 6) ce miză are la următorul eveniment (`next_stake`: cupă europeană în ≤4 zile = rotație probabilă). Răspunsul fiecărei întrebări apare în `argument`; lipsa datelor se scrie „necunoscut”, nu se presupune. Echipă mare (lot ≥2×, clasament ≥8 poziții, goluri/meci ≥1 diferență) nu iese din listă din prudență sau fiindcă sursele nu se aliniază: ieșirea cere un motiv din context (rotație, absențe, miză la următorul), cu cifră.

## Rulări cu SubQ

Rulare cu SubQ: opinia SubQ nu intră în lista scurtă.

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js push-shortlist --report=.bets/tmp/report.json --external=data/external/scores24-<data>.json --pipeline=data/pipeline/<data> --detail=.bets/tmp/detail.json
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

Serverul acceptă lista (verifică 3/3, praguri, plafoane, cote). Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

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