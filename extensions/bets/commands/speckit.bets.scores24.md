---
description: "/bets pasul 03: scores24"
---

# Pasul 03: scores24

$ARGUMENTS

**Cine:** agentul, în browser real, meci cu meci. **Regulile de judecată:** `.claude/skills/bets/SKILL.md`, Pasul 3a–3c. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` trebuie să arate pasul `scores24`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

Fiecare meci din rulare se deschide în browser. Scrie `data/external/scores24-<data>.json` cu ieșirea extractorului, întreagă. Pagină negăsită: `{"found": false, "reason": "…", "tried": ["url deschis"]}`.

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js push-scores24 --external=data/external/scores24-<data>.json
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

`missing.scores24` e gol. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

## Reguli care nu se negociază

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Sursa nu răspunde: trimiți `unavailable` cu paginile deschise, ori `failed` / `blocked_budget` cu motivul. Meciul apare blocat în raport.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.
