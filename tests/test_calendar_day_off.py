"""Two rules asked for on 12 Dec 2026:
- at most 2 Wednesday nights per interval (hard), ideally at most 1 (soft): the general "count" rule
- a full calendar day (midnight to midnight) off in every 7 days in a row (soft): calendar_day_off

    python -m tests.test_calendar_day_off
"""
from cadence.problem import Problem, DAY
from cadence.generate import make_config
from cadence import solver, validator

cfg = make_config((8, 12), 10, seed=7)
R = cfg["residents"]
for r in R:
    r["rules"] = [
        {"kind": "count", "match": {"nights": True, "weekdays": [2]}, "op": "max", "n": 2, "per": "window", "hard": True, "label": "max 2 Wednesday nights"},
        {"kind": "count", "match": {"nights": True, "weekdays": [2]}, "op": "max", "n": 1, "per": "window", "hard": False, "weight": 10,
         "stage": "P1: Wednesday nights", "label": "ideally 1 Wednesday night"},
        {"kind": "calendar_day_off", "n": 1, "days": 7, "hard": False, "weight": 10, "stage": "P1: calendar day off", "label": "calendar day off in 7"},
    ]
cfg["goal_order"] = ["P1: Wednesday nights", "P1: calendar day off"]
P = Problem(cfg)
S = solver.Scheduler(P, backend="highs", log=lambda *a: None)
res = S.run(seconds=40, polish_seconds=10)
A = res["assignment"]
V, opens, _ = validator.validate(P, A)
assert not V, V[:5]
wed = {r["id"]: sum(1 for k in A[r["id"]] if P.is_night(P.slots[k]) and P.weekday(P.slots[k].day) == 2) for r in R}
assert max(wed.values()) <= 2, wed
goals = {name: last for name, _, last, _ in res["stages"]}
print(f"1. generated: no hard rule broken; Wednesday nights per person {sorted(wed.values())} (hard max 2); "
      f"soft breaches: Wednesday nights {goals['P1: Wednesday nights']:g}, calendar days off {goals['P1: calendar day off']:g}")

# 2. the model's count of the goals matches the checker's, recounted from scratch
m = validator.soft_metrics(P, A)
assert abs(m["P1: Wednesday nights"] - goals["P1: Wednesday nights"]) < 1e-6, (m["P1: Wednesday nights"], goals)
assert abs(m["P1: calendar day off"] - goals["P1: calendar day off"]) < 1e-6, (m["P1: calendar day off"], goals)
print("2. the engine's goal counts match the checker's")

# 3. a night shift's tail takes the next calendar day: a person on nights every day has no full day off,
#    and a day-shift worker with one free day per 7 has none missing
r0 = P.by_id[R[0]["id"]]
q = next(q for q in r0.prules if q["kind"] == "calendar_day_off")
nights = [s for s in P.slot_list if P.is_night(s)]
by_day = {}
for s in nights:
    by_day.setdefault(s.day, s)
every_night = [by_day[d] for d in sorted(by_day)]
over, short = validator.personal_over_short(P, r0, every_night, q)
windows = sum(1 for g in P.calendar_days_off(q) if g[0] >= 0)    # windows inside this block (no history days)
alt = [s for s in every_night if s.day % 2 == 0]                # night, off, night, off: the off days hold a night's tail
_, short_alt = validator.personal_over_short(P, r0, alt, q)
assert short >= windows and short_alt == short, (short, short_alt, windows)
days_only = [s for s in P.slot_list if not P.is_night(s) and s.end <= (s.day + 1) * DAY]
pick = {}
for s in days_only:
    if s.day % 7 != 6:
        pick.setdefault(s.day, s)
_, short_day = validator.personal_over_short(P, r0, list(pick.values()), q)
assert short_day == 0, short_day
detail = validator.personal_detail(P, r0, alt, q)
assert detail and "full calendar day" in detail[0][1], detail
print(f"3. checker: nights every day {short}/{windows} windows short; alternate nights also {short_alt} short "
      f"(the morning after a night is not a full day off); day shifts with every 7th day free: 0 short")
print("ok")
