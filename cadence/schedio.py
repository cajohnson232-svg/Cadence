"""Schedules coming in from outside the engine: a stored schedule matched back onto these inputs, and the fixes
(shifts to keep someone off, shifts someone must get) applied to it."""
from __future__ import annotations
from collections import defaultdict
from .problem import Problem


def match(P: Problem, entries):
    """entries: [{resident, day, name, start, end, ref?}] (times in minutes from the start of the block).
    Matched by day, shift id (when given), name and clock times, so two shifts that share a name and times (at two
    hospitals, say) are never confused. Returns ({resident: [slot key]}, how many entries matched nothing)."""
    slot = {(s.day, s.name, s.start, s.end): s.key for s in P.slot_list}
    by_ref = {(s.day, s.ref, s.name, s.start, s.end): s.key for s in P.slot_list}
    out, missing = {r.id: [] for r in P.residents}, 0
    for e in entries:
        k = by_ref.get((e["day"], str(e["ref"]), e["name"], e["start"], e["end"])) if e.get("ref") else slot.get((e["day"], e["name"], e["start"], e["end"]))
        if k is None or e["resident"] not in out:
            missing += 1
        else:
            out[e["resident"]].append(k)
    return out, missing


def apply_pins(P: Problem, A):
    """Take people off shifts they are to be kept off, and put them on shifts they must get (dropping whatever else
    they had that day, and someone else if the shift would go over its maximum)."""
    A = {rid: [k for k in keys if not P.pinned_off(P.by_id[rid], P.slots[k])] for rid, keys in A.items()}
    filled = defaultdict(int)
    for keys in A.values():
        for k in keys:
            filled[k] += 1
    pinned = {(r.id, s.key) for r in P.residents for s in P.slot_list if P.pinned_on(r, s)}
    for rid, key in sorted(pinned):
        if key in A[rid]:
            continue
        day = P.slots[key].day
        for k in [k for k in A[rid] if P.slots[k].day == day]:
            A[rid].remove(k); filled[k] -= 1
        if filled[key] >= P.slots[key].cap:
            for other in A:
                if key in A[other] and (other, key) not in pinned:
                    A[other].remove(key); filled[key] -= 1
                    break
        A[rid].append(key); filled[key] += 1
    return A
