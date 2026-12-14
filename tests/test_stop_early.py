"""Stopping a run early (14 Dec 2026): once asked, the engine winds up with the best schedule it has found so far,
with both solver back ends and both strategies, well before its time is up.

    python -m tests.test_stop_early
"""
import threading, time
from cadence.problem import Problem
from cadence.generate import make_config
from cadence import solver, validator, mip

cases = [("highs", "full", 10), ("highs", "lns", 24)] + ([("cpsat", "full", 10), ("cpsat", "lns", 24)] if mip.have_cpsat() else [])
for backend, strategy, people in cases:
    P = Problem(make_config((8, 12), people, seed=9))
    flag = []
    S = solver.Scheduler(P, backend=backend, log=lambda *a: None, stop=lambda: bool(flag))
    threading.Timer(6.0, lambda: flag.append(1)).start()
    t0 = time.time()
    res = S.run(strategy=strategy, seconds=240, polish_seconds=30)
    took = time.time() - t0
    V, opens, _ = validator.validate(P, res["assignment"])
    assert res["stopped_early"] and not V, (res["stopped_early"], V[:3])
    assert took < 6.0 + 25, took             # HiGHS stops at its next piece (up to 15 s); CP-SAT within a second
    print(f"{backend:5} {strategy:4}: stopped after {took:.1f} s of a 270 s budget; no hard rule broken; {sum(n for _, n in opens)} open")
print("ok")
