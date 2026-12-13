---
name: speckit-bets-slips
description: '/bets pasul 14: Bilete'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.slips.md
---

# Pasul 14: Bilete

$ARGUMENTS

**Cine:** agentul, din decizie. **Regulile de judecată:** `.claude/skills/bets/SKILL.md`, Aceeași măsură de valoare, Miză și bankroll. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js next` trebuie să arate pasul `slips`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

Compune biletele doar din rândurile acceptate de decizie: valoare întâi, apoi buildere (cotă țintă 1.5–1.7). `reasons[]` pe fiecare leg din date (`reviewPanel` / `pickReasons`), `cautions[]` cu ce e împotrivă. Zero bilete e un rezultat valid: trimite `{"slips": []}`.

## Trimite

```bash
node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js post slips --file=.bets/tmp/slips.json
```

(`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

Serverul publică biletele. Verifică pe server cu `node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js status` sau `next`, nu din memorie.

## Reguli care nu se negociază

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Sursa nu răspunde: trimiți `unavailable` cu paginile deschise, ori `failed` / `blocked_budget` cu motivul. Meciul apare blocat în raport.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.