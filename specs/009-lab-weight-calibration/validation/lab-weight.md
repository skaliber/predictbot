# Ponderea sursei ancorate, măsurată pe istoric (spec 009)

Prețul de-vigat (Shin) ține locul medianei ancorate: **e un proxy**, nu modelul din laborator. **Nicio sursă live nu e reconstituită fidel**: producția ia λ și ratingurile din API, reluarea le estimează local (Dixon-Coles, Poisson, Elo), iar `predictcamp` și `ml` lipsesc. Un singur preț istoric pe meci, cu orele importului (fetched_at 2026-09-11T09:18:47.574Z … 2026-10-22T12:18:04.264Z), nu ale pieței; ponderea e aceeași pe toate ligile; 2025/26 a mai fost folosit în BACKTEST.md pentru alte întrebări. Nimic de aici nu arată că botul sau laboratorul bate piața.

## Verificarea prețului (FR-018)

Stare: **ok**. 1781 meciuri potrivite cu închiderea football-data.co.uk (Anglia, două divizii; nepotrivite 14, ambigue 0); log loss al nostru − închidere: 0.00225 [-0.00031; 0.00474]. Surse de închidere: {"pinnacle":1332,"market_avg":449}.

Proveniență (36385 meciuri cu cotă): sursă {"livescore_history":36385}; fetched_at 36385 (2026-09-11T09:18:47.574Z … 2026-10-22T12:18:04.264Z); updated_at 36385 (2026-09-24T16:45:48.169Z … 2026-10-22T12:18:04.264Z).

**Verificarea acoperă doar Anglia (Premier League și Championship)**; celelalte ligi nu sunt verificate față de închidere.

Ligi scoase pentru identitatea echipelor (o echipă peste 1,35 × mediana meciurilor, FR-022): Primeira Liga (8), 2023/24: Sport Lisboa e Benfica cu 57 meciuri, mediana 34; Primeira Liga (8), 2024/25: Sport Lisboa e Benfica cu 57 meciuri, mediana 34; Primeira Liga (8), 2025/26: Sport Lisboa e Benfica cu 55 meciuri, mediana 33. Scoase doar din istoricul H2H (2022/23): Premier League (PL), 2022/23: Fulham FC cu 61 meciuri, mediana 38; Primeira Liga (8), 2022/23: Sport Lisboa e Benfica cu 54 meciuri, mediana 34; LaLiga (PD), 2022/23: Real Madrid CF cu 56 meciuri, mediana 37; FIFA World Cup (362), 2022/23: Argentina cu 7 meciuri, mediana 3.

## Date (populația principală: ligi interne pregătite, cu cotă)

| sezon | meciuri principale | cu ansamblu | toate ligile | fără cotă | log loss piață (principal) | log loss piață (toate) |
|---|---|---|---|---|---|---|
| 2024/25 | 6550 | 4089 | 9922 | 545 | 0.9813 | 0.9771 |
| 2025/26 | 6387 | 3996 | 10734 | 906 | 1.0006 | 0.9827 |

| cod | ligă | n | 2024/25 | 2025/26 |
|---|---|---|---|---|
| 77 | Championship | 1075 | 537 | 538 |
| 76 | MLS | 936 | 499 | 437 |
| 24 | Brasileirão Série A | 770 | 348 | 422 |
| PL | Premier League | 718 | 359 | 359 |
| SA | Serie A | 712 | 354 | 358 |
| PD | LaLiga | 711 | 355 | 356 |
| 45 | Liga MX | 619 | 324 | 295 |
| 61 | Liga I | 593 | 295 | 298 |
| BL1 | Bundesliga | 593 | 297 | 296 |
| 6 | Super Lig | 589 | 322 | 267 |
| 68 | First Division A | 589 | 293 | 296 |
| 196 | Eredivisie | 563 | 295 | 268 |
| FL1 | Ligue 1 | 561 | 294 | 267 |
| 60 | Ekstraklasa | 559 | 294 | 265 |
| 72 | 1st League | 529 | 263 | 266 |
| 220 | Liga II | 483 | 239 | 244 |
| 9 | Super League Greece | 422 | 227 | 195 |
| 75 | Scottish Premiership | 419 | 210 | 209 |
| 15 | Super League | 407 | 202 | 205 |
| 19 | NB I | 381 | 194 | 187 |
| 40 | Superliga | 355 | 175 | 180 |
| 43 | Austrian Bundesliga | 353 | 174 | 179 |

