---
name: speckit-bets-fotmob
description: '/bets pasul 04: FotMob'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.fotmob.md
---

# Pasul 04: FotMob

$ARGUMENTS

**Cine:** agentul, în browser real, meci cu meci. **Regulile de judecată:** `.claude/skills/bets/SKILL.md`, Pasul 3 (FotMob). **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js next` trebuie să arate pasul `fotmob`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

Pune în intrarea meciului, sub `fotmob`, **toată** ieșirea lui `fotmob-extract.js` (cu `starters`): ea e baza de comparație la reverificare. Negăsit: `{"ok": false, "reason": "…", "tried": [url]}`.

## Trimite

```bash
node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js push-fotmob --external=data/external/scores24-<data>.json
```

(`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

`missing.fotmob` e gol. Verifică pe server cu `node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js status` sau `next`, nu din memorie.

## Reguli care nu se negociază

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Sursa nu răspunde: trimiți `unavailable` cu paginile deschise, ori `failed` / `blocked_budget` cu motivul. Meciul apare blocat în raport.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.