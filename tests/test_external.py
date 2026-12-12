"""Shifts the same person works in another group of the system ("external", 12 Dec 2026).

Group B is scheduling someone who also has published shifts in Group A. Those shifts are fixed. They count toward the
limits that protect the person (one shift a day, rest between shifts, days in a row, hours in 7 days, a day off in 7),
never toward Group B's contract counts or goals.

  1. a shift on the same day as, overlapping, or too close to one of Group A's shifts is never offered;
  2. the rule check accepts Group A's shifts on their own (even when they alone pass a limit), and flags
     Group B's shifts that collide with them: days in a row, hours in 7 days, overlap, rest;
  3. Group A's shifts are not counted as Group B's shifts (contract, nights);
  4. a full run (HiGHS) breaks no hard rule, leaves the person off Group A's days with the rest needed around
     them, and still gives them their contract minimum;
  5. without any external shifts, nothing changes.

    python -m tests.test_external          (about 1-2 minutes)
"""
import copy
import json
import os
import subprocess
import sys
import tempfile
from cadence.generate import make_config
from cadence.problem import Problem, DAY
from cadence import validator

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

cfg = make_config((8, 12), 12, seed=5)
cfg["rules"]["max_consecutive_days"] = 6
P0 = Problem(cfg)
rid = next(r.id for r in P0.residents if not P0.hist[r.id] and not r.vacation and not r.chief_days and r.pgy == 3)
# Group A: a 12h day on day 2, a night on day 5 (22:00-08:00), and six days in a row, days 12-17
ext = [{"resident": rid, "day": 2, "start": "07:00", "hours": 12, "name": "Team F 7a-7p", "group": "Group A"},
       {"resident": rid, "day": 5, "start": "22:00", "hours": 10, "name": "Team F 10p-8a", "group": "Group A", "night": True}]
ext += [{"resident": rid, "day": d, "start": "08:00", "hours": 9, "name": "Clinic", "group": "Group A"} for d in range(12, 18)]
c = copy.deepcopy(cfg)
c["external"] = ext + [{"resident": "nobody", "day": 1, "start": "07:00", "hours": 8}]     # unknown people are ignored
P = Problem(c)
r = P.by_id[rid]
assert len(P.ext[rid]) == 8 and not P.hist[rid], "kept apart from the previous interval's shifts"

# 1. never offered
offered = [s for s in P.slot_list if P.static_block_reason(r, s) is None]
assert not any(s.day in (2, 5) or 12 <= s.day <= 17 for s in offered), "a shift on one of Group A's days"
for e in P.ext[rid]:
    for s in offered:
        assert not (s.start < e.end and e.start < s.end)
        assert not (s.end <= e.start < s.end + P.rest_after(s, r)), (s.name, P.label(s.day), "too close before", e.name)
        assert not (e.end <= s.start < e.end + P.rest_after(e, r)), (s.name, P.label(s.day), "too close after", e.name)
why = {P.static_block_reason(r, s) for s in P.slot_list if s.day == 2}
assert any(w and "Group A" in w for w in why), why
after_night = [s for s in P.slot_list if s.day == 6 and s.start < 8 * 60 + 6 * DAY + P.rest_after(P.ext[rid][1], r)]
assert after_night and all("Group A" in (P.static_block_reason(r, s) or "") for s in after_night)
print(f"1. {len(P.slot_list) - len(offered)} of {len(P.slot_list)} shifts are not offered to {r.name}: e.g. '{sorted(w for w in why if w)[0]}'")

# 2. the rule check
assert validator.check_resident(P, r, [], check_min=False) == [], "Group A's shifts alone break nothing here"
day18 = next(s for s in P.slot_list if s.day == 18 and s.cat == "day")
v = validator.check_resident(P, r, [day18], check_min=False)
assert any("days worked in a row" in m for m in v), v
day2 = next(s for s in P.slot_list if s.day == 2 and s.cat == "evening")
v2 = validator.check_resident(P, r, [day2], check_min=False)
assert any("two shifts" in m for m in v2) and any("Group A" in m or "rest" in m for m in v2), v2
# hours: Group A alone 74h in a week (six 12h + a 2h) passes 60 -> accepted; one more shift that week is not
c5 = copy.deepcopy(cfg)
c5["external"] = [{"resident": rid, "day": d, "start": "07:00", "hours": 12, "name": "Long day", "group": "Group A"} for d in range(20, 26)]
P5 = Problem(c5)
r5 = P5.by_id[rid]
assert not any("h in the 7 days" in m for m in validator.check_resident(P5, r5, [], check_min=False))
d27 = next(s for s in P5.slot_list if s.day == 27 and P5.static_block_reason(r5, s) is None)
v5 = validator.check_resident(P5, r5, [d27], check_min=False)
assert any("h in the 7 days" in m or "24h free" in m for m in v5), v5
print(f"2. the check accepts Group A's shifts alone and flags collisions: '{v[0]}'; '{v5[0]}'")

# 3. not counted as this group's shifts
soft = validator.soft_resident(P, r, [], P.share())
assert soft["contract shortfall"] == r.shifts_min, "Group A's shifts are not this group's shifts"
print(f"3. contract shortfall with no shifts here is still {soft['contract shortfall']} (Group A's 8 shifts not counted)")

# 4. a full run
def run(conf):
    with tempfile.TemporaryDirectory() as d:
        p = os.path.join(d, "in.json")
        json.dump(conf, open(p, "w"))
        subprocess.run([sys.executable, os.path.join(HERE, "run.py"), p, "--out", d, "--seconds", "45", "--polish-seconds", "5",
                        "--result", os.path.join(d, "r.json"), "--backend", "highs"], check=True, capture_output=True, cwd=HERE)
        return json.load(open(os.path.join(d, "r.json")))
res = run(c)
assert not res["validator"]["hard_violations"], res["validator"]["hard_violations"][:5]
me = next(x for x in res["residents"] if x["id"] == rid)
assert me["shifts"] >= me["shifts_min"], (me["shifts"], me["shifts_min"])
mine = [s for s in res["slots"] if rid in s["assigned"]]
assert len(mine) == me["shifts"], (len(mine), me["shifts"])
for s in mine:
    assert s["day"] not in (2, 5) and not 12 <= s["day"] <= 17, s
    for e in P.ext[rid]:
        assert not (s["start"] < e.end and e.start < s["end"])
        if s["end"] <= e.start:
            assert e.start - s["end"] >= P.rest_after(type("S", (), {"dur": s["end"] - s["start"]})(), r), ("rest before", s, e.name)
        else:
            assert s["start"] - e.end >= P.rest_after(e, r), ("rest after", s, e.name)
print(f"4. full run: no hard rule broken; {r.name} works {me['shifts']} shifts here (minimum {me['shifts_min']}), "
      f"none on Group A's days and all with the rest needed around Group A's shifts")

# 5. nothing changes without external shifts
assert all(not v for v in Problem(cfg).ext.values())
print("5. with no external shifts nothing is added")
print("ALL EXTERNAL-SHIFT TESTS PASSED")