Nume ambigue, confirmate explicit: Bundesliga (BL1); LaLiga (PD); Ligue 1 (FL1); Premier League (PL); Serie A (SA). --lab-codes: PL, PD, SA, BL1, FL1; --skip-codes: —.

Ligi pregătite (modele ancorate arătate) fără potrivire în istoric: niciuna. Cupe excluse: Champions League, Conference League, Europa League.

## Ponderea aleasă pe 2024/25 și confirmarea pe 2025/26

Diferența = L(w aplicat) − L(live), negativ = mai bine; interval bootstrap 95%. w aplicat = w*, sau minimul dintre w* și w* egalat unde egalarea e validă (FR-021).

| personalitate | live | w* | w* egalat | aplicat | L(live) | L(aplicat) | L(w=0) | L(w=1) | diferență pe meci | pe ligă×săptămână | prudent | RPS | decizie | motiv |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ai-analyst | 13.0% | 50.0% | — | 50.0% (margine) | 1.0201 | 1.0076 | 1.0265 | 1.0006 | -0.01249 [-0.01448; -0.01059] | -0.01249 [-0.01434; -0.01056] | -0.00923 [-0.01090; -0.00761] | -0.00393 [-0.00456; -0.00331] | rămâne | rămâne, neconfirmat: încrederea ansamblului nu e o șansă (diferă cu peste 5 pp de preț), egalarea nu se poate verifica (FR-020) |
| statisticianul | 13.0% | 50.0% | — | 50.0% (margine) | 1.0241 | 1.0095 | 1.0309 | 1.0005 | -0.01460 [-0.01662; -0.01264] | -0.01460 [-0.01648; -0.01261] | -0.01083 [-0.01255; -0.00918] | -0.00463 [-0.00529; -0.00398] | rămâne | rămâne, neconfirmat: încrederea ansamblului nu e o șansă (diferă cu peste 5 pp de preț), egalarea nu se poate verifica (FR-020) |
| forma-zilei | 9.1% | 50.0% | — | 50.0% (margine) | 1.0222 | 1.0088 | 1.0261 | 1.0027 | -0.01334 [-0.01550; -0.01130] | -0.01334 [-0.01534; -0.01125] | -0.01090 [-0.01283; -0.00908] | -0.00422 [-0.00490; -0.00356] | rămâne | rămâne, neconfirmat: încrederea ansamblului nu e o șansă (diferă cu peste 5 pp de preț), egalarea nu se poate verifica (FR-020) |
| istoricul | 9.1% | 50.0% | — | 50.0% (margine) | 1.0239 | 1.0112 | 1.0276 | 1.0035 | -0.01274 [-0.01463; -0.01088] | -0.01274 [-0.01456; -0.01086] | -0.00858 [-0.01008; -0.00711] | -0.00401 [-0.00462; -0.00341] | rămâne | rămâne, neconfirmat: încrederea ansamblului nu e o șansă (diferă cu peste 5 pp de preț), egalarea nu se poate verifica (FR-020) |
| matematicianul | 0.0% | 50.0% | — | 50.0% (margine) | 1.0368 | 1.0108 | 1.0368 | 1.0006 | -0.02594 [-0.02952; -0.02246] | -0.02594 [-0.02964; -0.02235] | -0.02594 [-0.02952; -0.02246] | -0.00712 [-0.00806; -0.00618] | rămâne | exclus din regulă: rămâne Dixon-Coles pur (FR-010) |
| value-hunter | 13.0% | 50.0% | — | 50.0% (margine) | 1.0201 | 1.0074 | 1.0267 | 1.0006 | -0.01266 [-0.01466; -0.01072] | -0.01266 [-0.01454; -0.01070] | -0.00787 [-0.00943; -0.00637] | -0.00398 [-0.00462; -0.00334] | rămâne | rămâne, neconfirmat: încrederea ansamblului nu e o șansă (diferă cu peste 5 pp de preț), egalarea nu se poate verifica (FR-020) |
| underdog-lover | 9.1% | 50.0% | — | 50.0% (margine) | 1.0294 | 1.0146 | 1.0338 | 1.0030 | -0.01477 [-0.01677; -0.01281] | -0.01477 [-0.01669; -0.01276] | -0.01113 [-0.01287; -0.00944] | -0.00472 [-0.00539; -0.00407] | rămâne | rămâne, neconfirmat: încrederea ansamblului nu e o șansă (diferă cu peste 5 pp de preț), egalarea nu se poate verifica (FR-020) |

