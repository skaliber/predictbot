Fragmente scurte din paginile de meci scores24.live, citite pe 2026-11-30 (`main.innerText`).
Titlurile (h1/h2/h3) sunt listate în `tests/scores24Extract.test.js`.

`cagliari-milan.txt` are cotele în format american, ca în sandbox-ul cloud: header-ul
-139/+269/+369 din raportul rulării /bets și Editor's Pick -143 (≈ 1.70, cota văzută zecimal).
Celelalte fișiere au cote zecimale, ca într-un browser din Europa.

`bournemouth-plzen-2026-12-10.txt` și `real-sociedad-torreense-2026-12-10.txt` sunt
pagini întregi din 10 dec 2026, în formatul de dump: URL, titlurile (`H2: …`), `=====`,
apoi `main.innerText` (tăiat la „Betting offers"). Formatul nou: titluri cu emoji,
apostrof tipografic („Editor’s Prediction") și blocul `PICK / PLACE A BET / -137`.
