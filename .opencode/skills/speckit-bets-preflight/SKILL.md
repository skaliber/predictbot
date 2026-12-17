---
name: speckit-bets-preflight
description: '/bets pasul 02: Review înainte de flux. Folosește când rularea /speckit-bets-run cere pasul `docs_review`; nu pentru întrebări despre un singur meci.'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.preflight.md
---

# Pasul 02: Review înainte de flux

$ARGUMENTS

**Cine:** un subagent independent (r1). **Regulile de judecată:** `.opencode/skills/bets/SKILL.md`, Pasul 1 (fereastra și slate-ul complet). **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` arată pasul `docs_review`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

**Locul tău, primul lucru:** `node scripts/withSecrets.js node scripts/bets.js seat --role=reviewer --seat=r1 --name="<numele tău>"`; secretul e doar al tău. Subagent nou: nu el a scris documentele și nu le repară. Orchestratorul îi pune în prompt cererea utilizatorului, cuvânt cu cuvânt, și îl compari cu spec-ul. Al doilea review: `seat … --takeover-reason="review nou"` (nu anulează nimic). `node scripts/withSecrets.js node scripts/bets.js docs --show` (dă versiunea și sha256), apoi citește `.bets/runs/<run_id>/spec.md`, `plan.md` și `tasks.md` și rulează `node scripts/withSecrets.js node scripts/bets.js status`. Verifici: fereastra și meciurile sunt cele cerute de utilizator; fiecare meci are ID, oră și taskuri pe toate etapele; regulile și cerințele utilizatorului sunt în spec; planul spune cum se face fiecare. `CLEAN` doar fără nicio problemă. La `NOT_CLEAN` orchestratorul repară cauza (`docs --note`, sau `abandon` și rulare nouă pentru fereastră greșită), apoi **alt** review. O versiune respinsă rămâne respinsă: `CLEAN` se dă doar pe una nouă (și dacă finding-ul era greșit, explici într-un `--note`). Nimic nu pornește până la `CLEAN`.

## Analiza

Caută ce lipsește sau contrazice cererea, nu confirma din oficiu. Fiecare finding spune fișierul și ce trebuie schimbat.

## Rulări cu SubQ

Rulare cu SubQ: verifici că spec-ul, planul **și** titlurile taskurilor `markets` și `council1` pe fiecare meci au pasul `subq` (între matrice și consiliu, pas de client; nu are task propriu, serverul respinge etape noi) și că spec-ul îl descrie ca informativ. Lipsa lui din oricare e finding `blocking`, nu observație.

## Forma cererii

```jsonc
{"sha256":"<din docs --show>","verdict":"CLEAN","findings":[],"checked":{"matches":["<fiecare slug din plan>"],"rules":["R1","R2","R3","R4","R5","R6","R7","R8"]}}
// verdict: CLEAN | NOT_CLEAN (cu findings)
```

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js post docs-review --agent=<secret> --file=- <<'EOF'
<JSON-ul din „Forma cererii”>
EOF
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

`next` trece la `engine`. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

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