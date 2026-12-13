---
name: speckit-bets-odds
description: '/bets pasul 06: Cote'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.odds.md
---

# Pasul 06: Cote

$ARGUMENTS

**Cine:** scripturile + agentul. **Regulile de judecată:** `.claude/skills/bets/SKILL.md`, Pasul 2b, 2c și „Cotele de goluri”. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js next` trebuie să arate pasul `odds`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

Rulează `fiveDollarOdds.js` și `playerElo.js` pe lista scurtă. Cotele citite la casă în `data/external/odds-<data>.json`: `{"<slug>": {"source": "…", "odds": {"Under 3.5": 1.45}}}`; negăsite: `{"unavailable": "motiv", "tried": [url]}`.

## Trimite

```bash
node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js push-odds --report=.bets/tmp/report.json --external=data/external/scores24-<data>.json --manual=data/external/odds-<data>.json
```

(`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

`missing.odds` e gol. Verifică pe server cu `node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js status` sau `next`, nu din memorie.

## Reguli care nu se negociază

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Sursa nu răspunde: trimiți `unavailable` cu paginile deschise, ori `failed` / `blocked_budget` cu motivul. Meciul apare blocat în raport.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.