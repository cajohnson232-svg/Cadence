"""Rotation roles (17 Dec 2026): what the new role rules turn into in the engine, checked model against validator.

  - "share": at least (or at most) pct% of a person's shifts match a filter (P1 MHH PEM: 80% Peds shifts), hard or soft
  - "unavailable" with by="day": matched by the day a shift belongs to, not the calendar day it starts on (the day
    before a rotation starts, the day after one ends: a night just after midnight belongs to the evening before)
  - the plain date-range "unavailable" the compiler makes for a site by part of the interval and days off counted from
    the start or end of the interval (no engine change, checked here end to end)

    python -m tests.test_role_rules
"""
import random
import numpy as np
from cadence.problem import Problem
from cadence.generate import make_config
from cadence.model import Block
from cadence import solver, validator

rng = random.Random(17)


def with_rules(cfg, seed):
    rr = random.Random(seed)
    n = cfg["n_days"]
    for i, r in enumerate(cfg["residents"]):
        rules, unav = [], []
        k = i % 6
        if k == 0:
            rules.append({"kind": "share", "match": {"categories": ["night"]}, "op": "min", "pct": 40, "hard": True, "label": "40% nights"})
        if k == 1:
            rules.append({"kind": "share", "match": {"sites": ["LBJ"]}, "op": "max", "pct": rr.choice([25, 50]), "hard": True, "label": "at most LBJ"})
        if k == 2:
            rules.append({"kind": "share", "match": {"categories": ["day", "swing"]}, "op": "min", "pct": 80, "hard": False,
                          "weight": 3, "stage": "role rules", "label": "80% days"})
        if k == 3:     # the day before the next rotation: no swing or night (hard), no evening (soft), nothing (soft)
            unav.append({"label": "no swing/night the day before", "from_day": n - 1, "to_day": n - 1, "by": "day", "categories": ["swing", "night"]})
            rules += [{"kind": "unavailable", "from_day": n - 1, "to_day": n - 1, "by": "day", "categories": ["evening"], "hard": False,
                       "weight": 10, "stage": "role rules", "label": "no evening the day before"},
                      {"kind": "unavailable", "from_day": n - 1, "to_day": n - 1, "by": "day", "hard": False, "weight": 5,
                       "stage": "role rules", "label": "nothing the day before"}]
        if k == 4:     # the day after the previous rotation ends, and the first days off
            unav += [{"label": "no shift the day after", "from_day": 0, "to_day": 0, "by": "day"},
                     {"label": "off the first 6 days", "to_day": 5}]
        if k == 5:     # first half at MHH, second half at LBJ; last 8 days off except the last
            h = (n + 1) // 2
            unav += [{"label": "not at LBJ before", "sites": ["LBJ"], "to_day": h - 1}, {"label": "not at MHH after", "sites": ["MHH"], "from_day": h},
                     {"label": "last 8 days off but the last", "from_day": n - 8, "to_day": n - 2}]
        r["rules"] = r.get("rules", []) + rules
        r["unavailable"] = r.get("unavailable", []) + unav
    cfg["goal_order"] = cfg.get("goal_order", []) + ["role rules"]
    return cfg


configs = {"8h+12h": with_rules(make_config((8, 12), 12, seed=31), 1),
           "8h+10h+12h, late overnights": with_rules(make_config((8, 10, 12), 12, seed=32, late_nights=True), 2)}

seen = {"share": 0, "by day": 0}
for name, cfg in configs.items():
    P = Problem(cfg)
    share = P.balance_share()
    legal = illegal = 0
    for r in P.residents:
        b = Block(P, r, share)
        by_day = {}
        for key in b.keys:
            by_day.setdefault(P.slots[key].day, []).append(key)
        days = sorted(by_day)
        for trial in range(80):
            if trial % 3 == 0:
                pick = [d for d in days if (d >= P.n_days - rng.randint(2, 6) or d < rng.randint(1, 4)) and rng.random() < 0.8]
            else:
                pick = rng.sample(days, rng.randint(1, min(18, len(days))))
            cat = rng.choice(list(P.cat_order)) if trial % 2 else None
            chosen = [rng.choice([k for k in by_day[d] if cat is None or P.slots[k].cat == cat] or by_day[d]) for d in pick]
            x = np.zeros(b.nx)
            for k in chosen:
                x[b.xpos[k]] = 1
            v = b.complete(x)
            model_ok = b.broken_rows(v) == 0
            shifts = P.hist[r.id] + [P.slots[k] for k in chosen]
            viol = validator.check_resident(P, r, shifts, check_min=False)
            assert model_ok == (not viol), (name, r.name, sorted(chosen), model_ok, viol[:4])
            if model_ok:
                legal += 1
                soft = validator.soft_resident(P, r, shifts, share)
                for st in P.block_stages:
                    assert abs(b.value(v, st) - soft[st]) < 1e-6, (name, r.name, st, b.value(v, st), soft[st])
            else:
                illegal += 1
                seen["share"] += any("%" in m for m in viol)
        # every slot the model leaves open to this person is one the checker allows (the by-day and date windows)
        for s in P.slot_list:
            assert (s.key in b.xpos) == (P.static_block_reason(r, s) is None)
    print(f"{name}: model and validator agree on {legal + illegal} random schedules ({legal} legal, {illegal} illegal)")
