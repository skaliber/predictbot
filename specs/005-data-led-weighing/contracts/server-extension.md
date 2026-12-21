# Anexă de contract propusă: limitele listei scurte și ale votului

**Stare**: propunere, nu implementare. Contractul `specs/001-bets-pipeline/contracts/contract.md` are prioritate (constituția, constrângeri suplimentare);
o schimbare cere anexă și modificare pe server (în afara acestui depozit). Până atunci clientul cântărește tot și marchează „fără vot orb”.

## Cum e azi (contract, secțiunea „Lista scurtă”)
- max. 6 rânduri principale + 2 rezerve; max. 1 rând pe meci; plafon pe clasă (3 rezultat / 2 Sub / 2 Peste / 1 altele, +1 la rezerve); aceeași selecție non-rezultat o dată.
- Doar meciurile de pe listă primesc validare și vot orb.
- Votul orb se măsoară față de pragul 1/cotă; pe rândurile fără cotă reală pragul e 50%. Regula nu e în `contract.md`, ci în `src/bot/reviewPanel.js` (`supports`, liniile 301–305, apelat din `reconcile`, de la linia 318), portată identic pe server (`golden-decide.json`); P3 cere schimbarea ambelor porturi, client și server.

## Efectul măsurat (rularea 26)
11 pariuri au trecut de consiliu (3/3, ≥ 78%); 6 ajung la validare și vot (5 + 1 rezervă), deci **5 rămân fără vot orb**; din cele 6 votate, 2 confirmate și 4 respinse doar de prag (0/3 peste prag); cele 2 confirmate nu aveau cotă reală.

Verificat pe fixture (`tests/fixtures/run-26-funnel.json`, `src/bot/funnel.js`, 21 dec 2026): council_passed 11, validated 6, confirmed 2, rejected_at_vote 4, failed_validation 0, no_blind_vote 5, bilete publicate 1; invariantul 11 = 2 + 4 + 0 + 5 se respectă. Cifrele de mai sus nu s-au schimbat.

## Constatări pe server (nu sunt propuneri P1–P4, de raportat)
- `get_post_match_report`: `http_500` pe toate cele 42 de meciuri probate, inclusiv pe meciuri terminate (nu `422`).
- `search_news`: `http_500` cu `q` valid (1 probă).
- `get_team_standings`: `http_500` în proba inițială, dar cu parametrii corecți a răspuns pe 17/17 ligi (registrul, 21 dec 2026); nu se raportează.

## Propunere
1. **P1** `POST /shortlist` acceptă lista completă care trece de consiliu (fără plafon pe tip), cu `data_tier` pe fiecare rând; plafonul de rezerve rămâne pentru bilete, nu pentru vot.
2. **P2** Mai multe rânduri pe meci (rezultat + goluri + BTTS), fiecare votat separat.
3. **P3** Votantul e măsurat față de aceeași regulă pentru toate rândurile: probabilitatea decide (constituția I); pragul 1/cotă devine câmp informativ pe vot, nu criteriu de respingere.
4. **P4** `GET /report` întoarce `data_tier` și `missing[]` pe meci.

## Compatibilitate
Clienții vechi (fără `data_tier`) rămân valizi; câmpurile noi sunt opționale pe schema `shortlist.json` până la o versiune majoră.
