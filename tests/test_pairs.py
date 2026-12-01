"""Rules about two people: apart (never on shift at the same time) and together (whenever A works, B is on a shift
that overlaps it), hard and soft, both solvers.

    python -m tests.test_pairs
"""
import sys
from cadence.problem import Problem
from cadence.generate import make_config
from cadence import solver, validator, mip

cfg = make_config((8, 12), 10, seed=7)
R = cfg["residents"]
cfg["goal_order"] = ["pairs soft"]
cfg["pairs"] = [
    {"a": R[0]["id"], "b": R[1]["id"], "together": False, "hard": True, "label": "apart (hard)"},
    {"a": R[2]["id"], "b": R[3]["id"], "together": True, "hard": True, "label": "with (hard)"},
    {"a": R[4]["id"], "b": R[5]["id"], "together": False, "hard": False, "weight": 3, "stage": "pairs soft", "label": "apart (soft)"},
    {"a": R[6]["id"], "b": R[7]["id"], "together": True, "hard": False, "weight": 2, "stage": "pairs soft", "label": "with (soft)",
     "from_day": 7, "to_day": 20},
]


def independent(P, A, q):
    """The rule counted again, from the clock times alone."""
    sa = [P.slots[k] for k in A[q["a"]] if q.get("from_day", -99) <= P.slots[k].day <= q.get("to_day", 99)]
    sb = [P.slots[k] for k in A[q["b"]]]
    ov = lambda x, y: x.start < y.end and y.start < x.end                       # noqa: E731
    if q["together"]:
        return sum(1 for x in sa if not any(ov(x, y) for y in sb))
    return sum(1 for x in sa for y in sb if ov(x, y))


# the checker finds a hand-made breach of each kind
P = Problem(cfg)
A = {r.id: [] for r in P.residents}
s0 = next(s for s in P.slot_list if s.cap >= 1 and P.static_block_reason(P.by_id[R[0]["id"]], s) is None)
s1 = next(s for s in P.slot_list if s.key != s0.key and P.overlap(s0, s) and P.static_block_reason(P.by_id[R[1]["id"]], s) is None)
A[R[0]["id"]] = [s0.key]; A[R[1]["id"]] = [s1.key]; A[R[2]["id"]] = [s0.key]
V = validator.pair_violations(P, A)
assert any("apart (hard)" in v for v in V) and any("with (hard)" in v for v in V), V
print("1. the checker finds people on overlapping shifts, and A working without B:", len(V), "hard breaches")

for backend in ["highs"] + (["cpsat"] if mip.have_cpsat() else []):
    P = Problem(cfg)
    S = solver.Scheduler(P, backend=backend, log=lambda *a: None)
    res = S.run(seconds=60, polish_seconds=10)
    A = res["assignment"]
    V, opens, short = validator.validate(P, A)
    assert not V, V[:5]
    for q in cfg["pairs"]:
        n = independent(P, A, q)
        if q["hard"]:
            assert n == 0, (q["label"], n)
    soft = sum(q.get("weight", 1) * independent(P, A, q) for q in cfg["pairs"] if not q["hard"])
    goals = {name: last for name, _, last, _ in res["stages"]}
    assert abs(goals["pairs soft"] - soft) < 1e-6, (goals["pairs soft"], soft)
    assert abs(validator.soft_metrics(P, A)["pairs soft"] - soft) < 1e-6
    a2 = len(A[R[2]["id"]])
    print(f"2. {backend}: no hard rule broken; hard apart and together hold ({R[2]['name']} works {a2} shifts, each with "
          f"{R[3]['name']} on); soft two-person goal {soft:g} (engine and checker agree); {sum(n for _, n in opens)} open")

# check.py (the hand-edited schedule check) names the broken two-person rule and gives examples
import json, os, subprocess, tempfile
with tempfile.TemporaryDirectory() as tmp:
    P = Problem(cfg)
    rows = [{"resident": R[i]["id"], "day": s.day, "name": s.name, "start": s.start, "end": s.end, "ref": s.ref}
            for i, s in [(0, s0), (1, s1), (2, s0), (4, s0), (5, s1)]]
    json.dump(rows, open(f"{tmp}/s.json", "w")); json.dump(cfg, open(f"{tmp}/c.json", "w"))
    out = subprocess.run([sys.executable, "check.py", f"{tmp}/c.json", "--schedule", f"{tmp}/s.json", "--examples", "apart (soft)"],
                         capture_output=True, text=True, cwd=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    assert out.returncode == 0, out.stderr[-2000:]
    c = json.loads(out.stdout)
    texts = [v["text"] for v in c["violations"]]
    assert any("apart (hard)" in x for x in texts) and any("with (hard)" in x for x in texts), texts
    assert len(c["examples"]) == 1 and R[5]["name"] in c["examples"][0]["text"], c["examples"]
    assert set(c["covered"]) == {R[4]["id"], R[5]["id"]} and c["goals"]["pairs soft"] == 3
    print("3. check.py:", [x for x in texts if "apart" in x or "with" in x], "| example:", c["examples"][0]["text"])
print("ALL TWO-PERSON RULE TESTS PASSED")
