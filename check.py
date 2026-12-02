"""Check a schedule that was changed by hand against the hard rules, with the independent checker only.

    python check.py inputs.json --schedule schedule.json [--backup backup.json] [--report] [--result check.json]

schedule.json is a list of {resident, day, name, start, end, ref?}: the same form as run.py --initial. backup.json, if
given, is a list of {resident, day, ref} backup (on-call) days. Prints (or writes) JSON: every hard rule broken, by
person; places left open below a shift's minimum headcount; places over its maximum; people under their contract
minimum; entries that match no shift of these inputs; and the goal scores. With --report it also includes the full
result in the form run.py --result writes, so an edited schedule can be stored and shown like a generated one.
The web app's schedule editor calls this after every move. It never changes the schedule.
"""
import argparse
import json
from collections import defaultdict
from cadence.problem import Problem, clock
from cadence import validator, schedio, backup, report, solver

ap = argparse.ArgumentParser()
ap.add_argument("config")
ap.add_argument("--schedule", required=True)
ap.add_argument("--backup")
ap.add_argument("--report", action="store_true")
ap.add_argument("--result")
ap.add_argument("--examples", help="list where the personal rules with this label are broken (for a rule being written)")
a = ap.parse_args()

P = Problem.load(a.config)
entries = json.load(open(a.schedule))
A, missing = schedio.match(P, entries)
out = {"unmatched": missing, "violations": [], "open": [], "over": [], "short": [], "duplicates": [], "backup": []}
if missing:  # which entries match no shift of these inputs (a shift that does not run that day, or a person not in it)
    known = {r.id for r in P.residents}
    _slot = {(s.day, s.name, s.start, s.end) for s in P.slot_list}
    _ref = {(s.day, s.ref, s.name, s.start, s.end) for s in P.slot_list}
    out["unmatched_entries"] = [
        {**e, "why": "not in this interval" if e["resident"] not in known else "no such shift that day"}
        for e in entries
        if e["resident"] not in known or ((e["day"], str(e["ref"]), e["name"], e["start"], e["end"]) not in _ref if e.get("ref")
                                          else (e["day"], e["name"], e["start"], e["end"]) not in _slot)]
filled = defaultdict(int)
for rid, keys in A.items():
    if len(set(keys)) != len(keys):
        out["duplicates"].append(rid)
    for k in keys:
        filled[k] += 1
for s in P.slot_list:
    f = filled[s.key]
    if f > s.cap:
        out["over"].append({"day": s.day, "name": s.name, "ref": s.ref, "start": s.start, "assigned": f, "max": s.cap,
                            "text": f"{s.name} {P.label(s.cal)} {clock(s.start)}: {f} people, at most {s.cap} allowed"})
    elif f < s.need:
        out["open"].append({"day": s.day, "name": s.name, "ref": s.ref, "start": s.start, "end": s.end, "missing": s.need - f})
for r in P.residents:
    for v in validator.check_resident(P, r, validator.worked(P, r, A)):
        (out["short"] if "contract minimum" in v or "rule minimum" in v else out["violations"]).append({"resident": r.id, "name": r.name, "text": v})
for v in validator.pair_violations(P, A):  # rules about two people: the breach is listed under the first person
    r = next(r for r in P.residents if v.startswith(r.name + ":"))
    out["violations"].append({"resident": r.id, "name": r.name, "text": v})

B = None
if a.backup and backup.lines(P):           # backup days: checked against the (edited) clinical schedule
    L = {l.ref: l for l in backup.lines(P)}
    days = {}
    for e in json.load(open(a.backup)):
        l = L.get(str(e["ref"]))
        if l is None:
            continue
        s0, e0 = l.window(e["day"])
        d = days.setdefault((l.k, e["day"]), {"line": l.k, "day": e["day"], "start": s0, "end": e0, "need": l.need, "assigned": [],
                                                "name": l.name, "ref": l.ref, "site": l.site, "category": l.cat})
        if e.get("resident"):
            d["assigned"].append(e["resident"])
    B = {"days": list(days.values()), "open": [], "per_resident": {}, "status": "manual", "below_minimum": []}
    for v in backup.check(P, A, B):
        rid = next((r.id for r in P.residents if v.startswith(r.name + ":")), None)
        out["backup"].append({"resident": rid, "text": v})

out["goals"] = {k: v for k, v in validator.soft_metrics(P, A).items()}
if a.examples:
    ex = []
    for r in P.residents:
        for q in r.prules:
            if q["label"] == a.examples:
                for day, what in validator.personal_detail(P, r, validator.worked(P, r, A), q):
                    ex.append({"resident": r.id, "name": r.name, "day": day, "text": what})
    for q in P.pairs:
        if q["label"] == a.examples:
            for day, what in validator.pair_detail(P, q, A):
                ex.append({"resident": q["a"], "name": P.by_id[q["a"]].name, "day": day, "text": what})
    out["examples"] = sorted(ex, key=lambda e: (e["day"], e["name"]))
    out["covered"] = sorted({r.id for r in P.residents for q in r.prules if q["label"] == a.examples}
                            | {x for q in P.pairs if q["label"] == a.examples for x in (q["a"], q["b"])})
if a.report:
    V, opens, short = validator.validate(P, A)
    V += [b["text"] for b in out["backup"]]
    stages = [(g, out["goals"].get(g, float(sum(n for _, n in opens)) if g == "open shifts" else 0.0),
               out["goals"].get(g, float(sum(n for _, n in opens)) if g == "open shifts" else 0.0), "changed by hand") for g in P.stages]
    run = {"assignment": A, "stages": stages, "seconds": 0, "strategy": "manual", "backend": "none", "decisions": 0}
    out["report"] = report.result(P, run, V, opens, short, [], [], solver.open_details(P, A), B)
text = json.dumps(out)
if a.result:
    open(a.result, "w").write(text)
else:
    print(text)
