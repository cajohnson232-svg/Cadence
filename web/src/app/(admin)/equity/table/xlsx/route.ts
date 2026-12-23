// The Equity Dashboard's spreadsheet view as an Excel workbook (the four tabs, plus All shifts), for the dates chosen.
import { requireAdmin } from "@/lib/auth";
import { equityScopeFor } from "@/lib/equity";
import { equityTable } from "@/lib/equity-table";
import { equityWorkbook } from "@/lib/equity-xlsx";

const isDate = (v: string | null) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

export async function GET(req: Request) {
  const s = await requireAdmin();
  const u = new URL(req.url).searchParams;
  const { scope } = await equityScopeFor(s, u.get("scope") ?? undefined);
  const today = new Date().toISOString().slice(0, 10);
  const from = isDate(u.get("from")) ? u.get("from")! : null, to = isDate(u.get("to")) ? u.get("to")! : today;
  if (from && from > to) return new Response("The From date is after the Through date.", { status: 400 });
  const t = await equityTable(scope, from ? new Date(from + "T00:00:00Z") : null, new Date(to + "T00:00:00Z"));
  const buf = await equityWorkbook(t, (u.get("person") ?? "").toLowerCase() || null);
  const name = `Cadence equity ${scope.label} ${from ?? "start"} to ${to}.xlsx`.replace(/[^\w .-]+/g, "");
  return new Response(new Uint8Array(buf), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${name}"`,
    },
  });
}
