---
name: speckit-bets-settle
description: '/bets pasul 18: Reglare'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.settle.md
---

# Pasul 18: Reglare

$ARGUMENTS

**Cine:** agentul. **Regulile de judecată:** `.claude/skills/bets/SKILL.md`, Pasul 5 (reglarea pe cifre). **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js next` trebuie să arate pasul `result`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

Rezultat doar din statistica oficială PredictCamp (`settleCount`). Meci ne-FINISHED: `unresolved`. La final `close`.

## Trimite

```bash
node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js post result --slip=N --leg=N --file=.bets/tmp/result.json
```

(`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

Toate legurile au rezultat; `node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js close` reușește. Verifică pe server cu `node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js status` sau `next`, nu din memorie.

## Reguli care nu se negociază

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Sursa nu răspunde: trimiți `unavailable` cu paginile deschise, ori `failed` / `blocked_budget` cu motivul. Meciul apare blocat în raport.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.