# Ponderea sursei ancorate, măsurată pe predicțiile live (spec 010)

## Ce e proxy și ce limite are

Prețul de-vigat (Shin) ține locul medianei ancorate din laborator: **e un proxy**. Predicții live cu `lab` nu intră în măsurare, deci sursa însăși nu se poate măsura. Un singur sezon; personalitățile împart aceleași meciuri, deci cele 7 teste nu sunt independente și nu se corectează pentru multiplicitate. Modelele PredictCamp s-au schimbat în noiembrie (`goal_model`). Prețul e cel văzut de bot la calcul, nu cel de închidere. Randamentul e simulat, în unități; nimic de aici nu arată că botul sau laboratorul bate piața.

## Date

Alegere: 2026-09-20…2026-11-30. Confirmare: 2026-12-01…2026-12-30. Rânduri citite: 36996. Meciuri intrate: 2629. Reeșantionări: 10000.

| excludere | număr |
|---|---|
| linii care nu se pot citi | 0 |
| rânduri fără slug sau cu bot necunoscut | 0 |
| rânduri cu sursa lab deja în amestec (FR-003) | 0 |
| rânduri fără șanse 1X2 | 0 |
| rânduri fără cotă de la PredictCamp sau fără ora ei | 4789 |
| rânduri fără start sau fără ora calculului | 0 |
| rânduri calculate după start | 0 |
| rânduri cu cota luată după start | 0 |
| rânduri cu cota luată după calcul | 0 |
| rânduri cu marjă peste 20% | 56 |
| rânduri unde prețul recalculat diferă de cel salvat | 0 |
| rânduri fără probabilități | 0 |
| rânduri calculate după startul din rezultate | 0 |
| rânduri cu cota luată după startul din rezultate | 0 |
| rânduri cu cota după calcul (față de startul din rezultate) | 0 |
| meciuri fără rezultat în API | 86 |
| meciuri în afara perioadei | 14 |
| meciuri mutate în altă perioadă | 0 |
| meciuri din competiții cu prelungiri sau penalty (FR-005) | 122 |
| meciuri neterminate sau fără scor | 3 |
| meciuri fără toate cele 7 personalități | 0 |
| meciuri cu preț diferit între personalități | 0 |
| meciuri dublate | 0 |

| perioadă | toate meciurile | ligi acoperite (principal) | goal_model (toate) | goal_model (principal) | log loss preț (principal) | log loss preț (toate) |
|---|---|---|---|---|---|---|
| alegere | 1813 | 1362 | 545 | 376 | 0.9450 | 0.9452 |
| confirmare | 816 | 614 | 794 | 599 | 0.9698 | 0.9705 |

Competiții scoase pentru prelungiri sau penalty:

| cod | ligă | meciuri cu prelungiri | meciuri scoase |
|---|---|---|---|
| 45 | Liga MX | 1 | 54 |
| 105 | Scottish Cup | 4 | 0 |
| 152 | FA Cup | 11 | 18 |
| 167 | DFB-Pokal | 1 | 8 |
| 198 | KNVB Beker | 5 | 4 |
| 212 | Taça de Portugal | 6 | 2 |
| 334 | Copa del Rey | 12 | 25 |
| 347 | Türkiye Kupası | 10 | 11 |
| fs27 | Primera División | 4 | 0 |

Fișierele de predicții (103) au aceeași sumă de control înainte și după: `d7197c89459229938046e95f9b60f0baa1c944b18c897490f5f2e337ab3d268f` (SC-002).

## Ponderea și decizia

Diferența = L(aplicat) − L(live) pe confirmare, negativ = mai bine; interval bootstrap 95%. Minim 300 meciuri de confirmare și 200 meciuri goal_model în alegere.

