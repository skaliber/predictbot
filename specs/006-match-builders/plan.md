# Plan 006: unde intră și unde ies builderele

| Loc | Ce face | Fișier |
|---|---|---|
| Clienți | `listBuilders`, `getMatchBuilder`, `getBuilderModel`, fără `orNull` (404 poartă un motiv) | `src/dataFetcher.js` |
| Registru | 3 rute `used` / `keep` / `info`; instantaneul API +3 | `config/route-registry.json`, `config/api-tools.snapshot.json` |
| **Intrare**: pasul `detail` | `matchDetail.js` scrie fișa, apoi `collectBuilders` → `<detail>-builders.json` (`model`, `matches[slug]`); copie în `data/builders/<slug>.json` | `src/bot/matchBuilders.js`, `src/bot/builderResults.js` |
| Barieră | builderele nu sunt în `detail.json`; `detailStep` scoate `builder` dacă apare totuși | `src/bot/betsPayloads.js` |
| **Ieșire**: pasul `present` | secțiunea 11 din `bets.js slip-options --markdown` | `src/bot/dayReport.js`, `scripts/bets.js` |
| Reglare: pasul `settle` | `builders.js settle` / `report` | `scripts/builders.js` |

## Decizii

- **Separat de `goldbook`/`settle.js`**: acelea reglează 1X2 pe personalități, în JSONL; un builder are două leguri și preț propriu. Se refolosesc însă
  `settleCount`, `settleBlock` și `outcomeSet`.
- **Pragul de dezacord** e `MATRIX.spreadPp` (15 pp), cel care separă deja sursele în matrice; niciun prag nou.
- **Un apel căzut** oprește apelurile pe meci (colectare și reglare); la reglare, 3 citiri căzute la rând opresc rularea.
- **Lista are max. 100**: la reglare, un meci lipsă din ea se citește cu `/matches/{slug}/builder`.
- **Scriere atomică** (`src/lib/atomicWrite.js`); un fișier ilizibil e sărit cu avertisment, nu rescris.
- **Prelungiri** (`match_duration` ≠ `REGULAR`): nerezolvat. `/stats` dă scorul final, nu pe cel de la 90 de minute.
- **După start** builderul salvat nu se mai rescrie: altfel am regla altă pereche decât cea arătată.
- **`--no-routes`** oprește și builderele, ca restul rutelor suplimentare.

## Constituția

I: cotele nu intră în probabilitate și nu ajung în dosarul orb. II: teste cu răspunsuri reale scurtate, fără rețea. III: regulile sunt în cod.
IV: reglare din statistica oficială. V: rotația masivă se marchează. VI: fără schimbări de server, fără secrete.
