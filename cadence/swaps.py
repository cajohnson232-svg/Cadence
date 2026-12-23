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

Since 12 Dec 2026 a search can also keep suggestions that break rules (allow_hard): each suggestion lists the hard
rules it would break and the soft goals it would make worse for the people in it, and the list is ordered by those
first (fewest hard breaches, then fewest soft ones), and by the score after. A person can also ask to be off several
shifts at once (suggest_many). Since 14 Dec 2026 that is a joint search: each shift's options are found with the others
taken as given up too (so the person may take a shift that would only clash with one of them), then combined into
packages, best combinations first, each checked as a whole on the schedule as it would be with every part made.
Also since 14 Dec, someone who works that day can trade: they hand over that very shift (a same-day trade).

Since 19 Dec 2026 no lateral swaps: the requester says what they need to be off for each shift (`offs`): just that
shift's time ("shift", the default), chosen kinds of shift that day as well ("types"), or the whole calendar day
("day"), and is never given back a shift inside it (another 6 am shift that day, say). Posted shifts (someone has told
the group they would trade it) are looked at first, also past the usual window, and a suggestion that takes someone's
posted shift off them ranks ahead of others that break no more hard rules.
"""
from __future__ import annotations
import heapq
import time
from collections import Counter, defaultdict
from .problem import Problem, DAY, GOAL_KINDS
from . import validator, backup

WEIGHTS = {"simplicity": 30, "equivalence": 25, "balance": 20, "preferences": 15, "history": 10}
# the built-in goals in words, for listing what a swap makes worse
GOAL_WORDS = {
    "required shifts missed": "a required shift (an exam) missed", "outside class range": "their class's range (shift types and institutions over the residency)", "contract shortfall": "shifts below their contract minimum", "backward rotations": "forward rotation (a backward rotation)",
    "day/evening/night balance": "day / evening / night balance", "night runs too close": "days between runs of nights",
    "nights into vacation": "no night shift heading into vacation", "night share over limit": "share of nights",
    "isolated days off": "days off kept together (an isolated day off)", "extra / over-long night runs": "one run of nights (an extra or over-long run)",
    "requests off missed": "requests off (a day they asked off)", "site split": "site share", "pod balance": "pod balance",
}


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
        self.posted = set()                                            # (resident, item key) they have posted
        self.A = {r.id: list(A.get(r.id, [])) for r in P.residents}
        self.lines = {l.ref: l for l in backup.lines(P)}
        self.B = defaultdict(list)                                     # resident -> [(line ref, day)]
        for e in backup_days or []:
            if e.get("resident") in self.A and str(e["ref"]) in self.lines:
                self.B[e["resident"]].append((str(e["ref"]), e["day"]))
        self.checks = 0
        self._base = {}
        self.share = P.balance_share()
        self._soft_base = {}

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

    def is_posted(self, rid, it):
        return (rid, it.key if it.kind == "shift" else tuple(it.key)) in self.posted

    def post(self, rid, it):
        self.posted.add((rid, it.key if it.kind == "shift" else tuple(it.key)))

    def offered(self, rid, kind):
        """rid's items, the ones they have posted first."""
        return sorted(self.items_of(rid, kind), key=lambda it: not self.is_posted(rid, it))

    @staticmethod
    def blocks(off, x):
        """Would giving x to the requester go against what they asked to be off? off: {item, scope, cats}."""
        t, scope = off["item"], off.get("scope") or "shift"
        overlap = x.start < t.end and t.start < x.end
        if scope == "day":
            return x.day == t.day or (x.start < (t.day + 1) * DAY and x.end > t.day * DAY)
        if scope == "types":
            return overlap or (x.day == t.day and x.cat in set(off.get("cats") or ()))
        return overlap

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

    def adds_breach(self, people, moves, ctx=()):
        """The hard-rule breaches these moves add for these people. ctx: moves taken as already made (the requester's
        other shifts given up, in a search for several at once); a breach they would remove is not credited."""
        key = tuple(sorted(people))
        if key not in self._base:
            self._base[key] = self.breaches(people)
        after = self.breaches(people, list(ctx) + list(moves))
        new = after - self._base[key]
        return list(new.elements())

    # ---- soft goals: what a swap makes worse for the people in it --------------------------------------------------
    def _soft(self, rid, A):
        """(built-in goal -> amount, soft personal rule label -> weighted amount) for one person."""
        P, r = self.P, self.P.by_id[rid]
        sh = validator.worked(P, r, A)
        M = validator.soft_resident(P, r, sh, self.share)
        own = {q["stage"] for q in r.prules if not q["hard"]}
        built = {k: v for k, v in M.items() if k not in own and k in GOAL_WORDS and (k not in GOAL_KINDS or P.goal_mode(r, k) == "soft")}
        pers = Counter()
        for q in r.prules:
            if not q["hard"]:
                pers[q["label"]] += validator.personal_breaches(P, r, sh, q)
        return built, pers

    def soft_changes(self, people, moves):
        """What the swap makes worse, as words: [{who, rule, by}]. Two-person soft rules are included."""
        P = self.P
        A, _ = self._state(moves)
        out = []
        for rid in people:
            if rid not in self._soft_base:
                self._soft_base[rid] = self._soft(rid, self.A)
            (b0, p0), (b1, p1) = self._soft_base[rid], self._soft(rid, A)
            for k in sorted(b1):
                if b1[k] - b0.get(k, 0) > 1e-9:
                    out.append({"who": rid, "rule": GOAL_WORDS[k], "by": round(b1[k] - b0.get(k, 0), 2)})
            for k in sorted(p1):
                if p1[k] - p0.get(k, 0) > 1e-9:
                    out.append({"who": rid, "rule": k, "by": round(p1[k] - p0.get(k, 0), 2)})
        involved = set(people)
        for q in P.pairs:
            if q["hard"] or not ({q["a"], q["b"]} & involved):
                continue
            n = lambda AA: P.pair_breaches(q, [P.slots[k] for k in AA.get(q["a"], ())], [P.slots[k] for k in AA.get(q["b"], ())])  # noqa: E731
            d = n(A) - n(self.A)
            if d > 0:
                out.append({"who": q["a"], "rule": q["label"], "by": d})
        return out

    def soft_words(self, changes):
        return [f"{self.P.by_id[c['who']].name}: {c['rule']}" + (f" (+{c['by']:g})" if c["by"] != 1 else "") for c in changes]

    # ---- quick filters (never decide alone: every suggestion is checked in full) -----------------------------------
    def can_take(self, rid, it, giving=None):
        """Could rid take it at all (eligibility, vacation, academic time, overlap with what they keep)? giving: the
        item, or items, rid gives up at the same time."""
        P, r = self.P, self.P.by_id[rid]
        gone = [giving] if isinstance(giving, Item) else list(giving or ())
        gone_shifts = {g.key for g in gone if g.kind == "shift"}
        gone_backup = {g.key for g in gone if g.kind == "backup"}
        keep = [P.slots[k] for k in self.A[rid] if k not in gone_shifts]
        if it.kind == "shift":
            s = P.slots[it.key]
            if P.static_block_reason(r, s) is not None:
                return False
            if any(x.start < s.end + P.rest_need(x, s, r) and s.start < x.end + P.rest_need(s, x, r) for x in keep if x.key != s.key):
                return False
            return not any(it.day == d for _, d in self.B.get(rid, []))       # nobody works a shift on their backup day
        held = [b for b in self.B.get(rid, []) if b not in gone_backup]
        if any(d == it.day for _, d in held):
            return False
        return backup.static_reason(P, self.lines[it.ref], r, it.day, keep) is None

    # ---- search -----------------------------------------------------------------------------------------------------
    def _search(self, requester, target: Item, window, depth, seconds, away=(), allow_hard=False, offs=()):
        """Every way found to take the requester off target: [(suggestion, moves)], unsorted, with stats.
        away: the requester's other targets in a search for several at once. They are taken as given up too, so the
        requester may take a shift that would clash with one of them, and each option's breaches are counted as if
        they were gone (the packages are checked as a whole afterwards)."""
        P, t0 = self.P, time.time()
        late = lambda: time.time() - t0 > seconds                                   # noqa: E731
        others = [r.id for r in P.residents if r.id != requester]
        gone = [target, *away]
        ctx = [(t, requester, None) for t in away]
        away_keys = {str(t.key) for t in away}
        def alike(it):              # an exam (a shift that does not count) trades only for the same exam, and the reverse
            if it.kind != "shift" or target.kind != "shift":
                return True
            a, b = P.slots[it.key], P.slots[target.key]
            return a.counts == b.counts and (b.counts or a.ref == b.ref)
        offs = list(offs) or [{"item": t} for t in gone]
        free = lambda it: not any(self.blocks(o, it) for o in offs)                # noqa: E731  (no lateral swaps)
        near = lambda it, rid=None: it.key != target.key and alike(it) and (abs(it.day - target.day) <= window or (rid is not None and self.is_posted(rid, it)))   # noqa: E731
        found, seen = [], set()

        def add(kind, moves):
            sig = tuple(sorted((str(it.key), a, b or "") for it, a, b in moves))
            if sig in seen:
                return
            seen.add(sig)
            people = sorted({x for _, a, b in moves for x in (a, b) if x})
            hard = self.adds_breach(people, moves, ctx)
            if hard and not allow_hard:
                return
            found.append((self.judge(self.describe(kind, moves, requester), people, moves, hard), moves))

        takers = [b for b in others if self.can_take(b, target)]
        # give away
        for b in takers:
            if late():
                break
            add("give away", [(target, requester, b)])
        # 2-way: anyone, including people who work that day and would hand over that very shift (a same-day trade)
        for b in others:
            if late():
                break
            for x in self.offered(b, target.kind):
                if near(x, b) and free(x) and self.can_take(requester, x, giving=gone) and self.can_take(b, target, giving=x):
                    add("2-way swap", [(target, requester, b), (x, b, requester)])
        # 3-way: closed chains, then open covers
        if depth >= 3:
            for b in others:
                if late():
                    break
                for x in self.offered(b, target.kind):
                    if not near(x, b) or not self.can_take(b, target, giving=x):
                        continue
                    for c in others:
                        if c == b or late() or not self.can_take(c, x):
                            continue
                        for y in self.offered(c, target.kind):
                            if near(y, c) and free(y) and str(y.key) not in away_keys and self.can_take(requester, y, giving=gone) and self.can_take(c, x, giving=y):
                                add("3-way chain", [(target, requester, b), (x, b, c), (y, c, requester)])
                        add("3-way cover", [(target, requester, b), (x, b, c)])
        return found, {"considered": len(seen), "complete": not late(), "takers": len(takers)}

    def suggest(self, requester, target: Item, window=14, depth=3, top=10, seconds=4.0, allow_hard=False, offs=()):
        t0 = time.time()
        found, st = self._search(requester, target, window, depth, seconds, allow_hard=allow_hard, offs=offs)
        found.sort(key=lambda f: self.rank(f[0]))
        return {"suggestions": [sg for sg, _ in found[:top]], "considered": st["considered"], "checks": self.checks,
                "seconds": round(time.time() - t0, 2), "complete": st["complete"], "takers": st["takers"]}

    def judge(self, sg, people, moves, hard):
        """Add the hard rules a suggestion breaks and the soft goals it makes worse."""
        soft = self.soft_changes(people, moves)
        sg["hard"] = sorted(set(hard))
        sg["soft"] = self.soft_words(soft)
        sg["soft_total"] = round(sum(c["by"] for c in soft), 2)
        return sg

    @staticmethod
    def rank(sg):
        """Best first: fewest hard breaches, then the most posted shifts taken off the people who posted them, then the
        least soft harm, then the highest score."""
        return (len(sg.get("hard", [])), -sg.get("posted", 0), sg.get("soft_total", 0), -sg["score"], len(sg["transfers"]), sg["transfers"][0]["to"] or "")

    POOL = {2: 30, 3: 14, 4: 9}

    def suggest_many(self, requester, targets, window=14, depth=3, top=10, seconds=8.0, allow_hard=False, offs=()):
        """Off several shifts at once (since 14 Dec 2026 a joint search). Each shift's options are found with the
        others taken as given up too (so taking a shift that would only clash with one of them is allowed), and the
        options are then combined into packages, best combinations first, each checked as a whole on the schedule as
        it would be with every part made: nothing is pieced together from swaps checked one at a time.
        Returns the packages (best first) and, for when none covers them all, each shift's own options, checked on
        their own (to send one at a time)."""
        if len(targets) == 1:
            out = self.suggest(requester, targets[0], window, depth, top, seconds, allow_hard, offs)
            out["per_target"] = [{"target": self.item_json(targets[0]), "suggestions": out["suggestions"]}]
            return out
        t0, n = time.time(), len(targets)
        each = seconds * 0.45 / n
        size = self.POOL.get(n, 7)
        pools, stats = [], []
        for i, t in enumerate(targets):
            away = [x for j, x in enumerate(targets) if j != i]
            found, st = self._search(requester, t, window, depth, each, away=away, allow_hard=True, offs=offs)
            found.sort(key=lambda f: self.rank(f[0]))
            if not allow_hard:
                found = [f for f in found if not f[0]["hard"]]
            pools.append(found[:size])
            stats.append(st)
        packs, checked, complete = self._combine(requester, pools, t0, seconds, top, allow_hard)
        packs.sort(key=self.rank)
        per = []
        if not any(not p["hard"] for p in packs):
            # nothing clean covers them all: each shift's own options, checked as the schedule is now (with the
            # requester still on the other shifts), to be sent one at a time
            for t, pool in zip(targets, pools):
                own = []
                for sg, moves in pool:
                    people = sorted({x for _, a, b in moves for x in (a, b) if x})
                    hard = self.adds_breach(people, moves)
                    if hard and not allow_hard:
                        continue
                    own.append(self.judge(dict(sg), people, moves, hard))
                own.sort(key=self.rank)
                per.append({"target": self.item_json(t), "suggestions": own[:top]})
        else:
            per = [{"target": self.item_json(t), "suggestions": []} for t in targets]
        return {"suggestions": packs[:top], "considered": checked + sum(s["considered"] for s in stats), "checks": self.checks,
                "seconds": round(time.time() - t0, 2), "complete": complete and all(s["complete"] for s in stats),
                "per_target": per}

    def _combine(self, requester, pools, t0, seconds, top, allow_hard):
        """Packages from one option per shift, visiting combinations in order of how good their parts are (the sum of
        their places in each list), each checked as a whole. Stops at the time limit, or once there are plenty."""
        n = len(pools)
        if any(not p for p in pools):
            return [], 0, True
        start = (0,) * n
        heap, queued = [(0, start)], {start}
        packs, seen, checked, clean = [], set(), 0, 0
        while heap:
            if time.time() - t0 > seconds:
                return packs, checked, False
            if clean >= max(2 * top, 20) or len(packs) >= 6 * top:
                break
            _, idx = heapq.heappop(heap)
            for i in range(n):
                nxt = idx[:i] + (idx[i] + 1,) + idx[i + 1:]
                if nxt[i] < len(pools[i]) and nxt not in queued:
                    queued.add(nxt)
                    heapq.heappush(heap, (sum(nxt), nxt))
            moves, used, clash = [], set(), False
            for i, j in enumerate(idx):
                for it, a, b in pools[i][j][1]:
                    k = (str(it.key), a)
                    if k in used:
                        clash = True
                        break
                    used.add(k)
                    moves.append((it, a, b))
                if clash:
                    break
            if clash:
                continue
            sig = tuple(sorted((str(it.key), a, b or "") for it, a, b in moves))
            if sig in seen:
                continue
            seen.add(sig)
            checked += 1
            people = sorted({x for _, a, b in moves for x in (a, b) if x})
            hard = self.adds_breach(people, moves)
            if hard and not allow_hard:
                continue
            clean += not hard
            packs.append(self.judge(self.describe("combined", moves, requester), people, moves, hard))
        return packs, checked, True

    def find_item(self, rid, x):
        """The item rid holds that x (an item as JSON) describes, or None."""
        if x.get("kind") == "backup":
            key = (str(x["ref"]), x["day"])
            return self.backup_item(*key) if key in self.B.get(rid, []) else None
        for k in self.A.get(rid, []):
            s = self.P.slots[k]
            if s.day == x["day"] and (not x.get("ref") or s.ref == str(x["ref"])) and (x.get("name") is None or s.name == x["name"]) \
                    and (x.get("start") is None or s.start == x["start"]):
                return self.shift_item(k)
        return None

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
        if kind == "combined":
            simplicity = max(20, 100 - 15 * (len(people) - 2))
            tags.append(f"Covers all {len({str(it.key) for it, a, _ in moves if a == requester})} shifts; {len(people)} people")
        else:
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
            counted = lambda it: it.kind == "shift" and P.slots[it.key].counts          # noqa: E731
            dn = sum(1 for it in gets[rid] if counted(it)) - sum(1 for it in gives[rid] if counted(it))
            dh = sum(it.hours for it in gets[rid] if counted(it)) - sum(it.hours for it in gives[rid] if counted(it))
            n0 = len([k for k in self.A[rid] if not P.slots[k].hist and P.slots[k].counts])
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
        # posted shifts: someone told the group they would trade it, and this takes it off them
        posted = [(it, a) for it, a, b in moves if a != requester and b and self.is_posted(a, it)]
        for it, a in posted:
            tags.append(f"Takes {name(a)}'s posted shift ({it.name}, {P.label(it.day)})")
        factors = {"simplicity": simplicity, "equivalence": round(equivalence, 1), "balance": round(balance, 1),
                   "preferences": round(preferences, 1), "history": round(history, 1)}
        score = round(sum(WEIGHTS[k] * v for k, v in factors.items()) / 100, 1)
        return {"kind": kind, "score": score, "factors": factors, "tags": tags, "net": net, "posted": len(posted),
                "transfers": [{"item": self.item_json(it), "from": a, "to": b} for it, a, b in moves]}

    def _weekend(self, d):
        return self.P.weekday(d) >= 5

    def item_json(self, it):
        s = {"kind": it.kind, "day": it.day, "name": it.name, "start": it.start, "end": it.end, "ref": it.ref,
             "label": self.P.label(it.day)}
        return s
