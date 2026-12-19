"""At least n nights in a row (19 Dec 2026): no solo night, checked model against validator.

  - a run of nights starting in the block must be n long; past the block's end the run may stop only when the next
    interval's role can carry it on (open_end); the next interval's published first week counts as it stands
  - a run the previous interval carried to its last day must be finished in this block (a minimum: a shortfall)
  - hard (no run shorter) and soft (each missing night counts), with history and following shifts

    python -m tests.test_min_nights
"""
import random
import numpy as np
from cadence.problem import Problem, _prule
from cadence.generate import make_config
from cadence.model import Block
from cadence import solver, validator

rng = random.Random(19)


def night_tmpl(cfg):
    return next(t for t in cfg["shift_templates"] if t["category"] in cfg.get("night_categories", ["night"]))


def with_rules(cfg, seed):
    rr = random.Random(seed)
    n = cfg["n_days"]
    nt = night_tmpl(cfg)
    cfg["history"], cfg["following"] = [], []
    for i, r in enumerate(cfg["residents"]):
        if i % 3 == 0:          # the previous interval ended on a run of 1 or 2 nights
            for d in range(-rr.randint(1, 2), 0):
                cfg["history"].append({"resident": r["id"], "day": d, "start": nt["start"], "hours": nt["hours"], "category": nt["category"]})
        if i % 3 == 1:          # the next interval is published: a night on its first day for some
            if rr.random() < 0.5:
                cfg["following"].append({"resident": r["id"], "day": n, "start": nt["start"], "hours": nt["hours"], "category": nt["category"]})
            else:
                t = next(t for t in cfg["shift_templates"] if t["category"] == "day")
                cfg["following"].append({"resident": r["id"], "day": n + 1, "start": t["start"], "hours": t["hours"], "category": "day"})
        r["rules"] = r.get("rules", []) + [
            {"kind": "min_nights_in_a_row", "n": 2, "hard": True, "open_end": i % 2 == 0, "label": "no solo nights"},
            {"kind": "min_nights_in_a_row", "n": 3, "hard": False, "open_end": i % 2 == 0, "weight": 4, "stage": "nights", "label": "3 nights in a row"}]
        if i % 5 == 4:          # a soft-only person: the minimum of 2 as a goal too
            r["rules"][-2]["hard"] = False
            r["rules"][-2].update(weight=2, stage="nights")
    cfg["goal_order"] = cfg.get("goal_order", []) + ["nights"]
    return cfg


configs = {"8h+12h": with_rules(make_config((8, 12), 12, seed=41), 1),
           "8h+10h+12h, late overnights": with_rules(make_config((8, 10, 12), 12, seed=42, late_nights=True), 2)}

seen = {"over": 0, "short": 0}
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
        for trial in range(90):
            if trial % 3 == 0:              # runs of nights of random lengths, often at the edges
                pick, d = [], rng.choice([0, 0, P.n_days - 3, rng.randrange(P.n_days)])
                for _ in range(rng.randint(1, 3)):
                    L = rng.randint(1, 4)
                    pick += [e for e in range(d, d + L) if e in by_day]
                    d += L + rng.randint(1, 4)
                nightly = True
            else:
                pick, nightly = rng.sample(days, rng.randint(1, min(16, len(days)))), trial % 2 == 0
            chosen = []
            for d in sorted(set(pick)):
                opts = [k for k in by_day[d] if P.is_night(P.slots[k]) == nightly] or by_day[d]
                chosen.append(rng.choice(opts))
            x = np.zeros(b.nx)
            for k in chosen:
                x[b.xpos[k]] = 1
            v = b.complete(x)
            model_ok = b.broken_rows(v) == 0
            shifts = P.hist[r.id] + [P.slots[k] for k in chosen]
            viol = validator.check_resident(P, r, shifts, check_min=False)
            assert model_ok == (not viol), (name, r.name, sorted(chosen), model_ok, viol[:4])
            for q in r.prules:
                if q["kind"] == "min_nights_in_a_row":
                    o, s = validator.personal_over_short(P, r, shifts, q)
                    seen["over"] += o > 0
                    seen["short"] += s > 0
            if model_ok:
                legal += 1
                soft = validator.soft_resident(P, r, shifts, share)
                for st in P.block_stages:
                    assert abs(b.value(v, st) - soft[st]) < 1e-6, (name, r.name, st, b.value(v, st), soft[st], sorted(chosen))
            else:
                illegal += 1
    print(f"{name}: model and validator agree on {legal + illegal} random schedules ({legal} legal, {illegal} illegal)")
print("seen:", seen)
assert seen["over"] and seen["short"], seen

