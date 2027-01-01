# Specificație: predicțiile celor 7 boți în /speckit-bets-run

**Feature Branch**: `011-bots-in-bets` · **Created**: 2027-01-01 · **Status**: regulile de măsurare și de decizie de mai jos sunt fixate înainte de orice rezultat

**Input** (proprietarul, cuvânt cu cuvânt): „da, vreau toate astea 3 și mai vreau să fie integrate în speckit-bets-run și să fie puse informativ într-un tabel
predicțiile boților”. Cele 3: (1) informativ în /bets; (2) măsurare pe istoric; (3) pondere în alegeri doar cu dovadă.

**Văzut înainte de fixarea regulilor**: numărători de rânduri și de surse, codul și regulile din spec 010, plus verdictul lui 010 (Forma Zilei a trecut la 30%
spre preț, restul au rămas). Raportul 010 (`validation/`) nu a fost deschis. Nicio rată, log loss sau calibrare a **acordului** ori a **mediei** boților.

## Scenarii

1. **P1 – Tabelul.** Proprietarul vede în raportul zilei, pe fiecare meci al rulării, ce a zis fiecare dintre cei 7 boți și câți sunt de acord.
   *Test*: pe un bundle din fixture, tabelul are 7 rânduri pe meci, cu alegere, 1/X/2, încredere, valoare și acord.
2. **P1 – Consiliul rămâne orb.** Dosarul consiliului, al validatorilor și al votanților conține doar varianta fără preț. *Test*: aceleași modele cu două seturi
   de cote diferite și cu laborator diferit dau exact același bloc orb.
3. **P2 – Măsurarea.** Raport cu diferențe, intervale și calibrare pe clase de acord.
4. **P3 – Ponderea.** Intră în alegeri doar dacă trece regula FR-024.

## Cerințe

**Colectare**
- **FR-001** Sursa întâi: fișierele crawler-ului. Pe (bot, meci) rămâne ultima predicție cu `computed_at` < start (startul curent al rulării). Fișierele se citesc, nu se
  scriu niciodată. De pe altă mașină decât serverul, citirea e prin SSH, cu aceeași cheie ca `withSecrets.js`.
- **FR-002** Dacă lipsește oricare dintre cei 7 și meciul n-a început, se recalculează **toți 7** pe loc (`runBot`, un singur bundle, fără persistare), ca rândurile unui
  meci să aibă aceeași oră. Dacă și asta eșuează sau meciul a început, rămân cele salvate, iar lipsa se scrie „lipsește”, cu motivul.
  De ce nu doar „lipsește”: fereastra crawler-ului e 2–48 h de la 06:00, iar o rulare se deschide și seara pentru meciuri de peste 48 h sau adăugate între timp;
  calculul costă un bundle pe meci și e exact codul crawler-ului.
- **FR-003** Colectarea se face la pasul `detail`, din `matchDetail.js` (nu se poate uita), și se poate reface singură. O cădere nu pierde fișa și nu oprește pasul.
  Rezultatul integral stă separat, în `<detail>-bots.json`. Conține prețul: calea lui nu se dă rolurilor oarbe și nu ajunge în `detail.json` sau la SubQ.

**Dosarul orb**
- **FR-004** `push-detail` pune în `detail.sheet.bots` **numai**: notița, ora calculului, pe bot șansele 1/X/2 fără preț și direcția lor, media, acordul (N din câți) și
  botul lipsă. Fără pick, piață aleasă, încredere, EV, edge, Kelly, cotă, `NO BET` sau text de reasoning: pick-ul se alege pe edge, deci și el spune cota.
- **FR-005** Șansele fără preț se **reconstituie** din parametrii modelelor salvați (λ Dixon-Coles, λ Poisson, ratingurile Elo), cu ponderile botului, **fără** `lab` (ancorat la
  cotă), **fără** `predictcamp` (ansamblu calibrat, tratat ca purtător de preț) și **fără** `ml` (absent din toate predicțiile salvate, deci nemăsurabil), apoi ajustarea proprie
  a botului pe formă / H2H. `pre_adjustment` **nu** se folosește: conține `lab` și `predictcamp`. Fără nicio sursă rămasă botul n-are variantă oarbă și apare la lipsă.
