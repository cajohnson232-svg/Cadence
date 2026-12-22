"use client";

// Edit a schedule by hand before publishing or downloading it: drag a shift to another person (on the same day, a drop
// on someone who already works that day swaps the two), to another day where the same shift has an open place, or
// onto the open-shifts row to leave it open. On a touch screen or keyboard: click a shift, then click where it goes.
// After every move the engine's independent checker runs on the whole schedule; if the move breaks a hard rule a
// warning names the rule (and the AI explains it, when it is switched on). Saving makes a new draft; the schedule this
// started from never changes. Backup (on-call) days move the same way (since 12 Dec 2026): to another person that day
// (onto someone else's backup that day: the two swap), onto the open row to leave the day uncovered, or along a row to
// another day of the same backup line (onto someone's backup day: the two trade days); the backup rules are checked too.
// Double-click a shift (or an empty day) in a person's row to change it to any other shift that runs that day: an open
// place is taken, a shift with room above its minimum gets one more person, and the place left behind stays open only
// if that shift needs it.
import Link from "@/components/glink";
import { useGroupRouter } from "@/components/glink";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CheckResult, EditRow } from "@/lib/schedule-edit";
import { placeOf, type EditSlot } from "@/lib/edit-place";
import { explainIssue } from "@/lib/rule-explain";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/util";

type Person = { id: string; name: string; short: string; role: string; min: number | null; max: number | null; hours?: boolean; vacation: number[]; off: number[]; req: number[] };
type Day = { label: string; date: string; weekend: boolean; academic: string | null };
type Issue = { who: string; text: string; rule: string; asks: string };
type Warning = { move: string; issues: Issue[]; ai?: { text: string; by: string } | null; loadingAi: boolean; before: EditRow[]; beforeCheck: CheckResult };

const tint = (c: string, pct = 20) => `color-mix(in srgb, ${c} ${pct}%, white)`;
const hm = (m: number) => `${String(Math.floor((((m % 1440) + 1440) % 1440) / 60)).padStart(2, "0")}:${String(((m % 60) + 60) % 60).padStart(2, "0")}`;
const issuesOf = (c: CheckResult) => [...c.violations, ...c.backup, ...c.over.map((o) => ({ resident: null, text: o.text }))];
const keyOf = (i: { resident: string | null; text: string }) => `${i.resident ?? ""}|${i.text}`;