### Condițiile suplimentare (FR-015)

Partea efectivă e pe meci (FR-017). Minim 10 meciuri pe echipă: 5966 meciuri din 2025/26. Egalare: `s` ales pe 2024/25.

| personalitate | min. 10 meciuri | meciuri cu ansamblu | s | LL ansamblu | LL local la s | egalat |
|---|---|---|---|---|---|---|
| ai-analyst | -0.01121 [-0.01311; -0.00935] | 4089 | 0.00 | 0.7823 | 0.6514 | -0.01249 [-0.01448; -0.01059] |
| statisticianul | -0.01329 [-0.01525; -0.01138] | 4089 | 0.00 | 0.7823 | 0.6551 | -0.01460 [-0.01662; -0.01264] |
| forma-zilei | -0.01231 [-0.01438; -0.01029] | 4089 | 0.00 | 0.7823 | 0.6516 | -0.01334 [-0.01550; -0.01130] |
| istoricul | -0.01125 [-0.01304; -0.00949] | 4089 | 0.00 | 0.7823 | 0.6523 | -0.01274 [-0.01463; -0.01088] |
| matematicianul | -0.01999 [-0.02277; -0.01724] | 4089 | 0.00 | 0.7823 | 0.6572 | -0.02594 [-0.02952; -0.02246] |
| value-hunter | -0.01134 [-0.01328; -0.00945] | 4089 | 0.00 | 0.7823 | 0.6516 | -0.01266 [-0.01466; -0.01072] |
| underdog-lover | -0.01328 [-0.01519; -0.01135] | 4089 | 0.00 | 0.7823 | 0.6529 | -0.01477 [-0.01677; -0.01281] |

### Încrederea ansamblului față de preț (FR-020)

| personalitate | media ensemble_confidence | media prețului pe aceeași selecție | utilizabil |
|---|---|---|---|
| ai-analyst | 62.4% | 46.3% | nu |
| statisticianul | 62.4% | 46.3% | nu |
| forma-zilei | 62.4% | 46.3% | nu |
| istoricul | 62.4% | 46.3% | nu |
| matematicianul | 62.4% | 46.3% | nu |
| value-hunter | 62.4% | 46.3% | nu |
| underdog-lover | 62.4% | 46.3% | nu |

### Regula de bază (FR-007) singură — informativ, nu decide

| personalitate | w* | principal | prudent | ar fi schimbat |
|---|---|---|---|---|
| ai-analyst | 50.0% | -0.01249 [-0.01448; -0.01059] | -0.00923 [-0.01090; -0.00761] | da |
| statisticianul | 50.0% | -0.01460 [-0.01662; -0.01264] | -0.01083 [-0.01255; -0.00918] | da |
| forma-zilei | 50.0% | -0.01334 [-0.01550; -0.01130] | -0.01090 [-0.01283; -0.00908] | da |
| istoricul | 50.0% | -0.01274 [-0.01463; -0.01088] | -0.00858 [-0.01008; -0.00711] | da |
| matematicianul | 50.0% | -0.02594 [-0.02952; -0.02246] | -0.02594 [-0.02952; -0.02246] | da |
| value-hunter | 50.0% | -0.01266 [-0.01466; -0.01072] | -0.00787 [-0.00943; -0.00637] | da |
| underdog-lover | 50.0% | -0.01477 [-0.01677; -0.01281] | -0.01113 [-0.01287; -0.00944] | da |

