#!/usr/bin/env python3
"""Generează comenzile extensiei `bets` dintr-un singur tabel, ca toate să aibă același șablon.
După modificări: python3 extensions/bets/build.py --install"""
import pathlib, shutil, subprocess, sys

ROOT = pathlib.Path(__file__).parent
B = "node scripts/withSecrets.js node scripts/bets.js"
W = "node scripts/withSecrets.js node"
S = ".claude/skills/bets/SKILL.md"
C = "specs/001-bets-pipeline/contracts"
T = ".bets/tmp"

# name, titlu, pasul din API (next), secțiunea SKILL, cine, instrucțiuni, comanda de trimitere, gata când
SLICES = [
 ("matchlist", "Lista de meciuri", None, "Pasul 1 (fereastra și slate-ul complet)", "orchestratorul",
  "Cu `--with-subq` (sau `--with-withsubq`) în cerere: adaugi `--with-subq` la `open`, rulezi `node scripts/withSecrets.js node scripts/subq.js check` și treci în docs `--note=\"Rulare cu a doua opinie SubQ (informativă)\"`. Deschide rularea pe fereastra cerută de utilizator (ISO, cu fus). Dacă n-a cerut un interval: rulezi `open` fără `--from`/`--to` (următoarele 48 de ore) și îi spui asta. Lista o face serverul. `--slugs` doar dacă utilizatorul a dat el meciurile.",
  f"{B} open [--from=<ISO> --to=<ISO>]", "`status` arată rularea și toate meciurile din fereastră."),
 ("docs", "Spec, plan, taskuri", "docs", "Pasul 1 (fereastra și slate-ul complet)", "orchestratorul",
  f"Comanda le generează din rularea de pe server în `.bets/runs/<id>/` (`spec.md`: ce căutăm și regulile; `plan.md`: meciurile cu ID și cum se face fiecare; `tasks.md`: un task pe meci și etapă). **Nu le edita de mână** și nu bifa nimic: bifele vin din ce e salvat pe server. Prima dată dai `--request`; fără nicio cerință de la utilizator, textul e „fără alte cerințe: următoarele 48 de ore”. O cerință nouă a utilizatorului (cele greșite se scot cu `--reset-notes`): `{B} docs --note=\"…\"` (versiune nouă, cere review din nou). Apoi arată utilizatorului spec-ul și lista de meciuri.",
  f"{B} docs --request=- <<'EOF'\n<cererea utilizatorului, cuvânt cu cuvânt>\nEOF", "`next` cere `docs_review`."),
 ("preflight", "Review înainte de flux", "docs_review", "Pasul 1 (fereastra și slate-ul complet)", "un subagent independent (r1)",
  f"**Locul tău, primul lucru:** `{B} seat --role=reviewer --seat=r1 --name=\"<numele tău>\"`; secretul e doar al tău. Subagent nou: nu el a scris documentele și nu le repară. Orchestratorul îi pune în prompt cererea utilizatorului, cuvânt cu cuvânt, și îl compari cu spec-ul. Al doilea review: `seat … --takeover-reason=\"review nou\"` (nu anulează nimic). `{B} docs --show` (dă versiunea și sha256), apoi citește `.bets/runs/<run_id>/spec.md`, `plan.md` și `tasks.md` și rulează `{B} status`. Verifici: fereastra și meciurile sunt cele cerute de utilizator; fiecare meci are ID, oră și taskuri pe toate etapele; regulile și cerințele utilizatorului sunt în spec; planul spune cum se face fiecare. `CLEAN` doar fără nicio problemă. La `NOT_CLEAN` orchestratorul repară cauza (`docs --note`, sau `abandon` și rulare nouă pentru fereastră greșită), apoi **alt** review. O versiune respinsă rămâne respinsă: `CLEAN` se dă doar pe una nouă (și dacă finding-ul era greșit, explici într-un `--note`). Nimic nu pornește până la `CLEAN`.",
  f"{B} post docs-review --agent=<secret> --file=- <<'EOF'\n<JSON-ul din „Forma cererii”>\nEOF", "`next` trece la `engine`."),
 ("engine", "Motorul", "engine", "Pasul 1 și Pasul 2", "scriptul (fără judecată de agent)",
  f"Rulează motorul o singură dată, cu fereastra rulării:\n`{W} scripts/betslips.js --hours=<N> --hours-min=0 --markets=all > {T}/report.json`",
  f"{B} push-engine --report={T}/report.json", "`missing.engine` e gol."),
 ("detail", "Fișa completă și granular", "detail", "Pasul 1b și 1c", "scriptul + agentul pentru rezerva scores24",
  f"Întâi FootyStats (spec 004; xG, PPG, formă pre-meci, cote reale și lotul estimativ din ultimul meci al fiecărei echipe), pe meciurile rulării:\n`{W} scripts/footystats.js --slugs=$({B} slugs) --out=data/external/footystats-<data>.json`\nApoi fișa, cu el: `{W} scripts/matchDetail.js --report={T}/report.json --all --footystats=data/external/footystats-<data>.json --out={T}/detail.json`\nFootyStats lipsă pe un meci (`ok: false`, 404, fără scope admin) nu oprește pasul: fișa poartă `footystats.available: false` cu motivul; îl spui. `--fresh` ignoră cache-ul de 30 min (rerulare). Exit 1 = unele meciuri au rămas cu motivul `max-calls`: ridici `--max-calls` și rulezi din nou (cache-ul le sare pe cele făcute). Pentru fiecare slug din `granular_needs_fallback`: extrage forma de pe scores24 (Pasul 1b) și rulează din nou cu `--scores24-form=`. Lab rulează mereu (`--no-lab` e interzis).",
  f"{B} push-detail --detail={T}/detail.json", "`missing.detail` e gol."),
 ("scores24", "scores24", "scores24", "Pasul 3a–3c", "agentul, în browser real, meci cu meci",
  f"Fiecare meci din rulare se deschide în browser. Scrie `data/external/scores24-<data>.json` cu ieșirea extractorului, întreagă. Extractorul rulează în pagină cu `javascript_tool` (conținutul fișierului). Dacă browserul blochează ieșirea sau refuză acțiunea, nu o reformulezi ca să treacă și nu scoți datele pe altă cale (clipboard, server local, fetch din Node): pasul e `failed`, cu motivul, și spui utilizatorului. Dacă `data/external/` are deja fișiere din altă rulare a aceleiași zile, adaugi `-r<run_id>` la nume. Pagină negăsită: `{{\"found\": false, \"reason\": \"…\", \"tried\": [\"url deschis\"]}}`.",
  f"{B} push-scores24 --external=data/external/scores24-<data>.json", "`missing.scores24` e gol."),
 ("fotmob", "FotMob", "fotmob", "Pasul 3 (FotMob)", "agentul, în browser real, meci cu meci",
  "Pune în intrarea meciului, sub `fotmob`, **toată** ieșirea lui `fotmob-extract.js` (cu `starters`): ea e baza de comparație la reverificare. Negăsit: `{\"ok\": false, \"reason\": \"…\", \"tried\": [url]}`.",
  f"{B} push-fotmob --external=data/external/scores24-<data>.json", "`missing.fotmob` e gol."),
 ("news", "Presă și lot", "news", "Pasul 3 (știri) și 3b", "agentul",
  "`news_summary`, `absences[]` și `rotation[]` în aceeași intrare. Fiecare absență și rotație are `source_url` deschis de tine. Fără nimic găsit: `news_reason` + `news_tried: [url]`.",
  f"{B} push-news --external=data/external/scores24-<data>.json", "`missing.news` e gol."),
 ("odds", "Cote", "odds", "Pasul 2b, 2c și „Cotele de goluri”", "scripturile + agentul",
  f"`{W} scripts/fiveDollarOdds.js --report={T}/report.json --slugs=<meciurile> --out=data/external/5dollar-<data>.json` și `{W} scripts/playerElo.js --report={T}/report.json --slugs=<meciurile> --out=data/external/playerelo-<data>.json` (codul 3 = fără cheie: omiți flag-ul). `<meciurile>` = ieșirea lui `{B} slugs`: fără `--slugs`, candidații se aleg din tot raportul ferestrei, nu din rulare. Cotele citite la casă în `data/external/odds-<data>.json`: `{{\"<slug>\": {{\"source\": \"…\", \"odds\": {{\"Under 3.5\": 1.45}}}}}}`; negăsite: `{{\"unavailable\": \"motiv\", \"tried\": [url]}}`.",
  f"{B} push-odds --report={T}/report.json --external=data/external/scores24-<data>.json --manual=data/external/odds-<data>.json --bet365=data/external/5dollar-<data>.json --playerelo=data/external/playerelo-<data>.json --footystats=data/external/footystats-<data>.json", "`missing.odds` e gol."),
 ("matrix", "Matricea de piețe", "markets", "Pasul 3c+ și 3c-bis", "scriptul",
  f"`{W} scripts/matchPipeline.js --report={T}/report.json --detail={T}/detail.json --date=<data>`\nCodul 3 = etape lipsă (lista e în `data/pipeline/<data>/index.json`): completează-le și rulează din nou. Selectorul (`marketSelector.js`) nu se rulează în fluxul ăsta. Dacă matricea se reface (dispută rezolvată, `stale_pick`), trimiți cu `--slug=S`.",
  f"{B} push-markets --pipeline=data/pipeline/<data>", "`missing.markets` e gol."),
 ("subq", "A doua opinie SubQ", "subq", "Pasul 3c-ter", "scriptul (doar la rulările cu `--with-subq`)",
  f"`{W} scripts/subq.js ask --detail={T}/detail.json --external=data/external/scores24-<data>.json`\nRulează-l **în fundal** (`run_in_background`): la ferestre mari trece de 10 minute. Fiecare meci se salvează pe loc, deci o rulare întreruptă se reia cu aceeași comandă. Trimite datele fără cote și fără pick-uri la SubQ Snap și Savant (specs/003-subq-advisory). Un model care nu răspunde rămâne `unavailable`, cu motivul: nu completezi nimic și spui utilizatorului. Jumătate din meciuri primesc opinia în dosar, restul sunt control. **Nu** deschizi și nu pui în prompturi fișierele din `data/subq/`. Se face **o singură dată, înainte de runda 1**.",
  f"{B} push-detail --detail={T}/detail.json --subq", "`next` nu mai cere `subq`."),
 ("council-r1", "Consiliu, runda 1", "council1", "Pasul 3c-ter", "3 subagenți (c1, c2, c3), independenți",
  f"**Locul tău, primul lucru:** `{B} seat --role=council --seat=cN --name=\"<numele tău>\"`. Secretul primit e doar al tău: îl dai în `--agent=` și **nu** îl scrii în fișiere, în răspuns sau în prompturi. Orchestratorul nu rulează `seat`. Agent căzut: cel nou preia cu `--takeover-reason=\"…\"`, iar tot ce trimisese locul nu mai numără și se reface.\n\nFiecare membru primește doar dosarul lui (`{B} dossier --role=council --round=1 --member=cN --agent=<secret>`, apoi același cu `--paths`), fără cote. Cel mult 2 pick-uri pe meci (rezultat + goluri), șansă ≥ 75%, argument din cifre. Fără pick: `no_pick_reason`. Pornește-i **unul câte unul**. Orchestratorul nu scrie în locul lor.",
  f"{B} post council --round=1 --agent=<secret> --file=- <<'EOF'\n<JSON-ul din „Forma cererii”>\nEOF", "3 poziții pe fiecare meci."),
 ("council-r2", "Consiliu, runda 2", "council2", "Pasul 3c-ter (discuția)", "aceiași 3 subagenți",
  f"Același membru, același secret. Dosarul rundei 2 (`--round=2`) conține pozițiile rundei 1. Fiecare păstrează, schimbă sau renunță (`action`, `dropped[]` cu motiv), răspunzând argumentelor.",
  f"{B} post council --round=2 --agent=<secret> --file=- <<'EOF'\n<JSON-ul din „Forma cererii”>\nEOF", "3 poziții finale pe fiecare meci cu date."),
 ("shortlist", "Lista scurtă", "shortlist", "Pasul 3c-ter (lista scurtă)", "scriptul",
  "Lista o compune comanda din pozițiile rundei 2, cu cotele din matrice și filtrele serverului (rotație, motor, scores24/FotMob). Nu o edita de mână și nu rula `council.js`.",
  f"{B} push-shortlist --report={T}/report.json --external=data/external/scores24-<data>.json --pipeline=data/pipeline/<data> --detail={T}/detail.json", "Serverul acceptă lista (verifică 3/3, praguri, plafoane, cote)."),
 ("validate", "Validarea datelor", "validation", "Pasul 3d, etapa 1", "3 subagenți (v1, v2, v3)",
  f"**Locul tău, primul lucru:** `{B} seat --role=validator --seat=vN --name=\"<numele tău>\"`. Secretul primit e doar al tău: îl dai în `--agent=` și **nu** îl scrii în fișiere, în răspuns sau în prompturi. Orchestratorul nu rulează `seat`. Agent căzut: cel nou preia cu `--takeover-reason=\"…\"`, iar tot ce trimisese locul nu mai numără și se reface.\n\nFiecare validator primește doar dosarul lui (`{B} dossier --role=validator --member=vN --agent=<secret>`: slug, echipe, ligă, ora și `ours` = datele pașilor, fără pick-uri sau voturi) și reia **toate** cele 9 surse. `sources_checked` = doar ce a deschis. Disputele `blocking` le lămurești din sursa primară și trimiți `post resolution` cu `source_url`. `stale_pick` se închide doar cu `push-markets --slug=S` și `push-shortlist` refăcute.",
  f"{B} post validation --slug=<slug> --agent=<secret> --file=- <<'EOF'\n<JSON-ul din „Forma cererii”>\nEOF", "Fiecare meci de pe listă e `validated`."),
 ("vote", "Vot orb", "vote", "Pasul 3d, etapa 2", "3 subagenți (a1, a2, a3)",
  f"**Locul tău, primul lucru:** `{B} seat --role=voter --seat=aN --name=\"<numele tău>\"`. Secretul primit e doar al tău: îl dai în `--agent=` și **nu** îl scrii în fișiere, în răspuns sau în prompturi. Orchestratorul nu rulează `seat`. Agent căzut: cel nou preia cu `--takeover-reason=\"…\"`, iar voturile locului pe meciurile încă nedezvăluite se refac; cele de pe meciurile cu 3 voturi rămân și numără (votezi doar ce cere `next`).\n\nVotantul primește doar `{B} dossier --role=voter --member=aN --agent=<secret> --slug=<slug>` (și cu `--paths`) (nu lista, nu pick-urile, nu celelalte voturi). Probabilitate pentru fiecare cheie din `grid`, `dossier_sha256` din dosar, `rationale`. Subagent nou pe votant; orchestratorul nu votează.",
  f"{B} post vote --slug=<slug> --agent=<secret> --file=- <<'EOF'\n<JSON-ul din „Forma cererii”>\nEOF", "3 voturi valide pe fiecare meci validat."),
 ("decide", "Decizia", "decide", "Pasul 3d, etapa 3", "serverul",
  "Nu calcula și nu corecta nimic: decizia e a serverului.", f"{B} decide", "`report` arată un verdict pe fiecare rând."),
 ("slips", "Bilete", "slips", "Aceeași măsură de valoare, Miză și bankroll", "agentul, din decizie",
  f"Biletele le compune comanda din decizia serverului (valoare, apoi buildere cu ținta 1.5–1.6, min. 3 leguri pe piețe diferite, motive din date). Nu adăuga legs și nu schimba cifre:\n`{B} compose-slips --detail={T}/detail.json --external=data/external/scores24-<data>.json --out={T}/slips.json`\nZero bilete e un rezultat valid. Utilizatorul vrea **toate opțiunile de bilete**, nu doar lista scurtă (care dă cu 5 meciuri la vot un singur builder). După trimitere rulezi `{B} slip-options --report={T}/report.json --external=data/external/scores24-<data>.json --pipeline=data/pipeline/<data> --detail={T}/detail.json --markdown` și prezinți cele 5 tabele: 1 biletele publicate (votate), 2 toate pariurile care au trecut de consiliu, 3 buildere în ținta 1.5–1.6, 4 aproape de țintă, 5 duble. Aceeași linie (ex. Peste 1.5) și același meci pot reapărea în bilete diferite; într-un bilet meciurile sunt diferite. Doar Tabelul 1 a trecut prin validatori și vot orb; restul sunt alternative marcate „fără vot orb”, nu se trimit serverului. După trimitere execuți **imediat** `/speckit-bets-present`, înainte să te oprești.",
  f"{B} post slips --file={T}/slips.json", "Serverul publică biletele."),
 ("present", "Prezentare", None, "Pasul 4", "orchestratorul",
  f"Dacă `takeovers` nu e gol, spune-o prima, cu loc și motiv. Citește `{B} report` și prezintă **doar** ce e acolo: tabelele `Ora (RO) | Liga | Meci`, motivele, respingerile cu motiv. Apoi rulezi `{B} slip-options --report={T}/report.json --external=data/external/scores24-<data>.json --pipeline=data/pipeline/<data> --detail={T}/detail.json --markdown` (raportul zilei, `src/bot/dayReport.js`; exportul integral e în `data/reports/<data>/`) și prezinți toate secțiunile și cele 5 tabele (1 biletele votate, 2 toate pariurile eligibile, 3 buildere în ținta 1.5–1.6, 4 aproape de țintă, 5 duble), nu doar lista scurtă; spui care sunt votate și care nu.",
  f"{B} report", "Utilizatorul a primit tabelele."),
 ("alerts", "Bilet pus și alerte", "alert", "Pasul 5", "orchestratorul",
  "`placed` așteaptă utilizatorul: nu-l inventa. După ce confirmă cotele și miza: `post placed --slip=N`, apoi câte o alertă pe leg cu `baseline` din ce ai citit la analiză (echipa FotMob, cote, status). Programează reverificările la `due_at`.",
  f"{B} post placed --slip=N --file={T}/placed.json\n{B} post alert --file={T}/alert.json", "Fiecare leg pus are alertă."),
 ("recheck", "Reverificare", "alert_check", "Pasul 5.2–5.4", "agentul",
  f"`{B} alerts-due`, apoi `alert-claim --alert=N`. Citește echipa oficială, cota și statusul; `observed.sources[]` = paginile deschise. Diferențele le calculează serverul. Trimiți verificarea (răspunsul are `attempt` și `shifts`), apoi emailul „[PredictBot] Reverificare …” din `shifts`, apoi `{B} alert-email --alert=N --check=<attempt> --message-id=<id>`.",
  f"{B} post alert-check --alert=N --file={T}/check.json", "Alerta e `done` și emailul a plecat."),
 ("settle", "Reglare", "result", "Pasul 5 (reglarea pe cifre)", "agentul",
  "Rezultat doar din statistica oficială PredictCamp (`settleCount`). Meci ne-FINISHED: `unresolved`. La final `close`.",
  f"{B} post result --slip=N --leg=N --file={T}/result.json", f"Toate legurile au rezultat; `{B} close` reușește."),
]