export function ScheduleEditor({ sid, label, reviewHref, days, people, initialRows, initialCheck, slots = [], colors, codes, sites, check, explain, save, live = false, historyHref, uncounted = [] }: {
  sid: string; label: string; reviewHref: string; days: Day[]; people: Person[]; initialRows: EditRow[]; initialCheck: CheckResult; slots?: EditSlot[];
  colors: Record<string, { color: string; night: boolean }>; codes: Record<string, string>; sites: Record<string, string>;
  check: (sid: string, rows: EditRow[]) => Promise<CheckResult | { error: string }>;
  explain: (sid: string, move: string, issues: Issue[]) => Promise<{ text: string; by: string } | null>;
  save: (sid: string, rows: EditRow[], changes: string[], anyway?: boolean) => Promise<{ id?: string; url: string } | { error: string } | { confirm: string[] }>;
  /** editing the published schedule itself (14 Dec 2026): saving changes it for everyone, at once */
  live?: boolean; historyHref?: string;
  /** shifts that do not count toward anyone's total (an exam): shown, not in the count beside each name */
  uncounted?: string[];
}) {
  const [confirm, setConfirm] = useState<string[] | null>(null);
  const router = useGroupRouter();
  const [rows, setRows] = useState<EditRow[]>(initialRows);
  const [result, setResult] = useState<CheckResult>(initialCheck);
  const [changes, setChanges] = useState<string[]>([]);
  const [history, setHistory] = useState<{ rows: EditRow[]; check: CheckResult; changes: string[] }[]>([]);
  const [checking, setChecking] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "red" | "amber" | "green"; text: string } | null>(null);
  const [warning, setWarning] = useState<Warning | null>(null);
  const [saving, setSaving] = useState(false);
  const [picker, setPicker] = useState<{ pid: string; day: number } | null>(null);
  const seq = useRef(0);
  const name = useMemo(() => new Map(people.map((p) => [p.id, p.name])), [people]);
  const n = days.length;

  const at = useMemo(() => {
    const m = new Map<string, EditRow[]>();
    for (const r of rows) {
      const k = `${r.participantId ?? "open"}|${r.day}|${r.backup ? "b" : "c"}`;
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return m;
  }, [rows]);
  const shiftOf = (pid: string | null, day: number) => at.get(`${pid ?? "open"}|${day}|c`) ?? [];
  const backupOf = (pid: string, day: number) => at.get(`${pid}|${day}|b`) ?? [];
  const desc = (r: EditRow) => `${r.name} (${codes[r.name] ?? r.name}) on ${days[r.day]?.label} ${days[r.day]?.date}`;
  const broken = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const i of issuesOf(result)) if (i.resident) m.set(i.resident, [...(m.get(i.resident) ?? []), i.text]);
    return m;
  }, [result]);

  const runCheck = useCallback(async (next: EditRow[], move: string, before: EditRow[], beforeCheck: CheckResult) => {
    const my = ++seq.current;
    setChecking(true);
    const r = await check(sid, next);
    if (my !== seq.current) return;
    setChecking(false);
    if ("error" in r) { setNotice({ tone: "red", text: r.error }); return; }
    setResult(r);
    const old = new Set(issuesOf(beforeCheck).map(keyOf));
    const added = issuesOf(r).filter((i) => !old.has(keyOf(i)));
    if (added.length) {
      const issues = added.map((i) => ({ who: i.resident ? name.get(i.resident) ?? "Someone" : "The schedule", text: i.text, ...explainIssue(i.text) }));
      setWarning({ move, issues, loadingAi: true, before, beforeCheck });
      const ai = await explain(sid, move, issues).catch(() => null);
      setWarning((w) => (w && w.move === move ? { ...w, ai, loadingAi: false } : w));
    }
  }, [check, explain, name, sid]);

  const apply = (next: EditRow[], move: string) => {
    setHistory((h) => [...h, { rows, check: result, changes }]);
    setChanges((c) => [...c, move]);
    const before = rows, beforeCheck = result;
    setRows(next); setSelected(null); setNotice(null);
    void runCheck(next, move, before, beforeCheck);
  };

  const lines = useMemo(() => [...new Set(rows.filter((r) => r.backup).map((r) => r.name))], [rows]);
  const buCode = (r: EditRow) => (lines.length > 1 ? codes[r.name] ?? "BU" : "BU");
  const bdesc = (r: EditRow) => `${lines.length > 1 ? r.name : "backup"} on ${days[r.day]?.label} ${days[r.day]?.date}`;

  /** Move a backup (on-call) day. Same day: to another person (swapping with their backup that day, if any) or to the
   *  open row. Another day of the same backup line: an open day is taken (this one is left open); someone else's day is
   *  traded with them. */
  const moveBackup = (r: EditRow, to: string | null, day: number) => {
    const from = r.participantId, who = (id: string | null) => (id ? name.get(id) : "Nobody");
    if (day === r.day) {
      if (to === from) return;
      if (to === null) return apply(rows.map((x) => (x.key === r.key ? { ...x, participantId: null } : x)), `${who(from)} taken off ${bdesc(r)}: it is now open`);
      const theirs = backupOf(to, day).find((x) => x.key !== r.key);
      if (theirs) {
        const next = rows.map((x) => (x.key === r.key ? { ...x, participantId: to } : x.key === theirs.key ? { ...x, participantId: from } : x));
        return apply(next, from ? `Swapped ${who(from)}'s ${bdesc(r)} with ${who(to)}'s ${bdesc(theirs)}` : `${who(to)} given the open ${bdesc(r)}; their ${bdesc(theirs)} is now open`);
      }
      return apply(rows.map((x) => (x.key === r.key ? { ...x, participantId: to } : x)), from ? `${bdesc(r)} moved from ${who(from)} to ${who(to)}` : `${who(to)} given the open ${bdesc(r)}`);
    }
    if (to === null) return setNotice({ tone: "amber", text: "To leave a backup day open, drop it on the open row of its own day." });
    if (!from) return setNotice({ tone: "amber", text: "An open backup day can only be given to someone on its own day." });
    const place = rows.find((x) => x.backup && x.day === day && x.name === r.name && (x.shiftId ?? "") === (r.shiftId ?? ""));
    if (!place) return setNotice({ tone: "amber", text: `${r.name} does not run on ${days[day].label} ${days[day].date}.` });
    if (place.participantId === null) {
      if (backupOf(to, day).length) return setNotice({ tone: "amber", text: `${who(to)} is already on backup on ${days[day].label} ${days[day].date}. Move that first.` });
      const next = rows.map((x) => (x.key === place.key ? { ...x, participantId: to } : x.key === r.key ? { ...x, participantId: null } : x));
      return apply(next, `${bdesc(r)} moved to ${days[day].label} ${days[day].date} for ${who(to)}; ${days[r.day].label} ${days[r.day].date} is now open`);
    }
    if (to === from || to === place.participantId) {          // trade backup days with whoever has that day
      const other = place.participantId;
      if (other === from) return;
      const next = rows.map((x) => (x.key === place.key ? { ...x, participantId: from } : x.key === r.key ? { ...x, participantId: other } : x));
      return apply(next, `${who(from)} and ${who(other)} traded backup: ${who(from)} now on ${days[day].label} ${days[day].date}, ${who(other)} on ${days[r.day].label} ${days[r.day].date}`
        + (lines.length > 1 ? ` (${r.name})` : ""));
    }
    setNotice({ tone: "amber", text: `${who(place.participantId)} is on ${bdesc(place)}. To trade, drop it on ${who(place.participantId)}'s backup day or along ${who(from)}'s own row.` });
  };

  // ---- double-click: change a person's shift that day to another one ----
  const slotsOn = useMemo(() => {
    const m = new Map<number, EditSlot[]>();
    for (const x of slots) m.set(x.day, [...(m.get(x.day) ?? []), x]);
    for (const v of m.values()) v.sort((a, b) => a.start - b.start || a.name.localeCompare(b.name));
    return m;
  }, [slots]);
  const needOf = (r: EditRow) => slots.find((x) => placeOf(x) === placeOf(r))?.need ?? Infinity;
  const filled = (k: string, list = rows) => list.filter((x) => !x.backup && x.participantId && placeOf(x) === k).length;
  /** Rows after taking `r`'s person off it: left open if that shift still needs the place, otherwise the place goes. */
  const vacate = (list: EditRow[], r: EditRow) => (filled(placeOf(r), list) - 1 >= needOf(r) ? list.filter((x) => x.key !== r.key) : list.map((x) => (x.key === r.key ? { ...x, participantId: null } : x)));
  const options = (pid: string, day: number) => (slotsOn.get(day) ?? []).map((t) => {
    const k = placeOf(t), open = rows.filter((x) => !x.backup && !x.participantId && placeOf(x) === k).length, f = filled(k);
    const mine = rows.some((x) => !x.backup && x.participantId === pid && placeOf(x) === k);
    const on = rows.filter((x) => !x.backup && x.participantId && x.participantId !== pid && placeOf(x) === k);
    return { t, k, mine, open, on, room: !open && f < t.max, full: !open && f >= t.max };
  });
  /** Take `target` (someone else's place on a full shift): with a shift of their own that day the two swap; without
   *  one, the other person comes off it. */
  const swapWith = (pid: string, day: number, targetKey: string) => {
    setPicker(null);
    const target = rows.find((x) => x.key === targetKey), cur = shiftOf(pid, day)[0];
    if (!target?.participantId) return;
    const other = target.participantId, when = `${days[day].label} ${days[day].date}`;
    const next = rows.map((x) => (x.key === target.key ? { ...x, participantId: pid } : cur && x.key === cur.key ? { ...x, participantId: other } : x));
    apply(next, cur ? `Swapped ${name.get(pid)}'s ${cur.name} (${codes[cur.name] ?? cur.name}) with ${name.get(other)}'s ${target.name} (${codes[target.name] ?? target.name}) on ${when}`
      : `${name.get(pid)} given ${target.name} (${codes[target.name] ?? target.name}) on ${when}; ${name.get(other)} taken off it`);
  };
  const changeTo = (pid: string, day: number, choice: string) => {
    setPicker(null);
    const cur = shiftOf(pid, day)[0], who = name.get(pid);
    const when = `${days[day].label} ${days[day].date}`;
    if (choice === "off") {
      if (!cur) return;
      const next = vacate(rows, cur);
      return apply(next, `${who} taken off ${desc(cur)}` + (next.some((x) => x.key === cur.key) ? ": it is now open" : " (not needed, so the place is removed)"));
    }
    const o = options(pid, day).find((x) => x.k === choice);
    if (!o || o.mine) return;
    if (o.full) return setNotice({ tone: "amber", text: `${o.t.name} on ${when} is full (${o.t.max}). To trade with someone on it, drag your shift onto theirs.` });
    let next = rows;
    const openRow = rows.find((x) => !x.backup && !x.participantId && placeOf(x) === o.k);
    if (openRow) next = rows.map((x) => (x.key === openRow.key ? { ...x, participantId: pid } : x));
    else next = [...rows, { key: `new:${o.k}:${pid}:${Date.now()}`, participantId: pid, shiftId: o.t.shiftId, specialStaffingShiftId: o.t.specialStaffingShiftId, name: o.t.name,
      day, start: o.t.start, end: o.t.end, categoryId: o.t.categoryId, institutionId: o.t.institutionId, backup: false }];
    if (cur) next = vacate(next, cur);
    const left = cur ? (next.some((x) => x.key === cur.key) ? `; ${cur.name} (${codes[cur.name] ?? cur.name}) is now open` : `; ${cur.name} (${codes[cur.name] ?? cur.name}) did not need the place, so it is removed`) : "";
    apply(next, cur ? `${who} changed from ${cur.name} (${codes[cur.name] ?? cur.name}) to ${o.t.name} (${codes[o.t.name] ?? o.t.name}) on ${when}${left}` : `${who} given ${o.t.name} (${codes[o.t.name] ?? o.t.name}) on ${when}${openRow ? "" : " (an extra place: it had room)"}`);
  };
  const pickerFor = (pid: string, day: number) => {
    const opts = options(pid, day), cur = shiftOf(pid, day)[0];
    const hasSites = new Set(opts.map((o) => o.t.institutionId)).size > 1;
    return (
      <div className="absolute left-0 top-full z-30 mt-0.5 w-72 rounded-md border border-line bg-white p-1 text-left shadow-lg" data-testid="shift-picker"
        onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        <div className="px-2 py-1 text-[11px] font-medium text-muted">{name.get(pid)} · {days[day].label} {days[day].date}: change to</div>
        <ul className="max-h-72 overflow-y-auto" role="listbox" aria-label="Change to shift">
          {opts.map((o, i) => (
            <li key={o.k}>
              <button type="button" role="option" aria-selected={o.mine} disabled={o.full && !o.mine} autoFocus={o.mine || (!cur && i === 0)} data-testid="shift-option" data-shift={o.t.name} data-full={o.full && !o.mine ? "1" : undefined}
                onClick={() => changeTo(pid, day, o.k)}
                className={cn("flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[13px] hover:bg-brand-soft focus:bg-brand-soft focus:outline-none disabled:cursor-not-allowed disabled:opacity-45", o.mine && "font-semibold")}>
                <span className="w-9 shrink-0 rounded px-1 text-center text-[10.5px] font-semibold" style={{ background: tint((colors[o.t.categoryId] ?? { color: "#64748b" }).color, 25) }}>{codes[o.t.name] ?? "?"}</span>
                <span className="min-w-0 flex-1 truncate">{o.t.name} <span className="text-muted">{hm(o.t.start)}–{hm(o.t.end)}{hasSites ? ` · ${sites[o.t.institutionId] ?? ""}` : ""}</span></span>
                <span className={cn("shrink-0 text-[11px]", o.open ? "text-red-700" : "text-muted")}>{o.mine ? "current" : o.open ? `${o.open} open` : o.room ? "has room" : "full"}</span>
              </button>
              {o.full && !o.mine && o.on.length > 0 && (
                <div className="flex flex-wrap gap-1 pb-1 pl-12 pr-2">
                  {o.on.map((x) => (
                    <button key={x.key} type="button" data-testid="shift-swap" data-shift={o.t.name} onClick={() => swapWith(pid, day, x.key)}
                      className="rounded border border-line px-1.5 py-0.5 text-[11px] text-brand hover:bg-brand-soft focus:bg-brand-soft focus:outline-none">
                      {cur ? "Swap with" : "Replace"} {people.find((q) => q.id === x.participantId)?.short ?? name.get(x.participantId!)}
                    </button>
                  ))}
                </div>
              )}
            </li>
          ))}
          {cur && (
            <li className="mt-0.5 border-t border-line pt-0.5">
              <button type="button" data-testid="shift-option-off" onClick={() => changeTo(pid, day, "off")}
                className="w-full rounded px-2 py-1 text-left text-[13px] text-red-700 hover:bg-red-50 focus:bg-red-50 focus:outline-none">Off this day (take them off {codes[cur.name] ?? cur.name})</button>
            </li>
          )}
        </ul>
        {!opts.length && <p className="px-2 py-1 text-xs text-muted">No shifts run this day.</p>}
        <div className="flex justify-end px-1 pt-1"><button type="button" className="text-xs text-muted hover:underline" onClick={() => setPicker(null)}>Close</button></div>
      </div>
    );
  };

  /** Move the shift `key` to person `to` (null = leave it open) on day `day`. */
  const move = (key: string, to: string | null, day: number) => {
    const r = rows.find((x) => x.key === key);
    if (!r) return;
    if (r.backup) return moveBackup(r, to, day);
    const from = r.participantId;
    if (day === r.day) {
      if (to === from) return;
      if (to === null) return apply(rows.map((x) => (x.key === key ? { ...x, participantId: null } : x)), `${name.get(from!)} taken off ${desc(r)}: it is now open`);
      const theirs = shiftOf(to, day)[0];
      if (theirs) {
        const next = rows.map((x) => (x.key === key ? { ...x, participantId: to } : x.key === theirs.key ? { ...x, participantId: from } : x));
        return apply(next, from ? `Swapped ${name.get(from)}'s ${desc(r)} with ${name.get(to)}'s ${theirs.name} (${codes[theirs.name]})`
          : `${name.get(to)} given the open ${desc(r)}; their ${theirs.name} (${codes[theirs.name]}) is now open`);
      }
      return apply(rows.map((x) => (x.key === key ? { ...x, participantId: to } : x)), from ? `${desc(r)} moved from ${name.get(from)} to ${name.get(to)}` : `${name.get(to)} given the open ${desc(r)}`);
    }
    // another day: the same shift must have an open place there, and the person must be free that day
    const who = to ?? from;
    if (!who) return setNotice({ tone: "amber", text: "An open shift can only be given to someone on its own day." });
    if (to === null) return setNotice({ tone: "amber", text: "To leave a shift open, drop it on the open-shifts row of its own day." });
    const place = rows.find((x) => !x.backup && x.participantId === null && x.day === day && x.name === r.name && x.shiftId === r.shiftId);
    if (!place) return setNotice({ tone: "amber", text: `${r.name} has no open place on ${days[day].label} ${days[day].date}. To trade shifts, drop it on someone's shift on its own day (that swaps them).` });
    if (shiftOf(who, day).length) return setNotice({ tone: "amber", text: `${name.get(who)} already works on ${days[day].label} ${days[day].date}. Move that shift first.` });
    const next = rows.map((x) => (x.key === place.key ? { ...x, participantId: who } : x.key === key && from ? { ...x, participantId: null } : x));
    apply(next, `${desc(r)} moved to ${days[day].label} ${days[day].date} for ${name.get(who)}` + (from ? `; ${days[r.day].label} ${days[r.day].date} is now open` : ""));
  };

  const undo = () => {
    const last = history.at(-1);
    if (!last) return;
    seq.current++;
    setRows(last.rows); setResult(last.check); setChanges(last.changes); setHistory((h) => h.slice(0, -1)); setChecking(false); setWarning(null);
  };
  const reset = () => { seq.current++; setRows(initialRows); setResult(initialCheck); setChanges([]); setHistory([]); setChecking(false); setWarning(null); };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setSelected(null); setWarning(null); setPicker(null); }
      if ((e.metaKey || e.ctrlKey) && e.key === "z") { e.preventDefault(); undo(); }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });
  const onSave = async (anyway = false) => {
    setSaving(true);
    const r = await save(sid, rows, changes, anyway);
    setSaving(false);
    if ("error" in r) return setNotice({ tone: "red", text: r.error });
    if ("confirm" in r) return setConfirm(r.confirm);
    setConfirm(null);
    router.push(r.url);
  };

  const drop = (to: string | null, day: number) => ({
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; },
    onDrop: (e: React.DragEvent) => { e.preventDefault(); const k = e.dataTransfer.getData("text/plain"); if (k) move(k, to, day); },
    onClick: () => { if (selected) move(selected, to, day); },
  });
  const chip = (r: EditRow, small = false) => {
    const c = colors[r.categoryId] ?? { color: "#64748b", night: false };
    if (r.backup) return (
      <button key={r.key} type="button" draggable data-key={r.key} data-testid="backup-chip"
        onDragStart={(e) => { e.dataTransfer.setData("text/plain", r.key); e.dataTransfer.effectAllowed = "move"; }}
        onClick={(e) => { e.stopPropagation(); setSelected(selected === r.key ? null : r.key); }}
        title={`${r.name} (backup, on call)\n${days[r.day]?.label} ${days[r.day]?.date} ${hm(r.start)}–${hm(r.end)}${r.participantId ? `\n${name.get(r.participantId)}` : "\nOpen"}\nDrag it, or click it and then click where it goes.`}
        className={cn("block w-full cursor-grab rounded px-0.5 text-[10px] font-semibold leading-4 active:cursor-grabbing", small && "my-px",
          selected === r.key && "ring-2 ring-brand ring-offset-1", r.participantId ? "bg-violet-100 text-violet-800" : "border border-dashed border-violet-400 bg-white text-violet-700")}>
        {buCode(r)}
      </button>
    );
    return (
      <button key={r.key} type="button" draggable data-key={r.key} data-testid="chip"
        onDragStart={(e) => { e.dataTransfer.setData("text/plain", r.key); e.dataTransfer.effectAllowed = "move"; }}
        onClick={(e) => { e.stopPropagation(); setSelected(selected === r.key ? null : r.key); }}
        onDoubleClick={(e) => { e.stopPropagation(); setSelected(null); if (r.participantId && slots.length) setPicker({ pid: r.participantId, day: r.day }); }}
        title={`${r.name} · ${sites[r.institutionId] ?? ""}\n${days[r.day]?.label} ${days[r.day]?.date} ${hm(r.start)}–${hm(r.end)}${r.participantId ? `\n${name.get(r.participantId)}` : "\nOpen"}\nDrag it, or click it and then click where it goes.${r.participantId && slots.length ? "\nDouble-click to change it to another shift that day." : ""}`}
        className={cn("block w-full cursor-grab rounded px-0.5 text-[10.5px] font-semibold leading-4 active:cursor-grabbing", small && "my-px",
          selected === r.key && "ring-2 ring-brand ring-offset-1", !r.participantId && "border border-dashed border-red-400 text-red-700")}
        style={{ background: r.participantId ? tint(c.color, c.night ? 32 : 20) : "#fff1f2" }}>
        {codes[r.name] ?? "?"}
      </button>
    );
  };

  const issues = issuesOf(result);
  const openCount = rows.filter((r) => !r.participantId && !r.backup).length;
  const openBackup = rows.filter((r) => !r.participantId && r.backup).length;
  const th = "border-b border-line px-0.5 py-1 text-center text-[11px] font-medium leading-tight";
  let lastRole = "";
  return (
    <div className="space-y-3">
      <div className="sticky top-0 z-20 -mx-1 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-white/95 px-3 py-2 shadow-sm backdrop-blur" data-testid="editor-bar">
        <span className={cn("rounded px-2 py-0.5 text-sm font-medium", checking ? "bg-slate-100 text-muted" : issues.length ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-800")} data-testid="editor-status">
          {checking ? "Checking every rule…" : issues.length ? `${issues.length} hard rule${issues.length === 1 ? "" : "s"} broken` : "No hard rule broken"}
        </span>
        <span className={cn("text-sm", openCount ? "text-red-700" : "text-muted")}>{openCount} open</span>
        {lines.length > 0 && <span className={cn("text-sm", openBackup ? "text-violet-700" : "text-muted")} data-testid="open-backup">{openBackup} backup day{openBackup === 1 ? "" : "s"} open</span>}
        {result.short.length > 0 && <span className="text-sm text-amber-700">{result.short.length} below contract minimum</span>}
        <span className="text-sm text-muted">· {changes.length} change{changes.length === 1 ? "" : "s"}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" onClick={undo} disabled={!history.length}>Undo</Button>
          <Button type="button" size="sm" variant="ghost" onClick={reset} disabled={!history.length}>Start over</Button>
          <Link href={reviewHref} className={buttonVariants({ variant: "ghost", size: "sm" })}>Leave without saving</Link>
          {live && historyHref && <Link href={historyHref} className={buttonVariants({ variant: "ghost", size: "sm" })} data-testid="history-link">Change history</Link>}
          <Button type="button" size="sm" onClick={() => onSave(false)} disabled={saving || checking || !changes.length} data-testid="save-edit">{saving ? "Saving…" : live ? "Save to the published schedule" : "Save as a new draft"}</Button>
        </div>
      </div>
      {confirm && (
        <div role="alertdialog" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800" data-testid="save-confirm">
          <p className="font-medium">These changes break {confirm.length} hard rule{confirm.length === 1 ? "" : "s"}:</p>
          <ul className="mt-1 list-disc pl-5">{confirm.slice(0, 12).map((v, i) => <li key={i}>{v}</li>)}{confirm.length > 12 && <li>and {confirm.length - 12} more</li>}</ul>
          <div className="mt-2 flex gap-2">
            <Button type="button" size="sm" variant="danger" onClick={() => onSave(true)} disabled={saving} data-testid="save-anyway">Save anyway</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setConfirm(null)}>Keep editing</Button>
          </div>
        </div>
      )}
      {notice && <div role="status" className={cn("rounded-md px-3 py-2 text-sm", notice.tone === "red" ? "bg-red-50 text-red-700" : notice.tone === "amber" ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800")}>{notice.text}</div>}
      <p className="text-xs text-muted">
        Drag a shift onto another person on the same day to give it to them (onto someone&apos;s shift: the two swap), onto the red <b>Open</b> row to leave it open, or to another day where that shift has an open place.
        {lines.length > 0 && <> Backup days (<span className="rounded bg-violet-100 px-1 font-semibold text-violet-800">BU</span>) move the same way; drag one along a row or onto someone&apos;s backup on another day to trade backup days.</>}
        {" "}Or click a shift, then click where it goes.{slots.length > 0 && <> <b>Double-click</b> a shift (or an empty day) in someone&apos;s row to change it to any other shift that runs that day.</>} Every rule is checked after each move. {live ? <>Saving changes the <b>published</b> schedule at once: everyone whose shifts change is told, their calendars update, and each change is kept in the shift history.</> : <>Saving makes a new draft of {label}; publish or download it from there.</>}
      </p>

      <div className="overflow-x-auto rounded-lg border border-line bg-white" onClick={() => { setSelected(null); setPicker(null); }}>
        <table className="border-collapse text-sm" data-testid="editor-grid">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 min-w-40 border-b border-line bg-white px-3 py-1 text-left text-xs font-semibold uppercase tracking-wide text-muted">Participant</th>
              <th className={cn(th, "px-2")}>Shifts</th>
              {days.map((d, i) => <th key={i} title={d.academic ?? undefined} className={cn(th, "min-w-[36px]", d.weekend && "bg-slate-100", d.academic && "bg-sky-100")}>{d.label.slice(0, 2)}<br />{d.date}</th>)}
            </tr>
          </thead>
          <tbody>
            <tr className="bg-red-50/40" data-person="open">
              <th scope="row" className="sticky left-0 z-10 border-b border-line bg-red-50 px-3 py-1 text-left text-xs font-semibold text-red-800">Open (nobody on it)</th>
              <td className="border-b border-l border-line px-2 text-center text-xs tabular-nums text-red-700">{openCount || "·"}</td>
              {days.map((_, i) => (
                <td key={i} data-day={i} {...drop(null, i)} className={cn("border-b border-l border-line px-0.5 py-0.5 align-top", selected && "cursor-pointer hover:bg-red-100")}>
                  {shiftOf(null, i).filter((r) => !r.backup).map((r) => chip(r, true))}
                  {(at.get(`open|${i}|b`) ?? []).map((r) => chip(r, true))}
                </td>
              ))}
            </tr>
            {people.flatMap((p) => {
              const mine = rows.filter((r) => r.participantId === p.id && !r.backup && !(r.shiftId && uncounted.includes(r.shiftId)));
              const val = p.hours ? Math.round(mine.reduce((a, r) => a + (r.end - r.start) / 60, 0) * 10) / 10 : mine.length;     // hours for roles counted in hours
              const out = p.min !== null && (val < p.min || (p.max !== null && val > p.max));
              const head = p.role !== lastRole ? [<tr key={"r" + p.role}><td colSpan={n + 2} className="sticky left-0 border-b border-line bg-surface px-3 py-1 text-xs font-semibold text-muted">{p.role}</td></tr>] : [];
              lastRole = p.role;
              const bad = broken.get(p.id);
              return [...head, (
                <tr key={p.id} data-person={p.id}>
                  <th scope="row" title={bad?.join("\n")} className={cn("sticky left-0 z-10 whitespace-nowrap border-b border-line px-3 py-1 text-left font-normal", bad ? "bg-red-50 text-red-800" : "bg-white")}>
                    {p.name}{bad && <span className="ml-1 text-xs" aria-label="breaks a hard rule">⚠</span>}
                  </th>
                  <td className={cn("whitespace-nowrap border-b border-l border-line px-2 text-center tabular-nums", out && "bg-red-50 font-semibold text-red-700")}>
                    {val}{p.min !== null && <span className="text-[11px] text-muted"> /{p.min === p.max ? p.max : `${p.min}–${p.max}`}{p.hours ? " h" : ""}</span>}
                  </td>
                  {days.map((d, i) => {
                    const here = shiftOf(p.id, i), bu = backupOf(p.id, i);
                    const tag = !here.length && !bu.length && (p.vacation.includes(i) ? "VAC" : p.off.includes(i) ? "off" : p.req.includes(i) ? "req" : "");
                    return (
                      <td key={i} data-day={i} {...drop(p.id, i)} onDoubleClick={() => { if (slots.length && !here.length) setPicker({ pid: p.id, day: i }); }}
                        className={cn("relative h-7 border-b border-l border-line px-0.5 py-0.5 text-center align-middle", d.weekend && "bg-slate-50", selected && "cursor-pointer hover:bg-brand-soft",
                          tag === "VAC" && "bg-slate-200", here.length && p.req.includes(i) && "outline outline-2 -outline-offset-2 outline-red-500")}>
                        {here.map((r) => chip(r))}
                        {bu.map((r) => chip(r, here.length > 0))}
                        {tag && <span className="text-[10px] text-slate-500">{tag}</span>}
                        {picker && picker.pid === p.id && picker.day === i && pickerFor(p.id, i)}
                      </td>
                    );
                  })}
                </tr>
              )];
            })}
          </tbody>
        </table>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <section className="rounded-lg border border-line bg-white p-3" data-testid="editor-issues">
          <h2 className="mb-1 text-sm font-semibold">Hard rules broken ({issues.length})</h2>
          {!issues.length ? <p className="text-sm text-muted">None. The independent check passes.</p> : (
            <ul className="max-h-64 space-y-1.5 overflow-y-auto text-sm">
              {issues.map((i, k) => { const e = explainIssue(i.text); return <li key={k}><b>{i.resident ? name.get(i.resident) : "Schedule"}</b>: {i.text} <span className="text-xs text-muted">({e.rule})</span></li>; })}
            </ul>
          )}
          {issues.length > 0 && <p className="mt-2 text-xs text-muted">You can save with rules broken. Publishing the draft then needs Publish anyway, which lists them first.</p>}
        </section>
        <section className="rounded-lg border border-line bg-white p-3">
          <h2 className="mb-1 text-sm font-semibold">Changes ({changes.length})</h2>
          {!changes.length ? <p className="text-sm text-muted">Nothing changed yet.</p> : <ol className="max-h-64 list-decimal space-y-1 overflow-y-auto pl-5 text-sm">{changes.map((c, i) => <li key={i}>{c}</li>)}</ol>}
        </section>
      </div>

      {warning && (
        <div role="alertdialog" aria-modal="true" aria-labelledby="warn-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" data-testid="rule-warning">
          <div className="w-full max-w-lg rounded-lg bg-white p-5 shadow-xl">
            <h2 id="warn-title" className="text-base font-semibold text-red-800">This change breaks {warning.issues.length === 1 ? "a hard rule" : `${warning.issues.length} hard rules`}</h2>
            <p className="mt-1 text-sm text-muted">{warning.move}</p>
            <ul className="mt-3 space-y-2">
              {warning.issues.map((i, k) => (
                <li key={k} className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm">
                  <div className="font-medium text-red-800">{i.rule}</div>
                  <div className="text-red-900">{i.who}: {i.text}</div>
                  <div className="mt-0.5 text-xs text-red-800/80">{i.asks}</div>
                </li>
              ))}
            </ul>
            {warning.loadingAi && <p className="mt-3 text-xs text-muted">Asking the AI to explain…</p>}
            {warning.ai && <div className="mt-3 rounded-md bg-surface px-3 py-2 text-sm" data-testid="ai-explanation"><div className="whitespace-pre-wrap">{warning.ai.text}</div><div className="mt-1 text-xs text-muted">Explained by {warning.ai.by}. The rule check itself is exact, not AI.</div></div>}
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setWarning(null)}>Keep it for now</Button>
              <Button type="button" onClick={() => { const w = warning; seq.current++; setRows(w.before); setResult(w.beforeCheck); setChanges((c) => c.slice(0, -1)); setHistory((h) => h.slice(0, -1)); setWarning(null); setChecking(false); }}>Undo this change</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