Oricum nu s-ar aplica scăderile (FR-016) și nimic pentru Matematicianul (FR-010), chiar unde scrie „da”.

## Curba log loss pe grilă

### 2024/25

| w | ai-analyst | statisticianul | forma-zilei | istoricul | matematicianul | value-hunter | underdog-lover |
|---|---|---|---|---|---|---|---|
| 0.0% | 1.0077 | 1.0141 | 1.0081 | 1.0104 | 1.0156 | 1.0081 | 1.0161 |
| 5.0% | 1.0052 | 1.0113 | 1.0059 | 1.0083 | 1.0117 | 1.0054 | 1.0141 |
| 10.0% | 1.0028 | 1.0087 | 1.0038 | 1.0062 | 1.0084 | 1.0029 | 1.0118 |
| 15.0% | 1.0006 | 1.0061 | 1.0018 | 1.0042 | 1.0054 | 1.0006 | 1.0101 |
| 20.0% | 0.9985 | 1.0037 | 0.9999 | 1.0024 | 1.0027 | 0.9985 | 1.0080 |
| 25.0% | 0.9966 | 1.0014 | 0.9981 | 1.0006 | 1.0002 | 0.9966 | 1.0060 |
| 30.0% | 0.9948 | 0.9993 | 0.9964 | 0.9989 | 0.9979 | 0.9947 | 1.0044 |
| 35.0% | 0.9932 | 0.9972 | 0.9948 | 0.9973 | 0.9958 | 0.9931 | 1.0026 |
| 40.0% | 0.9917 | 0.9953 | 0.9933 | 0.9958 | 0.9939 | 0.9915 | 1.0011 |
| 45.0% | 0.9902 | 0.9935 | 0.9920 | 0.9943 | 0.9921 | 0.9901 | 0.9992 |
| 50.0% | 0.9889 | 0.9918 | 0.9907 | 0.9930 | 0.9904 | 0.9888 | 0.9976 |

### 2025/26

| w | ai-analyst | statisticianul | forma-zilei | istoricul | matematicianul | value-hunter | underdog-lover |
|---|---|---|---|---|---|---|---|
| 0.0% | 1.0265 | 1.0309 | 1.0261 | 1.0276 | 1.0368 | 1.0267 | 1.0338 |
| 5.0% | 1.0239 | 1.0282 | 1.0239 | 1.0256 | 1.0330 | 1.0240 | 1.0315 |
| 10.0% | 1.0215 | 1.0256 | 1.0218 | 1.0236 | 1.0297 | 1.0215 | 1.0292 |
| 15.0% | 1.0192 | 1.0232 | 1.0198 | 1.0217 | 1.0266 | 1.0192 | 1.0268 |
| 20.0% | 1.0171 | 1.0208 | 1.0179 | 1.0200 | 1.0238 | 1.0170 | 1.0248 |
| 25.0% | 1.0152 | 1.0186 | 1.0161 | 1.0183 | 1.0212 | 1.0151 | 1.0231 |
| 30.0% | 1.0134 | 1.0166 | 1.0144 | 1.0167 | 1.0188 | 1.0133 | 1.0214 |
| 35.0% | 1.0118 | 1.0146 | 1.0129 | 1.0152 | 1.0166 | 1.0116 | 1.0195 |
| 40.0% | 1.0103 | 1.0128 | 1.0114 | 1.0138 | 1.0145 | 1.0101 | 1.0178 |
| 45.0% | 1.0089 | 1.0111 | 1.0101 | 1.0125 | 1.0126 | 1.0087 | 1.0164 |
| 50.0% | 1.0076 | 1.0095 | 1.0088 | 1.0112 | 1.0108 | 1.0074 | 1.0146 |

## Top-5 (PL, PD, SA, BL1, FL1), 2025/26