BODY = {
 "preflight": '{"sha256":"<din docs --show>","verdict":"CLEAN","findings":[],"checked":{"matches":["<fiecare slug din plan>"],"rules":["R1","R2","R3","R4","R5","R6","R7","R8"]}}\n// verdict: CLEAN | NOT_CLEAN (cu findings)',
 "council-r1": '{"member":"c1","slug":"…","rationale":"…","picks":[{"selection":"1X","prob":0.82,"argument":"…","evidence":[{"path":"/detail/sheet/own/home","value":45.2},{"path":"/detail/sheet/totals_goals/lines/2.5","value":0},{"path":"/…","value":"…"}]}]}\n// fără pick: "picks":[], "no_pick_reason":"…". O cerere pe membru și pe meci.',
 "council-r2": '{"member":"c1","slug":"…","rationale":"…","picks":[{"selection":"Under 3.5","prob":0.8,"argument":"…","action":"keep","evidence":[{"path":"/detail/sheet/own/home","value":45.2},{"path":"/detail/sheet/totals_goals/lines/2.5","value":0},{"path":"/…","value":"…"}]}],"dropped":[{"selection":"1X","reason":"…"}]}',
 "validate": '{"validator":"v1","sources_checked":["predictcamp_match","predictcamp_models","predictcamp_context","predictcamp_granular","predictcamp_corner_card_trends","predictcamp_team_stats","scores24","fotmob","news"],"data_checks":[{"field":"absences_home","ours":"…","found":"…","source":"fotmob","source_url":"https://…","severity":"blocking"}]}\n// `ours` = din dosarul de validator. Rezolvare: post resolution --slug=S, cu {"field":"…","found":"…","resolved_value":"…","source_url":"https://…"}',
 "vote": '{"voter":"a1","dossier_sha256":"<din dosar>","probs":{"1":0.62,"Under 3.5":0.81},"picks":["Under 3.5"],"reasons":[{"selection":"Under 3.5","argument":"…","evidence":[{"path":"/detail/sheet/own/home","value":45.2},{"path":"/detail/sheet/totals_goals/lines/2.5","value":0},{"path":"/…","value":"…"}]}],"evidence":[{"path":"/detail/sheet/own/home","value":45.2},{"path":"/detail/sheet/totals_goals/lines/2.5","value":0},{"path":"/…","value":"…"}],"rationale":"…"}\n// probs = fracții, câte una pe fiecare cheie din grid',
 "alerts": '// placed.json\n{"stake":50,"currency":"RON","legs":[{"leg_no":1,"placed_odds":1.3}]}\n// alert.json (slip_id, leg_no din `report`; lineup = ieșirea `bets.js lineup --external=… --slug=…`)\n{"slip_id":12,"leg_no":1,"baseline":{"lineup":null,"odds":{"1":1.4},"status":"TIMED"}}',
 "recheck": '{"agent_id":"recheck","verdict":"still_valid","rationale":"…","observed":{"lineup":{"lineup_type":"confirmed","home":{"formation":"4-3-3","starters":["…"]},"away":{"formation":null,"starters":["…"]}},"odds":{"1":1.42},"status":"TIMED","sources":[{"url":"https://…","at":"2026-12-13T17:05:00Z"}]}}\n// verdict: still_valid | warning | invalid | unpublished_lineup',
 "settle": '{"result":"won","official":{"score":"2-1"}}\n// won | lost | void | unresolved',
}
ALSO = {"validate": ["resolution"], "alerts": ["placed"], "settle": ["close"]}