| personalitate | live | w* | w_a | w* goal_model | aplicat | n | L(0) | L(live) | L(aplicat) | L(preț) | pe meci | pe ligă×săptămână | toate meciurile | producție | RPS | decizie | motiv |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ai-analyst | 15.0% | 95.0% | 40.0% | 95.0% | 40.0% | 614 | 0.9771 | 0.9747 | 0.9716 | 0.9698 | -0.00306 [-0.00593; -0.00025] | -0.00306 [-0.00599; 0.00015] | meci -0.00454 [-0.00724; -0.00183]; grup -0.00454 [-0.00707; -0.00187] | meci -0.00311 [-0.00600; -0.00029]; grup -0.00311 [-0.00608; 0.00014] | -0.00101 [-0.00195; -0.00010] | rămâne | pe populația principală, pe ligă × săptămână, intervalul nu e întreg sub 0 |
| statisticianul | 13.0% | 95.0% | 50.0% | 90.0% | 50.0% | 614 | 0.9751 | 0.9732 | 0.9697 | 0.9698 | -0.00350 [-0.00783; 0.00073] | -0.00350 [-0.00800; 0.00135] | meci -0.00566 [-0.00969; -0.00155]; grup -0.00566 [-0.00951; -0.00160] | meci -0.00397 [-0.00823; 0.00024]; grup -0.00397 [-0.00851; 0.00099] | -0.00120 [-0.00258; 0.00016] | rămâne | pe populația principală, pe meci, intervalul nu e întreg sub 0 |
| forma-zilei | 9.1% | 80.0% | 30.0% | 90.0% | 30.0% | 614 | 0.9771 | 0.9753 | 0.9720 | 0.9698 | -0.00329 [-0.00607; -0.00058] | -0.00329 [-0.00598; -0.00036] | meci -0.00494 [-0.00760; -0.00234]; grup -0.00494 [-0.00734; -0.00238] | meci -0.00338 [-0.00591; -0.00089]; grup -0.00338 [-0.00591; -0.00055] | -0.00116 [-0.00203; -0.00031] | schimbă | toate intervalele (principal, toate meciurile, producție; pe meci și pe grupuri) sunt întregi sub 0 |
| istoricul | 9.1% | 95.0% | 50.0% | 100.0% | 50.0% | 614 | 0.9828 | 0.9805 | 0.9729 | 0.9698 | -0.00759 [-0.01285; -0.00237] | -0.00759 [-0.01321; -0.00204] | meci -0.00896 [-0.01378; -0.00407]; grup -0.00896 [-0.01370; -0.00422] | meci -0.00367 [-0.00769; 0.00028]; grup -0.00367 [-0.00805; 0.00105] | -0.00245 [-0.00406; -0.00084] | rămâne | în varianta de producție intervalul nu e întreg sub 0 |
| matematicianul | 0.0% | 95.0% | 50.0% | 85.0% | 50.0% | 614 | 0.9788 | 0.9788 | 0.9703 | 0.9698 | -0.00847 [-0.01552; -0.00150] | -0.00847 [-0.01591; -0.00059] | meci -0.01193 [-0.01838; -0.00542]; grup -0.01193 [-0.01835; -0.00537] | meci -0.00856 [-0.01565; -0.00160]; grup -0.00856 [-0.01608; -0.00066] | -0.00267 [-0.00493; -0.00046] | rămâne | exclus din regulă: rămâne Dixon-Coles pur (FR-016) |
| value-hunter | 15.8% | 95.0% | 40.0% | 95.0% | 40.0% | 614 | 0.9759 | 0.9737 | 0.9712 | 0.9698 | -0.00251 [-0.00511; 0.00003] | -0.00251 [-0.00518; 0.00043] | meci -0.00385 [-0.00631; -0.00138]; grup -0.00385 [-0.00617; -0.00142] | meci -0.00259 [-0.00523; -0.00000]; grup -0.00259 [-0.00530; 0.00039] | -0.00083 [-0.00168; -0.00001] | rămâne | pe populația principală, pe meci, intervalul nu e întreg sub 0 |
| underdog-lover | 9.1% | 100.0% | 70.0% | 100.0% | 70.0% | 614 | 0.9837 | 0.9813 | 0.9709 | 0.9698 | -0.01038 [-0.01805; -0.00251] | -0.01038 [-0.01843; -0.00175] | meci -0.01170 [-0.01871; -0.00463]; grup -0.01170 [-0.01845; -0.00451] | meci -0.00700 [-0.01344; -0.00060]; grup -0.00700 [-0.01391; 0.00053] | -0.00310 [-0.00556; -0.00064] | rămâne | în varianta de producție intervalul nu e întreg sub 0 |

