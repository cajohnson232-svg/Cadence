"""Class equity (23 Dec 2026): each person's share of a shift type (or an institution), counted over their residency so
far plus this block, kept within their class's mean +- 1 SD (hard: a goal of its own right after filling shifts and the
contract minimums, never a row), and pulled toward the class mean (soft).

    python -m tests.test_class_share
"""
from cadence.problem import Problem, CLASS_STAGE, HEAD_STAGES
from cadence.generate import make_config
from cadence import solver, validator

cfg = make_config((8, 12), 10, seed=11)
R = cfg["residents"]
# nights: the class mean is 30% with an SD of 8 (band 22-38). Priors: the first person has worked far too many nights
# (60 of 100), the second far too few (5 of 100), the third is hopelessly over (190 of 200: even a block with no nights
# cannot bring them back), everyone else sits at the mean.
prior = {R[0]["id"]: (60, 100), R[1]["id"]: (5, 100), R[2]["id"]: (190, 200)}
for r in R:
    pm, pt = prior.get(r["id"], (30, 100))
    r["rules"] = [
        {"kind": "class_share", "match": {"nights": True}, "lo": 22.0, "hi": 38.0, "prior_match": pm, "prior_total": pt,
         "hard": True, "label": "nights within the class range"},
        {"kind": "class_share", "match": {"nights": True}, "lo": 30.0, "hi": 30.0, "prior_match": pm, "prior_total": pt,
         "hard": False, "weight": 10, "stage": "P5: toward the class mean", "label": "nights toward the class mean"},
    ]
cfg["goal_order"] = ["day/evening/night balance", "P5: toward the class mean"]
P = Problem(cfg)
head = [s for s in P.stages if s in HEAD_STAGES]
assert P.stages[len(head)] == CLASS_STAGE, P.stages[:6]
assert P.stages.index("P5: toward the class mean") > P.stages.index(CLASS_STAGE)
print(f"1. stages: {CLASS_STAGE!r} comes right after {head}; the pull toward the mean is a soft goal further down")

S = solver.Scheduler(P, backend="highs", log=lambda *a: None)
res = S.run(seconds=60, polish_seconds=10)
A = res["assignment"]
V, opens, _ = validator.validate(P, A)
assert not V, V[:5]
nights = {r["id"]: sum(1 for k in A[r["id"]] if P.is_night(P.slots[k])) for r in R}
shifts = {r["id"]: sum(1 for k in A[r["id"]] if P.slots[k].counts) for r in R}
share = lambda rid: 100 * (prior.get(rid, (30, 100))[0] + nights[rid]) / (prior.get(rid, (30, 100))[1] + shifts[rid])   # noqa: E731
others = [nights[r["id"]] / max(1, shifts[r["id"]]) for r in R[3:]]
avg = sum(others) / len(others)
assert nights[R[0]["id"]] / max(1, shifts[R[0]["id"]]) < avg, (nights, shifts)
assert nights[R[1]["id"]] / max(1, shifts[R[1]["id"]]) > avg, (nights, shifts)
assert nights[R[2]["id"]] == 0, nights[R[2]["id"]]
goals = {name: last for name, _, last, _ in res["stages"]}
print(f"2. generated, no hard rule broken, {len(opens)} open: too many nights before -> {nights[R[0]['id']]} of {shifts[R[0]['id']]} now "
      f"(residency share {share(R[0]['id']):.1f}%); too few -> {nights[R[1]['id']]} of {shifts[R[1]['id']]} ({share(R[1]['id']):.1f}%); "
      f"hopelessly over -> no nights ({share(R[2]['id']):.1f}%); everyone else {avg:.0%} of their shifts on nights")
inside = [r["id"] for r in R[3:] if not 22 - 1e-9 <= share(r["id"]) <= 38 + 1e-9]
assert not inside, [(rid, share(rid)) for rid in inside]
print(f"3. everyone who can be is inside the class range; range breach left: {goals[CLASS_STAGE]:.2f} shifts' worth (the hopeless one)")

m = validator.soft_metrics(P, A)
for st in (CLASS_STAGE, "P5: toward the class mean"):
    assert abs(m[st] - goals[st]) < 1e-6, (st, m[st], goals[st])
print("4. the engine's goal counts match the checker's")

# 5. a side the block cannot move toward is left out: someone with no night shift open to them, already below the range
cfg2 = make_config((8, 12), 10, seed=11)
r = cfg2["residents"][0]
r["only_shifts"] = [t.get("ref", t["name"]) for t in cfg2["shift_templates"] if t["category"] != "night"]
r["rules"] = [{"kind": "class_share", "match": {"nights": True}, "lo": 22.0, "hi": 38.0, "prior_match": 5, "prior_total": 100, "hard": True}]
P2 = Problem(cfg2)
q = P2.by_id[r["id"]].prules[0]
assert P2.class_sides(P2.by_id[r["id"]], q) == (False, True)
assert validator.personal_over_short(P2, P2.by_id[r["id"]], [], q) == (0, 0)
# and with nights open, the same person is short: (22% x 100 - 100 x 5) / 100 = 17 shifts' worth
r2 = cfg2["residents"][1]
r2["rules"] = [dict(r["rules"][0])]
P3 = Problem(cfg2)
q3 = P3.by_id[r2["id"]].prules[0]
assert P3.class_sides(P3.by_id[r2["id"]], q3) == (True, True)
assert abs(validator.personal_over_short(P3, P3.by_id[r2["id"]], [], q3)[0] - 17) < 1e-9
print("5. a side nothing in the block can move toward is left out; otherwise the breach is in shifts' worth")
print("ok")
