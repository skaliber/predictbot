---
name: speckit-bets-slips
description: '/bets pasul 17: Bilete. Folosește când rularea /speckit-bets-run cere pasul `slips`; nu pentru întrebări despre un singur meci.'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.slips.md
---

# Pasul 17: Bilete

$ARGUMENTS

**Cine:** agentul, din decizie. **Regulile de judecată:** `.opencode/skills/bets/SKILL.md`, Aceeași măsură de valoare, Miză și bankroll. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` arată pasul `slips`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

Biletele le compune comanda din decizia serverului (valoare, apoi buildere cu ținta 1.5–1.6, min. 3 leguri pe piețe diferite, motive din date). Nu adăuga legs și nu schimba cifre:
`node scripts/withSecrets.js node scripts/bets.js compose-slips --detail=.bets/tmp/detail.json --external=data/external/scores24-<data>.json --out=.bets/tmp/slips.json`
Zero bilete e un rezultat valid. Utilizatorul vrea **toate opțiunile de bilete**, nu doar lista scurtă (care dă cu 5 meciuri la vot un singur builder). După trimitere rulezi `node scripts/withSecrets.js node scripts/bets.js slip-options --report=.bets/tmp/report.json --external=data/external/scores24-<data>.json --pipeline=data/pipeline/<data> --detail=.bets/tmp/detail.json --markdown` și prezinți cele 5 tabele: 1 biletele publicate (votate), 2 toate pariurile care au trecut de consiliu, 3 buildere în ținta 1.5–1.6, 4 aproape de țintă, 5 duble. Aceeași linie (ex. Peste 1.5) și același meci pot reapărea în bilete diferite; într-un bilet meciurile sunt diferite. Doar Tabelul 1 a trecut prin validatori și vot orb; restul sunt alternative marcate „fără vot orb”, nu se trimit serverului. După trimitere execuți **imediat** `/speckit-bets-present`, înainte să te oprești.

## Analiza

Verifică pe fiecare leg că motivele sunt cifre din date și că `cautions` spune ce e împotrivă, inclusiv expunerea dublă. Pe un leg de goluri verifică `context goluri` (pro) și cautions `linie extremă` / `context goluri contradicts`: dacă linia e extremă, spui care e linia strânsă susținută de context.

Builderele PredictCamp nu intră în bilete și nu completează un bilet scurt: nu au trecut prin vot.

Motivele `lab:` spun doar unde modelele fără cotă ies din zgomot față de piață. Nu le prezinți ca avantaj.

Predicțiile boților nu aleg și nu scot un leg; nu completezi un bilet din ele.

## Rulări cu SubQ

Rulare cu SubQ: `compose-slips` adaugă la `cautions` un leg unde SubQ diferă ≥15pp de șansa noastră. Le citești și le prezinți; nu le ștergi și nu schimbi șansa.

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js post slips --file=.bets/tmp/slips.json
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

Serverul publică biletele. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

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