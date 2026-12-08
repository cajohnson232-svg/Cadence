import { requireSession } from "@/lib/auth";
import { CalendarPage } from "@/components/calendar-page";
import { ResidentShell } from "@/components/resident-shell";

export const metadata = { title: "Calendar · Cadence" };

export default async function MyCalendar({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requireSession();
  const sp = await searchParams;
  return <ResidentShell s={s} sp={sp} wide><CalendarPage s={s} sp={sp} base="/me/calendar" /></ResidentShell>;
}
