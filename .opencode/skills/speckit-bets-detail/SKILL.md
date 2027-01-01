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

Întâi FootyStats (spec 004; xG, PPG, formă pre-meci, cote reale și lotul estimativ din ultimul meci al fiecărei echipe), pe meciurile rulării:
`node scripts/withSecrets.js node scripts/footystats.js --slugs=$(node scripts/withSecrets.js node scripts/bets.js slugs) --out=data/external/footystats-<data>.json`
Apoi fișa, cu el: `node scripts/withSecrets.js node scripts/matchDetail.js --report=.bets/tmp/report.json --all --footystats=data/external/footystats-<data>.json --out=.bets/tmp/detail.json`
FootyStats lipsă pe un meci (`ok: false`, 404, fără scope admin) nu oprește pasul: fișa poartă `footystats.available: false` cu motivul; îl spui. `--fresh` ignoră cache-ul de 30 min (rerulare). Exit 1 = unele meciuri au rămas cu motivul `max-calls`: ridici `--max-calls` și rulezi din nou (cache-ul le sare pe cele făcute). Pentru fiecare slug din `granular_needs_fallback`: extrage forma de pe scores24 (Pasul 1b) și rulează din nou cu `--scores24-form=`. Lab rulează mereu (`--no-lab` e interzis).

## Analiza

Pe fiecare meci: sursa granularului, forma pe teren, `own` (probabilitățile noastre, în %; λ sunt în `splits`) vs ensemble și piață (≥15pp = spune-o), cornere / cartonașe cu `eligible`.

`footystats` din fișă: xG pre-meci (doar `verified: true` intră în calcule), PPG, potențiale, formă 5/6/10 (venue = terenul echipei), lot estimativ. E informație pre-meci, **fără cote**; lotul estimativ e XI-ul din ultimul meci (`estimated: true`), nu echipa oficială.

`matchDetail` ia și builderele PredictCamp, în `detail-builders.json`, separat de `detail.json` (cu motiv când lipsesc). Rămân locale: nu dai calea fișierului consiliului, validatorilor sau votanților, iar serverul și SubQ nu îl primesc.

`matchDetail` scrie și laboratorul ProphitBet, în două locuri: `detail-lab.json` (tot blocul, cu modelele ancorate la cotă) și `/detail/sheet/lab` (doar mediana modelelor fără cotă). **Nu dai calea `detail-lab.json` consiliului, validatorilor, votanților sau SubQ**: ancoratele conțin cota.

`matchDetail` scrie și predicțiile celor 7 boți PredictBot, în `detail-bots.json` (din fișierele crawler-ului; dacă lipsește vreunul, toți se calculează pe loc). `push-detail` pune în dosar doar `/detail/sheet/bots`: șansele fără preț, acordul și media. **Nu dai calea `detail-bots.json` consiliului, validatorilor, votanților sau SubQ**: are prețul, valoarea și EV-ul. Dacă lipsesc, refaci înainte de runda 1: `node scripts/withSecrets.js node scripts/bots.js collect --detail=.bets/tmp/detail.json`, apoi `push-detail --resend`. O lipsă nu oprește pasul.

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