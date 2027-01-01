# Acordul celor 7 boți față de preț (spec 011)

## Ce se măsoară

Dacă media boților (ipoteza M) sau câți dintre ei au aceeași direcție (ipoteza A) aduc informație peste prețul de-vigat (Shin). Parametrul se alege pe perioada de alegere și se verifică pe confirmare. „Oarbă” = boții refăcuți fără `lab`, `predictcamp` și `ml`, cu ponderile de azi; „salvată” = ce a publicat botul. Diferențele sunt L(p) − L(comparație), log loss; negativ = mai bine. Intervale bootstrap 95%.

## Limite

Un singur sezon; decembrie e o singură lună. Două ipoteze, oricare poate trece: eroarea pe familie nu e corectată. Varianta oarbă nu adaugă o sursă nouă: amestecă altfel λ și Elo ale PredictCamp. Contextul (formă, H2H) se reface din textul salvat. Modelele PredictCamp s-au schimbat în noiembrie. Prețul e cel văzut dimineața, nu închiderea. În varianta /bets motorul e AI Analyst salvat; calculul propriu, `market_lab` și consiliul nu se pot reface pe istoric. Nimic de aici nu arată că boții bat piața.

## Date și excluderi

Alegere: 2026-09-20…2026-11-30. Confirmare: 2026-12-01…2026-12-30. Rânduri citite: 37325. Reeșantionări: 10000.

| excludere | număr |
|---|---|
| linii care nu se pot citi | 0 |
| rânduri fără slug sau cu bot necunoscut | 0 |
| rânduri cu sursa lab deja în amestec (FR-003) | 234 |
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
| meciuri fără rezultat în API | 120 |
| meciuri în afara perioadei | 14 |
| meciuri mutate în altă perioadă | 0 |
| meciuri din competiții cu prelungiri sau penalty (FR-005) | 122 |
| meciuri neterminate sau fără scor | 3 |
| meciuri fără toate cele 7 personalități | 0 |
| meciuri cu preț diferit între personalități | 0 |
| meciuri dublate | 0 |
| meciuri fără 7 variante oarbe | 0 |

| perioadă | meciuri | ligi acoperite | goal_model | log loss preț |
|---|---|---|---|---|
| alegere | 1813 | 1362 | 545 | 0.94520 |
| confirmare | 816 | 614 | 794 | 0.97048 |

Fișierele de predicții (104) au aceeași sumă de control înainte și după: `b7a783b13b29c532120b2d947ba29e6e218ba91e4e96242eef6bd4d69701fa6b` (SC-003).

## Controlul reconstituirii (FR-020)

Toleranță: 0.2 pp fără predictcamp, 0.3 pp cu ansamblul rezolvat; maximum 5.0% abateri pe bot. Stare: **trece**. La botul din al cărui amestec se rezolvă ansamblul PredictCamp, coloana „amestec” e 0 prin construcție; testul real sunt ceilalți.

| bot | meciuri | abateri amestec | abateri ajustare | abateri total | parte |
|---|---|---|---|---|---|
| ai-analyst | 2629 | 0 | 0 | 0 | 0.0% |
| statisticianul | 2629 | 0 | 0 | 0 | 0.0% |
| forma-zilei | 2629 | 0 | 0 | 0 | 0.0% |
| istoricul | 2629 | 0 | 0 | 0 | 0.0% |
| matematicianul | 2629 | 0 | 0 | 0 | 0.0% |
| value-hunter | 2629 | 0 | 0 | 0 | 0.0% |
| underdog-lover | 2629 | 0 | 4 | 4 | 0.2% |

## Parametrii aleși (FR-017)

| ipoteză | variantă | meciuri de alegere | parametru | L(p) − L(preț) pe alegere |
|---|---|---|---|---|
| M (media) | oarbă | 1813 | 0.10 | -0.00024 |
| M (media) | salvată | 1813 | 0.10 | -0.00021 |
| M (media) | control (γ) | 1813 | 1.15 | -0.00204 |
| A (acordul) | oarbă | 1813 | 0.25 | -0.00405 |
| A (acordul) | salvată | 1813 | 0.25 | -0.00405 |
| A (acordul) | control (β) | 1813 | 0.30 | -0.00498 |

## Intervalele care decid (confirmare)

Minime: 300 meciuri de confirmare (sunt 816), 200 meciuri în varianta /bets.

