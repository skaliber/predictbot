---
name: speckit-bets-validate
description: '/bets pasul 14: Validarea datelor. Folosește când rularea /speckit-bets-run cere pasul `validation`; nu pentru întrebări despre un singur meci.'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.validate.md
---

# Pasul 14: Validarea datelor

$ARGUMENTS

**Cine:** 3 subagenți (v1, v2, v3). **Regulile de judecată:** `.opencode/skills/bets/SKILL.md`, Pasul 3d, etapa 1. **Contractul:** `specs/001-bets-pipeline/contracts/contract.md`; forma cererii în `specs/001-bets-pipeline/contracts/schemas/`.

## Precondiție

`node scripts/withSecrets.js node scripts/bets.js next` arată pasul `validation` sau `resolution`. Dacă arată altceva, fă întâi pasul acela.

## Ce faci

**Locul tău, primul lucru:** `node scripts/withSecrets.js node scripts/bets.js seat --role=validator --seat=vN --name="<numele tău>"`. Secretul primit e doar al tău: îl dai în `--agent=` și **nu** îl scrii în fișiere, în răspuns sau în prompturi. Orchestratorul nu rulează `seat`. Agent căzut: cel nou preia cu `--takeover-reason="…"`, iar tot ce trimisese locul nu mai numără și se reface.

Fiecare validator primește doar dosarul lui (`node scripts/withSecrets.js node scripts/bets.js dossier --role=validator --member=vN --agent=<secret>`: slug, echipe, ligă, ora și `ours` = datele pașilor, fără pick-uri sau voturi) și reia **toate** cele 9 surse. `sources_checked` = doar ce a deschis. Disputele `blocking` le lămurești din sursa primară și trimiți `post resolution` cu `source_url`. `stale_pick` se închide doar cu `push-markets --slug=S` și `push-shortlist` refăcute.

- Un singur subagent pe loc, pentru toate meciurile; îl reiei cu `SendMessage` (runda 2, revalidare, vot nou). Un agent nou înseamnă preluare și reface ce trimisese locul (la vot: doar meciurile nedezvăluite).

## Analiza

Câmp cu câmp: compari `ours` cu sursa deschisă de tine (scor, dată, absențe, cote, XI). Diferența care schimbă o probabilitate e `blocking`.

FootyStats nu e sursă obligatorie (`sources_checked` rămâne cu cele 9); dacă `footystats.estimated_lineup` contrazice echipa oficială găsită, spui în `data_checks`.

Laboratorul ProphitBet nu e sursă obligatorie și nu e o sursă independentă pentru verificarea datelor.

`/detail/sheet/bots` nu e sursă obligatorie și nu confirmă date: e calculat din aceleași modele. Nu deschizi o dispută pe el.

## Rulări cu SubQ

Fiecare `data_issues` din `subq.savant` al meciului se verifică în sursa primară și intră în `data_checks` doar dacă se confirmă. `slate_notes` de tip `identity` / `anomaly` la fel.

## Forma cererii

```jsonc
{"validator":"v1","sources_checked":["predictcamp_match","predictcamp_models","predictcamp_context","predictcamp_granular","predictcamp_corner_card_trends","predictcamp_team_stats","scores24","fotmob","news"],"data_checks":[{"field":"absences_home","ours":"…","found":"…","source":"fotmob","source_url":"https://…","severity":"blocking"}]}
// `ours` = din dosarul de validator. Rezolvare: post resolution --slug=S, cu {"field":"…","found":"…","resolved_value":"…","source_url":"https://…"}
```

## Trimite

```bash
node scripts/withSecrets.js node scripts/bets.js post validation --slug=<slug> --agent=<secret> --file=- <<'EOF'
<JSON-ul din „Forma cererii”>
EOF
```

(`node scripts/withSecrets.js node scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

Fiecare meci de pe listă e `validated`. Verifică pe server cu `node scripts/withSecrets.js node scripts/bets.js status` sau `next`, nu din memorie.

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