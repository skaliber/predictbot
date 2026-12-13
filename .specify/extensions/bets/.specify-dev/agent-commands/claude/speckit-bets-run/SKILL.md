---
name: speckit-bets-run
description: Rulează tot fluxul /bets, pas cu pas, dictat de server
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.run.md
---

# /bets în Spec Kit

$ARGUMENTS

Tu ești orchestratorul. Ordinea o dă serverul, nu tu.

1. Fără rulare activă (`.bets/active-run.json`): `/speckit-bets-matchlist`.
2. Buclă: `node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js next` → deschide slice-ul pasului (tabelul de jos) → execută-l integral → repetă.
3. Te oprești doar când `next` e gol sau singurele sarcini au `waits_owner: true`. Alertele nescadente se programează.
4. Renunțarea se face doar la cererea utilizatorului: `node .specify/extensions/bets/scripts/withSecrets.js node .specify/extensions/bets/scripts/bets.js abandon --reason="…"`.

Subagenții pornesc unul câte unul și niciunul cât rulează o suită de teste.

| pasul din `next` | slice |
|---|---|
| `—` | `/speckit-bets-matchlist` |
| `engine` | `/speckit-bets-engine` |
| `detail` | `/speckit-bets-detail` |
| `scores24` | `/speckit-bets-scores24` |
| `fotmob` | `/speckit-bets-fotmob` |
| `news` | `/speckit-bets-news` |
| `odds` | `/speckit-bets-odds` |
| `markets` | `/speckit-bets-matrix` |
| `council1` | `/speckit-bets-council-r1` |
| `council2` | `/speckit-bets-council-r2` |
| `shortlist` | `/speckit-bets-shortlist` |
| `validation` | `/speckit-bets-validate` |
| `vote` | `/speckit-bets-vote` |
| `decide` | `/speckit-bets-decide` |
| `slips` | `/speckit-bets-slips` |
| `—` | `/speckit-bets-present` |
| `alert` | `/speckit-bets-alerts` |
| `alert_check` | `/speckit-bets-recheck` |
| `result` | `/speckit-bets-settle` |

## Reguli care nu se negociază

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Sursa nu răspunde: trimiți `unavailable` cu paginile deschise, ori `failed` / `blocked_budget` cu motivul. Meciul apare blocat în raport.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.