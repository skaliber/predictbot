---
name: speckit-bets-matchlist
description: '/bets pasul 00: Lista de meciuri. Folosește când rularea /speckit-bets-run ajunge la el; nu pentru întrebări despre un singur meci.'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.matchlist.md
---

# Pasul 00: Lista de meciuri

$ARGUMENTS

**Cine:** orchestratorul. **Regulile de judecată:** `.opencode/skills/bets/SKILL.md`, Pasul 1 (fereastra și slate-ul complet). **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

Fără precondiții de server.

## Ce faci

Cu `--with-subq` (sau `--with-withsubq`) în cerere: adaugi `--with-subq` la `open`, rulezi `node scripts/withSecrets.js node scripts/subq.js check` și treci în docs `--note="Rulare cu a doua opinie SubQ (informativă)"`. Deschide rularea pe fereastra cerută de utilizator (ISO, cu fus). Dacă n-a cerut un interval: rulezi `open` fără `--from`/`--to` (următoarele 48 de ore) și îi spui asta. Lista o face serverul. `--slugs` doar dacă utilizatorul a dat el meciurile.

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js open [--from=<ISO> --to=<ISO>]
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

`status` arată rularea și toate meciurile din fereastră. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

## Reguli care nu se negociază

- Forma API de aici are prioritate față de SKILL.md: agenții **nu** scriu fișierele `council-*`, `review-*`, `vote-*`, `picks-*` din `data/external`, iar `reviewPanel.js` și `council.js` nu se rulează. SKILL.md spune doar cum judeci.
- Subagenții pornesc unul câte unul, chiar dacă SKILL.md spune „în paralel”.
- Retrimiți un pas deja acceptat (date corectate, sursă revenită) cu `push-… --slug=S`.
- Sursa nu răspunde sau n-are buget: `bets.js step --slug=S --step=<pas> --status=failed|blocked_budget --reason="…"` (doar pașii pe meci).

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Pagina nu există: `unavailable`, din fișier, cu paginile deschise.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.