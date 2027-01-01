# Plan: predicțiile boților în /speckit-bets-run

**Spec**: [spec.md](spec.md) · JavaScript ESM, Node 20, fără dependențe noi · teste `node --test`, fără rețea

## Verificare față de constituție

- I: cota nu decide; blocul orb nu o conține. II: teste cu valori cunoscute. III: regulile în `src/`, nu în prompt. IV: niciun meci nu dispare (FR-002, SC-001).
- V: neatins. VI: pe server se citește din `data/predictions` și se scrie doar în `/root/pb-bots-measure/`.

## De ce la pasul `detail`

Serverul impune pașii și respinge etape noi. `detail` e primul pas unde se trimite o fișă pe meci și cel pe care îl citesc consiliul, validatorii și votanții.
Colectarea stă în `matchDetail.js`, după scrierea fișei, ca la builderele PredictCamp (spec 006). Blocul orb se atașează la `push-detail` (ca opinia SubQ), nu în
`detail.json`: astfel SubQ, care citește `detail.json`, rămâne o opinie separată.

## Module

| Fișier | Rol |
|---|---|
| `src/bot/blindBots.js` (nou, pur) | `contextFrom` (mutat din `liveWeight.js`), `blindProbs(raw, { weights, rho })`, `agreementOf(list)`, `blindBlock(entry)` |
| `src/lib/crawlerStore.js` (nou) | citește `data/predictions` (local pe server, altfel SSH + gzip), doar zilele și slugurile cerute; `run` injectat |
| `src/bot/botTable.js` (nou, pur + surse injectate) | `collectBots`, `normalizeBot`, `botsFile`, `attachBots`, `botsSection` (secțiunea 12) |
| `scripts/bots.js` (nou) | `collect --detail=` (refacere), `show --detail=` (secțiunea, fără rețea) |
| `scripts/matchDetail.js` | colectarea după fișă; `--no-bots` o sare; fișierul vechi se șterge |
| `src/bot/subq.js` | `advisoryEvidence(body, prefixe)`; `subqEvidence` rămâne |
| `scripts/bets.js` | `push-detail` atașează blocul orb; `post council|vote` refuză dovezi de sub `/detail/sheet/bots`; `slip-options` dă secțiunea 12 |
| `src/bot/betsPayloads.js` | `detailStep` scoate orice `bots` / `bots_full` ajuns din fișă; blocul orb vine doar ca argument explicit |
| `src/bot/dayReport.js` | acceptă secțiunea 12 |
| `scripts/matchPipeline.js` | `bots` în înregistrarea locală, după `buildMatchRecord` (matricea nu-l vede) |
| `src/bot/botAgreement.js`, `scripts/botAgreement.js` (noi) | măsurarea FR-011…025; rezultatele se descarcă cu `calibrateLiveWeight.js results` |
| `extensions/bets/build.py` | texte pentru `detail`, `council-r1`, `council-r2`, `validate`, `vote`, `slips`, `present`; apoi `--install` |

## Forma fișierului `<detail>-bots.json`

```jsonc
{ "collected_at": "…", "source": { "status": "ok|failed", "reason": null },
  "matches": { "<slug>": {
    "status": "ok|partial|missing", "origin": "crawler|live", "reason": null,
    "bots": { "ai-analyst": { "selection": "1", "label": "…", "market": "1x2", "probs": {"1":0.55,"X":0.25,"2":0.2}, "confidence_pct": 55, "edge_pct": 3.1, "ev_pct": 4.0,
                              "no_bet_reason": null, "computed_at": "…", "lab": true, "blind": {"1":0.54,"X":0.25,"2":0.21} } },
    "market": {"1":0.52,"X":0.26,"2":0.22}, "agreement": { "direction": "1", "n": 6, "of": 7, "mean": {…} } } } }
```

Blocul orb (`detail.sheet.bots`): `{ available, notice, computed_at, bots: { <id>: { home, draw, away, direction } }, agreement: { direction, n, of }, mean: { home, draw, away }, missing: [] }`,
în procente cu o zecimală; `{ available: false, reason }` când lipsește.

## Riscuri

- **Prețul pe ușa din spate**: un test rulează `runBot` pe același bundle cu cote, laborator și ansamblu schimbate și cere bloc orb identic; un altul caută în bloc orice cheie de preț.
- **SSH căzut**: se calculează pe loc; motivul apare în secțiune.
- **PredictCamp căzut**: după două căderi de rețea la rând restul meciurilor nu mai sunt cerute; primesc un motiv general (un singur meci stricat nu le oprește pe celelalte).
- **Rularea 32**: nu se atinge. Codul nou pe o rulare fără fișierul boților spune „necolectat” și comanda de refacere.
- **Refacerea după un dosar deja acceptat**: `bots.js collect`, apoi `bets.js push-detail --slug=S` (sau `--resend`), doar înainte de runda 1 a consiliului.
