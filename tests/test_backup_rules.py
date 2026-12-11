"""Backup rules: each one is kept by the backup optimisation, and its separate checker catches each one when broken.

    python -m tests.test_backup_rules          (under a minute)
"""
import copy
from cadence.generate import make_config
from cadence.problem import Problem
from cadence import backup, solver

cfg = make_config((8, 12), 12, seed=5)
P0 = Problem(cfg)
A = solver.greedy(P0)
seniors = [r["id"] for r in cfg["residents"] if r["pgy"] >= 2]


def run(rules, eligible=None):
    c = copy.deepcopy(cfg)
    c["backup"] = [{"name": "Backup", "ref": "bk", "site": "", "category": cfg["shift_templates"][0]["category"], "start": "07:00", "hours": 24,
                    "weekdays": list(range(7)), "headcount": 1, "eligible": eligible or seniors, "rules": rules}]
    P = Problem(c)
    R = backup.assign(P, A, seconds=30)
    return P, R


def nights_on(P, rid, day):
    return any(P.is_night(P.slots[k]) and P.slots[k].day == day for k in A[rid]) or any(P.is_night(s) and s.day == day for s in P.hist[rid])


# 1. not the day after / before a night shift, not next to vacation
P, R = run({"not_after_night": True, "not_before_night": True, "not_next_to_vacation": True, "max_per_person": None})
assert not backup.check(P, A, R), backup.check(P, A, R)[:5]
on = [(rid, e["day"]) for e in R["days"] for rid in e["assigned"]]
assert on, "some backup days were filled"
assert not any(nights_on(P, rid, d - 1) for rid, d in on), "backup the day after a night"
assert not any(nights_on(P, rid, d + 1) for rid, d in on), "backup the day before a night"
assert not any((d - 1) in P.by_id[rid].vacation or (d + 1) in P.by_id[rid].vacation for rid, d in on), "backup next to vacation"
print(f"kept: not after or before a night, not next to vacation ({len(on)} backup days filled, {len(R['open'])} open)")

# 2. the checker catches each of them when broken (move one backup day onto a forbidden day)
P2, R2 = run({"max_per_person": None})
for rule, bad_day, word in [("not_after_night", lambda rid: next((d + 1 for d in range(P2.n_days - 1) if nights_on(P2, rid, d)), None), "the day after"),
                            ("not_before_night", lambda rid: next((d - 1 for d in range(1, P2.n_days) if nights_on(P2, rid, d)), None), "the day before"),
                            ("not_next_to_vacation", lambda rid: next((d - 1 for d in sorted(P2.by_id[rid].vacation) if d - 1 >= 0 and d - 1 not in P2.by_id[rid].vacation), None), "next to vacation")]:
    c = copy.deepcopy(P2.cfg); c["backup"][0]["rules"][rule] = True
    Pc = Problem(c)
    rid, d = next((rid, bad_day(rid)) for rid in seniors if bad_day(rid) is not None)
    fake = {"days": [{"line": 0, "name": "Backup", "day": d, "start": d * 1440 + 420, "end": d * 1440 + 420 + 1440, "need": 1, "assigned": [rid]}]}
    v = backup.check(Pc, A, fake)
    assert any(word in m for m in v), (rule, v)
print("caught: a backup day after a night, before a night, and next to vacation")

# 3. a minimum per person is aimed for, and a maximum still holds
P3, R3 = run({"min_per_person": 1, "max_per_person": 3})
assert not backup.check(P3, A, R3), backup.check(P3, A, R3)[:5]
per = R3["per_resident"]
assert all(per.get(rid, 0) <= 3 for rid in seniors)
low = [rid for rid in seniors if per.get(rid, 0) < 1]
assert len(low) == len(R3["below_minimum"]), (low, R3["below_minimum"])
print(f"minimum 1 each: {len(seniors) - len(low)} of {len(seniors)} eligible people have at least one; "
      f"{len(R3['below_minimum'])} listed as below it; none above 3")
assert len(low) <= max(0, len(seniors) - sum(1 for e in R3["days"] if e["assigned"])), "someone was left at 0 while others had more than one"

