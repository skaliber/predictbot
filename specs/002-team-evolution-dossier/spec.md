# Feature Specification: evoluția echipelor în dosarul consiliului

**Feature Branch**: `claude/team-evolution-dossier-20261213-1700`
**Created**: 2026-12-13
**Status**: Implemented (verificat pe producție, 13 dec 2026, rularea 12)
**Input**: dosarul consiliului din /speckit-bets-run nu conține `teamEvolution` (forma pe 10, scorurile, tendințele, zilele de pauză, meciurile din 14 zile).

## Problema

`teamEvolution` (`src/bot/council.js`) e apelat doar de fluxul vechi (`scripts/council.js`). Niciun pas
din /speckit-bets-run nu trimite date de echipă, deci consiliul nu vede rotația și oboseala
(rularea 10, 14 dec 2026: Juventus și Celta jucaseră joi în Europa League; s-a aflat doar din presă).

## User Scenarios & Testing

### US1 (P1): consiliul vede oboseala și forma
Un membru al consiliului cere dosarul și găsește, pentru ambele echipe, zilele de pauză, meciurile
din 14 zile, ultimul meci cu competiția și forma pe 10, și le poate cita ca dovezi.
**Test independent**: `dossier --paths` pe un meci arată `/detail/teams/home/fatigue/rest_days` și `…/away/…`.
1. **Given** o echipă care a jucat cu 4 zile înainte în cupă, **When** consiliul citește dosarul, **Then** vede `rest_days: 4`, meciul și competiția.
2. **Given** o echipă fără fișă PredictCamp, **When** se trimite pasul, **Then** latura ei e `null`, explicit.

### US2 (P1): votul orb nu primește câmpul
**Given** un votant, **When** cere dosarul, **Then** nu există nicio cale `/detail/teams/…`, iar un vot care o citează e refuzat (422).

### Edge cases
- Echipa n-are fișă (`/teams/{slug}` dă 404): latura e `null`.
- Are fișă, dar statistici indisponibile (404): obiect cu `last10: null`, `fatigue.rest_days: null`.
- Niciun meci terminat înainte de start: `rest_days: null`, `matches_last_14d: 0`, `last_match: null`.
- Altă eroare de rețea / server la citire: pasul `detail` al meciului **nu** se trimite, apare în `failed` și se reia. O eroare nu devine `null`.
- **Limită cunoscută:** `fatigue` și forma numără doar meciurile pe care le are PredictCamp. O echipă din ligă neacoperită apare falsă ca odihnită (rularea 12: Palermo, `rest_days: 103.2`, doar 2 meciuri de cupă; Serie B lipsește). `form_last10` cu mai puțin de 10 caractere e semnalul.

## Requirements

### Alegerea de contract
Câmpul merge în payload-ul pasului `detail`, ca `payload.teams`, lângă `sheet`. Motiv: `step-detail.json`
are deja `additionalProperties: true`, iar serverul întoarce payload-ul întreg în dosar. Deci fără pas
nou, fără rută nouă, fără tabel. `news` ar cere relaxarea unei scheme cu `additionalProperties: false`
și ar aduce datele abia după scores24 și FotMob.

### Contract 1.0.7 (de implementat 1:1 în PredictCamp)

`POST /runs/{id}/matches/{slug}/steps/detail`:

```jsonc
"payload": {
  "granular_source": "predictcamp",
  "sheet": { },
  "teams": {                       // opțional (clienți ≤ 1.0.6 nu îl trimit); nu poate fi null
    "home": TeamEvolution | null,  // obligatorii ambele când `teams` există; null = echipă fără fișă
    "away": TeamEvolution | null
  }
}

TeamEvolution = {                  // obiect; chei în plus permise; cele de mai jos obligatorii
  "form_last10": string | null,    // "WWWLWWDWWL"
  "season": object | null,         // key_facts: {season, matches, win_pct, goals_per_match}
  "last10": null | {               // obiect liber (server: doar object | null)
    "results": {"w":7,"d":1,"l":2,"matches":10} | null,
    "goals_for_pm": {"all":2.5,"home":3.2,"away":1.8} | null,
    "goals_against_pm": {"all":1.1,"home":0.4,"away":1.8} | null,
    "btts": "5/10" | null,
    "clean_sheets": "3/10" | null,
    "over": {"2.5":"8/10"},
    "scores": ["5-1"]              // max. 8, goluri echipă-adversar, cronologic
  },
  "fatigue": {                     // obiect, niciodată null
    "rest_days": number(>=0) | null,
    "matches_last_14d": integer(>=0) | null,   // numărate în ultimele 10
    "last_match": null | {"date":"2026-12-10","match":"A – B","competition":"Europa League"}
  },
  "trends": [string]               // max. 8, fără propoziții de piață
}
```

Toate competițiile intră (statisticile echipei au `competition_scope: all_competitions`).

### Cerințe funcționale

Client (predictbot):
- **FR-001** `push-detail` MUST citi fișa, tendințele și statisticile `last10` ale ambelor echipe, o dată pe echipă pe rulare de comandă, cu slug-ul din numele complet al echipei din rulare.
- **FR-002** MUST calcula `teamEvolution` cu startul meciului din rulare și trimite `teams.home` și `teams.away` pe orice pas `detail` cu `status: ok`.
- **FR-003** `null` MUST fi trimis explicit; erorile altele decât 404 MUST opri trimiterea meciului.
- **FR-004** Frazele din `trends` MUST trece prin același filtru de proză de piață ca restul payload-ului.
- **FR-005** Schema `step-detail.json` și `contract.md` (anexa 1.0.7) MUST descrie câmpul.
- **FR-006** Instrucțiunile consiliului MUST spune unde se citesc oboseala și rotația.

Server (predictcamp):
- **FR-101** MUST accepta `detail` cu și fără `teams`.
- **FR-102** Cu `teams` prezent, MUST refuza forma greșită (422 `SCHEMA_INVALID`): lipsă `home`/`away`, latură care nu e obiect sau `null`, obiect fără `form_last10`/`season`/`last10`/`fatigue`/`trends`, `fatigue` fără cele trei chei.
- **FR-103** `GET …/dossier?role=council` MUST include `/detail/teams/…`; căile se pot cita ca dovezi (regulile 1.0.5 neschimbate: `date`, `match`, `slug` nu contează).
- **FR-104** `role=voter` MUST NU conțină `teams`, nici la citire, nici la verificarea dovezilor. `dossier_sha256` rămâne consecvent între citire și vot.
- **FR-105** `role=validator` rămâne cum e (vede payload-ul `detail`).
- **FR-106** Voturile deja date în rulări deschise MUST NOT fi invalidate de deploy.

### Compatibilitate
- Client nou, server vechi: acceptă (câmp în plus permis) și îl arată consiliului. Până la deploy îl vede și votantul.
- Client vechi, server nou: `teams` lipsește, permis.
- Fără negociere de versiune; `schema_version` devine `1.0.7`, serverul nu îl condiționează.

## Success Criteria
- **SC-001** Într-o rulare nouă, 100% din meciurile cu `detail` ok au `teams.home` și `teams.away` (obiect sau `null`).
- **SC-002** Pe server, `dossier --paths` al consiliului arată zilele de pauză și meciurile din 14 zile pentru ambele echipe.
- **SC-003** Dosarul votantului are 0 căi `teams`.

## Assumptions
- Boții PredictCamp și `ml-1x2`, prezenți în dosarul fluxului vechi, sunt în afara acestui spec.
- Merge în `main` doar după confirmarea de producție și verificarea pe server.
