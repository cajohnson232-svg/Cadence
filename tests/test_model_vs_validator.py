"""Randomised cross-check of the exact model against the independent validator.

For thousands of random (mostly rule-breaking) personal schedules, the model and
the plain-code validator must agree on whether the schedule is legal, and on
every soft-goal score.

    python -m tests.test_model_vs_validator
"""
import random
import numpy as np
from cadence.problem import Problem, STAGES
from cadence.generate import make_config
from cadence.model import Block
from cadence import validator

rng = random.Random(7)
configs = {
    "8h+12h, protected academic time": make_config((8, 12), 12, seed=11),
    "8h+10h, overnights starting at midnight": make_config((8, 10), 12, seed=21, late_nights=True),
    "8h+10h+12h, late overnights, excused academic time": make_config((8, 10, 12), 12, seed=22, late_nights=True,
                                                                         academic_policy="excused"),
}
# academic time counted as a day worked for days-in-a-row, unless a night was worked the day before (9 Dec 2026)
_acw = make_config((8, 12), 12, seed=41)
_acw["rules"]["academic_work"] = ["Academic time"]
_acw["rules"]["max_consecutive_days"] = 4
configs["8h+12h, academic time counts as a day worked (limit 4)"] = _acw
# a few residents with a personal limit on days worked in a row (the program's is 6)
for cfg in configs.values():
    for i, r in enumerate(cfg["residents"]):
        if i % 5 == 2:
            r["max_consecutive_days"] = 4
# give a third of the residents a target split between the two sites (exercises "site split")
for cfg in configs.values():
    sites = sorted({t.get("site", "") for t in cfg["shift_templates"]})
    for i, r in enumerate(cfg["residents"]):
        if i % 3 == 0 and len(sites) >= 2 and not r.get("sites"):
            r["site_share"] = {sites[0]: 60 + 5 * (i % 4), sites[1]: 40 - 5 * (i % 4)}
# personal rules of every kind, hard and soft, some only for part of the block; goals switched off or made hard
# for some people; personal limits; and an admin goal order with personal-rule stages placed in it
pc = make_config((8, 10, 12), 12, seed=31, late_nights=True)
pc["goal_order"] = ["priority 2 rules", "day/evening/night balance", "backward rotations", "night share over limit"]
KINDS = [("max_shifts", {"n": 9}), ("max_nights", {"n": 2}), ("max_night_runs", {"n": 1}), ("max_days_in_a_row", {"n": 3}),
         ("max_nights_in_a_row", {"n": 2}), ("max_shifts_per_week", {"n": 4}), ("no_night_then_day", {}),
         ("weekends", {"min": 2, "max": 2}), ("unavailable", {"weekdays": [2], "start": "06:00", "hours": 10}),
         ("max_week_hours", {"hours": 40}), ("min_rest_hours", {"hours": 30}),
         # the general building blocks: count (shifts, hours or periods; per window, rolling days, week, weekend, day)
         # and sequence (after or before a matching shift or an event)
         ("count", {"match": {"nights": True, "weekdays": [6]}, "op": "max", "n": 1}),
         ("count", {"match": {"sites": ["MHH"], "categories": ["day"]}, "op": "min", "n": 3}),
         ("count", {"match": {}, "unit": "hours", "op": "max", "n": 30, "per": "rolling", "days": 5}),
         ("count", {"match": {"weekend": True}, "unit": "periods_off", "op": "min", "n": 1, "per": "weekend"}),
         ("count", {"match": {}, "unit": "periods_on", "op": "max", "n": 2, "per": "week"}),
         ("count", {"match": {"start_from": "18:00", "start_to": "03:00"}, "op": "max", "n": 1, "per": "week"}),
         ("count", {"match": {"categories": ["evening"]}, "unit": "periods_off", "op": "max", "n": 3, "per": "day"}),
         ("count", {"match": {"min_hours": 10}, "unit": "hours", "op": "min", "n": 20, "per": "week"}),
         ("sequence", {"first": {"event": "academic"}, "direction": "before", "within": 1, "then": {"categories": ["evening", "night"]}}),
         ("sequence", {"first": {"event": "vacation"}, "direction": "after", "within": 2, "then": {}}),
         ("sequence", {"first": {"match": {"nights": True}}, "direction": "after", "within": 2, "then": {"categories": ["day"]}}),
         ("sequence", {"first": {"match": {"categories": ["day"]}}, "direction": "before", "within": 1, "then": {"nights": True}})]
