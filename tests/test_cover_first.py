"""Filling every shift comes first (Cade, 25 Dec 2026): a UT Houston Block 10 run left M3-Upper open on its last night
while people worked Dugout and the peds swing shifts, places above a shift's minimum. A schedule without those places
filled every shift. Now, when shifts are open, the engine schedules the program without any optional place first
(Scheduler.cover_first) and keeps that if fewer shifts are open; the later goals take optional places back only where
no shift opens up.

    python -m tests.test_cover_first
"""
import copy
from cadence.problem import Problem
from cadence.generate import make_config
from cadence import solver, validator

base = make_config((8, 12), 10, seed=11)
# an optional twin of every day shift: same times, 0 to 1 people
twins = []
for t in list(base["shift_templates"]):
    if t["category"] == "day" and int(t.get("headcount", 1)) >= 1:
        o = dict(t, name=t["name"] + " (swing)", ref=str(t.get("ref", t["name"])) + "-sw", headcount=0, max_headcount=1)
        base["shift_templates"].append(o); twins.append(o["ref"])
for r in base["residents"]:
    r["shifts_max"] = r.get("shifts_max", 18) + 4
P = Problem(copy.deepcopy(base))
S = solver.Scheduler(P, backend="highs", log=lambda *a: None, seed=3)
res = S.run(seconds=40, polish_seconds=8)
A = res["assignment"]
V, opens, _ = validator.validate(P, A)
assert not V and not opens, (V[:3], opens[:3])
print(f"1. a full schedule: no shift open, {sum(1 for ks in A.values() for k in ks if P.slots[k].ref in twins)} optional places used")

# 2. move four people from their day shift onto its optional twin (same day, same times: no hard rule changes)
bad = {rid: list(ks) for rid, ks in A.items()}
twin_of = {}
for s in P.slot_list:
    if s.ref in twins:
        twin_of[(s.day, s.ref[:-3])] = s.key
moved = 0
for rid, ks in bad.items():
    for k in list(ks):
        s = P.slots[k]
        tk = twin_of.get((s.day, s.ref))
        if tk and moved < 4 and not any(P.slots[x].key == tk for ids in bad.values() for x in ids):
            ks.remove(k); ks.append(tk); moved += 1
            break
V, opens, _ = validator.validate(P, bad)
assert not V and len(opens) == 4, (V[:3], len(opens))
S2 = solver.Scheduler(P, backend="highs", log=lambda *a: None, seed=5)
S2.load(bad)
log = []
S2.log = log.append
S2.cover_first(30)
after = S2.assignment()
V, opens2, _ = validator.validate(P, after)
assert not V, V[:3]
assert not opens2, opens2
assert not any(P.slots[k].ref in twins for ks in after.values() for k in ks), "the cover-first schedule uses no optional place"
assert any(m.startswith("Cover first: 4 -> 0") for m in log), log
print(f"2. four people moved onto optional twins of their shifts (4 open): cover first fills all four, with every optional "
      f"place given back; no hard rule broken")

# 3. when nothing is open it does nothing, and a run from that start keeps every shift filled
S3 = solver.Scheduler(P, backend="highs", log=log.append, seed=7)
res3 = S3.run(seconds=30, polish_seconds=0, initial=bad)
V, opens3, _ = validator.validate(P, res3["assignment"])
assert not V and not opens3, (V[:3], opens3[:3])
print(f"3. 'optimize' from the schedule with 4 open: none open after, no hard rule broken")
print("ok")
