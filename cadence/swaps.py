"""Shift swap suggestions on a finished (published) schedule.

Someone needs to get out of one shift or backup day (the target). This finds the ways the schedule could be changed
so they are off it, while every hard rule holds:

  give away     B takes the target; nothing comes back (B must have room under their contract maximum)
  2-way swap    B takes the target; the requester takes one of B's shifts in exchange
  3-way chain   B takes the target, C takes one of B's shifts, and the requester takes one of C's  (closed)
  3-way cover   B takes the target and gives one of their own shifts to C, who takes it on top    (open)

Shifts are exchanged for shifts and backup days for backup days. Every suggestion is checked with the engine's own
independent checker (validator.check_resident, the two-person rules, backup.check) on the people it involves, on the
whole schedule as it would be after the swap. A suggestion may not add any hard-rule breach for those people; a
breach the schedule already had (from the previous block, say) is not held against it. Coverage cannot change: every
place keeps the same number of people.

Suggestions are ranked 0-100 (the weights of the feature brief): how simple (30), how alike the shifts exchanged are
(25), whether it moves people toward their contract range (20), requests off (15), and how often these people have
swapped before (10). Each carries plain-English tags.
"""
from __future__ import annotations
import time
from collections import Counter, defaultdict
from .problem import Problem, DAY
from . import validator, backup

WEIGHTS = {"simplicity": 30, "equivalence": 25, "balance": 20, "preferences": 15, "history": 10}


class Item:
    """A shift (a slot key) or a backup day (line, day) someone holds."""
    def __init__(self, kind, key, day, name, start, end, cat="", ref=""):
        self.kind, self.key, self.day, self.name, self.start, self.end, self.cat, self.ref = kind, key, day, name, start, end, cat, ref

    @property
    def hours(self):
        return (self.end - self.start) / 60

    def __repr__(self):
        return f"{self.name}@{self.day}"


