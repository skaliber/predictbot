# Specificație: modelele comune ProphitBet în PredictBot

**Feature Branch**: `008-prophitbet-joint-models` · **Created**: 2026-12-31 · **Status**: în lucru

**Input**: PredictCamp spec 196 (live 31 dec 2026) înlocuiește cele 9 modele de laborator pe ligă cu 22 de modele comune, antrenate împreună pe 26 de
ligi: 11 algoritmi, fiecare în rol `anchored` (pornește de la cotă) și `independent` (fără cotă). Proprietarul cere ca botul să le folosească, iar
skill-urile care rulează datele să le descrie.

## Date măsurate (API real, 31 dec 2026)

- `/lab/models`: 22 active, `scope: joint`; 5 independente au `calibrated: false`. `/lab/leagues`: 70 de ligi, 26 pregătite; nume duplicate
  (Premier League 1 pregătită, 113 nu). Championship: 10 ancorate ascunse; Austrian Bundesliga: 3.
- Ancorate, testul final (n = 4.189): Δ log loss −0,0003…−0,0006 față de piață, intervalul trece prin 0: **la nivelul pieței**, nu peste ea.
- Independente: +0,018…+0,046, interval peste 0: **sub piață**.
- Leeds – Everton: mediana ancorată „1" ≈ 52,8%; independentele 52,1–63,4%, mediana 55,2%; `versus_market` = `inside_noise`.
- `versus_market` ∈ `inside_noise | above | below | not_measured` (documentația uneltei). Meci fără modele: `models: []`.

## Scenarii

1. **P1 – Șansa cântărește și modelele ancorate.** Un meci dintr-o ligă acoperită: mediana ancorată apare ca sursă separată pe 1X2, dublă șansă și DNB,
   și intră cu pondere în amestecul personalităților. Test: fixture-ul real dă mediana calculată de mână.
2. **P1 – Fără laborator nimic nu se schimbă.** `models: []`, feed oprit, 404 sau cădere: aceeași predicție ca înainte, fără eroare și fără coborâre de tier.
3. **P2 – Independentele explică.** Când `versus_market` e `above` / `below`, fișa pariului primește un motiv pro sau contra; `inside_noise` nu produce nimic.
4. **P2 – Agentul știe ce citește.** Skill-urile și documentația descriu rolurile, limitele și ce nu se afirmă.

## Cerințe

- **FR-001** Sursa ancorată = mediana pe rezultat a modelelor `anchored` valide, renormalizată la 1. Un model intră doar dacă e activ, afișat pe liga
  meciului, calibrat, măsurat față de piață și intervalul lui nu e întreg peste 0. Fiecare model scos are motiv.
- **FR-002** Ancoratele pornesc de la cotă, deci **nu sunt o a doua confirmare lângă piață**: când există deja o sursă de piață intră în minim, dar nu numără la
  „≥ 2 surse". Fără piață numără ca o sursă. Nu sunt niciodată „piața de-vigată" cerută la valoare (`MODEL_ONLY_EDGE` rămâne).
- **FR-003** În amestecul personalităților au pondere mică (0,10–0,15), re-normalizată când lipsesc. Matematicianul rămâne Dixon-Coles pur. Nu votează la
  „acord între modele".
- **FR-004** Independentele nu intră în nicio probabilitate, în EV sau în miză; dau doar notă și motiv pro / contra, niciodată `downgrade` sau `exclude`.
- **FR-005** Predicția se folosește doar dacă e emisă înainte de start; după start doar cea `frozen`.
- **FR-006** Lipsa laboratorului (ligă neacoperită, `models: []`, feed oprit, 404, 5xx) = sursă lipsă cu motiv, nu eroare și nu `SOURCE_FAILED`.
- **FR-007** Rolurile oarbe (consiliu, validatori, votanți, SubQ) nu văd modelele ancorate, `versus_market` sau distanța față de piață: ar aduce cota în dosar
  (constituția, I). Ele stau în `<detail>-lab.json`; în `detail.json` rămâne doar rezumatul independentelor, care nu conțin cota.
- **FR-008** Nicăieri nu se spune că modelele bat piața. `notice`-ul PredictCamp se afișează cu blocul.
- **FR-009** Liga se leagă prin `/lab/leagues` (nume → id pregătit), nu printr-un dicționar în cod.
- **FR-010** Teste pe un fixture din răspunsul real, fără rețea.

## Criterii de succes

- **SC-001** Pe un meci acoperit, sursa ancorată apare în matrice, selector și amestec, cu suma 1X2 = 1.
- **SC-002** Fără laborator, ieșirea celor 7 personalități e identică cu cea dinainte.
- **SC-003** În fișa trimisă la server nu există nicio cifră ancorată.
- **SC-004** `npm test`, `npm run lint`, `routeRegistry --check` trec; după deploy, un apel real arată sursa de laborator.

## Presupuneri și limite

- Ponderea 0,10–0,15 e o alegere prudentă, **nemăsurată pe istoricul nostru**: nu există încă predicții decontate.
- Laboratorul are doar 1X2. Golurile, cornerele și cartonașele nu se schimbă.
- Pragurile claselor de date nu se recalibrează aici; mai multe ligi primesc acum cele 0,5 puncte „Lab / ml-1x2".
