---
description: "/bets pasul 17: Reverificare"
---

# Pasul 17: Reverificare

$ARGUMENTS

**Cine:** agentul. **Regulile de judecată:** `.claude/skills/bets/SKILL.md`, Pasul 5.2–5.4. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` trebuie să arate pasul `alert_check`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

`node scripts/withSecrets.js node scripts/bets.js alerts-due`, apoi `alert-claim --alert=N`. Citește echipa oficială, cota și statusul; `observed.sources[]` = paginile deschise. Diferențele le calculează serverul. Apoi emailul, iar `email_message_id` intră în verificare.

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js post alert-check --alert=N --file=.bets/tmp/check.json
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

Alerta e `done` și emailul a plecat. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

## Reguli care nu se negociază

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Sursa nu răspunde: trimiți `unavailable` cu paginile deschise, ori `failed` / `blocked_budget` cu motivul. Meciul apare blocat în raport.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.
