---
name: speckit-bets-engine
description: '/bets pasul 03: Motorul. Folosește când rularea /speckit-bets-run cere pasul `engine`; nu pentru întrebări despre un singur meci.'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.engine.md
---

# Pasul 03: Motorul

$ARGUMENTS

**Cine:** scriptul (fără judecată de agent). **Regulile de judecată:** `.opencode/skills/bets/SKILL.md`, Pasul 1 și Pasul 2. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` arată pasul `engine`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

Rulează motorul o singură dată, cu fereastra și meciurile rulării (`--slugs`: /matches poate omite meciuri pe care serverul le are):
`node scripts/withSecrets.js node scripts/betslips.js --hours=<N> --hours-min=0 --markets=all --slugs=$(node scripts/withSecrets.js node scripts/bets.js slugs) > .bets/tmp/report.json`

## Analiza

Citește `flags[]` pe fiecare meci: `exclude` scoate pick-ul motorului, `downgrade` îl coboară. Nu corecta raportul de mână.

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js push-engine --report=.bets/tmp/report.json
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

`missing.engine` e gol. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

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