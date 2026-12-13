---
name: speckit-bets-vote
description: '/bets pasul 12: Vot orb'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.vote.md
---

# Pasul 12: Vot orb

$ARGUMENTS

**Cine:** 3 subagenți (a1, a2, a3). **Regulile de judecată:** `.claude/skills/bets/SKILL.md`, Pasul 3d, etapa 2. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js next` trebuie să arate pasul `vote`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

Votantul primește doar `node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js dossier --role=voter --slug=<slug>` (nu lista, nu pick-urile, nu celelalte voturi). Probabilitate pentru fiecare cheie din `grid`, `dossier_sha256` din dosar, `rationale`. Subagent nou pe votant; orchestratorul nu votează.

## Trimite

```bash
node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js post vote --slug=<slug> --file=.bets/tmp/a1-<slug>.json
```

(`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

3 voturi valide pe fiecare meci validat. Verifică pe server cu `node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js status` sau `next`, nu din memorie.

## Reguli care nu se negociază

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Sursa nu răspunde: trimiți `unavailable` cu paginile deschise, ori `failed` / `blocked_budget` cu motivul. Meciul apare blocat în raport.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.