## Ponderea brută `lab`

| personalitate | acum → nou |
|---|---|
| ai-analyst | 0.15 → neschimbat |
| statisticianul | 0.15 → neschimbat |
| forma-zilei | 0.10 → 0.43 |
| istoricul | 0.10 → neschimbat |
| matematicianul | 0.00 → neschimbat |
| value-hunter | 0.15 → neschimbat |
| underdog-lover | 0.10 → neschimbat |

## w* pe confirmare (nu decide)

| personalitate | w* | n | pe meci | pe ligă×săptămână |
|---|---|---|---|---|
| ai-analyst | 95.0% | 614 | -0.00503 [-0.01439; 0.00436] | -0.00503 [-0.01480; 0.00599] |
| statisticianul | 95.0% | 614 | -0.00364 [-0.01341; 0.00609] | -0.00364 [-0.01392; 0.00789] |
| forma-zilei | 80.0% | 614 | -0.00625 [-0.01552; 0.00300] | -0.00625 [-0.01552; 0.00398] |
| istoricul | 95.0% | 614 | -0.01066 [-0.02174; 0.00055] | -0.01066 [-0.02268; 0.00131] |
| matematicianul | 95.0% | 614 | -0.00932 [-0.02269; 0.00408] | -0.00932 [-0.02366; 0.00625] |
| value-hunter | 95.0% | 614 | -0.00407 [-0.01272; 0.00475] | -0.00407 [-0.01320; 0.00632] |
| underdog-lover | 100.0% | 614 | -0.01150 [-0.02337; 0.00093] | -0.01150 [-0.02401; 0.00240] |

## Ponderi alese altfel (informativ)

| personalitate | producție: n | producție: ieșite | producție: w* | producție: w_a | toate ligile: n | toate ligile: w* | toate ligile: w_a | goal_model: n | goal_model: w* |
|---|---|---|---|---|---|---|---|---|---|
| ai-analyst | 1362 | 0 | 95.0% | 40.0% | 1813 | 90.0% | 45.0% | 376 | 95.0% |
| statisticianul | 1362 | 0 | 95.0% | 40.0% | 1813 | 90.0% | 45.0% | 376 | 90.0% |
| forma-zilei | 1362 | 0 | 90.0% | 45.0% | 1813 | 80.0% | 30.0% | 376 | 90.0% |
| istoricul | 1362 | 0 | 100.0% | 40.0% | 1813 | 90.0% | 45.0% | 376 | 100.0% |
| matematicianul | 1362 | 0 | 95.0% | 50.0% | 1813 | 90.0% | 55.0% | 376 | 85.0% |
| value-hunter | 1362 | 0 | 95.0% | 40.0% | 1813 | 90.0% | 40.0% | 376 | 95.0% |
| underdog-lover | 1358 | 4 | 100.0% | 85.0% | 1813 | 100.0% | 65.0% | 376 | 100.0% |

## Curba log loss pe alegere

