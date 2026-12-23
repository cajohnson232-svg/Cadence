"""Independent, plain-code schedule checker.

Shares NO code with the optimisation model: every ACGME and program rule is
re-derived from the finished schedule with simple loops over actual clock
times, so a modelling bug in the solver cannot hide here.

    assignment: {resident_id: [slot_key, ...]}
"""
from __future__ import annotations
from math import gcd
from .problem import Problem, Resident, DAY, WEEKEND_DAYS, GOAL_KINDS, REQUIRED_STAGE, clock, in_window

WEEK = 7 * DAY


def worked(P: Problem, r: Resident, assignment):
    return sorted(P.hist[r.id] + [P.slots[k] for k in assignment.get(r.id, ())], key=lambda s: s.start)


def worked_all(P: Problem, r: Resident, assignment):
    """worked() plus the person's shifts in other groups (fixed; for backup, which must keep clear of all of them)."""
    return sorted(worked(P, r, assignment) + P.ext.get(r.id, []), key=lambda s: s.start)


def longest_break(duty, lo, hi):
    """Longest stretch in [lo, hi) not covered by any (start, end) in duty (sorted by start)."""
    best, cursor = 0, lo
    for a, b in duty:
        if b <= lo or a >= hi:
            continue
        best = max(best, a - cursor)
        cursor = max(cursor, b)
    return max(best, hi - cursor)


def past_broken_weeks(P: Problem, r: Resident):
    """First days (before day 0) of the 7-day windows that the previous block's shifts and academic
    time already leave without 24h free of duty, whatever this block does."""
    past = P.hist[r.id]
    base = sorted([(s.start, s.end) for s in past] + [
        (a.start, a.end) for a in P.academic if a.day not in r.vacation and r.id not in a.excused
        and (a.pgy is None or r.pgy in a.pgy or r.id in a.also)
        and (a.policy == "blocked" or not any(s.start < a.block_to and a.block_from < s.end for s in past))])
    return [d for d in range(-(P.rules.history_days - 1), 0) if longest_break(base, d * DAY, d * DAY + WEEK) < DAY]


