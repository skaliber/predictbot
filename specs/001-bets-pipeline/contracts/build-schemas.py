"""Generează schemas/*.json (JSON Schema draft 2020-12). Rulează: python3 build-schemas.py"""
import json, pathlib
out = pathlib.Path(__file__).with_name("schemas"); out.mkdir(exist_ok=True)
S = {"type": "string", "minLength": 1}
T = {"type": "string", "format": "date-time"}
P = {"type": "number", "minimum": 0, "maximum": 1}
ODDS = {"type": "number", "anyOf": [{"const": 0}, {"exclusiveMinimum": 1}]}
URL = {"type": "string", "pattern": "^https?://"}
INT = {"type": "integer", "minimum": 0}
ANY = {"type": "object"}
NUL = lambda s: {"anyOf": [s, {"type": "null"}]}
def obj(req, props, extra=False, **kw):
    return {"type": "object", "required": req, "properties": props, "additionalProperties": extra, **kw}
def arr(item, **kw): return {"type": "array", "items": item, **kw}
def enum(*v): return {"enum": list(v)}
ATTEMPT = obj(["url", "at"], {"url": URL, "http_status": NUL({"type": "integer"}), "at": T, "note": S})
TEAM = enum("home", "away")
NAMES = arr(S)
LINEUP = obj(["lineup_type", "home", "away"], {"lineup_type": enum("last_xi", "predicted", "confirmed", "unknown"),
    "home": obj(["starters"], {"formation": NUL(S), "starters": NAMES}, True),
    "away": obj(["starters"], {"formation": NUL(S), "starters": NAMES}, True)}, True)
FATIGUE = obj(["rest_days", "matches_last_14d", "last_match"], {"rest_days": NUL({"type": "number", "minimum": 0}),
    "matches_last_14d": NUL(INT), "last_match": NUL(obj(["date", "match", "competition"], {"date": S, "match": S, "competition": {"type": "string"}}, True))}, True)
TEAMEV = obj(["form_last10", "season", "last10", "fatigue", "trends"], {"form_last10": NUL({"type": "string"}), "season": NUL(ANY),
    "last10": NUL(ANY), "fatigue": FATIGUE, "trends": arr({"type": "string"}, maxItems=8)}, True)
