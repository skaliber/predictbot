---
name: speckit-bets-settle
description: '/bets pasul 21: Reglare. Folosește când rularea /speckit-bets-run cere pasul `result`; nu pentru întrebări despre un singur meci.'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.settle.md
---

# Pasul 21: Reglare

$ARGUMENTS

**Cine:** agentul. **Regulile de judecată:** `.opencode/skills/bets/SKILL.md`, Pasul 5 (reglarea pe cifre). **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` arată pasul `result` sau `close`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

Rezultat doar din statistica oficială PredictCamp (`settleCount`). Meci ne-FINISHED: `unresolved`. La final `close`.

## Analiza

Numai statistica oficială; diferența față de alte surse se raportează.

Builderele PredictCamp se reglează separat, local: `node scripts/withSecrets.js node scripts/builders.js settle`. Arată declarat față de observat, cu mărimea eșantionului; diferențele față de `builder.result` se raportează.

## Rulări cu SubQ

Rulare cu SubQ: după rezultate rulezi `node scripts/withSecrets.js node scripts/subq.js report` și îl prezinți, cu mărimea eșantionului.

## Forma cererii

```jsonc
{"result":"won","official":{"score":"2-1"}}
// won | lost | void | unresolved
```

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js post result --slip=N --leg=N --file=.bets/tmp/result.json
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

Toate legurile au rezultat; `node scripts/withSecrets.js node scripts/bets.js close` reușește. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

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