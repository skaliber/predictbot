---
description: "/bets pasul 09: Consiliu, runda 2"
---

# Pasul 09: Consiliu, runda 2

$ARGUMENTS

**Cine:** aceiași 3 subagenți. **Regulile de judecată:** `.claude/skills/bets/SKILL.md`, Pasul 3c-ter (discuția). **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` trebuie să arate pasul `council2`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

Dosarul rundei 2 (`--round=2`) conține pozițiile rundei 1. Fiecare păstrează, schimbă sau renunță (`action`, `dropped[]` cu motiv), răspunzând argumentelor.

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js post council --round=2 --file=.bets/tmp/c1-<slug>.json
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

3 poziții finale pe fiecare meci cu date. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

## Reguli care nu se negociază

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Sursa nu răspunde: trimiți `unavailable` cu paginile deschise, ori `failed` / `blocked_budget` cu motivul. Meciul apare blocat în raport.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.
