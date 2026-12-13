---
description: "/bets pasul 13: Decizia"
---

# Pasul 13: Decizia

$ARGUMENTS

**Cine:** serverul. **Regulile de judecată:** `.claude/skills/bets/SKILL.md`, Pasul 3d, etapa 3. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` trebuie să arate pasul `decide`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

Nu calcula și nu corecta nimic: decizia e a serverului.

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js decide
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

`report` arată un verdict pe fiecare rând. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

## Reguli care nu se negociază

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Sursa nu răspunde: trimiți `unavailable` cu paginile deschise, ori `failed` / `blocked_budget` cu motivul. Meciul apare blocat în raport.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.
