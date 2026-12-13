---
description: "/bets pasul 05: Presă și lot"
---

# Pasul 05: Presă și lot

$ARGUMENTS

**Cine:** agentul. **Regulile de judecată:** `.claude/skills/bets/SKILL.md`, Pasul 3 (știri) și 3b. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` trebuie să arate pasul `news`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

`news_summary`, `absences[]` și `rotation[]` în aceeași intrare. Fiecare absență și rotație are `source_url` deschis de tine. Fără nimic găsit: `news_reason`, cu ce ai căutat.

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js push-news --external=data/external/scores24-<data>.json
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

`missing.news` e gol. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

## Reguli care nu se negociază

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Sursa nu răspunde: trimiți `unavailable` cu paginile deschise, ori `failed` / `blocked_budget` cu motivul. Meciul apare blocat în raport.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.
