---
name: speckit-bets-alerts
description: '/bets pasul 16: Bilet pus și alerte'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.alerts.md
---

# Pasul 16: Bilet pus și alerte

$ARGUMENTS

**Cine:** orchestratorul. **Regulile de judecată:** `.claude/skills/bets/SKILL.md`, Pasul 5. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js next` trebuie să arate pasul `alert`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

`placed` așteaptă utilizatorul: nu-l inventa. După ce confirmă cotele și miza: `post placed --slip=N`, apoi câte o alertă pe leg cu `baseline` din ce ai citit la analiză (echipa FotMob, cote, status). Programează reverificările la `due_at`.

## Trimite

```bash
node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js post alert --file=.bets/tmp/alert.json
```

(`node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

Fiecare leg pus are alertă. Verifică pe server cu `node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js status` sau `next`, nu din memorie.

## Reguli care nu se negociază

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Sursa nu răspunde: trimiți `unavailable` cu paginile deschise, ori `failed` / `blocked_budget` cu motivul. Meciul apare blocat în raport.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.