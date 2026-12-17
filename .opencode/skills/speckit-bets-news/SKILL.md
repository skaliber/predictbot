---
name: speckit-bets-news
description: '/bets pasul 07: Presă și lot. Folosește când rularea /speckit-bets-run cere pasul `news`; nu pentru întrebări despre un singur meci.'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.news.md
---

# Pasul 07: Presă și lot

$ARGUMENTS

**Cine:** agentul. **Regulile de judecată:** `.opencode/skills/bets/SKILL.md`, Pasul 3 (știri) și 3b. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` arată pasul `news`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

`news_summary`, `absences[]` și `rotation[]` în aceeași intrare. Fiecare absență și rotație are `source_url` deschis de tine. Fără nimic găsit: `news_reason` + `news_tried: [url]`.

## Analiza

Pentru fiecare absență: titular sau rezervă, rol, sursa. Rotație = meciuri în 3–4 zile + schimbări anunțate.

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js push-news --external=data/external/scores24-<data>.json
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

`missing.news` e gol. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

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