| ipoteză | condiție | n | pe meci | pe ligă×săptămână | stare |
|---|---|---|---|---|---|
| M (media) | (a) oarbă 1X2 − preț | 816 | -0.00003 [-0.00144; 0.00131] | -0.00003 [-0.00156; 0.00133] | nu trece |
| M (media) | (b) salvată 1X2 − preț | 816 | -0.00005 [-0.00135; 0.00117] | -0.00005 [-0.00144; 0.00118] | nu trece |
| M (media) | (c) /bets, boți orbi − preț | 255 | -0.00003 [-0.00037; 0.00034] | -0.00003 [-0.00036; 0.00032] | nu trece |
| M (media) | (d) oarbă − control | 816 | -0.00435 [-0.01028; 0.00135] | -0.00435 [-0.01008; 0.00134] | nu trece |
| A (acordul) | (a) oarbă 1X2 − preț | 816 | 0.00447 [-0.00131; 0.01026] | 0.00447 [-0.00166; 0.01049] | nu trece |
| A (acordul) | (b) salvată 1X2 − preț | 816 | 0.00482 [-0.00091; 0.01048] | 0.00482 [-0.00111; 0.01063] | nu trece |
| A (acordul) | (c) /bets, boți orbi − preț | 255 | 0.00092 [-0.00063; 0.00267] | 0.00092 [-0.00060; 0.00260] | nu trece |
| A (acordul) | (d) oarbă − control | 816 | -0.00316 [-0.00840; 0.00207] | -0.00316 [-0.00820; 0.00182] | nu trece |

| condiție | M (media) | A (acordul) |
|---|---|---|
| parametrul ales e 0 sau lipsește | în regulă | în regulă |
| varianta oarbă 1X2 nu e întreagă sub 0 | da | da |
| varianta salvată nu e întreagă sub 0 | da | da |
| varianta /bets nu e întreagă sub 0 | da | da |
| nu bate controlul fără boți | da | da |
| sub 300 meciuri de confirmare | în regulă | în regulă |
| sub 200 meciuri în varianta /bets | în regulă | în regulă |
| controlul reconstituirii nu trece | în regulă | în regulă |

În ultimul tabel, „da” = problema din rând există.

## Decizia (FR-024, FR-025)

**Nicio pondere.** Motiv: rămâne informativ — M: varianta oarbă 1X2 nu e întreagă sub 0, varianta salvată nu e întreagă sub 0, varianta /bets nu e întreagă sub 0, nu bate controlul fără boți; A: varianta oarbă 1X2 nu e întreagă sub 0, varianta salvată nu e întreagă sub 0, varianta /bets nu e întreagă sub 0, nu bate controlul fără boți.

## Calibrare pe clase de acord (FR-021)

### alegere, varianta oarbă

| acord din 7 | n | declarat | preț | rată reală [Wilson] | rată − declarat: meci | grup | rată − preț: meci | grup |
|---|---|---|---|---|---|---|---|---|
| ≤4 | 66 | 37.4% | 38.9% | 34.8% [24.5%; 46.9%] | -0.02528 [-0.13294; 0.09520] | -0.02528 [-0.12875; 0.08707] | -0.04065 [-0.14969; 0.07402] | -0.04065 [-0.14301; 0.06959] |
| 5 | 127 | 37.9% | 39.3% | 40.2% [32.0%; 48.9%] | 0.02220 [-0.06336; 0.10869] | 0.02220 [-0.05487; 0.10339] | 0.00835 [-0.07482; 0.09306] | 0.00835 [-0.06540; 0.08746] |
| 6 | 153 | 39.7% | 40.2% | 45.8% [38.1%; 53.7%] | 0.06095 [-0.01727; 0.13898] | 0.06095 [-0.01486; 0.13903] | 0.05518 [-0.02241; 0.13318] | 0.05518 [-0.01865; 0.13174] |
| 7 | 1467 | 53.9% | 55.1% | 59.9% [57.3%; 62.3%] | 0.05908 [0.03473; 0.08344] | 0.05908 [0.03303; 0.08525] | 0.04790 [0.02372; 0.07239] | 0.04790 [0.02200; 0.07407] |

### alegere, varianta salvată

| acord din 7 | n | declarat | preț | rată reală [Wilson] | rată − declarat: meci | grup | rată − preț: meci | grup |
|---|---|---|---|---|---|---|---|---|
| ≤4 | 65 | 37.2% | 37.3% | 30.8% [20.9%; 42.8%] | -0.06400 [-0.17204; 0.05771] | -0.06400 [-0.16350; 0.03957] | -0.06578 [-0.17136; 0.04952] | -0.06578 [-0.16259; 0.03683] |
| 5 | 122 | 37.9% | 38.4% | 34.4% [26.6%; 43.2%] | -0.03435 [-0.11698; 0.05444] | -0.03435 [-0.11381; 0.04880] | -0.03983 [-0.12347; 0.04666] | -0.03983 [-0.11628; 0.04121] |
| 6 | 161 | 39.8% | 40.5% | 47.2% [39.6%; 54.9%] | 0.07383 [-0.00405; 0.15123] | 0.07383 [-0.00780; 0.15581] | 0.06722 [-0.00896; 0.14289] | 0.06722 [-0.01264; 0.14641] |
| 7 | 1465 | 53.9% | 55.3% | 60.2% [57.7%; 62.7%] | 0.06283 [0.03806; 0.08727] | 0.06283 [0.03725; 0.08909] | 0.04855 [0.02390; 0.07327] | 0.04855 [0.02300; 0.07485] |

