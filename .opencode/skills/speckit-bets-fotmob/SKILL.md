---
name: speckit-bets-fotmob
description: '/bets pasul 06: FotMob. Folosește când rularea /speckit-bets-run cere pasul `fotmob`; nu pentru întrebări despre un singur meci.'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.fotmob.md
---

# Pasul 06: FotMob

$ARGUMENTS

**Cine:** agentul, în browser real, meci cu meci. **Regulile de judecată:** `.opencode/skills/bets/SKILL.md`, Pasul 3 (FotMob). **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` arată pasul `fotmob`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

Pune în intrarea meciului, sub `fotmob`, **toată** ieșirea lui `fotmob-extract.js` (cu `starters`): ea e baza de comparație la reverificare. Negăsit: `{"ok": false, "reason": "…", "tried": [url]}`.

## Analiza

Verifică `lineup_type`, numărul de titulari (11+11) și indisponibilii. XI-ul ăsta e baza reverificării.

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js push-fotmob --external=data/external/scores24-<data>.json
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

`missing.fotmob` e gol. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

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