#!/usr/bin/env python3
"""Generează comenzile extensiei `bets` dintr-un singur tabel, ca toate să aibă același șablon.
După modificări: python3 extensions/bets/build.py && specify extension add extensions/bets --dev --force"""
import pathlib

ROOT = pathlib.Path(__file__).parent
B = "node scripts/withSecrets.js node scripts/bets.js"
W = "node scripts/withSecrets.js node"
S = ".claude/skills/bets/SKILL.md"
C = "specs/001-bets-pipeline/contracts"
T = ".bets/tmp"

# name, titlu, pasul din API (next), secțiunea SKILL, cine, instrucțiuni, comanda de trimitere, gata când
SLICES = [
 ("matchlist", "Lista de meciuri", None, "Pasul 1 (fereastra și slate-ul complet)", "orchestratorul",
  "Deschide rularea pe fereastra cerută de utilizator (ISO, cu fus). Lista o face serverul. `--slugs` doar dacă utilizatorul a dat el meciurile.",
  f"{B} open --from=<ISO> --to=<ISO>", "`status` arată rularea și toate meciurile din fereastră."),
 ("engine", "Motorul", "engine", "Pasul 1 și Pasul 2", "scriptul (fără judecată de agent)",
  f"Rulează motorul o singură dată, cu fereastra rulării:\n`{W} scripts/betslips.js --hours=<N> --hours-min=0 --markets=all > {T}/report.json`",
  f"{B} push-engine --report={T}/report.json", "`missing.engine` e gol."),
 ("detail", "Fișa completă și granular", "detail", "Pasul 1b și 1c", "scriptul + agentul pentru rezerva scores24",
  f"`{W} scripts/matchDetail.js --report={T}/report.json --all --out={T}/detail.json`\nPentru fiecare slug din `granular_needs_fallback`: extrage forma de pe scores24 (Pasul 1b) și rulează din nou cu `--scores24-form=`. Lab rulează mereu (`--no-lab` e interzis).",
  f"{B} push-detail --detail={T}/detail.json", "`missing.detail` e gol."),
 ("scores24", "scores24", "scores24", "Pasul 3a–3c", "agentul, în browser real, meci cu meci",
  f"Fiecare meci din rulare se deschide în browser. Scrie `data/external/scores24-<data>.json` cu ieșirea extractorului, întreagă. Pagină negăsită: `{{\"found\": false, \"reason\": \"…\", \"tried\": [\"url deschis\"]}}`.",
  f"{B} push-scores24 --external=data/external/scores24-<data>.json", "`missing.scores24` e gol."),
 ("fotmob", "FotMob", "fotmob", "Pasul 3 (FotMob)", "agentul, în browser real, meci cu meci",
  "Pune în intrarea meciului, sub `fotmob`, **toată** ieșirea lui `fotmob-extract.js` (cu `starters`): ea e baza de comparație la reverificare. Negăsit: `{\"ok\": false, \"reason\": \"…\", \"tried\": [url]}`.",
  f"{B} push-fotmob --external=data/external/scores24-<data>.json", "`missing.fotmob` e gol."),
 ("news", "Presă și lot", "news", "Pasul 3 (știri) și 3b", "agentul",
  "`news_summary`, `absences[]` și `rotation[]` în aceeași intrare. Fiecare absență și rotație are `source_url` deschis de tine. Fără nimic găsit: `news_reason`, cu ce ai căutat.",
  f"{B} push-news --external=data/external/scores24-<data>.json", "`missing.news` e gol."),
 ("odds", "Cote", "odds", "Pasul 2b, 2c și „Cotele de goluri”", "scripturile + agentul",
  f"Rulează `fiveDollarOdds.js` și `playerElo.js` pe lista scurtă. Cotele citite la casă în `data/external/odds-<data>.json`: `{{\"<slug>\": {{\"source\": \"…\", \"odds\": {{\"Under 3.5\": 1.45}}}}}}`; negăsite: `{{\"unavailable\": \"motiv\", \"tried\": [url]}}`.",
  f"{B} push-odds --report={T}/report.json --external=data/external/scores24-<data>.json --manual=data/external/odds-<data>.json", "`missing.odds` e gol."),
 ("matrix", "Matricea de piețe", "markets", "Pasul 3c+ și 3c-bis", "scriptul",
  "Rulează `matchPipeline.js` și `marketSelector.js --write` (vezi SKILL). Gate-ul trebuie să fie complet.",
  f"{B} push-markets --pipeline=data/pipeline/<data>", "`missing.markets` e gol."),
 ("council-r1", "Consiliu, runda 1", "council1", "Pasul 3c-ter", "3 subagenți (c1, c2, c3), independenți",
  f"Fiecare membru primește doar dosarul lui (`{B} dossier --role=council --round=1 --member=cN`), fără cote. Cel mult 2 pick-uri pe meci (rezultat + goluri), șansă ≥ 75%, argument din cifre. Fără pick: `no_pick_reason`. Pornește-i **unul câte unul**. Orchestratorul nu scrie în locul lor.",
  f"{B} post council --round=1 --file={T}/c1-<slug>.json", "3 poziții pe fiecare meci."),
 ("council-r2", "Consiliu, runda 2", "council2", "Pasul 3c-ter (discuția)", "aceiași 3 subagenți",
  f"Dosarul rundei 2 (`--round=2`) conține pozițiile rundei 1. Fiecare păstrează, schimbă sau renunță (`action`, `dropped[]` cu motiv), răspunzând argumentelor.",
  f"{B} post council --round=2 --file={T}/c1-<slug>.json", "3 poziții finale pe fiecare meci cu date."),
 ("shortlist", "Lista scurtă", "shortlist", "Pasul 3c-ter (lista scurtă)", "scriptul",
  "`council.js --merge --write` face lista (max 6 + 2). Nu o edita de mână.",
  f"{B} push-shortlist --council=data/external/council-<data>.json", "Serverul acceptă lista (verifică 3/3, praguri, plafoane, cote)."),
 ("validate", "Validarea datelor", "validation", "Pasul 3d, etapa 1", "3 subagenți (v1, v2, v3)",
  f"Fiecare validator primește doar slug, echipe, ligă, ora (`{B} dossier --role=validator`) și reia **toate** cele 9 surse. `sources_checked` = doar ce a deschis. Disputele `blocking` le lămurești din sursa primară și trimiți `post resolution` cu `source_url`. `stale_pick` se închide doar cu `matrix` și `shortlist` refăcute.",
  f"{B} post validation --slug=<slug> --file={T}/v1-<slug>.json", "Fiecare meci de pe listă e `validated`."),
 ("vote", "Vot orb", "vote", "Pasul 3d, etapa 2", "3 subagenți (a1, a2, a3)",
  f"Votantul primește doar `{B} dossier --role=voter --slug=<slug>` (nu lista, nu pick-urile, nu celelalte voturi). Probabilitate pentru fiecare cheie din `grid`, `dossier_sha256` din dosar, `rationale`. Subagent nou pe votant; orchestratorul nu votează.",
  f"{B} post vote --slug=<slug> --file={T}/a1-<slug>.json", "3 voturi valide pe fiecare meci validat."),
 ("decide", "Decizia", "decide", "Pasul 3d, etapa 3", "serverul",
  "Nu calcula și nu corecta nimic: decizia e a serverului.", f"{B} decide", "`report` arată un verdict pe fiecare rând."),
 ("slips", "Bilete", "slips", "Aceeași măsură de valoare, Miză și bankroll", "agentul, din decizie",
  "Compune biletele doar din rândurile acceptate de decizie: valoare întâi, apoi buildere (cotă țintă 1.5–1.7). `reasons[]` pe fiecare leg din date (`reviewPanel` / `pickReasons`), `cautions[]` cu ce e împotrivă. Zero bilete e un rezultat valid: trimite `{\"slips\": []}`.",
  f"{B} post slips --file={T}/slips.json", "Serverul publică biletele."),
 ("present", "Prezentare", None, "Pasul 4", "orchestratorul",
  f"Citește `{B} report` și prezintă **doar** ce e acolo: tabelele `Ora (RO) | Liga | Meci`, motivele, respingerile cu motiv.",
  f"{B} report", "Utilizatorul a primit tabelele."),
 ("alerts", "Bilet pus și alerte", "alert", "Pasul 5", "orchestratorul",
  "`placed` așteaptă utilizatorul: nu-l inventa. După ce confirmă cotele și miza: `post placed --slip=N`, apoi câte o alertă pe leg cu `baseline` din ce ai citit la analiză (echipa FotMob, cote, status). Programează reverificările la `due_at`.",
  f"{B} post alert --file={T}/alert.json", "Fiecare leg pus are alertă."),
 ("recheck", "Reverificare", "alert_check", "Pasul 5.2–5.4", "agentul",
  f"`{B} alerts-due`, apoi `alert-claim --alert=N`. Citește echipa oficială, cota și statusul; `observed.sources[]` = paginile deschise. Diferențele le calculează serverul. Apoi emailul, iar `email_message_id` intră în verificare.",
  f"{B} post alert-check --alert=N --file={T}/check.json", "Alerta e `done` și emailul a plecat."),
 ("settle", "Reglare", "result", "Pasul 5 (reglarea pe cifre)", "agentul",
  "Rezultat doar din statistica oficială PredictCamp (`settleCount`). Meci ne-FINISHED: `unresolved`. La final `close`.",
  f"{B} post result --slip=N --leg=N --file={T}/result.json", f"Toate legurile au rezultat; `{B} close` reușește."),
]

