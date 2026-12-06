// A plain reader of the cell values in an .xlsx: used when ExcelJS cannot open a workbook. ExcelJS fails on some files
// that other programs wrote correctly (for example cell notes stored with full paths when a workbook is saved again by
// Numbers, Google Sheets, LibreOffice or openpyxl). Only what a schedule needs is read: each sheet's name and its cell
// values (text, numbers, true/false, the last calculated value of a formula, dates where the cell is formatted as one).
import JSZip from "jszip";

export type RawCell = string | number | Date | null;

const decode = (s: string) => s
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&amp;/g, "&");
/** The text of every <t> in a piece of XML (a shared string, rich text runs, an inline string), phonetic runs left out. */
const texts = (xml: string) => decode([...xml.replace(/<(\w+:)?rPh\b[\s\S]*?<\/(\w+:)?rPh>/g, "").matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => m[1]).join(""));
const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
const colOf = (ref: string) => { let n = 0; for (const ch of ref.replace(/\d+$/, "")) n = n * 26 + (ch.toUpperCase().charCodeAt(0) - 64); return n - 1; };

const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const isDateCode = (code: string) => /[dmy]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, "")) && !/^general$/i.test(code);

/** Most a workbook may hold once unpacked. A real schedule is well under 5 MB; a small file that unpacks to gigabytes
 *  (a "zip bomb") would otherwise use up the server's memory. */
export const MAX_UNPACKED_BYTES = 50 * 1024 * 1024;

/** Refuse a workbook that would unpack to more than MAX_UNPACKED_BYTES. Reads only the zip's table of contents. */
export async function checkUnpackedSize(buf: Buffer): Promise<void> {
  const zip = await JSZip.loadAsync(buf);
  let total = 0;
  zip.forEach((_path, f) => { total += Number((f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0); });
  if (total > MAX_UNPACKED_BYTES) throw new Error(`That workbook unpacks to ${Math.round(total / 1048576)} MB, more than a schedule ever needs (${MAX_UNPACKED_BYTES / 1048576} MB at most).`);
}

export async function readXlsxValues(buf: Buffer): Promise<{ name: string; rows: RawCell[][] }[]> {
  const zip = await JSZip.loadAsync(buf);
  const file = async (path: string) => {
    const p = path.replace(/^\/+/, "");
    const f = zip.file(p) ?? zip.file(new RegExp(`^${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"))[0];
    return f ? (f as JSZip.JSZipObject).async("string") : null;
  };
  const wbXml = await file("xl/workbook.xml");
  if (!wbXml) throw new Error("not an Excel workbook");
  const rels = (await file("xl/_rels/workbook.xml.rels")) ?? "";
  const target = new Map([...rels.matchAll(/<(?:\w+:)?Relationship\b[^>]*>/g)].map((m) => [attr(m[0], "Id"), attr(m[0], "Target")]));
  const shared = [...((await file("xl/sharedStrings.xml")) ?? "").matchAll(/<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>|<(?:\w+:)?si\s*\/>/g)].map((m) => texts(m[1] ?? ""));
  const styles = (await file("xl/styles.xml")) ?? "";
  const custom = new Map([...styles.matchAll(/<(?:\w+:)?numFmt\b[^>]*>/g)].map((m) => [Number(attr(m[0], "numFmtId")), decode(attr(m[0], "formatCode") ?? "")]));
  const xfs = (styles.match(/<(?:\w+:)?cellXfs\b[\s\S]*?<\/(?:\w+:)?cellXfs>/)?.[0] ?? "").match(/<(?:\w+:)?xf\b[^>]*>/g) ?? [];
  const dateStyle = xfs.map((x) => { const id = Number(attr(x, "numFmtId") ?? 0); return DATE_IDS.has(id) || (custom.has(id) && isDateCode(custom.get(id)!)); });
  const out: { name: string; rows: RawCell[][] }[] = [];
  for (const m of wbXml.matchAll(/<(?:\w+:)?sheet\b[^>]*>/g)) {
    const name = decode(attr(m[0], "name") ?? "Sheet"), rid = attr(m[0], "r:id") ?? m[0].match(/\s\w+:id="([^"]*)"/)?.[1];
    let t = rid ? target.get(rid) : undefined;
    if (!t) continue;
    t = t.startsWith("/") ? t : `xl/${t}`;
    const xml = await file(t);
    if (!xml) continue;
    const rows: RawCell[][] = [];
    for (const r of xml.matchAll(/<(?:\w+:)?row\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
      const rn = Number(attr(r[0], "r") ?? rows.length + 1) - 1;
      const cells: RawCell[] = [];
      let next = 0;
      for (const c of r[2].matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const tag = `<c${c[1]}>`, body = c[2] ?? "";
        const ref = attr(tag, "r"), col = ref ? colOf(ref) : next;
        next = col + 1;
        const type = attr(tag, "t") ?? "n", v = body.match(/<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1];
        let val: RawCell = null;
        if (type === "s") val = v != null ? shared[Number(v)] ?? "" : null;
        else if (type === "inlineStr") val = texts(body);
        else if (type === "str" || type === "e") val = v != null ? decode(v) : null;
        else if (type === "b") val = v === "1" ? "true" : v === "0" ? "false" : null;
        else if (type === "d") val = v ? new Date(decode(v)) : null;
        else if (v != null && v !== "") {
          const n = Number(v);
          val = dateStyle[Number(attr(tag, "s") ?? 0)] && n > 0 && n < 2958466 ? new Date(Date.UTC(1899, 11, 30) + Math.round(n * 86400000)) : n;
        }
        cells[col] = val === "" ? null : val;
      }
      rows[rn] = cells;
    }
    out.push({ name, rows });
  }
  return out;
}