GOALS = ["backward rotations", "day/evening/night balance", "night runs too close", "nights into vacation",
         "night share over limit", "isolated days off", "extra / over-long night runs"]
for i, r in enumerate(pc["residents"]):
    kind, par = KINDS[i % len(KINDS)]
    hard = i % 3 == 1 and kind not in ("max_week_hours", "min_rest_hours")
    r["rules"] = [dict(par, kind=kind, hard=hard, weight=1 + i % 4, label=kind, stage=("priority 2 rules" if i % 2 else "late rules"),
                       **({"from_day": 3, "to_day": 20} if i % 4 == 0 else {}))]
    kind2, par2 = KINDS[(i * 7 + 3) % len(KINDS)]
    r["rules"].append(dict(par2, kind=kind2, hard=False, weight=2, label=kind2, stage="priority 2 rules"))
    if i % 6 == 2:     # hard minimums: never a row; the shortfall counts with the contract shortfall
        r["rules"].append({"kind": "count", "match": {"nights": True}, "op": "min", "n": 3, "hard": True, "label": "at least 3 nights"})
        r["rules"].append({"kind": "count", "match": {}, "unit": "periods_off", "op": "max", "n": 1, "per": "weekend", "hard": True,
                           "label": "at most one weekend off"})
    if i % 5 == 0:
        r["goals"] = {GOALS[i % len(GOALS)]: "hard", GOALS[(i + 3) % len(GOALS)]: "off"}
    if i % 4 == 3:
        r["limits"] = {"max_nights": 4, "max_week_hours": 50, "min_rest_hours": 12, "rest_ratio": 1.5, "max_night_fraction_pct": 40,
                       "max_night_runs": 1, "min_gap_between_night_runs": 9, "balance_tolerance_shifts": 2}
configs["personal rules, goal settings and limits"] = pc
runs_seen = 0
for name, cfg in configs.items():
    P = Problem(cfg)
    share = P.balance_share()
    legal = illegal = 0
    for r in P.residents:
        b = Block(P, r, share)
        by_day = {}
        for k in b.keys:
            by_day.setdefault(P.slots[k].day, []).append(k)
        days = sorted(by_day)
        for trial in range(80):
            if trial % 2:      # a plausible stretch pattern: work a few, rest a few
                pick, d = [], rng.randrange(3)
                while d < len(days):
                    run = rng.randint(1, 8)                       # up to 8: exercises "at most 6 days in a row"
                    pick += days[d:d + run]; d += run + rng.randint(1, 3)
                pick = pick[:rng.randint(1, r.shifts_max + 1)]
                cat = rng.choice(list(P.cat_order))
                chosen = [rng.choice([k for k in by_day[d] if P.slots[k].cat == cat] or by_day[d]) for d in pick]
            else:              # anything goes
                chosen = [rng.choice(by_day[d]) for d in rng.sample(days, rng.randint(1, min(22, len(days))))]
                if rng.random() < 0.15:
                    d = P.slots[chosen[0]].day
                    extra = [k for k in by_day[d] if k != chosen[0]]
                    if extra:
                        chosen.append(rng.choice(extra))
            x = np.zeros(b.nx)
            for k in chosen:
                x[b.xpos[k]] = 1
            v = b.complete(x)
            model_ok = b.broken_rows(v) == 0
            shifts = P.hist[r.id] + [P.slots[k] for k in chosen]
            viol = validator.check_resident(P, r, shifts, check_min=False)
            assert model_ok == (not viol), (name, r.name, sorted(chosen), model_ok, viol[:3])
            if model_ok:
                legal += 1
                soft = validator.soft_resident(P, r, shifts, share)
                for st in P.block_stages:
                    assert abs(b.value(v, st) - soft[st]) < 1e-6, (name, r.name, st, b.value(v, st), soft[st])
            else:
                illegal += 1
                runs_seen += any("days worked in a row" in m for m in viol)
    print(f"{name}: model and validator agree on {legal + illegal} random schedules "
          f"({legal} legal with identical soft scores, {illegal} illegal)")
assert runs_seen, "no schedule exercised the days-in-a-row limit"
P = Problem(pc)
assert P.stages[:5] == ["open shifts", "contract shortfall", "extra places used", "priority 2 rules", "day/evening/night balance"], P.stages
assert P.stages[-1] == "late rules", P.stages
print(f"{runs_seen} of the illegal schedules break the days-in-a-row limit")
print("MODEL AND VALIDATOR AGREE")