SUBQ = {
 "docs": "Rulare cu SubQ (`--with-subq`): spec (`## Rulare cu SubQ`), plan și titlurile taskurilor `markets` și `council1` trebuie să aibă pasul `subq` (între matrice și consiliu) și regula că opinia e informativă. Nu are task propriu: serverul respinge etape noi. `bets.js docs` îl adaugă singur din starea rulării; dacă lipsește, documentele sunt incomplete.",
 "preflight": "Rulare cu SubQ: verifici că spec-ul, planul **și** titlurile taskurilor `markets` și `council1` pe fiecare meci au pasul `subq` (între matrice și consiliu, pas de client; nu are task propriu, serverul respinge etape noi) și că spec-ul îl descrie ca informativ. Lipsa lui din oricare e finding `blocking`, nu observație.",
 "detail": "Rulare cu SubQ: fișa de aici e baza pe care o primesc SubQ Snap și Savant, fără cote și fără pick-uri. Se retrimite cu `--subq` abia la pasul `subq`, nu acum.",
 "odds": "Rulare cu SubQ: SubQ nu primește cotele; ele rămân doar în matrice și în bilete.",
 "matrix": "Rulare cu SubQ: după matrice `next` cere `subq`, înainte de runda 1 a consiliului.",
 "shortlist": "Rulare cu SubQ: opinia SubQ nu intră în lista scurtă.",
 "decide": "Rulare cu SubQ: decizia nu folosește SubQ.",
 "slips": "Rulare cu SubQ: `compose-slips` adaugă la `cautions` un leg unde SubQ diferă ≥15pp de șansa noastră. Le citești și le prezinți; nu le ștergi și nu schimbi șansa.",
 "council-r1": "Unele meciuri au `/detail/sheet/subq` (SubQ Snap și Savant). Formează-ți **întâi** părerea din date, apoi compară; spune în `argument` unde diferi. E informativ: nu e dovadă (citirea de sub calea aceea e refuzată). `key_facts` trimit la căi reale: poți cita calea originală.",
 "council-r2": "Unde SubQ diferă de tine cu ≥15pp, răspunde cu o cifră din dosar sau schimbă pick-ul.",
 "validate": "Fiecare `data_issues` din `subq.savant` al meciului se verifică în sursa primară și intră în `data_checks` doar dacă se confirmă. `slate_notes` de tip `identity` / `anomaly` la fel.",
 "vote": "Unele dosare au `subq`: o a doua opinie, informativă. Votezi din date; nu e dovadă. Orchestratorul le dă tuturor votanților același text.",
 "present": "Rulare cu SubQ: adaugi ieșirea `node scripts/withSecrets.js node scripts/subq.js table` și câte meciuri au fost `unavailable`.",
 "settle": "Rulare cu SubQ: după rezultate rulezi `node scripts/withSecrets.js node scripts/subq.js report` și îl prezinți, cu mărimea eșantionului.",
}