| w | ai-analyst | statisticianul | forma-zilei | istoricul | matematicianul | value-hunter | underdog-lover |
|---|---|---|---|---|---|---|---|
| 0.0% | 0.9592 | 0.9613 | 0.9566 | 0.9633 | 0.9665 | 0.9581 | 0.9704 |
| 5.0% | 0.9578 | 0.9597 | 0.9551 | 0.9616 | 0.9644 | 0.9568 | 0.9682 |
| 10.0% | 0.9565 | 0.9583 | 0.9538 | 0.9599 | 0.9624 | 0.9556 | 0.9662 |
| 15.0% | 0.9552 | 0.9568 | 0.9525 | 0.9583 | 0.9605 | 0.9544 | 0.9642 |
| 20.0% | 0.9540 | 0.9555 | 0.9514 | 0.9568 | 0.9587 | 0.9534 | 0.9623 |
| 25.0% | 0.9529 | 0.9543 | 0.9503 | 0.9554 | 0.9570 | 0.9523 | 0.9605 |
| 30.0% | 0.9519 | 0.9531 | 0.9493 | 0.9541 | 0.9554 | 0.9514 | 0.9588 |
| 35.0% | 0.9509 | 0.9520 | 0.9484 | 0.9528 | 0.9540 | 0.9505 | 0.9572 |
| 40.0% | 0.9500 | 0.9509 | 0.9476 | 0.9517 | 0.9526 | 0.9496 | 0.9557 |
| 45.0% | 0.9491 | 0.9500 | 0.9469 | 0.9506 | 0.9514 | 0.9488 | 0.9542 |
| 50.0% | 0.9484 | 0.9491 | 0.9463 | 0.9496 | 0.9502 | 0.9481 | 0.9529 |
| 55.0% | 0.9477 | 0.9483 | 0.9457 | 0.9487 | 0.9492 | 0.9475 | 0.9516 |
| 60.0% | 0.9471 | 0.9476 | 0.9453 | 0.9479 | 0.9483 | 0.9469 | 0.9505 |
| 65.0% | 0.9465 | 0.9470 | 0.9449 | 0.9472 | 0.9474 | 0.9464 | 0.9494 |
| 70.0% | 0.9461 | 0.9464 | 0.9446 | 0.9466 | 0.9467 | 0.9460 | 0.9484 |
| 75.0% | 0.9457 | 0.9460 | 0.9444 | 0.9461 | 0.9461 | 0.9456 | 0.9476 |
| 80.0% | 0.9454 | 0.9456 | 0.9443 | 0.9456 | 0.9457 | 0.9453 | 0.9468 |
| 85.0% | 0.9451 | 0.9453 | 0.9443 | 0.9453 | 0.9453 | 0.9451 | 0.9462 |
| 90.0% | 0.9450 | 0.9451 | 0.9445 | 0.9451 | 0.9451 | 0.9450 | 0.9457 |
| 95.0% | 0.9449 | 0.9450 | 0.9447 | 0.9450 | 0.9450 | 0.9449 | 0.9453 |
| 100.0% | 0.9450 | 0.9450 | 0.9450 | 0.9450 | 0.9450 | 0.9450 | 0.9450 |

## Calibrare pe confirmare (șansa favoritului − rata lui, pp)

| personalitate | la 0 | la live | la aplicat | la 1 |
|---|---|---|---|---|
| ai-analyst | -0.3 | 0.2 | -0.5 | 1.2 |
| statisticianul | -1.2 | -1.2 | -0.8 | 1.2 |
| forma-zilei | 1.0 | 1.0 | 0.8 | 1.2 |
| istoricul | 0.2 | 0.3 | -0.2 | 1.2 |
| matematicianul | -0.6 | -0.6 | -0.5 | 1.2 |
| value-hunter | -0.2 | -0.4 | -0.6 | 1.2 |
| underdog-lover | -2.7 | -2.9 | -0.3 | 1.2 |

## Alegeri pe confirmare, toate meciurile (informativ, nu criteriu)

Miză fixă de o unitate; randamentul e simulat, în unități, doar pe pick-urile cu cotă.

