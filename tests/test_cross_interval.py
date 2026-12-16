"""The intervals before and after (16 Dec 2026): randomised cross-check of the exact model against the independent
validator, with
  - the previous interval's last week (history) and the next interval's first week ("following": its published shifts),
  - adjacent roles ("edge"): the role a person has in the interval before or after, with its own, stricter, limits
    (days in a row, hours in 7 days, rest) and personal rules that reach across (days or nights in a row, a night then a
    day, sequences, rest, hours in 7 days), hard and soft,
and a few direct checks of what each one forbids.

    python -m tests.test_cross_interval
"""
import random
import numpy as np
from cadence.problem import Problem
from cadence.generate import make_config
from cadence.model import Block
from cadence import validator

rng = random.Random(16)


def with_edges(cfg, seed):
    """History for some, following shifts for some, and adjacent roles with stricter rules for most."""
    rr = random.Random(seed)
    n = cfg["n_days"]
    tmpl = cfg["shift_templates"]
    cfg["following"] = []
    for i, r in enumerate(cfg["residents"]):
        if i % 3 != 2:                               # the next interval's published shifts: a run of 2-6 days at its start
            run = rr.randint(2, 6)
            start = rr.randint(0, 2)
            t = rr.choice(tmpl)
            for d in range(n + start, n + start + run):
                cfg["following"].append({"resident": r["id"], "day": d, "start": t["start"], "hours": t["hours"],
                                         "category": t["category"], "name": "next " + t["name"]})
        edge = {}
        if i % 4 != 3:
            edge["before"] = {"limits": {"max_consecutive_days": rr.choice([3, 4]), "max_week_hours": rr.choice([40, 48]),
                                         "min_rest_hours": rr.choice([12, 14]), "rest_ratio": rr.choice([1.0, 1.5])}}
        if i % 4 != 1:
            edge["after"] = {"limits": {"max_consecutive_days": rr.choice([3, 4, 5]), "max_week_hours": rr.choice([36, 44]),
                                        "min_rest_hours": rr.choice([12, 16])}}
        kinds = [("max_days_in_a_row", {"n": 2}), ("max_nights_in_a_row", {"n": 1}), ("no_night_then_day", {}),
                 ("sequence", {"first": {"match": {"nights": True}}, "direction": "after", "within": 2, "then": {"categories": ["day"]}}),
                 ("sequence", {"first": {"match": {"categories": ["day"]}}, "direction": "before", "within": 1, "then": {"nights": True}}),
                 ("min_rest_hours", {"hours": 30}), ("max_week_hours", {"hours": 30})]
        for side in edge:
            k, par = kinds[(i + (side == "after")) % len(kinds)]
            hard = i % 2 == 0 and k not in ("min_rest_hours", "max_week_hours", "max_days_in_a_row")
            edge[side]["rules"] = [dict(par, kind=k, hard=hard, weight=1 + i % 3, label=f"{side} {k}", stage="edge rules")]
        if edge:
            r["edge"] = edge
    return cfg


configs = {
    "8h+12h, history and following": with_edges(make_config((8, 12), 12, seed=11), 1),
    "8h+10h+12h, late overnights": with_edges(make_config((8, 10, 12), 12, seed=22, late_nights=True), 2),
}
_short = with_edges(make_config((8, 12), 10, seed=5, n_days=14), 3)
configs["two-week block, history and following"] = _short

seen = {"after days in a row": 0, "rest before next": 0, "edge rule": 0, "week": 0}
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
        for trial in range(70):
            if trial % 3 == 0:     # the last days of the block: where the next interval's shifts and role matter
                pick = [d for d in days if d >= P.n_days - rng.randint(3, 9) and rng.random() < 0.8]
            elif trial % 3 == 1:   # the first days
                pick = [d for d in days if d < rng.randint(3, 9) and rng.random() < 0.8]
            else:
                pick = rng.sample(days, rng.randint(1, min(20, len(days))))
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
                seen["after days in a row"] += any("interval after" in m for m in viol)
                seen["rest before next"] += any("rest after" in m and "next" not in m for m in viol)
                seen["edge rule"] += any("rule of their role" in m for m in viol)
                seen["week"] += any("7 days from" in m for m in viol)
    print(f"{name}: model and validator agree on {legal + illegal} random schedules ({legal} legal with identical soft scores, {illegal} illegal)")
print("breaches seen:", seen)
assert all(seen.values()), seen

# ---- direct checks ----
cfg = make_config((8, 12), 12, seed=11)
n = cfg["n_days"]
_P0 = Problem(cfg)
def _free(rid):                                   # someone who can work an 8h day on each of the last days, and a night
    rr = _P0.by_id[rid]
    ok = lambda d, cat, h: any(x.day == d and x.cat == cat and (h is None or x.dur == h * 60) and _P0.static_block_reason(rr, x) is None for x in _P0.slots.values())   # noqa: E731
    return all(ok(d, "evening", 8) for d in [n - 9] + list(range(n - 4, n))) and ok(n - 1, "night", 12)
r0 = next(x for x in cfg["residents"] if _free(x["id"]))
day8 = next(t for t in cfg["shift_templates"] if t["category"] == "evening" and t["hours"] == 8)
cfg["history"] = [h for h in cfg["history"] if h["resident"] != r0["id"]]
cfg["following"] = [{"resident": r0["id"], "day": n + d, "start": day8["start"], "hours": 8, "category": "evening", "name": "next evening"} for d in range(3)]
P = Problem(cfg)
r = P.by_id[r0["id"]]
pick = lambda d, cat, h=8: next(k for k, s in P.slots.items() if s.day == d and s.cat == cat and (h is None or s.dur == h * 60)   # noqa: E731
                                and P.static_block_reason(r, s) is None)
v = validator.check_resident(P, r, P.hist[r.id] + [P.slots[pick(d, "evening")] for d in range(n - 3, n)], check_min=False)
assert not v, v                                                    # 3 here + 3 in the next interval = 6: allowed
v = validator.check_resident(P, r, P.hist[r.id] + [P.slots[pick(d, "evening")] for d in range(n - 4, n)], check_min=False)
assert any("7 days worked in a row" in m for m in v), v            # 4 + 3 = 7 > 6
print("the next interval's shifts count toward days in a row:", [m for m in v if "in a row" in m][0])
nk = pick(n - 1, "night", 12)
v = validator.check_resident(P, r, P.hist[r.id] + [P.slots[nk]], check_min=False)
assert any("rest" in m for m in v), v
print("rest before the next interval's first shift:", [m for m in v if "rest" in m][0])
# the role after allows only 3 days in a row: 1 day here + 3 in the next interval is over it
r0["edge"] = {"after": {"limits": {"max_consecutive_days": 3}}}
P = Problem(cfg)
r = P.by_id[r0["id"]]
v = validator.check_resident(P, r, P.hist[r.id] + [P.slots[pick(n - 1, "evening")]], check_min=False)
assert any("reaching into the interval after" in m for m in v), v
print("the next role's lower limit across the boundary:", [m for m in v if "reaching" in m][0])
b = Block(P, r, P.balance_share())
x = np.zeros(b.nx); x[b.xpos[pick(n - 1, "evening")]] = 1
assert b.broken_rows(b.complete(x)) > 0
x = np.zeros(b.nx); x[b.xpos[pick(n - 9, "evening")]] = 1
assert b.broken_rows(b.complete(x)) == 0
print("ALL CROSS-INTERVAL CHECKS PASS")
