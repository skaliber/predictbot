---
name: speckit-bets-detail
description: '/bets pasul 04: Fișa completă și granular. Folosește când rularea /speckit-bets-run cere pasul `detail`; nu pentru întrebări despre un singur meci.'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.detail.md
---

# Pasul 04: Fișa completă și granular

$ARGUMENTS

**Cine:** scriptul + agentul pentru rezerva scores24. **Regulile de judecată:** `.opencode/skills/bets/SKILL.md`, Pasul 1b și 1c. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` arată pasul `detail`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

`node scripts/withSecrets.js node scripts/matchDetail.js --report=.bets/tmp/report.json --all --out=.bets/tmp/detail.json`
Pentru fiecare slug din `granular_needs_fallback`: extrage forma de pe scores24 (Pasul 1b) și rulează din nou cu `--scores24-form=`. Lab rulează mereu (`--no-lab` e interzis).

## Analiza

Pe fiecare meci: sursa granularului, forma pe teren, `own` (probabilitățile noastre, în %; λ sunt în `splits`) vs ensemble și piață (≥15pp = spune-o), cornere / cartonașe cu `eligible`.

## Rulări cu SubQ

Rulare cu SubQ: fișa de aici e baza pe care o primesc SubQ Snap și Savant, fără cote și fără pick-uri. Se retrimite cu `--subq` abia la pasul `subq`, nu acum.

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js push-detail --detail=.bets/tmp/detail.json
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

`missing.detail` e gol. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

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