PROOF = """- **Dovezi, nu afirmații.** `dossier … --paths --slug=<meci>` (mereu pe un singur meci, altfel ieșirea se taie) listează `cale⇥valoare`. Fiecare piață aleasă citează cel puțin 3 dovezi copiate de acolo, exact: căi diferite, minimum 2 cu valoare numerică; slug-ul, sursa, URL-ul și datele nu contează ca dovadă. Serverul le compară și refuză ce nu se potrivește. Ce nu e în dosar nu se scrie nici în `argument`.
- Pe fiecare piață: cel puțin o cifră care susține și, dacă există, cea mai puternică împotrivă (o spui în `argument`).
"""
ANALYSIS = {
 "docs": "Citește spec-ul și planul generate: fereastra, numărul de meciuri și ligile corespund cererii? Dacă nu, spune înainte de review.",
 "preflight": "Caută ce lipsește sau contrazice cererea, nu confirma din oficiu. Fiecare finding spune fișierul și ce trebuie schimbat.",
 "engine": "Citește `flags[]` pe fiecare meci: `exclude` scoate pick-ul motorului, `downgrade` îl coboară. Nu corecta raportul de mână.",
 "detail": "Pe fiecare meci: sursa granularului, forma pe teren, `own` (probabilitățile noastre, în %; λ sunt în `splits`) vs ensemble și piață (≥15pp = spune-o), cornere / cartonașe cu `eligible`.",
 "scores24": "Data din antet și ambele echipe se potrivesc. Extrage absențe, rotație, cota la zi; pick-urile lor nu se copiază.",
 "fotmob": "Verifică `lineup_type`, numărul de titulari (11+11) și indisponibilii. XI-ul ăsta e baza reverificării.",
 "news": "Pentru fiecare absență: titular sau rezervă, rol, sursa. Rotație = meciuri în 3–4 zile + schimbări anunțate.",
 "odds": "Fiecare cotă are sursă și oră. Compară casele; o diferență ≥5pp se notează.",
 "matrix": "Pe fiecare piață: sursele, `prob_eval` = minimul, EV, verdictul și motivul. O piață fără cotă rămâne `fara_cota`, nu dispare.",
 "council-r1": "Ordinea de judecată: 1) formă și formă pe teren; 2) `own` vs ensemble / Monte Carlo; 3) H2H; 4) granular (linie calibrată, n, interval); 5) oboseală și rotație (`/detail/teams/home|away/fatigue`: zile de pauză, meciuri în 14 zile, ultimul meci și competiția; `null` = necunoscut, nu odihnit); 6) absențe. Abia apoi alegi piața. Pe goluri: o linie extremă (Sub 4.5, Peste 0.5) trece aproape oricând și nu e dovadă. Ceri contextul cu `node scripts/goalsContext.js --detail=<detail.json> --pick=\"slug|Under 4.5\"`: forma pe teren, frecvența liniei la echipe și în ligă, H2H și media ligii, cu cifre. Propui linia pe care o susține contextul (`Cea mai strânsă linie susținută`), nu cea care doar trece pragul de șansă. Context obligatoriu pe meci, înainte de orice pick (6 întrebări, `node scripts/matchContext.js --detail=<detail.json> --external=data/external/scores24-<data>.json`): 1) cât valorează XI-ul față de adversar (`/fotmob/home|away/starters_market_value`); 2) ce formație joacă și cu ce formă pe teren; 3) ce meci a avut înainte (`/detail/teams/…/fatigue`); 4) ce meci urmează (`/detail/teams/…/next_match`); 5) ce miză are în competiție (`/detail/sheet/granular_sheet/table`); 6) ce miză are la următorul eveniment (`next_stake`: cupă europeană în ≤4 zile = rotație probabilă). Răspunsul fiecărei întrebări apare în `argument`; lipsa datelor se scrie „necunoscut”, nu se presupune. Echipă mare (lot ≥2×, clasament ≥8 poziții, goluri/meci ≥1 diferență) nu iese din listă din prudență sau fiindcă sursele nu se aliniază: ieșirea cere un motiv din context (rotație, absențe, miză la următorul), cu cifră.",
 "council-r2": "Răspunde fiecărui argument contrar din runda 1 cu o cifră din dosar; altfel schimbă sau renunță. Dezacord rămas după runda 2: poți face runda 3 (maxim 5): `dossier --role=council --round=3 …` și `post council --round=3 …`. O rundă numără doar dacă **toți 3** membrii trimit pe **toate** meciurile cu date (nu doar cel disputat); o rundă parțială e ignorată. Lista scurtă folosește ultima rundă completă. Un pick pe goluri cu context `contradicts` sau `mixed` se apără cu o cifră din dosar sau se schimbă pe linia susținută de context. Context obligatoriu pe meci, înainte de orice pick (6 întrebări, `node scripts/matchContext.js --detail=<detail.json> --external=data/external/scores24-<data>.json`): 1) cât valorează XI-ul față de adversar (`/fotmob/home|away/starters_market_value`); 2) ce formație joacă și cu ce formă pe teren; 3) ce meci a avut înainte (`/detail/teams/…/fatigue`); 4) ce meci urmează (`/detail/teams/…/next_match`); 5) ce miză are în competiție (`/detail/sheet/granular_sheet/table`); 6) ce miză are la următorul eveniment (`next_stake`: cupă europeană în ≤4 zile = rotație probabilă). Răspunsul fiecărei întrebări apare în `argument`; lipsa datelor se scrie „necunoscut”, nu se presupune. Echipă mare (lot ≥2×, clasament ≥8 poziții, goluri/meci ≥1 diferență) nu iese din listă din prudență sau fiindcă sursele nu se aliniază: ieșirea cere un motiv din context (rotație, absențe, miză la următorul), cu cifră.",
 "shortlist": "Citește `excluded[]`: fiecare candidat scos are motiv. Prezinți și motivele. Dacă lista e aplecată spre linii extreme sau Sub (`node scripts/goalsContext.js --detail=… --shortlist=… --markdown`, `bias.biased`), o spui, cu contextul fiecărui pick pe goluri. Context obligatoriu pe meci, înainte de orice pick (6 întrebări, `node scripts/matchContext.js --detail=<detail.json> --external=data/external/scores24-<data>.json`): 1) cât valorează XI-ul față de adversar (`/fotmob/home|away/starters_market_value`); 2) ce formație joacă și cu ce formă pe teren; 3) ce meci a avut înainte (`/detail/teams/…/fatigue`); 4) ce meci urmează (`/detail/teams/…/next_match`); 5) ce miză are în competiție (`/detail/sheet/granular_sheet/table`); 6) ce miză are la următorul eveniment (`next_stake`: cupă europeană în ≤4 zile = rotație probabilă). Răspunsul fiecărei întrebări apare în `argument`; lipsa datelor se scrie „necunoscut”, nu se presupune. Echipă mare (lot ≥2×, clasament ≥8 poziții, goluri/meci ≥1 diferență) nu iese din listă din prudență sau fiindcă sursele nu se aliniază: ieșirea cere un motiv din context (rotație, absențe, miză la următorul), cu cifră.",
 "validate": "Câmp cu câmp: compari `ours` cu sursa deschisă de tine (scor, dată, absențe, cote, XI). Diferența care schimbă o probabilitate e `blocking`.",
 "vote": "Judeci fiecare cheie din grid din date, independent: probabilitate, apoi motivele pe ce alegi. Nu rotunji spre ce pare «sigur». Context obligatoriu pe meci, înainte de orice pick (6 întrebări, `node scripts/matchContext.js --detail=<detail.json> --external=data/external/scores24-<data>.json`): 1) cât valorează XI-ul față de adversar (`/fotmob/home|away/starters_market_value`); 2) ce formație joacă și cu ce formă pe teren; 3) ce meci a avut înainte (`/detail/teams/…/fatigue`); 4) ce meci urmează (`/detail/teams/…/next_match`); 5) ce miză are în competiție (`/detail/sheet/granular_sheet/table`); 6) ce miză are la următorul eveniment (`next_stake`: cupă europeană în ≤4 zile = rotație probabilă). Răspunsul fiecărei întrebări apare în `argument`; lipsa datelor se scrie „necunoscut”, nu se presupune. Echipă mare (lot ≥2×, clasament ≥8 poziții, goluri/meci ≥1 diferență) nu iese din listă din prudență sau fiindcă sursele nu se aliniază: ieșirea cere un motiv din context (rotație, absențe, miză la următorul), cu cifră.",
 "decide": "Citește verdictele și `panel_suggestions`; nu le schimba.",
 "slips": "Verifică pe fiecare leg că motivele sunt cifre din date și că `cautions` spune ce e împotrivă, inclusiv expunerea dublă. Pe un leg de goluri verifică `context goluri` (pro) și cautions `linie extremă` / `context goluri contradicts`: dacă linia e extremă, spui care e linia strânsă susținută de context.",
 "present": "Pe fiecare piață aleasă: cifrele pro și contra, voturile pe versiuni și rundele, din `history --slug=<meci>`. Pe goluri arăți și tabelul `goalsContext.js --markdown` (context pe pick, cea mai strânsă linie susținută) și, dacă `bias.biased`, avertismentul că lista e aleasă de pragul de șansă, nu de context. Context obligatoriu pe meci, înainte de orice pick (6 întrebări, `node scripts/matchContext.js --detail=<detail.json> --external=data/external/scores24-<data>.json`): 1) cât valorează XI-ul față de adversar (`/fotmob/home|away/starters_market_value`); 2) ce formație joacă și cu ce formă pe teren; 3) ce meci a avut înainte (`/detail/teams/…/fatigue`); 4) ce meci urmează (`/detail/teams/…/next_match`); 5) ce miză are în competiție (`/detail/sheet/granular_sheet/table`); 6) ce miză are la următorul eveniment (`next_stake`: cupă europeană în ≤4 zile = rotație probabilă). Răspunsul fiecărei întrebări apare în `argument`; lipsa datelor se scrie „necunoscut”, nu se presupune. Echipă mare (lot ≥2×, clasament ≥8 poziții, goluri/meci ≥1 diferență) nu iese din listă din prudență sau fiindcă sursele nu se aliniază: ieșirea cere un motiv din context (rotație, absențe, miză la următorul), cu cifră.",
 "alerts": "Baseline = exact ce s-a citit la analiză (XI, cote, status).",
 "recheck": "Compari XI-ul oficial cu baseline-ul, cota și statusul; verdictul se sprijină pe `shifts`, cu sursele deschise. Riscul de echipă se judecă pe orice piață, nu doar 1X2: rulezi `node scripts/lineupRisk.js --selection=\"…\" --baseline=<alert.json> --observed=<check.json>`. Rotație ≥5 la oricare echipă = risc ridicat și pe goluri; spui primul rând „RISC RIDICAT”, cu cine, câte schimbări și formația de atunci și de acum. Cashout doar dacă `cashout.suggest` și verificat cu `cashoutVerdict` (oferta casei ≥ valoarea corectă); altfel spui riscul, fără cashout.",
 "settle": "Numai statistica oficială; diferența față de alte surse se raportează.",
}

