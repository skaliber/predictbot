# Plan 003: SubQ pe fiecare etapă

## Ideea de legătură

`detail.sheet` e un obiect liber în contract și ajunge în dosarele de consiliu, validator și votant.
Opinia SubQ se pune în `detail.sheet.subq`, iar pasul `detail` se retrimite **după `markets` și înainte de `council1`**
(`push-detail --subq=…`, attempt nou). Serverul nu se schimbă.

Niciodată după `council1`: un `detail` mai nou face voturile și validările vechi.

```jsonc
"subq": {
  "notice": "Opinie SubQ, informativă. Nu e sursă de date și nu e dovadă.",
  "snap":   { "status": "ok", "model": "subq-snap-1.3", "probs": { "1": 0.61, "X": 0.22, "2": 0.17, "Over 2.5": 0.55 } },
  "savant": { "status": "ok", "model": "subq-savant-1.4",
              "data_issues": [ { "path": "/detail/…", "problem": "…", "severity": "blocking|minor" } ],
              "opinion": [ { "selection": "Under 3.5", "prob": 0.78, "for": "…", "against": "…" } ] },
  "asked_at": "…", "input_sha256": "…"
}
```

Numele cheilor evită filtrul `stripOdds` (`odds|market|price|…`), altfel dispar din dosarul consiliului.

## Etapă cu etapă

| Etapă | Ce se leagă | Unde |
|---|---|---|
| matchlist | `--with-subq` se scrie în `.bets/active-run.json`, ca toate slice-urile și reluările să-l vadă | `bets.js open`, `build.py` |
| docs | spec (`## Rulare cu SubQ`), plan **și** taskuri au pasul `subq`; serverul respinge etape noi, deci în taskuri e în titlurile `markets` și `council1` (etape valide, bifate de server); `checkDocs` refuză documente fără el | `src/bot/runDocs.js`, `bets.js docs` |
| docs_review | verificare cheie și `/v1/models`; preflight-ul cere pasul `subq` în spec, plan și taskuri (lipsa = `blocking`) | `scripts/subq.js --check` |
| engine, scores24, fotmob, news | neschimbate, doar adună date | |
| detail, odds | `detail` e baza pentru SubQ (retrimis cu `--subq` abia la pasul `subq`); SubQ nu primește cotele | slice-urile `detail`, `odds` |
| markets | după matrice `next` cere `subq` | slice `matrix` |
| **subq (nou, client)** | pe fiecare meci: construiește intrarea fără cote → Snap → Savant → `data/subq/<run>/<slug>.json` → retrimite `detail` | `scripts/subq.js`, `src/lib/subq.js`, `src/bot/subqInput.js` |
| council1 | promptul anunță `subq`: formează-ți întâi părerea din date, apoi compară; spune în `argument` unde diferi | slice `council-r1` |
| council2 | răspunde dezacordului SubQ cu o cifră din dosar sau schimbă pick-ul | slice `council-r2` |
| shortlist | neschimbat (determinist), SubQ nu intră | slice `shortlist` |
| validation | validatorii verifică în sursă fiecare `data_issues` de la Savant și îl trec în `data_checks` | slice `validate` |
| vote | promptul spune că există `subq`, informativ; același text la toți 3 | slice `vote` |
| decide | neschimbat (server), SubQ nu intră | slice `decide` |
| slips | dezacord ≥ 15pp pe un leg → rând în `cautions`; slice-ul spune să nu le ștergi | `betsCompose.js`, slice `slips` |
| present | tabel `Ora (RO) \| Liga \| Meci \| Pick \| Final \| Snap \| Savant`, plus câte meciuri au fost `unavailable` | slice `present` |
| alerts, recheck | neschimbate | |
| settle | `scripts/subqReport.js`: Brier și acuratețe cumulate pe rulări | |

## Seturile mari de date: SubQ citește primul

Un meci are ~18 KB în fișă (granular ~14 KB) și ~9 KB din scores24 / FotMob. La 58 de meciuri dosarul trece de 1 MB.

1. **Esența pe meci** (Savant): `subq.savant.key_facts[]` = `{ path, value, why, side: pro|contra }`, max. 12, din granular, formă, echipe, absențe.
   Fiecare rând se verifică local față de dosar (aceeași regulă ca `evidence[]`); ce nu se potrivește se aruncă și se numără.
   Agentul poate cita ca dovadă **calea originală**, nu rezumatul.
2. **Privire pe toată fereastra** (Savant, o cerere cu toate meciurile): anomalii între meciuri, identități suspecte,
   ligi cu date slabe, meciurile care cer atenție. Rezultatul ajunge pe fiecare meci în `subq.savant.slate_notes[]`.
3. Ambele respectă R2 (fără cote) și împărțirea pe grupuri: meciurile de control nu primesc nimic.

Snap primește intrarea tăiată la un meci (fereastra lui e de 384K tokeni, Savant de 4M).

## Ce se întreabă

- **Snap:** o cerere pe meci, `choice` pentru 1X2 și `noul` pentru 1X, X2, Peste 1.5 / 2.5, Sub 3.5 / 4.5, BTTS: aceeași listă la fiecare meci.
- **Savant:** o cerere pe meci cu structured output. Primește datele, **nu** primește răspunsul lui Snap (două opinii independente), și întoarce `data_issues` și `opinion`.

## Cheia

`src/lib/secrets.js`: `SUBQ_API_KEY` opțional. Lipsă în mediu și local → SSH, `sm-client.js get` cu
`/etc/dosarjust/secret-manager/dosarjust-prd.token`, filtrat **pe server** la această singură cheie.
Cerut doar la rulările cu `--with-subq`; acolo lipsa lui e eroare la `docs_review`.

## Garda pentru R3

`bets.js post council|vote` refuză local dovezile de sub `/detail/sheet/subq` (serverul le-ar accepta).

## Cum măsurăm dacă ajută

Jumătate din meciuri primesc opinia în dosar, jumătate nu, după hash-ul `run_id + slug`.
Snap și Savant rulează pe **toate**, deci au scor propriu peste tot. Raportul compară consiliul și votanții
între cele două grupuri. Fără grup de control nu se poate spune că SubQ a schimbat ceva în bine.
`--subq-all` dă opinia la toate meciurile și renunță la comparație.

## Teste

Fără rețea, cu `fetch` injectat: intrarea nu conține cote sau pick-uri; parsarea Snap și Savant; `unavailable`
la eroare; `loadSecrets` cere doar cheia SubQ; garda de dovezi; împărțirea deterministă pe grupuri; Brier pe valori analitice.
