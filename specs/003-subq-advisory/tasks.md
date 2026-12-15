# Taskuri 003: SubQ pe fiecare etapă

Legendă: `[x]` făcut și testat, `[ ]` rămas. Ordinea urmează `plan.md`, „Etapă cu etapă".

## Fundație
- [x] T001 `src/lib/subq.js`: client Snap și Savant, reîncercări, fără cheia în loguri
- [x] T002 `src/lib/secrets.js`: `loadSubqKey` (env, altfel server prin SSH, filtrat doar pe cheia SubQ)
- [x] T003 `src/bot/subq.js`: cohortă, intrare fără cote, parse Snap și Savant, scoruri
- [x] T004 `src/lib/subqStore.js` și `scripts/subq.js` (`check`, `ask`, `table`, `report`)

## Pe etape
- [x] T010 matchlist: `open --with-subq` / `--with-withsubq` / `--subq-all` în `.bets/active-run.json`
- [x] T011 docs: pasul `subq` în **spec, plan și titlurile taskurilor** `markets`/`council1` (`buildDocs`/`checkDocs` cu `withSubq`; serverul respinge o etapă `subq` nouă)
- [x] T012 docs_review: preflight cere pasul `subq` în cele trei documente
- [x] T013 detail, odds, matrix, shortlist, decide, slips: o notă „Rulare cu SubQ” în fiecare slice
- [x] T014 subq: `next` inserează pasul între matrice și `council1`, `push-detail --subq`
- [x] T015 council1, council2, validate, vote: prompturi care anunță `subq`, informativ, fără citare ca dovadă
- [x] T016 slips: `cautions` la dezacord ≥15pp
- [x] T017 present, settle: tabel SubQ vs control și raport Brier
- [x] T018 `.claude/skills/bets/SKILL.md`, contractul 001 (extensie de client) și CLAUDE.md descriu pasul

## Verificare
- [x] T020 teste fără rețea (`tests/subq.test.js`, `tests/bets.test.js`)
- [x] T021 review independent pe cod (3 runde) și pe documentele rulării
- [ ] T022 măsurarea efectului: nevoie de rezultate și de multe rulări; până atunci SubQ rămâne informativ