# FootyStats (spec 004): ce face fiecare pas cu datele, ca să nu scape nicăieri.
FS = {
 "detail": "`footystats` din fișă: xG pre-meci (doar `verified: true` intră în calcule), PPG, potențiale, formă 5/6/10 (venue = terenul echipei), lot estimativ. E informație pre-meci, **fără cote**; lotul estimativ e XI-ul din ultimul meci (`estimated: true`), nu echipa oficială.",
 "odds": "Cotele FootyStats sunt prețuri reale pe case (bet365, Pinnacle, cea mai bună), fiecare cu ora citirii ei; media caselor e doar referință și nu se trimite. Ajung doar aici și în matrice.",
 "matrix": "FootyStats (`footystats_xg`, `footystats_potentials`) doar coboară probabilitatea și nu numără la „≥ 2 surse\"; `FOOTYSTATS_*` din motive explică dezacordul. Etapa `footystats` e opțională, cu starea ei în `index.json`.",
 "subq": "SubQ primește și `/detail/sheet/footystats/…` (fără cote), ca restul fișei.",
 "council-r1": "`/detail/sheet/footystats/…`: `prematch.xg` (cu `verified`), `prematch.ppg`, `prematch.potentials`, `form.home|away[]` și `estimated_lineup.home|away` (cu `caveats[]`). Citează-le la fel ca pe restul căilor. xG-ul și potențialele sunt ale furnizorului, nu o piață; lotul estimat nu e echipa oficială.",
 "council-r2": "Dacă un argument contrar vine din xG, PPG sau lotul estimat, răspunde cu cifra din `/detail/sheet/footystats/…`.",
 "validate": "FootyStats nu e sursă obligatorie (`sources_checked` rămâne cu cele 9); dacă `footystats.estimated_lineup` contrazice echipa oficială găsită, spui în `data_checks`.",
 "vote": "Dosarul poate avea `/detail/sheet/footystats/…`: xG pre-meci, formă pe teren, lot estimativ. Sunt date, nu cote; citează căile ca pe restul dovezilor.",
 "alerts": "Fără XI FotMob, baseline-ul vine din lotul estimativ: `bets.js lineup --external=… --slug=… --footystats=data/external/footystats-<data>.json` (`lineup_type: last_xi`, `estimated: true`).",
 "recheck": "Cu baseline estimat (`estimated: true`) rotația ≥5 exclude doar față de echipa **oficială** (`confirmed`); față de una `predicted` e `watch`.",
}

