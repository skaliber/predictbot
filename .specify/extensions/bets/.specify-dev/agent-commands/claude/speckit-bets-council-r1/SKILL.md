---
name: speckit-bets-council-r1
description: '/bets pasul 08: Consiliu, runda 1'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.council-r1.md
---

# Pasul 08: Consiliu, runda 1

$ARGUMENTS

**Cine:** 3 subagenți (c1, c2, c3), independenți. **Regulile de judecată:** `.claude/skills/bets/SKILL.md`, Pasul 3c-ter. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js next` trebuie să arate pasul `council1`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

Fiecare membru primește doar dosarul lui (`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js dossier --role=council --round=1 --member=cN`), fără cote. Cel mult 2 pick-uri pe meci (rezultat + goluri), șansă ≥ 75%, argument din cifre. Fără pick: `no_pick_reason`. Pornește-i **unul câte unul**. Orchestratorul nu scrie în locul lor.

## Trimite

```bash
node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js post council --round=1 --file=.bets/tmp/c1-<slug>.json
```

(`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

3 poziții pe fiecare meci. Verifică pe server cu `node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js status` sau `next`, nu din memorie.

## Reguli care nu se negociază

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Sursa nu răspunde: trimiți `unavailable` cu paginile deschise, ori `failed` / `blocked_budget` cu motivul. Meciul apare blocat în raport.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.