# ---- direct checks ----
cfg = make_config((8, 12), 12, seed=41)
nt = night_tmpl(cfg)
n = cfg["n_days"]
P = Problem(cfg)
r = P.residents[0]
N = {d: next(s for s in P.slot_list if s.day == d and P.is_night(s)) for d in range(n)}
q2 = _prule({"kind": "min_nights_in_a_row", "n": 2, "hard": True, "label": "x"})
q2o = _prule({"kind": "min_nights_in_a_row", "n": 2, "hard": True, "open_end": True, "label": "x"})
q3 = _prule({"kind": "min_nights_in_a_row", "n": 3, "hard": False, "weight": 1, "label": "x"})
os = validator.personal_over_short
assert os(P, r, [N[3]], q2) == (1, 0)                                  # a solo night
assert os(P, r, [N[3], N[4]], q2) == (0, 0)                            # two in a row
assert os(P, r, [N[3], N[4]], q3) == (1, 0)                            # two, when three are wanted: one short
assert os(P, r, [N[3], N[5]], q3) == (3, 0), os(P, r, [N[3], N[5]], q3)  # 3: day 4 missing (1); 5: days 6, 7 (2)
assert os(P, r, [N[n - 1]], q2) == (1, 0)                              # a solo night on the last day: not allowed...
assert os(P, r, [N[n - 1]], q2o) == (0, 0)                             # ...unless the next role carries it on
assert os(P, r, [N[n - 2]], q2o) == (1, 0)                             # open end only past the block's last day
print("1. a solo night breaks it; two in a row meet 2; the last day may stop only with an open end")

cfg["history"] = [{"resident": r.name and P.residents[0].id, "day": -1, "start": nt["start"], "hours": nt["hours"], "category": nt["category"]}]
P = Problem(cfg)
r = P.residents[0]
assert os(P, r, P.hist[r.id], q2) == (0, 1)                            # the previous interval's solo night at its end
assert os(P, r, P.hist[r.id] + [N[0]], q2) == (0, 0)                   # ...finished on day 0
assert os(P, r, P.hist[r.id] + [N[0]], q3) == (0, 1)                   # ...three wanted: day 1 too
print("2. a run carried from the previous interval: finished here (a shortfall if not)")

cfg.pop("history")
cfg["following"] = [{"resident": P.residents[0].id, "day": n, "start": nt["start"], "hours": nt["hours"], "category": nt["category"]}]
P = Problem(cfg)
r = P.residents[0]
assert os(P, r, P.hist[r.id] + [N[n - 1]], q2) == (0, 0)               # continues into the published next interval
assert os(P, r, P.hist[r.id] + [N[n - 2]], q2) == (1, 0)
print("3. the next interval's published first week counts as it stands")

# 4. generated end to end: no hard rule broken; no run shorter than 2 starting in the block, except at the end with an
#    open end; the previous interval's solo night is finished
cfg = make_config((8, 12), 10, seed=43)
nt = night_tmpl(cfg)
n = cfg["n_days"]
for i, rr in enumerate(cfg["residents"]):
    rr["rules"] = [{"kind": "min_nights_in_a_row", "n": 2, "hard": True, "open_end": i % 2 == 0, "label": "no solo nights"},
                   {"kind": "min_nights_in_a_row", "n": 3, "hard": False, "weight": 5, "stage": "nights", "label": "3 in a row"}]
cfg["goal_order"] = ["nights"] + cfg.get("goal_order", [])
cfg["history"] = [{"resident": cfg["residents"][1]["id"], "day": -1, "start": nt["start"], "hours": nt["hours"], "category": nt["category"]}]
P = Problem(cfg)
S = solver.Scheduler(P, backend="highs", log=lambda *a: None)
A = S.run(seconds=40, polish_seconds=5)["assignment"]
V, _, _ = validator.validate(P, A)
assert not V, V[:5]
runs3 = total = 0
for i, rr in enumerate(P.residents):
    nights = sorted({P.slots[k].day for k in A[rr.id] if P.is_night(P.slots[k])} | {h.day for h in P.hist[rr.id] if P.is_night(h)})
    runs, cur = [], []
    for d in nights:
        if cur and d != cur[-1] + 1:
            runs.append(cur); cur = []
        cur.append(d)
    runs += [cur] if cur else []
    for x in runs:
        if x[-1] < 0:
            continue
        total += 1
        runs3 += len(x) >= 3
        assert len(x) >= 2 or (x[-1] == n - 1 and i % 2 == 0), (rr.name, x)
assert 0 in {P.slots[k].day for k in A[P.residents[1].id] if P.is_night(P.slots[k])}, "the carried solo night is finished on day 0"
print(f"4. generated: no hard rule broken; {total} runs of nights, none shorter than 2 (but at an open end), {runs3} of 3 or more; "
      f"the previous interval's solo night finished on day 0")
print("ok")
