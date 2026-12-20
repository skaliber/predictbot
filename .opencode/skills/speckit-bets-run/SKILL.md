---
name: speckit-bets-run
description: 'Fluxul /bets complet, impus de server: bilete de pariuri cu fiecare pas salvat. Folosește când utilizatorul cere /speckit-bets-run sau bilete prin Spec Kit; pentru simplu /bets rămâne skill-ul `bets` până la trecere.'
compatibility: Requires spec-kit project structure with .specify/ directory
metadata:
  author: predictbot
  source: bets:commands/speckit.bets.run.md
---

# /bets în Spec Kit

$ARGUMENTS

Tu ești orchestratorul. Ordinea o dă serverul, nu tu.

1. Fără rulare activă (`.bets/active-run.json`): `/speckit-bets-matchlist`. O rulare veche publicată rămâne deschisă (`--run=N`): deschizi direct alta.
2. Buclă: `node scripts/withSecrets.js node scripts/bets.js next` → deschide slice-ul pasului (tabelul de jos) → execută-l integral → repetă.
3. După `slips` rulezi `/speckit-bets-present`. Te oprești doar când `next` e gol sau singurele sarcini au `waits_owner: true`. Alertele nescadente se programează.
4. Renunțarea se face doar la cererea utilizatorului: `node scripts/withSecrets.js node scripts/bets.js abandon --reason="…"`.
5. `--with-subq` (alias `--with-withsubq`): a doua opinie SubQ (specs/003-subq-advisory). Fără flag, nimic din SubQ nu rulează.
6. `--rerun=<YYYY-MM-DD>`: rerularea unei zile, **doar la cererea utilizatorului** (spec 004). Întâi `node scripts/withSecrets.js node scripts/bets.js rerun --date=<data> --reason="…" --dry-run` și arăți ce se arhivează; apoi fără `--dry-run`. Rularea veche rămâne arhivată în `data/archive/<data>-run<N>/` și e abandonată (cu bilete publicate cere `--force`; dacă serverul refuză a doua rulare pe aceeași fereastră, `--abandon-first`; `--run=N` diferit de rularea activă cere `--replace-active`). Sursele de browser (scores24, FotMob, presă, cote la casă) se păstrează; `--fresh` le refă și pe ele și ignoră cache-ul FootyStats. Apoi pornești de la `docs` cu cererea veche (`.bets/runs/<N>/spec.md`).

Subagenții pornesc unul câte unul și niciunul cât rulează o suită de teste.

| pasul din `next` | slice |
|---|---|
| `—` | `/speckit-bets-matchlist` |
| `docs` | `/speckit-bets-docs` |
| `docs_review` | `/speckit-bets-preflight` |
| `engine` | `/speckit-bets-engine` |
| `detail` | `/speckit-bets-detail` |
| `scores24` | `/speckit-bets-scores24` |
| `fotmob` | `/speckit-bets-fotmob` |
| `news` | `/speckit-bets-news` |
| `odds` | `/speckit-bets-odds` |
| `markets` | `/speckit-bets-matrix` |
| `subq` | `/speckit-bets-subq` |
| `council1` | `/speckit-bets-council-r1` |
| `council2` | `/speckit-bets-council-r2` |
| `shortlist` | `/speckit-bets-shortlist` |
| `validation` | `/speckit-bets-validate` |
| `resolution` | `/speckit-bets-validate` |
| `vote` | `/speckit-bets-vote` |
| `decide` | `/speckit-bets-decide` |
| `slips` | `/speckit-bets-slips` |
| `—` | `/speckit-bets-present` |
| `alert` | `/speckit-bets-alerts` |
| `placed` | `/speckit-bets-alerts` |
| `alert_check` | `/speckit-bets-recheck` |
| `result` | `/speckit-bets-settle` |
| `close` | `/speckit-bets-settle` |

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