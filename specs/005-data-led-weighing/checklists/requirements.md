# Specification Quality Checklist: Cântărirea pariurilor pe date măsurate

**Purpose**: Validare înainte de `/speckit-clarify` sau `/speckit-plan`
**Created**: 2026-12-21
**Feature**: [spec.md](../spec.md)

## Content Quality

- [~] Detalii de implementare în cerințe: parțial. Spec-ul repo-ului numește parametri și fișiere de configurare (`tier_window_pp`, `config/market-allowlist.json`, `compose-slips`) fiindcă regulile trăiesc în cod (constituția III); rămân ca excepție conștientă
- [x] Centrat pe valoarea pentru utilizator (toate opțiunile, motive, priorități pe date)
- [x] Scris pentru cititor ne-tehnic (tabele cu cifre, scenarii în limbaj de zi cu zi)
- [x] Toate secțiunile obligatorii completate

## Requirement Completeness

- [x] Nicio marcă [NEEDS CLARIFICATION]
- [x] Cerințe testabile și neambigue (FR-001…FR-024)
- [x] Criterii de succes măsurabile (SC-001…SC-008)
- [~] Criterii de succes: SC-005 numește snapshot-ul de unelte (verificare tehnică inevitabilă pentru un registru de rute); restul sunt măsurabile fără tehnologie
- [x] Scenarii de acceptare definite pe fiecare poveste
- [x] Cazuri limită identificate
- [x] Domeniul delimitat (limita serverului e dependență, nu parte din feature)
- [x] Dependențe și presupuneri identificate

## Feature Readiness

- [x] Fiecare cerință funcțională are criteriu de acceptare (FR-017, FR-018, FR-022, FR-023 au acum teste: `tests/coverageMatrix.test.js`, `tests/dayReport.test.js`, `tests/combos.test.js`, `tests/legCards.test.js`)
- [x] Scenariile acoperă fluxurile principale (ligi, opțiuni, rute, piețe, combinații)
- [x] Rezultatele sunt verificabile prin SC
- [~] Cifrele sunt reproductibile din `data/` (M2/M3 rulate la T149), cu excepția celor marcate în spec „observație manuală, nesalvată” (voturile 80/82/82, Chelsea 79,6%, Trabzonspor, batch simulations)

## Notes

- Validare: spec-ul a trecut dintr-o iterare; planul a trecut prin 10 runde de review independent (vezi istoricul comiturilor), fiecare cu corecturi de consecvență.
- Pragurile exacte ale claselor A–D se calibrează în Faza A (cuartile ale scorurilor măsurate), nu în plan.
- Plafonul listei scurtă (6+2, un rând pe meci) e al serverului: cere anexă de contract; până atunci cântărirea completă e în client.
