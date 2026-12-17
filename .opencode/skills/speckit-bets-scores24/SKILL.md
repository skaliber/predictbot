---
name: speckit-bets-scores24
description: '/bets pasul 05: scores24. Folosește când rularea /speckit-bets-run cere pasul `scores24`; nu pentru întrebări despre un singur meci.'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.scores24.md
---

# Pasul 05: scores24

$ARGUMENTS

**Cine:** agentul, în browser real, meci cu meci. **Regulile de judecată:** `.opencode/skills/bets/SKILL.md`, Pasul 3a–3c. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` arată pasul `scores24`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

Fiecare meci din rulare se deschide în browser. Scrie `data/external/scores24-<data>.json` cu ieșirea extractorului, întreagă. Extractorul rulează în pagină cu `javascript_tool` (conținutul fișierului). Dacă browserul blochează ieșirea sau refuză acțiunea, nu o reformulezi ca să treacă și nu scoți datele pe altă cale (clipboard, server local, fetch din Node): pasul e `failed`, cu motivul, și spui utilizatorului. Dacă `data/external/` are deja fișiere din altă rulare a aceleiași zile, adaugi `-r<run_id>` la nume. Pagină negăsită: `{"found": false, "reason": "…", "tried": ["url deschis"]}`.

## Analiza

Data din antet și ambele echipe se potrivesc. Extrage absențe, rotație, cota la zi; pick-urile lor nu se copiază.

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js push-scores24 --external=data/external/scores24-<data>.json
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

`missing.scores24` e gol. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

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