class Swaps:
    def __init__(self, P: Problem, A: dict, backup_days: list | None = None, history: dict | None = None):
        """A: {resident: [slot key]}. backup_days: [{resident, day, ref}] (backup days with someone on them)."""
        self.P, self.history = P, history or {}
        self.A = {r.id: list(A.get(r.id, [])) for r in P.residents}
        self.lines = {l.ref: l for l in backup.lines(P)}
        self.B = defaultdict(list)                                     # resident -> [(line ref, day)]
        for e in backup_days or []:
            if e.get("resident") in self.A and str(e["ref"]) in self.lines:
                self.B[e["resident"]].append((str(e["ref"]), e["day"]))
        self.checks = 0
        self._base = {}

    # ---- items ------------------------------------------------------------------------------------------------------
    def shift_item(self, k):
        s = self.P.slots[k]
        return Item("shift", k, s.day, s.name, s.start, s.end, s.cat, s.ref)

    def backup_item(self, ref, day):
        l = self.lines[ref]
        a, b = l.window(day)
        return Item("backup", (ref, day), day, l.name, a, b, l.cat, ref)

    def items_of(self, rid, kind):
        if kind == "shift":
            return [self.shift_item(k) for k in self.A[rid]]
        return [self.backup_item(ref, d) for ref, d in self.B.get(rid, [])]

    def holders(self, it):
        if it.kind == "shift":
            return [rid for rid, ks in self.A.items() if it.key in ks]
        return [rid for rid, bs in self.B.items() if it.key in bs]

    # ---- the check: hard-rule breaches for some people, with some items moved --------------------------------------
    def _state(self, moves):
        """moves: [(item, from, to)] (to None: nobody takes it). The schedule after them, for the people they touch."""
        A = {rid: list(ks) for rid, ks in self.A.items()}
        B = {rid: list(bs) for rid, bs in self.B.items()}
        for it, a, b in moves:
            if it.kind == "shift":
                A[a].remove(it.key)
                if b:
                    A[b].append(it.key)
            else:
                B[a].remove(it.key)
                if b:
                    B.setdefault(b, []).append(it.key)
        return A, B

    def breaches(self, people, moves=()):
        """Counter of hard-rule breaches for these people (contract minimums and rule minimums left out: giving a
        shift away may leave someone below their minimum, which is shown as a tag, not refused)."""
        A, B = self._state(moves)
        out = Counter()
        P = self.P
        for rid in people:
            r = P.by_id[rid]
            for v in validator.check_resident(P, r, validator.worked(P, r, A), check_min=False):
                out[v] += 1
        for v in validator.pair_violations(P, A, only=set(people)):
            out[v] += 1
        days = {}
        for rid in people:
            for ref, d in B.get(rid, []):
                l = self.lines[ref]
                s0, e0 = l.window(d)
                e = days.setdefault((l.k, d), {"line": l.k, "day": d, "start": s0, "end": e0, "assigned": []})
                e["assigned"].append(rid)
        if days:
            for v in backup.check(P, A, {"days": list(days.values())}):
                out[v] += 1
        self.checks += 1
        return out

    def adds_breach(self, people, moves):
        key = tuple(sorted(people))
        if key not in self._base:
            self._base[key] = self.breaches(people)
        after = self.breaches(people, moves)
        new = after - self._base[key]
        return list(new.elements())

    # ---- quick filters (never decide alone: every suggestion is checked in full) -----------------------------------
    def can_take(self, rid, it, giving=None):
        """Could rid take it at all (eligibility, vacation, academic time, overlap with what they keep)?"""
        P, r = self.P, self.P.by_id[rid]
        keep = [P.slots[k] for k in self.A[rid] if giving is None or giving.kind != "shift" or k != giving.key]
        if it.kind == "shift":
            s = P.slots[it.key]
            if P.static_block_reason(r, s) is not None:
                return False
            if any(x.start < s.end + P.rest_after(x, r) and s.start < x.end + P.rest_after(s, r) for x in keep if x.key != s.key):
                return False
            return not any(it.day == d for _, d in self.B.get(rid, []))       # nobody works a shift on their backup day
        held = [b for b in self.B.get(rid, []) if not (giving is not None and giving.kind == "backup" and giving.key == b)]
        if any(d == it.day for _, d in held):
            return False
        return backup.static_reason(P, self.lines[it.ref], r, it.day, keep) is None

    # ---- search -----------------------------------------------------------------------------------------------------
    def suggest(self, requester, target: Item, window=14, depth=3, top=10, seconds=4.0):
        P, t0 = self.P, time.time()
        late = lambda: time.time() - t0 > seconds                                   # noqa: E731
        others = [r.id for r in P.residents if r.id != requester]
        near = lambda it: abs(it.day - target.day) <= window and it.key != target.key   # noqa: E731
        found, seen = [], set()

        def add(kind, moves):
            sig = tuple(sorted((str(it.key), a, b or "") for it, a, b in moves))
            if sig in seen:
                return
            seen.add(sig)
            people = sorted({x for _, a, b in moves for x in (a, b) if x})
            if self.adds_breach(people, moves):
                return
            found.append(self.describe(kind, moves, requester))

        takers = [b for b in others if self.can_take(b, target)]
        # give away
        for b in takers:
            if late():
                break
            add("give away", [(target, requester, b)])
        # 2-way
        for b in takers:
            if late():
                break
            for x in self.items_of(b, target.kind):
                if near(x) and self.can_take(requester, x, giving=target) and self.can_take(b, target, giving=x):
                    add("2-way swap", [(target, requester, b), (x, b, requester)])
        # 3-way: closed chains, then open covers
        if depth >= 3:
            for b in takers:
                if late():
                    break
                for x in self.items_of(b, target.kind):
                    if not near(x) or not self.can_take(b, target, giving=x):
                        continue
                    for c in others:
                        if c == b or late() or not self.can_take(c, x):
                            continue
                        for y in self.items_of(c, target.kind):
                            if near(y) and self.can_take(requester, y, giving=target) and self.can_take(c, x, giving=y):
                                add("3-way chain", [(target, requester, b), (x, b, c), (y, c, requester)])
                        add("3-way cover", [(target, requester, b), (x, b, c)])
        found.sort(key=lambda s: (-s["score"], len(s["transfers"]), s["transfers"][0]["to"]))
        return {"suggestions": found[:top], "considered": len(seen), "checks": self.checks,
                "seconds": round(time.time() - t0, 2), "complete": not late(), "takers": len(takers)}

    # ---- ranking and wording ----------------------------------------------------------------------------------------
    def describe(self, kind, moves, requester):
        P = self.P
        name = lambda rid: P.by_id[rid].name                                     # noqa: E731
        gives, gets = defaultdict(list), defaultdict(list)
        for it, a, b in moves:
            gives[a].append(it)
            if b:
                gets[b].append(it)
        people = sorted(set(gives) | set(gets))
        tags = []
        # simplicity
        simplicity = {"give away": 100, "2-way swap": 100, "3-way cover": 60, "3-way chain": 50}[kind]
        tags.append({"give away": "1 person covers it", "2-way swap": "2-person direct swap",
                     "3-way cover": "3 people", "3-way chain": "3-person chain"}[kind])
        # equivalence: what each person gives against what they get
        eq = []
        for rid in people:
            if gives[rid] and gets[rid]:
                g, h = gives[rid][0], gets[rid][0]
                s = 100.0
                s -= min(40, abs(g.hours - h.hours) * 10)
                s -= 0 if g.cat == h.cat else 25
                s -= 0 if self._weekend(g.day) == self._weekend(h.day) else 20
                s -= min(15, abs((g.start % DAY) - (h.start % DAY)) / 60 * 2)
                eq.append(max(0.0, s))
        equivalence = sum(eq) / len(eq) if eq else 60.0
        if eq and all(abs(gives[r][0].hours - gets[r][0].hours) < 1e-9 for r in people if gives[r] and gets[r]):
            tags.append("Same hours")
        if eq and all(gives[r][0].cat == gets[r][0].cat for r in people if gives[r] and gets[r]):
            tags.append("Same kind of shift")
        if eq and all(self._weekend(gives[r][0].day) == self._weekend(gets[r][0].day) for r in people if gives[r] and gets[r]):
            if any(self._weekend(gives[r][0].day) for r in people if gives[r]):
                tags.append("Weekend for weekend")
        # balance: distance to each person's contract range, before and after (shifts only; backup is on call)
        bal, net = 0.0, {}
        for rid in people:
            r = P.by_id[rid]
            dn = sum(1 for it in gets[rid] if it.kind == "shift") - sum(1 for it in gives[rid] if it.kind == "shift")
            dh = sum(it.hours for it in gets[rid] if it.kind == "shift") - sum(it.hours for it in gives[rid] if it.kind == "shift")
            n0 = len([k for k in self.A[rid] if not P.slots[k].hist])
            dist = lambda n: max(0, r.shifts_min - n) + max(0, n - r.shifts_max)    # noqa: E731
            bal += dist(n0) - dist(n0 + dn)
            net[rid] = {"shifts": dn, "hours": round(dh, 2), "now": n0 + dn, "min": r.shifts_min, "max": r.shifts_max}
            if dn < 0 and n0 + dn < r.shifts_min:
                tags.append(f"Leaves {name(rid)} {r.shifts_min - (n0 + dn)} below their contract minimum")
            if dn > 0 and n0 + dn == r.shifts_max:
                tags.append(f"{name(rid)} reaches their contract maximum")
        balance = max(0.0, min(100.0, 50 + 25 * bal))
        if all(v["shifts"] == 0 for v in net.values()):
            tags.append("Nobody's shift count changes")
        elif bal > 0:
            tags.append("Moves people toward their contract range")
        # preferences: requests off
        pref = 50.0
        for it, a, b in moves:
            if b and P.by_id[b].requests_off.get(it.day):
                pref -= 40
                tags.append(f"Puts {name(b)} on a day they asked off")
            if P.by_id[a].requests_off.get(it.day) and a != requester:
                pref += 20
        preferences = max(0.0, min(100.0, pref))
        # history: swaps these people have made before
        hist = sum(self.history.get("|".join(sorted((a, b))), 0) for _, a, b in moves if b)
        history = min(100.0, 50 + 25 * hist)
        if hist:
            tags.append("Have swapped before")
        factors = {"simplicity": simplicity, "equivalence": round(equivalence, 1), "balance": round(balance, 1),
                   "preferences": round(preferences, 1), "history": round(history, 1)}
        score = round(sum(WEIGHTS[k] * v for k, v in factors.items()) / 100, 1)
        return {"kind": kind, "score": score, "factors": factors, "tags": tags, "net": net,
                "transfers": [{"item": self.item_json(it), "from": a, "to": b} for it, a, b in moves]}

    def _weekend(self, d):
        return self.P.weekday(d) >= 5

    def item_json(self, it):
        s = {"kind": it.kind, "day": it.day, "name": it.name, "start": it.start, "end": it.end, "ref": it.ref,
             "label": self.P.label(it.day)}
        return s
