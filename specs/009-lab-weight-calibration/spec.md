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
