"""Problem definition for one scheduling block.

NOTHING about the program is decided here. Shift start times, shift lengths,
headcounts, academic time, chief time, category names and every rule limit are
read from an admin-supplied configuration (a plain dict / JSON file).

Internally all times are whole minutes from 00:00 on day 0 of the block;
negative values are the tail of the previous block ("history").
"""
from __future__ import annotations
import json
from dataclasses import dataclass, field, replace
from math import gcd
from datetime import date, timedelta

DAY = 1440


def to_min(v) -> int:
    """'07:30' -> 450 ; 7.5 -> 450 (hours)."""
    if isinstance(v, str):
        h, m = v.split(":")
        return int(h) * 60 + int(m)
    return int(round(float(v) * 60))


def clock(m: int) -> str:
    return f"{(m % DAY) // 60:02d}:{m % 60:02d}"


@dataclass
class Shift:
    """One staffed shift type on one date (needs `need` residents), or one
    already-worked shift from the previous block (hist=True)."""
    key: tuple
    name: str
    day: int
    start: int
    end: int
    cat: str
    site: str = ""
    pod: str = ""
    min_pgy: int = 1
    need: int = 1            # people it must have (the minimum headcount); unfilled = an open shift
    hist: bool = False
    ref: str = ""            # id of the shift template this came from (for per-person eligibility)
    cap: int = 0             # most people it may have (the maximum headcount); places above `need` are optional
    ext: bool = False        # worked in another group (hist=True too): fixed, counts only toward the safety limits
    want: int = 0            # places to fill when possible (13 Dec 2026): need <= want <= cap; the places between need
    want_stage: str = ""     # and want are a goal of their own (this stage), not "extra places used"
    # 14 Dec 2026: a shift that does not count toward anyone's shift total (an exam, say). It is still time the person is
    # busy: rest, days in a row, hours in 7 days and the 24h off all see it. A later shift the same day is allowed when
    # the rest after it is long enough. Its places above the minimum are never "extra places used".
    counts: bool = True
    # 16 Dec 2026: a shift of the next interval's published schedule (hist=True too): fixed, after the block. The safety
    # limits and the personal rules that look across days see it, as they see the previous interval's last week.
    fol: bool = False
    any_site: bool = False   # open to residents at any institution (it still belongs to its own site for display)

    def __post_init__(self):
        self.cap = max(self.cap, self.need)
        self.want = min(self.cap, max(self.want, self.need))

    @property
    def dur(self) -> int:
        return self.end - self.start

    @property
    def cal(self) -> int:
        """Calendar day the shift actually starts on. `day` is the day it BELONGS to:
        a night that starts just after midnight belongs to the previous day, so a run
        of nights is one shift per day even when two of them start on the same date."""
        return self.start // DAY


@dataclass
class Resident:
    id: str
    name: str
    pgy: int
    shifts_min: int
    shifts_max: int
    chief_days: bool = False
    # a contract in hours instead of shifts (14 Dec 2026): minutes worked in the block between these two (None: shifts).
    # shifts_min/shifts_max then only bound the count loosely (from the longest and shortest shifts), for the heuristics
    minutes_min: int | None = None
    minutes_max: int | None = None
    vacation: set = field(default_factory=set)
    mandatory_off: set = field(default_factory=set)
    requests_off: dict = field(default_factory=dict)   # day -> weight (soft)
    sites: tuple | None = None                          # None = any site
    unavailable: list = field(default_factory=list)     # hard "cannot work" rules, see Problem._unavailable
    only_refs: frozenset | None = None                  # if set, the only shift templates this person may work
    site_share: dict = field(default_factory=dict)     # site -> target % of this person's shifts (soft, see "site split")
    max_consecutive_days: int | None = None             # personal limit on days worked in a row (else the program's)
    limits: dict = field(default_factory=dict)          # personal values of program Rules fields (see Problem.R)
    goals: dict = field(default_factory=dict)           # built-in goal -> "off" | "soft" | "hard" for this person (missing = soft)
    prules: list = field(default_factory=list)          # personal rules, hard or soft (see PERSONAL_KINDS)
    forbid: list = field(default_factory=list)          # [{day, ref?}] shifts this person must not get (a fix asked for)
    require: list = field(default_factory=list)         # [{day, ref}] shifts this person must get (a fix asked for)
    # 16 Dec 2026: the rules of the role this person has in the interval before ("before") or after ("after"), when it is
    # not their role now: {"limits": {...}, "rules": [...]}. They hold, besides this role's own, on the windows that
    # take in shifts actually worked on that side of the boundary (see EDGE_KINDS, Problem.R_side).
    edge: dict = field(default_factory=dict)


@dataclass
class Academic:
    name: str
    day: int
    start: int
    end: int
    block_from: int      # no shift may overlap [block_from, block_to)
    block_to: int
    pgy: tuple | None    # which PGY levels attend (None = everyone)
    policy: str = "blocked"   # what happens to a shift that overlaps: "blocked" or "excused"
    excused: frozenset = frozenset()   # resident ids who do not attend although their level does
    also: frozenset = frozenset()      # resident ids who attend although their level does not