| personalitate | la | meciuri | pariuri | 1X2 | cu valoare | la fel ca live | rată (toate) | cu cotă: n | unități | randament % [interval] |
|---|---|---|---|---|---|---|---|---|---|---|
| ai-analyst | 0 | 816 | 798 | 86 | 86 | 781 | 59.5% | 86 | 1.65 | 1.9 [-17.0; 20.8] |
| ai-analyst | live | 816 | 795 | 69 | 69 | 795 | 59.7% | 69 | 3.55 | 5.1 [-15.7; 25.8] |
| ai-analyst | aplicat | 816 | 792 | 39 | 39 | 765 | 60.0% | 39 | 4.11 | 10.5 [-15.4; 35.6] |
| statisticianul | 0 | 816 | 460 | 42 | 42 | 451 | 64.3% | 42 | -0.92 | -2.2 [-27.5; 22.6] |
| statisticianul | live | 816 | 455 | 33 | 33 | 455 | 64.0% | 33 | -2.39 | -7.2 [-34.5; 19.9] |
| statisticianul | aplicat | 816 | 446 | 7 | 7 | 429 | 64.6% | 7 | -0.99 | -14.1 [-76.4; 36.3] |
| forma-zilei | 0 | 816 | 816 | 183 | 183 | 807 | 59.7% | 183 | 2.56 | 1.4 [-11.5; 14.0] |
| forma-zilei | live | 816 | 816 | 182 | 182 | 816 | 59.9% | 182 | 2.46 | 1.4 [-11.4; 13.9] |
| forma-zilei | aplicat | 816 | 816 | 175 | 175 | 787 | 60.8% | 175 | 7.17 | 4.1 [-8.5; 16.2] |
| istoricul | 0 | 816 | 628 | 79 | 79 | 620 | 62.3% | 79 | -0.70 | -0.9 [-20.4; 18.3] |
| istoricul | live | 816 | 626 | 73 | 73 | 626 | 62.3% | 73 | 3.20 | 4.4 [-15.2; 23.3] |
| istoricul | aplicat | 816 | 621 | 53 | 53 | 598 | 62.6% | 53 | 0.91 | 1.7 [-19.7; 22.5] |
| matematicianul | 0 | 816 | 816 | 143 | 143 | 816 | 58.0% | 143 | 4.89 | 3.4 [-12.2; 18.8] |
| matematicianul | live | 816 | 816 | 143 | 143 | 816 | 58.0% | 143 | 4.89 | 3.4 [-12.2; 18.8] |
| matematicianul | aplicat | 816 | 816 | 62 | 62 | 735 | 59.6% | 62 | 1.03 | 1.7 [-20.8; 24.0] |
| value-hunter | 0 | 816 | 259 | 259 | 259 | 201 | 35.1% | 259 | 2.90 | 1.1 [-18.7; 23.8] |
| value-hunter | live | 816 | 201 | 201 | 201 | 201 | 35.3% | 201 | 11.27 | 5.6 [-18.5; 32.7] |
| value-hunter | aplicat | 816 | 96 | 96 | 96 | 96 | 32.3% | 96 | -12.84 | -13.4 [-39.8; 15.2] |
| underdog-lover | 0 | 816 | 816 | 360 | 360 | 791 | 37.0% | 360 | -112.87 | -31.4 [-51.6; -9.2] |
| underdog-lover | live | 816 | 816 | 359 | 359 | 816 | 37.5% | 359 | -114.94 | -32.0 [-52.4; -8.5] |
| underdog-lover | aplicat | 816 | 816 | 253 | 253 | 632 | 44.0% | 253 | -57.30 | -22.6 [-45.9; 3.2] |

## Alegeri pe toată perioada, toate meciurile (informativ, nu criteriu)

În perioada de alegere regulile de selecție erau altele decât în codul de azi (pick-urile salvate coincid doar în 10–100%): tabelul pe toată perioada arată regulile de azi reluate, nu ce a publicat botul. Doar tabelul din decembrie corespunde pick-urilor salvate.

