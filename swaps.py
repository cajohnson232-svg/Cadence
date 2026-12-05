"""Shift swap suggestions on a finished schedule, or a check of one swap before it is made.

    python swaps.py inputs.json --schedule schedule.json [--backup backup.json] --target target.json [--window 14]
                    [--depth 3] [--top 10] [--seconds 4] [--history history.json]
    python swaps.py inputs.json --schedule schedule.json [--backup backup.json] --moves moves.json

schedule.json and backup.json are as for check.py. target.json is the shift or backup day someone needs to be off:
{resident, kind: "shift" | "backup", day, ref, name?, start?, end?}. history.json: {"<id>|<id>": swaps made before}.
moves.json: [{item: {kind, day, ref, name?, start?, end?}, from, to}] (to null: nobody takes it).
Prints JSON: the ranked suggestions (see cadence/swaps.py), or {ok, breaches} for --moves. It never changes anything.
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
ap.add_argument("--window", type=int, default=14)
ap.add_argument("--depth", type=int, default=3)
ap.add_argument("--top", type=int, default=10)
ap.add_argument("--seconds", type=float, default=4.0)
ap.add_argument("--history")
a = ap.parse_args()

P = Problem.load(a.config)
A, missing = schedio.match(P, json.load(open(a.schedule)))
S = Swaps(P, A, json.load(open(a.backup)) if a.backup else [], json.load(open(a.history)) if a.history else {})


def find(rid, x):
    """The item rid holds that x describes."""
    if x.get("kind") == "backup":
        key = (str(x["ref"]), x["day"])
        return S.backup_item(*key) if key in S.B.get(rid, []) else None
    for k in S.A.get(rid, []):
        s = P.slots[k]
        if s.day == x["day"] and (not x.get("ref") or s.ref == str(x["ref"])) and (x.get("name") is None or s.name == x["name"]) \
                and (x.get("start") is None or s.start == x["start"]):
            return S.shift_item(k)
    return None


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
    print(json.dumps({"ok": not new, "breaches": new, "unmatched": missing}))
    sys.exit(0)

t = json.load(open(a.target))
if t["resident"] not in S.A:
    print(json.dumps({"error": "That person is not in this schedule."})); sys.exit(0)
item = find(t["resident"], t)
if item is None:
    print(json.dumps({"error": "That shift is not theirs in this schedule."})); sys.exit(0)
out = S.suggest(t["resident"], item, window=a.window, depth=a.depth, top=a.top, seconds=a.seconds)
out["target"] = S.item_json(item)
out["unmatched"] = missing
print(json.dumps(out))
