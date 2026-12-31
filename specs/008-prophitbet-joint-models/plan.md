# Plan 008: unde intră modelele comune

| Loc | Ce face | Fișier |
|---|---|---|
| Client | `getLabLeagues` (nou); `lab` în bundle (+1 cerere pe meci) | `src/dataFetcher.js` |
| Nucleu | normalizare, mediane, semnal, blocul orb, fișierul separat, markdown | `src/bot/labCheck.js` |
| Amestec | sursa `lab`, ponderi pe personalitate, bullet în reasoning, fără vot la acord | `botLogic`, `personalities`, `reasoning` |
| Motor | `lab` lipsă nu e `SOURCE_FAILED`; selectorul îl primește din bundle | `src/bot/betslips.js` |
| Matrice | sursa `market_lab` | `src/bot/marketMatrix.js` |
| Selector | sursa `market_lab` + nota independentelor | `src/bot/marketSelector.js` |
| Fișă | `detail.lab` orb + `<detail>-lab.json` | `scripts/matchDetail.js`, `betsPayloads.js` |
| Motive | pro / contra | `pickReasons.js`, `legCards.js` |
| Registru | `list_lab_leagues`; `evaluation` devine `ignore` | `config/route-registry.json` |

## Decizii

- **Mediana, nu media**: un algoritm deviat nu mută sursa. Pe rezultat, apoi renormalizare (medianele separate nu însumează 1).
- **Numele `market_lab`**: sursa derivă din cotă, iar filtrul de dosar al serverului taie cheile cu „market"; un nume neutru ar fi trecut la votanți.
- **Fișier separat**, ca builderele (spec 006): textele de pas dau calea lui `detail.json` și rolurilor oarbe.
- **Fără `/evaluation` pe fiecare model** (22 de cereri, azi `n = 0`): `market_distance` vine în răspunsul meciului, pe testul final.
- **`versus_market` al API-ului** decide dezacordul (bandă de zgomot măsurată); niciun prag nou la noi.
- **`LAB_LEAGUE_NAMES` dispare**: `/lab/leagues` dă numele. Dacă ruta cade, se cere pe fiecare meci: API-ul arată oricum doar modelele care au trecut.

## Constituția

I: ancoratele nu ajung în dosarul orb. II: fixture real, fără rețea. III: regulile sunt în cod, cu test. IV, V: neatinse. VI: fără schimbări de server PredictCamp.
