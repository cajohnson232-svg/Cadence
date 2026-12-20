"""Shift swap suggestions on a finished schedule, or a check of one swap before it is made.

    python swaps.py inputs.json --schedule schedule.json [--backup backup.json] --target target.json [--window 14]
                    [--depth 3] [--top 10] [--seconds 4] [--history history.json]
    python swaps.py inputs.json --schedule schedule.json [--backup backup.json] --targets targets.json [--allow-hard] ...
    python swaps.py inputs.json --schedule schedule.json [--backup backup.json] --moves moves.json

schedule.json and backup.json are as for check.py. target.json is the shift or backup day someone needs to be off:
{resident, kind: "shift" | "backup", day, ref, name?, start?, end?}. history.json: {"<id>|<id>": swaps made before}.
targets.json: a list of targets for the same person (off several shifts at once). --allow-hard keeps suggestions that
break hard rules (listed with each, and ranked after the ones that do not).
moves.json: [{item: {kind, day, ref, name?, start?, end?}, from, to}] (to null: nobody takes it).
Prints JSON: the ranked suggestions (see cadence/swaps.py), or {ok, breaches, soft} for --moves. It never changes anything.
The web app's swap screens call this.
"""
import argparse
import json
import sys
from cadence.problem import Problem
from cadence import schedio
from cadence.swaps import Swaps

ap = argparse.ArgumentParser()
ap.add_argument("config")
ap.add_argument("--schedule", required=True)
ap.add_argument("--backup")
ap.add_argument("--target")
ap.add_argument("--moves")
ap.add_argument("--targets")
ap.add_argument("--allow-hard", action="store_true")
ap.add_argument("--window", type=int, default=14)
ap.add_argument("--depth", type=int, default=3)
ap.add_argument("--top", type=int, default=10)
ap.add_argument("--seconds", type=float, default=4.0)
ap.add_argument("--history")
ap.add_argument("--posted")      # [{resident, kind, day, ref, name?, start?}]: shifts their holders have posted (19 Dec 2026)
a = ap.parse_args()

P = Problem.load(a.config)
A, missing = schedio.match(P, json.load(open(a.schedule)))
S = Swaps(P, A, json.load(open(a.backup)) if a.backup else [], json.load(open(a.history)) if a.history else {})


find = S.find_item
for p in (json.load(open(a.posted)) if a.posted else []):
    if p.get("resident") in S.A:
        it = find(p["resident"], p)
        if it is not None:
            S.post(p["resident"], it)


def offs_of(ts, items):
    """What the requester needs to be off for each target (19 Dec 2026): {scope: shift | types | day, cats}."""
    return [{"item": it, "scope": (t.get("off") or {}).get("scope", "shift"), "cats": (t.get("off") or {}).get("cats", [])}
            for t, it in zip(ts, items)]


if a.moves:
    moves, bad = [], []
    for m in json.load(open(a.moves)):
        it = find(m["from"], m["item"])
        if it is None:
            bad.append(f"{P.by_id[m['from']].name if m['from'] in P.by_id else m['from']} no longer has {m['item'].get('name', 'that')} on {P.label(m['item']['day'])}")
        else:
            moves.append((it, m["from"], m.get("to")))
    if bad:
        print(json.dumps({"ok": False, "breaches": bad, "unmatched": missing}))
        sys.exit(0)
    people = sorted({x for _, f, t in moves for x in (f, t) if x})
    new = S.adds_breach(people, moves)
    print(json.dumps({"ok": not new, "breaches": new, "soft": S.soft_words(S.soft_changes(people, moves)), "unmatched": missing}))
    sys.exit(0)

if a.targets:
    ts = json.load(open(a.targets))
    rid = ts[0]["resident"] if ts else None
    if rid not in S.A:
        print(json.dumps({"error": "That person is not in this schedule."})); sys.exit(0)
    items = [find(rid, t) for t in ts]
    if any(i is None for i in items):
        print(json.dumps({"error": "One of those shifts is not theirs in this schedule."})); sys.exit(0)
    out = S.suggest_many(rid, items, window=a.window, depth=a.depth, top=a.top, seconds=a.seconds, allow_hard=a.allow_hard,
                         offs=offs_of(ts, items))
    out["targets"] = [S.item_json(i) for i in items]
    out["unmatched"] = missing
    print(json.dumps(out))
    sys.exit(0)

t = json.load(open(a.target))
if t["resident"] not in S.A:
    print(json.dumps({"error": "That person is not in this schedule."})); sys.exit(0)
item = find(t["resident"], t)
if item is None:
    print(json.dumps({"error": "That shift is not theirs in this schedule."})); sys.exit(0)
out = S.suggest(t["resident"], item, window=a.window, depth=a.depth, top=a.top, seconds=a.seconds, allow_hard=a.allow_hard,
                offs=offs_of([t], [item]))
out["target"] = S.item_json(item)
out["unmatched"] = missing
print(json.dumps(out))
