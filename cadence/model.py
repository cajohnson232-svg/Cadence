"""Exact model, built as one independent block per resident.

Every rule except coverage concerns a single resident, so the model is a set of
per-resident blocks tied together only by the coverage rows. That lets the
solver work on the whole program at once (small/medium programs, or CP-SAT) or
on any subset of residents and days (large programs), using the same code.

All constraints are linear over 0/1 decisions x[resident, day, shift type].
"""
from __future__ import annotations
from collections import defaultdict
from math import gcd
import numpy as np
from scipy import sparse
from .problem import Problem, Resident, DAY, STAGES, COVER_STAGES, WEEKEND_DAYS, REQUIRED_STAGE, in_window

WEEK = 7 * DAY


class Block:
    def __init__(self, P: Problem, r: Resident, share):
        self.r = r
        self.lb, self.ub, self.integ = [], [], []
        self.rows = []                      # (idx, coef, lo, hi)
        self.defs = []                      # helper variables: (var, kind, [(idx, coef, bound)])
        self.terms = {s: ([], [], []) for s in P.block_stages}   # stage -> (idx, coef, day)
        self.notes = []
        self.P = P
        self._build(P, share)
        self._finalize()

    # ---- tiny modelling helpers ------------------------------------------------
    def _var(self, lb, ub, integer):
        self.lb.append(lb); self.ub.append(ub); self.integ.append(integer)
        return len(self.lb) - 1

    @staticmethod
    def _merge(terms):
        acc = {}
        for v, c in terms:
            acc[v] = acc.get(v, 0) + c
        return [(v, c) for v, c in acc.items() if c != 0]

    def _row(self, terms, lo=None, hi=None):
        terms = self._merge(terms)
        if not terms:
            if (lo is not None and lo > 0) or (hi is not None and hi < 0):
                self.notes.append("a rule cannot be met by this resident whatever the schedule")
            return
        self.rows.append(([v for v, _ in terms], [c for _, c in terms], lo, hi))

    def _aux(self, kind, lb, ub, rows, integer=False):
        """Helper variable fully determined by the schedule.
        kind 'min': var + terms >= bound for each row  (takes the smallest value allowed)
        kind 'max': var + terms <= bound for each row  (takes the largest value allowed)
        kind 'eq' : var + terms == bound"""
        v = self._var(lb, ub, integer)
        d = []
        for terms, bound in rows:
            terms = self._merge(terms)
            if kind == "min":
                self._row([(v, 1)] + terms, lo=bound)
            elif kind == "max":
                self._row([(v, 1)] + terms, hi=bound)
            else:
                self._row([(v, 1)] + terms, lo=bound, hi=bound)
            d.append(([i for i, _ in terms], [c for _, c in terms], bound))
        self.defs.append((v, kind, d))
        return v

    def _goal(self, stage, var, coef=1, day=-99):
        mode = self.P.goal_mode(self.r, stage)
        if mode == "off":
            return
        if mode == "hard":              # a goal made a rule for this person: its count must be 0
            self.ub[var] = 0
            return
        i, c, d = self.terms[stage]
        i.append(var); c.append(coef); d.append(day)

    # ---- the model -------------------------------------------------------------
    def _build(self, P, share):
        r, R, n, H = self.r, P.R(self.r), P.n_days, P.rules.history_days
        slots = [s for s in P.slot_list if P.static_block_reason(r, s) is None]
        hist = P.hist[r.id]
        x = {s.key: self._var(0, 1, True) for s in slots}
        self.nx = len(slots)
        self.keys = [s.key for s in slots]
        self.xday = np.array([s.day for s in slots], dtype=np.int32)
        self.xnight = np.array([P.is_night(s) for s in slots], dtype=bool)
        for s in slots:                               # a fix asked for: this person must work this shift
            if P.pinned_on(r, s):
                self.lb[x[s.key]] = 1
        for h in hist:
            x[h.key] = self._var(1, 1, True)          # previous block: already worked
        ext = P.ext[r.id]                             # shifts in another group: fixed, for the safety limits only
        for e in ext:
            x[e.key] = self._var(1, 1, True)
        fixed = {x[h.key] for h in hist + ext}
        A = P.after_days[r.id]                        # days after the block holding the next interval's shifts (0 or a week)
        side_vars = {"before": {x[h.key] for h in hist if not h.fol}, "after": {x[h.key] for h in hist if h.fol}}
        mine = slots + hist
        byday = defaultdict(list)
        for s in mine:
            byday[s.day].append(s)
        mine_all = mine + ext                         # with the other groups' shifts (same days are blocked statically)
        byday_all = defaultdict(list)
        for s in mine_all:
            byday_all[s.day].append(s)
        X = lambda s: x[s.key]                                                    # noqa: E731
        work = lambda d: [(X(s), 1) for s in byday.get(d, ())]                    # noqa: E731
        cwork = lambda d: [(X(s), 1) for s in byday.get(d, ()) if s.counts]      # noqa: E731  shifts that count
        night = lambda d: [(X(s), 1) for s in byday.get(d, ()) if P.is_night(s)]  # noqa: E731
        neg = lambda t: [(v, -c) for v, c in t]                                   # noqa: E731
        days = range(-H, n)

        # one shift per calendar day. A shift that does not count toward the total (an exam) may share its day with one
        # that does, when the rest between them is long enough (an exam in the morning, a night that evening).
        for d in days:
            ss = byday.get(d, ())
            if len(ss) <= 1:
                continue
            c, nc = [t for t in ss if t.counts], [t for t in ss if not t.counts]
            if len(c) > 1:
                self._row([(X(t), 1) for t in c], hi=1)
            if len(nc) > 1:
                self._row([(X(t), 1) for t in nc], hi=1)
            for a in nc:
                for b in c:
                    if not P.same_day_ok(a, b, r):
                        self._row([(X(a), 1), (X(b), 1)], hi=1)
        # a day that may hold two shifts gets one "worked" variable (>= each of its shifts), so counting days stays exact
        dayw = {}
        for d in days:
            ss = byday_all.get(d, ())
            if len(ss) > 1 and any(not t.counts for t in ss):
                dayw[d] = self._aux("min", 0, 1, [([(X(t), -1)], 0) for t in ss])
        dwork = lambda d: [(dayw[d], 1)] if d in dayw else work(d)               # noqa: E731  1 if the day is worked

        # at most L days worked in a row: every L+1 consecutive days hold at most L shifts (one per day, above).
        # Only windows where every day can be a day worked can break it; history days are fixed at what was worked.
        # An academic session named in the rule counts as a day worked for whoever attends it, unless they worked a
        # night shift the day before: that day is worked = max(its shifts, 1 - night the day before).
        L = P.max_run(r)
        acad = P.academic_work_days(r)
        worked = {}
        if L or P.max_run_side(r, "before") or P.max_run_side(r, "after"):
            for d in acad:
                rows = [([(X(s), -1)], 0) for s in byday.get(d, ())] + [(night(d - 1), 1)]
                worked[d] = [(self._aux("min", 0, 1, rows), 1)]
            for d, v in dayw.items():
                worked.setdefault(d, [(v, 1)])
        work_all = lambda d: [(X(s), 1) for s in byday_all.get(d, ())]              # noqa: E731
        # windows take in at least one day of this block; with the next interval's shifts, they run past its end.
        # A role before or after this one with a lower limit holds on the windows reaching into its side that take in a
        # shift worked there (16 Dec 2026).
        for side, lim in ((None, L), ("before", P.max_run_side(r, "before")), ("after", P.max_run_side(r, "after"))):
            if not lim:
                continue
            for w in range(-H, n + A - lim):
                window = range(w, w + lim + 1)
                if not (w + lim >= 0 and w < n) or (side == "before" and w >= 0) or (side == "after" and w + lim < n):
                    continue
                if all(byday_all.get(e) or e in worked for e in window):
                    terms = [t for e in window for t in (worked[e] if e in worked else work_all(e))]
                    if side and not any(v in side_vars[side] for v, _ in terms):
                        continue
                    # what is already fixed (the previous block, other groups) may pass the limit by itself: then nothing more
                    self._row(terms, hi=max(lim, sum(c for v, c in terms if v in fixed)))

        # rest after a shift >= its own length (carries across the block boundary)
        for a in mine:
            for d in (a.day + 1, a.day + 2, a.day + 3):
                # the next interval's shifts are fixed too: a shift here too close before one of them cannot be worked
                clash = [b for b in byday.get(d, ()) if b.start - a.end < P.rest_need(a, b, r) and not (b.hist and not b.fol)
                         and not (a.hist and b.hist)]
                c = [b for b in clash if b.counts]              # at most one of these a day: one row for them all
                if c:
                    self._row([(X(a), 1)] + [(X(b), 1) for b in c], hi=1)
                for b in clash:                                 # one that does not count may share its day: its own row
                    if not b.counts:
                        self._row([(X(a), 1), (X(b), 1)], hi=1)

        # rolling 7-day clinical-time limit, on EVERY window that starts at a possible shift
        # start or ends at a possible shift end (the only places a maximum can occur).
        # C[d] = minutes worked up to and including day d keeps the rows short.
        C = {-H - 1: None}
        for d in range(-H, n + A):
            prev = [(C[d - 1], -1)] if C[d - 1] is not None else []
            C[d] = self._aux("eq", 0, (H + n + A) * DAY, [(prev + [(X(s), -s.dur) for s in byday_all.get(d, ())], 0)])
        for t in sorted({s.start for s in mine_all} | {s.end - WEEK for s in mine_all}):
            if t + WEEK <= 0 or t < -H * DAY or t >= n * DAY:
                continue
            d0, d1 = t // DAY - 1, min((t + WEEK) // DAY, n + A - 1)
            full, part, worst = [], [], 0
            for e in range(max(d0, -H), d1 + 1):
                ov = [(s, max(0, min(s.end, t + WEEK) - max(s.start, t))) for s in byday_all.get(e, ())]
                worst += max((o for _, o in ov), default=0)
                if all(o == s.dur for s, o in ov):
                    full.append(e)
                else:
                    part += [(X(s), o) for s, o in ov if o]
            # where the window takes in shifts worked under another role before or after: the stricter limit
            touch = lambda side: any(max(0, min(s.end, t + WEEK) - max(s.start, t)) for s in hist if P.side_of(s) == side)   # noqa: E731
            cap = P.week_cap(r, touch("before"), touch("after"))
            if worst <= cap:
                continue
            terms = part
            if full:                         # longest contiguous run of fully-inside days -> C difference
                runs, cur = [], [full[0]]
                for e in full[1:]:
                    if e == cur[-1] + 1:
                        cur.append(e)
                    else:
                        runs.append(cur); cur = [e]
                runs.append(cur)
                best = max(runs, key=len)
                terms = terms + [(C[best[-1]], 1)] + ([(C[best[0] - 1], -1)] if C[best[0] - 1] is not None else [])
                for run in runs:
                    if run is not best:
                        terms += [(X(s), s.dur) for e in run for s in byday_all.get(e, ())]
            # the previous block's shifts (and other groups') alone may already pass the limit: then nothing more
            past = sum(max(0, min(s.end, t + WEEK) - max(s.start, t)) for s in hist + ext)
            self._row(terms, hi=max(cap, past))

        # one continuous 24h free of all duty (shifts + academic time) in every 7 days.
        # free[c] = 1 means [c, c+24h) is completely free. A free day can always be slid
        # back to the end of the previous duty or to midnight, so only those start times
        # need a variable.
        att = [a for a in P.academic if P.attends(r, a)]
        blocked = [(a.start, a.end) for a in att if a.policy == "blocked"]
        # "excused" sessions: attended (so not free) unless the resident works a shift across them
        excused = [(a, [(X(s), -1) for s in mine_all if s.start < a.block_to and a.block_from < s.end])
                   for a in att if a.policy != "blocked"]
        cands = sorted({s.end for s in mine_all} | {a.end for a in att} | {d * DAY for d in range(-H, n + A)})
        free = {}
        for c in cands:
            if c < -H * DAY or c + DAY > (n + A) * DAY:
                continue
            if any(c < b and a < c + DAY for a, b in blocked):
                continue
            rows = []
            for d in range(c // DAY - 2, c // DAY + 3):
                hit = [(X(s), 1) for s in byday_all.get(d, ()) if s.start < c + DAY and s.end > c]
                if hit and d in dayw:                # two shifts that day: each one alone takes the 24h away
                    rows += [([t], 1) for t in hit]
                elif hit:
                    rows.append((hit, 1))
            for a, working in excused:
                if c < a.end and a.start < c + DAY:
                    rows.append((working, 0))
            free[c] = self._aux("max", 0, 1, rows)
        # a week the previous block already left without a 24h break (with nothing worked in this block)
        # cannot be fixed now, so it puts no row on this block
        # (the same for a week the other groups' shifts already leave without one)
        fixed_duty = sorted([(s.start, s.end) for s in hist + ext] + [
            (a.start, a.end) for a in att
            if a.policy == "blocked" or not any(s.start < a.block_to and a.block_from < s.end for s in hist + ext)])
        for d in range(-(H - 1), n + A - 6):
            if d >= n:
                break
            if d < 0 or ext or d + 7 > n:
                lo_, hi_, cur_, gap_ = d * DAY, d * DAY + WEEK, d * DAY, 0
                for a, b in fixed_duty:
                    if b > lo_ and a < hi_:
                        gap_, cur_ = max(gap_, a - cur_), max(cur_, b)
                if max(gap_, hi_ - cur_) < DAY:
                    continue
            self._row([(f, 1) for c, f in free.items() if d * DAY <= c and c + DAY <= d * DAY + WEEK], lo=1)

        # contract: maximum is hard; shortfall below the minimum is a slack (stage 2). Only shifts that count.
        cslots = [s for s in slots if s.counts]
        count = [(X(s), 1) for s in cslots]
        if r.minutes_max is not None:            # a contract in hours: minutes worked (shortfall counted in hours)
            mins = [(X(s), s.dur) for s in cslots]
            self._row(mins, hi=r.minutes_max)
            short = self._aux("min", 0, max(r.minutes_min or 0, 0), [(mins, r.minutes_min or 0)])
            self._goal("contract shortfall", short, coef=1 / 60)
        else:
            self._row(count, hi=r.shifts_max)
            short = self._aux("min", 0, max(r.shifts_min, 0), [(count, r.shifts_min)])
            self._goal("contract shortfall", short)

        # nights: cap, and number of separate runs
        self._row([(X(s), 1) for s in cslots if P.is_night(s)], hi=R.max_nights)
        start = {}
        for d in range(n):
            if night(d):
                start[d] = self._aux("min", 0, 1, [(neg(night(d)) + night(d - 1), 0)])
        self._row([(v, 1) for v in start.values()], hi=R.max_night_runs)

        # ---------------- soft goals ----------------
        ncat = len(P.cat_order)
        for d in range(-1, n - 1):                   # circadian: no backward rotation day to day
            rows = []                                # one count per backward step, however large
            for k in range(1, ncat):
                late = [(X(s), 1) for s in byday.get(d, ()) if s.counts and P.cat_order[s.cat] >= k]
                early = [(X(s), 1) for s in byday.get(d + 1, ()) if s.counts and P.cat_order[s.cat] < k]
                if late and early:
                    rows.append((neg(late) + neg(early), -1))
            if rows:
                self._goal("backward rotations", self._aux("min", 0, 1, rows), day=d)
        for g in sorted({P.balance_group[c] for c in P.cat_order}):
            if (r.id, g) not in share:
                continue
            cnt = [(X(s), 10) for s in cslots if P.balance_group[s.cat] == g]
            tol = int(round(10 * R.balance_tolerance_shifts))
            dev = self._aux("min", 0, 10 * n + share[r.id, g],
                            [(neg(cnt), -share[r.id, g] - tol), (cnt, share[r.id, g] - tol)])
            self._goal("day/evening/night balance", dev)
        for d, st in start.items():                  # >= 7 days between runs of nights
            prior = [e for e in range(d - R.min_gap_between_night_runs, d - 1) if night(e)]
            if prior:
                v = self._aux("min", 0, 1, [([(st, -1)] + neg(night(e)), -1) for e in prior])
                self._goal("night runs too close", v, day=d)
        for s in cslots:                             # no overnight shift running into vacation
            if s.end > (s.cal + 1) * DAY and s.cal + 1 in r.vacation:
                self._goal("nights into vacation", X(s), day=s.day)
        g = P.night_g                                # nights <= 45% of scheduled time
        ex = self._aux("min", 0, 100 * n * DAY, [(
            [(X(s), -((100 * s.dur if P.is_night(s) else 0) - R.max_night_fraction_pct * s.dur) // g) for s in cslots], 0)])
        self._goal("night share over limit", ex)
        for site, a, b in P.pod_pairs:               # pod balance (e.g. T/M, GP/CC)
            if all(any(s.site == site and s.pod == p and r.pgy >= s.min_pgy and (r.sites is None or site in r.sites)
                       and (r.only_refs is None or s.ref in r.only_refs)
                       for s in P.slot_list) for p in (a, b)):
                diff = [(X(s), 1 if s.pod == a else -1) for s in cslots if s.site == site and s.pod in (a, b)]
                pt = R.pod_tolerance_shifts
                self._goal("pod balance", self._aux("min", 0, n, [(diff, -pt), (neg(diff), -pt)]))
        if r.site_share:                             # target split between sites, within the tolerance (x100: percent)
            tol = 100 * R.site_share_tolerance_shifts
            for site, pct in sorted(r.site_share.items()):
                diff = [(X(s), 100 * (s.site == site) - pct) for s in cslots]      # 100 x at site - pct x all
                if any(c for _, c in diff):
                    self._goal("site split", self._aux("min", 0, 100 * n, [(diff, -tol), (neg(diff), -tol)]))
        for d in range(0, n - 1):                    # isolated single days off
            iso = self._aux("min", 0, 1, [(neg(dwork(d - 1)) + neg(dwork(d + 1)) + dwork(d), -1)])
            self._goal("isolated days off", iso, day=d)
        extra = self._aux("min", 0, max(R.max_night_runs, 1), [([(v, -1) for v in start.values()], -1)])
        self._goal("extra / over-long night runs", extra)
        k = R.soft_max_nights_in_run + 1
        for d in range(-(k - 1), n - k + 1):
            if all(night(e) for e in range(d, d + k)):
                lng = self._aux("min", 0, 1, [([t for e in range(d, d + k) for t in neg(night(e))], -(k - 1))])
                self._goal("extra / over-long night runs", lng, day=d + k // 2)
        for s in slots:                              # requests off are for calendar dates
            if s.cal in r.requests_off:
                self._goal("requests off missed", X(s), r.requests_off[s.cal], day=s.day)

        # ---------------- personal rules (hard: a row; soft: excess counted in the rule's own stage) ----------------
        # ... and the rules of the role this person has in the interval before / after, when it is another role: only on
        # the windows (or pairs of shifts) that take in a shift actually worked on that side (16 Dec 2026)
        class_aux = {}                               # class_share helpers: block totals per window, matching counts per filter
        for q in r.prules + P.edge_rules(r):
            win = lambda d, q=q: in_window(q, d)                                  # noqa: E731
            cur_days = [d for d in range(n) if win(d)]
            sv = side_vars[q["_side"]] if q.get("_side") else None

            def limit(terms, cap, day=-99, q=q, scale=1, sv=sv):
                """sum(terms) <= cap: a row when hard, else the excess over cap is a goal."""
                terms = self._merge(terms)
                if not terms or (sv is not None and not any(v in sv for v, _ in terms)):
                    return
                if q["hard"]:                        # what the previous interval already worked is not held against it
                    self._row(terms, hi=max(cap, sum(c for v, c in terms if v in fixed)))
                else:
                    top = sum(c for _, c in terms if c > 0)
                    if top <= cap:
                        return
                    v = self._aux("min", 0, top - cap, [(neg(terms), -cap)])
                    self._prule_goal(q, v, day, scale)

            def at_least(terms, low, day=-99, q=q, scale=1):
                """sum(terms) >= low. Never a row, even when hard: like the contract minimum, a shortfall goes in the
                "contract shortfall" stage (so an impossible minimum never makes the whole schedule impossible) and the
                checker reports it with the contract shortfalls. Soft: the shortfall is a goal in the rule's stage."""
                if low <= 0 or q.get("_side"):          # an adjacent role's minimums belong to its own interval
                    return
                v = self._aux("min", 0, low, [(self._merge(terms), low)])
                if q["hard"] and P.required_rule(q):          # a required exam: first of all the goals
                    self._goal(REQUIRED_STAGE, v, 1 / scale, day)
                elif q["hard"]:
                    self._goal("contract shortfall", v, 1 / scale, day)
                else:
                    self._prule_goal(q, v, day, scale)

            k = q["kind"]
            if k == "max_shifts":
                limit([t for d in cur_days for t in cwork(d)], q["n"])
            elif k == "max_nights":
                limit([t for d in cur_days for t in night(d)], q["n"])
            elif k == "max_night_runs":
                limit([(v, 1) for d, v in start.items() if win(d)], q["n"])
            elif k in ("max_days_in_a_row", "max_nights_in_a_row"):
                L, f = q["n"], (dwork if k == "max_days_in_a_row" else night)
                for w in range(-H, n + A - L):
                    window = range(w, w + L + 1)
                    if w + L >= 0 and w < n and any(win(e) for e in window if 0 <= e < n) and all(f(e) for e in window):
                        limit([t for e in window for t in f(e)], L, day=min(max(w, 0), n - 1))
            elif k == "min_nights_in_a_row":         # (19 Dec 2026) no run of nights shorter than n
                L, oe = q["n"], bool(q.get("open_end"))
                for d in range(-H + 1, n):
                    if not night(d) or (d - 1 >= -H and d < 0 and night(d - 1)) or (d == 0 and night(-1)):
                        continue
                    if d >= 0:                       # a run starting here: the next n-1 days are nights too
                        if not win(d):
                            continue
                        for j in range(1, L):
                            e = d + j
                            if e < n + A:            # in this block, or the next interval's published first week
                                limit(night(d) + neg(night(d - 1)) + neg(night(e)), 0, day=d)
                            elif not oe:             # past what is known: may stop only if the next role carries it on
                                limit(night(d) + neg(night(d - 1)), 0, day=d)
                    elif all(night(e) for e in range(d, 0)):    # the previous interval's run reaching its last day:
                        for j in range(1, L):                  # finish it (a minimum: a shortfall, never impossible)
                            if 0 <= d + j < n and win(d + j):
                                at_least(night(d + j), 1, day=d + j)
            elif k == "max_shifts_per_week":
                for w in range(-6, n):
                    window = [e for e in range(w, w + 7) if e >= -H]
                    if any(e >= 0 and e < n and win(e) for e in window):
                        limit([t for e in window for t in cwork(e)], q["n"], day=max(w, 0))
            elif k == "no_night_then_day":
                for d in range(-1, n + A - 1):
                    if d < n and win(d + 1 if d + 1 < n else d):
                        later = [(X(s), 1) for s in byday.get(d + 1, ()) if not P.is_night(s)]
                        if night(d) and later:
                            limit(night(d) + later, 1, day=min(d + 1, n - 1))
            elif k == "weekends":
                weeks = defaultdict(list)                       # Saturday's index -> that weekend's shifts
                for d in cur_days:
                    if P.weekday(d) in WEEKEND_DAYS:
                        weeks[d - (P.weekday(d) - 5)].extend(work(d))
                weeks = {w: t for w, t in weeks.items() if t}
                if q.get("max") is not None:
                    on = [self._aux("min", 0, 1, [([(v, -c)], 0) for v, c in t]) for t in weeks.values()]
                    limit([(v, 1) for v in on], q["max"])
                if q.get("min"):
                    got = [self._aux("max", 0, 1, [(neg(t), 0)]) for t in weeks.values()]
                    at_least([(v, 1) for v in got], q["min"])
            elif k == "unavailable":
                for s in slots:
                    if P._unavailable(q, s):
                        if q["hard"]:
                            self.ub[X(s)] = 0
                        else:
                            self._prule_goal(q, X(s), s.day)
            elif k == "share":                       # pct x all shifts that count <= 100 x the matching ones (op min)
                f, pct, sgn = q.get("match") or {}, q["pct"], (1 if q["op"] == "min" else -1)
                limit([(X(s), sgn * (pct - 100 * P.matches(f, s))) for d in cur_days for s in byday.get(d, ()) if s.counts],
                      0, scale=100)
            elif k == "class_share":                 # (23 Dec 2026) pct x (prior + block shifts) vs 100 x (prior + block matching)
                # through one helper total per window and one helper count per filter, shared by all of this person's
                # class rules: each side is then a three-term row, not a row over every shift (a 40-person program has
                # hundreds of these rules)
                f, lo_on, hi_on = q.get("match") or {}, *P.class_sides(r, q)
                if not (lo_on or hi_on):
                    continue
                cur = [s for d in cur_days for s in byday.get(d, ()) if s.counts and not s.hist]
                wk = (q.get("from_day"), q.get("to_day"))
                if ("T",) + wk not in class_aux:
                    class_aux[("T",) + wk] = self._aux("eq", 0, len(cur), [([(X(s), -1) for s in cur], 0)])
                fk = ("M", repr(sorted(f.items()))) + wk
                if fk not in class_aux:
                    hit = [s for s in cur if P.matches(f, s)]
                    class_aux[fk] = self._aux("eq", 0, len(hit), [([(X(s), -1) for s in hit], 0)])
                T, M = class_aux[("T",) + wk], class_aux[fk]
                nT, nM = self.ub[T], self.ub[M]
                for on, pct, sgn in ((lo_on, q["lo"], 1), (hi_on, q["hi"], -1)):
                    if not on:
                        continue
                    terms = [(T, sgn * pct), (M, -sgn * 100)]           # sgn x (pct x T - 100 x M) <= cap
                    cap = sgn * (100 * q["prior_match"] - pct * q["prior_total"])
                    top = max(sgn * (pct * t - 100 * m) for t in (0, nT) for m in (0, nM))
                    if top <= cap:
                        continue
                    v = self._aux("min", 0, top - cap, [(neg(terms), -cap)])
                    self._prule_goal(q, v, scale=100)
            elif k == "count":
                f, unit, op = q.get("match") or {}, q.get("unit", "shifts"), q.get("op", "max")
                hours = unit == "hours"
                cap = int(round(q["n"] * 60)) if hours else int(q["n"])
                groups = P.count_groups(q)

                def matching(days, f=f, hours=hours):        # a shift that does not count is counted only when named
                    return [(X(s), s.dur if hours else 1) for e in days for s in byday.get(e, ()) if P.count_matches(f, s)]
                if unit in ("shifts", "hours"):
                    for g in groups:
                        (limit if op == "max" else at_least)(matching(g), cap, day=max(g[0], 0), scale=60 if hours else 1)
                else:                                    # periods: how many groups have (on) / lack (off) a matching shift
                    G = len(groups)
                    ts = [self._merge(matching(g)) for g in groups]
                    lo_on = [self._aux("min", 0, 1, [([(v, -c)], 0) for v, c in t]) for t in ts if t]     # >= any shift in it
                    hi_on = [self._aux("max", 0, 1, [(neg(t), 0)]) for t in ts if t]                     # <= its shift count
                    want_on_max = (op == "max") == (unit == "periods_on")
                    if want_on_max:     # at most n with a shift, or at least n without one: periods worked <= cap'
                        limit([(v, 1) for v in lo_on], cap if unit == "periods_on" else G - cap)
                    else:               # at least n with a shift, or at most n without one: periods worked >= low'
                        at_least([(v, 1) for v in hi_on], cap if unit == "periods_on" else G - cap)
            elif k == "sequence":
                fm, then = q.get("first") or {}, q.get("then") or {}
                after = q.get("direction", "after") == "after"
                within = int(q.get("within", 1))
                if fm.get("event"):                      # an event on fixed days: the shifts near them are simply out
                    for e in sorted(P.event_days(r, fm["event"])):
                        for j in range(1, within + 1):
                            d = e + j if after else e - j
                            if 0 <= d < n and win(d):
                                for s in byday.get(d, ()):
                                    if P.matches(then, s):
                                        if q["hard"]:
                                            self.ub[X(s)] = 0
                                        else:
                                            self._prule_goal(q, X(s), d)
                else:                                    # a matching shift, then a matching shift within k days of it
                    for a in mine:
                        if not P.matches(fm["match"], a):
                            continue
                        for j in range(1, within + 1):
                            d = a.day + j if after else a.day - j
                            for b in byday.get(d, ()):
                                if (a.hist and b.hist) or not win(a.day if b.hist else b.day) or not P.matches(then, b):
                                    continue
                                limit([(X(a), 1), (X(b), 1)], 1, day=min(max(a.day, b.day), n - 1))
            elif k == "calendar_weekend_off":            # whole weekends with no shift time and no academic session
                acad = P.academic_duty_days(r)
                wk = P.calendar_weekends(q)
                free = []                                # per weekend: a variable (1 = both days whole days off), or None: always
                for g in wk:
                    if any(d in acad for d in g):
                        continue                         # never free
                    hit = [X(s) for d in g for e in range(d - 2, d + 1) for s in byday.get(e, ())
                           if s.start < (d + 1) * DAY and s.end > d * DAY]
                    free.append(self._aux("max", 0, 1, [([(v, 1)], 1) for v in hit]) if hit else None)
                have = sum(1 for v in free if v is None)
                at_least([(v, 1) for v in free if v is not None], min(q["n"], len(wk)) - have, day=wk[0][0] if wk else 0)
            elif k == "calendar_day_off":                # whole calendar days with no shift time and no academic session
                acad = P.academic_duty_days(r)
                off = {}                                 # day -> variable (1 = the whole day is free), or None: always free
                for d in range(-H, n):                   # (a day with an academic session is never free: left out)
                    if d in acad:
                        continue
                    lo_, hi_ = d * DAY, (d + 1) * DAY
                    hit = [X(s) for e in range(d - 2, d + 1) for s in byday.get(e, ()) if s.start < hi_ and s.end > lo_]
                    off[d] = self._aux("max", 0, 1, [([(v, 1)], 1) for v in hit]) if hit else None
                for g in P.calendar_days_off(q):
                    have = sum(1 for e in g if e in off and off[e] is None)
                    at_least([(off[e], 1) for e in g if off.get(e) is not None], q["n"] - have, day=max(g[0], 0))
            elif k == "max_week_hours":                  # soft: hours over the limit in the 7 days from each midnight
                cap = int(round(q["hours"] * 60))
                for w in range(-6, n):
                    lo_, hi_ = w * DAY, (w + 7) * DAY
                    if not any(0 <= e < n and win(e) for e in range(w, w + 7)):
                        continue
                    terms = [(X(s), max(0, min(s.end, hi_) - max(s.start, lo_))) for e in range(w - 1, w + 8) for s in byday.get(e, ())]
                    terms = [(v, c) for v, c in terms if c]
                    if sv is not None and not any(v in sv for v, _ in terms):
                        continue
                    if sum(c for _, c in terms) > cap:
                        v = self._aux("min", 0, 7 * DAY, [(neg(terms), -cap)])
                        self._prule_goal(q, v, max(w, 0), scale=60)
            elif k == "min_rest_hours":                  # soft: each pair of shifts closer than this
                gap = int(round(q["hours"] * 60))
                for a in mine:
                    for d in (a.day + 1, a.day + 2, a.day + 3):
                        for b in byday.get(d, ()):
                            if (b.hist and not b.fol) or (a.hist and b.hist) or b.start - a.end >= gap or not win(a.day if b.hist else b.day):
                                continue
                            if q.get("_side") and q["_side"] not in (P.side_of(a), P.side_of(b)):
                                continue
                            v = self._aux("min", 0, 1, [([(X(a), -1), (X(b), -1)], -1)])
                            self._prule_goal(q, v, b.day)

    def _prule_goal(self, q, var, day=-99, scale=1):
        """A personal soft rule's breach: weight x amount, in that rule's stage (hard ones never get here)."""
        i, c, d = self.terms[q["stage"]]
        i.append(var); c.append(q["weight"] / scale); d.append(day)

    # ---- numeric form ------------------------------------------------------------
    def _finalize(self):
        self.nv = len(self.lb)
        self.lb = np.array(self.lb, dtype=float)
        self.ub = np.array(self.ub, dtype=float)
        self.integ = np.array(self.integ, dtype=bool)
        indptr, idx, val, lo, hi = [0], [], [], [], []
        for i, c, l, h in self.rows:
            idx += i; val += c; indptr.append(len(idx))
            lo.append(-np.inf if l is None else l); hi.append(np.inf if h is None else h)
        self.A = sparse.csr_matrix((np.array(val, dtype=float), np.array(idx, dtype=np.int32),
                                    np.array(indptr, dtype=np.int32)), shape=(len(self.rows), self.nv))
        self.rlo, self.rhi = np.array(lo, dtype=float), np.array(hi, dtype=float)
        self.rows = None
        self.goal = {s: (np.array(i, dtype=np.int32), np.array(c, dtype=float), np.array(d, dtype=np.int32))
                     for s, (i, c, d) in self.terms.items()}
        self.xpos = {k: j for j, k in enumerate(self.keys)}
        self.hist_vars = [j for j in range(self.nx, self.nv) if self.lb[j] == 1 and self.integ[j]]

    def complete(self, xvals):
        """Fill in every helper variable from a 0/1 schedule vector."""
        v = [0.0] * self.nv
        v[:self.nx] = [float(t) for t in xvals]
        for j in self.hist_vars:
            v[j] = 1.0
        lb, ub = self.lb, self.ub
        for var, kind, rows in self.defs:
            if kind == "min":
                val = lb[var]
                for idx, coef, bound in rows:
                    val = max(val, bound - sum(c * v[i] for i, c in zip(idx, coef)))
            elif kind == "max":
                val = ub[var]
                for idx, coef, bound in rows:
                    val = min(val, bound - sum(c * v[i] for i, c in zip(idx, coef)))
            else:
                idx, coef, bound = rows[0]
                val = bound - sum(c * v[i] for i, c in zip(idx, coef))
            v[var] = val
        return np.array(v)

    def broken_rows(self, v):
        a = self.A @ v
        return int(np.sum((a < self.rlo - 1e-6) | (a > self.rhi + 1e-6)) + np.sum((v < self.lb - 1e-6) | (v > self.ub + 1e-6)))

    def value(self, v, stage):
        i, c, _ = self.goal[stage]
        return float(v[i] @ c) if len(i) else 0.0
