"""Rules asked for on 13 Dec 2026:
- fill optional places on chosen shifts when possible (a "surplus" shift such as UT Houston's Dugout): a goal of its own,
  in the coverage rows, that never takes priority over open shifts and is not counted as "extra places used"
- at least one whole weekend off (Saturday and Sunday, midnight to midnight) in the block (soft)

    python -m tests.test_wanted_places
"""
import copy
from cadence.problem import Problem
from cadence.generate import make_config
from cadence import solver, validator

base = make_config((8, 12), 10, seed=11)
# an optional evening shift, 0 to 1 people, three days a week
base["shift_templates"].append({"name": "Dugout", "ref": "dug", "site": "MHH", "pod": "M", "category": "evening", "start": "15:00",
                                "hours": 8, "headcount": 0, "max_headcount": 1, "min_pgy": 1, "weekdays": [0, 3, 4]})
for r in base["residents"]:                      # room above the minimum for everyone, so the dugout can be filled
    r["shifts_max"] = r.get("shifts_max", 18) + 4


def run(cfg, seconds=35):
    P = Problem(cfg)
    S = solver.Scheduler(P, backend="highs", log=lambda *a: None)
    res = S.run(seconds=seconds, polish_seconds=8)
    A = res["assignment"]
    V, opens, _ = validator.validate(P, A)
    assert not V, V[:5]
    dug = [s for s in P.slot_list if s.ref == "dug"]
    filled = sum(1 for keys in A.values() for k in keys if P.slots[k].ref == "dug")
    return P, res, A, dug, filled, opens


P0, r0, A0, dug, plain, open0 = run(copy.deepcopy(base))
print(f"1. without the goal: {plain} of {len(dug)} dugout places filled (optional places are kept to a minimum)")

cfg = copy.deepcopy(base)
cfg["wanted_places"] = [{"ref": "dug", "stage": "P5: Staff Dugout when possible"}]
cfg["goal_order"] = ["P5: Staff Dugout when possible"]
P1, r1, A1, dug1, want, open1 = run(cfg)
assert all(s.want == 1 and s.want_stage for s in dug1)
assert want > plain, (want, plain)
assert len(open1) <= len(open0), "filling the dugout must never leave a required place open"
m = validator.soft_metrics(P1, A1)
goals = {name: last for name, _, last, _ in r1["stages"]}
assert abs(m["P5: Staff Dugout when possible"] - (len(dug1) - want)) < 1e-9
assert abs(goals["P5: Staff Dugout when possible"] - m["P5: Staff Dugout when possible"]) < 1e-9
assert m["extra places used"] == validator.extra_places(P1, A1) and all(
    sum(1 for keys in A1.values() for k in keys if k == s.key) <= s.cap for s in P1.slot_list)
for r in P1.residents:
    assert len(A1[r.id]) <= r.shifts_max
print(f"2. with the goal: {want} of {len(dug1)} filled; no required place left open because of it ({len(open1)} open, "
      f"{len(open0)} before); the goal counts the empty ones ({m['P5: Staff Dugout when possible']:g}), "
      f"not 'extra places used'; nobody over their contract maximum")

# 3. a whole weekend off in the block, soft
cfg = copy.deepcopy(base)
for r in cfg["residents"]:
    r["rules"] = [{"kind": "calendar_weekend_off", "n": 1, "hard": False, "weight": 10, "stage": "P1: weekend off", "label": "a whole weekend off"}]
cfg["goal_order"] = ["P1: weekend off"]
P2, r2, A2, *_ = run(cfg)
m2 = validator.soft_metrics(P2, A2)
g2 = {name: last for name, _, last, _ in r2["stages"]}
assert abs(m2["P1: weekend off"] - g2["P1: weekend off"]) < 1e-9
r = P2.residents[0]
q = r.prules[0]
wk = P2.calendar_weekends(q)
assert len(wk) >= 2 and all(P2.weekday(a) == 5 and P2.weekday(b) == 6 for a, b in wk)
# a Friday night ending Saturday morning takes that weekend
fri_night = [s for s in P2.slot_list if P2.is_night(s) and P2.weekday(s.day) == 4 and s.day + 1 == wk[0][0]][:1]
sun_day = [s for s in P2.slot_list if P2.weekday(s.day) == 6 and not P2.is_night(s)]
every = fri_night + [s for s in sun_day if s.day not in (wk[0][1],)]
_, short = validator.personal_over_short(P2, r, every, q)
assert short == 1, short
_, none = validator.personal_over_short(P2, r, fri_night, q)
assert none == 0
print(f"3. a whole weekend off: {len(wk)} whole weekends in the block; engine and checker agree ({g2['P1: weekend off']:g} short); "
      f"a Friday night's Saturday morning counts as work")
print("ok")