### confirmare, varianta oarbă

| acord din 7 | n | declarat | preț | rată reală [Wilson] | rată − declarat: meci | grup | rată − preț: meci | grup |
|---|---|---|---|---|---|---|---|---|
| ≤4 | 24 | 36.8% | 36.1% | 20.8% [9.2%; 40.5%] | -0.15949 [-0.32407; 0.00956] | -0.15949 [-0.32270; 0.00970] | -0.15269 [-0.29902; 0.00847] | -0.15269 [-0.29440; 0.00464] |
| 5 | 33 | 37.9% | 38.7% | 33.3% [19.8%; 50.4%] | -0.04521 [-0.19734; 0.13155] | -0.04521 [-0.19463; 0.11506] | -0.05337 [-0.20776; 0.11399] | -0.05337 [-0.20030; 0.10324] |
| 6 | 63 | 38.9% | 38.3% | 42.9% [31.4%; 55.1%] | 0.03934 [-0.08618; 0.16690] | 0.03934 [-0.06953; 0.14581] | 0.04553 [-0.08001; 0.17510] | 0.04553 [-0.06314; 0.15202] |
| 7 | 696 | 55.6% | 56.1% | 55.3% [51.6%; 59.0%] | -0.00244 [-0.03806; 0.03350] | -0.00244 [-0.03917; 0.03497] | -0.00807 [-0.04353; 0.02767] | -0.00807 [-0.04419; 0.02903] |

### confirmare, varianta salvată

| acord din 7 | n | declarat | preț | rată reală [Wilson] | rată − declarat: meci | grup | rată − preț: meci | grup |
|---|---|---|---|---|---|---|---|---|
| ≤4 | 19 | 36.7% | 40.4% | 31.6% [15.4%; 54.0%] | -0.05168 [-0.25856; 0.15831] | -0.05168 [-0.25561; 0.17999] | -0.08829 [-0.28883; 0.12484] | -0.08829 [-0.28472; 0.13018] |
| 5 | 45 | 37.7% | 39.0% | 40.0% [27.0%; 54.5%] | 0.02276 [-0.11274; 0.17647] | 0.02276 [-0.11079; 0.16574] | 0.00987 [-0.13117; 0.15836] | 0.00987 [-0.12141; 0.15056] |
| 6 | 59 | 39.2% | 38.7% | 42.4% [30.6%; 55.1%] | 0.03191 [-0.09027; 0.15470] | 0.03191 [-0.08353; 0.14984] | 0.03699 [-0.09048; 0.16564] | 0.03699 [-0.07934; 0.15249] |
| 7 | 693 | 55.6% | 56.4% | 55.1% [51.4%; 58.8%] | -0.00525 [-0.04073; 0.03057] | -0.00525 [-0.04273; 0.03281] | -0.01267 [-0.04789; 0.02300] | -0.01267 [-0.04931; 0.02529] |

## Calibrare pe pick-uri (FR-022, informativ)

### alegere (pick-uri fără șansă salvată: 0)

| boți pe aceeași selecție | n | încredere medie | rată reală [Wilson] |
|---|---|---|---|
| 1 | 904 | 37.1% | 31.0% [28.0%; 34.1%] |
| 2 | 475 | 33.1% | 25.7% [22.0%; 29.8%] |
| 3 | 56 | 60.4% | 57.1% [44.1%; 69.2%] |
| 4 | 51 | 60.3% | 60.8% [47.1%; 73.0%] |
| 5 | 38 | 61.1% | 60.5% [44.7%; 74.4%] |
| 6 | 55 | 68.1% | 67.3% [54.1%; 78.2%] |

### confirmare (pick-uri fără șansă salvată: 0)

| boți pe aceeași selecție | n | încredere medie | rată reală [Wilson] |
|---|---|---|---|
| 1 | 819 | 46.2% | 41.5% [38.2%; 44.9%] |
| 2 | 317 | 49.6% | 43.8% [38.5%; 49.4%] |
| 3 | 257 | 58.6% | 53.7% [47.6%; 59.7%] |
| 4 | 291 | 60.5% | 61.9% [56.2%; 67.2%] |
| 5 | 211 | 65.7% | 62.6% [55.9%; 68.8%] |
| 6 | 25 | 69.8% | 68.0% [48.4%; 82.8%] |

