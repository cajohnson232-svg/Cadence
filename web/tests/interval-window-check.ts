// The Assignments pages start from today (24 Dec 2026). Run: npx tsx tests/interval-window-check.ts
import { defaultInterval, windowStart } from "../src/lib/interval-window";
let bad = 0; const ok = (c: boolean, m: string) => { console.log(`${c ? "ok " : "FAIL"} ${m}`); if (!c) bad++; };
const d = (s: string) => new Date(`${s}T00:00:00Z`);
// UAMS as on 24 Dec 2026: Blocks 5-13, 6 and 7 published
const blocks = [["b5", "2026-10-19", "2026-11-15", "DRAFT"], ["b6", "2026-11-16", "2026-12-13", "PUBLISHED"], ["b7", "2026-12-14", "2027-01-10", "PUBLISHED"],
  ["b8", "2027-01-11", "2027-02-07", "DRAFT"], ["b9", "2027-02-08", "2027-03-07", "DRAFT"], ["b10", "2027-03-08", "2027-04-04", "DRAFT"],
  ["b11", "2027-04-05", "2027-05-02", "DRAFT"], ["b12", "2027-05-03", "2027-05-30", "DRAFT"], ["b13", "2027-05-31", "2027-06-30", "DRAFT"]]
  .map(([id, a, b, status]) => ({ id, startDate: d(a), endDate: d(b), status }));
const win = (today: string) => { const s = windowStart(blocks, today, 4); return blocks.slice(s, s + 4).map((b) => b.id).join(" "); };
ok(win("2026-12-24") === "b7 b8 b9 b10", `on 24 Dec the columns are Blocks 7-10 (${win("2026-12-24")})`);
ok(defaultInterval(blocks, "2026-12-24")?.id === "b8", "on 24 Dec a name opens Block 8, the next not yet published (not Block 13)");
ok(win("2026-10-01") === "b5 b6 b7 b8", "before the first block: the first four");
ok(win("2027-08-01") === "b10 b11 b12 b13", "after the last block: the last four");
ok(win("2027-06-15") === "b10 b11 b12 b13", "in the last block: the window ends at the last block");
ok(defaultInterval(blocks, "2027-08-01")?.id === "b13", "after every block: the newest not yet published");
ok(defaultInterval(blocks.map((b) => ({ ...b, status: "PUBLISHED" })), "2027-08-01")?.id === "b13", "everything published: the newest");
ok(defaultInterval(blocks.slice(0, 3).map((b) => ({ ...b, status: "PUBLISHED" })), "2026-12-24")?.id === "b7", "everything published: the one covering today");
// the Assignments columns: from the interval under way to the last (window of 1 = where the columns start)
const from = (today: string) => blocks.slice(windowStart(blocks, today, 1)).map((b) => b.id).join(" ");
ok(from("2026-12-24") === "b7 b8 b9 b10 b11 b12 b13", `on 24 Dec the columns are Blocks 7-13 (${from("2026-12-24")})`);
ok(from("2027-01-11") === "b8 b9 b10 b11 b12 b13", "on the first day of Block 8 they start at Block 8");
ok(from("2026-10-01") === blocks.map((b) => b.id).join(" "), "before the first block: every block");
ok(from("2027-08-01") === "b13", "after the last block: the last one");
process.exit(bad ? 1 : 0);