# Builderele PredictCamp (spec 006): doar unde intră, unde ies și unde se reglează.
BUILDERS = {
 "detail": "`matchDetail` ia și builderele PredictCamp, în `detail-builders.json`, separat de `detail.json` (cu motiv când lipsesc). Rămân locale: nu dai calea fișierului consiliului, validatorilor sau votanților, iar serverul și SubQ nu îl primesc.",
 "slips": "Builderele PredictCamp nu intră în bilete și nu completează un bilet scurt: nu au trecut prin vot.",
 "present": "Secțiunea 11 (builderele PredictCamp) se arată întreagă, după bilete și separat de ele: cu EV-ul negativ, cu „nevalidat încă” și cu meciurile fără builder. Nu le numi recomandări și nu socoti „de acord” drept confirmare. Dacă fișa e veche, recitește-le întâi: `%s scripts/builders.js collect --detail=%s/detail.json`." % (W, T),
 "settle": "Builderele PredictCamp se reglează separat, local: `%s scripts/builders.js settle`. Arată declarat față de observat, cu mărimea eșantionului; diferențele față de `builder.result` se raportează." % W,
}
# Modelele comune ProphitBet (spec 008): ancoratele conțin cota, deci rămân în afara rolurilor oarbe.
LAB = {
 "detail": "`matchDetail` scrie și laboratorul ProphitBet, în două locuri: `detail-lab.json` (tot blocul, cu modelele ancorate la cotă) și `/detail/sheet/lab` (doar mediana modelelor fără cotă). **Nu dai calea `detail-lab.json` consiliului, validatorilor, votanților sau SubQ**: ancoratele conțin cota.",
 "matrix": "`market_lab` = mediana modelelor ProphitBet ancorate la cotă: la nivelul pieței, fără avantaj sigur. Lângă `market` doar coboară și nu numără la „≥ 2 surse”; fără piață numără ca o sursă. `LAB_INDEPENDENT_DISAGREES` e notă: nu schimbă șansa.",
 "subq": "SubQ primește din laborator doar `/detail/sheet/lab` (modelele fără cotă), niciodată `detail-lab.json`.",
 "council-r1": "`/detail/sheet/lab/median` e mediana unor modele fără cotă, mai slabe decât piața: context pe 1X2, nu argument principal. `covered: false` = liga nu e acoperită, nu un semnal.",
 "validate": "Laboratorul ProphitBet nu e sursă obligatorie și nu e o sursă independentă pentru verificarea datelor.",
 "vote": "`/detail/sheet/lab` e semnal informativ din modele fără cotă, mai slabe decât piața; nu decide singur un vot.",
 "slips": "Motivele `lab:` spun doar unde modelele fără cotă ies din zgomot față de piață. Nu le prezinți ca avantaj.",
 "present": "Laboratorul ProphitBet se arată cu `notice`-ul lui: ancoratele „la nivelul pieței, fără avantaj sigur”, independentele „semnal, sub piață”. Nu spui că bat piața și nu socoti `market_lab` drept confirmare lângă piață.",
}
# Predicțiile celor 7 boți (spec 011): informative; la măsurare nu s-a găsit informație peste preț. Fișierul întreg conține prețul.
_BOTS_BLIND = "`/detail/sheet/bots` arată șansele 1/X/2 ale celor 7 boți PredictBot, fără preț, și câți au aceeași direcție. Întâi îți formezi părerea din date, abia apoi te uiți la ele. Nu e dovadă (`bets.js post` refuză căile de sub el) și nu schimbă singur o șansă: boții folosesc aceleași modele, deci 7 din 7 nu sunt 7 păreri independente. Unde te contrazic, recitești datele, nu te aliniezi."
BOTS = {
 "detail": "`matchDetail` scrie și predicțiile celor 7 boți PredictBot, în `detail-bots.json` (din fișierele crawler-ului; dacă lipsește vreunul, toți se calculează pe loc). `push-detail` pune în dosar doar `/detail/sheet/bots`: șansele fără preț, acordul și media. **Nu dai calea `detail-bots.json` consiliului, validatorilor, votanților sau SubQ**: are prețul, valoarea și EV-ul. Dacă lipsesc, refaci înainte de runda 1: `%s scripts/bots.js collect --detail=%s/detail.json`, apoi `push-detail --resend`. O lipsă nu oprește pasul." % (W, T),
 "council-r1": _BOTS_BLIND,
 "council-r2": "`/detail/sheet/bots` rămâne informativ: acordul boților nu e argument în discuție și nu se citează ca dovadă.",
 "validate": "`/detail/sheet/bots` nu e sursă obligatorie și nu confirmă date: e calculat din aceleași modele. Nu deschizi o dispută pe el.",
 "vote": _BOTS_BLIND,
 "slips": "Predicțiile boților nu aleg și nu scot un leg; nu completezi un bilet din ele.",
 "present": "Secțiunea 12 (predicțiile boților) se arată mereu, cu nota ei „informativ, nu schimbă alegerea”: tabelul pe meci (acord N din 7, direcție, medie, preț) și cel pe bot (alegere, 1/X/2, încredere, valoare, EV). Meciurile fără predicții rămân, cu motivul. Nu numi acordul confirmare și nu spui că boții bat piața: la măsurare nu s-a găsit informație peste preț.",
}
for _k, _v in [*FS.items(), *BUILDERS.items(), *LAB.items(), *BOTS.items()]:
    ANALYSIS[_k] = (ANALYSIS.get(_k, "") + ("\n\n" if _k in ANALYSIS else "") + _v).strip()