| personalitate | n | L(live) | L(aplicat) | diferență |
|---|---|---|---|---|
| ai-analyst | 1636 | 1.0068 | 0.9929 | -0.01394 [-0.01743; -0.01048] |
| statisticianul | 1636 | 1.0110 | 0.9944 | -0.01656 [-0.02036; -0.01282] |
| forma-zilei | 1636 | 1.0085 | 0.9937 | -0.01485 [-0.01876; -0.01094] |
| istoricul | 1636 | 1.0090 | 0.9939 | -0.01512 [-0.01876; -0.01154] |
| matematicianul | 1636 | 1.0247 | 0.9954 | -0.02922 [-0.03709; -0.02203] |
| value-hunter | 1636 | 1.0071 | 0.9930 | -0.01413 [-0.01763; -0.01066] |
| underdog-lover | 1636 | 1.0171 | 1.0012 | -0.01592 [-0.01974; -0.01215] |

## Efectul asupra selecției 1X2 pe 2025/26 (informativ, nu criteriu)

| personalitate | pick-uri live | rată live | ROI flat live | pick-uri aplicat | rată aplicat | ROI flat aplicat |
|---|---|---|---|---|---|---|
| ai-analyst | 407 | 44.5% [39.7; 49.3] | -17.7 [-26.9; -8.6]% | 147 | 46.3% [38.4; 54.3] | -17.4 [-32.1; -3.1]% |
| statisticianul | 54 | 50.0% [37.1; 62.9] | -11.9 [-35.1; 11.4]% | 15 | 60.0% [35.7; 80.2] | 1.2 [-43.3; 42.9]% |
| forma-zilei | 778 | 45.4% [41.9; 48.9] | -14.4 [-21.2; -7.5]% | 684 | 51.0% [47.3; 54.8] | -11.7 [-18.3; -5.1]% |
| istoricul | 302 | 44.0% [38.6; 49.7] | -18.7 [-29.4; -8.0]% | 168 | 48.8% [41.4; 56.3] | -15.6 [-28.8; -2.3]% |
| matematicianul | 1421 | 47.4% [44.8; 50.0] | -11.1 [-16.0; -6.0]% | 1421 | 47.4% [44.8; 50.0] | -11.1 [-16.0; -6.0]% |
| value-hunter | 2951 | 24.6% [23.0; 26.2] | -13.1 [-19.1; -6.9]% | 960 | 24.2% [21.6; 27.0] | -13.5 [-24.1; -2.7]% |
| underdog-lover | 3423 | 17.8% [16.5; 19.1] | -15.2 [-21.7; -8.5]% | 3433 | 18.6% [17.3; 19.9] | -12.9 [-19.6; -6.2]% |

## Pick-uri identice între personalități (aceeași selecție / meciuri unde ambele aleg)

| pereche | la live | la aplicat |
|---|---|---|
| ai-analyst – statisticianul | 54/54 | 15/15 |
| ai-analyst – forma-zilei | 390/390 | 137/137 |
| ai-analyst – istoricul | 226/226 | 71/71 |
| ai-analyst – matematicianul | 407/407 | 147/147 |
| ai-analyst – value-hunter | 266/266 | 45/45 |
| ai-analyst – underdog-lover | 0/13 | 0/0 |
| statisticianul – forma-zilei | 54/54 | 13/13 |
| statisticianul – istoricul | 54/54 | 14/14 |
| statisticianul – matematicianul | 54/54 | 15/15 |
| statisticianul – value-hunter | 53/53 | 12/12 |
| statisticianul – underdog-lover | 0/0 | 0/0 |
| forma-zilei – istoricul | 268/268 | 121/121 |
| forma-zilei – matematicianul | 720/720 | 575/575 |
| forma-zilei – value-hunter | 392/392 | 75/75 |
| forma-zilei – underdog-lover | 0/107 | 0/132 |
| istoricul – matematicianul | 293/293 | 147/147 |
| istoricul – value-hunter | 190/190 | 33/34 |
| istoricul – underdog-lover | 0/14 | 0/16 |
| matematicianul – value-hunter | 582/586 | 266/266 |
| matematicianul – underdog-lover | 1/364 | 32/273 |
| value-hunter – underdog-lover | 1533/1626 | 570/576 |
