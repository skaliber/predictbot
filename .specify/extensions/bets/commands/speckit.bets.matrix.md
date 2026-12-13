---
description: "/bets pasul 07: Matricea de piețe"
---

# Pasul 07: Matricea de piețe

$ARGUMENTS

**Cine:** scriptul. **Regulile de judecată:** `.claude/skills/bets/SKILL.md`, Pasul 3c+ și 3c-bis. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` trebuie să arate pasul `markets`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

Rulează `matchPipeline.js` și `marketSelector.js --write` (vezi SKILL). Gate-ul trebuie să fie complet.

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js push-markets --pipeline=data/pipeline/<data>
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

`missing.markets` e gol. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

## Reguli care nu se negociază

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Sursa nu răspunde: trimiți `unavailable` cu paginile deschise, ori `failed` / `blocked_budget` cu motivul. Meciul apare blocat în raport.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.
