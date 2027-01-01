# Specificație: ponderea sursei ancorate, măsurată pe predicțiile live

**Feature Branch**: `010-live-lab-weight` · **Created**: 2027-01-01 · **Status**: regulile de mai jos sunt fixate înainte de orice rezultat

**Input**: Spec 009 nu a putut confirma o pondere: reluarea istorică nu reconstituie sursele live. Aici baza e chiar predicția live a botului, salvată înainte
de start, deci obiecția dispare. Întrebarea: cât din prețul de-vigat trebuie amestecat în fiecare personalitate?

**Văzut înainte de fixarea regulilor**: doar numărători (rânduri, cote, ligi, surse, tipuri de pick, starea meciurilor) și raportul 009. Niciun log loss, rată sau
randament pe predicțiile live.

## Ce rămâne proxy

Prețul de-vigat (Shin) ține locul medianei ancorate. Pe testul PredictCamp, mediana a stat la −0,0003…−0,0006 log loss de preț. Predicții live cu `lab` nu există
încă (0 rânduri), deci sursa însăși nu se poate măsura. Raportul o spune.

## Scenarii

1. **P1 – Pondere măsurată.** Proprietarul vede, pe personalitate, ponderea aleasă pe septembrie–noiembrie, diferența pe decembrie față de ponderea live, cu
   interval, și decizia. *Test*: pe date sintetice cu răspuns cunoscut, regula alege și decide corect.
2. **P2 – Efectul pe alegeri.** Câte pariuri și câte pick-uri cu valoare rămân la ponderea nouă și ce randament simulat au, în unități.
3. **P3 – Aplicare.** Unde regula trece, ponderea din cod se schimbă; unde nu, rămâne, cu motivul.

## Cerințe

**Date**
- **FR-001** Sursa: `data/predictions/*.jsonl` de pe server, citite fără modificare. Scriptul scrie doar în directorul dat prin `--out` / `--work`, și refuză unul
  aflat în `data/predictions`.
- **FR-002** Pe (bot, meci) rămâne ultima predicție cu `computed_at` < start și `market_odds.fetched_at` < start, și `fetched_at` ≤ `computed_at`. Startul = cel mai
  devreme dintre cel salvat și cel din rezultatele API; din el ies și ziua, săptămâna și perioada. Un meci al cărui start salvat cade în altă perioadă decât cel
  din API iese și se numără: alegerea nu vede rezultate din decembrie, iar decembrie nu primește prețuri vechi.
- **FR-003** Rândurile cu `model_weights.lab` se exclud din măsurare și se numără.
- **FR-004** Șansele botului și prețul de-vigat se iau nerotunjite din `candidates` (piața 1X2). Prețul se recalculează din cote cu `devig` (Shin) și trebuie să
  coincidă cu cel salvat (toleranță 1e-6); altfel rândul iese și se numără. Cotele cu marjă peste 20% ies.
- **FR-005** Rezultatele vin din `/matches` (PredictCamp), `FINISHED`. Scorul la 90 de minute nu e cunoscut la prelungiri, iar scoaterea
  doar a acelor meciuri ar scoate selectiv egaluri. De aceea iese **întreaga competiție** care are în perioadă (2026-09-20…2026-12-30) vreun meci cu prelungiri sau
  penalty; se raportează care și câte meciuri. Meciurile fără rezultat se numără. Dublurile (aceleași echipe, același scor, cel mult 2 zile) = un meci.
- **FR-006** Un meci intră doar dacă îl au toate cele 7 personalități (aceeași populație pentru toate).

**Măsurare**
- **FR-007** p(w) = (1−w)·p_bot + w·p_piață, w ∈ {0; 0,05; …; 1}. p_bot = `model_prob` din `candidates` 1X2 (șansele finale,
  după ajustare, nerotunjite). `probabilities` (rotunjite) servesc doar la controlul din FR-015.
- **FR-008** Ponderea live: partea efectivă `lab / (lab + suma surselor fără ml)`. `ml` nu apare în nicio predicție salvată. Nu e pe grilă, se calculează exact.
- **FR-009** Metrica: log loss 1X2. RPS se raportează.
- **FR-010** Alegerea: start în 2026-09-20…2026-11-30. Confirmarea: 2026-12-01…2026-12-30 (zi UTC). Alegerea nu vede nimic din decembrie.
- **FR-011** Populația principală: ligile unde laboratorul are modele arătate (acolo acționează ponderea), după aceeași regulă de nume ca în producție
  (`labLeagueIndex`). Toate meciurile cu cotă se raportează și intră în decizie (FR-014).
