---
name: speckit-bets-alerts
description: '/bets pasul 19: Bilet pus și alerte. Folosește când rularea /speckit-bets-run cere pasul `alert`; nu pentru întrebări despre un singur meci.'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.alerts.md
---

# Pasul 19: Bilet pus și alerte

$ARGUMENTS

**Cine:** orchestratorul. **Regulile de judecată:** `.opencode/skills/bets/SKILL.md`, Pasul 5. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` arată pasul `alert` sau `placed`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

`placed` așteaptă utilizatorul: nu-l inventa. După ce confirmă cotele și miza: `post placed --slip=N`, apoi câte o alertă pe leg cu `baseline` din ce ai citit la analiză (echipa FotMob, cote, status). Programează reverificările la `due_at`.

## Analiza

Baseline = exact ce s-a citit la analiză (XI, cote, status).

Fără XI FotMob, baseline-ul vine din lotul estimativ: `bets.js lineup --external=… --slug=… --footystats=data/external/footystats-<data>.json` (`lineup_type: last_xi`, `estimated: true`).

## Forma cererii

```jsonc
// placed.json
{"stake":50,"currency":"RON","legs":[{"leg_no":1,"placed_odds":1.3}]}
// alert.json (slip_id, leg_no din `report`; lineup = ieșirea `bets.js lineup --external=… --slug=…`)
{"slip_id":12,"leg_no":1,"baseline":{"lineup":null,"odds":{"1":1.4},"status":"TIMED"}}
```

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js post placed --slip=N --file=.bets/tmp/placed.json
node scripts/withSecrets.js node scripts/bets.js post alert --file=.bets/tmp/alert.json
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

Fiecare leg pus are alertă. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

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