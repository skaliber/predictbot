---
name: speckit-bets-matrix
description: '/bets pasul 09: Matricea de piețe. Folosește când rularea /speckit-bets-run cere pasul `markets`; nu pentru întrebări despre un singur meci.'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.matrix.md
---

# Pasul 09: Matricea de piețe

$ARGUMENTS

**Cine:** scriptul. **Regulile de judecată:** `.opencode/skills/bets/SKILL.md`, Pasul 3c+ și 3c-bis. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` arată pasul `markets`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

`node scripts/withSecrets.js node scripts/matchPipeline.js --report=.bets/tmp/report.json --detail=.bets/tmp/detail.json --date=<data>`
Codul 3 = etape lipsă (lista e în `data/pipeline/<data>/index.json`): completează-le și rulează din nou. Selectorul (`marketSelector.js`) nu se rulează în fluxul ăsta. Dacă matricea se reface (dispută rezolvată, `stale_pick`), trimiți cu `--slug=S`.

## Analiza

Pe fiecare piață: sursele, `prob_eval` = minimul, EV, verdictul și motivul. O piață fără cotă rămâne `fara_cota`, nu dispare.

FootyStats (`footystats_xg`, `footystats_potentials`) doar coboară probabilitatea și nu numără la „≥ 2 surse"; `FOOTYSTATS_*` din motive explică dezacordul. Etapa `footystats` e opțională, cu starea ei în `index.json`.

`market_lab` = mediana modelelor ProphitBet ancorate la cotă: la nivelul pieței, fără avantaj sigur. Lângă `market` doar coboară și nu numără la „≥ 2 surse”; fără piață numără ca o sursă. `LAB_INDEPENDENT_DISAGREES` e notă: nu schimbă șansa.

## Rulări cu SubQ

Rulare cu SubQ: după matrice `next` cere `subq`, înainte de runda 1 a consiliului.

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js push-markets --pipeline=data/pipeline/<data>
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

`missing.markets` e gol. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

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