# 4. (10 Dec 2026) not the day before a day shift, not the day after a swing or night shift, and never a day that
#    would make more than the days-in-a-row limit if called in; with no two backups in a row
cfg4 = copy.deepcopy(cfg); cfg4["rules"]["max_consecutive_days"] = 5
P0 = Problem(cfg4)
def cat_on(P, rid, day, cats):
    return any(P.slots[k].cat in cats and P.slots[k].day == day for k in A[rid]) or any(s.cat in cats and s.day == day for s in P.hist[rid])
def run4(rules):
    c = copy.deepcopy(cfg4)
    c["backup"] = [{"name": "Backup", "ref": "bk", "site": "", "category": "day", "start": "06:00", "hours": 24,
                    "weekdays": list(range(7)), "headcount": 1, "eligible": seniors, "rules": rules}]
    P = Problem(c)
    return P, backup.assign(P, A, seconds=30)
rules4 = {"not_before_categories": ["day"], "not_after_categories": ["swing", "night"], "within_days_in_a_row": True, "min_days_between": 1}
P4, R4 = run4(rules4)
assert not backup.check(P4, A, R4), backup.check(P4, A, R4)[:5]
on4 = [(rid, e["day"]) for e in R4["days"] for rid in e["assigned"]]
assert on4, "some backup days were filled"
assert not any(cat_on(P4, rid, d + 1, {"day"}) for rid, d in on4), "backup the day before a day shift"
assert not any(cat_on(P4, rid, d - 1, {"swing", "night"}) for rid, d in on4), "backup the day after a swing or night"
from cadence.validator import worked as _worked
assert all(backup.run_if_called(P4, P4.by_id[rid], d, _worked(P4, P4.by_id[rid], A)) <= 5 for rid, d in on4), "a backup that would make 6 in a row"
mine = {}
for rid, d in on4:
    mine.setdefault(rid, []).append(d)
assert all(y - x > 1 for ds in mine.values() for x, y in zip(sorted(ds), sorted(ds)[1:])), "two backups in a row"
reasons = {x["reason"] for e in R4["open"] for x in e["reasons"]}
print(f"kept: not before a day shift, not after a swing/night, no 6th day if called in, none back to back ({len(on4)} filled, {len(R4['open'])} open)")

# the checker catches each one when broken
P5, _ = run4({})
for rule, val, find, word in [
        ("not_before_categories", ["day"], lambda rid: next((d - 1 for d in range(1, P5.n_days) if cat_on(P5, rid, d, {"day"}) and not cat_on(P5, rid, d - 1, {"day", "evening", "swing", "night"})), None), "the day before"),
        ("not_after_categories", ["swing"], lambda rid: next((d + 1 for d in range(P5.n_days - 1) if cat_on(P5, rid, d, {"swing"}) and not cat_on(P5, rid, d + 1, {"day", "evening", "swing", "night"})), None), "the day after"),
        ("within_days_in_a_row", True, lambda rid: next((d for d in range(P5.n_days) if backup.run_if_called(P5, P5.by_id[rid], d, _worked(P5, P5.by_id[rid], A)) > 5), None), "if called in")]:
    c = copy.deepcopy(P5.cfg); c["backup"][0]["rules"][rule] = val
    Pc = Problem(c)
    hit = next(((rid, find(rid)) for rid in seniors if find(rid) is not None), None)
    assert hit, f"no example day for {rule} in this test schedule"
    rid, d = hit
    fake = {"days": [{"line": 0, "name": "Backup", "day": d, "start": d * 1440 + 360, "end": d * 1440 + 360 + 1440, "need": 1, "assigned": [rid]}]}
    v = backup.check(Pc, A, fake)
    assert any(word in m for m in v), (rule, v)
    assert backup.static_reason(Pc, backup.lines(Pc)[0], Pc.by_id[rid], d, _worked(Pc, Pc.by_id[rid], A)), (rule, "the optimisation would allow it")
print("caught: the day before a day shift, the day after a swing shift, and a 6th day in a row if called in")
print("ALL BACKUP RULE TESTS PASSED")
