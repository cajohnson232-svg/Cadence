import type { Metadata } from "next";
import { redirect } from "@/lib/nav";
import { inGroup } from "@/lib/group-path";
import { getAccount, requireSession } from "@/lib/auth";
import { Landing } from "@/components/landing/landing";
import { setupNeeded } from "@/lib/program-setup";

const DESCRIPTION = "Cadence builds your residency's emergency department schedule from your own rules, in minutes. Duty hours, nights, sites, requests off and swaps, with every hard rule kept.";
export const metadata: Metadata = {
  title: "Cadence: ED scheduling for emergency medicine residencies",
  description: DESCRIPTION,
  robots: { index: true, follow: false },
  openGraph: { title: "Cadence: the ED schedule, made in minutes", description: DESCRIPTION, type: "website" },
};

// A site nobody has set up: to setup, as before. Signed in: straight to their schedules. Everyone else: the landing page.
export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { plan } = await searchParams;          // read first: it makes this page built per request, never ahead of time
  if (await setupNeeded()) redirect("/setup");
  if (await getAccount()) {
    const s = await requireSession();
    redirect(inGroup(s.access === "RESIDENT" ? "/me" : "/intervals", s.programCode));
  }
  return <Landing plan={plan} />;
}