print("breaches seen:", seen)
assert seen["share"], seen

# ---- direct checks ----
cfg = make_config((8, 12), 12, seed=31, late_nights=True)
P = Problem(cfg)
n = P.n_days
r = P.residents[0]
late = [s for s in P.slot_list if s.day == n - 2 and P.is_night(s) and s.cal == n - 1]   # a night of day n-2 starting after midnight
lastday = [s for s in P.slot_list if s.day == n - 1 and P.is_night(s) and s.cal == n]     # a night of day n-1 starting after midnight
assert late and lastday, "the config needs nights that start just after midnight"
by_day = {"from_day": n - 1, "to_day": n - 1, "by": "day"}
by_cal = {"from_day": n - 1, "to_day": n - 1}
assert P._unavailable(by_day, lastday[0]) and not P._unavailable(by_cal, lastday[0])
assert not P._unavailable(by_day, late[0]) and P._unavailable(by_cal, late[0])
seen["by day"] = 1
print("1. by day: a night starting just after midnight counts on the evening it belongs to")

q = {"kind": "share", "match": {"categories": ["night"]}, "op": "min", "pct": 80, "hard": True, "label": "80% nights"}
from cadence.problem import _prule
q = _prule(q)
nights = [s for s in P.slot_list if P.is_night(s)][:4]
dayss = [s for s in P.slot_list if s.cat == "day"][:1]
assert validator.personal_over_short(P, r, nights + dayss, q) == (0, 0)                          # 4 of 5 = 80%
assert validator.personal_over_short(P, r, nights[:3] + dayss + dayss, q)[0] > 0                 # 3 of 5 = 60%
d = validator.personal_detail(P, r, nights[:3] + dayss + dayss, q)
assert d and "3 of 5" in d[0][1], d
print("2. share: 4 of 5 nights meets 80%; 3 of 5 is", validator.personal_over_short(P, r, nights[:3] + dayss + dayss, q)[0], "shifts short")

# 3. generated end to end: no hard rule broken, the 80%-nights person gets at least 80% nights, the person with the day
#    before blocked has nothing that belongs to the last day, the split person is at MHH then LBJ
cfg = make_config((8, 12), 10, seed=33)
n = cfg["n_days"]
R = cfg["residents"]
R[0]["rules"] = [{"kind": "share", "match": {"categories": ["night"]}, "op": "min", "pct": 80, "hard": True, "label": "80% nights"}]
R[1]["unavailable"] = [{"label": "no shift the day before", "from_day": n - 1, "to_day": n - 1, "by": "day"}]
h = n // 2
R[2]["unavailable"] = [{"label": "LBJ later", "sites": ["LBJ"], "to_day": h - 1}, {"label": "MHH first", "sites": ["MHH"], "from_day": h}]
R[2]["sites"] = ["LBJ", "MHH"]
off = R[3]                                   # a rotation outside the department: 0 hours, no shift open to them
off.pop("shifts_min", None); off.pop("shifts_max", None)
off.update(hours_min=0, hours_max=0, only_shifts=[])
P = Problem(cfg)
S = solver.Scheduler(P, backend="highs", log=lambda *a: None)
res = S.run(seconds=30, polish_seconds=5)
A = res["assignment"]
V, opens, _ = validator.validate(P, A)
assert not V, V[:5]
mine = [P.slots[k] for k in A[R[0]["id"]] if P.slots[k].counts]
assert mine and 5 * sum(P.is_night(s) for s in mine) >= 4 * len(mine), [s.cat for s in mine]
assert not any(P.slots[k].day == n - 1 for k in A[R[1]["id"]])
assert not A.get(off["id"]), A.get(off["id"])
assert not any(off["name"] in q["names"] for o in solver.open_details(P, A) for q in o["reasons"])
sp = [P.slots[k] for k in A[R[2]["id"]]]
assert all((s.site == "MHH") == (s.cal < h) for s in sp), [(s.cal, s.site) for s in sp]
print(f"3. generated: no hard rule broken; {sum(P.is_night(s) for s in mine)} of {len(mine)} nights for the 80% person; "
      f"nothing on the last day for the day-before person; {len(sp)} shifts at MHH then LBJ for the split person; "
      f"nothing for the 0-hour person, who is never named as a reason for an open shift")
print("ok")
