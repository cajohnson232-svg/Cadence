"""Shift swap suggestions: every suggestion, applied to the whole schedule, adds no hard-rule breach anywhere (checked
with the full independent checker and the backup checker, not only on the people involved), keeps every place's
headcount, and takes the requester off the target. Shifts and backup days; two-person rules; the --moves check.

    python -m tests.test_swaps          (about a minute)
"""
import copy
import json
import os
import random
import subprocess
import sys
import tempfile
from collections import Counter
from cadence.generate import make_config
from cadence.problem import Problem
from cadence import solver, validator, backup
from cadence.swaps import Swaps

cfg = make_config((8, 12), 12, seed=11)
seniors = [r["id"] for r in cfg["residents"] if r["pgy"] >= 2]
cfg["backup"] = [{"name": "Backup", "ref": "bk", "site": "", "category": cfg["shift_templates"][0]["category"], "start": "07:00", "hours": 24,
                  "weekdays": list(range(7)), "headcount": 1, "eligible": seniors,
                  "rules": {"max_per_person": 3, "min_days_between": 3, "not_after_night": True}}]
R = cfg["residents"]
cfg["pairs"] = [{"a": R[0]["id"], "b": R[1]["id"], "together": False, "hard": True, "label": "apart"}]
P = Problem(cfg)
S0 = solver.Scheduler(P, log=lambda *a: None)
A = S0.run(seconds=25, polish_seconds=5)["assignment"]
BK = backup.assign(P, A, seconds=15)
bdays = [{"resident": rid, "day": e["day"], "ref": "bk"} for e in BK["days"] for rid in e["assigned"]]


def full_breaches(A, bdays):
    V, _, _ = validator.validate(P, A)
    days = {}
    for e in bdays:
        l = backup.lines(P)[0]
        s0, e0 = l.window(e["day"])
        days.setdefault(e["day"], {"line": 0, "day": e["day"], "start": s0, "end": e0, "assigned": []})["assigned"].append(e["resident"])
    V += backup.check(P, A, {"days": list(days.values())})
    return Counter(V)


def apply(A, bdays, sug):
    A = {k: list(v) for k, v in A.items()}
    bd = [dict(e) for e in bdays]
    for t in sug["transfers"]:
        it = t["item"]
        if it["kind"] == "shift":
            k = next(k for k in A[t["from"]] if P.slots[k].day == it["day"] and P.slots[k].ref == it["ref"] and P.slots[k].start == it["start"])
            A[t["from"]].remove(k)
            if t["to"]:
                A[t["to"]].append(k)
        else:
            e = next(e for e in bd if e["resident"] == t["from"] and e["day"] == it["day"])
            e["resident"] = t["to"]
    return A, [e for e in bd if e["resident"]]


def headcount(A):
    return Counter(k for ks in A.values() for k in ks)


base = full_breaches(A, bdays)
rng = random.Random(3)
kinds, total, worst = Counter(), 0, 0.0
targets = [(rid, P.slots[k]) for rid, ks in A.items() for k in ks]
for rid, s in rng.sample(targets, 14):
    S = Swaps(P, A, bdays)
    out = S.suggest(rid, S.shift_item(s.key), top=50, seconds=6)
    worst = max(worst, out["seconds"])
    for sug in out["suggestions"]:
        A2, B2 = apply(A, bdays, sug)
        new = full_breaches(A2, B2) - base
        assert not new, (sug["kind"], sug["transfers"], list(new))
        assert headcount(A2) == headcount(A), "a place changed its headcount"
        assert s.key not in A2[rid], "the requester is still on the target"
        assert 0 <= sug["score"] <= 100 and sug["tags"]
        kinds[sug["kind"]] += 1
        total += 1
print(f"1. shifts: {total} suggestions for 14 random shifts ({dict(kinds)}); every one, applied to the whole schedule, "
      f"adds no hard-rule breach and keeps every headcount; slowest search {worst}s")
assert kinds["give away"] + kinds["2-way swap"] > 0 and kinds["3-way chain"] + kinds["3-way cover"] > 0

# the ranking puts simple swaps first, and the two-person rule is honoured
S = Swaps(P, A, bdays)
pa = [k for k in A[R[0]["id"]]]
out = S.suggest(R[0]["id"], S.shift_item(pa[0]), top=200, seconds=6)
assert all(not (t["to"] == R[1]["id"] and any(P.overlap(P.slots[k], P.slots[pa[0]]) for k in A[R[1]["id"]])) for sug in out["suggestions"] for t in sug["transfers"])
sc = [s["score"] for s in out["suggestions"]]
keys = [(len(s["hard"]), s["soft_total"], -s["score"]) for s in out["suggestions"]]
assert keys == sorted(keys), keys[:5]
assert all(not s["hard"] for s in out["suggestions"])
print(f"2. ranked best first: fewest soft goals made worse, then score ({keys[:3]}...), two-person rule kept")

