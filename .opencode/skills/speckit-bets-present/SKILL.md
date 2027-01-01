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

**Cine:** orchestratorul. **Regulile de judecată:** `.opencode/skills/bets/SKILL.md`, Pasul 4. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

Fără precondiții de server.

## Ce faci

Dacă `takeovers` nu e gol, spune-o prima, cu loc și motiv. Citește `node scripts/withSecrets.js node scripts/bets.js report` și prezintă **doar** ce e acolo: tabelele `Ora (RO) | Liga | Meci`, motivele, respingerile cu motiv. Apoi rulezi `node scripts/withSecrets.js node scripts/bets.js slip-options --report=.bets/tmp/report.json --external=data/external/scores24-<data>.json --pipeline=data/pipeline/<data> --detail=.bets/tmp/detail.json --markdown` (raportul zilei, `src/bot/dayReport.js`; exportul integral e în `data/reports/<data>/`) și prezinți toate secțiunile și cele 5 tabele (1 biletele votate, 2 toate pariurile eligibile, 3 buildere în ținta 1.5–1.6, 4 aproape de țintă, 5 duble), nu doar lista scurtă; spui care sunt votate și care nu.

## Analiza

Pe fiecare piață aleasă: cifrele pro și contra, voturile pe versiuni și rundele, din `history --slug=<meci>`. Pe goluri arăți și tabelul `goalsContext.js --markdown` (context pe pick, cea mai strânsă linie susținută) și, dacă `bias.biased`, avertismentul că lista e aleasă de pragul de șansă, nu de context. Context obligatoriu pe meci, înainte de orice pick (6 întrebări, `node scripts/matchContext.js --detail=<detail.json> --external=data/external/scores24-<data>.json`): 1) cât valorează XI-ul față de adversar (`/fotmob/home|away/starters_market_value`); 2) ce formație joacă și cu ce formă pe teren; 3) ce meci a avut înainte (`/detail/teams/…/fatigue`); 4) ce meci urmează (`/detail/teams/…/next_match`); 5) ce miză are în competiție (`/detail/sheet/granular_sheet/table`); 6) ce miză are la următorul eveniment (`next_stake`: cupă europeană în ≤4 zile = rotație probabilă). Răspunsul fiecărei întrebări apare în `argument`; lipsa datelor se scrie „necunoscut”, nu se presupune. Echipă mare (lot ≥2×, clasament ≥8 poziții, goluri/meci ≥1 diferență) nu iese din listă din prudență sau fiindcă sursele nu se aliniază: ieșirea cere un motiv din context (rotație, absențe, miză la următorul), cu cifră.

Secțiunea 11 (builderele PredictCamp) se arată întreagă, după bilete și separat de ele: cu EV-ul negativ, cu „nevalidat încă” și cu meciurile fără builder. Nu le numi recomandări și nu socoti „de acord” drept confirmare. Dacă fișa e veche, recitește-le întâi: `node scripts/withSecrets.js node scripts/builders.js collect --detail=.bets/tmp/detail.json`.

Laboratorul ProphitBet se arată cu `notice`-ul lui: ancoratele „la nivelul pieței, fără avantaj sigur”, independentele „semnal, sub piață”. Nu spui că bat piața și nu socoti `market_lab` drept confirmare lângă piață.

Secțiunea 12 (predicțiile boților) se arată mereu, cu nota ei „informativ, nu schimbă alegerea”: tabelul pe meci (acord N din 7, direcție, medie, preț) și cel pe bot (alegere, 1/X/2, încredere, valoare, EV). Meciurile fără predicții rămân, cu motivul. Nu numi acordul confirmare și nu spui că boții bat piața: la măsurare nu s-a găsit informație peste preț.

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