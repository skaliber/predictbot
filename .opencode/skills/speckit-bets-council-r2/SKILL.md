---
name: speckit-bets-council-r2
description: '/bets pasul 12: Consiliu, runda 2. Folosește când rularea /speckit-bets-run cere pasul `council2`; nu pentru întrebări despre un singur meci.'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.council-r2.md
---

# Pasul 12: Consiliu, runda 2

$ARGUMENTS

**Cine:** aceiași 3 subagenți. **Regulile de judecată:** `.opencode/skills/bets/SKILL.md`, Pasul 3c-ter (discuția). **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` arată pasul `council2`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

Același membru, același secret. Dosarul rundei 2 (`--round=2`) conține pozițiile rundei 1. Fiecare păstrează, schimbă sau renunță (`action`, `dropped[]` cu motiv), răspunzând argumentelor.

- Un singur subagent pe loc, pentru toate meciurile; îl reiei cu `SendMessage` (runda 2, revalidare, vot nou). Un agent nou înseamnă preluare și reface ce trimisese locul (la vot: doar meciurile nedezvăluite).

## Analiza

Răspunde fiecărui argument contrar din runda 1 cu o cifră din dosar; altfel schimbă sau renunță. Dezacord rămas după runda 2: poți face runda 3 (maxim 5): `dossier --role=council --round=3 …` și `post council --round=3 …`. O rundă numără doar dacă **toți 3** membrii trimit pe **toate** meciurile cu date (nu doar cel disputat); o rundă parțială e ignorată. Lista scurtă folosește ultima rundă completă. Un pick pe goluri cu context `contradicts` sau `mixed` se apără cu o cifră din dosar sau se schimbă pe linia susținută de context. Context obligatoriu pe meci, înainte de orice pick (6 întrebări, `node scripts/matchContext.js --detail=<detail.json> --external=data/external/scores24-<data>.json`): 1) cât valorează XI-ul față de adversar (`/fotmob/home|away/starters_market_value`); 2) ce formație joacă și cu ce formă pe teren; 3) ce meci a avut înainte (`/detail/teams/…/fatigue`); 4) ce meci urmează (`/detail/teams/…/next_match`); 5) ce miză are în competiție (`/detail/sheet/granular_sheet/table`); 6) ce miză are la următorul eveniment (`next_stake`: cupă europeană în ≤4 zile = rotație probabilă). Răspunsul fiecărei întrebări apare în `argument`; lipsa datelor se scrie „necunoscut”, nu se presupune. Echipă mare (lot ≥2×, clasament ≥8 poziții, goluri/meci ≥1 diferență) nu iese din listă din prudență sau fiindcă sursele nu se aliniază: ieșirea cere un motiv din context (rotație, absențe, miză la următorul), cu cifră.

Dacă un argument contrar vine din xG, PPG sau lotul estimat, răspunde cu cifra din `/detail/sheet/footystats/…`.

`/detail/sheet/bots` rămâne informativ: acordul boților nu e argument în discuție și nu se citează ca dovadă.
- **Dovezi, nu afirmații.** `dossier … --paths --slug=<meci>` (mereu pe un singur meci, altfel ieșirea se taie) listează `cale⇥valoare`. Fiecare piață aleasă citează cel puțin 3 dovezi copiate de acolo, exact: căi diferite, minimum 2 cu valoare numerică; slug-ul, sursa, URL-ul și datele nu contează ca dovadă. Serverul le compară și refuză ce nu se potrivește. Ce nu e în dosar nu se scrie nici în `argument`.
- Pe fiecare piață: cel puțin o cifră care susține și, dacă există, cea mai puternică împotrivă (o spui în `argument`).

## Rulări cu SubQ

Unde SubQ diferă de tine cu ≥15pp, răspunde cu o cifră din dosar sau schimbă pick-ul.

## Forma cererii

```jsonc
{"member":"c1","slug":"…","rationale":"…","picks":[{"selection":"Under 3.5","prob":0.8,"argument":"…","action":"keep","evidence":[{"path":"/detail/sheet/own/home","value":45.2},{"path":"/detail/sheet/totals_goals/lines/2.5","value":0},{"path":"/…","value":"…"}]}],"dropped":[{"selection":"1X","reason":"…"}]}
```

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js post council --round=2 --agent=<secret> --file=- <<'EOF'
<JSON-ul din „Forma cererii”>
EOF
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

3 poziții finale pe fiecare meci cu date. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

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