# 2b. with allow_hard, suggestions that break hard rules are kept, each listing them, and ranked after the clean ones
S = Swaps(P, A, bdays)
wide = S.suggest(R[0]["id"], S.shift_item(pa[0]), top=400, seconds=8, allow_hard=True)["suggestions"]
nh = [len(s["hard"]) for s in wide]
assert nh == sorted(nh) and any(nh), nh[:10]
assert len([n for n in nh if n == 0]) >= min(len(out["suggestions"]), 1)
print(f"2b. allowing broken hard rules: {len(wide)} suggestions, {sum(1 for n in nh if n)} break a hard rule (listed, ranked last)")

# 2c. off several shifts at once (a joint search since 14 Dec 2026): every package covers them all and, applied to the
# whole schedule, adds no hard breach anywhere and keeps every headcount
S = Swaps(P, A, bdays)
two = [S.shift_item(k) for k in sorted(pa, key=lambda k: P.slots[k].day)[:2]]
many = S.suggest_many(R[0]["id"], two, top=10, seconds=8)
assert len(many["per_target"]) == 2
for sg in many["suggestions"]:
    gone = {(t["item"]["day"], t["item"]["name"]) for t in sg["transfers"] if t["from"] == R[0]["id"]}
    assert {(i.day, i.name) for i in two} <= gone, (gone, two)
    assert not sg["hard"]
print(f"2c. off two shifts at once: {len(many['suggestions'])} packages covering both, none breaking a hard rule")
pk, joint, sameday = 0, 0, 0
for n in (2, 3, 2, 3, 2):
    rid = rng.choice([r.id for r in P.residents if len(A[r.id]) >= 4])
    ks = sorted(A[rid], key=lambda k: P.slots[k].day)
    i = rng.randrange(len(ks) - n + 1)
    S = Swaps(P, A, bdays)
    items = [S.shift_item(k) for k in ks[i:i + n]]                       # shifts close together: the hard case
    out = S.suggest_many(rid, items, top=15, seconds=8)
    for sg in out["suggestions"]:
        A2, B2 = apply(A, bdays, sg)
        new = full_breaches(A2, B2) - base
        assert not new, (sg["transfers"], list(new))
        assert headcount(A2) == headcount(A) and not set(ks[i:i + n]) & set(A2[rid])
        pk += 1
        for t in sg["transfers"]:
            if t["to"] == rid:                                           # the requester takes y: only possible jointly?
                y = S.find_item(t["from"], t["item"])
                if not any(S.can_take(rid, y, giving=it) for it in items):
                    joint += 1
            if t["from"] != rid and t["to"] and any(t["item"]["day"] == it.day for it in items):
                sameday += 1
assert pk > 0
print(f"2d. 2 and 3 shifts at once: {pk} packages checked on the whole schedule ({joint} take a shift that only fits once "
      f"all of them are given up; {sameday} same-day trades)")

# backup days
btot, bk = 0, Counter()
for e in rng.sample(bdays, 6):
    S = Swaps(P, A, bdays)
    out = S.suggest(e["resident"], S.backup_item("bk", e["day"]), top=50, seconds=6)
    for sug in out["suggestions"]:
        assert all(t["item"]["kind"] == "backup" for t in sug["transfers"])
        A2, B2 = apply(A, bdays, sug)
        new = full_breaches(A2, B2) - base
        assert not new, (sug["kind"], sug["transfers"], list(new))
        assert not any(x["resident"] == e["resident"] and x["day"] == e["day"] for x in B2)
        bk[sug["kind"]] += 1; btot += 1
print(f"3. backup days: {btot} suggestions for 6 backup days ({dict(bk)}), each passing the backup checker")
assert btot > 0