| personalitate | la | meciuri | pariuri | 1X2 | cu valoare | la fel ca live | rată (toate) | cu cotă: n | unități | randament % [interval] |
|---|---|---|---|---|---|---|---|---|---|---|
| ai-analyst | 0 | 2629 | 2575 | 260 | 260 | 2524 | 58.0% | 260 | 8.43 | 3.2 [-7.4; 13.8] |
| ai-analyst | live | 2629 | 2571 | 209 | 209 | 2571 | 58.3% | 209 | 16.68 | 8.0 [-3.9; 19.5] |
| ai-analyst | aplicat | 2629 | 2566 | 127 | 127 | 2489 | 58.1% | 127 | 14.30 | 11.3 [-2.7; 25.4] |
| statisticianul | 0 | 2629 | 1273 | 125 | 125 | 1246 | 63.9% | 125 | 8.92 | 7.1 [-7.1; 21.1] |
| statisticianul | live | 2629 | 1257 | 98 | 98 | 1257 | 63.7% | 98 | 5.21 | 5.3 [-10.3; 20.7] |
| statisticianul | aplicat | 2629 | 1230 | 22 | 22 | 1181 | 63.6% | 22 | 3.15 | 14.3 [-17.4; 42.9] |
| forma-zilei | 0 | 2629 | 2629 | 572 | 572 | 2598 | 58.7% | 572 | 33.55 | 5.9 [-1.5; 13.0] |
| forma-zilei | live | 2629 | 2629 | 557 | 557 | 2629 | 58.7% | 557 | 31.99 | 5.7 [-1.4; 13.0] |
| forma-zilei | aplicat | 2629 | 2629 | 528 | 528 | 2552 | 58.8% | 528 | 23.42 | 4.4 [-2.6; 11.7] |
| istoricul | 0 | 2629 | 2012 | 241 | 241 | 1992 | 60.8% | 241 | 12.42 | 5.2 [-5.8; 15.9] |
| istoricul | live | 2629 | 2005 | 225 | 225 | 2005 | 60.6% | 225 | 14.52 | 6.5 [-4.9; 17.4] |
| istoricul | aplicat | 2629 | 1991 | 149 | 149 | 1916 | 60.6% | 149 | 11.19 | 7.5 [-5.0; 20.4] |
| matematicianul | 0 | 2629 | 2629 | 444 | 444 | 2629 | 57.7% | 444 | 23.96 | 5.4 [-3.3; 14.2] |
| matematicianul | live | 2629 | 2629 | 444 | 444 | 2629 | 57.7% | 444 | 23.96 | 5.4 [-3.3; 14.2] |
| matematicianul | aplicat | 2629 | 2629 | 200 | 200 | 2385 | 57.7% | 200 | 7.57 | 3.8 [-8.8; 16.1] |
| value-hunter | 0 | 2629 | 1005 | 1005 | 1005 | 784 | 31.8% | 1005 | -4.15 | -0.4 [-11.4; 11.0] |
| value-hunter | live | 2629 | 784 | 784 | 784 | 784 | 32.0% | 784 | -4.42 | -0.6 [-13.0; 12.5] |
| value-hunter | aplicat | 2629 | 387 | 387 | 387 | 387 | 29.7% | 387 | -23.73 | -6.1 [-23.6; 11.8] |
| underdog-lover | 0 | 2625 | 2625 | 1252 | 1252 | 2538 | 36.5% | 1252 | -238.71 | -19.1 [-30.2; -7.5] |
| underdog-lover | live | 2625 | 2625 | 1250 | 1250 | 2625 | 36.8% | 1250 | -239.98 | -19.2 [-30.1; -7.4] |
| underdog-lover | aplicat | 2625 | 2625 | 950 | 950 | 2058 | 42.4% | 950 | -96.44 | -10.2 [-23.3; 3.7] |

## Controlul reluării (FR-019)

În perioada de alegere regulile de selecție erau altele decât în codul de azi (pick-urile salvate coincid doar în 10–100%): tabelul pe toată perioada arată regulile de azi reluate, nu ce a publicat botul. Doar tabelul din decembrie corespunde pick-urilor salvate.

