# Fixture-uri de test

Testele nu ating rețeaua (constituția II): rulează pe fișierele de aici.

## `run-26-funnel.json` (spec 005)
Pâlnia rulării 26 din 21 dec 2026, comisă, identică cu `specs/005-data-led-weighing/data/run-26-funnel.json`
(verificat cu `cmp`). Chei: `evaluated` (871), `candidates` (obiect `{sigur, valoare, fara_cota}`),
`council_passed` (11), `shortlist_main`, `shortlist_reserve`, `excluded`, `decisions`, `slips`.

## `route-probe-sample.json`
3 meciuri × 5 rute (totals, granular, corner-card-trends, ml-1x2, lab) luate din
`specs/005-data-led-weighing/data/route-probe-2026-12-21.json`: un caz `not_computed` (Cipru), unul
`calibration_gate` (Süper Lig), unul cu 404 la ml-1x2 (Azerbaidjan) și rute `available: true`.
Cheia unui răspuns: `<rută>:<slug>`; `__status` simulează o eroare HTTP.

## `run-features-sample.json` (SC-003)
Subset din `specs/005-data-led-weighing/data/run-features-1-26.json`, produs cu un script de filtrare
(rândurile de același format ca ieșirea lui `scripts/runFeatures.js`). Conține obligatoriu cele 6 meciuri din
21 dec 2026 (Chelsea–Aston Villa, Safa–Qarabag, Digenis–Omonia Aradippou, HamKam–Kongsvinger, Rio Ave–Benfica,
Trabzonspor–Kocaelispor, toate din rularea 26; HamKam apare cu slug-ul `hamarkameratene`), plus câte 2 meciuri
din ligi mari, ligi mici, cupe și ligi fără date și un meci fără pasul `detail`.
Trabzonspor–Kocaelispor are în plus `lineup_type: "last_xi"` (lot estimat), adăugat manual: fișierul istoric nu are câmpul,
dar observația din 21 dec 2026 (lot estimat, 4 absenți) e cea care îl pune sub media Süper Lig (R1).

Comanda de extragere (reproductibilă din fișierul comis): selecția slug-urilor din 21 dec 2026 (rularea 26) și, pentru
restul, primele 2 meciuri cu fișă din ligile mari (Serie A), mici (HNL, Ligat HaAl), cupe (Copa del Rey) și fără date
(Liga MX, Liga II), plus un meci fără pasul `detail`:
`node -e "const a=require('./specs/005-data-led-weighing/data/run-features-1-26.json'); …filtru pe slug/ligă…"`.
Subsetul vine din fișierul istoric, deci NU are `lineup_type` și `granular_n_line` (R1): `dataTier` le tratează ca
`undefined` (lot FotMob ⇒ oficial, granular PredictCamp ⇒ calibrat). Excepție: Trabzonspor–Kocaelispor (vezi mai sus).