RULES = """## Reguli care nu se negociază

- Forma API de aici are prioritate față de SKILL.md: agenții **nu** scriu fișierele `council-*`, `review-*`, `vote-*`, `picks-*` din `data/external`, iar `reviewPanel.js` și `council.js` nu se rulează. SKILL.md spune doar cum judeci.
- Subagenții pornesc unul câte unul, chiar dacă SKILL.md spune „în paralel”.
- Retrimiți un pas deja acceptat (date corectate, sursă revenită) cu `push-… --slug=S`.
- Sursa nu răspunde sau n-are buget: `bets.js step --slug=S --step=<pas> --status=failed|blocked_budget --reason="…"` (doar pașii pe meci).

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Pagina nu există: `unavailable`, din fișier, cu paginile deschise.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.
"""

def desc(i, title, step):
    when = f"cere pasul `{step}`" if step else "ajunge la el"
    return f"/bets pasul {i:02d}: {title}. Folosește când rularea /speckit-bets-run {when}; nu pentru întrebări despre un singur meci."

def command(i, s):
    name, title, step, section, who, how, send, done = s
    steps = ([step] if step else []) + ALSO.get(name, [])
    before = f"`{B} next` arată pasul {' sau '.join(f'`{x}`' for x in steps)}. Dacă arată altceva, fă întâi pasul acela." if steps else "Fără precondiții de server."
    analysis = f"\n## Analiza\n\n{ANALYSIS[name]}\n" + (PROOF if name in ("council-r1", "council-r2", "vote") else "") if name in ANALYSIS else ""
    keep = '\n- Un singur subagent pe loc, pentru toate meciurile; îl reiei cu `SendMessage` (runda 2, revalidare, vot nou). Un agent nou înseamnă preluare și reface ce trimisese locul (la vot: doar meciurile nedezvăluite).\n' if name in ("council-r1", "council-r2", "validate", "vote") else ""
    if name in SUBQ:
        analysis += f"\n## Rulări cu SubQ\n\n{SUBQ[name]}\n"
    body = f"\n## Forma cererii\n\n```jsonc\n{BODY[name]}\n```\n" if name in BODY else ""
    return f"""---
description: "{desc(i, title, step)}"
---

# Pasul {i:02d}: {title}

$ARGUMENTS

**Cine:** {who}. **Regulile de judecată:** `{S}`, {section}. **Contractul:** `{C}/contract.md`; forma cererii în `{C}/schemas/`.

## Precondiție

{before}

## Ce faci

{how}
{keep}{analysis}{body}
## Trimite

```bash
{send}
```

(`{W} scripts/bets.js …`: prefixul ia cheile de pe server.)

## Gata când

{done} Verifică pe server cu `{B} status` sau `next`, nu din memorie.

{RULES}"""