- **FR-012** `w*` = minimul log loss-ului mediu pe perioada de alegere. **Ponderea de aplicat `w_a`** = cea mai mică pondere de pe grilă al cărei log loss nu se
  distinge de cel de la `w*` (intervalul 95% al diferenței pereche L(w) − L(w*) pe perioada de alegere, reeșantionat pe ligă × săptămână, conține 0). E o
  **abatere voită** de la „alege minimul”, mereu spre o pondere mai mică. Motivul, scris înainte de rezultate: dacă `w*`
  e lângă 1, botul devine o copie a prețului, fără nicio opinie, iar w = 1 nici nu se poate exprima ca pondere. Datele nu cer mai mult decât `w_a`.
  Plafon: 0,95. Raportul arată și confirmarea completă pe decembrie a lui `w*`, marcată „nu decide”.
- **FR-012a** Modelul s-a schimbat între perioade (`goal_model`: 28% din alegere, 97% din decembrie). O bază veche mai slabă ar umfla `w_a`, iar decembrie nu
  prinde asta (curba e convexă: și o pondere prea mare poate bate ponderea live). De aceea `w_a` se plafonează la minimul log loss-ului pe meciurile `goal_model`
  din perioada de alegere (populația principală). Sub 200 de astfel de meciuri: „rămâne, neconfirmat”.
- **FR-012b** Dacă `w* ≥ live`, dar `w_a ≤ live`, ponderea rămâne: nu se testează o scădere pe care datele de alegere nu o cer.
- **FR-013** Confirmarea: diferența pereche pe meci `L(w_a) − L(live)` pe decembrie, bootstrap 95%, 10.000 de reeșantionări, sămânță fixă; pe meci și pe grupuri
  ligă × săptămână.
- **FR-014** Ponderea se schimbă **doar dacă** sunt întregi sub 0 (marginea de sus < −1e-9), pe decembrie:
  (a) populația principală, pe meci; (b) la fel, pe ligă × săptămână; (c) toate meciurile cu cotă, pe meci și pe grupuri;
  (d) varianta de producție (FR-015), pe meci și pe grupuri, pe populația principală.
  Minim 300 de meciuri în populația principală de confirmare. Altfel rămâne, cu motivul.
- **FR-015** Varianta de producție: laboratorul intră **înaintea** ajustării personalității, iar partea lui se renormalizează pe sursele prezente la meci
  (`models_used`). Baza = `pre_adjustment`; ajustarea e chiar `personality.adjust`, pe un context refăcut din `reasoning.bullets`:
  punctele din formă la Forma Zilei (`puncte/maxim`, ambele echipe), numărul și rezultatele H2H la Istoricul. Linia lipsă = fără ajustare, ca în cod. La w = 0
  trebuie să redea `probabilities` cu cel mult 0,2 pp diferență; rândurile care nu o fac se numără și ies doar din această variantă (peste 5% ieșite: condiția
  (d) nu e verificabilă și ponderea rămâne). Se raportează și `w*` / `w_a` alese pe această variantă, fără rol în decizie.
- **FR-016** Matematicianul se măsoară, dar nu primește sursa: „Dixon-Coles pur” e decizie de produs (spec 008).
- **FR-017** Ponderea brută nouă: `w_a / (1 − w_a) × suma surselor fără ml`, rotunjită la 2 zecimale.

**Alegeri (informativ, nu criteriu)**
- **FR-018** Cu codul de producție (`buildCandidates`, `selectPick`), la ponderea live și la `w_a`: pariuri, NO BET, pick-uri 1X2, pick-uri cu valoare (cotate, peste
  pragul de edge), câte sunt aceleași, rata și randamentul la miză fixă de o unitate, cu interval bootstrap, pe decembrie și pe toată perioada. Randamentul doar pe
  pick-uri cu cotă.
- **FR-019** Controlul reluării: la w = 0, pick-ul refăcut se compară cu cel salvat; sub 95% potrivire în decembrie, secțiunea se marchează nesigură.

**Raportare**
- **FR-020** Sensibilități raportate, fără rol în decizie: doar meciurile cu `lambdaSource = goal_model`; `w*` pe toate
  meciurile; calibrarea la w = 0, live, `w_a`, 1.
- **FR-021** Nicăieri nu se spune că botul sau laboratorul bate piața. Randamentul e în unități.

## Criterii de succes

- **SC-001** Fiecare personalitate are `w*`, `w_a`, diferență, intervale și decizie.
- **SC-002** Fișierele de predicții au aceeași sumă de control înainte și după.
- **SC-003** Ponderile din cod = cele din raport; fără laborator, ieșirea personalităților e identică.

## Limite

- Un singur sezon, 103 zile; personalitățile împart aceleași meciuri, deci cele 7 teste nu sunt independente și nu se corectează pentru multiplicitate.
- Modelele PredictCamp s-au schimbat în noiembrie (`goal_model`); confirmarea e aproape toată pe modelul curent.
- Prețul e cel văzut de bot dimineața, uneori vechi de câteva zile, nu închiderea.
