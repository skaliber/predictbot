---
description: "/bets pasul 00: Lista de meciuri"
---

# Pasul 00: Lista de meciuri

$ARGUMENTS

**Cine:** orchestratorul. **Regulile de judecată:** `.claude/skills/bets/SKILL.md`, Pasul 1 (fereastra și slate-ul complet). **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

Fără precondiții de server.

## Ce faci

Deschide rularea pe fereastra cerută de utilizator (ISO, cu fus). Lista o face serverul. `--slugs` doar dacă utilizatorul a dat el meciurile.

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js open --from=<ISO> --to=<ISO>
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

`status` arată rularea și toate meciurile din fereastră. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

## Reguli care nu se negociază

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Sursa nu răspunde: trimiți `unavailable` cu paginile deschise, ori `failed` / `blocked_budget` cu motivul. Meciul apare blocat în raport.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.