## Subseturi informative (FR-023, fără rol în decizie)

| ipoteză | variantă | goal_model: n | goal_model − preț | ligi cu laborator: n | ligi cu laborator − preț | RPS − preț | alegere − preț |
|---|---|---|---|---|---|---|---|
| M (media) | oarbă | 794 | -0.00001 [-0.00134; 0.00123] | 614 | -0.00037 [-0.00188; 0.00108] | 0.00004 [-0.00035; 0.00041] | -0.00024 |
| M (media) | salvată | 794 | -0.00004 [-0.00123; 0.00106] | 614 | -0.00034 [-0.00170; 0.00097] | 0.00003 [-0.00033; 0.00037] | -0.00021 |
| A (acordul) | oarbă | 794 | 0.00532 [-0.00056; 0.01127] | 614 | 0.00324 [-0.00336; 0.00986] | 0.00087 [-0.00093; 0.00266] | -0.00405 |
| A (acordul) | salvată | 794 | 0.00568 [-0.00010; 0.01162] | 614 | 0.00382 [-0.00275; 0.01032] | 0.00102 [-0.00076; 0.00277] | -0.00405 |

## Curbele log loss pe alegere

| parametru | M oarbă | M salvată | A oarbă | A salvată | control A |
|---|---|---|---|---|---|
| 0.00 | 0.94520 | 0.94520 | 0.94520 | 0.94520 | 0.94520 |
| 0.05 | 0.94502 | 0.94504 | 0.94383 | 0.94383 | 0.94356 |
| 0.10 | 0.94496 | 0.94499 | 0.94273 | 0.94274 | 0.94225 |
| 0.15 | 0.94501 | 0.94503 | 0.94192 | 0.94193 | 0.94126 |
| 0.20 | 0.94517 | 0.94517 | 0.94139 | 0.94140 | 0.94059 |
| 0.25 | 0.94543 | 0.94540 | 0.94115 | 0.94115 | 0.94024 |
| 0.30 | 0.94579 | 0.94571 | 0.94118 | 0.94118 | 0.94022 |
| 0.35 | 0.94625 | 0.94610 | 0.94150 | 0.94148 | 0.94052 |
| 0.40 | 0.94680 | 0.94657 | 0.94210 | 0.94207 | 0.94114 |
| 0.45 | 0.94745 | 0.94713 | 0.94299 | 0.94294 | 0.94208 |
| 0.50 | 0.94818 | 0.94776 | 0.94415 | 0.94409 | 0.94334 |
| 0.55 | 0.94901 | 0.94847 | 0.94560 | 0.94551 | 0.94492 |
| 0.60 | 0.94992 | 0.94925 | 0.94733 | 0.94721 | 0.94681 |
| 0.65 | 0.95093 | 0.95011 | 0.94933 | 0.94918 | 0.94903 |
| 0.70 | 0.95202 | 0.95104 | 0.95162 | 0.95143 | 0.95155 |
| 0.75 | 0.95320 | 0.95206 | 0.95418 | 0.95396 | 0.95439 |
| 0.80 | 0.95448 | 0.95314 | 0.95701 | 0.95675 | 0.95753 |
| 0.85 | 0.95584 | 0.95431 | 0.96012 | 0.95981 | 0.96099 |
| 0.90 | 0.95730 | 0.95555 | 0.96349 | 0.96314 | 0.96474 |
| 0.95 | 0.95886 | 0.95687 | 0.96714 | 0.96673 | 0.96879 |
| 1.00 | 0.96051 | 0.95827 | 0.97105 | 0.97059 | 0.97315 |

| γ | control M |
|---|---|
| 0.50 | 0.98872 |
| 0.55 | 0.98154 |
| 0.60 | 0.97502 |
| 0.65 | 0.96916 |
| 0.70 | 0.96394 |
| 0.75 | 0.95935 |
| 0.80 | 0.95536 |
| 0.85 | 0.95197 |
| 0.90 | 0.94916 |
| 0.95 | 0.94691 |
| 1.00 | 0.94520 |
| 1.05 | 0.94402 |
| 1.10 | 0.94334 |
| 1.15 | 0.94316 |
| 1.20 | 0.94345 |
| 1.25 | 0.94420 |
| 1.30 | 0.94539 |
| 1.35 | 0.94701 |
| 1.40 | 0.94904 |
| 1.45 | 0.95146 |
| 1.50 | 0.95427 |
| 1.55 | 0.95744 |
| 1.60 | 0.96097 |
| 1.65 | 0.96483 |
| 1.70 | 0.96903 |
| 1.75 | 0.97354 |
| 1.80 | 0.97835 |
| 1.85 | 0.98346 |
| 1.90 | 0.98885 |
| 1.95 | 0.99451 |
| 2.00 | 1.00043 |
