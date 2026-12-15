# Spec 003: a doua opinie SubQ în `/speckit-bets-run`

**Stare:** aprobat 15 dec 2026 (jumătate din meciuri cu opinie); R9–R10 adăugate după aprobare. Planul pe etape: [plan.md](plan.md).

## Cererea

SubQ intră în flux doar cu `/speckit-bets-run --with-subq` (aliasul `--with-withsubq` e acceptat):

- **SubQ Snap** (`subq-snap-1.3`, modelul de decizie) primește datele meciului înaintea agenților și dă probabilități da/nu.
- **SubQ Savant** (`subq-savant-1.4`) validează datele și dă o a doua opinie.
- Consiliul și ceilalți agenți sunt anunțați și primesc, în dosar și în prompt, ce au spus ambele.
- Scopul: un test, dacă agenții Claude decid mai bine cu aceste opinii.
- Cheia: `SUBQ_API_KEY` din mediu (cloud); local, din secret-manager `dosarjust/prd` de pe server.

## Cerințe

- **R1** Fără `--with-subq`, fluxul e identic cu cel de azi.
- **R2** SubQ primește aceleași date ca un agent orb: fără cote, fără pick-ul motorului, fără consiliu.
- **R3** SubQ e informativ. Nu intră în `model_probs`, în lista scurtă, în decizie și nu contează ca dovadă în `evidence[]`.
- **R4** Fiecare meci are fie răspuns, fie `unavailable` cu motivul. SubQ căzut nu oprește rularea și nu se completează din memorie.
- **R5** Toate răspunsurile se salvează local, cu modelul, ora și hash-ul datelor trimise.
- **R6** După rezultate, un raport compară Brier și acuratețea: Snap, Savant, consiliu și votanți, cu și fără SubQ.
- **R7** Cheia nu ajunge în loguri, fișiere sau payload-uri. De pe server se aduce doar `SUBQ_API_KEY`, nu tot proiectul `dosarjust`.
- **R8** Savant se apelează cu `store: false` (implicit păstrează răspunsurile).

- **R9** Unde datele sunt mari, Savant le citește înaintea agenților și le dă un rezumat. Orice cifră din rezumat are calea din dosar și e verificată local.
- **R10** Rezumatul nu înlocuiește dosarul: agenții primesc în continuare datele complete.

## Ce nu e în scop

Modificări în PredictCamp (API sau contract), SubQ în `/bets` vechi sau în cron.

## Riscuri acceptate

- **Ancorare:** votanții „orbi” văd opinia SubQ. E cerută, dar cele 3 voturi devin mai puțin independente.
- **Eșantion mic:** 6–8 rânduri pe rulare. O concluzie cere probabil peste 100 de rânduri decontate.
- Savant e în preview, iar „gratuit” e starea de azi.