RULES = """## Reguli care nu se negociază

- Fiecare meci din rulare trece prin pas. Nu există „sar peste”, „exclud” sau „destul”.
- Sursa nu răspunde: trimiți `unavailable` cu paginile deschise, ori `failed` / `blocked_budget` cu motivul. Meciul apare blocat în raport.
- Serverul refuză (`SCHEMA_INVALID`, `STEP_OUT_OF_ORDER`, …): repari cauza. Nu schimbi datele ca să treacă.
- Nu completezi din memorie și nu scrii în locul altui agent.
- API-ul nu răspunde: te oprești și spui. Nu există variantă locală.
"""

def command(i, s):
    name, title, step, section, who, how, send, done = s
    before = f"`{B} next` trebuie să arate pasul `{step}`. Dacă arată altceva, fă întâi pasul acela." if step else "Fără precondiții de server."
    return f"""---
description: "/bets pasul {i:02d}: {title}"
---

# Pasul {i:02d}: {title}

$ARGUMENTS

**Cine:** {who}. **Regulile de judecată:** `{S}`, {section}. **Contractul:** `{C}/contract.md`; forma cererii în `{C}/schemas/`.

## Precondiție

{before}

## Ce faci

{how}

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
    names.append((s[0], f"/bets pasul {i:02d}: {s[1]}"))

order = "\n".join(f"| `{s[2] or '—'}` | `/speckit-bets-{s[0]}` |" for s in SLICES)
(ROOT / "commands" / "speckit.bets.run.md").write_text(f"""---
description: "Rulează tot fluxul /bets, pas cu pas, dictat de server"
---

# /bets în Spec Kit

$ARGUMENTS

Tu ești orchestratorul. Ordinea o dă serverul, nu tu.

1. Fără rulare activă (`.bets/active-run.json`): `/speckit-bets-matchlist`.
2. Buclă: `{B} next` → deschide slice-ul pasului (tabelul de jos) → execută-l integral → repetă.
3. Te oprești doar când `next` e gol sau singurele sarcini au `waits_owner: true`. Alertele nescadente se programează.
4. Renunțarea se face doar la cererea utilizatorului: `{B} abandon --reason="…"`.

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
