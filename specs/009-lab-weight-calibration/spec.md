# Specificație: ponderea surselor ancorate, măsurată pe istoric

**Feature Branch**: `009-lab-weight-calibration` · **Created**: 2026-12-31 · **Status**: regulile de mai jos sunt fixate înainte de orice rezultat

**Input**: Ponderile sursei `lab` din spec 008 (10–15%) sunt alese, nu măsurate. Proprietarul cere măsurarea lor acum, pe istoric, cu împărțire în timp, plus
verificarea claselor de date A–D.

## Întrebarea și proxy-ul

Pe testul final PredictCamp, mediana ancorată a stat la −0,0003…−0,0006 log loss de prețul de-vigat, cu interval care trece prin 0. Predicțiile ancorate nu
există pe istoric. Întrebarea măsurabilă este deci: **cât trebuie să se apropie botul de prețul de-vigat?** Prețul de-vigat (Shin) ține locul medianei
ancorate. **E un proxy**, nu modelul însuși, și orice raport o spune.

## Scenarii

1. **P1 – Pondere măsurată.** Pentru fiecare personalitate, proprietarul vede ponderea aleasă pe 2024/25, diferența pe 2025/26 față de valoarea live, cu
   interval, și decizia. *Test*: pe date sintetice cu răspuns cunoscut, regula alege și decide corect.
2. **P2 – Clasele A–D.** Proprietarul vede ce parte din scorul de date se poate verifica pe istoric, dacă mai multe date înseamnă calibrare și acuratețe mai
   bune și de ce se schimbă sau nu pragurile.
3. **P3 – Reproducere.** Oricine reface raportul din datele descărcate, fără să atingă perioada interzisă.

**Cazuri limită**: ponderea aleasă e la marginea grilei; meci fără cotă; echipă fără trecut; ligă care începe în fereastra de antrenare; H2H gol.

## Cerințe

- **FR-001** Nicio citire cu data meciului de la **2026-07-01** încolo. Codul refuză intervalul și aruncă rândurile scăpate.
- **FR-002** Walk-forward: fiecare meci e prezis doar din meciuri din **zile strict anterioare**, dintr-o fereastră de 365 de zile, cu minim 80 de meciuri în ligă.
- **FR-003** Ponderea se exprimă ca **parte efectivă** `w` din amestec. Valoarea live: 0,15 / 1,15 = 13,0% și 0,10 / 1,10 = 9,1%; Matematicianul 0.
- **FR-004** Grila: 0; 0,05; …; 0,50. `w = 1` e doar referință, nu se poate alege.
- **FR-005** Metrica principală: **log loss** 1X2, pe probabilitățile finale, după ajustarea personalității. RPS se raportează.
- **FR-006** `w*` = minimul mediei pe 2024/25 (2024-07-01…2025-06-30). Confirmarea: diferența pereche pe meci `L(w*) − L(live)` pe 2025/26 (2025-07-01…2026-06-30),
  bootstrap 95%, 10.000 de reeșantionări, sămânță fixă.
- **FR-007** Ponderea se schimbă **doar dacă** intervalul e întreg sub 0 **și** rămâne sub 0 în varianta prudentă (FR-008). Altfel rămâne, cu motivul scris.
- **FR-008** Varianta prudentă: sursele live care nu se pot reconstitui (`predictcamp`, `ml`) se înlocuiesc cu prețul însuși. Baza devine cât poate de bună, deci
  câștigul ponderii iese cât poate de mic. Fără ea, o bază istorică mai slabă decât cea live ar umfla ponderea.
- **FR-009** Populația principală: ligile interne pregătite în laborator, cu cotă. Top-5 se raportează separat. Bootstrap-ul pe grupuri ligă × săptămână se
  raportează ca verificare.
- **FR-010** Matematicianul se măsoară, dar nu primește sursa: identitatea „Dixon-Coles pur” e decizie de produs (spec 008, FR-003).
- **FR-011** Se raportează efectul asupra selecției pe 2025/26: câte pick-uri 1X2 rămân, rata și ROI. Informativ, nu criteriu.
- **FR-012** Clasele: scorul se reconstituie doar din componente cunoscute la data meciului (granular n ≥ 10, surse pe 1X2, cotă reală, ligă cu laborator). Se
  compară calibrarea, acuratețea și distanța față de piață între meciurile cu scor mare și mic, cu intervale.
- **FR-013** Pragurile A–D se schimbă doar dacă scorul întreg se poate reconstitui și clasa mai bună iese semnificativ mai bună. Altfel rămân, cu motivul scris.
- **FR-014** Nicăieri nu se spune că botul sau laboratorul bate piața.

