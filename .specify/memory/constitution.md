# PredictBot Constitution

## Core Principles

### I. Probabilitatea decide, cota informează
Consiliul de agenți, panelul și biletele se decid pe **probabilitatea de câștig** și pe acordul
agenților. Cota NU blochează și NU exclude un pick: nici „cotă sub prag", nici „fără cotă reală"
nu sunt motive de respingere. Cota reală (casă, scores24, Bet365) se arată când există. Când
lipsește sau e mică, se derivă o **cotă estimată** `1/prob`, marcată „estimată", iar ea rămâne notă
informativă, fără rol de filtru. La final ies biletele pe care consiliul le-ar pune, cu cea mai
mare probabilitate de câștig, iar cota (reală sau estimată) apare ca informație.
Motiv: cerința utilizatorului din 13 dec 2026; rularea 13 a produs zero bilete doar din cote
mici sau lipsă, deși consiliul era de acord pe linii cu șansă 80–93%.

### II. Cod → test → commit → push (NON-NEGOCIABIL)
Niciun commit fără `npm test` verde. Orice modificare are teste; matematica se testează cu valori
analitice, nu cu snapshot-uri. Testele nu ating rețeaua și folosesc fixture-uri. Probabilitățile
dintr-un model însumează 1.

### III. Reguli în cod, cu test, nu în prompt
Regulile de screening, de selecție și de combinare a biletelor trăiesc în `src/` și sunt testate.
Skill-urile spun agentului cum să interpreteze, nu înlocuiesc codul. Reasoning-ul din
`src/bot/reasoning.js` nu cheamă niciun LLM și folosește doar date verificabile.

### IV. Verificare completă, rezultate din statistica oficială
Se verifică toată lista (`verify_list`), nu doar primele 6, iar respingerile au motiv pe fiecare
meci. Rezultatele pariurilor se reglează doar din statistica oficială PredictCamp
(`/matches/{slug}/stats`); discrepanțele se raportează, nu se ascund.

### V. Rotația scoate rezultatul
Nicio sugestie 1X2 (inclusiv AH și DNB) pe o echipă care joacă cu rezervele (rotație masivă).
Piețele de goluri nu intră sub această regulă. Dacă rotația e doar presupusă, se verifică echipa de
start (start − 55 min).

### VI. Secrete și server partajat
Secretele nu se commit-ează; cheile se iau de pe server (`scripts/withSecrets.js`). Serverul e
partajat: PredictBot trăiește doar în `/var/www/predictbot`, portul 3081, procesele PM2 proprii.
Nu se ating DosarJust, SEAP, pretbox sau PredictCamp.

## Constrângeri suplimentare

- Contractul cu serverul `/bets` (specs/001-bets-pipeline/contracts) are prioritate pentru forma
  cererilor; o regulă din contract se schimbă doar printr-o anexă de contract și o schimbare pe
  server, nu doar în client.
- Rate limit și bugete (PredictCamp, 5Dollar, PlayerElo) se respectă; la epuizare pasul e marcat
  `failed` / `blocked_budget`, nu completat din memorie.

## Flux de lucru și guvernare

- Constituția are prioritate față de `SKILL.md` și `CLAUDE.md`.
- Un amendament se documentează în `CLAUDE.md` și în skill-urile `/bets` și `speckit-bets-*`, cu
  teste, și se ratifică prin merge pe `main` după review.
- Fiecare PR verifică respectarea principiilor; o excepție se justifică în descrierea PR-ului.
- Versionare: MAJOR = redefinire sau eliminare de principiu; MINOR = principiu nou sau extindere;
  PATCH = clarificări.

**Version**: 1.0.0 | **Ratified**: 2026-12-13 | **Last Amended**: 2026-12-13