schemas = {
 "run": obj(["idempotency_key", "window_from", "window_to", "flow_version", "code_sha"],
   {"idempotency_key": S, "window_from": T, "window_to": T, "flow_version": S, "code_sha": S, "scope_slugs": arr(S, minItems=1)}),
 "step": obj(["agent_id", "status", "schema_version"], {"agent_id": S, "status": enum("ok", "unavailable", "blocked_budget", "failed"),
   "schema_version": S, "payload": ANY, "reason": S, "attempts": arr(ATTEMPT, minItems=1), "sources": arr(ATTEMPT)},
   allOf=[{"if": {"properties": {"status": {"const": "ok"}}}, "then": {"required": ["payload"]}, "else": {"required": ["reason"]}},
          {"if": {"properties": {"status": {"const": "unavailable"}}}, "then": {"required": ["attempts"]}}]),
 "step-engine": obj(["tier", "excluded", "flags"], {"tier": NUL(S), "excluded": {"type": "boolean"},
   "pick": NUL(obj(["selection", "prob"], {"selection": S, "prob": P, "odds": NUL(ODDS)}, True)),
   "flags": arr(obj(["code", "severity"], {"code": S, "severity": enum("exclude", "downgrade", "note")}, True))}, True),
 "step-detail": obj(["granular_source", "sheet"], {"granular_source": enum("predictcamp", "scores24", "missing"), "sheet": ANY,
   "teams": obj(["home", "away"], {"home": NUL(TEAMEV), "away": NUL(TEAMEV)})}, True),
 "step-scores24": obj(["url", "match_date", "raw"], {"url": URL, "match_date": {"type": "string", "format": "date"},
   "odds_1x2": NUL(arr(ODDS, minItems=3, maxItems=3)), "picks": arr(ANY), "editor_pick": NUL(ANY), "news": arr({}), "raw": ANY}, True),
 "step-fotmob": obj(["url", "kickoff_utc", "home_name", "away_name", "lineup", "raw"],
   {"url": URL, "kickoff_utc": T, "home_name": S, "away_name": S, "lineup": LINEUP, "unavailable": arr(ANY), "raw": ANY}, True),
 "step-news": obj(["absences", "rotation", "summary"], {"summary": S,
   "absences": arr(obj(["team", "player", "status", "key", "source_url"], {"team": TEAM, "player": S, "status": enum("out", "doubtful", "returned"), "key": {"type": "boolean"}, "source_url": URL})),
   "rotation": arr(obj(["team", "level", "source_url"], {"team": TEAM, "level": enum("partial", "heavy"), "changes": INT, "source_url": URL}))}),
 "step-odds": obj(["offers"], {"offers": arr(obj(["bookmaker", "selection", "odds", "at"], {"bookmaker": S, "selection": S, "odds": ODDS, "url": NUL(URL), "at": T})),
   "bet365": NUL(ANY), "playerelo": NUL(ANY)}),
 "markets": obj(["agent_id", "rows"], {"agent_id": S, "rows": arr(obj(["selection", "prob_by_source", "prob_eval", "odds", "verdict", "reason"],
   {"selection": S, "prob_by_source": {"type": "object", "additionalProperties": P}, "prob_eval": NUL(P), "odds": ODDS,
    "odds_source": NUL(S), "ev": NUL({"type": "number"}), "verdict": enum("candidat_valoare", "candidat_sigur", "fara_cota", "respins", "neevaluat"), "reason": {"type": "string"}}), minItems=1)}),
 "council": obj(["member", "slug", "rationale", "picks"], {"member": enum("c1", "c2", "c3"), "slug": S, "rationale": S,
   "picks": arr(obj(["selection", "prob", "argument"], {"selection": S, "prob": {**P, "minimum": 0.75}, "argument": S, "action": enum("keep", "change", "add")}), maxItems=2),
   "dropped": arr(obj(["selection", "reason"], {"selection": S, "reason": S})), "no_pick_reason": S},
   allOf=[{"if": {"properties": {"picks": {"maxItems": 0}}}, "then": {"required": ["no_pick_reason"]}}]),
 "shortlist": obj(["rows", "excluded"], {"rows": arr(obj(["slug", "selection", "rank", "is_reserve", "prob", "council_prob", "model_probs", "odds"],
   {"slug": S, "selection": S, "rank": {"type": "integer", "minimum": 1}, "is_reserve": {"type": "boolean"}, "prob": P, "council_prob": P,
    "model_probs": arr(obj(["source", "prob"], {"source": S, "prob": P})), "odds": ODDS, "odds_source": NUL(S), "unvalidated": {"type": "boolean"}}), maxItems=8),
   "excluded": arr(obj(["slug", "selection", "reason"], {"slug": S, "selection": S, "reason": S}))}),
 "validation": obj(["validator", "sources_checked", "data_checks"], {"validator": enum("v1", "v2", "v3"),
   "sources_checked": arr(enum("predictcamp_match", "predictcamp_models", "predictcamp_context", "predictcamp_granular",
     "predictcamp_corner_card_trends", "predictcamp_team_stats", "scores24", "fotmob", "news"), uniqueItems=True),
   "data_checks": arr(obj(["field", "ours", "found", "source", "severity"], {"field": S, "ours": {}, "found": {}, "source": S, "source_url": URL, "severity": enum("blocking", "minor")}))}),
 "resolution": obj(["field", "found", "resolved_value", "source_url"], {"field": S, "found": {}, "resolved_value": {"not": {"type": "null"}}, "source_url": URL, "note": S}),
 "vote": obj(["voter", "dossier_sha256", "probs", "picks", "rationale"], {"voter": enum("a1", "a2", "a3"), "dossier_sha256": {"type": "string", "pattern": "^[0-9a-f]{64}$"},
   "probs": {"type": "object", "minProperties": 1, "additionalProperties": P}, "picks": arr(S), "rationale": S}),
 "slips": obj(["slips"], {"slips": arr(obj(["kind", "total_odds", "prob", "legs"], {"kind": enum("value", "builder"), "total_odds": ODDS, "prob": P, "stake": NUL({"type": "number", "minimum": 0}),
   "legs": arr(obj(["slug", "selection", "odds", "prob", "reasons"], {"slug": S, "selection": S, "odds": ODDS, "prob": P, "reasons": arr(S, minItems=1, maxItems=10), "cautions": arr(S)}), minItems=1, maxItems=3)}))}),
 "placed": obj(["stake", "currency", "legs"], {"stake": {"type": "number", "exclusiveMinimum": 0}, "currency": S,
   "legs": arr(obj(["leg_no", "placed_odds"], {"leg_no": INT, "placed_odds": ODDS}), minItems=1)}),
 "alert": obj(["slip_id", "leg_no", "baseline"], {"slip_id": INT, "leg_no": INT,
   "baseline": obj(["lineup", "odds", "status"], {"lineup": NUL(LINEUP), "odds": NUL({"type": "object", "additionalProperties": ODDS}), "status": S})}),
 "alert-check": obj(["agent_id", "observed", "verdict", "rationale"], {"agent_id": S, "verdict": enum("still_valid", "warning", "invalid", "unpublished_lineup"), "rationale": S, "email_message_id": S,
   "observed": obj(["lineup", "odds", "status", "sources"], {"lineup": NUL(LINEUP), "odds": NUL({"type": "object", "additionalProperties": ODDS}), "status": S, "sources": arr(ATTEMPT, minItems=1), "raw": ANY})}),
 "result": obj(["result", "official"], {"result": enum("won", "lost", "void", "unresolved"), "official": ANY}),
}
for name, s in schemas.items():
    (out / f"{name}.json").write_text(json.dumps({"$schema": "https://json-schema.org/draft/2020-12/schema", "$id": f"bets/{name}.json", **s}, indent=1) + "\n")
print(len(schemas), "scheme")
