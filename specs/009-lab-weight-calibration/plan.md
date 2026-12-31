# Plan 009

| Loc | Ce face | Fișier |
|---|---|---|
| Date | descarcă și ține pe disc meciurile terminate, refuză ≥ 2026-07-01 | `src/lib/historyData.js` |
| Reluare | surse walk-forward pe (ligă, zi), o singură estimare pe zi; formă și H2H din trecut | `src/bot/weightReplay.js` |
| Statistică | log loss, bootstrap pereche și pe grupuri, alegerea și decizia | `src/lib/weightStats.js` |
| Clase | scorul reconstituibil și comparația pe grupuri | `src/bot/tierReplay.js` |
| Script | descărcare → surse (cache) → raport markdown + JSON | `scripts/calibrateLabWeight.js` |
| Producție | `weights.lab`, doar dacă trece FR-007 | `src/bot/personalities.js` |

## Decizii

- **Partea scumpă o singură dată.** Sursele (Dixon-Coles, Poisson, Elo) nu depind de `w` sau de personalitate; se salvează în `data/cache/`, apoi grila e aritmetică.
- **Estimare pe zi**, nu pe meci: nicio informație din aceeași zi și mult mai puține estimări. Ligile se împart în procese, maximum 4.
- **Aceleași funcții ca în producție**: `fitDixonColes`, `predictPoisson`, `buildRatings`, `blend`, `personality.adjust`, `devig` (Shin), `selectPick`.
- **Conversia în producție**: `raw = w / (1 − w) × S`, S = suma celorlalte ponderi. `blend` renormalizează, deci lipsa laboratorului nu schimbă nimic (SC-004).
- **Fără Monte Carlo în reluare**: nicio personalitate nu îi dă pondere.
- **Scorul claselor**: FotMob (2), Bet365 (1), xG (0,5) și presa (0,5) nu există pe istoric, deci maximul reconstituibil e 6 din 10, sub pragul C (7,5). Clasele A–D
  întregi nu se pot reproduce; se verifică doar componentele.

## Constituția

I: sursa ancorată tot nu ajunge la rolurile oarbe. II: teste cu valori analitice, fără rețea. III: regula de decizie e în cod. VI: doar citiri din API, sub limita cheii.
