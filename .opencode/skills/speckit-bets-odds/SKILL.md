---
name: speckit-bets-odds
description: '/bets pasul 08: Cote. Folosește când rularea /speckit-bets-run cere pasul `odds`; nu pentru întrebări despre un singur meci.'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.odds.md
---

# Pasul 08: Cote

$ARGUMENTS

**Cine:** scripturile + agentul. **Regulile de judecată:** `.opencode/skills/bets/SKILL.md`, Pasul 2b, 2c și „Cotele de goluri”. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` arată pasul `odds`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

`node scripts/withSecrets.js node scripts/fiveDollarOdds.js --report=.bets/tmp/report.json --slugs=<meciurile> --out=data/external/5dollar-<data>.json` și `node scripts/withSecrets.js node scripts/playerElo.js --report=.bets/tmp/report.json --slugs=<meciurile> --out=data/external/playerelo-<data>.json` (codul 3 = fără cheie: omiți flag-ul). `<meciurile>` = ieșirea lui `node scripts/withSecrets.js node scripts/bets.js slugs`: fără `--slugs`, candidații se aleg din tot raportul ferestrei, nu din rulare. Cotele citite la casă în `data/external/odds-<data>.json`: `{"<slug>": {"source": "…", "odds": {"Under 3.5": 1.45}}}`; negăsite: `{"unavailable": "motiv", "tried": [url]}`.

## Analiza

Fiecare cotă are sursă și oră. Compară casele; o diferență ≥5pp se notează.

Cotele FootyStats sunt prețuri reale pe case (bet365, Pinnacle, cea mai bună), fiecare cu ora citirii ei; media caselor e doar referință și nu se trimite. Ajung doar aici și în matrice.

## Rulări cu SubQ

Rulare cu SubQ: SubQ nu primește cotele; ele rămân doar în matrice și în bilete.

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js push-odds --report=.bets/tmp/report.json --external=data/external/scores24-<data>.json --manual=data/external/odds-<data>.json --bet365=data/external/5dollar-<data>.json --playerelo=data/external/playerelo-<data>.json --footystats=data/external/footystats-<data>.json
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

`missing.odds` e gol. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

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