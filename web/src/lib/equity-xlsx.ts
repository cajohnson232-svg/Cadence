// The spreadsheet view as an Excel workbook: the same four tabs as the page (by shift type, by shift at each institution,
// by institution, one participant) plus "All shifts", the shifts every number is counted from. Every count is a formula
// over All shifts, and every class statistic a formula over its class's rows, so the workbook stays right if someone
// edits it; each formula also carries the value Cadence worked out, so it opens with numbers even where nothing
// recalculates. The One participant tab has a drop-down: choosing a name fills in that person's numbers and shifts.
import ExcelJS from "exceljs";
import { KIND_LABEL, type ClassBlock, type Col, type EquityTable, type Kind } from "./equity-table";

const FONT = "Arial";
const HEAD = "FFF1F5F9", STAT = "FFF8FAFC", AMBER = "FFFDE68A", MUTED = "FF64748B", LINE = "FFD4D8DE";
const fill = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const thin = { style: "thin" as const, color: { argb: LINE } };
const SHEET: Record<Kind, string> = { type: "By shift type", place: "By shift at institution", institution: "By institution" };
const PERSON = "One participant", ALL = "All shifts", LISTS = "Lists";
const MAX_COL = 16384;

const q = (name: string) => `'${name.replace(/'/g, "''")}'`;
/** A text literal inside a formula. */
const lit = (s: string) => `"${s.replace(/"/g, '""')}"`;
/** A COUNTIFS criterion that matches exactly this text (wildcards and a leading operator taken literally). */
const exact = (s: string) => lit("=" + s.replace(/[~*?]/g, (m) => "~" + m));
const colL = (n: number) => { let s = ""; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const f = (formula: string, result: ExcelJS.CellValue): ExcelJS.CellValue => ({ formula, result } as ExcelJS.CellFormulaValue);
const frac = (pct: number) => Math.round(pct * 10) / 1000;            // 12.3 (%) -> 0.123

/** The All shifts columns. */
const A = { key: 1, name: 2, year: 3, date: 4, shift: 5, type: 6, inst: 7, hours: 8, interval: 9, group: 10, pick: 11 };
const allRef = (c: number) => `${q(ALL)}!$${colL(c)}$2:$${colL(c)}$${MAX_ROW}`;
let MAX_ROW = 2;

/** The COUNTIFS criteria (after the person's key) that pick one line's shifts. */
function crit(kind: Kind, c: Col): string {
  if (kind === "type") return `${allRef(A.type)},${exact(c.key)}`;
  if (kind === "institution") return `${allRef(A.inst)},${exact(c.key)}`;
  return `${allRef(A.inst)},${exact(c.group!)},${allRef(A.shift)},${exact(c.label)}`;
}

function title(ws: ExcelJS.Worksheet, text: string, sub: string) {
  ws.getCell("A1").value = text;
  ws.getCell("A1").font = { name: FONT, bold: true, size: 14 };
  ws.getCell("A2").value = sub;
  ws.getCell("A2").font = { name: FONT, size: 10, color: { argb: MUTED } };
}

export async function equityWorkbook(t: EquityTable, pickKey: string | null): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Cadence";
  wb.calcProperties.fullCalcOnLoad = true;
  const span = t.from ? `${t.from} through ${t.to}` : `Everything through ${t.to}`;
  const sub = `${t.scope.label} · ${span} · published schedules; backup days left out. Shares are of each person's shifts. ` +
    `Class statistics are over the members with shifts in these dates; a share outside the class mean ± 1 SD is shaded.`;
  const everyone = t.classes.flatMap((c) => c.rows.map((r) => ({ r, c })));
  MAX_ROW = Math.max(2, t.shifts.length + 1);

  // sheets in tab order; All shifts first in code because the others refer to it
  const sheets = Object.fromEntries((["type", "place", "institution"] as Kind[]).map((k) => [k, wb.addWorksheet(SHEET[k])])) as Record<Kind, ExcelJS.Worksheet>;
  const pws = wb.addWorksheet(PERSON);
  const aws = wb.addWorksheet(ALL);
  const lws = wb.addWorksheet(LISTS, { state: "hidden" });

  // ---------------- Lists: the drop-down's names, and the class statistics One participant looks up ----------------
  const label = new Map<string, string>();
  const seen = new Map<string, number>();
  for (const { r } of everyone) seen.set(r.name, (seen.get(r.name) ?? 0) + 1);
  for (const { r, c } of everyone) label.set(r.key, `${r.name} (${c.year ? `class of ${c.year}` : "no graduation year"})${seen.get(r.name)! > 1 ? ` – ${r.email}` : ""}`);
  lws.getRow(1).values = ["Participant", "Key", "Graduation year"];
  everyone.forEach(({ r }, i) => { lws.getRow(i + 2).values = [label.get(r.key)!, r.key, r.graduationYear ?? ""]; });
  const nPeople = Math.max(1, everyone.length);
  // class statistics: key "year|kind|line" -> mean %, SD %, low %, high % (formulas pointing at the summary tabs' rows)
  const statRows: (string | ExcelJS.CellValue)[][] = [];

  // ---------------- All shifts ----------------
  title(aws, "All shifts", sub);
  const ahead = ["Key", "Participant", "Graduation year", "Date", "Shift", "Type", "Institution", "Hours", "Interval", "Group", "Row for One participant"];
  const yearOf = new Map(everyone.map(({ r }) => [r.key, r.graduationYear]));
  const nameOf = new Map(everyone.map(({ r }) => [r.key, r.name]));
  const pick = everyone.find(({ r }) => r.key === pickKey)?.r ?? everyone.find(({ r }) => r.total > 0)?.r ?? everyone[0]?.r ?? null;
  // the shifts sit from row 4 down, but formulas count rows 2.. (rows 1-3 never match a key)
  const top = 4;
  MAX_ROW = Math.max(top, t.shifts.length + top - 1);
  aws.getRow(3).values = ahead;
  styleHead(aws.getRow(3));
  let k = 0;
  t.shifts.forEach((w, i) => {
    const row = top + i;
    const mine = pick && w.personKey === pick.key;
    if (mine) k++;
    aws.getRow(row).values = [w.personKey, nameOf.get(w.personKey) ?? w.personKey, yearOf.get(w.personKey) ?? "", new Date(w.date + "T00:00:00Z"), w.name, w.category, w.institution, w.hours, w.interval, w.group,
      f(`IF($A${row}=${q(PERSON)}!$B$4,COUNTIF($A$${top}:$A${row},${q(PERSON)}!$B$4),"")`, mine ? k : "")];
  });
  aws.getColumn(A.date).numFmt = "yyyy-mm-dd";
  aws.getColumn(A.hours).numFmt = "0.0";
  [12, 26, 10, 12, 26, 12, 26, 8, 22, 22, 10].forEach((wd, i) => { aws.getColumn(i + 1).width = wd; });
  aws.getColumn(A.key).hidden = true;
  aws.getColumn(A.pick).hidden = true;
  aws.views = [{ state: "frozen", ySplit: 3 }];
  aws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: ahead.length } };
  fontAll(aws);

  // ---------------- the three summary tabs ----------------
  for (const kind of ["type", "place", "institution"] as Kind[]) {
    const ws = sheets[kind], cols = t.cols[kind];
    title(ws, `${KIND_LABEL[kind]}: everyone by graduation year`, sub);
    const first = 5;                                   // first line column (A name, B year, C shifts, D hours, E key)
    const hr = 4, hr2 = 5;
    let r0 = 4;
    if (kind === "place") {                            // institution names above their shifts
      let c0 = first;
      for (let i = 0; i < cols.length;) {
        let j = i; while (j < cols.length && cols[j].group === cols[i].group) j++;
        ws.mergeCells(3, c0 + 1, 3, c0 + (j - i) * 2);
        ws.getCell(3, c0 + 1).value = cols[i].group!;
        c0 += (j - i) * 2; i = j;
      }
      styleHead(ws.getRow(3));
    }
    ws.getCell(hr, 1).value = "Participant"; ws.getCell(hr, 2).value = "Graduation year"; ws.getCell(hr, 3).value = "Shifts"; ws.getCell(hr, 4).value = "Hours"; ws.getCell(hr, 5).value = "Key";
    for (const c of [1, 2, 3, 4, 5]) ws.mergeCells(hr, c, hr2, c);
    cols.forEach((c, i) => {
      const cc = first + 1 + i * 2;
      ws.mergeCells(hr, cc, hr, cc + 1);
      ws.getCell(hr, cc).value = c.label;
      ws.getCell(hr2, cc).value = "#"; ws.getCell(hr2, cc + 1).value = "%";
    });
    styleHead(ws.getRow(hr)); styleHead(ws.getRow(hr2));
    r0 = hr2 + 1;
    for (const c of t.classes) r0 = classBlock(ws, c, cols, kind, r0, first, statRows);
    ws.getColumn(1).width = 28; ws.getColumn(2).width = 11; ws.getColumn(3).width = 8; ws.getColumn(4).width = 8; ws.getColumn(5).hidden = true;
    cols.forEach((_, i) => { ws.getColumn(first + 1 + i * 2).width = 6; ws.getColumn(first + 2 + i * 2).width = 8; });
    ws.views = [{ state: "frozen", xSplit: 1, ySplit: hr2 }];
    fontAll(ws);
  }

  // Lists: class statistics
  lws.getCell(1, 5).value = "Class line"; lws.getCell(1, 6).value = "Mean %"; lws.getCell(1, 7).value = "SD %"; lws.getCell(1, 8).value = "Low %"; lws.getCell(1, 9).value = "High %";
  lws.getCell(1, 10).value = "Mean #"; lws.getCell(1, 11).value = "SD #";
  statRows.forEach((v, i) => { v.forEach((x, j) => { lws.getCell(i + 2, 5 + j).value = x as ExcelJS.CellValue; }); });
  const nStats = Math.max(2, statRows.length + 1);

  // ---------------- One participant ----------------
  title(pws, "One participant", "Choose a participant in the yellow cell. Their numbers and every shift in these dates fill in below. " + span);
  pws.getCell("A3").value = "Participant";
  pws.getCell("B3").value = pick ? label.get(pick.key)! : "";
  pws.getCell("B3").fill = fill("FFFFFF00");
  pws.getCell("B3").dataValidation = { type: "list", allowBlank: false, formulae: [`${q(LISTS)}!$A$2:$A$${nPeople + 1}`], showErrorMessage: true, errorTitle: "Choose from the list", error: "Choose a participant from the list." };
  pws.getCell("A4").value = "Key";
  pws.getCell("B4").value = f(`IFERROR(INDEX(${q(LISTS)}!$B$2:$B$${nPeople + 1},MATCH($B$3,${q(LISTS)}!$A$2:$A$${nPeople + 1},0)),"")`, pick?.key ?? "");
  pws.getRow(4).hidden = true;
  pws.getCell("A5").value = "Graduation year";
  pws.getCell("B5").value = f(`IFERROR(INDEX(${q(LISTS)}!$C$2:$C$${nPeople + 1},MATCH($B$3,${q(LISTS)}!$A$2:$A$${nPeople + 1},0)),"")`, pick?.graduationYear ?? "");
  pws.getCell("A6").value = "Shifts";
  pws.getCell("B6").value = f(`COUNTIFS(${allRef(A.key)},$B$4)`, pick?.total ?? 0);
  pws.getCell("A7").value = "Hours";
  pws.getCell("B7").value = f(`SUMIFS(${allRef(A.hours)},${allRef(A.key)},$B$4)`, pick?.hours ?? 0);
  pws.getCell("B7").numFmt = "0.0";
  for (const a of ["A3", "A5", "A6", "A7"]) pws.getCell(a).font = { name: FONT, bold: true };

  const lh = 9;
  pws.getRow(lh).values = ["Grouping", "Line", "Shifts", "% of their shifts", "Class mean %", "1 SD %", "Mean − 1 SD", "Mean + 1 SD", "Outside 1 SD"];
  styleHead(pws.getRow(lh));
  const pcls = pick ? t.classes.find((c) => c.rows.some((r) => r.key === pick.key)) : undefined;
  let pr = lh + 1;
  const statRange = (j: number) => `${q(LISTS)}!$${colL(5 + j)}$2:$${colL(5 + j)}$${nStats}`;
  for (const kind of ["type", "institution", "place"] as Kind[]) {
    for (const c of t.cols[kind]) {
      const lineName = kind === "place" ? `${c.group} · ${c.label}` : c.label;
      const cell = pick?.cells[kind][c.key], st = pcls?.cols[kind][c.key];
      const key = `$B$5&"|${kind}|"&${lit(c.key)}`;
      const look = (j: number) => `IFERROR(INDEX(${statRange(j)},MATCH(${key},${statRange(0)},0)),"")`;
      pws.getCell(pr, 1).value = KIND_LABEL[kind];
      pws.getCell(pr, 2).value = lineName;
      pws.getCell(pr, 3).value = f(`COUNTIFS(${allRef(A.key)},$B$4,${crit(kind, c)})`, cell?.count ?? 0);
      pws.getCell(pr, 4).value = f(`IF($B$6=0,0,C${pr}/$B$6)`, cell ? frac(cell.pct) : 0);
      pws.getCell(pr, 5).value = f(look(1), st?.pct ? frac(st.pct.mean) : "");
      pws.getCell(pr, 6).value = f(look(2), st?.pct ? frac(st.pct.sd) : "");
      pws.getCell(pr, 7).value = f(look(3), st?.pct ? frac(st.pct.lo) : "");
      pws.getCell(pr, 8).value = f(look(4), st?.pct ? frac(st.pct.hi) : "");
      const off = !!(cell && st?.pct && pick!.total > 0 && (cell.pct < st.pct.lo - 1e-9 || cell.pct > st.pct.hi + 1e-9));
      pws.getCell(pr, 9).value = f(`IF(OR($B$6=0,G${pr}=""),"",IF(D${pr}<G${pr}-0.00001,"below",IF(D${pr}>H${pr}+0.00001,"above","")))`, off ? (cell!.pct < st!.pct!.lo ? "below" : "above") : "");
      for (const j of [4, 5, 6, 7, 8]) pws.getCell(pr, j).numFmt = "0.0%";
      pr++;
    }
  }
  const lastLine = pr - 1;
  if (lastLine > lh) pws.addConditionalFormatting({ ref: `D${lh + 1}:D${lastLine}`, rules: [{ type: "expression", priority: 1, formulae: [`$I${lh + 1}<>""`], style: { fill: fill(AMBER) } }] });

  // every shift of the chosen person: the k-th row of All shifts marked for them
  pr += 1;
  pws.getCell(pr, 1).value = "Every shift in these dates";
  pws.getCell(pr, 1).font = { name: FONT, bold: true, size: 12 };
  pr += 1;
  pws.getRow(pr).values = ["#", "Date", "Shift", "Type", "Institution", "Hours", "Interval", "Group"];
  styleHead(pws.getRow(pr));
  const maxN = Math.max(1, ...everyone.map(({ r }) => r.total));
  const chosen = pick ? t.shifts.filter((w) => w.personKey === pick.key) : [];
  const pickCol = allRef(A.pick);
  const srcCols = [A.date, A.shift, A.type, A.inst, A.hours, A.interval, A.group];
  for (let i = 1; i <= maxN; i++) {
    const row = pr + i, w = chosen[i - 1];
    pws.getCell(row, 1).value = f(`IF(${i}>$B$6,"",${i})`, w ? i : "");
    srcCols.forEach((sc, j) => {
      const val = w ? [new Date(w.date + "T00:00:00Z"), w.name, w.category, w.institution, w.hours, w.interval, w.group][j] : "";
      pws.getCell(row, 2 + j).value = f(`IF($A${row}="","",INDEX(${allRef(sc)},MATCH($A${row},${pickCol},0)))`, val as ExcelJS.CellValue);
    });
    pws.getCell(row, 2).numFmt = "yyyy-mm-dd";
    pws.getCell(row, 6).numFmt = "0.0";
  }
  [26, 30, 10, 16, 14, 12, 14, 14, 12].forEach((wd, i) => { pws.getColumn(i + 1).width = wd; });
  pws.getColumn(2).width = 40;
  fontAll(pws);
  pws.getCell("A1").font = { name: FONT, bold: true, size: 14 };

  wb.views = [{ x: 0, y: 0, width: 20000, height: 12000, firstSheet: 0, activeTab: 0, visibility: "visible" }];
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** One class: a heading row, its people, then mean, SD and the ±1 SD range as formulas over the people's rows. */
function classBlock(ws: ExcelJS.Worksheet, c: ClassBlock, cols: Col[], kind: Kind, r0: number, first: number, statRows: (string | ExcelJS.CellValue)[][]): number {
  const width = first + cols.length * 2;
  ws.mergeCells(r0, 1, r0, Math.min(width, 12));
  ws.getCell(r0, 1).value = `${c.year ? `Class of ${c.year}` : "No graduation year"} (${c.rows.length} participant${c.rows.length === 1 ? "" : "s"}${c.year ? `, ${c.members} with shifts` : ""})`;
  ws.getCell(r0, 1).font = { name: FONT, bold: true, size: 11 };
  const p0 = r0 + 1, p1 = r0 + c.rows.length;           // the people's rows
  c.rows.forEach((r, i) => {
    const row = p0 + i;
    ws.getCell(row, 1).value = r.name;
    ws.getCell(row, 2).value = r.graduationYear ?? "";
    ws.getCell(row, 3).value = f(`COUNTIFS(${allRef(A.key)},$E${row})`, r.total);
    ws.getCell(row, 4).value = f(`SUMIFS(${allRef(A.hours)},${allRef(A.key)},$E${row})`, r.hours);
    ws.getCell(row, 4).numFmt = "0.0";
    ws.getCell(row, 5).value = r.key;
    cols.forEach((col, j) => {
      const cc = first + 1 + j * 2, cell = r.cells[kind][col.key];
      ws.getCell(row, cc).value = f(`COUNTIFS(${allRef(A.key)},$E${row},${crit(kind, col)})`, cell.count);
      ws.getCell(row, cc + 1).value = f(`IF($C${row}=0,0,${colL(cc)}${row}/$C${row})`, frac(cell.pct));
      ws.getCell(row, cc + 1).numFmt = "0.0%";
    });
  });
  let r = p1 + 1;
  if (c.year === null || !c.rows.length) return r + 1;
  const tot = `$C$${p0}:$C$${p1}`;
  const S = { mean: r, sd: r + 1, lo: r + 2, hi: r + 3 };
  const labels: [keyof typeof S, string][] = [["mean", "Class mean"], ["sd", "1 SD"], ["lo", "Mean − 1 SD"], ["hi", "Mean + 1 SD"]];
  const statCol = (cl: string, st: { mean: number; sd: number; lo: number; hi: number } | null, scale: (x: number) => number, numFmt: string) => {
    const rng = `${cl}$${p0}:${cl}$${p1}`;
    const out: Record<string, ExcelJS.CellValue> = {
      mean: f(`IFERROR(AVERAGEIFS(${rng},${tot},">0"),"")`, st ? scale(st.mean) : ""),
      sd: f(`IFERROR(SQRT(SUMPRODUCT((${tot}>0)*(${rng}-${cl}${S.mean})^2)/COUNTIF(${tot},">0")),"")`, st ? scale(st.sd) : ""),
      lo: f(`IF(${cl}${S.mean}="","",MAX(0,${cl}${S.mean}-${cl}${S.sd}))`, st ? scale(st.lo) : ""),
      hi: f(`IF(${cl}${S.mean}="","",${cl}${S.mean}+${cl}${S.sd})`, st ? scale(st.hi) : ""),
    };
    for (const [k] of labels) { const cell = ws.getCell(S[k], colNum(cl)); cell.value = out[k]; cell.numFmt = numFmt; }
  };
  for (const [k, l] of labels) {
    ws.getCell(S[k], 1).value = l;
    ws.getRow(S[k]).eachCell({ includeEmpty: true }, (cell) => { cell.fill = fill(STAT); });
    for (let cc = 1; cc <= width; cc++) ws.getCell(S[k], cc).fill = fill(STAT);
    ws.getCell(S[k], 1).font = { name: FONT, italic: true };
  }
  statCol("C", c.total, (x) => x, "0.0");
  statCol("D", c.hours, (x) => x, "0.0");
  const pctRefs: string[] = [];
  cols.forEach((col, j) => {
    const cc = first + 1 + j * 2, st = c.cols[kind][col.key];
    statCol(colL(cc), st.count, (x) => x, "0.0");
    statCol(colL(cc + 1), st.pct, frac, "0.0%");
    pctRefs.push(`${colL(cc + 1)}${p0}:${colL(cc + 1)}${p1}`);
    const pc = colL(cc + 1), nc = colL(cc);
    statRows.push([`${c.year}|${kind}|${col.key}`, f(`${q(ws.name)}!${pc}${S.mean}`, st.pct ? frac(st.pct.mean) : ""), f(`${q(ws.name)}!${pc}${S.sd}`, st.pct ? frac(st.pct.sd) : ""),
      f(`${q(ws.name)}!${pc}${S.lo}`, st.pct ? frac(st.pct.lo) : ""), f(`${q(ws.name)}!${pc}${S.hi}`, st.pct ? frac(st.pct.hi) : ""),
      f(`${q(ws.name)}!${nc}${S.mean}`, st.count ? st.count.mean : ""), f(`${q(ws.name)}!${nc}${S.sd}`, st.count ? st.count.sd : "")]);
  });
  // shade a share outside its class's mean ± 1 SD (people with shifts only)
  if (pctRefs.length) {
    const a = colL(first + 2);
    ws.addConditionalFormatting({ ref: pctRefs.join(" "), rules: [{ type: "expression", priority: 1,
      formulae: [`AND($C${p0}>0,${a}$${S.lo}<>"",OR(${a}${p0}<${a}$${S.lo}-0.00001,${a}${p0}>${a}$${S.hi}+0.00001))`], style: { fill: fill(AMBER) } }] });
  }
  return S.hi + 2;
}

function colNum(l: string) { return [...l].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0); }

function styleHead(row: ExcelJS.Row) {
  row.eachCell({ includeEmpty: false }, (c) => {
    c.font = { name: FONT, bold: true, size: 9 };
    c.fill = fill(HEAD);
    c.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    c.border = { bottom: thin };
  });
}

function fontAll(ws: ExcelJS.Worksheet) {
  ws.eachRow((row) => row.eachCell((c) => { c.font = { name: FONT, size: c.font?.size ?? 10, bold: c.font?.bold, italic: c.font?.italic, color: c.font?.color }; }));
}
