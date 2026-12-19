---
name: speckit-bets-present
description: '/bets pasul 18: Prezentare. Folosește când rularea /speckit-bets-run ajunge la el; nu pentru întrebări despre un singur meci.'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.present.md
---

# Pasul 18: Prezentare

$ARGUMENTS

**Cine:** orchestratorul. **Regulile de judecată:** `.claude/skills/bets/SKILL.md`, Pasul 4. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

Fără precondiții de server.

## Ce faci

Dacă `takeovers` nu e gol, spune-o prima, cu loc și motiv. Citește `node scripts/withSecrets.js node scripts/bets.js report` și prezintă **doar** ce e acolo: tabelele `Ora (RO) | Liga | Meci`, motivele, respingerile cu motiv.

## Analiza

Pe fiecare piață aleasă: cifrele pro și contra, voturile pe versiuni și rundele, din `history --slug=<meci>`. Pe goluri arăți și tabelul `goalsContext.js --markdown` (context pe pick, cea mai strânsă linie susținută) și, dacă `bias.biased`, avertismentul că lista e aleasă de pragul de șansă, nu de context.

## Rulări cu SubQ

Rulare cu SubQ: adaugi ieșirea `node scripts/withSecrets.js node scripts/subq.js table` și câte meciuri au fost `unavailable`.

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js report
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

Utilizatorul a primit tabelele. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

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