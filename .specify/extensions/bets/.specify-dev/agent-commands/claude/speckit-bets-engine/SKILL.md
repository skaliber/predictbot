---
name: speckit-bets-engine
description: '/bets pasul 01: Motorul'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.engine.md
---

# Pasul 01: Motorul

$ARGUMENTS

**Cine:** scriptul (fără judecată de agent). **Regulile de judecată:** `.claude/skills/bets/SKILL.md`, Pasul 1 și Pasul 2. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js next` trebuie să arate pasul `engine`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

Rulează motorul o singură dată, cu fereastra rulării:
`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/betslips.js --hours=<N> --hours-min=0 --markets=all > .bets/tmp/report.json`

## Trimite

```bash
node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js push-engine --report=.bets/tmp/report.json
```

(`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

`missing.engine` e gol. Verifică pe server cu `node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js status` sau `next`, nu din memorie.

## Reguli care nu se negociază

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Sursa nu răspunde: trimiți `unavailable` cu paginile deschise, ori `failed` / `blocked_budget` cu motivul. Meciul apare blocat în raport.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.