import { requireAdmin } from "@/lib/auth";
import { CalendarPage } from "@/components/calendar-page";

export const metadata = { title: "Calendar · Cadence" };

export default async function AdminCalendar({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requireAdmin();
  return <CalendarPage s={s} sp={await searchParams} base="/calendar" />;
}