def check_resident(P: Problem, r: Resident, shifts, check_min=True):
    """Hard-rule violations for one resident, given every shift they work
    (previous-block shifts included). Returns plain-English strings."""
    V, R = [], P.R(r)
    shifts = sorted([s for s in shifts if not s.ext], key=lambda s: s.start)
    ext = P.ext.get(r.id, [])
    # with their shifts in other groups: for one shift a day, rest, days in a row, 7-day hours and a day off in 7
    every = sorted(shifts + ext, key=lambda s: s.start)
    cur = [s for s in shifts if not s.hist]
    sessions = [a for a in P.academic if a.day not in r.vacation and r.id not in a.excused
                and (a.pgy is None or r.pgy in a.pgy or r.id in a.also)]

    for s in cur:
        tag = f"{s.name} {P.label(s.cal)}"
        if r.pgy < s.min_pgy:
            V.append(f"{tag}: requires PGY-{s.min_pgy}+")
        if r.sites is not None and s.site not in r.sites and not s.any_site:
            V.append(f"{tag}: not assigned to {s.site}")
        if r.only_refs is not None and s.ref not in r.only_refs:
            V.append(f"{tag}: not eligible for this shift")
        if s.cal in r.vacation:
            V.append(f"{tag}: scheduled on vacation")
        if s.cal in r.mandatory_off:
            V.append(f"{tag}: scheduled on a mandatory day off")
        pin = next((f for f in r.forbid if f["day"] == s.day and (not f.get("ref") or f["ref"] == s.ref)), None)
        if pin:
            V.append(f"{tag}: {pin.get('label') or 'asked to keep this person off it'}")
        if r.chief_days and any(s.start < b and a < s.end for a, b in P.chief_windows):
            V.append(f"{tag}: overlaps chief time")
        for u in r.unavailable:                      # personal "cannot work" rules, checked from scratch
            if (u.get("categories") and s.cat not in u["categories"]) or (u.get("sites") and (s.site not in u["sites"] or s.any_site)):
                continue
            first = s.start // DAY
            if u.get("start_min") is None and u.get("by") == "day":     # by the day the shift belongs to (17 Dec 2026)
                first = s.day
            dates = [first] if u.get("start_min") is None else range(first - 1, (s.end - 1) // DAY + 1)
            for d in dates:
                if u.get("from_day") is not None and d < u["from_day"] or u.get("to_day") is not None and d > u["to_day"]:
                    continue
                if u.get("weekdays") is not None and P.weekday(d) not in u["weekdays"]:
                    continue
                if u.get("start_min") is None or (s.start < d * DAY + u["start_min"] + u["dur_min"]
                                                  and d * DAY + u["start_min"] < s.end):
                    V.append(f"{tag}: {u.get('label') or 'unavailable (rule)'}")
                    break
        if any(a.policy == "blocked" and s.start < a.block_to and a.block_from < s.end for a in sessions):
            V.append(f"{tag}: overlaps protected academic time")
        for e in ext:
            if s.start < e.end and e.start < s.end:
                V.append(f"{tag}: overlaps {e.name} in {e.site}")

    # One shift per day. A shift counts toward the day it belongs to (s.day), so back-to-back
    # nights are one per day even when one starts just after midnight and the next starts late
    # that same evening.
    per_day = {}
    for s in every:
        per_day.setdefault(s.day, []).append(s)
    for d, group in per_day.items():
        if len(group) > 1 and any(not s.hist for s in group):
            # a shift that does not count (an exam) may share the day with one that does, with full rest between them
            c, nc = [s for s in group if s.counts], [s for s in group if not s.counts]
            if len(c) > 1 or len(nc) > 1 or any(not P.same_day_ok(a, b, r) for a in nc for b in c):
                V.append(f"two shifts on {P.label(d)}")
    # days worked in a row (a day counts when a shift belongs to it; the previous block's last week counts too)
    # an academic session named in the rule counts as a day worked, unless a night shift was worked the day before
    L = P.max_run(r)
    if L:
        nights = {s.day for s in shifts if P.is_night(s)}
        acad = {d: name for d, name in P.academic_work_days(r).items() if d - 1 not in nights}
        worked_days, cur_days = sorted(set(per_day) | set(acad)), {s.day for s in cur} | {d for d in acad if d >= 0}
        run = []
        for d in worked_days + [None]:
            if run and (d is None or d != run[-1] + 1):
                if len(run) > L and cur_days & set(run):
                    counted = [f"{acad[e]} on {P.label(e)}" for e in run if e in acad and e not in per_day]
                    V.append(f"{len(run)} days worked in a row, {P.label(run[0])} to {P.label(run[-1])} (limit {L})"
                             + (f", counting {', '.join(counted)}" if counted else ""))
                run = []
            if d is not None:
                run.append(d)
    # a role before or after this one with a lower limit: windows reaching into that side that take in a shift worked
    # there (16 Dec 2026)
    nights_all = {s.day for s in shifts if P.is_night(s)}
    acad_all = {d: name for d, name in P.academic_work_days(r).items() if d - 1 not in nights_all}
    worked_set = set(per_day) | set(acad_all)
    for side in ("before", "after"):
        Ls = P.max_run_side(r, side)
        if not Ls:
            continue
        sdays = {s.day for s in every if P.side_of(s) == side}
        hit = []
        for w in range(-P.rules.history_days, P.n_days + P.after_days[r.id] - Ls):
            window = range(w, w + Ls + 1)
            if not (w + Ls >= 0 and w < P.n_days) or (side == "before" and w >= 0) or (side == "after" and w + Ls < P.n_days):
                continue
            if all(e in worked_set for e in window) and sdays & set(window):
                hit.append(w)
        if hit:
            V.append(f"{Ls + 1} days worked in a row from {P.label(hit[0])}, reaching into the interval "
                     f"{'before' if side == 'before' else 'after'} (limit {Ls} under the role there)")
    # rest after a shift >= (ratio x) its own length (the next interval's shifts are fixed too: rest before them counts)
    for a, b in zip(every, every[1:]):
        if (b.hist and not b.ext and not b.fol) or (a.hist and b.hist) or a.day == b.day:
            continue
        need = P.rest_need(a, b, r)
        if b.start - a.end < need:
            V.append(f"only {(b.start - a.end) / 60:g}h rest after the {a.dur / 60:g}h shift on {P.label(a.cal)}")

    # clinical time in ANY rolling 7x24h window. Where the previous block's shifts alone already pass the
    # limit, nothing in this block can undo that: the window may not get any more, but is not counted broken.
    past = [s for s in every if s.hist]
    worst = (0, 0, 0)
    for t in sorted({s.start for s in every} | {s.end - WEEK for s in every}):
        if t + WEEK <= 0 or t < -R.history_days * DAY or t >= P.n_days * DAY:
            continue
        mins = sum(max(0, min(s.end, t + WEEK) - max(s.start, t)) for s in every)
        touch = lambda side: any(max(0, min(s.end, t + WEEK) - max(s.start, t)) for s in past if P.side_of(s) == side)   # noqa: E731
        limit = max(P.week_cap(r, touch("before"), touch("after")), sum(max(0, min(s.end, t + WEEK) - max(s.start, t)) for s in past))
        if mins - limit > worst[0] - worst[2]:
            worst = (mins, t, limit)
    if worst[0] > worst[2]:
        extra = f"; {worst[2] / 60:g}h already fixed (in the intervals before and after, or in other groups)" if worst[2] > R.max_week_minutes else ""
        V.append(f"{worst[0] / 60:g}h in the 7 days from {P.label(worst[1] // DAY)} {clock(worst[1])} "
                 f"(limit {R.max_week_minutes / 60:g}h{extra})")

    # one continuous 24h free of all duty (shifts + academic time) in every 7 days
    # (a resident working a shift across an "excused" session does not attend it)
    attended = [(a.start, a.end) for a in sessions
                if a.policy == "blocked" or not any(s.start < a.block_to and a.block_from < s.end for s in every)]
    duty = sorted([(s.start, s.end) for s in every] + attended)
    # the same with nothing worked in this block: a week that the previous block's shifts (and academic
    # time) already leave without a 24h break cannot be fixed now, so it is not counted against this block
    base = sorted([(s.start, s.end) for s in past] + [(a.start, a.end) for a in sessions if a.policy == "blocked"
                  or not any(s.start < a.block_to and a.block_from < s.end for s in past)])
    for d in range(-(R.history_days - 1), min(P.n_days, P.n_days + P.after_days[r.id] - 6)):
        best = longest_break(duty, d * DAY, d * DAY + WEEK)
        if best < DAY and not ((d < 0 or ext or d + 7 > P.n_days) and longest_break(base, d * DAY, d * DAY + WEEK) < DAY):
            V.append(f"no 24h free of duty in the 7 days from {P.label(d)} (longest break {best / 60:g}h)")

    # nights
    night_days = {s.day for s in shifts if s.cat in P.night_cats}
    n_cur = sum(1 for s in cur if s.cat in P.night_cats and s.counts)
    if n_cur > R.max_nights:
        V.append(f"{n_cur} night shifts (limit {R.max_nights})")
    runs = sum(1 for d in night_days if 0 <= d < P.n_days and d - 1 not in night_days)
    if runs > R.max_night_runs:
        V.append(f"{runs} separate runs of nights (limit {R.max_night_runs})")

    for q in r.require:                              # a fix asked for: this exact shift must be worked
        if not any(s.day == q["day"] and s.ref == q["ref"] for s in cur):
            V.append(f"not on the {q.get('name') or 'required'} shift on {P.label(q['day'])} "
                     + (f"({q['label']})" if q.get("label") else "that was asked for"))
    # goals made hard for this person, and their hard personal rules: re-counted from scratch
    hard_goals = [g for g in GOAL_KINDS if P.goal_mode(r, g) == "hard"]
    if hard_goals:
        m = soft_resident(P, r, shifts, P.share(), raw=True)
        for g in hard_goals:
            if m.get(g):
                V.append(f"breaks '{g}' (a hard rule for them): {m[g]:g}")
    for q in r.prules:
        if q["hard"]:
            over, short = personal_over_short(P, r, shifts, q)
            if over:
                V.append(f"breaks '{q['label']}': {over:g} time(s)")
            if short and check_min:
                V.append(f"{short:g} short of the rule minimum '{q['label']}'")
    for q in P.edge_rules(r):                    # the role before / after: only where its side's shifts are taken in
        if q["hard"]:
            over = _over(P, r, shifts, q)
            if over:
                V.append(f"breaks '{q['label']}' (a rule of their role in the interval {q['_side']}): {over:g} time(s)")
    cur = [s for s in cur if s.counts]          # the contract counts only shifts that count toward the total
    if r.minutes_max is not None:               # a contract in hours
        m = sum(s.dur for s in cur)
        if m > r.minutes_max:
            V.append(f"{m / 60:g} hours (contract maximum {r.minutes_max / 60:g} hours)")
        if check_min and m < (r.minutes_min or 0):
            V.append(f"{m / 60:g} hours (contract minimum {r.minutes_min / 60:g} hours)")
        return V
    if len(cur) > r.shifts_max:
        V.append(f"{len(cur)} shifts (contract maximum {r.shifts_max})")
    if check_min and len(cur) < r.shifts_min:
        V.append(f"{len(cur)} shifts (contract minimum {r.shifts_min})")
    return V


def validate(P: Problem, assignment):
    """Returns (hard violations, open slots [(shift, n_missing)], contract shortfalls)."""
    V, short = [], []
    filled = {}
    for rid, keys in assignment.items():
        if rid not in P.by_id:
            V.append(f"unknown resident {rid}")
        if len(set(keys)) != len(keys):
            V.append(f"{rid}: same shift assigned twice")
        for k in keys:
            filled[k] = filled.get(k, 0) + 1
    open_slots = []
    for s in P.slot_list:
        f = filled.get(s.key, 0)
        if f > s.cap:
            V.append(f"{s.name} {P.label(s.cal)}: {f} residents assigned, at most {s.cap} allowed")
        elif f < s.need:
            open_slots.append((s, s.need - f))
    for r in P.residents:
        for v in check_resident(P, r, worked(P, r, assignment)):
            (short if "contract minimum" in v or "rule minimum" in v else V).append(f"{r.name}: {v}")
    V += pair_violations(P, assignment)
    return V, open_slots, short


def pair_violations(P: Problem, assignment, only=None):
    """Hard rules about two people, checked from scratch. `only`: just the rules that involve these residents."""
    V = []
    for q in P.pairs:
        if not q["hard"] or (only is not None and q["a"] not in only and q["b"] not in only):
            continue
        n = P.pair_breaches(q, [P.slots[k] for k in assignment.get(q["a"], ())], [P.slots[k] for k in assignment.get(q["b"], ())])
        if n:
            V.append(f"{P.by_id[q['a']].name}: breaks '{q['label']}': {n} time(s)")
    return V


def pair_detail(P: Problem, q, assignment):
    """Where two-person rule q is broken: [(day, text)], one per breach, for showing examples."""
    from .problem import in_window
    A = [P.slots[k] for k in assignment.get(q["a"], ()) if not P.slots[k].hist and in_window(q, P.slots[k].day)]
    B = [P.slots[k] for k in assignment.get(q["b"], ()) if not P.slots[k].hist]
    who = P.by_id[q["b"]].name
    out = []
    for a in sorted(A, key=lambda s: s.start):
        hit = [b for b in B if P.overlap(a, b)]
        if q["together"] and not hit:
            out.append((a.day, f"{a.name} {P.label(a.cal)} without {who} on"))
        if not q["together"]:
            out += [(a.day, f"{a.name} {P.label(a.cal)} while {who} works {b.name}") for b in hit]
    return out


def pair_metrics(P: Problem, assignment):
    """Soft rules about two people: breaches x weight, by stage."""
    M = {}
    for q in P.pairs:
        if not q["hard"]:
            n = P.pair_breaches(q, [P.slots[k] for k in assignment.get(q["a"], ())], [P.slots[k] for k in assignment.get(q["b"], ())])
            M[q["stage"]] = M.get(q["stage"], 0) + q["weight"] * n
    return M


def _pod_pairs_for(P, r, _cache={}):
    key = (id(P), r.id)
    if key not in _cache:
        _cache[key] = [(site, a, b) for site, a, b in P.pod_pairs
                       if all(any(s.site == site and s.pod == p and r.pgy >= s.min_pgy and (r.sites is None or site in r.sites)
                                  and (r.only_refs is None or s.ref in r.only_refs)
                                  for s in P.slot_list) for p in (a, b))]
    return _cache[key]


def soft_resident(P: Problem, r: Resident, shifts, share, raw=False):
    """Soft-goal scores for one resident, recomputed from scratch (lower is better)."""
    R = P.R(r)
    every = shifts
    shifts = [s for s in shifts if s.counts]       # shifts that count toward the total (an exam does not)
    cur = [s for s in shifts if not s.hist]
    byday = {s.day: s for s in shifts}
    nights = {s.day for s in every if s.cat in P.night_cats}
    days_on = {s.day for s in every}
    M = {}
    M["contract shortfall"] = (max(0, (r.minutes_min or 0) - sum(s.dur for s in cur)) / 60 if r.minutes_max is not None
                               else max(0, r.shifts_min - len(cur)))
    M["backward rotations"] = sum(
        1 for d in range(-1, P.n_days - 1)
        if d in byday and d + 1 in byday and P.cat_order[byday[d + 1].cat] < P.cat_order[byday[d].cat])
    tol = int(round(10 * R.balance_tolerance_shifts))
    M["day/evening/night balance"] = sum(
        max(0, abs(10 * sum(P.balance_group[s.cat] == g for s in cur) - sh) - tol)
        for g, sh in ((g, share[r.id, g]) for g in sorted(set(P.balance_group.values())) if (r.id, g) in share))
    starts = [d for d in nights if 0 <= d < P.n_days and d - 1 not in nights]
    M["night runs too close"] = sum(
        1 for d in starts if any(e in nights for e in range(d - R.min_gap_between_night_runs, d - 1)))
    M["nights into vacation"] = sum(1 for s in cur if s.end > (s.cal + 1) * DAY and s.cal + 1 in r.vacation)
    nm, tm = sum(s.dur for s in cur if s.cat in P.night_cats), sum(s.dur for s in cur)
    g = P.night_g
    M["night share over limit"] = max(0, (100 * nm - R.max_night_fraction_pct * tm) // g)
    M["pod balance"] = 0
    for site, a, b in _pod_pairs_for(P, r):
        if True:
            M["pod balance"] += max(0, abs(sum(s.site == site and s.pod == a for s in cur)
                                           - sum(s.site == site and s.pod == b for s in cur)) - R.pod_tolerance_shifts)
    tol = 100 * R.site_share_tolerance_shifts      # site split, in hundredths of a shift
    M["site split"] = sum(max(0, abs(100 * sum(s.site == site for s in cur) - pct * len(cur)) - tol)
                          for site, pct in r.site_share.items())
    M["isolated days off"] = sum(1 for d in range(0, P.n_days - 1)
                                 if d not in days_on and d - 1 in days_on and d + 1 in days_on)
    k = R.soft_max_nights_in_run + 1
    M["extra / over-long night runs"] = max(0, len(starts) - 1) + sum(
        1 for d in range(-(k - 1), P.n_days - k + 1) if all(e in nights for e in range(d, d + k)))
    M["requests off missed"] = sum(r.requests_off.get(s.cal, 0) for s in every if not s.hist)   # by calendar date of the shift
    for gk in GOAL_KINDS:                          # switched off, or made hard, for this person: not a soft score
        if not raw and P.goal_mode(r, gk) != "soft":
            M[gk] = 0
    for st in P.block_stages:
        M.setdefault(st, 0)
    for q in r.prules:
        if not q["hard"]:
            M[q["stage"]] += q["weight"] * personal_breaches(P, r, every, q)
        elif P.required_rule(q):              # a required exam missed: its own goal, first of all
            M[REQUIRED_STAGE] = M.get(REQUIRED_STAGE, 0) + personal_over_short(P, r, every, q)[1]
        else:                                 # a hard rule's minimum: counted with the contract shortfall
            M["contract shortfall"] += personal_over_short(P, r, every, q)[1]
    for q in P.edge_rules(r):                 # soft rules of the role before / after, where they reach across
        if not q["hard"]:
            M[q["stage"]] = M.get(q["stage"], 0) + q["weight"] * _over(P, r, every, q)
    return M


def personal_breaches(P: Problem, r: Resident, shifts, q):
    """How far a schedule breaks one personal rule, counted from scratch (in hours, for rules counted in hours)."""
    over, short = personal_over_short(P, r, shifts, q)
    return over + short


def personal_over_short(P: Problem, r: Resident, shifts, q):
    """(over, short): how far over a maximum, and how far under a minimum, one personal rule is. A hard rule's
    shortfall is reported like a contract shortfall (never a hard violation), since a minimum can be impossible."""
    k = q["kind"]
    if k == "weekends":
        worked = _weekends_worked(P, shifts, q)
        return (max(0, len(worked) - q["max"]) if q.get("max") is not None else 0,
                max(0, q["min"] - len(worked)) if q.get("min") else 0)
    if k == "count":
        return _count(P, shifts, q)
    if k == "share":
        return _share(P, shifts, q)[0], 0
    if k == "class_share":
        return _class_share(P, r, shifts, q)[0], 0
    if k == "min_nights_in_a_row":
        return _min_nights(P, r, shifts, q)
    if k == "calendar_weekend_off":
        free = _free_days(P, r, shifts)
        return 0, max(0, min(q["n"], len(P.calendar_weekends(q))) - sum(1 for g in P.calendar_weekends(q) if all(e in free for e in g)))
    if k == "calendar_day_off":
        return 0, sum(max(0, q["n"] - sum(1 for e in g if e in free)) for g in P.calendar_days_off(q)
                      for free in [_free_days(P, r, shifts)])
    return _over(P, r, shifts, q), 0


def _free_days(P, r, shifts):
    """Calendar days (history included) with no shift time and no academic session this person attends."""
    busy = set(P.academic_duty_days(r))
    for s in shifts:
        busy.update(range(s.start // DAY, (s.end - 1) // DAY + 1))
    return {d for d in range(-P.rules.history_days, P.n_days) if d not in busy}


def _weekends_worked(P, shifts, q):
    n = P.n_days
    return {s.day - (P.weekday(s.day) - 5) for s in shifts if not s.hist and 0 <= s.day < n and in_window(q, s.day)
            and P.weekday(s.day) in WEEKEND_DAYS}


def _min_nights(P, r, shifts, q):
    """(over, short) for "at least n nights in a row" (19 Dec 2026). Over: for each run of nights starting in the
    block, each of the n-1 days after its start that is not a night (past the known days: none, if the next interval's
    role can carry the run on). Short: the nights still needed to finish a run the previous interval carried to its
    last day."""
    L, oe, A, H, n = q["n"], bool(q.get("open_end")), P.after_days[r.id], P.rules.history_days, P.n_days
    nights = {s.day for s in shifts if s.cat in P.night_cats}
    val = lambda e: (e in nights) if e < n + A else oe                  # noqa: E731
    over = short = 0
    for d in range(-H + 1, n):
        if d not in nights or (d - 1) in nights:
            continue
        if d >= 0:
            if in_window(q, d):
                over += sum(1 for j in range(1, L) if not val(d + j))
        elif all(e in nights for e in range(d, 0)):
            short += sum(1 for j in range(1, L) if 0 <= d + j < n and in_window(q, d + j) and (d + j) not in nights)
    return over, short


def _share(P, shifts, q):
    """(how far off, matching, all): the shifts that count in the rule's days, and how many match. Off: by how many
    shifts' worth (in hundredths) the share misses its percentage."""
    f, pct = q.get("match") or {}, q["pct"]
    cur = [s for s in shifts if not s.hist and s.counts and 0 <= s.day < P.n_days and in_window(q, s.day)]
    m = sum(1 for s in cur if P.matches(f, s))
    gap = pct * len(cur) - 100 * m if q["op"] == "min" else 100 * m - pct * len(cur)
    return max(0, gap) / 100, m, len(cur)


def _class_share(P, r, shifts, q):
    """(how far off in shifts' worth, matching, all): this person's share counted over their residency so far plus the
    block, against lo% and hi%, the sides the block can move toward only (Problem.class_sides)."""
    f = q.get("match") or {}
    cur = [s for s in shifts if not s.hist and s.counts and 0 <= s.day < P.n_days and in_window(q, s.day)]
    m, tot = q["prior_match"] + sum(1 for s in cur if P.matches(f, s)), q["prior_total"] + len(cur)
    lo_on, hi_on = P.class_sides(r, q)
    gap = (max(0, q["lo"] * tot - 100 * m) if lo_on else 0) + (max(0, 100 * m - q["hi"] * tot) if hi_on else 0)
    return gap / 100, m, tot


def _count(P, shifts, q):
    f, unit, op = q.get("match") or {}, q.get("unit", "shifts"), q.get("op", "max")
    groups = P.count_groups(q)
    if unit in ("shifts", "hours"):
        hours = unit == "hours"
        cap = int(round(q["n"] * 60)) if hours else int(q["n"])
        size = (lambda s: s.dur) if hours else (lambda s: 1)               # noqa: E731
        over = short = 0
        for g in groups:
            gs = set(g)
            got = sum(size(s) for s in shifts if s.day in gs and P.count_matches(f, s))
            if op == "max":
                c = max(cap, sum(size(s) for s in shifts if s.hist and s.day in gs and P.count_matches(f, s))) if q["hard"] else cap
                over += max(0, got - c)
            else:
                short += max(0, cap - got)
        return (over / 60, short / 60) if hours else (over, short)
    G, cap = len(groups), int(q["n"])
    on = sum(1 for g in groups if any(s.day in set(g) and P.count_matches(f, s) for s in shifts))
    if unit == "periods_on":
        return (max(0, on - cap), 0) if op == "max" else (0, max(0, cap - on))
    # periods off: at most n off = at least G-n worked (a minimum); at least n off = at most G-n worked (a maximum)
    return (0, max(0, (G - cap) - on)) if op == "max" else (max(0, on - max(0, G - cap)), 0)


def _over(P: Problem, r: Resident, shifts, q):
    shifts = sorted(shifts, key=lambda s: s.start)
    cur = [s for s in shifts if not s.hist]
    H, n = P.rules.history_days, P.n_days
    win = lambda d: in_window(q, d)                                     # noqa: E731
    days = {}
    for s in shifts:
        days.setdefault(s.day, []).append(s)
    nights = {d for d, g in days.items() if any(s.cat in P.night_cats for s in g)}
    k = q["kind"]
    # a rule of the role before / after (16 Dec 2026): only the windows or pairs that take in a shift worked on its side
    side = q.get("_side")
    on_side = (lambda x: P.side_of(x) == side) if side else (lambda x: True)                   # noqa: E731
    A = P.after_days[r.id]
    if k == "max_shifts":
        return max(0, sum(1 for s in cur if win(s.day) and s.counts) - q["n"])
    if k == "max_nights":
        return max(0, sum(1 for s in cur if win(s.day) and s.cat in P.night_cats) - q["n"])
    if k == "max_night_runs":
        return max(0, sum(1 for d in nights if 0 <= d and d - 1 not in nights and win(d)) - q["n"])
    # a hard rule may not be held against what the previous interval already worked: there the cap is what was worked
    cap = lambda c, window, on: max(c, sum(1 for e in window if (e < 0 or e >= n) and e in on)) if q["hard"] else c   # noqa: E731
    if k in ("max_days_in_a_row", "max_nights_in_a_row"):
        L, on = q["n"], (set(days) if k == "max_days_in_a_row" else nights)
        sdays = {x.day for x in shifts if x.hist and (k == "max_days_in_a_row" or x.cat in P.night_cats) and on_side(x)}
        return sum(max(0, sum(e in on for e in range(w, w + L + 1)) - cap(L, range(w, w + L + 1), on))
                   for w in range(-H, n + A - L) if w + L >= 0 and w < n and any(win(e) for e in range(w, w + L + 1) if 0 <= e < n)
                   and (not side or sdays & set(range(w, w + L + 1))))
    if k == "max_shifts_per_week":
        cdays = {s.day for s in shifts if s.counts}
        return sum(max(0, sum(e in cdays for e in range(max(w, -H), w + 7)) - cap(q["n"], range(max(w, -H), w + 7), cdays))
                   for w in range(-6, n) if any(0 <= e < n and win(e) for e in range(w, w + 7)))
    if k == "no_night_then_day":
        def bad(d):
            ns = [x for x in days.get(d, ()) if x.cat in P.night_cats]
            later = [x for x in days.get(d + 1, ()) if x.cat not in P.night_cats]
            if not ns or not later or not any(not (a.hist and b.hist) for a in ns for b in later):
                return False
            return not side or any(on_side(x) for x in ns + later)
        return sum(1 for d in range(-1, n + A - 1) if d < n and win(d + 1 if d + 1 < n else d) and bad(d))
    if k == "weekends":
        worked = {d - (P.weekday(d) - 5) for d in days if 0 <= d < n and win(d) and P.weekday(d) in WEEKEND_DAYS
                  and any(not s.hist for s in days[d])}
        out = max(0, len(worked) - q["max"]) if q.get("max") is not None else 0
        return out + (max(0, q["min"] - len(worked)) if q.get("min") else 0)
    if k == "unavailable":
        return sum(1 for s in cur if P._unavailable(q, s))
    if k == "sequence":
        fm, then = q.get("first") or {}, q.get("then") or {}
        sign = 1 if q.get("direction", "after") == "after" else -1
        within = int(q.get("within", 1))
        if fm.get("event"):
            return sum(1 for e in P.event_days(r, fm["event"]) for j in range(1, within + 1) for b in cur
                       if b.day == e + sign * j and 0 <= b.day < n and win(b.day) and P.matches(then, b))
        return sum(1 for a in shifts if P.matches(fm["match"], a) for j in range(1, within + 1) for b in shifts
                   if b.day == a.day + sign * j and not (a.hist and b.hist) and win(a.day if b.hist else b.day) and P.matches(then, b)
                   and (not side or on_side(a) or on_side(b)))
    if k == "max_week_hours":
        cap, out = int(round(q["hours"] * 60)), 0
        for w in range(-6, n):
            if any(0 <= e < n and win(e) for e in range(w, w + 7)):
                lo, hi = w * DAY, (w + 7) * DAY
                if side and not any(on_side(x) and min(x.end, hi) > max(x.start, lo) for x in shifts):
                    continue
                out += max(0, sum(max(0, min(s.end, hi) - max(s.start, lo)) for s in shifts) - cap)
        return out / 60
    if k == "min_rest_hours":
        gap = int(round(q["hours"] * 60))
        return sum(1 for a in shifts for b in shifts if 1 <= b.day - a.day <= 3 and b.start - a.end < gap
                   and not (b.hist and not b.fol) and not (a.hist and b.hist) and win(a.day if b.hist else b.day)
                   and (not side or on_side(a) or on_side(b)))
    raise ValueError(f"unknown personal rule {k}")


def soft_metrics(P: Problem, assignment):
    share = P.balance_share()
    tot = {}
    for r in P.residents:
        for k, v in soft_resident(P, r, worked(P, r, assignment), share).items():
            tot[k] = tot.get(k, 0) + v
    tot["extra places used"] = extra_places(P, assignment)
    tot.update(wanted_open(P, assignment))
    for k, v in pair_metrics(P, assignment).items():
        tot[k] = tot.get(k, 0) + v
    return tot


def duty_stats(P: Problem, assignment):
    """Headline duty-hour figures across all residents, straight from the clock times."""
    peak = 0
    tight_rest = None
    for r in P.residents:
        shifts = worked(P, r, assignment)
        for t in {s.start for s in shifts} | {s.end - WEEK for s in shifts}:
            if t + WEEK <= 0 or t < -P.rules.history_days * DAY:
                continue
            peak = max(peak, sum(max(0, min(s.end, t + WEEK) - max(s.start, t)) for s in shifts))
        for a, b in zip(shifts, shifts[1:]):
            if not b.hist:
                slack = (b.start - a.end) - a.dur
                tight_rest = slack if tight_rest is None else min(tight_rest, slack)
    return {"peak_rolling_7day_hours": peak / 60, "smallest_rest_margin_hours": (tight_rest or 0) / 60}


def extra_places(P: Problem, assignment):
    """Optional places used: people on a shift beyond its minimum headcount (never beyond its maximum). Places a
    goal asks to fill when possible (want) are not counted here."""
    filled = {}
    for keys in assignment.values():
        for k in keys:
            filled[k] = filled.get(k, 0) + 1
    return sum(max(0, filled.get(s.key, 0) - s.want) for s in P.slot_list)


def wanted_open(P: Problem, assignment):
    """For each goal to fill optional places when possible: those places left empty."""
    filled = {}
    for keys in assignment.values():
        for k in keys:
            filled[k] = filled.get(k, 0) + 1
    out = {st: 0 for st in P.want_stages}
    for s in P.slot_list:
        if s.want_stage:
            out[s.want_stage] += min(s.want - s.need, max(0, s.want - max(filled.get(s.key, 0), s.need)))
    return out


def personal_detail(P: Problem, r: Resident, shifts, q):
    """Where a schedule breaks one personal rule, for showing examples: [(day, what)], days of this block."""
    k, out = q["kind"], []
    lab = lambda d: P.label(d) if d >= 0 else "the previous interval"            # noqa: E731
    if k == "count":
        f, unit, op = q.get("match") or {}, q.get("unit", "shifts"), q.get("op", "max")
        groups = P.count_groups(q)
        if unit in ("shifts", "hours"):
            hours = unit == "hours"
            cap = q["n"]
            for g in groups:
                gs = set(g)
                got = sum((s.dur / 60 if hours else 1) for s in shifts if s.day in gs and P.matches(f, s))
                if (op == "max" and got > cap) or (op == "min" and got < cap):
                    first, last = max(min(g), 0), min(max(g), P.n_days - 1)
                    span = lab(first) if first == last else f"{lab(first)} to {lab(last)}"
                    hit = [f"{s.name} {lab(s.day)}" for s in sorted(shifts, key=lambda s: s.start) if s.day in gs and P.matches(f, s)]
                    what = f"{got:g} {'hour' if hours else 'shift'}{'' if got == 1 else 's'}"
                    if op == "max":
                        out.append((first, f"{what} ({', '.join(hit[:6])}{', …' if len(hit) > 6 else ''}); at most {cap:g}"
                                           + ("" if q.get("per", "window") == "window" else f" {span}")))
                    else:
                        out.append((first, f"only {what} {span}; at least {cap:g}"))
        else:
            over, short = _count(P, shifts, q)
            if over or short:
                on = [g for g in groups if any(s.day in set(g) and P.matches(f, s) for s in shifts)]
                out.append((max(min(on[0]), 0) if on else 0, f"{len(on)} of {len(groups)} {q.get('per')}s with one ({'over' if over else 'short'} by {over or short:g})"))
        return out
    if k == "min_nights_in_a_row":
        nights = sorted({s.day for s in shifts if s.cat in P.night_cats})
        runs, cur = [], []
        for d in nights:
            if cur and d != cur[-1] + 1:
                runs.append(cur); cur = []
            cur.append(d)
        if cur:
            runs.append(cur)
        over, short = _min_nights(P, r, shifts, q)
        bad = [x for x in runs if len(x) < q["n"] and x[-1] >= 0 and x[0] < P.n_days]
        if over or short:
            out.append((0, f"run(s) of nights shorter than {q['n']}: " + ", ".join(
                f"{len(x)} night{'s' if len(x) > 1 else ''} from {P.label(x[0])}" for x in bad[:4])))
        return out
    if k == "share":
        off, m, tot = _share(P, shifts, q)
        if off:
            out.append((0, f"{m} of {tot} shifts match ({round(100 * m / tot) if tot else 0}%); "
                           f"{'at least' if q['op'] == 'min' else 'at most'} {q['pct']}%"))
        return out
    if k == "class_share":
        off, m, tot = _class_share(P, r, shifts, q)
        if off:
            band = " – ".join(x for x in (f"{q['lo']:.1f}%" if q["lo"] is not None else "", f"{q['hi']:.1f}%" if q["hi"] is not None else "") if x)
            out.append((0, f"{m} of {tot} shifts over the residency so far ({100 * m / tot if tot else 0:.1f}%); class range {band}"))
        return out
    if k == "calendar_weekend_off":
        free = _free_days(P, r, shifts)
        wk = P.calendar_weekends(q)
        got = sum(1 for g in wk if all(e in free for e in g))
        if got < min(q["n"], len(wk)):
            out.append((wk[0][0] if wk else 0, f"{got} whole weekend{'' if got == 1 else 's'} off (Saturday and Sunday, midnight to midnight); at least {min(q['n'], len(wk))}"))
        return out
    if k == "calendar_day_off":
        free = _free_days(P, r, shifts)
        for g in P.calendar_days_off(q):
            got = sum(1 for e in g if e in free)
            if got < q["n"]:
                first, last = max(g[0], 0), min(g[-1], P.n_days - 1)
                out.append((first, f"{got} full calendar day{'' if got == 1 else 's'} off from {lab(g[0])} to {lab(last)}; at least {q['n']}"))
        return out
    if k == "sequence":
        fm, then = q.get("first") or {}, q.get("then") or {}
        sign = 1 if q.get("direction", "after") == "after" else -1
        within, win = int(q.get("within", 1)), (lambda d: in_window(q, d))
        cur = [s for s in shifts if not s.hist]
        if fm.get("event"):
            for e in sorted(P.event_days(r, fm["event"])):
                for j in range(1, within + 1):
                    for b in cur:
                        if b.day == e + sign * j and win(b.day) and P.matches(then, b):
                            out.append((b.day, f"{b.name} {lab(b.day)}, {j} day(s) {'after' if sign > 0 else 'before'} {fm['event'].replace('_', ' ')} on {lab(e)}"))
        else:
            for a in shifts:
                if not P.matches(fm["match"], a):
                    continue
                for j in range(1, within + 1):
                    for b in shifts:
                        if b.day == a.day + sign * j and not (a.hist and b.hist) and win(max(a.day, b.day)) and P.matches(then, b):
                            out.append((max(a.day, b.day), f"{b.name} {lab(b.day)}, {j} day(s) {'after' if sign > 0 else 'before'} {a.name} {lab(a.day)}"))
        return out
    over, short = personal_over_short(P, r, shifts, q)
    return [(0, f"{'over' if over else 'short'} by {over or short:g}")] if over or short else []
