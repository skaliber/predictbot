---
name: speckit-bets-detail
description: '/bets pasul 02: Fișa completă și granular'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.detail.md
---

# Pasul 02: Fișa completă și granular

$ARGUMENTS

**Cine:** scriptul + agentul pentru rezerva scores24. **Regulile de judecată:** `.claude/skills/bets/SKILL.md`, Pasul 1b și 1c. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js next` trebuie să arate pasul `detail`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/matchDetail.js --report=.bets/tmp/report.json --all --out=.bets/tmp/detail.json`
Pentru fiecare slug din `granular_needs_fallback`: extrage forma de pe scores24 (Pasul 1b) și rulează din nou cu `--scores24-form=`. Lab rulează mereu (`--no-lab` e interzis).

## Trimite

```bash
node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js push-detail --detail=.bets/tmp/detail.json
```

(`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

`missing.detail` e gol. Verifică pe server cu `node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js status` sau `next`, nu din memorie.

## Reguli care nu se negociază

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Sursa nu răspunde: trimiți `unavailable` cu paginile deschise, ori `failed` / `blocked_budget` cu motivul. Meciul apare blocat în raport.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.