- **FR-006** Aceeași regulă în tabel, în dosar și în măsurare. Direcția unui bot = rezultatul 1X2 cu șansa cea mai mare, la egalitate primul în ordinea 1, X, 2. Direcția
  majoritară = cea cu cei mai mulți boți, la egalitate cea cu media mai mare, apoi ordinea 1, X, 2. Acordul = câți boți o au. Notița spune că boții folosesc aceleași modele cu ponderi diferite, deci
  7 din 7 nu sunt 7 păreri independente.
- **FR-007** Blocul nu intră în niciun calcul. Consiliul, validatorii (prin `ours`) și votanții **îl văd**, deci le poate influența judecata; textul pasului le cere întâi
  părerea din date, apoi comparația. O dovadă citată de sub `/detail/sheet/bots` e refuzată de `bets.js post`, ca la SubQ. Motorul `/bets`, matricea, lista scurtă și biletele
  nu îl citesc.

**Tabelul proprietarului**
- **FR-008** Raportul zilei primește secțiunea 12, „Predicțiile boților (informativ, nu schimbă alegerea)”: un tabel sumar cu un rând pe meci (acord N din 7, direcție, media
  1/X/2, prețul de-vigat, câți au pariu, ora calculului, sursa) și un tabel cu un rând pe bot și meci (alegere, 1/X/2 %, încredere, valoare și EV unde există, acord).
  Ordine cronologică, `Ora (RO) | Liga | Meci`, fără slug-uri. Sub titlu scrie exact: nu intră în niciun calcul, iar consiliul vede doar varianta fără preț.
- **FR-009** Exportul integral are toate meciurile. Pe ecran, peste 15 meciuri, tabelul pe bot arată meciurile cu pariuri trecute de consiliu și spune câte au rămas în export.
- **FR-010** Blocul întreg intră și în înregistrarea locală a meciului (`data/pipeline/<data>/<slug>.json`, cheia `bots`), fără să schimbe matricea sau gate-ul.

**Măsurare**
- **FR-011** Datele, filtrele de scurgere, prețul Shin, rezultatele, competițiile scoase și dublurile: ca FR-001…006 din spec 010 (același cod). Scrie doar în
  `/root/pb-bots-measure/`; suma de control a predicțiilor e aceeași înainte și după.
- **FR-012** Alegere: 2026-09-20 … 2026-11-30. Confirmare: 2026-12-01 … 2026-12-30.
- **FR-013** Populația: toate meciurile cu cotă, cu toți 7 boții și cu 7 variante oarbe valide (în /bets intră orice ligă); excluderile se numără. Minim 300 de meciuri în confirmare.
- **FR-014** Două variante ale boților: **oarbă** (FR-005, cu ponderile de azi; singura care rulează în /bets) și **salvată** (`model_prob`, ce a publicat botul).
- **FR-015** Ipoteza M (media): p = (1−w)·preț + w·media celor 7, w ∈ {0; 0,05; …; 1}.
- **FR-016** Ipoteza A (acordul): p_k ∝ preț_k · exp(β·(n_k/7 − preț_k)), cu n_k = câți boți au direcția k, β ∈ {0; 0,05; …; 1}.
- **FR-016a** Controale fără boți, ca un câștig din simpla ascuțire a favoritului să nu treacă drept informație: pentru M, p_k ∝ preț_k^γ, γ ∈ {0,5; 0,55; …; 2}; pentru A, formula A
  cu n_k/7 = 1 pe favoritul prețului. Parametrul controlului se alege la fel, pe alegere.
- **FR-017** Parametrul = minimul log loss-ului 1X2 mediu pe alegere, la egalitate cel mai mic, separat pe variantă. Zero ales = „nu aduce nimic peste preț”.
- **FR-018** Confirmarea: diferența pereche L(p) − L(preț) pe decembrie, bootstrap 95%, 10.000 de reeșantionări, sămânță fixă, pe meci și pe ligă × săptămână.
- **FR-019** Varianta /bets. Locul unde ar intra ponderea, fixat acum: **verdictul „sigur” din matricea de piețe** (selectorul care rulează în flux), pe 1, X, 2, 1X, X2, 12: în minimul surselor,
  `market` devine p din ipoteza aleasă (preț corectat cu boții orbi). Fără preț sau cu sub 7 variante oarbe nu se schimbă nimic. EV-ul, verdictul de valoare și `MODEL_ONLY_EDGE` rămân pe prețul
  neatins: boții nu pot crea valoare. Lista scurtă nu citește prețul (principiul I) și deci nici p: ea rămâne pe consiliu, motor și calcul propriu.
  Ce se măsoară: min(motor, p) față de min(motor, preț), cu motorul = AI Analyst salvat (sursa `model`), pe liniile cu min(motor, preț) ≥ 80% (`MATRIX.safeProb`); log loss binar, media pe
  meci, parametrul de la FR-017 fără reglare nouă. Minim 200 de meciuri. Calculul propriu, `market_lab` (rămâne în minim) și consiliul nu se pot reface pe istoric; raportul o spune.
