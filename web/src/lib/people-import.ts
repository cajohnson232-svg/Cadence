// Reading a roster (an .xlsx tab, a .csv, or rows pasted from a spreadsheet) into people to add as participants.
// Finds the header row and its name, email and phone columns; reads "Last, First" or "First Last" names; reports rows
// it cannot use instead of guessing. Nothing here touches the database.
import { text, type Cell } from "@/lib/prior-import";

export type RosterPerson = { row: number; firstName: string; lastName: string; email: string; phone: string | null; graduationYear?: number | null };
export type RosterProblem = { row: number; what: string; reason: string };
export type Roster = { sheet: string; columns: string[]; people: RosterPerson[]; problems: RosterProblem[] };

export const MAX_ROWS = 2000;
export const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/;

const H = {
  email: /^e-?mail( address)?$|e-?mail/i,
  phone: /cell|phone|mobile|pager|tel\b/i,
  grad: /grad(uation|uating|uates)?( year| yr| date)?$|^class( of)?$|^class year|completion year|^grad/i,
  first: /^first( name)?$|^given/i,
  last: /^last( name)?$|^surname|^family name/i,
  name: /name|faculty|attending|resident|physician|person|staff|provider|member/i,
};

/** 10-digit North American numbers as 713-555-0100; anything else as written. */
export function tidyPhone(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  let d = t.replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("1")) d = d.slice(1);
  return d.length === 10 && !/[a-z]/i.test(t) ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : t;
}

/** A graduation year from "2028", "Class of 2028", "6/30/2028" or a spreadsheet date; null when there is none. */
export function gradYear(raw: string): number | null {
  const m = /\b(19[9]\d|20\d\d|2100)\b/.exec(raw ?? "");
  if (m) return Number(m[1]);
  const n = Number(raw);                                   // a spreadsheet date serial
  if (Number.isFinite(n) && n > 32874 && n < 73051) return new Date(Date.UTC(1899, 11, 30) + n * 86400000).getUTCFullYear();
  return null;
}

/** "Last, First Middle" or "First Middle Last". */
export function splitName(raw: string): { firstName: string; lastName: string } | null {
  const t = raw.replace(/\s+/g, " ").trim();
  if (!t) return null;
  if (t.includes(",")) {
    const [last, ...rest] = t.split(",");
    const first = rest.join(",").trim();
    return last.trim() && first ? { firstName: first, lastName: last.trim() } : null;
  }
  const parts = t.split(" ");
  return parts.length >= 2 ? { firstName: parts.slice(0, -1).join(" "), lastName: parts[parts.length - 1] } : null;
}

/** One sheet's rows as a roster, or null when it has no header row with a name and an email column. */
export function readRoster(sheet: string, rows: Cell[][]): Roster | null {
  const cell = (r: Cell[] | undefined, i: number) => (r && i >= 0 ? text(r[i] ?? "").trim() : "");
  // the header row: the first of the first 15 rows with an email column and a name column
  for (let h = 0; h < Math.min(rows.length, 15); h++) {
    const heads = (rows[h] ?? []).map((c) => text(c ?? "").trim());
    const find = (re: RegExp, not: number[] = []) => heads.findIndex((x, i) => x && re.test(x) && !not.includes(i));
    const email = find(H.email);
    if (email < 0) continue;
    const first = find(H.first, [email]), last = find(H.last, [email, first]);
    const phone = find(H.phone, [email, first, last]);
    const name = first >= 0 && last >= 0 ? -1 : find(H.name, [email, phone]);
    const grad = find(H.grad, [email, first, last, phone, name]);
    if (name < 0 && (first < 0 || last < 0)) continue;
    const people: RosterPerson[] = [], problems: RosterProblem[] = [];
    const seen = new Map<string, number>();
    const body = rows.slice(h + 1, h + 1 + MAX_ROWS);
    body.forEach((r, k) => {
      const row = h + 2 + k;                                     // the row number a spreadsheet shows
      const n = name >= 0 ? cell(r, name) : `${cell(r, last)}, ${cell(r, first)}`.replace(/^, |, $/g, "");
      const e = cell(r, email).replace(/^mailto:/i, "").toLowerCase(), p = cell(r, phone);
      if (!n.replace(/,/g, "").trim() && !e && !p) return;       // an empty row
      if (e === heads[email].toLowerCase()) return;             // the header row again, further down
      const what = n || e || p;
      const nm = splitName(n);
      if (!nm) return void problems.push({ row, what, reason: n ? "the name needs a first and a last name" : "there is no name" });
      if (!e) return void problems.push({ row, what, reason: "there is no email address" });
      if (!EMAIL.test(e)) return void problems.push({ row, what, reason: `"${e}" is not an email address` });
      if (seen.has(e)) return void problems.push({ row, what, reason: `the same email is on row ${seen.get(e)}` });
      seen.set(e, row);
      people.push({ row, ...nm, email: e, phone: tidyPhone(p), graduationYear: gradYear(cell(r, grad)) });
    });
    if (rows.length > h + 1 + MAX_ROWS) problems.push({ row: h + 2 + MAX_ROWS, what: "", reason: `only the first ${MAX_ROWS} rows are read` });
    const columns = (name >= 0 ? [heads[name]] : [heads[first], heads[last]]).concat(heads[email], phone >= 0 ? [heads[phone]] : [], grad >= 0 ? [heads[grad]] : []);
    return { sheet, columns, people, problems };
  }
  return null;
}

/** Rows pasted from a spreadsheet (tab-separated) or a CSV. */
export function pastedRows(s: string): Cell[][] {
  return s.replace(/^﻿/, "").split(/\r?\n/).map((line) => {
    if (line.includes("\t")) return line.split("\t");
    const out: string[] = []; let cur = "", q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
      else if (ch === '"') q = true; else if (ch === ",") { out.push(cur); cur = ""; } else cur += ch;
    }
    out.push(cur);
    return out;
  });
}
