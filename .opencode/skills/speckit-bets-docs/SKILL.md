---
name: speckit-bets-docs
description: '/bets pasul 01: Spec, plan, taskuri. Folosește când rularea /speckit-bets-run cere pasul `docs`; nu pentru întrebări despre un singur meci.'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.docs.md
---

# Pasul 01: Spec, plan, taskuri

$ARGUMENTS

**Cine:** orchestratorul. **Regulile de judecată:** `.opencode/skills/bets/SKILL.md`, Pasul 1 (fereastra și slate-ul complet). **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` arată pasul `docs`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

Comanda le generează din rularea de pe server în `.bets/runs/<id>/` (`spec.md`: ce căutăm și regulile; `plan.md`: meciurile cu ID și cum se face fiecare; `tasks.md`: un task pe meci și etapă). **Nu le edita de mână** și nu bifa nimic: bifele vin din ce e salvat pe server. Prima dată dai `--request`; fără nicio cerință de la utilizator, textul e „fără alte cerințe: următoarele 48 de ore”. O cerință nouă a utilizatorului (cele greșite se scot cu `--reset-notes`): `node scripts/withSecrets.js node scripts/bets.js docs --note="…"` (versiune nouă, cere review din nou). Apoi arată utilizatorului spec-ul și lista de meciuri.

## Analiza

Citește spec-ul și planul generate: fereastra, numărul de meciuri și ligile corespund cererii? Dacă nu, spune înainte de review.

## Rulări cu SubQ

Rulare cu SubQ (`--with-subq`): spec (`## Rulare cu SubQ`), plan și titlurile taskurilor `markets` și `council1` trebuie să aibă pasul `subq` (între matrice și consiliu) și regula că opinia e informativă. Nu are task propriu: serverul respinge etape noi. `bets.js docs` îl adaugă singur din starea rulării; dacă lipsește, documentele sunt incomplete.

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js docs --request=- <<'EOF'
<cererea utilizatorului, cuvânt cu cuvânt>
EOF
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

`next` cere `docs_review`. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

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