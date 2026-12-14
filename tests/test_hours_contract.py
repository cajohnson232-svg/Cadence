"""Contracts in hours instead of shifts (14 Dec 2026): a role can give its people a minimum and maximum number of hours
for the block. The engine keeps everyone at or under their maximum hours (hard), counts any shortfall below the
minimum in hours (the contract-shortfall goal), and still follows every other rule.

    python -m tests.test_hours_contract
"""
import copy
from cadence.problem import Problem
from cadence.generate import make_config
from cadence import solver, validator

cfg = make_config((8, 12), 12, seed=5)          # 8- and 12-hour shifts mixed
R = cfg["residents"]
hours_people = R[:4]
for r in hours_people:                          # a contract of 150 to 160 hours instead of a shift count
    r["hours_min"], r["hours_max"] = 150, 160
    r.pop("shifts_min", None); r.pop("shifts_max", None)       # as the app sends it: hours only
P = Problem(copy.deepcopy(cfg))
lens = sorted({s.dur for s in P.slot_list})
assert len(lens) >= 2, lens
for r in P.residents[:4]:
    assert r.minutes_min == 9000 and r.minutes_max == 9600
    assert r.shifts_max == 9600 // lens[0] and r.shifts_min == -(-9000 // lens[-1])
print(f"1. hours contracts read: 150-160 h; loose shift bounds for the heuristics {P.residents[0].shifts_min}-{P.residents[0].shifts_max} (shifts of {[l / 60 for l in lens]} h)")

S = solver.Scheduler(P, backend="highs", log=lambda *a: None)
res = S.run(seconds=40, polish_seconds=10)
A = res["assignment"]
V, opens, short = validator.validate(P, A)
assert not V, V[:5]
for r in P.residents[:4]:
    h = sum(P.slots[k].dur for k in A[r.id]) / 60
    assert h <= 160 + 1e-9, (r.id, h)
print("2. generated: no hard rule broken; hours of the hours-contract people: "
      + ", ".join(f"{sum(P.slots[k].dur for k in A[r.id]) / 60:g}" for r in P.residents[:4]) + " (max 160)")

m = validator.soft_metrics(P, A)
goals = {name: last for name, _, last, _ in res["stages"]}
assert abs(m["contract shortfall"] - goals["contract shortfall"]) < 1e-6, (m["contract shortfall"], goals["contract shortfall"])
print(f"3. the contract-shortfall goal agrees between engine and checker ({m['contract shortfall']:g})")

# 4. the checker: over the hours maximum is a hard breach; under the minimum is shortfall, in hours
r0 = P.residents[0]
lots = [s for s in P.slot_list][:0]
by_day = {}
for s in sorted(P.slot_list, key=lambda s: -s.dur):
    by_day.setdefault(s.day, s)
too_many = list(by_day.values())[:16]           # sixteen 12-hour shifts: 192 h
v = validator.check_resident(P, r0, too_many, check_min=False)
assert any("contract maximum 160 hours" in x for x in v), v
few = list(by_day.values())[:10]                 # 120 h
mm = validator.soft_resident(P, r0, few, P.balance_share())
assert abs(mm["contract shortfall"] - (150 - sum(s.dur for s in few) / 60)) < 1e-9, mm["contract shortfall"]
print(f"4. checker: {sum(s.dur for s in too_many) / 60:g} h breaks the 160 h maximum; {sum(s.dur for s in few) / 60:g} h is "
      f"{mm['contract shortfall']:g} h short of 150")
print("ok")
