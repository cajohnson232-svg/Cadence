// A workbook that would unpack to more than 50 MB is refused before it is opened; a normal one still reads.
// npx tsx tests/upload-size-check.ts
import JSZip from "jszip";
import ExcelJS from "exceljs";
import { readGrids } from "../src/lib/prior-import";

let failed = 0;
const ok = (c: boolean, what: string) => { console.log(c ? "ok  " : "FAIL", what); if (!c) failed++; };

async function main() {
  const bomb = new JSZip();
  bomb.file("[Content_Types].xml", "<Types/>");
  bomb.file("xl/workbook.xml", "<workbook/>");
  bomb.file("xl/worksheets/sheet1.xml", Buffer.alloc(60 * 1024 * 1024, 32));        // 60 MB of spaces, a few KB zipped
  const buf = await bomb.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  ok(buf.length < 1024 * 1024, `the test file is small zipped (${Math.round(buf.length / 1024)} KB)`);
  let msg = "";
  try { await readGrids(buf, "bomb.xlsx"); } catch (e) { msg = (e as Error).message; }
  ok(/unpacks to 60 MB/.test(msg), `it is refused before being unpacked (${msg})`);

  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Block 1").addRow(["Name", "Mon"]).commit();
  const good = Buffer.from(await wb.xlsx.writeBuffer());
  const grids = await readGrids(good, "ok.xlsx");
  ok(grids.length === 1 && grids[0].rows.some((r) => (r ?? []).includes("Name")), "a normal workbook still reads");
  console.log(failed ? `${failed} FAILED` : "UPLOAD SIZE CHECKS PASSED");
  process.exit(failed ? 1 : 0);
}
main();
