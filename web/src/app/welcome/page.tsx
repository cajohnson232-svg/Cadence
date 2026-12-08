// The landing page, whether or not you are signed in (the site's main address sends signed-in people to their schedules).
import type { Metadata } from "next";
import { Landing } from "@/components/landing/landing";

export const metadata: Metadata = { title: "Cadence: ED scheduling for emergency medicine residencies" };

export default async function Welcome({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { plan } = await searchParams;
  return <Landing plan={plan} />;
}
