---
description: "/bets pasul 10: Lista scurtă"
---

# Pasul 10: Lista scurtă

$ARGUMENTS

**Cine:** scriptul. **Regulile de judecată:** `.claude/skills/bets/SKILL.md`, Pasul 3c-ter (lista scurtă). **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` trebuie să arate pasul `shortlist`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

`council.js --merge --write` face lista (max 6 + 2). Nu o edita de mână.

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js push-shortlist --council=data/external/council-<data>.json
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

Serverul acceptă lista (verifică 3/3, praguri, plafoane, cote). Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

## Reguli care nu se negociază

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Sursa nu răspunde: trimiți `unavailable` cu paginile deschise, ori `failed` / `blocked_budget` cu motivul. Meciul apare blocat în raport.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.