## Amendament (după review-ul codului, înainte de orice rezultat; doar înăsprește)

- **FR-015** Niciuna dintre sursele live nu se reconstituie fidel: producția ia λ și ratingurile din API, reluarea le estimează local. O bază locală mai slabă
  ar umfla `w*`. De aceea FR-007 cere în plus, tot întreg sub 0 pe 2025/26:
  (a) subsetul cu **minim 10 meciuri** anterioare la fiecare echipă;
  (b) varianta **egalată**: baza locală se apropie de preț cu partea `s` (cea mai mică din 0; 0,05; …; 1, aleasă pe 2024/25) la care nu mai e mai slabă decât
  ansamblul PredictCamp, măsurat pe șansa publicată (`ensemble_confidence`) a selecției lui (`ensemble_prediction`), log loss binar pe aceleași meciuri. Fără
  aceste câmpuri pe minim 1.000 de meciuri, decizia e „rămâne, neconfirmat”.
- **FR-016** O scădere (`w* < live`) nu se aplică: varianta prudentă nu e prudentă în acel sens. Se raportează.
- **FR-017** Partea efectivă se calculează **pe meci**, ca în producție: ponderea brută fixă, renormalizată peste sursele existente. `ml` există doar în top-5.
  `w` din grilă e valoarea nominală, cu toate sursele.
- **FR-018** Proveniența cotei se păstrează și se raportează (`source`, `fetched_at`, `updated_at`). Orele sunt ale importului (septembrie 2026), deci nu dovedesc
  nimic despre start. Verificarea: aceleași meciuri față de cotele de închidere football-data.co.uk (Anglia, două divizii): log loss-ul prețului nostru nu are
  voie să fie semnificativ mai mic decât al închiderii; altfel măsurarea e invalidă.
- **FR-019** Dubluri: aceleași echipe, același scor, la cel mult 2 zile = un singur meci. Istoricul cere și minim 3 ore între startul lui și primul meci al zilei.

## Amendament 2 (după al doilea review al codului, tot înainte de orice rezultat; doar înăsprește)

Până aici s-au văzut doar numărători, prețuri și încrederea publicată; niciun log loss, ROI sau acuratețe pe date reale.

- **FR-020** Ansamblul PredictCamp poate servi la egalare (FR-015b) doar dacă încrederea lui e o șansă: pe 2024/25, media `ensemble_confidence` diferă de
  media prețului de-vigat pe aceeași selecție cu cel mult 5 pp. Altfel egalarea nu se poate verifica și decizia e „rămâne, neconfirmat”. Se știe deja că pe
  istoric media e ~63% față de ~46% la preț, deci condiția nu e îndeplinită. Raportul spune separat ce ar fi dat regula de bază (FR-007) singură.
- **FR-021** Egalarea neatinsă (`reached = false`) înseamnă „rămâne”. Un interval e sub 0 doar dacă marginea de sus e sub −1e-9 (eroare de rotunjire).
  Unde egalarea e validă, `w*` se alege și pe baza egalată, pe 2024/25, iar ponderea aplicată e minimul celor două.
- **FR-022** Identitatea echipelor: o ligă în care o echipă are, într-un sezon, peste 1,35 × mediana meciurilor ligii iese din măsurare, cu motivul în
  raport (Primeira Liga: Sporting CP apare ca Benfica). Dublură e și perechea cu aceeași ligă, aceeași oră, același scor și o echipă comună.
- **FR-023** Cotele cu marjă peste 20% se resping. `--lab-codes` și `--skip-codes` acceptă doar coduri ale unui nume ambiguu; altfel eroare.

## Criterii de succes

- **SC-001** Fiecare din cele 7 personalități are `w*`, diferență, interval și decizie.
- **SC-002** Raportul se reface din date locale cu aceleași cifre.
- **SC-003** Dacă nicio condiție nu trece, codul de producție rămâne neschimbat.
- **SC-004** Fără laborator, ieșirea personalităților rămâne identică.

## Presupuneri și limite

- Cotele istorice sunt un singur preț pe meci (`livescore_history`). Că sunt dinainte de start e afirmat în BACKTEST.md; lista API nu expune
  `recorded_before_kickoff`, deci se verifică indirect (log loss-ul pieței nu poate fi suspect de mic).
- Prețul istoric e probabil aproape de start; laboratorul poate emite cu ore înainte. Proxy-ul e deci, dacă diferă, mai bun decât sursa reală.
- Ponderile se aplică pe toate ligile la fel; nu se caută ponderi pe ligă.
- 2025/26 a mai fost folosit în BACKTEST.md pentru alte întrebări, nu pentru ponderea pieței.