| personalitate | confirmare | stare confirmare | alegere | stare alegere |
|---|---|---|---|---|
| ai-analyst | 613/614 (99.8%) | în regulă | 137/1362 (10.1%) | nesigur |
| statisticianul | 614/614 (100.0%) | în regulă | 795/1362 (58.4%) | nesigur |
| forma-zilei | 613/614 (99.8%) | în regulă | 273/1362 (20.0%) | nesigur |
| istoricul | 614/614 (100.0%) | în regulă | 430/1362 (31.6%) | nesigur |
| matematicianul | 614/614 (100.0%) | în regulă | 190/1362 (14.0%) | nesigur |
| value-hunter | 614/614 (100.0%) | în regulă | 1361/1362 (99.9%) | în regulă |
| underdog-lover | 612/614 (99.7%) | în regulă | 681/1358 (50.1%) | nesigur |

Unde starea unei perioade e „nesigur” (sub 95% potrivire), alegerile reluate din acea perioadă nu sunt cele publicate.

## Ligi

| cod | ligă | acoperită | alegere | confirmare |
|---|---|---|---|---|
| 77 | Championship | da | 105 | 72 |
| 350 | UEFA Nations League | nu | 122 | 0 |
| PL | Premier League | da | 62 | 59 |
| 446 | Conference League | da | 66 | 36 |
| SA | Serie A | da | 70 | 29 |
| 245 | Europa League | da | 72 | 18 |
| PD | LaLiga | da | 59 | 31 |
| CL | Champions League | da | 71 | 18 |
| 24 | Brasileirão Série A | da | 77 | 10 |
| 6 | Super Lig | da | 60 | 27 |
| BL1 | Bundesliga | da | 58 | 27 |
| 76 | MLS | da | 73 | 8 |
| 220 | Liga II | da | 58 | 22 |
| 60 | Ekstraklasa | da | 56 | 19 |
| 196 | Eredivisie | da | 51 | 23 |
| 75 | Scottish Premiership | da | 35 | 34 |
| 61 | Liga I | da | 46 | 22 |
| 8 | Primeira Liga | da | 36 | 32 |
| FL1 | Ligue 1 | da | 50 | 14 |
| 68 | First Division A | da | 38 | 25 |
| 9 | Super League Greece | da | 40 | 22 |
| 72 | 1st League | da | 46 | 15 |
| 19 | NB I | da | 38 | 18 |
| 13 | Eliteserien | nu | 37 | 17 |
| 73 | Ligat HaAl | nu | 20 | 32 |
| 44 | Cypriot First Division | nu | 26 | 23 |
| 64 | Ukrainian Premier League | nu | 35 | 14 |
| 14 | Allsvenskan | nu | 46 | 2 |
| 15 | Super League | da | 29 | 16 |
| 40 | Superliga | da | 38 | 6 |
| 43 | Austrian Bundesliga | da | 28 | 11 |
| 62 | Serbian SuperLiga | nu | 31 | 7 |
| 71 | First Professional League | nu | 29 | 8 |
| 17 | HNL | nu | 23 | 14 |
| 63 | Slovak Super League | nu | 25 | 12 |
| 22 | Slovenian PrvaLiga | nu | 22 | 6 |
| 31 | Azerbaijan Premier League | nu | 15 | 11 |
| 171 | Greek Cup | nu | 8 | 12 |
| 162 | Coupe de France | nu | 0 | 13 |
| 112 | Cupa României | nu | 2 | 11 |
| 32 | Erovnuli Liga | nu | 6 | 3 |
| 99 | Beker van België | nu | 0 | 6 |
| 179 | Coppa Italia | nu | 0 | 5 |
| 329 | Copa Libertadores | nu | 4 | 0 |
| 150 | EFL Cup | nu | 0 | 4 |
| 320 | Scottish League Cup | nu | 0 | 1 |
| fs587 | Supercoppa Italiana | nu | 0 | 1 |
