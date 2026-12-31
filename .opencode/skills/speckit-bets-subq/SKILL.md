---
name: speckit-bets-subq
description: '/bets pasul 10: A doua opinie SubQ. Folosește când rularea /speckit-bets-run cere pasul `subq`; nu pentru întrebări despre un singur meci.'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.subq.md
---

# Pasul 10: A doua opinie SubQ

$ARGUMENTS

**Cine:** scriptul (doar la rulările cu `--with-subq`). **Regulile de judecată:** `.opencode/skills/bets/SKILL.md`, Pasul 3c-ter. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` arată pasul `subq`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

`node scripts/withSecrets.js node scripts/subq.js ask --detail=.bets/tmp/detail.json --external=data/external/scores24-<data>.json`
Rulează-l **în fundal** (`run_in_background`): la ferestre mari trece de 10 minute. Fiecare meci se salvează pe loc, deci o rulare întreruptă se reia cu aceeași comandă. Trimite datele fără cote și fără pick-uri la SubQ Snap și Savant (specs/003-subq-advisory). Un model care nu răspunde rămâne `unavailable`, cu motivul: nu completezi nimic și spui utilizatorului. Jumătate din meciuri primesc opinia în dosar, restul sunt control. **Nu** deschizi și nu pui în prompturi fișierele din `data/subq/`. Se face **o singură dată, înainte de runda 1**.

## Analiza

SubQ primește și `/detail/sheet/footystats/…` (fără cote), ca restul fișei.

SubQ primește din laborator doar `/detail/sheet/lab` (modelele fără cotă), niciodată `detail-lab.json`.

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js push-detail --detail=.bets/tmp/detail.json --subq
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

`next` nu mai cere `subq`. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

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