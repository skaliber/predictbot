---
name: speckit-bets-recheck
description: '/bets pasul 20: Reverificare. Folosește când rularea /speckit-bets-run cere pasul `alert_check`; nu pentru întrebări despre un singur meci.'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.recheck.md
---

# Pasul 20: Reverificare

$ARGUMENTS

**Cine:** agentul. **Regulile de judecată:** `.opencode/skills/bets/SKILL.md`, Pasul 5.2–5.4. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` arată pasul `alert_check`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

`node scripts/withSecrets.js node scripts/bets.js alerts-due`, apoi `alert-claim --alert=N`. Citește echipa oficială, cota și statusul; `observed.sources[]` = paginile deschise. Diferențele le calculează serverul. Trimiți verificarea (răspunsul are `attempt` și `shifts`), apoi emailul „[PredictBot] Reverificare …” din `shifts`, apoi `node scripts/withSecrets.js node scripts/bets.js alert-email --alert=N --check=<attempt> --message-id=<id>`.

## Analiza

Compari XI-ul oficial cu baseline-ul, cota și statusul; verdictul se sprijină pe `shifts`, cu sursele deschise. Riscul de echipă se judecă pe orice piață, nu doar 1X2: rulezi `node scripts/lineupRisk.js --selection="…" --baseline=<alert.json> --observed=<check.json>`. Rotație ≥5 la oricare echipă = risc ridicat și pe goluri; spui primul rând „RISC RIDICAT”, cu cine, câte schimbări și formația de atunci și de acum. Cashout doar dacă `cashout.suggest` și verificat cu `cashoutVerdict` (oferta casei ≥ valoarea corectă); altfel spui riscul, fără cashout.

Cu baseline estimat (`estimated: true`) rotația ≥5 exclude doar față de echipa **oficială** (`confirmed`); față de una `predicted` e `watch`.

## Forma cererii

```jsonc
{"agent_id":"recheck","verdict":"still_valid","rationale":"…","observed":{"lineup":{"lineup_type":"confirmed","home":{"formation":"4-3-3","starters":["…"]},"away":{"formation":null,"starters":["…"]}},"odds":{"1":1.42},"status":"TIMED","sources":[{"url":"https://…","at":"2026-12-13T17:05:00Z"}]}}
// verdict: still_valid | warning | invalid | unpublished_lineup
```

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js post alert-check --alert=N --file=.bets/tmp/check.json
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

Alerta e `done` și emailul a plecat. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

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