- **FR-020** Controlul reconstituirii, cu ponderile și ρ salvate, pe toți boții. Fără `predictcamp` în surse: amestecul refăcut trebuie să redea `pre_adjustment` la cel mult 0,2 pp. Cu el: șansele
  ansamblului (nesalvate) se rezolvă din `pre_adjustment`-ul Istoricului și trebuie să redea `pre_adjustment` la ceilalți boți care îl au, la cel mult 0,3 pp (rotunjirea se propagă). Ajustarea:
  `productionOk` din spec 010. Peste 5% abateri la oricare bot: varianta oarbă nu e verificabilă și nimic nu primește pondere.
- **FR-021** Calibrare pe clase de acord (≤4, 5, 6, 7 din 7), pe perioadă și variantă: n, șansa declarată (media boților pe direcția majoritară), prețul, rata reală cu interval Wilson
  95% și diferențele rată − declarat și rată − preț cu interval bootstrap (pe meci și pe ligă × săptămână).
- **FR-022** Calibrare pe pick-uri: pe (meci, selecție), câți din 7 au ales-o, încrederea lor medie față de rata reală. Informativ.
- **FR-023** Informativ, fără rol în decizie: doar `goal_model`, doar ligile cu laborator, RPS, curba pe alegere, rezultatul pe alegere.

**Decizie (fixată înainte de rezultate)**
- **FR-024** O ipoteză (M sau A) primește pondere **doar dacă**: parametrul ales în varianta oarbă e > 0; intervalele 95% pe decembrie sunt întregi sub 0 (marginea de sus
  < −1e−9), pe meci **și** pe ligă × săptămână, în (a) varianta oarbă 1X2, (b) varianta salvată 1X2 cu parametrul ei, (c) varianta /bets din FR-019 cu boții orbi, (d) varianta oarbă față de controlul ei din FR-016a; minimele FR-013 / FR-019 și
  controlul FR-020 sunt îndeplinite. Orice lipsă = rămâne informativ, cu motivul.
- **FR-025** Dacă trec ambele, intră cea cu L(p) − L(preț) cel mai negativ pe **alegere**. Ponderea e exact cea aleasă; nu se rotunjește în sus și nu se reglează pe decembrie.
- **FR-026** Dacă nu trece, codul alegerilor nu se schimbă deloc, iar un test arată că matricea, lista scurtă și biletele sunt identice cu și fără boți.

**Raportare**
- **FR-027** Nicăieri nu se spune că boții bat piața. Rezultatele: `specs/011-bots-in-bets/validation/` și `BACKTEST.md`.

## Criterii de succes

- **SC-001** Fiecare meci activ al rulării are un rând în tabelul sumar, chiar și când predicțiile lipsesc (cu motiv).
- **SC-002** Blocul orb e identic la orice schimbare a cotelor, a laboratorului și a ansamblului PredictCamp.
- **SC-003** Fișierele crawler-ului sunt neschimbate după colectare și după măsurare.
- **SC-004** Decizia din raport rezultă mecanic din FR-024.

## Limite

- Un singur sezon; 103 zile; decembrie e o singură lună. Două ipoteze, oricare poate trece: eroarea pe familie nu e corectată.
- Varianta oarbă nu adaugă o sursă nouă: amestecă altfel λ și Elo ale PredictCamp, din care vin și cifrele Monte Carlo și de totaluri pe care consiliul le vede deja.
- Fișa are de dinainte `ensemble` (predicția PredictCamp și încrederea ei). Spec-ul ăsta nu o adaugă și nu o scoate.
- Contextul (formă, H2H) al rândurilor vechi se reface din textul salvat, ca în spec 010.
- Modelele PredictCamp s-au schimbat în noiembrie. Prețul e cel văzut dimineața, nu închiderea.