@dataclass
class Rules:
    max_week_minutes: int = 3600            # clinical minutes in any rolling 7 days
    rest_ratio: float = 1.0                 # rest after a shift >= ratio x its length
    min_rest_minutes: int = 0               # ... and never less than this
    max_nights: int = 8
    max_night_runs: int = 2
    min_gap_between_night_runs: int = 7     # soft
    max_night_fraction_pct: int = 45        # soft
    soft_max_nights_in_run: int = 6         # soft
    balance_tolerance_shifts: float = 1.0   # day/evening/night counts within this of fair share are "balanced"
    pod_tolerance_shifts: int = 1           # |pod A - pod B| up to this is "balanced"
    site_share_tolerance_shifts: int = 1    # within this many shifts of a person's target split between sites is "met"
    max_consecutive_days: int | None = 6    # hard: days worked in a row (a shift counts on the day it belongs to); None/0 = no limit
    academic_work: tuple = ()               # academic sessions (by name) that count as a day worked for the limit above,
                                            # for whoever attends, unless they worked a night shift the day before
    history_days: int = 7


class Problem:
    def __init__(self, cfg: dict):
        self.cfg = cfg
        self.name = cfg.get("name", "block")
        self.start_date = date.fromisoformat(cfg["start_date"])
        self.n_days = int(cfg["n_days"])
        rc = dict(cfg.get("rules", {}))
        if "max_week_hours" in rc:
            rc["max_week_minutes"] = to_min(rc.pop("max_week_hours"))
        if "min_rest_hours" in rc:
            rc["min_rest_minutes"] = to_min(rc.pop("min_rest_hours"))
        if "academic_work" in rc:
            rc["academic_work"] = tuple(str(x) for x in rc["academic_work"] or ())
        self.rules = Rules(**rc)
        H = self.rules.history_days

        self.cat_order = {c: i for i, c in enumerate(cfg["category_order"])}
        self.night_cats = set(cfg.get("night_categories", []))
        self.balance_group = cfg.get("balance_groups") or {c: c for c in self.cat_order}
        self.pod_pairs = [tuple(p) for p in cfg.get("pod_pairs", [])]

        self.residents = [Resident(
            id=r["id"], name=r.get("name", r["id"]), pgy=int(r["pgy"]),
            shifts_min=int(r.get("shifts_min", 0)), shifts_max=int(r.get("shifts_max", 10 ** 6 if r.get("hours_max") is not None else 0)),
            minutes_min=None if r.get("hours_max") is None else int(round(60 * float(r.get("hours_min") or 0))),
            minutes_max=None if r.get("hours_max") is None else int(round(60 * float(r["hours_max"]))),
            chief_days=bool(r.get("chief_days", False)),
            vacation=set(r.get("vacation", [])), mandatory_off=set(r.get("mandatory_off", [])),
            requests_off={int(k): int(v) for k, v in r.get("requests_off", {}).items()},
            sites=tuple(r["sites"]) if r.get("sites") else None,
            only_refs=frozenset(r["only_shifts"]) if r.get("only_shifts") is not None else None,
            site_share={k: int(v) for k, v in (r.get("site_share") or {}).items()},
            max_consecutive_days=int(r["max_consecutive_days"]) if r.get("max_consecutive_days") else None,
            unavailable=[dict(u, start_min=to_min(u["start"]) if u.get("start") is not None else None,
                              dur_min=to_min(u.get("hours", 24))) for u in r.get("unavailable", [])],
            limits=_limits(r.get("limits") or {}), goals=dict(r.get("goals") or {}),
            prules=[_prule(q) for q in r.get("rules", [])],
            forbid=list(r.get("forbid", [])), require=list(r.get("require", [])),
            edge={side: {"limits": _limits(e.get("limits") or {}), "rules": [_prule(q) for q in e.get("rules", [])]}
                  for side, e in (r.get("edge") or {}).items()})
            for r in cfg["residents"]]
        self.by_id = {r.id: r for r in self.residents}
        self._R = {}
        for r in self.residents:
            for g, mode in r.goals.items():
                assert g in GOAL_KINDS and mode in ("off", "soft", "hard"), f"{r.id}: unknown goal setting {g}={mode}"
            for q in r.prules:
                assert q["kind"] in PERSONAL_KINDS, f"{r.id}: unknown personal rule {q['kind']}"
            for side, e in r.edge.items():
                assert side in ("before", "after"), f"{r.id}: edge side {side}"
                for q in e["rules"]:
                    assert q["kind"] in EDGE_KINDS, f"{r.id}: rule {q['kind']} does not reach across intervals"
                    assert not (q["kind"] == "sequence" and (q.get("first") or {}).get("event")), f"{r.id}: an event rule does not reach across"
        # goals in strict priority order: the fixed head, then the admin's order (built-in goals and the stages of
        # personal soft rules); anything not placed keeps its default position at the end
        order = [g for g in cfg.get("goal_order", []) if g not in HEAD_STAGES]
        # rules about two people at once: A apart from B (never on shift at the same time), or A together with B
        # (whenever A works, B is on a shift that overlaps it)
        self.pairs = []
        for q in cfg.get("pairs", []):
            q = dict(q)
            assert q["a"] in self.by_id and q["b"] in self.by_id and q["a"] != q["b"], f"pair rule: unknown people {q}"
            q.setdefault("hard", True); q.setdefault("weight", 1); q.setdefault("stage", "personal rules")
            q.setdefault("label", f"{'with' if q.get('together') else 'apart from'} {self.by_id[q['b']].name}")
            q["together"] = bool(q.get("together"))
            self.pairs.append(q)
        # goals to fill optional places on chosen shifts when possible: they live on the coverage rows, like open shifts
        self.want_stages = sorted({str(w["stage"]) for w in cfg.get("wanted_places", [])})
        extra = sorted(({q["stage"] for r in self.residents for q in r.prules + self.edge_rules(r) if not q["hard"]}
                        | {q["stage"] for q in self.pairs if not q["hard"]} | set(self.want_stages)) - set(order) - set(STAGES) - {CLASS_STAGE})
        band = [CLASS_STAGE] if any(q.get("band") for r in self.residents for q in r.prules) else []
        order = [g for g in order if g != CLASS_STAGE]
        self.stages = list(HEAD_STAGES) + band + order + [g for g in STAGES if g not in HEAD_STAGES and g not in order] + extra
        assert len(set(self.stages)) == len(self.stages), "goal_order repeats a goal"
        self.cover_stages = tuple(COVER_STAGES) + tuple(self.want_stages)
        self.block_stages = [g for g in self.stages if g not in self.cover_stages]
        # one unit for every person's night share (a percentage of minutes): gcd of 100 and every limit in use
        g = gcd(100, self.rules.max_night_fraction_pct)
        for r in self.residents:
            g = gcd(g, self.R(r).max_night_fraction_pct)
        self.night_g = g
        self._share = None
        for r in self.residents:
            assert self.max_run(r) is None or self.max_run(r) >= 1, f"{r.id}: max_consecutive_days must be at least 1"

        # ---- shift templates expanded onto dates --------------------------------
        self.templates = cfg["shift_templates"]
        self.slots = {}
        wanted = {str(w["ref"]): str(w["stage"]) for w in cfg.get("wanted_places", [])}   # shift ref -> goal stage
        for k, t in enumerate(self.templates):
            st, dur = to_min(t["start"]), to_min(t["hours"])
            assert t["category"] in self.cat_order, f"unknown category {t['category']}"
            # A night that starts after midnight counts as the previous day's night
            # (admin can set this explicitly per template).
            prev = bool(t.get("counts_as_previous_day", t["category"] in self.night_cats and st < 720))
            for d in range(self.n_days):
                if "only_days" in t:
                    if d not in t["only_days"]:
                        continue
                elif self.weekday(d) not in t.get("weekdays", range(7)) or d in t.get("except_days", ()):
                    continue
                need = max(0, int(t.get("headcount", 1)))
                cap = max(need, int(t.get("max_headcount") or need))      # optional places above the minimum
                if cap <= 0:
                    continue
                base = (d + prev) * DAY + st
                counts = t.get("counts", True) is not False
                self.slots[(d, k)] = Shift((d, k), t["name"], d, base, base + dur,
                                           t["category"], t.get("site", ""), t.get("pod", ""),
                                           int(t.get("min_pgy", 1)), need,
                                           ref=str(t.get("ref", t["name"])), cap=cap,
                                           counts=counts, any_site=bool(t.get("any_site")))
                ws = wanted.get(str(t.get("ref", t["name"])))
                if not counts:                    # every place up to the maximum may be used at no cost
                    self.slots[(d, k)].want = cap
                elif ws and cap > need:
                    self.slots[(d, k)].want, self.slots[(d, k)].want_stage = cap, ws
        self.slot_list = sorted(self.slots.values(), key=lambda s: (s.day, s.start, s.key))
        # a hard minimum on a named shift that does not count (everyone sits the exam): its shortfall goes first, above
        # open shifts, so nobody is taken out of it to cover a clinical shift (14 Dec 2026). Only when such a rule exists.
        if any(self.required_rule(q) for r in self.residents for q in r.prules):
            self.stages.insert(0, REQUIRED_STAGE)
            self.block_stages = [g for g in self.stages if g not in self.cover_stages]
        # hours contracts: loose shift counts for the heuristics (the exact limit is in minutes)
        counted = [s for s in self.slot_list if s.counts]
        if counted:
            lo_len, hi_len = min(s.dur for s in counted), max(s.dur for s in counted)
            for r in self.residents:
                if r.minutes_max is not None:
                    r.shifts_max = min(r.shifts_max, r.minutes_max // lo_len)      # a hard shift cap, if any, still holds
                    r.shifts_min = -(-(r.minutes_min or 0) // hi_len)

        # ---- academic (protected educational) time ------------------------------
        # Admin setting, per session (or one program-wide default): if a shift overlaps the
        # session, is the resident "blocked" from that shift, or "excused" from the session?
        self.academic = []
        default = cfg.get("academic_if_shift_overlaps", "blocked")
        for a in cfg.get("academic_time", []):
            s = a["day"] * DAY + to_min(a["start"])
            e = s + to_min(a["hours"])
            policy = a.get("if_shift_overlaps", default)
            assert policy in ("blocked", "excused"), f"academic_time.if_shift_overlaps: unknown value {policy!r}"
            self.academic.append(Academic(a.get("name", "Academic time"), a["day"], s, e,
                                          s - to_min(a.get("protect_before_hours", 0)),
                                          e + to_min(a.get("protect_after_hours", 0)),
                                          tuple(a["pgy"]) if a.get("pgy") else None, policy,
                                          frozenset(a.get("excused", ())), frozenset(a.get("also_attend", ()))))

        # ---- chief time: weekly windows chiefs cannot be scheduled in -----------
        self.chief_windows = []
        for c in cfg.get("chief_time", []):
            for d in range(-H - 1, self.n_days + 1):
                if self.weekday(d) == c["weekday"]:
                    s = d * DAY + to_min(c["start"])
                    self.chief_windows.append((s, s + to_min(c["hours"])))

        # ---- history: shifts already worked at the end of the previous block ----
        self.hist = {r.id: [] for r in self.residents}
        for i, h in enumerate(cfg.get("history", [])):
            s = h["day"] * DAY + to_min(h["start"])
            prev = bool(h.get("counts_as_previous_day", h["category"] in self.night_cats and to_min(h["start"]) < 720))
            self.hist[h["resident"]].append(
                Shift(("H", h["resident"], i), h.get("name", "prior block"), h["day"] - prev, s,
                      s + to_min(h["hours"]), h["category"], hist=True))

        # ---- external: shifts the same people work in other groups of the system (12 Dec 2026) ----
        # Already published there, so fixed. They count toward one shift a day, rest between shifts, days in a row,
        # hours in 7 days and a day off in 7 (the limits that protect the person), never toward this group's own
        # contract counts, goals or patterns. Kept apart from history: P.ext, not P.hist.
        self.ext = {r.id: [] for r in self.residents}
        for i, e in enumerate(cfg.get("external", [])):
            if e["resident"] not in self.ext:
                continue
            s = e["day"] * DAY + to_min(e["start"])
            prev = bool(e.get("counts_as_previous_day", False))
            self.ext[e["resident"]].append(
                Shift(("X", e["resident"], i), e.get("name", "shift in another group"), e["day"] - prev, s,
                      s + to_min(e["hours"]), "_external", site=e.get("group", "another group"), hist=True, ext=True))
        for v in self.ext.values():
            v.sort(key=lambda x: x.start)

        # ---- following: the next interval's published shifts, in the days after this block (16 Dec 2026) ----
        # Fixed, like the previous interval's last week, and kept with it in P.hist (fol=True). Days in a row, rest,
        # hours in 7 days, the 24h off, and the personal rules that look across days see them; nothing else does.
        self.after_days = {r.id: 0 for r in self.residents}
        for i, f in enumerate(cfg.get("following", [])):
            if f["resident"] not in self.hist:
                continue
            s = f["day"] * DAY + to_min(f["start"])
            prev = bool(f.get("counts_as_previous_day", f["category"] in self.night_cats and to_min(f["start"]) < 720))
            day = f["day"] - prev
            assert day >= self.n_days, f"following shift before the block ends: {f}"
            self.hist[f["resident"]].append(
                Shift(("F", f["resident"], i), f.get("name", "next interval"), day, s, s + to_min(f["hours"]), f["category"],
                      hist=True, fol=True, counts=bool(f.get("counts", True))))
            self.after_days[f["resident"]] = H                       # windows run up to a week past the block's end
        for v in self.hist.values():
            v.sort(key=lambda x: x.start)

    # ---- helpers ---------------------------------------------------------------
    @classmethod
    def load(cls, path):
        return cls(json.load(open(path)))

    def weekday(self, d: int) -> int:
        return (self.start_date + timedelta(days=d)).weekday()

    def date(self, d: int):
        return self.start_date + timedelta(days=d)

    def label(self, d: int) -> str:
        return self.date(d).strftime("%a %m/%d")

    def R(self, r) -> "Rules":
        """The rules as they apply to this person: the program's, with their personal values on top."""
        if r.id not in self._R:
            self._R[r.id] = replace(self.rules, **r.limits) if r.limits else self.rules
        return self._R[r.id]

    def goal_mode(self, r, goal) -> str:
        return r.goals.get(goal, "soft")

    def share(self):
        if self._share is None:
            self._share = self.balance_share()
        return self._share

    def class_sides(self, r, q):
        """(lo side used, hi side used) for a class_share rule: a side the block cannot move toward is left out."""
        key = ("class", r.id, id(q))
        if key not in self._R:
            cur = [s for s in self.slot_list if s.counts and in_window(q, s.day) and self.static_block_reason(r, s) is None]
            f = q.get("match") or {}
            hit = any(self.matches(f, s) for s in cur)
            miss = any(not self.matches(f, s) for s in cur)
            self._R[key] = (q["lo"] is not None and hit, q["hi"] is not None and miss)
        return self._R[key]

    def max_run(self, r):
        """Most days in a row this person may work (None = no limit)."""
        return r.max_consecutive_days or self.R(r).max_consecutive_days or None

    # ---- the role of the interval before / after (16 Dec 2026) ----
    def R_side(self, r, side):
        """The limits of the role this person has on that side of the block (None when it is their role now)."""
        e = r.edge.get(side)
        if e is None:
            return None
        key = (r.id, side)
        if key not in self._R:
            self._R[key] = replace(self.rules, **e["limits"]) if e["limits"] else self.rules
        return self._R[key]

    def edge_rules(self, r):
        """The adjacent roles' personal rules, each marked with its side ("_side")."""
        return [dict(q, _side=side) for side, e in sorted(r.edge.items()) for q in e["rules"]]

    def max_run_side(self, r, side):
        """Days in a row on windows reaching into that side, when its role allows fewer than this one (else None)."""
        Rs = self.R_side(r, side)
        if Rs is None or not Rs.max_consecutive_days:
            return None
        L = self.max_run(r)
        return Rs.max_consecutive_days if not L or Rs.max_consecutive_days < L else None

    def week_cap(self, r, before: bool, after: bool) -> int:
        """Clinical minutes allowed in a 7-day window: this role's, or less where the window takes in shifts worked
        under another role before or after the block."""
        cap = self.R(r).max_week_minutes
        for side, on in (("before", before), ("after", after)):
            Rs = self.R_side(r, side) if on else None
            if Rs is not None:
                cap = min(cap, Rs.max_week_minutes)
        return cap

    @staticmethod
    def side_of(s) -> str | None:
        """Which side of the block a fixed shift lies on: "before" (the previous interval), "after" (the next one)."""
        if not s.hist or s.ext:
            return None
        return "after" if s.fol else "before"

    def academic_work_days(self, r) -> dict:
        """Days (this block and the week before) on which an academic session this person attends counts as a day
        worked for days-in-a-row, by session name. Whether a night the day before cancels it is for the caller."""
        names = {x.casefold() for x in self.R(r).academic_work}
        if not names:
            return {}
        return {a.day: a.name for a in self.academic if a.name.casefold() in names and self.attends(r, a)}

    def is_night(self, s: Shift) -> bool:
        return s.cat in self.night_cats

    def same_day_ok(self, a: Shift, b: Shift, r=None) -> bool:
        """Two shifts belonging to one day (one of them not counted toward the total, say an exam, then a night):
        allowed only when one ends, with its full rest after it, before the other starts."""
        return b.start >= a.end + self.rest_need(a, b, r) or a.start >= b.end + self.rest_need(b, a, r)

    def rest_need(self, a: Shift, b: Shift, r=None) -> int:
        """Rest needed after a before b. Between two shifts that count: the full rule (at least the shift's length,
        and never less than the minimum rest). With a shift that does not count (an exam) on either side, only the
        rest as long as the shift: the minimum-rest floor is for clinical turnarounds (14 Dec 2026)."""
        need = self._rest(a, b, self.R(r) if r is not None else self.rules)
        if r is not None:                       # across the boundary: the other interval's role's rest too, if longer
            for side in {self.side_of(a), self.side_of(b)} - {None}:
                Rs = self.R_side(r, side)
                if Rs is not None:
                    need = max(need, self._rest(a, b, Rs))
        return need

    @staticmethod
    def _rest(a, b, R) -> int:
        if a.counts and b.counts:
            return max(int(-(-a.dur * R.rest_ratio // 1)), R.min_rest_minutes)
        return int(-(-a.dur * R.rest_ratio // 1))

    def rest_after(self, s: Shift, r=None) -> int:
        R = self.R(r) if r is not None else self.rules
        return max(int(-(-s.dur * R.rest_ratio // 1)), R.min_rest_minutes)

    def matches(self, f: dict, s: Shift) -> bool:
        """Does shift s pass filter f (see _match)? The day is the day the shift belongs to (a night that starts after
        midnight belongs to the evening before), so "Sunday nights" means nights that belong to a Sunday."""
        if not f:
            return True
        if f.get("categories") and s.cat not in f["categories"]:
            return False
        if f.get("sites") and (s.site not in f["sites"] or s.any_site):
            return False
        if f.get("at_sites") and s.site not in f["at_sites"]:        # where the shift is, open to everyone or not
            return False
        if f.get("refs") and s.ref not in f["refs"]:
            return False
        if f.get("nights") is not None and (s.cat in self.night_cats) != bool(f["nights"]):
            return False
        wd = self.weekday(s.day)
        if f.get("weekdays") is not None and wd not in f["weekdays"]:
            return False
        if f.get("weekend") is not None and (wd in WEEKEND_DAYS) != bool(f["weekend"]):
            return False
        if f.get("days") is not None and s.day not in f["days"]:
            return False
        if "_from" in f:
            t, a, b = (s.start - s.day * DAY) % DAY, f["_from"], f["_to"]
            if not (a <= t < b if a < b else (t >= a or t < b)):
                return False
        if f.get("min_hours") and s.dur < f["min_hours"] * 60:
            return False
        if f.get("max_hours") and s.dur > f["max_hours"] * 60:
            return False
        return True

    def count_groups(self, q: dict) -> list:
        """The groups of days a count rule is held to, in order. per window: one group, the rule's days in this
        interval; per rolling: every `days` consecutive days touching the rule's days (the previous interval's last
        week included); per week (Monday to Sunday), weekend (Saturday and Sunday) or day: the rule's days in this
        interval, grouped."""
        n, H, per = self.n_days, self.rules.history_days, q.get("per", "window")
        mine = [d for d in range(n) if in_window(q, d)]
        if per == "window":
            return [mine] if mine else []
        if per == "rolling":
            k = int(q["days"])
            out = []
            for w in range(max(-H, 1 - k), max(n - k, 1 - k) + 1):
                g = [e for e in range(w, w + k) if e >= -H]
                if any(0 <= e < n and in_window(q, e) for e in g):
                    out.append(g)
            return out
        groups = {}
        for d in mine:
            wd = self.weekday(d)
            if per == "week":
                groups.setdefault(d - wd, []).append(d)
            elif per == "weekend" and wd in WEEKEND_DAYS:
                groups.setdefault(d - (wd - 5), []).append(d)
            elif per == "day":
                groups[d] = [d]
        return [groups[k] for k in sorted(groups)]

    def event_days(self, r, event: str) -> set:
        """Days of this block (and the week before) on which this person has the event."""
        if event == "vacation":
            return set(r.vacation)
        if event == "time_off":
            return set(r.vacation) | set(r.mandatory_off)
        if event == "request_off":
            return set(r.requests_off)
        if event == "academic":
            return {a.day for a in self.academic if self.attends(r, a)}
        raise ValueError(event)

    @staticmethod
    def overlap(a: Shift, b: Shift) -> bool:
        return a.start < b.end and b.start < a.end

    def pair_breaches(self, q: dict, mine_a, mine_b) -> int:
        """How many times pair rule q is broken, given the shifts A and B work in this block (independent of the
        exact model: plain loops over clock times). Apart: each pair of their shifts that overlap. Together: each
        of A's shifts that no shift of B overlaps. Only A's shifts on the rule's days count."""
        mine_a = [s for s in mine_a if not s.hist and in_window(q, s.day)]
        mine_b = [s for s in mine_b if not s.hist]
        if q["together"]:
            return sum(1 for a in mine_a if not any(self.overlap(a, b) for b in mine_b))
        return sum(1 for a in mine_a for b in mine_b if self.overlap(a, b))

    def pinned_off(self, r, s: Shift) -> bool:
        return any(f["day"] == s.day and (not f.get("ref") or f["ref"] == s.ref) for f in r.forbid)

    def pinned_on(self, r, s: Shift) -> bool:
        return any(q["day"] == s.day and q["ref"] == s.ref for q in r.require)

    def academic_duty_days(self, r: Resident) -> set:
        """Calendar days (of the block, history included) touched by an academic session this person attends."""
        out = set()
        for a in self.academic:
            if self.attends(r, a):
                out.update(range(a.start // DAY, (a.end - 1) // DAY + 1))
        return out

    def calendar_weekends(self, q: dict) -> list:
        """The whole weekends of the block for a calendar_weekend_off rule: [saturday, sunday] day pairs, both inside the
        block and the rule's active dates."""
        return [[d, d + 1] for d in range(self.n_days - 1) if self.weekday(d) == 5 and in_window(q, d) and in_window(q, d + 1)]

    def calendar_days_off(self, q: dict) -> list:
        """The windows of a calendar_day_off rule: each `days` days in a row that lie inside the block (history
        included) and touch the block itself and the rule's active dates."""
        L, H, n = q["days"], self.rules.history_days, self.n_days
        return [list(range(w, w + L)) for w in range(-H, n - L + 1)
                if w + L - 1 >= 0 and any(in_window(q, e) for e in range(max(w, 0), w + L))]

    def attends(self, r: Resident, a: Academic) -> bool:
        if r.id in a.excused or a.day in r.vacation:
            return False
        return a.pgy is None or r.pgy in a.pgy or r.id in a.also

    def _unavailable(self, u: dict, s: Shift) -> bool:
        """Does hard rule u stop its resident working shift s? A rule can limit by date
        range, weekdays, a time-of-day window, shift categories and sites; whatever it
        leaves out matches everything."""
        if u.get("categories") and s.cat not in u["categories"]:
            return False
        if u.get("sites") and (s.site not in u["sites"] or s.any_site):     # a site rule never reaches an any-site shift
            return False
        lo, hi, wd = u.get("from_day"), u.get("to_day"), u.get("weekdays")
        if u.get("start_min") is None:
            # by="day" (17 Dec 2026): by the day the shift belongs to (a night that starts just after midnight belongs to
            # the evening before), for "no shift the day before a rotation starts"; else by the calendar day it starts on
            d = s.day if u.get("by") == "day" else s.cal
            return not ((lo is not None and d < lo) or (hi is not None and d > hi)
                        or (wd is not None and self.weekday(d) not in wd))
        for d in range(s.cal - 1, (s.end - 1) // DAY + 1):       # a window on any of these dates could overlap
            if (lo is not None and d < lo) or (hi is not None and d > hi) or (wd is not None and self.weekday(d) not in wd):
                continue
            w0 = d * DAY + u["start_min"]
            if s.start < w0 + u["dur_min"] and w0 < s.end:
                return True
        return False

    def required_rule(self, q: dict) -> bool:
        """A hard "at least n" count of shifts named by id, where those shifts do not count toward the total (an exam)."""
        f = q.get("match") or {}
        return (q["kind"] == "count" and q["hard"] and q.get("op", "max") == "min" and q.get("unit", "shifts") == "shifts"
                and bool(f.get("refs")) and any(not t.counts and t.ref in f["refs"] for t in getattr(self, "slot_list", ())))

    def count_matches(self, f: dict, s: Shift) -> bool:
        """For counting rules: a shift that does not count toward the total is counted only when the rule names it."""
        return self.matches(f, s) and (s.counts or s.ref in (f.get("refs") or ()))

    def static_block_reason(self, r: Resident, s: Shift):
        """Why r can never take s, whatever the rest of the schedule looks like."""
        if r.pgy < s.min_pgy:
            return f"needs PGY-{s.min_pgy}+"
        if r.sites is not None and s.site not in r.sites and not s.any_site:
            return "not assigned to site"
        if r.only_refs is not None and s.ref not in r.only_refs:
            return "not eligible for this shift"
        if s.cal in r.vacation:
            return "vacation"
        if s.cal in r.mandatory_off:
            return "mandatory request off"
        if self.pinned_off(r, s):
            f = next(f for f in r.forbid if f["day"] == s.day and (not f.get("ref") or f["ref"] == s.ref))
            return f.get("label") or "asked to keep off this shift"
        if r.chief_days and any(s.start < b and a < s.end for a, b in self.chief_windows):
            return "chief time"
        for u in r.unavailable:
            if self._unavailable(u, s):
                return u.get("label") or "unavailable (rule)"
        if any(a.policy == "blocked" and self.attends(r, a) and s.start < a.block_to and a.block_from < s.end
               for a in self.academic):
            return "academic time"
        for e in self.ext.get(r.id, ()):            # their shifts in another group: that day, and the rest around them
            if e.day == s.day or (s.start < e.end and e.start < s.end):
                return f"works {e.name} in {e.site}"
            if s.end <= e.start < s.end + self.rest_need(s, e, r):
                return f"needs rest before {e.name} in {e.site}"
            if e.end <= s.start < e.end + self.rest_need(e, s, r):
                return f"needs rest after {e.name} in {e.site}"
        return None

    def balance_share(self):
        """Fair share (x10) of each balance group per resident, proportional to contract size."""
        tot = sum(r.shifts_max for r in self.residents)
        n = {}
        for s in self.slot_list:
            if not s.counts:
                continue
            g = self.balance_group[s.cat]
            n[g] = n.get(g, 0) + s.need
        return {(r.id, g): int(round(10 * n[g] * r.shifts_max / tot)) for r in self.residents for g in n}


# Optimisation goals in strict priority order. The first two are the "never come
# back empty" slacks; the rest are the soft goals from the spec.
STAGES = ["open shifts", "contract shortfall", "extra places used", "site split", "backward rotations", "day/evening/night balance",
          "night runs too close", "nights into vacation", "night share over limit", "pod balance",
          "isolated days off", "extra / over-long night runs", "requests off missed"]
# goals that live on the coverage rows rather than on one resident: places left open below a shift's minimum
# headcount, and optional places used above it (kept to what the goals above need: reaching contract minimums)
COVER_STAGES = ("open shifts", "extra places used")
HEAD_STAGES = ("open shifts", "contract shortfall", "extra places used")
REQUIRED_STAGE = "required shifts missed"      # see Problem.required_rule
# (23 Dec 2026) a person's cumulative share of a shift type or an institution outside their class's mean +- 1 SD (the
# class_share rules made hard): right after the head goals, so it holds whenever the schedule can be filled and the
# contract minimums met, and otherwise moves the person as far toward the range as the block allows. Never a row: a person
# already far outside cannot always get back in one block, and that must not make the whole schedule impossible.
CLASS_STAGE = "outside class range"
# built-in goals that can be switched off, kept soft or made hard for one person
GOAL_KINDS = ("backward rotations", "day/evening/night balance", "night runs too close", "nights into vacation",
              "night share over limit", "isolated days off", "extra / over-long night runs")
# personal rules: each is hard (a constraint) or soft (a goal in its own stage, counted `weight` times per breach),
# and may apply only between from_day and to_day (days of the block; missing = no limit)
PERSONAL_KINDS = {
    "max_week_hours": "hours",          # clinical hours in the 7 days from each midnight (soft only: hard -> limits)
    "min_rest_hours": "hours",          # hours off between two shifts (soft only: hard -> limits)
    "max_days_in_a_row": "n",           # days worked in a row (soft only: hard -> max_consecutive_days)
    "max_shifts": "n",                  # shifts in the window
    "max_nights": "n",                  # night shifts in the window
    "max_night_runs": "n",              # separate runs of nights starting in the window
    "max_shifts_per_week": "n",         # shifts in any 7 days in a row
    "no_night_then_day": None,          # a night, then a shift that is not a night the next day
    "max_nights_in_a_row": "n",         # nights on consecutive days
    "min_nights_in_a_row": "n",         # (19 Dec 2026) every run of nights at least n long. open_end: a run reaching the
                                        # block's last day may stop there (the next interval's role can carry it on).
                                        # A run the previous interval carried to its last day is finished here.
    "weekends": None,                   # min / max weekends worked (a weekend = a Saturday or Sunday shift)
    "unavailable": None,                # soft "cannot work": the same matching as Resident.unavailable
    "count": None,                      # at most / at least n matching shifts (or hours, or periods), see Problem.count_groups
    "sequence": None,                   # after (or before) a matching shift or an event, no matching shift within k days
    "calendar_day_off": None,           # at least n whole calendar days (midnight to midnight) with no shift time and no
                                        # academic session they attend, in every `days` days in a row
    "share": None,                      # at least (op min) / at most (op max) pct% of this person's shifts that count, in the
                                        # window, match `match` (17 Dec 2026)
    "class_share": None,                # (23 Dec 2026) this person's share of shifts that match, counted over their residency
                                        # so far (prior_match of prior_total shifts, before the block) plus this block, kept at
                                        # or above lo% and at or below hi% (either may be missing). Breach: shifts' worth. A
                                        # side this block cannot move toward (no eligible shift that matches, for lo; none
                                        # that does not, for hi) is left out. Hard: its own goal, CLASS_STAGE (see above).
    "calendar_weekend_off": None,       # at least n whole weekends (Saturday and Sunday both whole calendar days off, as
                                        # above) in the block; weekends cut by the block's start or end do not count
}
# Personal rules of an adjacent interval's role that reach across the boundary (16 Dec 2026): they look at days in a row,
# pairs of shifts or 7-day windows, so a window can take in shifts on both sides. Each holds only on the windows (or
# pairs) that take in a shift actually worked on its side. Rules about a whole interval (counts, weekends, nights in the
# interval, ...) belong to that interval and are not carried over.
EDGE_KINDS = ("max_days_in_a_row", "max_nights_in_a_row", "no_night_then_day", "sequence", "min_rest_hours", "max_week_hours")
EVENTS = ("vacation", "academic", "time_off", "request_off")
WEEKEND_DAYS = (5, 6)


def _limits(d: dict) -> dict:
    out = dict(d)
    if "max_week_hours" in out:
        out["max_week_minutes"] = to_min(out.pop("max_week_hours"))
    if "min_rest_hours" in out:
        out["min_rest_minutes"] = to_min(out.pop("min_rest_hours"))
    return out


def _prule(q: dict) -> dict:
    q = dict(q)
    q.setdefault("hard", False)
    q.setdefault("weight", 1)
    q.setdefault("label", q["kind"])
    q.setdefault("stage", "personal rules")
    if q["kind"] == "unavailable":
        q["start_min"] = to_min(q["start"]) if q.get("start") is not None else None
        q["dur_min"] = to_min(q.get("hours", 24))
    for key in ("match", "then"):
        if key in q:
            q[key] = _match(q[key])
    if q["kind"] == "sequence":
        f = q.get("first") or {}
        assert (f.get("event") in EVENTS) != bool(f.get("match") is not None), "sequence.first: an event or a match"
        if f.get("match") is not None:
            q["first"] = dict(f, match=_match(f["match"]))
        assert q.get("direction", "after") in ("after", "before") and int(q.get("within", 1)) >= 1
    if q["kind"] == "count":
        assert q.get("op", "max") in ("max", "min") and q.get("per", "window") in ("window", "rolling", "week", "weekend", "day")
        assert q.get("unit", "shifts") in ("shifts", "hours", "periods_on", "periods_off")
        assert not (q.get("unit", "shifts").startswith("periods") and q.get("per", "window") in ("window", "rolling")), \
            "count: periods are counted per week, weekend or day"
        assert q.get("per") != "rolling" or int(q.get("days", 0)) >= 1, "count: a rolling span needs days"
    if q["kind"] == "share":
        q["pct"], q["op"] = int(q["pct"]), q.get("op", "min")
        assert 0 <= q["pct"] <= 100 and q["op"] in ("min", "max"), "share: pct 0-100, op min or max"
    if q["kind"] == "class_share":
        q["lo"] = None if q.get("lo") is None else float(q["lo"])
        q["hi"] = None if q.get("hi") is None else float(q["hi"])
        q["prior_match"], q["prior_total"] = int(q.get("prior_match", 0)), int(q.get("prior_total", 0))
        assert q["lo"] is not None or q["hi"] is not None, "class_share: lo or hi"
        assert 0 <= q["prior_match"] <= q["prior_total"], "class_share: 0 <= prior_match <= prior_total"
        if q["hard"]:                     # the band: a goal of its own, ranked right after the head (see CLASS_STAGE)
            q["hard"], q["stage"], q["band"], q["weight"] = False, CLASS_STAGE, True, 1
    if q["kind"] == "calendar_weekend_off":
        q["n"] = int(q.get("n", 1))
        assert q["n"] >= 1, "calendar_weekend_off: n >= 1"
    if q["kind"] == "calendar_day_off":
        q["n"], q["days"] = int(q.get("n", 1)), int(q.get("days", 7))
        assert 1 <= q["n"] < q["days"], "calendar_day_off: n days off in every `days` days, with n < days"
    return q


def _match(f) -> dict:
    """A shift filter: whatever it leaves out matches everything. Times are clock times of the shift's start."""
    f = dict(f or {})
    if f.get("start_from") is not None or f.get("start_to") is not None:
        f["_from"] = to_min(f.get("start_from") or "00:00") % DAY
        f["_to"] = to_min(f.get("start_to") or "24:00")
        f["_to"] = f["_to"] if f["_to"] == DAY else f["_to"] % DAY
    return f


def in_window(q: dict, d: int) -> bool:
    return (q.get("from_day") is None or d >= q["from_day"]) and (q.get("to_day") is None or d <= q["to_day"])
