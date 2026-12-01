"""Rules for one person (or a few), hard or soft; goals switched off or made hard for one person; the admin's goal
order; and fixes asked for on a finished schedule (keep someone off a shift, give someone a shift).

    python -m tests.test_personal_rules
"""
import json
import os
import subprocess
import sys
import tempfile
from cadence.problem import Problem
from cadence.generate import make_config
from cadence import solver, validator, schedio

cfg = make_config((8, 12), 10, seed=5)
cfg["goal_order"] = ["night share over limit", "priority 3 rules", "backward rotations"]
R = cfg["residents"]
# hard: at most 2 nights, never a night then a day shift, at most 3 shifts in any 7 days for part of the block
R[0]["rules"] = [{"kind": "max_nights", "n": 2, "hard": True, "label": "PGY-1 max 2 nights"},
                 {"kind": "no_night_then_day", "hard": True, "label": "no night then day"}]
R[1]["rules"] = [{"kind": "max_shifts_per_week", "n": 3, "hard": True, "from_day": 7, "to_day": 13, "label": "light week"}]
R[2]["rules"] = [{"kind": "weekends", "max": 1, "hard": True, "label": "one weekend"}]
# soft, in a stage of its own placed by the admin
R[3]["rules"] = [{"kind": "unavailable", "weekdays": [0], "hard": False, "weight": 3, "stage": "priority 3 rules", "label": "rather not Mondays"}]
R[4]["goals"] = {"backward rotations": "hard", "isolated days off": "off"}
R[5]["limits"] = {"max_nights": 3, "max_week_hours": 48}
# the general building blocks, hard: count (at most 1 weekend worked) and sequence (no day shift within 2 days after a night)
R[8]["rules"] = [{"kind": "count", "match": {}, "unit": "periods_on", "op": "max", "n": 1, "per": "weekend", "hard": True, "label": "one weekend"}]
R[9]["rules"] = [{"kind": "sequence", "first": {"match": {"nights": True}}, "direction": "after", "within": 2, "then": {"nights": False},
                  "hard": True, "label": "no day shift within 2 days after a night"}]
P = Problem(cfg)
assert P.stages[3:6] == ["night share over limit", "priority 3 rules", "backward rotations"], P.stages

S = solver.Scheduler(P, backend="highs", log=lambda *a: None)
res = S.run(seconds=40, polish_seconds=10)
A = res["assignment"]
V, opens, short = validator.validate(P, A)
assert not V, V[:5]
night = lambda rid: [P.slots[k] for k in A[rid] if P.is_night(P.slots[k])]            # noqa: E731
assert len(night(R[0]["id"])) <= 2
assert len(night(R[5]["id"])) <= 3
week = [P.slots[k] for k in A[R[1]["id"]] if 7 <= P.slots[k].day <= 13]
assert len(week) <= 3, week
mondays = sum(1 for k in A[R[3]["id"]] if P.weekday(P.slots[k].day) == 0)
weekends = {P.slots[k].day - (P.weekday(P.slots[k].day) - 5) for k in A[R[8]["id"]] if P.weekday(P.slots[k].day) >= 5}
assert len(weekends) <= 1, weekends
mine9 = sorted((P.slots[k] for k in A[R[9]["id"]]), key=lambda x: x.day)
assert not any(P.is_night(a) and not P.is_night(b) and 1 <= b.day - a.day <= 2 for a in mine9 for b in mine9), "night then day"
print(f"1. generated: no hard rule broken, {sum(n for _, n in opens)} open; {R[0]['name']} {len(night(R[0]['id']))} nights (max 2), "
      f"{R[1]['name']} {len(week)} shifts in the light week (max 3), {R[3]['name']} {mondays} Monday(s) (soft); "
      f"count and sequence rules hold ({len(weekends)} weekend worked; no day shift within 2 days after a night)")
goals = {name: last for name, _, last, _ in res["stages"]}
assert goals["priority 3 rules"] == 3 * mondays

# 2. fixes on the finished schedule: keep R[6] off a shift they had; give R[7] a shift they did not have
d6 = P.slots[A[R[6]["id"]][0]]
cand = next(s for s in P.slot_list if s.day not in {P.slots[k].day for k in A[R[7]["id"]]}
            and P.static_block_reason(P.by_id[R[7]["id"]], s) is None and s.key not in A[R[7]["id"]])
cfg2 = json.loads(json.dumps(cfg))
cfg2["residents"][6]["forbid"] = [{"day": d6.day, "ref": d6.ref}]
cfg2["residents"][7]["require"] = [{"day": cand.day, "ref": cand.ref, "name": cand.name}]
entries = [{"resident": rid, "day": P.slots[k].day, "name": P.slots[k].name, "start": P.slots[k].start, "end": P.slots[k].end, "ref": P.slots[k].ref}
           for rid, keys in A.items() for k in keys]
with tempfile.TemporaryDirectory() as tmp:
    json.dump(cfg2, open(f"{tmp}/in.json", "w")); json.dump(entries, open(f"{tmp}/initial.json", "w"))
    out = subprocess.run([sys.executable, "run.py", f"{tmp}/in.json", "--out", tmp, "--initial", f"{tmp}/initial.json",
                          "--result", f"{tmp}/r.json", "--seconds", "20", "--polish-seconds", "5"],
                         capture_output=True, text=True, cwd=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    assert out.returncode == 0, out.stderr[-2000:]
    r = json.load(open(f"{tmp}/r.json"))
    assert not r["validator"]["hard_violations"], r["validator"]["hard_violations"][:3]
    held = {(sl["day"], sl["ref"]): sl["assigned"] for sl in r["slots"]}
    assert R[6]["id"] not in held[(d6.day, d6.ref)]
    assert R[7]["id"] in held[(cand.day, cand.ref)]
    print(f"2. optimized with fixes: {R[6]['name']} kept off {d6.name} {P.label(d6.day)}, {R[7]['name']} given {cand.name} "
          f"{P.label(cand.day)}; no hard rule broken")

    # 3. the editor's check: a hand-made schedule that breaks a personal hard rule is reported, naming it
    P2 = Problem(cfg)
    bad = [e for e in entries if e["resident"] != R[0]["id"]]
    nights = [s for s in P2.slot_list if P2.is_night(s) and P2.static_block_reason(P2.by_id[R[0]["id"]], s) is None][:3]
    bad += [{"resident": R[0]["id"], "day": s.day, "name": s.name, "start": s.start, "end": s.end, "ref": s.ref} for s in nights]
    json.dump(bad, open(f"{tmp}/bad.json", "w")); json.dump(cfg, open(f"{tmp}/in1.json", "w"))
    out = subprocess.run([sys.executable, "check.py", f"{tmp}/in1.json", "--schedule", f"{tmp}/bad.json"], capture_output=True, text=True,
                         cwd=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    assert out.returncode == 0, out.stderr[-2000:]
    c = json.loads(out.stdout)
    mine = [v["text"] for v in c["violations"] if v["resident"] == R[0]["id"]]
    assert any("PGY-1 max 2 nights" in t for t in mine), mine
    print(f"3. check.py names the broken personal rule: {mine[0]!r}")
print("ALL PERSONAL-RULE TESTS PASSED")
