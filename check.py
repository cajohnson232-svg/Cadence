"""Check a schedule that was changed by hand against the hard rules, with the independent checker only.

    python check.py inputs.json --schedule schedule.json [--result check.json]

schedule.json is a list of {resident, day, name, start, end, ref?}: the same form as run.py --initial. Prints (or
writes) JSON: every hard rule broken, by person; places left open below a shift's minimum headcount; places over
its maximum; people under their contract minimum; entries that match no shift of these inputs; and the goal scores.
The web app's schedule editor calls this after every move. It never changes the schedule.
"""
import argparse
import json
from collections import defaultdict
from cadence.problem import Problem, clock
from cadence import validator, schedio

ap = argparse.ArgumentParser()
ap.add_argument("config")
ap.add_argument("--schedule", required=True)
ap.add_argument("--result")
a = ap.parse_args()

P = Problem.load(a.config)
entries = json.load(open(a.schedule))
A, missing = schedio.match(P, entries)
out = {"unmatched": missing, "violations": [], "open": [], "over": [], "short": [], "duplicates": []}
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
        (out["short"] if "contract minimum" in v else out["violations"]).append({"resident": r.id, "name": r.name, "text": v})
out["goals"] = {k: v for k, v in validator.soft_metrics(P, A).items()}
text = json.dumps(out)
if a.result:
    open(a.result, "w").write(text)
else:
    print(text)
