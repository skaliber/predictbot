# Plan 010

| Loc | Ce face | Fișier |
|---|---|---|
| Date | citește JSONL, filtrează, alege ultima predicție validă, leagă rezultatele | `src/bot/liveWeight.js` |
| Măsurare | p(w), varianta de producție, alegerea `w*` / `w_a`, decizia, efectul pe alegeri | `src/bot/liveWeight.js` |
| Script | `results` (rețea) și `report` (fără rețea), markdown + JSON | `scripts/calibrateLiveWeight.js` |
| Producție | `weights.lab`, doar unde trece FR-014 | `src/bot/personalities.js` |

## Decizii

- **Refolosire**: `logLoss`, `rps`, `pairedBootstrap`, `below` din `src/lib/weightStats.js`; `devig`; `buildCandidates` / `selectPick`; `selectionHit`;
  `labLeagueIndex`; `dateWindows`.
- **Fără `CUTOFF`**: garda din 009 (2026-07-01) rămâne pentru 009; aici intervalul e chiar perioada live.
- **Rulare pe server**: `git archive` al ramurii în `/root/pb-calib/repo`, `npm ci --omit=dev`, apoi `results` și `report` cu
  `--predictions=/var/www/predictbot/data/predictions`. Suma de control a directorului se ia înainte și după. Rezultatul (agregat) se copiază în `validation/`.
- **Un singur trecut prin date**: fiecare JSONL se citește rând cu rând; se păstrează doar câmpurile folosite.

## Constituția

I: amestecul atinge doar personalitățile; motorul `/bets` rulează fără `lab`. II: teste cu valori analitice, fără rețea. III: regula e în cod. VI: server doar citit,
directorul propriu, limita cheii.
