---
name: speckit-bets-validate
description: '/bets pasul 11: Validarea datelor'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.validate.md
---

# Pasul 11: Validarea datelor

$ARGUMENTS

**Cine:** 3 subagenți (v1, v2, v3). **Regulile de judecată:** `.claude/skills/bets/SKILL.md`, Pasul 3d, etapa 1. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js next` trebuie să arate pasul `validation`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

Fiecare validator primește doar slug, echipe, ligă, ora (`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js dossier --role=validator`) și reia **toate** cele 9 surse. `sources_checked` = doar ce a deschis. Disputele `blocking` le lămurești din sursa primară și trimiți `post resolution` cu `source_url`. `stale_pick` se închide doar cu `matrix` și `shortlist` refăcute.

## Trimite

```bash
node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js post validation --slug=<slug> --file=.bets/tmp/v1-<slug>.json
```

(`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

Fiecare meci de pe listă e `validated`. Verifică pe server cu `node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js status` sau `next`, nu din memorie.

## Reguli care nu se negociază

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Sursa nu răspunde: trimiți `unavailable` cu paginile deschise, ori `failed` / `blocked_budget` cu motivul. Meciul apare blocat în raport.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.