# the command line: suggestions, and --moves catching a bad swap
with tempfile.TemporaryDirectory() as tmp:
    rows = [{"resident": rid, "day": P.slots[k].day, "name": P.slots[k].name, "start": P.slots[k].start, "end": P.slots[k].end, "ref": P.slots[k].ref}
            for rid, ks in A.items() for k in ks]
    json.dump(cfg, open(f"{tmp}/c.json", "w")); json.dump(rows, open(f"{tmp}/s.json", "w")); json.dump(bdays, open(f"{tmp}/b.json", "w"))
    rid, s = targets[0]
    json.dump({"resident": rid, "kind": "shift", "day": s.day, "ref": s.ref, "name": s.name, "start": s.start}, open(f"{tmp}/t.json", "w"))
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    run = lambda *x: json.loads(subprocess.run([sys.executable, "swaps.py", f"{tmp}/c.json", "--schedule", f"{tmp}/s.json", "--backup", f"{tmp}/b.json", *x],   # noqa: E731
                                               capture_output=True, text=True, cwd=here, check=True).stdout)
    out = run("--target", f"{tmp}/t.json")
    assert out["suggestions"] and out["target"]["day"] == s.day
    good = out["suggestions"][0]["transfers"]
    json.dump(good, open(f"{tmp}/m.json", "w"))
    ok = run("--moves", f"{tmp}/m.json")
    assert ok["ok"], ok
    # the same shift handed to someone on vacation that day (or ineligible): refused with the reason
    # someone already working at that time
    bad_to = next(r.id for r in P.residents if r.id != rid and any(P.overlap(P.slots[k], s) for k in A[r.id]))
    json.dump([{"item": good[0]["item"] if good[0]["from"] == rid else out["target"], "from": rid, "to": bad_to}], open(f"{tmp}/m2.json", "w"))
    no = run("--moves", f"{tmp}/m2.json")
    assert not no["ok"] and no["breaches"], no
    print(f"4. swaps.py: {len(out['suggestions'])} suggestions; --moves passes the best one and refuses giving it to "
          f"{P.by_id[bad_to].name} ({no['breaches'][0]})")
# 5. no lateral swaps (19 Dec 2026): the requester is never given a shift inside what they asked to be off; posted
#    shifts are looked at first and rank ahead
lat = {"shift": 0, "types": 0, "day": 0}
cats = sorted({s.cat for s in P.slot_list})
for rid, s in targets[:6]:
    for scope in ("shift", "types", "day"):
        S = Swaps(P, A, bdays)
        t = S.shift_item(next(k for k in A[rid] if P.slots[k].day == s.day and P.slots[k].name == s.name))
        off = {"item": t, "scope": scope, "cats": [c for c in cats if c != t.cat][:1] if scope == "types" else []}
        out = S.suggest(rid, t, top=50, seconds=4, offs=[off])
        for sg in out["suggestions"]:
            for tr in sg["transfers"]:
                if tr["to"] == rid:
                    x = S.find_item(tr["from"], tr["item"])
                    assert not Swaps.blocks(off, x), (scope, tr)
                    lat[scope] += 1
        if scope == "day":
            assert not any(tr["to"] == rid and tr["item"]["day"] == t.day for sg in out["suggestions"] for tr in sg["transfers"])
# the old search would have given back overlapping shifts on that very day for some of these
S = Swaps(P, A, bdays)
had = 0
for rid, s in targets[:6]:
    t = S.shift_item(next(k for k in A[rid] if P.slots[k].day == s.day and P.slots[k].name == s.name))
    for b in P.residents:
        for x in S.items_of(b.id, "shift"):
            if b.id != rid and x.day == t.day and x.start < t.end and t.start < x.end and x.key != t.key:
                had += 1
print(f"5. no lateral swaps: {sum(lat.values())} shifts given back to requesters ({lat}), none inside what they asked off "
      f"({had} overlapping shifts on those days that are never offered back)")
# posted: someone posts a shift a requester could take; suggestions taking it come first among those breaking nothing
found_posted = 0
for rid, s in targets[:6]:
    S = Swaps(P, A, bdays)
    t = S.shift_item(next(k for k in A[rid] if P.slots[k].day == s.day and P.slots[k].name == s.name))
    base_out = S.suggest(rid, t, top=50, seconds=4)
    two = [sg for sg in base_out["suggestions"] if sg["kind"] == "2-way swap" and not sg["hard"]]
    if not two:
        continue
    last = two[-1]
    giver = next(tr for tr in last["transfers"] if tr["to"] == rid)
    x = S.find_item(giver["from"], giver["item"])
    S2 = Swaps(P, A, bdays)
    S2.post(giver["from"], x)
    out = S2.suggest(rid, t, top=50, seconds=4)
    clean = [sg for sg in out["suggestions"] if not sg["hard"]]
    assert clean and clean[0]["posted"] >= 1 and any("posted shift" in tg for tg in clean[0]["tags"]), clean[0]
    found_posted += 1
assert found_posted
print(f"6. posted shifts: for {found_posted} requests, a swap taking a posted shift ranks first among those breaking no rule")
print("ALL SWAP TESTS PASSED")
