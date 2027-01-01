---
name: speckit-bets-vote
description: '/bets pasul 15: Vot orb. Folosește când rularea /speckit-bets-run cere pasul `vote`; nu pentru întrebări despre un singur meci.'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.vote.md
---

# Pasul 15: Vot orb

$ARGUMENTS

**Cine:** 3 subagenți (a1, a2, a3). **Regulile de judecată:** `.opencode/skills/bets/SKILL.md`, Pasul 3d, etapa 2. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` arată pasul `vote`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

**Locul tău, primul lucru:** `node scripts/withSecrets.js node scripts/bets.js seat --role=voter --seat=aN --name="<numele tău>"`. Secretul primit e doar al tău: îl dai în `--agent=` și **nu** îl scrii în fișiere, în răspuns sau în prompturi. Orchestratorul nu rulează `seat`. Agent căzut: cel nou preia cu `--takeover-reason="…"`, iar voturile locului pe meciurile încă nedezvăluite se refac; cele de pe meciurile cu 3 voturi rămân și numără (votezi doar ce cere `next`).

Votantul primește doar `node scripts/withSecrets.js node scripts/bets.js dossier --role=voter --member=aN --agent=<secret> --slug=<slug>` (și cu `--paths`) (nu lista, nu pick-urile, nu celelalte voturi). Probabilitate pentru fiecare cheie din `grid`, `dossier_sha256` din dosar, `rationale`. Subagent nou pe votant; orchestratorul nu votează.

- Un singur subagent pe loc, pentru toate meciurile; îl reiei cu `SendMessage` (runda 2, revalidare, vot nou). Un agent nou înseamnă preluare și reface ce trimisese locul (la vot: doar meciurile nedezvăluite).

## Analiza

Judeci fiecare cheie din grid din date, independent: probabilitate, apoi motivele pe ce alegi. Nu rotunji spre ce pare «sigur». Context obligatoriu pe meci, înainte de orice pick (6 întrebări, `node scripts/matchContext.js --detail=<detail.json> --external=data/external/scores24-<data>.json`): 1) cât valorează XI-ul față de adversar (`/fotmob/home|away/starters_market_value`); 2) ce formație joacă și cu ce formă pe teren; 3) ce meci a avut înainte (`/detail/teams/…/fatigue`); 4) ce meci urmează (`/detail/teams/…/next_match`); 5) ce miză are în competiție (`/detail/sheet/granular_sheet/table`); 6) ce miză are la următorul eveniment (`next_stake`: cupă europeană în ≤4 zile = rotație probabilă). Răspunsul fiecărei întrebări apare în `argument`; lipsa datelor se scrie „necunoscut”, nu se presupune. Echipă mare (lot ≥2×, clasament ≥8 poziții, goluri/meci ≥1 diferență) nu iese din listă din prudență sau fiindcă sursele nu se aliniază: ieșirea cere un motiv din context (rotație, absențe, miză la următorul), cu cifră.

Dosarul poate avea `/detail/sheet/footystats/…`: xG pre-meci, formă pe teren, lot estimativ. Sunt date, nu cote; citează căile ca pe restul dovezilor.

`/detail/sheet/lab` e semnal informativ din modele fără cotă, mai slabe decât piața; nu decide singur un vot.

`/detail/sheet/bots` arată șansele 1/X/2 ale celor 7 boți PredictBot, fără preț, și câți au aceeași direcție. Întâi îți formezi părerea din date, abia apoi te uiți la ele. Nu e dovadă (`bets.js post` refuză căile de sub el) și nu schimbă singur o șansă: boții folosesc aceleași modele, deci 7 din 7 nu sunt 7 păreri independente. Unde te contrazic, recitești datele, nu te aliniezi.
- **Dovezi, nu afirmații.** `dossier … --paths --slug=<meci>` (mereu pe un singur meci, altfel ieșirea se taie) listează `cale⇥valoare`. Fiecare piață aleasă citează cel puțin 3 dovezi copiate de acolo, exact: căi diferite, minimum 2 cu valoare numerică; slug-ul, sursa, URL-ul și datele nu contează ca dovadă. Serverul le compară și refuză ce nu se potrivește. Ce nu e în dosar nu se scrie nici în `argument`.
- Pe fiecare piață: cel puțin o cifră care susține și, dacă există, cea mai puternică împotrivă (o spui în `argument`).

## Rulări cu SubQ

Unele dosare au `subq`: o a doua opinie, informativă. Votezi din date; nu e dovadă. Orchestratorul le dă tuturor votanților același text.

## Forma cererii

```jsonc
{"voter":"a1","dossier_sha256":"<din dosar>","probs":{"1":0.62,"Under 3.5":0.81},"picks":["Under 3.5"],"reasons":[{"selection":"Under 3.5","argument":"…","evidence":[{"path":"/detail/sheet/own/home","value":45.2},{"path":"/detail/sheet/totals_goals/lines/2.5","value":0},{"path":"/…","value":"…"}]}],"evidence":[{"path":"/detail/sheet/own/home","value":45.2},{"path":"/detail/sheet/totals_goals/lines/2.5","value":0},{"path":"/…","value":"…"}],"rationale":"…"}
// probs = fracții, câte una pe fiecare cheie din grid
```

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js post vote --slug=<slug> --agent=<secret> --file=- <<'EOF'
<JSON-ul din „Forma cererii”>
EOF
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

3 voturi valide pe fiecare meci validat. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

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