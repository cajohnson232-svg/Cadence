"""A shift that does not count toward the shift total, open to residents at any institution (14 Dec 2026: UT Houston's
in-training exam, 8am-1pm on four days, everyone takes it exactly once).

1. Random schedules (many holding an exam and another shift on one day): the exact model and the independent checker
   agree on what is legal and on every soft score.
2. Full solves (HiGHS and CP-SAT): everyone takes exactly one exam; never a night the evening before; an exam and a
   night that evening are allowed, an exam and a day or evening shift that day are not; the exam is not in anyone's
   shift count, contract, balance or night share, but it is in their hours and it is not a day off; someone assigned
   to one site only can still take it.

    python -m tests.test_exam_shift
"""
import copy
import random
import numpy as np
from cadence.problem import Problem
from cadence.generate import make_config
from cadence.model import Block
from cadence import solver, validator, report

EXAM_DAYS = [8, 9, 10, 11]                          # Tue 12 to Fri 15 Jan 2027 (day 0 is Monday 4 Jan)


def exam_config(seed=11, soft_evening=True):
    cfg = make_config((8, 12), 12, seed=seed)
    cfg["rules"]["min_rest_hours"] = 11              # UT Houston's 11-hour turnaround: not applied around the exam
    n = len(cfg["residents"])
    lo, hi = n // 4 - 1, -(-n // 4) + 1
    sites = sorted({t["site"] for t in cfg["shift_templates"]})
    cfg["shift_templates"].append({"name": "Exam", "ref": "exam", "site": sites[0], "pod": "", "category": "day", "start": "08:00",
                                   "hours": 5, "headcount": lo, "max_headcount": hi, "min_pgy": 1, "only_days": EXAM_DAYS,
                                   "counts": False, "any_site": True})
    cfg["residents"][0]["sites"] = [sites[-1]]       # only at the other site: may still take the exam
    for i, r in enumerate(cfg["residents"]):
        r["vacation"] = [d for d in r.get("vacation", []) if d not in EXAM_DAYS]     # everyone here can sit it
        r["rules"] = [
            {"kind": "count", "match": {"refs": ["exam"]}, "op": "max", "n": 1, "hard": True, "label": "at most one exam"},
            {"kind": "count", "match": {"refs": ["exam"]}, "op": "min", "n": 1, "hard": True, "label": "at least one exam"},
            {"kind": "sequence", "first": {"match": {"refs": ["exam"]}}, "direction": "before", "within": 1,
             "then": {"nights": True}, "hard": True, "label": "no night before the exam"},
        ]
        if soft_evening:
            r["rules"].append({"kind": "sequence", "first": {"match": {"refs": ["exam"]}}, "direction": "before", "within": 1,
                               "then": {"categories": ["evening"]}, "hard": False, "weight": 10, "stage": "P1: no evening before the exam",
                               "label": "no evening before the exam"})
        # other kinds that count shifts or days, to see the exam left out of (or kept in) each the same way
        extra = [("max_shifts", {"n": 9}), ("max_shifts_per_week", {"n": 4}), ("max_days_in_a_row", {"n": 4}),
                 ("calendar_day_off", {"n": 1, "days": 7}), ("count", {"match": {}, "op": "max", "n": 3, "per": "week"})][i % 5]
        r["rules"].append(dict(extra[1], kind=extra[0], hard=False, weight=1, stage="P9: others", label=extra[0]))
    cfg["goal_order"] = ["P1: no evening before the exam"] if soft_evening else []
    return cfg


# ---- 1. random cross-check ----------------------------------------------------------------------------------------
rng = random.Random(5)
cfg = exam_config()
P = Problem(cfg)
exam = [s for s in P.slot_list if not s.counts]
assert len(exam) == 4 and all(s.any_site and s.cap > s.need and s.want == s.cap for s in exam)
share = P.balance_share()
legal = illegal = pairs = 0
for r in P.residents:
    b = Block(P, r, share)
    by_day = {}
    for k in b.keys:
        by_day.setdefault(P.slots[k].day, []).append(k)
    days = sorted(by_day)
    ex = [k for k in b.keys if not P.slots[k].counts]
    assert ex, f"{r.name} cannot take the exam"
    for trial in range(120):
        chosen = [rng.choice([k for k in by_day[d] if P.slots[k].counts]) for d in rng.sample(days, rng.randint(3, min(20, len(days))))]
        if rng.random() < 0.8:                       # an exam, often on a day that already has a shift
            e = rng.choice(ex)
            chosen.append(e)
            pairs += any(P.slots[k].day == P.slots[e].day for k in chosen if k != e)
            if rng.random() < 0.15:
                chosen.append(rng.choice(ex))        # two exams: always illegal
        chosen = list(dict.fromkeys(chosen))
        x = np.zeros(b.nx)
        for k in chosen:
            x[b.xpos[k]] = 1
        v = b.complete(x)
        model_ok = b.broken_rows(v) == 0
        shifts = P.hist[r.id] + [P.slots[k] for k in chosen]
        viol = validator.check_resident(P, r, shifts, check_min=False)
        assert model_ok == (not viol), (r.name, sorted(chosen), model_ok, viol[:3])
        if model_ok:
            legal += 1
            soft = validator.soft_resident(P, r, shifts, share)
            for st in P.block_stages:
                assert abs(b.value(v, st) - soft[st]) < 1e-6, (r.name, st, b.value(v, st), soft[st], sorted(chosen))
        else:
            illegal += 1
