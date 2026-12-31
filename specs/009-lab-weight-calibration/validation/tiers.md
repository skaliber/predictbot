# Clasele de date pe istoric (spec 009, FR-012/013)

Prețul de-vigat (Shin) ține locul medianei ancorate: **e un proxy**, nu modelul din laborator. **Nicio sursă live nu e reconstituită fidel**: producția ia λ și ratingurile din API, reluarea le estimează local (Dixon-Coles, Poisson, Elo), iar `predictcamp` și `ml` lipsesc. Un singur preț istoric pe meci, cu orele importului (fetched_at 2026-09-11T09:18:47.574Z … 2026-10-22T12:18:04.264Z), nu ale pieței; ponderea e aceeași pe toate ligile; 2025/26 a mai fost folosit în BACKTEST.md pentru alte întrebări. Nimic de aici nu arată că botul sau laboratorul bate piața.

Ligi scoase pentru identitatea echipelor (o echipă peste 1,35 × mediana meciurilor, FR-022): Primeira Liga (8), 2023/24: Sport Lisboa e Benfica cu 57 meciuri, mediana 34; Primeira Liga (8), 2024/25: Sport Lisboa e Benfica cu 57 meciuri, mediana 34; Primeira Liga (8), 2025/26: Sport Lisboa e Benfica cu 55 meciuri, mediana 33. Scoase doar din istoricul H2H (2022/23): Premier League (PL), 2022/23: Fulham FC cu 61 meciuri, mediana 38; Primeira Liga (8), 2022/23: Sport Lisboa e Benfica cu 54 meciuri, mediana 34; LaLiga (PD), 2022/23: Real Madrid CF cu 56 meciuri, mediana 37; FIFA World Cup (362), 2022/23: Argentina cu 7 meciuri, mediana 3.

Componente reconstituibile: maxim 6 din 10 după ponderi; maximul observat e 5.5 (reluarea are 3 modele + piața, deci nu atinge 5 surse). Cuartile înghețate: {"q1":7.5,"median":8,"q3":8.5}.

| scor | meciuri |
|---|---|
| 2 | 376 |
| 2.5 | 1393 |
| 5 | 3749 |
| 5.5 | 13097 |

Probabilități: ai-analyst la ponderea live. Diferențe = mare − mic; un grup sub 200 meciuri e insuficient.

| împărțire | perioadă | mare | mic | Δ acuratețe (pp) | Δ |calibrare| (pp) | Δ exces log loss |
|---|---|---|---|---|---|---|
| scor maxim observat față de rest | ambele sezoane | 13097: 50.8% [50.0; 51.7], cal -1.8 pp, LL 1.0076, exces 0.0193 | 5518: 50.1% [48.8; 51.4], cal 1.1 pp, LL 1.0081, exces 0.0480 | 0.7 [-0.8; 2.3] | 0.7 [-0.9; 2.1] | -0.0287 [-0.0363; -0.0205] |
| scor maxim observat față de rest | 2024/25 | 6617: 51.5% [50.3; 52.7], cal -2.2 pp, LL 0.9995, exces 0.0203 | 2466: 48.7% [46.8; 50.7], cal 2.5 pp, LL 1.0175, exces 0.0462 | 2.7 [0.5; 5.0] | -0.4 [-2.6; 1.8] | -0.0259 [-0.0376; -0.0140] |
| scor maxim observat față de rest | 2025/26 | 6480: 50.2% [48.9; 51.4], cal -1.4 pp, LL 1.0159, exces 0.0182 | 3052: 51.1% [49.4; 52.9], cal -0.1 pp, LL 1.0004, exces 0.0495 | -1.0 [-3.2; 1.2] | 1.3 [-1.0; 2.2] | -0.0313 [-0.0423; -0.0199] |
| granular prezent (min. 6 meciuri pe echipă) față de absent | ambele sezoane | 16846: 50.9% [50.2; 51.7], cal -1.6 pp, LL 1.0036, exces 0.0194 | 1769: 47.3% [44.9; 49.6], cal 5.5 pp, LL 1.0468, exces 0.1076 | 3.7 [1.1; 6.2] | -3.9 [-6.3; -1.4] | -0.0882 [-0.1069; -0.0689] |
| granular prezent (min. 6 meciuri pe echipă) față de absent | 2024/25 | 8217: 50.9% [49.8; 52.0], cal -1.5 pp, LL 1.0019, exces 0.0201 | 866: 49.1% [45.8; 52.4], cal 4.4 pp, LL 1.0284, exces 0.0962 | 1.8 [-2.0; 5.1] | -3.0 [-6.3; 0.6] | -0.0761 [-0.1020; -0.0491] |
| granular prezent (min. 6 meciuri pe echipă) față de absent | 2025/26 | 8629: 51.0% [49.9; 52.0], cal -1.8 pp, LL 1.0053, exces 0.0187 | 903: 45.5% [42.3; 48.8], cal 6.5 pp, LL 1.0644, exces 0.1185 | 5.5 [2.0; 8.8] | -4.8 [-8.1; -1.2] | -0.0997 [-0.1273; -0.0715] |
| ligă cu laborator față de fără | ambele sezoane | 14490: 50.5% [49.7; 51.3], cal -1.1 pp, LL 1.0115, exces 0.0275 | 4125: 51.1% [49.5; 52.6], cal -0.5 pp, LL 0.9946, exces 0.0289 | -0.6 [-2.3; 1.1] | 0.5 [-1.1; 1.5] | -0.0014 [-0.0090; 0.0062] |
| ligă cu laborator față de fără | 2024/25 | 7300: 51.1% [50.0; 52.3], cal -1.4 pp, LL 1.0031, exces 0.0274 | 1783: 49.1% [46.8; 51.4], cal 1.3 pp, LL 1.0097, exces 0.0271 | 2.1 [-0.5; 4.6] | 0.1 [-2.4; 1.9] | 0.0002 [-0.0116; 0.0120] |
| ligă cu laborator față de fără | 2025/26 | 7190: 49.8% [48.6; 50.9], cal -0.7 pp, LL 1.0200, exces 0.0275 | 2342: 52.6% [50.5; 54.6], cal -2.0 pp, LL 0.9832, exces 0.0302 | -2.8 [-5.0; -0.5] | -1.3 [-3.4; 0.8] | -0.0027 [-0.0126; 0.0075] |

**Praguri**: rămân. Motiv: scorul întreg nu se poate reconstitui (maxim 6 din 10, sub pragurile din config/data-tiers.json), deci clasele A–D nu se pot verifica (FR-013).