names = []
for i, s in enumerate(SLICES):
    (ROOT / "commands" / f"speckit.bets.{s[0]}.md").write_text(command(i, s))
    names.append((s[0], desc(i, s[1], s[2]).replace("`", "")))

order = "\n".join(f"| `{x}` | `/speckit-bets-{s[0]}` |" for s in SLICES for x in ([s[2]] if s[2] else ["—"]) + ALSO.get(s[0], []))
(ROOT / "commands" / "speckit.bets.run.md").write_text(f"""---
description: "Fluxul /bets complet, impus de server: bilete de pariuri cu fiecare pas salvat. Folosește când utilizatorul cere /speckit-bets-run sau bilete prin Spec Kit; pentru simplu /bets rămâne skill-ul `bets` până la trecere."
---

# /bets în Spec Kit

$ARGUMENTS

Tu ești orchestratorul. Ordinea o dă serverul, nu tu.

1. Fără rulare activă (`.bets/active-run.json`): `/speckit-bets-matchlist`. O rulare veche publicată rămâne deschisă (`--run=N`): deschizi direct alta.
2. Buclă: `{B} next` → deschide slice-ul pasului (tabelul de jos) → execută-l integral → repetă.
3. După `slips` rulezi `/speckit-bets-present`. Te oprești doar când `next` e gol sau singurele sarcini au `waits_owner: true`. Alertele nescadente se programează.
4. Renunțarea se face doar la cererea utilizatorului: `{B} abandon --reason="…"`.
5. `--with-subq` (alias `--with-withsubq`): a doua opinie SubQ (specs/003-subq-advisory). Fără flag, nimic din SubQ nu rulează.
6. `--rerun=<YYYY-MM-DD>`: rerularea unei zile, **doar la cererea utilizatorului** (spec 004). Întâi `node scripts/withSecrets.js node scripts/bets.js rerun --date=<data> --reason=\"…\" --dry-run` și arăți ce se arhivează; apoi fără `--dry-run`. Rularea veche rămâne arhivată în `data/archive/<data>-run<N>/` și e abandonată (cu bilete publicate cere `--force`; dacă serverul refuză a doua rulare pe aceeași fereastră, `--abandon-first`; `--run=N` diferit de rularea activă cere `--replace-active`). Sursele de browser (scores24, FotMob, presă, cote la casă) se păstrează; `--fresh` le refă și pe ele și ignoră cache-ul FootyStats. Apoi pornești de la `docs` cu cererea veche (`.bets/runs/<N>/spec.md`).

Subagenții pornesc unul câte unul și niciunul cât rulează o suită de teste.

| pasul din `next` | slice |
|---|---|
{order}

{RULES}""")
names.append(("run", "Rulează tot fluxul /bets"))

cmds = "\n".join(f'    - name: speckit.bets.{n}\n      file: commands/speckit.bets.{n}.md\n      description: "{d}"' for n, d in names)
(ROOT / "extension.yml").write_text(f'''schema_version: "1.0"

extension:
  id: bets
  name: "Bets pipeline"
  version: "1.0.0"
  description: "Fluxul /bets ca slice-uri Spec Kit, cu fiecare pas salvat și impus de API-ul PredictCamp"
  author: predictbot
  license: MIT

requires:
  speckit_version: ">=0.2.0"

provides:
  commands:
{cmds}
''')
print(len(names))

def sync_opencode(repo):
    """Oglindește în .opencode ce s-a instalat pentru Claude.

    OpenCode citește `.claude/skills` doar ca fallback de compatibilitate; aici
    skill-urile stau nativ în `.opencode/skills`, iar slice-urile /bets devin
    comenzi cu numele cerut de flux: `/speckit-bets-run` etc.
    """
    oc = repo / ".opencode"
    skills_dst = oc / "skills"
    skills_dst.mkdir(parents=True, exist_ok=True)
    for src in sorted((repo / ".claude" / "skills").iterdir()):
        if not src.is_dir() or not (src / "SKILL.md").exists():
            continue
        dst = skills_dst / src.name
        if dst.exists():
            shutil.rmtree(dst)
        shutil.copytree(src, dst)
        for f in dst.rglob("*.md"):
            text = f.read_text()
            fixed = text.replace(".claude/skills/", ".opencode/skills/")
            if fixed != text:
                f.write_text(fixed)

    cmds_dst = oc / "commands"
    cmds_dst.mkdir(parents=True, exist_ok=True)
    for f in sorted((repo / ".specify" / "extensions" / "bets" / "commands").glob("speckit.bets.*.md")):
        name = f.stem.removeprefix("speckit.bets.")
        text = f.read_text().replace(".claude/skills/", ".opencode/skills/")
        (cmds_dst / f"speckit-bets-{name}.md").write_text(text)

if "--install" in sys.argv:
    repo = ROOT.parent.parent
    subprocess.run(["specify", "extension", "add", str(ROOT), "--dev", "--force"], cwd=repo, check=True)
    # Instalarea rescrie `scripts/` în `.specify/extensions/bets/scripts/`, care nu există: punem căile la loc.
    for f in [*repo.glob(".claude/skills/speckit-bets-*/SKILL.md"), *repo.glob(".specify/extensions/bets/commands/*.md")]:
        f.write_text(f.read_text().replace(".specify/extensions/bets/scripts/", "scripts/"))
    sync_opencode(repo)