print(f"1. model and checker agree on {legal + illegal} random schedules ({legal} legal, {illegal} illegal; "
      f"{pairs} with an exam and another shift on one day)")
assert legal > 200 and pairs > 500

# the same-day rule, directly
r = P.residents[1]
e = next(s for s in exam if P.static_block_reason(r, s) is None)
same = [s for s in P.slot_list if s.day == e.day and s.counts and P.static_block_reason(r, s) is None]
night = [s for s in same if P.is_night(s)]
day_or_eve = [s for s in same if not P.is_night(s)]
assert night and day_or_eve
assert P.rules.min_rest_minutes == 660 and night[0].start - e.end < 660     # less than 11 hours later, and still allowed
assert not [m for m in validator.check_resident(P, r, [e, night[0]], check_min=False) if "two shifts" in m or "rest" in m]
assert [m for m in validator.check_resident(P, r, [e, day_or_eve[0]], check_min=False) if "two shifts" in m or "rest" in m]
eve_before = [s for s in P.slot_list if s.day == e.day - 1 and P.is_night(s) and P.static_block_reason(r, s) is None]
assert any("no night before the exam" in m for m in validator.check_resident(P, r, [eve_before[0], e], check_min=False))
# not a day off: the exam alone on a day keeps the calendar day and the 24h break from being there
assert e.day not in validator._free_days(P, r, [e])
print("2. same day: an exam then a night that evening is allowed, an exam and a day or evening shift is not; "
      "a night the evening before is refused; the exam day is not a day off")


# ---- 3. full solves ----------------------------------------------------------------------------------------------
def solve(backend, seconds=60):
    P = Problem(exam_config(seed=11))
    S = solver.Scheduler(P, backend=backend, log=lambda *a: None)
    res = S.run(seconds=seconds, polish_seconds=6)
    A = res["assignment"]
    V, opens, short = validator.validate(P, A)
    assert not V, V[:5]
    n_exam = {rid: sum(1 for k in keys if not P.slots[k].counts) for rid, keys in A.items()}
    assert all(c == 1 for c in n_exam.values()), {P.by_id[rid].name: c for rid, c in n_exam.items() if c != 1}
    for rid, keys in A.items():
        mine = [P.slots[k] for k in keys]
        r = P.by_id[rid]
        e = next(s for s in mine if not s.counts)
        assert not any(P.is_night(s) and s.day == e.day - 1 for s in mine), r.name
        assert all(s.start >= e.end + P.rest_need(e, s, r) for s in mine if s.day == e.day and s.counts), r.name
        assert sum(1 for s in mine if s.counts) <= r.shifts_max
    for s in exam:
        n = sum(1 for keys in A.values() for k in keys if k == s.key)
        assert s.need <= n <= s.cap, (s.name, n)
    rep = report.result(P, res, V, opens, short, [], [], [])
    people = {p["id"]: p for p in rep["residents"]}
    for rid, keys in A.items():
        assert people[rid]["shifts"] == sum(1 for k in keys if P.slots[k].counts)
        assert people[rid]["not_counted"] == ["Exam"]
    assert rep["validator"]["extra_places_used"] == validator.extra_places(P, A) and \
        not any(not P.slots[s.key].counts for s in P.slot_list if sum(1 for ks in A.values() for k in ks if k == s.key) > s.want)
    m = validator.soft_metrics(P, A)
    goals = {name: last for name, _, last, _ in res["stages"]}
    scale = {"day/evening/night balance": 10.0, "site split": 100.0}
    for g, v in m.items():
        assert abs(goals.get(g, v / scale.get(g, 1)) - v / scale.get(g, 1)) < 1e-6 or g in ("open shifts",), (g, goals.get(g), v)
    assert P.stages[0] == "required shifts missed" and goals["required shifts missed"] == 0
    both = sum(1 for keys in A.values() if any(not P.slots[k].counts and any(P.slots[j].day == P.slots[k].day and P.slots[j].counts
                                                                             for j in keys) for k in keys))
    site_only = P.residents[0]
    assert any(not P.slots[k].counts for k in A[site_only.id])
    print(f"3. {backend}: everyone takes exactly one exam ({len(A)} people; per day "
          f"{[sum(1 for ks in A.values() for k in ks if k == s.key) for s in exam]}), never after a night; "
          f"{both} work a later shift the same day; {len(opens)} open shifts; {site_only.name} (one site only) took it; "
          f"P1 evening-before score {m['P1: no evening before the exam']:g}")


solve("highs")
solve("cpsat")
print("ok")
